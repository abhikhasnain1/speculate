"""Project export: the `.speculate` archive (format in docs/project-archive-format.md).

An archive is a zip with a manifest, plain files and JSON. It is written through an explicit mapping from the
library's rows to archive records (`Records`), never by dumping tables, so it survives changes to the SQLite schema:
a column the mapping does not name is not exported, and one it names that a future schema drops is simply written as
null. Import lives in `archive_import.py` and reads the same records.

Source book files are stored as they are (never converted). Everything else is JSON, JSONL, Markdown, CSV or NPY.
"""
from __future__ import annotations

import csv
import hashlib
import io
import json
import os
import re
import time
import uuid
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Iterable, Iterator

import numpy as np

from ..errors import WispError
from . import archive_theme_words as theme_words
from .embedding_options import db_options
from .extract import SUPPORTED_SUFFIXES
from .util import dumps, err, loads, new_id, now, sha256_file, sha256_text

FORMAT = "speculate-project"
FORMAT_VERSION = 1
EXTENSION = ".speculate"
APP_NAME = "Speculate"


def app_version() -> str:
    """The version of the running app. The desktop shell, which knows it (the installed package's own version), hands it to
    the engine it starts in SPECULATE_APP_VERSION; an engine run on its own, as in tests, says "dev" instead of a number."""
    return (os.environ.get("SPECULATE_APP_VERSION") or "").strip()[:40] or "dev"


# Limits applied when reading an archive from an untrusted source (see archive_import.py).
MAX_MEMBERS = 200_000
MAX_MANIFEST_BYTES = 64 * 1024 * 1024
MAX_JSON_BYTES = 1024 * 1024 * 1024
MAX_SOURCE_BYTES = 2 * 1024 * 1024 * 1024
MAX_IMAGE_BYTES = 64 * 1024 * 1024
MAX_VECTOR_BYTES = 8 * 1024 * 1024 * 1024
MAX_TOTAL_BYTES = 64 * 1024 * 1024 * 1024
MAX_RATIO = 1000            # uncompressed / compressed, for members over 1 MiB: beyond this it is a zip bomb
BLOCK = 1024 * 1024

SOURCE_FORMATS = tuple(dict.fromkeys(SUPPORTED_SUFFIXES.values()))   # every kind the importer reads, so an export never outruns an import
ZINE_FORMATS = ("mini8", "two_sheet16", "reader")
STORED_SUFFIXES = {".epub", ".pdf", ".png", ".jpg", ".jpeg", ".zip"}   # already compressed

# Per-source settings other packages add (for example passage exclusions): `export(db, source_id) -> dict` is merged into
# the source entry's `settings` object, `restore(db, source_id, settings)` is called after the source is created or reused.
source_settings_exporters: list[Callable[[Any, str], dict]] = []
source_settings_importers: list[Callable[[Any, str, dict], None]] = []


def archive_error(code: str, message: str, status: int = 422, **context: Any) -> WispError:
    return err(code, message, status, **context)


# ---------------------------------------------------------------------------------------------- names
def slug(text: str, limit: int = 40) -> str:
    plain = re.sub(r"['‘’ʼ`]", "", (text or "").casefold())     # "What's" is "whats", not "what-s"
    out = re.sub(r"[^a-z0-9]+", "-", plain.encode("ascii", "ignore").decode()).strip("-")[:limit].strip("-")
    return out or "item"


def safe_filename(name: str, limit: int = 80) -> str:
    """A file name safe inside a zip and on every platform: word characters, dots, spaces and hyphens only."""
    stem = re.sub(r"[^\w .\-]+", "_", name, flags=re.UNICODE).strip(" .")[:limit].strip(" .")
    return stem or "file"


def sha_of_json(value: Any) -> str:
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()


def walk_refs(node: Any) -> Iterator[tuple[str, str]]:
    """References a zine's JSON holds to other library items: ('variant', id), ('group', id), ('asset', sha256)."""
    if isinstance(node, dict):
        for key, value in node.items():
            if key == "variant_id" and isinstance(value, str):
                yield "variant", value
            elif key == "group_id" and isinstance(value, str):
                yield "group", value
            elif key == "asset_id" and isinstance(value, str):
                yield "asset", value
            else:
                yield from walk_refs(value)
    elif isinstance(node, list):
        for value in node:
            yield from walk_refs(value)


