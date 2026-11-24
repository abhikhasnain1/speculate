"""Local, private cache for extracted paragraphs and normalized vectors."""

from __future__ import annotations

import json
import hashlib
import os
import re
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from .errors import WispError

_BOOK_ID_RE = re.compile(r"^book-[0-9a-f]{24}$")
_MAX_METADATA_BYTES = 1024 * 1024
_MAX_LIBRARY_ITEMS = 500


@dataclass(slots=True)
class CachedBook:
    metadata: dict[str, Any]
    paragraphs: list[dict[str, Any]]
    vectors: np.ndarray


class CacheStore:
    def __init__(self, root: str | os.PathLike[str] | None = None) -> None:
        candidate = Path(root) if root is not None else default_cache_root()
        self.root = candidate.expanduser().resolve(strict=False)
        _reject_trackable_worktree_location(self.root)

    def book_id_for(self, identity: str) -> str:
        import hashlib

        return f"book-{hashlib.sha256(identity.encode('utf-8')).hexdigest()[:24]}"

    def exists(self, book_id: str) -> bool:
        directory = self._book_dir(book_id)
        return all((directory / name).is_file() for name in ("metadata.json", "paragraphs.json", "vectors.npy"))

    def save(
        self,
        book_id: str,
        metadata: dict[str, Any],
        paragraphs: list[dict[str, Any]],
        vectors: np.ndarray,
    ) -> None:
        directory = self._book_dir(book_id)
        directory.mkdir(parents=True, exist_ok=True)
        _atomic_json(directory / "metadata.json", metadata)
        _atomic_json(directory / "paragraphs.json", paragraphs)
        _atomic_npy(directory / "vectors.npy", vectors)

    def load(self, book_id: str) -> CachedBook:
        directory = self._book_dir(book_id)
        try:
            metadata = json.loads((directory / "metadata.json").read_text(encoding="utf-8"))
            paragraphs = json.loads((directory / "paragraphs.json").read_text(encoding="utf-8"))
            vectors = np.load(directory / "vectors.npy", allow_pickle=False)
        except FileNotFoundError as exc:
            raise WispError("book_not_indexed", "The requested local book index is unavailable.", status_code=404) from exc
        except (OSError, ValueError, json.JSONDecodeError) as exc:
            raise WispError("cache_corrupt", "A local book index is incomplete or corrupt.", status_code=500) from exc
        if not isinstance(metadata, dict) or not isinstance(paragraphs, list):
            raise WispError("cache_corrupt", "A local book index has an invalid structure.", status_code=500)
        if vectors.ndim != 2 or vectors.shape[0] != len(paragraphs):
            raise WispError("cache_corrupt", "A local book index has mismatched paragraphs and vectors.", status_code=500)
        if not np.isfinite(vectors).all():
            raise WispError("cache_corrupt", "A local book index contains invalid vectors.", status_code=500)
        return CachedBook(metadata=metadata, paragraphs=paragraphs, vectors=np.asarray(vectors, dtype=np.float32))

    def list_books(self, *, limit: int = _MAX_LIBRARY_ITEMS) -> list[dict[str, Any]]:
        """List cached indexes without loading paragraph text or vector arrays.

        An interrupted/invalid cache is surfaced as an unavailable library row
        rather than being deleted or silently hidden.  No source EPUB path is
        stored or returned.
        """

        if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= _MAX_LIBRARY_ITEMS:
            raise WispError(
                "invalid_list_limit",
                f"List limits must be between 1 and {_MAX_LIBRARY_ITEMS}.",
            )
        books_root = self.root / "books"
        try:
            if not books_root.exists():
                return []
            directories = sorted(
                (
                    entry
                    for entry in books_root.iterdir()
                    if entry.is_dir() and _BOOK_ID_RE.fullmatch(entry.name)
                ),
                key=lambda entry: entry.name,
            )[:limit]
        except OSError as exc:
            raise WispError(
                "cache_unavailable",
                "The private indexed-book library could not be read.",
                status_code=500,
            ) from exc

        summaries: list[dict[str, Any]] = []
        for directory in directories:
            try:
                summaries.append(self.get_book_summary(directory.name))
            except WispError:
                summaries.append(
                    {
                        "book_id": directory.name,
                        "status": "unavailable",
                        "restorable": False,
                        "source_epub_required": False,
                    }
                )
        return summaries

    def get_book_summary(self, book_id: str) -> dict[str, Any]:
        """Return the metadata needed to reopen an existing local index."""

        directory = self._book_dir(book_id)
        metadata_path = directory / "metadata.json"
        required_paths = (metadata_path, directory / "paragraphs.json", directory / "vectors.npy")
        try:
            if not directory.is_dir():
                raise WispError(
                    "book_not_indexed",
                    "The requested local book index is unavailable.",
                    status_code=404,
                )
            if not all(path.is_file() for path in required_paths):
                raise WispError(
                    "cache_corrupt",
                    "A local book index is incomplete or corrupt.",
                    status_code=500,
                )
            if metadata_path.stat().st_size > _MAX_METADATA_BYTES:
                raise WispError(
                    "cache_corrupt",
                    "A local book index has invalid metadata.",
                    status_code=500,
                )
            metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
        except WispError:
            raise
        except (OSError, UnicodeError, json.JSONDecodeError) as exc:
            raise WispError(
                "cache_corrupt",
                "A local book index has invalid metadata.",
                status_code=500,
            ) from exc

        if not isinstance(metadata, dict) or metadata.get("book_id") != book_id:
            raise WispError(
                "cache_corrupt",
                "A local book index has invalid metadata.",
                status_code=500,
            )
        title = metadata.get("title")
        authors = metadata.get("authors")
        paragraph_count = metadata.get("paragraph_count")
        selected_section_ids = metadata.get("selected_section_ids")
        model = metadata.get("model")
        if (
            not isinstance(title, str)
            or not isinstance(authors, list)
            or any(not isinstance(author, str) for author in authors)
            or isinstance(paragraph_count, bool)
            or not isinstance(paragraph_count, int)
            or paragraph_count < 0
            or not isinstance(selected_section_ids, list)
            or any(not isinstance(section_id, str) for section_id in selected_section_ids)
            or not isinstance(model, dict)
        ):
            raise WispError(
                "cache_corrupt",
                "A local book index has invalid metadata.",
                status_code=500,
            )

        summary: dict[str, Any] = {
            "book_id": book_id,
            "identity_kind": "derived_book_index",
            "status": "indexed",
            "restorable": True,
            "source_epub_required": False,
            "title": title,
            "authors": authors,
            "language": metadata.get("language", ""),
            "epub_version": metadata.get("epub_version", ""),
            "paragraph_count": paragraph_count,
            "selected_section_ids": selected_section_ids,
            "policy_version": metadata.get("policy_version", ""),
            "model": model,
        }
        # Newer cache-policy fields are passed through only when present.  This
        # keeps old rapid-slice indexes reopenable after additive chunk-policy
        # changes without exposing local paths or paragraph text.
        for key in ("content_sha256", "chunk_count", "word_count", "sentence_count", "sentences_per_chunk", "chunking",
                    "format", "extraction_id", "extraction", "source_id"):
            if key in metadata:
                summary[key] = metadata[key]
        return summary

    def artifact_checksums(self, book_id: str) -> dict[str, str]:
        """Freeze or verify exact immutable files without exposing their paths."""
        directory = self._book_dir(book_id)
        checksums = {}
        try:
            for filename in ("metadata.json", "paragraphs.json", "vectors.npy"):
                digest = hashlib.sha256()
                with (directory / filename).open("rb") as stream:
                    while chunk := stream.read(1024 * 1024):
                        digest.update(chunk)
                checksums[filename] = digest.hexdigest()
        except FileNotFoundError as exc:
            raise WispError("book_not_indexed", "The requested local book index is unavailable.", status_code=404) from exc
        except OSError as exc:
            raise WispError("cache_unavailable", "The local book index could not be verified.", status_code=500) from exc
        return checksums

    def _book_dir(self, book_id: str) -> Path:
        if not _BOOK_ID_RE.fullmatch(book_id):
            raise WispError("invalid_book_id", "The local book identifier is invalid.")
        return self.root / "books" / book_id


