"""Private source catalog, explicit saved vector collections, and metadata groups.

This additive database does not migrate or rewrite legacy workspace/index data.
Working indexes are recoverable cache artifacts, not implicitly saved collections.
Named collections freeze member identities, metadata, and artifact checksums.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
import tempfile
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from .constants import MAX_ARCHIVE_BYTES
from .epub import SafeEpubReader
from .sources import (SafeSourceReader, ParsedSourceBook, SUPPORTED_SOURCE_SUFFIXES,
                      inspection_preview, retain_extraction, read_retained_source)
from .embeddings import normalized_model_space
from .errors import WispError
from .storage import CacheStore
from . import trash as trash_sql

MAX_LIBRARY_ITEMS = 500
MAX_COLLECTION_BOOKS = 32
MAX_METADATA_BYTES = 256 * 1024
_SOURCE_ID = re.compile(r"source-[0-9a-f]{24}")
_EMBEDDING_ID = re.compile(r"embedding-[0-9a-f]{32}")
_GROUP_ID = re.compile(r"group-[0-9a-f]{32}")
_INDEX_ID = re.compile(r"book-[0-9a-f]{24}")
_POEM_ID = re.compile(r"poem-[0-9a-f]{32}")


def validate_metadata(metadata: Any) -> dict[str, Any]:
    if not isinstance(metadata, dict) or len(metadata) > 128:
        raise WispError("invalid_metadata", "Metadata must be an object with at most 128 fields.")
    if any(not isinstance(key, str) or not key.strip() or len(key) > 128 for key in metadata):
        raise WispError("invalid_metadata", "Metadata field names must contain 1–128 characters.")
    encoded = _encode(metadata)
    if len(encoded.encode("utf-8")) > MAX_METADATA_BYTES:
        raise WispError("metadata_too_large", "The metadata is too large to save.", status_code=413)
    return json.loads(encoded)


def validate_authors(authors: Any) -> list[str]:
    if not isinstance(authors, list) or len(authors) > 100:
        raise WispError("invalid_authors", "Authors must be a list of up to 100 names.")
    if any(not isinstance(author, str) or len(author) > 500 or not author.strip() for author in authors):
        raise WispError("invalid_authors", "Each author must be a non-empty name of up to 500 characters.")
    return list(authors)


class LibraryStore:
    def __init__(self, root: str | os.PathLike[str] | None = None) -> None:
        self.cache = CacheStore(root)
        self.root = self.cache.root
        # The old index directory is named `books`. Windows ignores case, so
        # sources need their own parent rather than renaming/moving old indexes.
        self.books_folder = self.root / "library" / "Books"
        self.database_path = self.root / "library.sqlite3"
        self._lock = threading.RLock()
        self._digest_cache: dict[tuple[str, int, int, int, int], str] = {}

    def snapshot(self, *, refresh: bool = True) -> dict[str, Any]:
        return {
            "books_folder": str(self.books_folder),
            "sources": self.list_sources(refresh=refresh),
            "embeddings": self.list_embeddings(),
            "groups": self.list_groups(),
            "working_indexes": self.cache.list_books(),
            "collection_book_limit": MAX_COLLECTION_BOOKS,
        }

    def import_source(self, path: str, *, reader: SafeEpubReader | None = None) -> dict[str, Any]:
        """Copy explicitly chosen source bytes; never move or modify the original."""
        with self._lock:
            return self._import_source(path, reader=reader)

    def _import_source(self, path: str, *, reader: SafeEpubReader | None = None) -> dict[str, Any]:
        reader = reader or SafeSourceReader()
        book = reader.inspect(path)
        source_id = f"source-{book.content_sha256[:24]}"
        self.assert_active("source", source_id)
        self._ensure_books_folder()
        destination = self.books_folder / f"{source_id}{Path(path).suffix.casefold()}"
        if destination.is_symlink():
            raise WispError("unsafe_source_location", "The managed source destination must not be a link.")
        if not destination.exists():
            descriptor, temporary = tempfile.mkstemp(prefix=".import-", dir=self.books_folder)
            try:
                digest = hashlib.sha256()
                count = 0
                with os.fdopen(descriptor, "wb") as target, open(path, "rb") as original:
                    while chunk := original.read(1024 * 1024):
                        count += len(chunk)
                        if count > MAX_ARCHIVE_BYTES:
                            raise WispError("source_too_large", "The selected source file is too large.")
                        digest.update(chunk)
                        target.write(chunk)
                    target.flush()
                    os.fsync(target.fileno())
                if digest.hexdigest() != book.content_sha256:
                    raise WispError("source_changed", "The source changed while importing. Add it again.", status_code=409)
                # Publishing a completed same-directory file with link() is
                # exclusive: unlike replace(), a concurrent user-created file
                # is never overwritten. The temporary link is removed below.
                try:
                    os.link(temporary, destination)
                except FileExistsError:
                    if destination.is_symlink() or _sha256(destination) != book.content_sha256:
                        raise WispError("source_collision", "The managed source filename was occupied during import. No existing file was overwritten.", status_code=409)
                except OSError as exc:
                    raise WispError("source_publish_failed", "The managed source could not be published safely. No existing file was overwritten.", status_code=500) from exc
            finally:
                try:
                    os.unlink(temporary)
                except FileNotFoundError:
                    pass
        elif _sha256(destination) != book.content_sha256:
            raise WispError("source_collision", "The managed source filename is occupied by different content.", status_code=409)
        retain_extraction(self.root, book)
        return self._register_source(destination, book=book)

    def list_sources(self, *, refresh: bool = True) -> list[dict[str, Any]]:
        if refresh:
            self.refresh_sources()
        return [self._source_status(source) for source in self._list("source")]

    def refresh_sources(self) -> None:
        """Catalog direct files without deleting files or vanished catalog cards.

        Identity follows bytes, not filenames. A rename relocates an existing
        card; replacement bytes make a new card and retain the missing old one.
        Symlinks never broaden the managed folder boundary.
        """
        self._ensure_books_folder()
        self._digest_cache.clear()
        paths = sorted(self.books_folder.iterdir(), key=lambda path: path.name.casefold())
        count = 0
        for path in paths:
            if path.name.startswith(".import-") or not path.is_file() or path.is_symlink():
                continue
            count += 1
            if count > MAX_LIBRARY_ITEMS:
                raise WispError("library_limit", "The Books folder exceeds this slice's 500-file limit.")
            self._register_source(path)

    def get_source(self, source_id: str) -> dict[str, Any]:
        _identifier(source_id, _SOURCE_ID, "source")
        return self._source_status(self._get("source", source_id))

    def source_path(self, source_id: str, *, verify: bool = True) -> Path:
        self.assert_active("source", source_id)
        source = self.get_source(source_id)
        path = Path(source["source_path"])
        try:
            if path.is_symlink() or path.resolve().parent != self.books_folder.resolve() or not path.is_file():
                raise WispError("source_unavailable", "The managed source file is unavailable. Refresh Books.", status_code=404)
            if verify and _sha256(path) != source["content_sha256"]:
                raise WispError("source_changed", "The source bytes changed. Refresh Books before continuing.", status_code=409)
        except OSError as exc:
            raise WispError("source_unavailable", "The managed source file is unavailable.", status_code=404) from exc
        return path

    def update_source(self, source_id: str, *, title: str, authors: list[str],
                      metadata: dict[str, Any], expected_revision: int) -> dict[str, Any]:
        source = self._get("source", source_id)
        source.update(title=_name(title), authors=validate_authors(authors), metadata=validate_metadata(metadata))
        self._put("source", source_id, source, expected_revision=expected_revision)
        return self.get_source(source_id)

    def inspect_source(self, source_id: str, *, reader: SafeEpubReader | None = None) -> dict[str, Any]:
        book = (reader or SafeSourceReader()).inspect(str(self.source_path(source_id)))
        source = self.get_source(source_id)
        book.title, book.authors = source["title"], source["authors"]
        retain_extraction(self.root, book)
        result = {"source": source, "book": book.public_book(),
                "sections": [section.to_public() for section in book.sections], "warnings": book.warnings}
        if preview := inspection_preview(book):
            result["preview"] = preview
        return result

    def read_source(self, source_id: str, extraction_id: str | None = None, *,
                    offset: int = 0, limit: int = 12000) -> dict[str, Any]:
        """Read a verified immutable extraction, independently of model or source availability."""
        if extraction_id is None:
            extraction_id = self.get_source(source_id).get("extraction_id")
        if not extraction_id:
            raise WispError("source_text_unavailable", "This source has no retained extraction. Existing prepared passages remain readable.", status_code=404)
        return read_retained_source(self.root, source_id, extraction_id, offset=offset, limit=limit)

    def save_embedding(self, name: str, book_ids: list[str], *, group_id: str | None = None,
                       metadata: dict[str, Any] | None = None,
                       expected_group_revision: int | None = None) -> dict[str, Any]:
        payload = self._prepare_embedding(name, book_ids, group_id=group_id, metadata=metadata,
                                          expected_group_revision=expected_group_revision)
        self._put("embedding", payload["embedding_id"], payload, expected_revision=0)
        return self.get_embedding(payload["embedding_id"])

    def save_embedding_dependencies(self, name: str, book_ids: list[str]) -> dict[str, Any]:
        """Atomically save heterogeneous poem dependencies as compatible sets.

        A poem can retain words from old chunk configurations or model spaces.
        Those references must not be flattened into one incompatible matrix set.
        Prepare and verify every member before publishing any named manifest.
        """
        name = _name(name)
        ids = _ids(book_ids, _INDEX_ID, "book index", MAX_COLLECTION_BOOKS, allow_empty=False)
        buckets: dict[str, list[str]] = {}
        for book_id in ids:
            cached = self.cache.load(book_id)
            identity = _encode({"model": normalized_model_space(cached.metadata.get("model", {})),
                                "chunking": cached.metadata.get("chunking", {"mode": "paragraph", "sentences_per_chunk": 0})})
            buckets.setdefault(identity, []).append(book_id)
        payloads = []
        for number, members in enumerate(buckets.values(), start=1):
            suffix = f" · {number}" if len(buckets) > 1 else ""
            payloads.append(self._prepare_embedding(name[:200 - len(suffix)] + suffix, members))
        with self._lock, self._connection(write=True) as connection:
            for payload in payloads:
                self._put_in_transaction(connection, "embedding", payload["embedding_id"], payload, expected_revision=0)
        return {"embeddings": [self.get_embedding(payload["embedding_id"]) for payload in payloads], "book_ids": ids}

    def _prepare_embedding(self, name: str, book_ids: list[str], *, group_id: str | None = None,
                           metadata: dict[str, Any] | None = None,
                           expected_group_revision: int | None = None) -> dict[str, Any]:
        if group_id is not None and (type(expected_group_revision) is not int or expected_group_revision < 1):
            raise WispError("invalid_revision", "Saving a group embedding requires its positive reviewed group revision.", status_code=422)
        ids = _ids(book_ids, _INDEX_ID, "book index", MAX_COLLECTION_BOOKS, allow_empty=False)
        sources = {source["content_sha256"]: source for source in self._list("source", include_trashed=True)}
        members = []
        spaces = set()
        chunkings = set()
        for book_id in ids:
            self.cache.get_book_summary(book_id)
            cached = self.cache.load(book_id)
            cached_metadata = cached.metadata
            source = sources.get(cached_metadata.get("content_sha256"), {})
            model = cached_metadata.get("model", {})
            chunking = cached_metadata.get("chunking", {"mode": "paragraph", "sentences_per_chunk": 0})
            spaces.add(_encode(normalized_model_space(model)))
            chunkings.add(_encode(chunking))
            members.append({
                "book_id": book_id,
                "source_id": source.get("source_id"),
                "content_sha256": cached_metadata.get("content_sha256", ""),
                "title": source.get("title", cached_metadata.get("title", "Untitled book")),
                "authors": source.get("authors", cached_metadata.get("authors", [])),
                "metadata": source.get("metadata", {}),
                "metadata_revision": source.get("revision", 0),
                "model": model, "chunking": chunking,
                "paragraph_count": cached_metadata.get("paragraph_count", len(cached.paragraphs)),
                "chunk_count": len(cached.paragraphs),
                "artifact_sha256": self.cache.artifact_checksums(book_id),
            })
        if len(spaces) != 1:
            raise WispError("incompatible_embedding_spaces", "A saved embedding must use one compatible model space.", status_code=409)
        if len(chunkings) != 1:
            raise WispError("incompatible_chunk_sizes", "Use the same chunk settings for every book in a group embedding.", status_code=409)
        embedding_id = f"embedding-{uuid.uuid4().hex}"
        payload = {
            "embedding_id": embedding_id, "name": _name(name), "book_ids": ids,
            "members": members, "model": members[0]["model"], "chunking": members[0]["chunking"],
            "metadata": validate_metadata(metadata or {}),
            "group_snapshot": self.get_group(group_id) if group_id else None,
            "created_at": _now(), "backend": "exact_numpy_v1",
        }
        if group_id:
            group = payload["group_snapshot"]
            if expected_group_revision is not None and group["revision"] != expected_group_revision:
                raise WispError("entity_revision_conflict", "The origin group changed after indexing. Review the group before saving its embedding.", status_code=409)
            if group["entity_type"] != "book":
                raise WispError("invalid_group_type", "Only book groups can create embeddings.")
            resolved = self.resolve_group(group_id)
            if resolved["missing_member_ids"] or set(resolved["member_ids"]) != {member["source_id"] for member in members}:
                raise WispError("group_membership_changed", "The embedding books no longer match the whole group. Review the current group before saving.", status_code=409)
        return payload

    def list_embeddings(self) -> list[dict[str, Any]]:
        return [self._embedding_status(embedding) for embedding in self._list("embedding")]

    def get_embedding(self, embedding_id: str, *, verify: bool = False) -> dict[str, Any]:
        _identifier(embedding_id, _EMBEDDING_ID, "embedding")
        result = self._embedding_status(self._get("embedding", embedding_id))
        if verify:
            for member in result["members"]:
                if self.cache.artifact_checksums(member["book_id"]) != member["artifact_sha256"]:
                    raise WispError("embedding_artifact_changed", "Saved embedding artifacts changed; the historical manifest was retained.", status_code=409)
                self.cache.load(member["book_id"])
        return result

    def embedding_coverage(self, book_ids: list[str]) -> dict[str, Any]:
        ids = _ids(book_ids, _INDEX_ID, "book index", MAX_COLLECTION_BOOKS)
        embeddings = self.list_embeddings()
        valid_embeddings = []
        invalid = []
        for entry in embeddings:
            if not set(ids).intersection(entry["book_ids"]):
                continue
            try:
                verified = self.get_embedding(entry["embedding_id"], verify=True)
                valid_embeddings.append(verified)
            except WispError:
                invalid.append(entry["embedding_id"])
        coverage = {book_id: [entry["embedding_id"] for entry in valid_embeddings
                              if book_id in entry["book_ids"]] for book_id in ids}
        return {"book_ids": ids, "saved_in": coverage,
                "invalid_embedding_ids": invalid,
                "unsaved_book_ids": [book_id for book_id, saved in coverage.items() if not saved]}

    def create_group(self, name: str, entity_type: str, *, filters: list[dict[str, Any]] | None = None,
                     match: str = "all", member_ids: list[str] | None = None,
                     metadata: dict[str, Any] | None = None) -> dict[str, Any]:
        group_id = f"group-{uuid.uuid4().hex}"
        payload = _group_payload(name, entity_type, filters or [], match, member_ids or [], metadata or {})
        payload.update(group_id=group_id, created_at=_now())
        self._put("group", group_id, payload, expected_revision=0)
        return self.get_group(group_id)

    def update_group(self, group_id: str, *, expected_revision: int, name: str, entity_type: str,
                     filters: list[dict[str, Any]], match: str = "all", member_ids: list[str] | None = None,
                     metadata: dict[str, Any] | None = None) -> dict[str, Any]:
        group = self.get_group(group_id)
        group.update(_group_payload(name, entity_type, filters, match, member_ids or [], metadata or {}))
        self._put("group", group_id, group, expected_revision=expected_revision)
        return self.get_group(group_id)

    def get_group(self, group_id: str) -> dict[str, Any]:
        _identifier(group_id, _GROUP_ID, "group")
        return self._get("group", group_id)

    def list_groups(self) -> list[dict[str, Any]]:
        return self._list("group")

    def resolve_group(self, group_id: str, *, poem_rows: list[dict[str, Any]] | None = None) -> dict[str, Any]:
        self.assert_active("group", group_id)
        group = self.get_group(group_id)
        rows = self.list_sources() if group["entity_type"] == "book" else (poem_rows or [])
        id_key = "source_id" if group["entity_type"] == "book" else "poem_id"
        explicit = set(group["member_ids"])
        members = []
        for row in rows:
            if row.get(id_key) in explicit or matches_filters(row, group["filters"], group["match"]):
                members.append(row)
        return {"group": group, "members": members, "member_ids": [row[id_key] for row in members],
                "missing_member_ids": sorted(explicit - {row[id_key] for row in rows})}

    def _register_source(self, path: Path, *, book: Any = None) -> dict[str, Any]:
        digest = self._file_digest(path)
        source_id = f"source-{digest[:24]}"
        with self._connection() as connection:
            row = connection.execute("SELECT payload FROM library_documents WHERE kind='source' AND id=?", (source_id,)).fetchone()
        if row:
            source = self._get("source", source_id)
            with self._connection() as connection:
                if trash_sql.get_trash_entry(connection, "source", source_id):
                    return source
            if source["content_sha256"] != digest:
                raise WispError("source_collision", "A source identity collision was detected.", status_code=409)
            # A formerly unsupported TXT/PDF card can become available after
            # this additive adapter upgrade. Preserve all user-entered details.
            if source.get("import_status") == "unsupported" and path.suffix.casefold() in {".txt", ".pdf"}:
                try:
                    book = book or SafeSourceReader().inspect(str(path))
                    if book.content_sha256 != digest:
                        raise WispError("source_changed", "The source changed during catalog inspection.", status_code=409)
                    retain_extraction(self.root, book)
                except WispError:
                    book = None
                if isinstance(book, ParsedSourceBook):
                    source.update(import_status="ready", extraction_id=book.extraction["extraction_id"], extraction=book.extraction)
                    self._put("source", source_id, source, expected_revision=source["revision"])
                    source = self._get("source", source_id)
            if source["source_path"] != str(path) and not Path(source["source_path"]).is_file():
                revision = source["revision"]
                source["source_path"] = str(path)
                self._put("source", source_id, source, expected_revision=revision)
            return self.get_source(source_id)
        status = "unsupported"
        if path.suffix.casefold() in SUPPORTED_SOURCE_SUFFIXES:
            try:
                book = book or SafeSourceReader().inspect(str(path))
                if book.content_sha256 != digest:
                    raise WispError("source_changed", "The source changed during catalog inspection.", status_code=409)
                status = "ready"
                retain_extraction(self.root, book)
            except WispError:
                book = None
                status = "invalid"
        payload = {
            "source_id": source_id, "title": book.title if book else "Untitled book",
            "authors": book.authors if book else [], "metadata": {},
            "source_path": str(path), "content_sha256": digest,
            "format": path.suffix.casefold().lstrip("."), "import_status": status,
            "created_at": _now(),
        }
        if book and book.language:
            payload["metadata"]["language"] = book.language
        if isinstance(book, ParsedSourceBook):
            payload["extraction_id"] = book.extraction["extraction_id"]
            payload["extraction"] = book.extraction
        try:
            self._put("source", source_id, payload, expected_revision=0)
        except WispError as exc:
            # Concurrent imports of identical verified bytes share identity.
            # Never repeat the write or reset metadata created by the winner.
            if exc.code != "entity_revision_conflict":
                raise
        return self.get_source(source_id)

    def _source_status(self, source: dict[str, Any]) -> dict[str, Any]:
        with self._connection() as connection:
            if trash_sql.get_trash_entry(connection, "source", source["source_id"]):
                source["status"] = "trashed"
                source["available"] = False
                return source
        path = Path(source["source_path"])
        valid = not path.is_symlink() and path.is_file() and path.resolve().parent == self.books_folder.resolve()
        # File replacement does not make historical source cards point at new
        # bytes. Retain the old identity and show it as changed until restored.
        if valid and self._file_digest(path) != source["content_sha256"]:
            source["status"] = "changed"
            source["available"] = False
            return source
        source["status"] = source["import_status"] if valid else "missing"
        source["available"] = valid and source["import_status"] == "ready"
        return source

    def _ensure_books_folder(self) -> None:
        # Serialize first creation with path resolution: Windows can otherwise
        # observe a changing parent while concurrent imports create the folder.
        with self._lock:
            if not self.books_folder.resolve().is_relative_to(self.root):
                raise WispError("unsafe_source_location", "The managed Books folder must stay inside the private Wisp data root.")
            self.books_folder.mkdir(parents=True, exist_ok=True)

    def _file_digest(self, path: Path) -> str:
        stat = path.stat()
        key = (str(path), stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns)
        if key not in self._digest_cache:
            digest = _sha256(path)
            after = path.stat()
            if (stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns) != (after.st_ino, after.st_size, after.st_mtime_ns, after.st_ctime_ns):
                raise WispError("source_changed", "A source changed while refreshing Books. Refresh again.", status_code=409)
            self._digest_cache[key] = digest
        return self._digest_cache[key]

    def _embedding_status(self, embedding: dict[str, Any]) -> dict[str, Any]:
        missing = [book_id for book_id in embedding["book_ids"] if not self.cache.exists(book_id)]
        embedding["available"] = not missing
        embedding["missing_book_ids"] = missing
        embedding["status"] = "saved" if not missing else "unavailable"
        return embedding

    def _get(self, kind: str, identifier: str) -> dict[str, Any]:
        with self._connection() as connection:
            row = connection.execute("SELECT payload,sha256,revision FROM library_documents WHERE kind=? AND id=?", (kind, identifier)).fetchone()
        if not row:
            raise WispError(f"{kind}_not_found", f"The requested {kind} is not in the library.", status_code=404)
        return _decode_row(row)

    def trash_revision(self, kind: str, entity_id: str) -> int:
        with self._connection() as connection:
            return trash_sql.trash_revision(connection, kind, entity_id)

    def assert_active(self, kind: str, entity_id: str) -> None:
        with self._connection() as connection:
            trash_sql.assert_not_trashed(connection, kind, entity_id)

    def is_trashed(self, kind: str, entity_id: str) -> bool:
        with self._connection() as connection:
            return trash_sql.get_trash_entry(connection, kind, entity_id) is not None

    def list_trash(self) -> list[dict[str, Any]]:
        with self._connection() as connection:
            return trash_sql.list_trash_entries(connection, ("source", "embedding", "group"))

    def source_trash_files(self, source_id: str) -> list[dict[str, str]]:
        """Find every direct managed duplicate; never include external originals."""
        source = self.get_source(source_id)
        self._ensure_books_folder()
        files = []
        for path in sorted(self.books_folder.iterdir()):
            if path.is_file() and not path.is_symlink() and not path.name.startswith(".import-"):
                if _sha256(path) == source["content_sha256"]:
                    files.append({"source_path": str(path), "sha256": source["content_sha256"]})
        return files

    def trash_source(self, source_id: str, *, expected_revision: int,
                     expected_trash_revision: int) -> dict[str, Any]:
        with self._lock:
            files = self.source_trash_files(source_id)
            target_dir = self.root / "Trash" / "Sources" / f"{source_id}-{expected_trash_revision + 1}"
            for index, file in enumerate(files):
                file["trash_path"] = str(target_dir / f"{index:04d}{Path(file['source_path']).suffix}")
            entry = self._trash_document("source", source_id, expected_revision, expected_trash_revision,
                                         files=files, state="planned")
            try:
                return self._finish_source_trash(entry)
            except (OSError, WispError):
                return self._source_recovery_failure(entry, "source_move_incomplete")

    def trash_embedding(self, embedding_id: str, *, expected_revision: int,
                        expected_trash_revision: int) -> dict[str, Any]:
        return self._trash_document("embedding", embedding_id, expected_revision, expected_trash_revision)

    def trash_group(self, group_id: str, *, expected_revision: int,
                    expected_trash_revision: int) -> dict[str, Any]:
        return self._trash_document("group", group_id, expected_revision, expected_trash_revision)

    def _trash_document(self, kind: str, entity_id: str, expected_revision: int,
                        expected_trash_revision: int, *, files: list[dict[str, Any]] | None = None,
                        state: str = "trashed") -> dict[str, Any]:
        with self._lock, self._connection(write=True) as connection:
            row = connection.execute("SELECT payload,sha256,revision FROM library_documents WHERE kind=? AND id=?", (kind, entity_id)).fetchone()
            if row is None:
                raise WispError("library_item_not_found", "The library item does not exist.", status_code=404)
            entity = _decode_row(row)
            if type(expected_revision) is not int or entity["revision"] != expected_revision:
                raise WispError("entity_revision_conflict", "The item changed. Review it before moving it to Trash.", status_code=409)
            return trash_sql.mark_trashed(connection, kind, entity_id, name=entity.get("title", entity.get("name", "Untitled")),
                                          entity_revision=entity["revision"], expected_trash_revision=expected_trash_revision,
                                          files=files, state=state)

    def restore_embedding(self, embedding_id: str, *, expected_trash_revision: int) -> dict[str, Any]:
        # A missing vector does not prevent restoring its historical named record.
        # Loading/probing continues to verify exact artifact availability separately.
        return self._restore_document("embedding", embedding_id, expected_trash_revision)

    def restore_group(self, group_id: str, *, expected_trash_revision: int) -> dict[str, Any]:
        return self._restore_document("group", group_id, expected_trash_revision)

    def _restore_document(self, kind: str, entity_id: str, expected: int) -> dict[str, Any]:
        with self._lock, self._connection(write=True) as connection:
            return trash_sql.mark_restored(connection, kind, entity_id, expected_trash_revision=expected)

    def restore_source(self, source_id: str, *, expected_trash_revision: int) -> dict[str, Any]:
        with self._lock:
            with self._connection(write=True) as connection:
                trash_sql._expected(connection, "source", source_id, expected_trash_revision)
                entry = trash_sql.get_trash_entry(connection, "source", source_id)
                if entry is None:
                    raise WispError("trash_item_not_found", "This source is not in Trash.", status_code=404)
                entry = trash_sql.update_trash_state(connection, "source", source_id, state="restoring")
            try:
                self._ensure_books_folder()
                for index, file in enumerate(entry["files"]):
                    destination = Path(file.get("restore_path", file["source_path"]))
                    self._check_move_path(destination, self.books_folder)
                    if destination.exists() and _sha256(destination) != file["sha256"]:
                        destination = self.books_folder / f"{source_id}-restored-{uuid.uuid4().hex}{destination.suffix}"
                    file["restore_path"] = str(destination)
                    # Store the chosen collision-safe destination before moving.
                    with self._connection(write=True) as connection:
                        self._require_source_journal(connection, entry, ("restoring",))
                        trash_sql.update_trash_state(connection, "source", source_id, state="restoring", files=entry["files"])
                    trash_path = Path(file["trash_path"])
                    self._check_move_path(trash_path, self.root / "Trash")
                    # A prior interrupted trash may never have moved this copy.
                    if not trash_path.exists() and destination.is_file() and _sha256(destination) == file["sha256"]:
                        continue
                    self._move_verified(trash_path, destination, file["sha256"])
                with self._connection(write=True) as connection:
                    self._require_source_journal(connection, entry, ("restoring",))
                    if entry["files"]:
                        row = connection.execute("SELECT payload,sha256,revision FROM library_documents WHERE kind='source' AND id=?", (source_id,)).fetchone()
                        source = _decode_row(row)
                        restored_path = entry["files"][0]["restore_path"]
                        if source["source_path"] != restored_path:
                            source["source_path"] = restored_path
                            self._put_in_transaction(connection, "source", source_id, source, expected_revision=source["revision"])
                    result = trash_sql.mark_restored(connection, "source", source_id, expected_trash_revision=expected_trash_revision)
                self._digest_cache.clear()
                return result
            except (OSError, WispError):
                return self._source_recovery_failure(entry, "source_restore_incomplete")

    def recover_source_trash(self) -> list[dict[str, Any]]:
        """Resume journalled moves when explicitly invoked by startup/recovery."""
        for entry in self.list_trash():
            if entry["kind"] != "source" or entry["state"] not in ("planned", "moving", "restoring"):
                continue
            with self._lock:
                # Listing is only a candidate snapshot. A restore or a new
                # trash generation may have completed before this lock was won.
                with self._connection() as connection:
                    current = trash_sql.get_trash_entry(connection, "source", entry["entity_id"])
                if (current is None or current["trash_revision"] != entry["trash_revision"]
                        or current["state"] not in ("planned", "moving", "restoring")):
                    continue
                entry = current
                try:
                    if entry["state"] == "restoring":
                        self.restore_source(entry["entity_id"], expected_trash_revision=entry["trash_revision"])
                    else:
                        self._finish_source_trash(entry)
                except (OSError, WispError):
                    self._source_recovery_failure(entry, "source_recovery_incomplete")
        return self.list_trash()

    def _finish_source_trash(self, entry: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            with self._connection(write=True) as connection:
                entry = self._require_source_journal(connection, entry, ("planned", "moving"))
                entry = trash_sql.update_trash_state(connection, "source", entry["entity_id"], state="moving")
            for file in entry["files"]:
                with self._connection() as connection:
                    self._require_source_journal(connection, entry, ("moving",))
                source, destination = Path(file["source_path"]), Path(file["trash_path"])
                self._check_move_path(source, self.books_folder)
                self._check_move_path(destination, self.root / "Trash")
                self._move_verified(source, destination, file["sha256"])
            with self._connection(write=True) as connection:
                self._require_source_journal(connection, entry, ("moving",))
                result = trash_sql.update_trash_state(connection, "source", entry["entity_id"], state="trashed")
            self._digest_cache.clear()
            return result

    @staticmethod
    def _require_source_journal(connection: sqlite3.Connection, entry: dict[str, Any],
                                states: tuple[str, ...]) -> dict[str, Any]:
        current = trash_sql.get_trash_entry(connection, "source", entry["entity_id"])
        if (current is None or current["trash_revision"] != entry["trash_revision"]
                or current["state"] not in states):
            raise WispError("trash_revision_conflict", "The source recovery lifecycle changed; the stale operation was not applied.", status_code=409)
        return current

    def _source_recovery_failure(self, entry: dict[str, Any], error: str) -> dict[str, Any]:
        with self._lock, self._connection(write=True) as connection:
            current = trash_sql.get_trash_entry(connection, "source", entry["entity_id"], include_restored=True)
            if current is None:
                raise WispError("trash_item_not_found", "The source recovery record is unavailable.", status_code=404)
            # Never mark a completed restore or a newer delete generation as
            # failed merely because an older recovery candidate failed.
            if (current["trash_revision"] != entry["trash_revision"]
                    or current["state"] not in ("planned", "moving", "restoring")):
                return current
            return trash_sql.update_trash_state(connection, "source", entry["entity_id"], state="needs_attention", error=error)

    def _check_move_path(self, path: Path, area: Path) -> None:
        if (path.is_symlink() or area.is_symlink() or path.absolute() != path.resolve()
                or not area.resolve().is_relative_to(self.root) or not path.resolve().is_relative_to(area.resolve())):
            raise WispError("unsafe_trash_path", "The managed recovery path must stay within its private storage area.", status_code=409)

    @staticmethod
    def _move_verified(source: Path, destination: Path, digest: str) -> None:
        if destination.is_file():
            if _sha256(destination) != digest:
                raise WispError("trash_path_conflict", "A recovery destination contains different bytes and was not overwritten.", status_code=409)
            if source.is_file() and _sha256(source) == digest:
                source.unlink()
            return
        if not source.is_file() or _sha256(source) != digest:
            raise WispError("trash_source_changed", "A source needed for recovery is missing or changed. No unrelated file was moved.", status_code=409)
        destination.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        # Exclusive hard-link publication cannot overwrite a racing new file.
        os.link(source, destination)
        if _sha256(destination) != digest or _sha256(source) != digest:
            raise WispError("trash_source_changed", "Source bytes changed during the recoverable move.", status_code=409)
        source.unlink()

    def _list(self, kind: str, *, include_trashed: bool = False) -> list[dict[str, Any]]:
        with self._connection() as connection:
            visibility = "" if include_trashed else "AND NOT EXISTS (SELECT 1 FROM trash_items ti WHERE ti.kind=d.kind AND ti.entity_id=d.id AND ti.state!='restored')"
            limit = "" if include_trashed else f" LIMIT {MAX_LIBRARY_ITEMS}"
            rows = connection.execute(f"SELECT payload,sha256,revision FROM library_documents d WHERE kind=? {visibility} ORDER BY rowid DESC{limit}", (kind,)).fetchall()
        return [_decode_row(row) for row in rows]

    def _put(self, kind: str, identifier: str, payload: dict[str, Any], *, expected_revision: int) -> None:
        with self._lock, self._connection(write=True) as connection:
            trash_sql.assert_not_trashed(connection, kind, identifier)
            self._put_in_transaction(connection, kind, identifier, payload, expected_revision=expected_revision)

    @staticmethod
    def _put_in_transaction(connection: sqlite3.Connection, kind: str, identifier: str,
                            payload: dict[str, Any], *, expected_revision: int) -> None:
        if type(expected_revision) is not int or expected_revision < 0:
            raise WispError("invalid_revision", "The expected revision must be a non-negative integer.")
        clean = {key: value for key, value in payload.items()
                 if key not in ("revision", "manifest_sha256", "status", "available", "missing_book_ids")}
        encoded = _encode(clean)
        if len(encoded.encode("utf-8")) > 4 * 1024 * 1024:
            raise WispError("library_payload_too_large", "The library object is too large.", status_code=413)
        digest = hashlib.sha256(encoded.encode("utf-8")).hexdigest()
        row = connection.execute("SELECT revision FROM library_documents WHERE kind=? AND id=?", (kind, identifier)).fetchone()
        current = row[0] if row else 0
        if current != expected_revision:
            raise WispError("entity_revision_conflict", "This library item changed. Refresh before saving again.", status_code=409,
                            context={"expected_revision": expected_revision, "current_revision": current})
        if kind == "embedding" and current:
            raise WispError("immutable_embedding", "Saved embedding manifests cannot be overwritten.", status_code=409)
        revision = current + 1
        connection.execute("INSERT INTO library_revisions(kind,id,revision,payload,sha256) VALUES(?,?,?,?,?)", (kind, identifier, revision, encoded, digest))
        connection.execute("INSERT INTO library_documents(kind,id,revision,payload,sha256) VALUES(?,?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET revision=excluded.revision,payload=excluded.payload,sha256=excluded.sha256", (kind, identifier, revision, encoded, digest))

    @contextmanager
    def _connection(self, *, write: bool = False) -> Iterator[sqlite3.Connection]:
        self.root.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(self.database_path, timeout=15, isolation_level=None)
        connection.row_factory = sqlite3.Row
        try:
            with self._lock:
                version = connection.execute("PRAGMA user_version").fetchone()[0]
                if version not in (0, 1, 2):
                    raise WispError("library_schema_too_new", "This library was created by a newer Wisp engine and was left unchanged.", status_code=409)
                if version == 1:
                    backup_path = self.root / f"library.schema-v1.{uuid.uuid4().hex}.sqlite3"
                    with sqlite3.connect(backup_path) as backup:
                        connection.backup(backup)
                if version in (0, 1):
                    connection.execute("BEGIN IMMEDIATE")
                    connection.execute("CREATE TABLE IF NOT EXISTS library_documents(kind TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,payload TEXT NOT NULL,sha256 TEXT NOT NULL,PRIMARY KEY(kind,id))")
                    connection.execute("CREATE TABLE IF NOT EXISTS library_revisions(kind TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,payload TEXT NOT NULL,sha256 TEXT NOT NULL,PRIMARY KEY(kind,id,revision))")
                    connection.execute("CREATE TRIGGER IF NOT EXISTS library_revisions_no_update BEFORE UPDATE ON library_revisions BEGIN SELECT RAISE(ABORT,'library revisions are immutable'); END")
                    connection.execute("CREATE TRIGGER IF NOT EXISTS library_revisions_no_delete BEFORE DELETE ON library_revisions BEGIN SELECT RAISE(ABORT,'library revisions are immutable'); END")
                    connection.execute("CREATE TRIGGER IF NOT EXISTS saved_embeddings_no_update BEFORE UPDATE ON library_documents WHEN OLD.kind='embedding' BEGIN SELECT RAISE(ABORT,'saved embeddings are immutable'); END")
                    connection.execute("CREATE TRIGGER IF NOT EXISTS saved_embeddings_no_delete BEFORE DELETE ON library_documents WHEN OLD.kind='embedding' BEGIN SELECT RAISE(ABORT,'saved embeddings are immutable'); END")
                    trash_sql.install_trash_schema(connection)
                    connection.execute("PRAGMA user_version=2")
                    connection.commit()
                connection.execute("PRAGMA synchronous=FULL")
                if write:
                    connection.execute("BEGIN IMMEDIATE")
            yield connection
            if write:
                connection.commit()
        except BaseException:
            connection.rollback()
            raise
        finally:
            connection.close()


def _group_payload(name: str, entity_type: str, filters: list[dict[str, Any]], match: str,
                   member_ids: list[str], metadata: dict[str, Any]) -> dict[str, Any]:
    if entity_type not in ("book", "poem"):
        raise WispError("invalid_group_type", "Choose a book group or a poem group.")
    if match not in ("all", "any") or not isinstance(filters, list) or len(filters) > 32:
        raise WispError("invalid_group_filters", "Use up to 32 filters with all or any matching.")
    for condition in filters:
        if not isinstance(condition, dict) or set(condition) - {"field", "operator", "value"}:
            raise WispError("invalid_group_filters", "A group filter has an invalid structure.")
        field = condition.get("field")
        if not isinstance(field, str) or not field.strip() or len(field) > 128 or condition.get("operator") not in ("equals", "contains", "exists"):
            raise WispError("invalid_group_filters", "Choose a field and equals, contains, or exists matching.")
        if condition["operator"] != "exists" and "value" not in condition:
            raise WispError("invalid_group_filters", "Each equals or contains filter requires a value.")
    validate_metadata({"filters": filters})
    ids = _ids(member_ids, _SOURCE_ID if entity_type == "book" else _POEM_ID, entity_type, MAX_LIBRARY_ITEMS)
    return {"name": _name(name), "entity_type": entity_type, "filters": filters,
            "match": match, "member_ids": ids, "metadata": validate_metadata(metadata)}


def matches_filters(row: dict[str, Any], filters: list[dict[str, Any]], match: str = "all") -> bool:
    # An empty group starts empty; it never silently selects the entire corpus.
    if not filters:
        return False
    outcomes = []
    for condition in filters:
        field = condition["field"]
        if field in ("title", "name"):
            value = row.get("title", row.get("name"))
        elif field in ("author", "authors"):
            value = row.get("authors")
        else:
            value = row.get("metadata", {}).get(field.removeprefix("metadata."))
        operator = condition["operator"]
        if operator == "exists":
            outcomes.append(value is not None)
            continue
        values = value if isinstance(value, list) else [value]
        expected = condition.get("value")
        choices = expected if isinstance(expected, list) else [expected]
        if operator == "equals":
            outcomes.append(any(_comparable(candidate) == _comparable(choice) for candidate in values for choice in choices))
        else:
            outcomes.append(any(candidate is not None and _comparable(choice) in _comparable(candidate)
                                for candidate in values for choice in choices))
    return all(outcomes) if match == "all" else any(outcomes)


def _comparable(value: Any) -> str:
    if isinstance(value, dict) and "value" in value:
        value = value["value"]
    return value.casefold() if isinstance(value, str) else _encode(value).casefold()


def _ids(values: Any, pattern: re.Pattern[str], label: str, limit: int, *, allow_empty: bool = True) -> list[str]:
    if not isinstance(values, list) or len(values) > limit or (not values and not allow_empty):
        raise WispError("invalid_library_selection", f"Choose {'0' if allow_empty else '1'}–{limit} {label} items.")
    for value in values:
        _identifier(value, pattern, label)
    return list(dict.fromkeys(values))


def _identifier(value: Any, pattern: re.Pattern[str], label: str) -> None:
    if not isinstance(value, str) or not pattern.fullmatch(value):
        raise WispError("invalid_library_id", f"The {label} identifier is invalid.")


def _encode(value: Any) -> str:
    try:
        encoded = json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=True, separators=(",", ":"))
        encoded.encode("utf-8")
        return encoded
    except (TypeError, ValueError, UnicodeError, RecursionError) as exc:
        raise WispError("invalid_library_payload", "The library data must be valid JSON and Unicode.") from exc


def _decode_row(row: sqlite3.Row) -> dict[str, Any]:
    encoded = row["payload"]
    if hashlib.sha256(encoded.encode("utf-8")).hexdigest() != row["sha256"]:
        raise WispError("library_corrupt", "The library contains invalid saved data and was left unchanged.", status_code=500)
    try:
        result = json.loads(encoded)
        if not isinstance(result, dict):
            raise ValueError()
    except (ValueError, RecursionError) as exc:
        raise WispError("library_corrupt", "The library contains invalid saved data and was left unchanged.", status_code=500) from exc
    result["revision"] = row["revision"]
    result["manifest_sha256"] = row["sha256"]
    return result


def _name(value: Any) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > 200:
        raise WispError("invalid_name", "Enter a title or name between 1 and 200 characters.")
    return value.strip()


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    try:
        with path.open("rb") as stream:
            while chunk := stream.read(1024 * 1024):
                digest.update(chunk)
    except OSError as exc:
        raise WispError("source_unavailable", "A library source file could not be read.", status_code=404) from exc
    return digest.hexdigest()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")