def remap_refs(node: Any, variants: dict, groups: dict, chunks: dict) -> Any:
    """A copy of a zine's JSON with variant ids, group ids and the chunk ids of a context frame's `members` mapped."""
    if isinstance(node, dict):
        out: dict = {}
        for key, value in node.items():
            if key == "variant_id" and isinstance(value, str):
                out[key] = variants.get(value, value)
            elif key == "group_id" and isinstance(value, str):
                out[key] = groups.get(value, value)
            elif key == "members" and isinstance(value, list) and "group_id" in node:
                out[key] = [chunks.get(x, x) if isinstance(x, str) else x for x in value]
            else:
                out[key] = remap_refs(value, variants, groups, chunks)
        return out
    if isinstance(node, list):
        return [remap_refs(v, variants, groups, chunks) for v in node]
    return node


# ---------------------------------------------------------------------------------------------- records
class Records:
    """The explicit mapping from library rows to archive records, and the content keys used to tell whether an item
    that already exists in a library is the same as the one in an archive."""

    def __init__(self, db: Any, root: Path) -> None:
        self.db = db
        self.root = root

    # ----- sources
    def source(self, row: Any) -> dict:
        settings: dict = {}
        for hook in source_settings_exporters:
            settings.update(hook(self.db, row["id"]) or {})
        return {"id": row["id"], "title": row["title"], "authors": loads(row["authors"], []), "tags": loads(row["tags"], []),
                "metadata": loads(row["metadata"], {}), "format": row["format"], "sha256": row["sha256"],
                "size_bytes": row["size_bytes"], "original_name": Path(row["path"]).name, "imported_at": row["imported_at"],
                "trashed": bool(row["deleted_at"]), "settings": settings}

    # ----- collections
    def collection(self, row: Any, sources: set[str] | None = None) -> dict:
        members = [{"source_id": m["source_id"], "added_at": m["added_at"], "removed_at": m["removed_at"]}
                   for m in self.db.all("SELECT * FROM collection_member WHERE collection_id=? ORDER BY added_at, rowid", (row["id"],))
                   if sources is None or m["source_id"] in sources]
        rec = {"id": row["id"], "name": row["name"], "description": row["description"], "tags": loads(row["tags"], []),
               "created_at": row["created_at"], "trashed": bool(row["deleted_at"]), "members": members}
        rec["content_key"] = self.collection_key(members)
        return rec

    @staticmethod
    def collection_key(members: list[dict], source_map: dict | None = None) -> str:
        active = sorted((source_map or {}).get(m["source_id"], m["source_id"]) for m in members if not m.get("removed_at"))
        return sha_of_json(["collection", active])

    # ----- texts and variants
    def text(self, row: Any) -> tuple[dict, dict]:
        """(text.json record, variants.json record). Variants in the trash are not carried."""
        variants = []
        for v in self.db.all("SELECT * FROM variant WHERE text_id=? AND deleted_at IS NULL ORDER BY created_at, rowid", (row["id"],)):
            changes = [{"id": c["id"], "revision": c["revision"], "kind": c["kind"], "char_start": c["char_start"],
                        "char_end": c["char_end"], "before": c["before"], "after": c["after"], "pos": c["pos"],
                        "group_id": c["group_id"], "chunk_id": c["chunk_id"], "chunk_char_start": c["chunk_char_start"],
                        "chunk_char_end": c["chunk_char_end"], "rank": c["rank"], "score": c["score"],
                        "undoes": c["undoes"], "created_at": c["created_at"]}
                       for c in self.db.all("SELECT * FROM variant_change WHERE variant_id=? ORDER BY revision", (v["id"],))]
            same_base = v["base_text"] == row["original_text"]
            variants.append({
                "id": v["id"], "parent_id": v["parent_variant_id"], "name": v["name"], "group_id": v["group_id"],
                "base_is_original": same_base, "base_text": None if same_base else v["base_text"],
                "base_page_breaks": loads(v["base_page_breaks"], []), "base_format": loads(v["base_format"], None),
                "current_text": v["current_text"], "current_format": loads(v["current_format"], None),
                "page_breaks": loads(v["page_breaks"], []), "revision": v["revision"],
                "mark_theme": v["mark_theme"], "passage_theme": v["passage_theme"],
                "created_at": v["created_at"], "updated_at": v["updated_at"], "changes": changes})
        text = {"id": row["id"], "title": row["title"], "authors": loads(row["authors"], []), "tags": loads(row["tags"], []),
                "metadata": loads(row["metadata"], {}), "original_sha256": row["sha256"],
                "page_breaks": loads(row["page_breaks"], []), "created_at": row["created_at"],
                "trashed": bool(row["deleted_at"]), "markdown": "text.md", "variants": "variants.json"}
        text["content_key"] = self.text_key(text["original_sha256"], variants)
        return text, {"variants": variants}

    @staticmethod
    def text_key(original_sha: str, variants: list[dict], group_map: dict | None = None, chunk_map: dict | None = None) -> str:
        gm, cm = group_map or {}, chunk_map or {}
        digest = []
        for v in sorted(variants, key=lambda x: x["id"]):
            digest.append([v["id"], v["revision"], sha256_text(v["current_text"]), gm.get(v["group_id"], v["group_id"]),
                           sha_of_json(v["current_format"]),
                           sha_of_json([[c["id"], c["revision"], c["kind"], c["before"], c["after"],
                                         cm.get(c["chunk_id"], c["chunk_id"])] for c in v["changes"]])])
        return sha_of_json(["text", original_sha, digest])

    # ----- databases
    def database(self, row: Any) -> dict:
        members = [{"source_id": m["source_id"], "source_sha256_at_embed": m["source_sha256_at_embed"],
                    "chunk_count": m["chunk_count"], "embedded_at": m["embedded_at"],
                    "removed_from_collection": bool(m["removed_from_collection"]),
                    "exclusions_hash": m["exclusions_hash"]}
                   for m in self.db.all("SELECT * FROM db_member WHERE db_id=? ORDER BY embedded_at, rowid", (row["id"],))]
        count = self.db.one("SELECT COUNT(*) AS n FROM chunk WHERE db_id=?", (row["id"],))["n"]
        rec = {"id": row["id"], "title": row["title"], "description": row["description"], "tags": loads(row["tags"], []),
               "kind": row["kind"], "collection_id": row["collection_id"],
               "embedding": {"model": row["model"], "model_digest": row["model_digest"], "dimension": row["dimension"],
                             "options": db_options(row)},
               "chunking": loads(row["chunking"], {}), "pinned": bool(row["pinned"]), "sort_order": row["sort_order"],
               "created_at": row["created_at"], "trashed": bool(row["deleted_at"]), "members": members,
               "passage_count": count}
        rec["content_key"] = self.database_key(row["id"], row["model"], rec["chunking"], db_options(row))
        # Saved themes (3A) travel with their database. The word vectors are a cache and are rebuilt, so they do not.
        rec["themes"] = [{"name": t["name"], "spec": loads(t["spec"], {}), "created_at": t["created_at"]}
                         for t in self.db.all("SELECT * FROM theme WHERE db_id=? ORDER BY created_at, rowid", (row["id"],))]
        return rec

    def database_key(self, db_id: str, model: str, chunking: Any, options: dict | None = None) -> str:
        h = hashlib.sha256()
        for r in self.db.all("SELECT id FROM chunk WHERE db_id=? ORDER BY global_seq", (db_id,)):
            h.update(r["id"].encode())
            h.update(b"\n")
        key = ["database", model, chunking, h.hexdigest()]
        if options and any(options.values()):       # a database with no options keeps the key it always had
            key.append(options)
        return sha_of_json(key)

    def passages(self, db_id: str) -> Iterator[dict]:
        for i, r in enumerate(self.db.all("SELECT * FROM chunk WHERE db_id=? ORDER BY global_seq", (db_id,))):
            yield {"id": r["id"], "source_id": r["source_id"], "seq": r["seq"], "global_seq": r["global_seq"], "row": i,
                   "text": r["text"], "char_start": r["char_start"], "char_end": r["char_end"],
                   "page_start": r["page_start"], "page_end": r["page_end"], "section_label": r["section_label"],
                   "source_snapshot": loads(r["source_snapshot"], {})}

    # ----- groups
    def group(self, row: Any) -> dict:
        members = [{"chunk_id": m["chunk_id"], "rank": m["rank"], "score": m["score"], "excluded": bool(m["excluded"])}
                   for m in self.db.all("SELECT * FROM group_member WHERE group_id=? ORDER BY rank, rowid", (row["id"],))]
        rec = {"id": row["id"], "name": row["name"], "description": row["description"], "db_id": row["db_id"],
               "query": loads(row["query"], None), "query_text": row["query_text"], "model": row["model"],
               "top_n": row["top_n"], "per_source": bool(row["per_source"]), "created_at": row["created_at"],
               "trashed": bool(row["deleted_at"]), "members": members}
        rec["content_key"] = self.group_key(rec)
        return rec

    @staticmethod
    def group_key(rec: dict, db_map: dict | None = None, chunk_map: dict | None = None) -> str:
        dm, cm = db_map or {}, chunk_map or {}
        return sha_of_json(["group", dm.get(rec["db_id"], rec["db_id"]), rec["query_text"], rec["top_n"],
                            [[cm.get(m["chunk_id"], m["chunk_id"]), m["rank"], m["excluded"]] for m in rec["members"]]])

    # ----- saved labels (3B): they belong to a database and travel with it
    @staticmethod
    def label_key(rec: dict, db_map: dict | None = None, chunk_map: dict | None = None, source_map: dict | None = None) -> str:
        dm, cm, sm = db_map or {}, chunk_map or {}, source_map or {}
        seed = rec.get("seed") or {}
        return sha_of_json(["label", dm.get(rec["db_id"], rec["db_id"]), rec["name"],
                            [cm.get(x, x) for x in rec["like"]], [cm.get(x, x) for x in rec["unlike"]],
                            [seed.get("field"), seed.get("value"), seed.get("others_as_counter"),
                             [sm.get(x, x) for x in seed.get("like_sources", [])]]])

    # ----- zines
    def zine(self, row: Any) -> dict:
        rec = {"id": row["id"], "title": row["title"], "description": row["description"], "format": row["format"],
               "page_size": row["page_size"], "custom_mm": loads(row["custom_mm"], None), "theme": loads(row["theme"], {}),
               "pages": loads(row["pages"], []), "pages_v1": loads(row["pages_v1"], None), "riso": loads(row["riso"], {}),
               "version": row["version"], "revision": row["revision"], "created_at": row["created_at"],
               "updated_at": row["updated_at"], "trashed": bool(row["deleted_at"])}
        rec["content_key"] = self.zine_key(rec)
        return rec

    @staticmethod
    def zine_key(rec: dict) -> str:
        return sha_of_json(["zine", rec["revision"], rec["format"], rec["pages"], rec["theme"], rec["riso"]])