def default_cache_root() -> Path:
    override = os.environ.get("WISP_RAPID_SLICE_DATA_DIR")
    if override:
        return Path(override).expanduser()
    local_app_data = os.environ.get("LOCALAPPDATA")
    if local_app_data:
        return Path(local_app_data) / "Wisp" / "rapid-epub-slice"
    return Path.home() / ".local" / "share" / "Wisp" / "rapid-epub-slice"


def _reject_trackable_worktree_location(root: Path) -> None:
    """Keep corpus-derived caches completely outside Git worktrees."""

    repository_root: Path | None = None
    for candidate in (root, *root.parents):
        try:
            if (candidate / ".git").exists():
                repository_root = candidate
                break
        except OSError:
            continue
    if repository_root is None:
        return
    raise WispError(
        "unsafe_cache_location",
        "Corpus-derived caches must live outside every Git worktree.",
    )


def _atomic_json(path: Path, value: object) -> None:
    encoded = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    descriptor, temp_name = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(encoded)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp_name, path)
    finally:
        try:
            os.unlink(temp_name)
        except FileNotFoundError:
            pass


def _atomic_npy(path: Path, value: np.ndarray) -> None:
    descriptor, temp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".npy", dir=path.parent)
    os.close(descriptor)
    try:
        np.save(temp_name, np.ascontiguousarray(value, dtype=np.float32), allow_pickle=False)
        os.replace(temp_name, path)
    finally:
        try:
            os.unlink(temp_name)
        except FileNotFoundError:
            pass


_EXTENDED_PREFIX = chr(92) * 2 + "?" + chr(92)


def resolves_to_itself(path: Path) -> bool:
    """True when ``path`` is already its own fully resolved location.

    On Windows ``Path.resolve()`` answers with the extended-length prefix while
    another thread is creating the directory chain, and without it otherwise.
    Both name the same location, so the prefix is normalised away; a symlink or
    junction still resolves elsewhere and is still refused.
    """
    resolved = str(path.resolve())
    if resolved.startswith(_EXTENDED_PREFIX) and not resolved.startswith(_EXTENDED_PREFIX + "UNC" + chr(92)):
        resolved = resolved[len(_EXTENDED_PREFIX):]
    return os.path.normcase(resolved) == os.path.normcase(str(path))