# ---------------------------------------------------------------------------------------------- writer
class _HashingWriter:
    def __init__(self, raw: Any) -> None:
        self.raw, self.digest, self.size = raw, hashlib.sha256(), 0

    def write(self, data: Any) -> int:
        view = memoryview(data).cast("B")
        self.digest.update(view)
        self.size += len(view)
        return self.raw.write(view)

    def flush(self) -> None:
        pass


class ArchiveWriter:
    def __init__(self, target: Path) -> None:
        self.target = target
        self.zf = zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=6, allowZip64=True)
        self.files: dict[str, dict] = {}

    def _info(self, name: str, stored: bool) -> zipfile.ZipInfo:
        info = zipfile.ZipInfo(name, date_time=time.localtime()[:6])
        info.compress_type = zipfile.ZIP_STORED if stored or Path(name).suffix.casefold() in STORED_SUFFIXES else zipfile.ZIP_DEFLATED
        info.external_attr = 0o644 << 16
        return info

    def record(self, name: str, writer: _HashingWriter) -> None:
        self.files[name] = {"sha256": writer.digest.hexdigest(), "size": writer.size}

    def add_bytes(self, name: str, data: bytes, stored: bool = False) -> None:
        with self.zf.open(self._info(name, stored), "w", force_zip64=len(data) > 1 << 30) as raw:
            w = _HashingWriter(raw)
            w.write(data)
        self.record(name, w)

    def add_json(self, name: str, value: Any, *, indent: int | None = 1) -> None:
        self.add_bytes(name, json.dumps(value, ensure_ascii=False, indent=indent, allow_nan=False).encode("utf-8"))

    def add_lines(self, name: str, lines: Iterable[dict], check: Callable[[], None]) -> None:
        with self.zf.open(self._info(name, False), "w", force_zip64=True) as raw:
            w = _HashingWriter(raw)
            for n, line in enumerate(lines):
                if n % 500 == 0:
                    check()
                w.write((json.dumps(line, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n").encode("utf-8"))
        self.record(name, w)

    def add_npy(self, name: str, array: np.ndarray) -> None:
        with self.zf.open(self._info(name, False), "w", force_zip64=True) as raw:
            w = _HashingWriter(raw)
            np.save(w, np.ascontiguousarray(array), allow_pickle=False)
        self.record(name, w)

    def add_file(self, name: str, path: Path, check: Callable[[], None]) -> None:
        with path.open("rb") as src, self.zf.open(self._info(name, False), "w", force_zip64=True) as raw:
            w = _HashingWriter(raw)
            while block := src.read(BLOCK):
                check()
                w.write(block)
        self.record(name, w)

    def close(self) -> None:
        self.zf.close()


# ---------------------------------------------------------------------------------------------- export
@dataclass
class Closure:
    sources: dict[str, Any] = field(default_factory=dict)       # id -> row
    collections: dict[str, Any] = field(default_factory=dict)
    databases: dict[str, Any] = field(default_factory=dict)
    groups: dict[str, Any] = field(default_factory=dict)
    texts: dict[str, Any] = field(default_factory=dict)
    zines: dict[str, Any] = field(default_factory=dict)
    assets: dict[str, Path] = field(default_factory=dict)        # sha256 -> file
    items: list[dict] = field(default_factory=list)             # the project's own items, as {kind, id, added_at}
    skipped: list[str] = field(default_factory=list)            # what could not be carried, in words
    stale: list[dict] = field(default_factory=list)             # project items in the Trash or gone: {kind, id, name}


class Exporter:
    def __init__(self, service: Any) -> None:
        self.service = service
        self.db = service.db
        self.root = Path(service.root)
        self.records = Records(self.db, self.root)

    # ----- what a project holds, and what that depends on
    def closure(self, project_id: str) -> tuple[Any, Closure]:
        project = self.service.library.get_project(project_id)
        c = Closure()
        for it in self.db.all("SELECT * FROM project_item WHERE project_id=? ORDER BY added_at, rowid", (project_id,)):
            kind, item_id = it["item_kind"], it["item_id"]
            table = {"source": "source_text", "collection": "collection", "db": "embedding_db", "group": "paragraph_group",
                     "text": "editable_text", "variant": "variant", "zine": "zine"}[kind]
            row = self.db.one(f"SELECT * FROM {table} WHERE id=?", (item_id,))
            if row is None or row["deleted_at"]:
                name = self._stale_name(kind, row)
                c.stale.append({"kind": kind, "id": item_id, "name": name})
                c.skipped.append(f"{'The ' + kind + ' ' + name if name else 'A ' + kind} in this project is in the Trash or gone, "
                                 "so it is not in the export. Remove it from the project, or restore it from the Trash.")
                continue
            c.items.append({"kind": kind, "id": item_id, "added_at": it["added_at"]})
            self._add(c, kind, row)
        # dependencies, until nothing new turns up
        while True:
            before = (len(c.sources), len(c.collections), len(c.databases), len(c.groups), len(c.texts), len(c.zines))
            for z in list(c.zines.values()):
                for kind, ref in walk_refs([loads(z["pages"], []), loads(z["theme"], {})]):
                    if kind == "variant":
                        v = self.db.one("SELECT * FROM variant WHERE id=?", (ref,))
                        if v is not None and not v["deleted_at"]:
                            self._add(c, "text", self.db.one("SELECT * FROM editable_text WHERE id=?", (v["text_id"],)), dependency=True)
                    elif kind == "group":
                        g = self.db.one("SELECT * FROM paragraph_group WHERE id=?", (ref,))
                        if g is not None:
                            self._add(c, "group", g, dependency=True)
                    elif kind == "asset" and ref not in c.assets:
                        path = self.service.zines.resolver.asset_path(ref) if re.fullmatch(r"[0-9a-f]{64}", ref) else None
                        if path is not None:
                            c.assets[ref] = path
                        else:
                            c.skipped.append("An image used in a zine is missing from the library, so it is not in the export.")
            for t in list(c.texts.values()):
                for v in self.db.all("SELECT group_id FROM variant WHERE text_id=? AND deleted_at IS NULL AND group_id IS NOT NULL", (t["id"],)):
                    self._add(c, "group", self.db.one("SELECT * FROM paragraph_group WHERE id=?", (v["group_id"],)), dependency=True)
            for g in list(c.groups.values()):
                self._add(c, "db", self.db.one("SELECT * FROM embedding_db WHERE id=?", (g["db_id"],)), dependency=True)
            for d in list(c.databases.values()):
                for m in self.db.all("SELECT source_id FROM db_member WHERE db_id=?", (d["id"],)):
                    self._add(c, "source", self.db.one("SELECT * FROM source_text WHERE id=?", (m["source_id"],)), dependency=True)
                if d["collection_id"]:
                    self._add(c, "collection", self.db.one("SELECT * FROM collection WHERE id=?", (d["collection_id"],)), dependency=True)
            for col in list(c.collections.values()):
                for m in self.db.all("SELECT source_id FROM collection_member WHERE collection_id=? AND removed_at IS NULL", (col["id"],)):
                    row = self.db.one("SELECT * FROM source_text WHERE id=?", (m["source_id"],))
                    if row is not None and not row["deleted_at"]:
                        self._add(c, "source", row, dependency=True)
            if before == (len(c.sources), len(c.collections), len(c.databases), len(c.groups), len(c.texts), len(c.zines)):
                break
        return project, c

    def _stale_name(self, kind: str, row: Any) -> str:
        """What a trashed project item is called, in words (empty when it is gone altogether)."""
        if row is None:
            return ""
        if kind == "variant":
            text = self.db.one("SELECT title FROM editable_text WHERE id=?", (row["text_id"],))
            return f"“{row['name']}”" + (f" of “{text['title']}”" if text else "")
        for col in ("title", "name"):
            if col in row.keys() and row[col]:
                return f"“{row[col]}”"
        return ""

    def _add(self, c: Closure, kind: str, row: Any, dependency: bool = False) -> None:
        if row is None:
            return
        if kind == "variant":
            row = self.db.one("SELECT * FROM editable_text WHERE id=?", (row["text_id"],))
            kind = "text"
        bucket = {"source": c.sources, "collection": c.collections, "db": c.databases, "group": c.groups,
                  "text": c.texts, "zine": c.zines}[kind]
        bucket.setdefault(row["id"], row)

    # ----- planning (what the export dialog shows)
    def plan(self, project_id: str) -> dict:
        project, c = self.closure(project_id)
        book_bytes = book_files = 0
        for row in c.sources.values():
            path = Path(row["path"])
            if row["status"] == "ok" and path.is_file() and not path.is_symlink():
                book_bytes += row["size_bytes"]
                book_files += 1
        return {"project_id": project_id, "name": project["name"],
                "counts": {"sources": len(c.sources), "collections": len(c.collections), "databases": len(c.databases),
                           "groups": len(c.groups), "texts": len(c.texts), "zines": len(c.zines), "images": len(c.assets)},
                "book_files": book_files, "book_file_bytes": book_bytes,
                "passages": sum(self.db.one("SELECT COUNT(*) AS n FROM chunk WHERE db_id=?", (d,))["n"] for d in c.databases),
                **theme_words.plan_for(self.service, list(c.databases)),
                "warnings": sorted(set(c.skipped)), "stale_items": c.stale}

    # ----- writing
    def export(self, project_id: str, target: Path, include_book_files: bool, check: Callable[[], None],
               progress: Callable[..., None], include_theme_words: bool = True) -> dict:
        progress("gathering", 0, 0)
        project, c = self.closure(project_id)
        warnings = sorted(set(c.skipped))
        total = (len(c.sources) if include_book_files else 0) + len(c.texts) + len(c.databases) + len(c.zines) + len(c.assets) + 3  # + collections, groups, finishing
        done = 0

        def step(stage: str) -> None:
            nonlocal done
            done += 1
            check()
            progress(stage, done, total)

        partial = target.with_name(target.name + f".{uuid.uuid4().hex[:8]}.part")
        out = ArchiveWriter(partial)
        contents: dict[str, list] = {k: [] for k in ("sources", "collections", "texts", "databases", "groups", "labels", "zines", "images")}
        try:
            # tags used by anything in the archive
            tag_names: dict[str, None] = {}

            def use_tags(names: list[str]) -> None:
                for n in names:
                    tag_names.setdefault(n, None)

            use_tags(loads(project["tags"], []))

            # sources and book files
            catalog_rows: list[dict] = []
            for sid, row in c.sources.items():
                rec = self.records.source(row)
                use_tags(rec["tags"])
                rec["file"] = None
                path = Path(row["path"])
                has_file = False
                if include_book_files:
                    if path.is_file() and not path.is_symlink() and sha256_file(path) == row["sha256"]:
                        member = f"sources/files/{row['sha256'][:12]}-{safe_filename(path.name)}"
                        out.add_file(member, path, check)
                        rec["file"] = member
                        has_file = True
                    else:
                        warnings.append(f"The book file for “{row['title']}” is missing or has changed, so it is not in the export.")
                    step("sources")
                contents["sources"].append(rec)
                catalog_rows.append({"rec": rec, "has_file": has_file})
            out.add_bytes("sources/catalog.csv", self._catalog(catalog_rows))
            out.add_json("sources/index.json", {"sources": contents["sources"]}, indent=None)

            # collections
            col_records = []
            for col in c.collections.values():
                rec = self.records.collection(col, set(c.sources))
                use_tags(rec["tags"])
                col_records.append(rec)
            out.add_json("collections.json", {"collections": col_records})
            contents["collections"] = [{"id": r["id"], "name": r["name"]} for r in col_records]
            step("collections")

            # texts
            used_dirs: set[str] = set()
            for t in c.texts.values():
                text, variants = self.records.text(t)
                use_tags(text["tags"])
                d = self._unique_dir(f"texts/{slug(t['title'])}-{t['id'][-6:].lower()}", used_dirs)
                out.add_bytes(f"{d}/text.md", t["original_text"].encode("utf-8"))
                out.add_json(f"{d}/text.json", text)
                out.add_json(f"{d}/variants.json", variants, indent=None)
                for n, v in enumerate(variants["variants"], 1):
                    out.add_bytes(f"{d}/variants/{n:02d}-{slug(v['name'])}.md", v["current_text"].encode("utf-8"))
                contents["texts"].append({"id": t["id"], "title": t["title"], "dir": d, "variants": len(variants["variants"])})
                step("texts")

            # databases
            for dbrow in c.databases.values():
                rec = self.records.database(dbrow)
                use_tags(rec["tags"])
                d = self._unique_dir(f"databases/{slug(dbrow['title'])}-{dbrow['id'][-6:].lower()}", used_dirs)
                entry = self._write_database(out, d, dbrow, rec, check, include_theme_words)
                contents["databases"].append(entry)
                step("databases")

            # groups
            for g in c.groups.values():
                rec = self.records.group(g)
                d = self._unique_dir(f"groups/{slug(g['name'])}-{g['id'][-6:].lower()}", used_dirs)
                out.add_json(f"{d}.json", rec, indent=None)
                contents["groups"].append({"id": g["id"], "name": g["name"], "file": f"{d}.json"})
            step("groups")

            # saved labels: every label of a database in the archive (examples by passage id, remapped on import)
            from .labels import labels_of
            for dbrow in c.databases.values():
                for rec in labels_of(self.service).records(dbrow["id"]):
                    rec["content_key"] = self.records.label_key(rec)
                    d = self._unique_dir(f"labels/{slug(rec['name'])}-{rec['id'][-6:].lower()}", used_dirs)
                    out.add_json(f"{d}.json", rec, indent=None)
                    contents["labels"].append({"id": rec["id"], "name": rec["name"], "db_id": rec["db_id"], "file": f"{d}.json"})

            # zines and their images
            for z in c.zines.values():
                rec = self.records.zine(z)
                d = self._unique_dir(f"zines/{slug(z['title'])}-{z['id'][-6:].lower()}", used_dirs)
                refs = {ref for kind, ref in walk_refs([rec["pages"], rec["theme"]]) if kind == "asset"}
                rec["images"] = [{"sha256": sha, "file": f"zines/images/{c.assets[sha].name}"} for sha in sorted(refs) if sha in c.assets]
                out.add_json(f"{d}/zine.json", rec, indent=None)
                contents["zines"].append({"id": z["id"], "title": z["title"], "dir": d})
                step("zines")
            for sha, path in c.assets.items():
                member = f"zines/images/{path.name}"
                out.add_file(member, path, check)
                contents["images"].append({"sha256": sha, "file": member})
                step("images")

            # tags, project, manifest
            registry = {r["name"].casefold(): r for r in self.db.all("SELECT name, color FROM tags")}
            tags = [{"name": registry[n.casefold()]["name"] if n.casefold() in registry else n,
                     "color": registry[n.casefold()]["color"] if n.casefold() in registry else None} for n in tag_names]
            out.add_json("tags.json", {"tags": tags})
            out.add_json("project.json", {"id": project["id"], "name": project["name"], "description": project["description"],
                                          "tags": loads(project["tags"], []), "created_at": project["created_at"],
                                          "items": c.items})
            check()
            manifest = {"format": FORMAT, "format_version": FORMAT_VERSION,
                        "written_by": {"app": APP_NAME, "app_version": app_version(),
                                       "engine_schema": self.db.schema_version},
                        "created_at": now(), "project": {"id": project["id"], "name": project["name"]},
                        "options": {"include_book_files": include_book_files, "include_theme_words": include_theme_words},
                        "contents": contents, "files": dict(sorted(out.files.items()))}
            manifest["contents"]["sources"] = [{k: s[k] for k in ("id", "title", "sha256", "size_bytes", "file")} for s in contents["sources"]]
            step("finishing")
            data = json.dumps(manifest, ensure_ascii=False, indent=1, allow_nan=False).encode("utf-8")
            info = zipfile.ZipInfo("manifest.json", date_time=time.localtime()[:6])
            info.compress_type, info.external_attr = zipfile.ZIP_DEFLATED, 0o644 << 16
            out.zf.writestr(info, data)
            out.close()
            os.replace(partial, target)
        except BaseException:
            try:
                out.close()
            except Exception:
                pass
            partial.unlink(missing_ok=True)
            raise
        size = target.stat().st_size
        counts = {k: len(v) for k, v in contents.items()}
        return {"path": str(target), "size_bytes": size, "counts": counts, "project_id": project_id,
                "project_name": project["name"], "include_book_files": include_book_files,
                "book_files": sum(1 for s in contents["sources"] if s["file"]), "theme_words": sum(1 for d in contents["databases"] if d.get("theme_words")), "passages": sum(d["passages"] for d in contents["databases"]),
                "warnings": sorted(set(warnings)), "app_version": app_version(), "format_version": FORMAT_VERSION}

    @staticmethod
    def _unique_dir(base: str, used: set[str]) -> str:
        name, n = base, 1
        while name in used:
            n += 1
            name = f"{base}-{n}"
        used.add(name)
        return name

    @staticmethod
    def _catalog(rows: list[dict]) -> bytes:
        """catalog.csv: one row per source, readable in a spreadsheet and by Sources → Import details."""
        fixed = ["file", "title", "author", "format", "sha256", "tags"]
        extra: list[str] = []
        for r in rows:
            for k in r["rec"]["metadata"]:
                if k not in fixed and k not in extra:
                    extra.append(k)
        buf = io.StringIO(newline="")
        w = csv.writer(buf)
        w.writerow(fixed + extra)
        for r in rows:
            s = r["rec"]
            w.writerow([s["file"] or "", s["title"], "; ".join(s["authors"]), s["format"], s["sha256"], "; ".join(s["tags"])]
                       + [s["metadata"].get(k, "") for k in extra])
        return ("﻿" + buf.getvalue()).encode("utf-8")

    def _write_database(self, out: ArchiveWriter, d: str, dbrow: Any, rec: dict, check: Callable[[], None],
                        include_theme_words: bool = False) -> dict:
        db_id = dbrow["id"]
        n = rec["passage_count"]
        out.add_lines(f"{d}/passages.jsonl", self.records.passages(db_id), check)
        vectors = cluster_vectors = None
        if n:
            index = self.service.embedding.index(db_id)
            out.add_npy(f"{d}/vectors.npy", index.matrix.astype(np.float32, copy=False))
            vectors = "vectors.npy"
            if db_options(dbrow)["clustering"]:     # the second vector set: same rows, same order
                out.add_npy(f"{d}/vectors.cluster.npy", self.service.embedding.cluster_matrix(index).astype(np.float32, copy=False))
                cluster_vectors = "vectors.cluster.npy"
        layouts = self._write_layouts(out, d, db_id, n, check)
        rec = {**rec, "model": dbrow["model"], "passages": "passages.jsonl", "vectors": vectors, "layouts": layouts}
        if cluster_vectors:
            rec["cluster_vectors"] = cluster_vectors
        words = theme_words.write(out, d, self.service, db_id, check) if include_theme_words and n else None
        if words:
            rec["theme_words"] = words
        out.add_json(f"{d}/database.json", rec)
        entry = {"id": db_id, "title": dbrow["title"], "dir": d, "passages": n,
                 "embedding_model": dbrow["model"], "dimension": dbrow["dimension"]}
        if words:
            entry["theme_words"] = words["words"]
        return entry

    def _write_layouts(self, out: ArchiveWriter, d: str, db_id: str, count: int, check: Callable[[], None]) -> str | None:
        """Every layout and regions file the database has for its current passages, whatever mode or parameters it was
        computed with. They are caches the engine checks before using them, so a file that does not fit is ignored."""
        folder = self.root / "projections" / db_id
        if not count or not folder.is_dir():
            return None
        prefix = f"{count}-"
        files = sorted(p for p in folder.iterdir()
                       if p.is_file() and not p.name.startswith(".") and p.name.startswith(prefix)
                       and re.fullmatch(r"[A-Za-z0-9._-]{1,200}", p.name) and p.stat().st_size <= MAX_VECTOR_BYTES)
        if not files:
            return None
        listed, layouts = [], []
        for p in files:
            member = f"{d}/layouts/{p.name}"
            out.add_file(member, p, check)
            kind = "json" if p.suffix == ".json" else "npy" if p.suffix == ".npy" else "other"
            listed.append({"name": p.name, "kind": kind, "bytes": p.stat().st_size})
            if p.name.endswith(".layout.json"):
                try:
                    layouts.append({"key": p.name[: -len(".layout.json")], "manifest": json.loads(p.read_text(encoding="utf-8"))})
                except (OSError, ValueError):
                    pass
        out.add_json(f"{d}/layouts/index.json", {"passage_count": count, "files": listed, "layouts": layouts})
        return "layouts/index.json"


# ------------------------------------------------------------------------------------------- 2B exclusions
def _export_exclusions(db: Any, source_id: str) -> dict:
    """What the creator left out of a source (markers, sections, single passages) travels in its settings."""
    from . import exclusions as exclusions_mod
    row = db.one("SELECT exclusions FROM source_text WHERE id=?", (source_id,))
    saved = exclusions_mod.load(row["exclusions"] if row else "")
    return {} if exclusions_mod.is_empty(saved) else {"exclusions": saved}


def _import_exclusions(db: Any, source_id: str, settings: dict) -> None:
    from . import exclusions as exclusions_mod
    raw = settings.get("exclusions")
    if not isinstance(raw, dict) or not isinstance(raw.get("sections", []), list) or not isinstance(raw.get("passages", []), list):
        return                                # absent or malformed: the source comes in with nothing left out
    stored = exclusions_mod.serialize(exclusions_mod.load(exclusions_mod.serialize(raw)))
    db.run("UPDATE source_text SET exclusions=? WHERE id=?", (stored, source_id))


source_settings_exporters.append(_export_exclusions)
source_settings_importers.append(_import_exclusions)

