"""Sources (referenced in place), collections, projects and trash."""
from __future__ import annotations

import os
import threading
from collections import OrderedDict
from pathlib import Path
from typing import Any

from ..errors import WispError
from .db import Database
from .tags import Tags
from . import exclusions as exclusions_mod
from .extract import MOBI_SUFFIXES, SUPPORTED_SUFFIXES, Extracted, extract, format_of
from .util import (clean_authors, clean_description, clean_metadata, clean_name, clean_tags, dumps, err, loads,
                   new_id, not_found, now, reject_unknown, sha256_file)

TRASH_KINDS = {
    "source": ("source_text", "title"), "collection": ("collection", "name"), "db": ("embedding_db", "title"),
    "group": ("paragraph_group", "name"), "text": ("editable_text", "title"), "variant": ("variant", "name"),
    "zine": ("zine", "title"), "project": ("project", "name"),
}
ITEM_TABLES = {k: v[0] for k, v in TRASH_KINDS.items() if k != "project"}


def source_dict(row) -> dict:
    return {"id": row["id"], "path": row["path"], "format": row["format"], "sha256": row["sha256"],
            "size_bytes": row["size_bytes"], "title": row["title"], "authors": loads(row["authors"], []),
            "tags": loads(row["tags"], []), "metadata": loads(row["metadata"], {}), "status": row["status"],
            "imported_at": row["imported_at"], "deleted_at": row["deleted_at"],
            "has_exclusions": bool(row["exclusions"])}


def collection_dict(row, members: int = 0) -> dict:
    return {"id": row["id"], "name": row["name"], "description": row["description"], "tags": loads(row["tags"], []),
            "created_at": row["created_at"], "deleted_at": row["deleted_at"], "member_count": members}


class Library:
    def __init__(self, db: Database) -> None:
        self.db = db
        self.tag_registry = Tags(db)
        self._extractions: OrderedDict[tuple, Extracted] = OrderedDict()
        self._lock = threading.Lock()

    def _tags_clean(self, value: Any) -> list[str]:
        return self.tag_registry.canon(clean_tags(value))

    # ----- sources -------------------------------------------------------
    def decorate_sources(self, sources: list[dict]) -> list[dict]:
        """Adds `collections` ([{id,name}], active memberships) and `databases` ([{id,title}], embedded in) to each source."""
        if not sources:
            return sources
        in_collections: dict[str, list[dict]] = {}
        for r in self.db.all("SELECT m.source_id, c.id, c.name FROM collection_member m JOIN collection c ON c.id=m.collection_id "
                             "WHERE m.removed_at IS NULL AND c.deleted_at IS NULL ORDER BY m.added_at, m.rowid"):
            in_collections.setdefault(r["source_id"], []).append({"id": r["id"], "name": r["name"]})
        in_databases: dict[str, list[dict]] = {}
        for r in self.db.all("SELECT d.source_id, e.id, e.title FROM db_member d JOIN embedding_db e ON e.id=d.db_id "
                             "WHERE e.deleted_at IS NULL ORDER BY d.embedded_at, e.rowid"):
            in_databases.setdefault(r["source_id"], []).append({"id": r["id"], "title": r["title"]})
        for item in sources:
            item["collections"] = in_collections.get(item["id"], [])
            item["databases"] = in_databases.get(item["id"], [])
        return sources

    def source_view(self, source_id: str) -> dict:
        return self.decorate_sources([source_dict(self.get_source(source_id))])[0]

    def get_source(self, source_id: str, *, include_deleted: bool = False):
        row = self.db.one("SELECT * FROM source_text WHERE id=?", (source_id,))
        if row is None or (row["deleted_at"] and not include_deleted):
            raise not_found("source", source_id)
        return row

    @staticmethod
    def _path(value: Any) -> Path:
        if not isinstance(value, str) or not value.strip() or len(value) > 4096:
            raise err("invalid_request", "path must be a file path string.", 422, field="path")
        return Path(value).expanduser().absolute()

    def _check_file(self, path: Path) -> None:
        if path.is_symlink() or not path.is_file():
            raise err("source_missing", "That file is not available as a regular file.", 404)
        format_of(path)

    def import_one(self, path_value: Any) -> tuple[dict, bool]:
        """Returns (source, created). Never copies the file."""
        path = self._path(path_value)
        self._check_file(path)
        existing = self.db.one("SELECT * FROM source_text WHERE path=? AND deleted_at IS NULL", (str(path),))
        if existing is not None:
            return source_dict(existing), False
        sha = sha256_file(path)
        fmt = format_of(path)
        extracted = extract(path)  # validates the file and guesses title/authors
        source_id = new_id("src")
        with self.db.tx():
            self.db.run("INSERT INTO source_text(id,path,format,sha256,size_bytes,title,authors,tags,metadata,status,imported_at) "
                        "VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                        (source_id, str(path), fmt, sha, path.stat().st_size, (extracted.title or path.stem)[:200],
                         dumps(extracted.authors), "[]", "{}", "ok", now()))
        return source_dict(self.get_source(source_id)), True

    def import_paths(self, paths: Any) -> dict:
        if not isinstance(paths, list) or not 1 <= len(paths) <= 500:
            raise err("invalid_request", "paths must list 1–500 files.", 422, field="paths")
        sources, errors = [], []
        for item in paths:
            try:
                source, created = self.import_one(item)
                source["already_imported"] = not created
                sources.append(source)
            except WispError as exc:
                errors.append({"path": item if isinstance(item, str) else None, **exc.as_detail()})
        return {"sources": self.decorate_sources(sources), "errors": errors}

    # ----- folder import -----------------------------------------------------
    PREFER = ("both", "epub", "txt")

    @staticmethod
    def _same_book_key(path: Path) -> tuple[str, str]:
        """Two files in one folder with the same name apart from the extension are taken to be one book."""
        return str(path.parent).casefold(), " ".join(path.stem.casefold().split())

    def scan_folder(self, folder: Path, prefer: str = "both") -> dict:
        """Everything importable under `folder` (recursively), which files look like one book in two formats, and what
        `prefer` would leave out: 'both' keeps every file, 'epub' or 'txt' keeps only that copy of a doubled book."""
        files: list[Path] = []
        unsupported: list[Path] = []
        for current, dirs, names in os.walk(folder, followlinks=False):
            dirs.sort()
            for filename in sorted(names):
                full = Path(current) / filename
                (files if full.suffix.casefold() in SUPPORTED_SUFFIXES else unsupported).append(full)
        groups: dict[tuple[str, str], list[Path]] = {}
        for f in files:
            groups.setdefault(self._same_book_key(f), []).append(f)
        rank = {"epub": ["epub", "docx", "md", "markdown", "txt", "pdf"],
                "txt": ["txt", "md", "markdown", "docx", "epub", "pdf"]}.get(prefer)
        keep, left_out = [], []
        for f in files:
            group = groups[self._same_book_key(f)]
            formats = {g.suffix.casefold() for g in group}
            if rank and len(formats) > 1:
                best = min((g for g in group), key=lambda g: rank.index(g.suffix.casefold()[1:]))
                if f.suffix.casefold() != best.suffix.casefold():
                    left_out.append(f)
                    continue
            keep.append(f)
        pairs = sum(1 for g in groups.values() if len({x.suffix.casefold() for x in g}) > 1)
        formats = {}
        for f in files:
            key = f.suffix.casefold()[1:]
            formats[key] = formats.get(key, 0) + 1
        subfolders = len({f.parent for f in files} - {folder})
        mobi = [p for p in unsupported if p.suffix.casefold() in MOBI_SUFFIXES]
        return {"files": files, "keep": keep, "left_out": left_out, "unsupported": unsupported, "same_book_pairs": pairs,
                "formats": formats, "subfolders": subfolders, "mobi": mobi}

    def _prefer(self, payload: dict) -> str:
        prefer = payload.get("prefer", "both")
        if prefer not in self.PREFER:
            raise err("invalid_request", "prefer must be both, epub or txt.", 422, field="prefer")
        return prefer

    def preview_folder(self, payload: dict) -> dict:
        """What an import of this folder would do, without importing anything."""
        reject_unknown(payload, {"path"})
        folder = self._path(payload.get("path"))
        if not folder.is_dir():
            raise err("folder_missing", "That folder is not available.", 404)
        have = {r["path"] for r in self.db.all("SELECT path FROM source_text WHERE deleted_at IS NULL")}
        scans = {p: self.scan_folder(folder, p) for p in self.PREFER}
        both = scans["both"]
        return {"path": str(folder), "name": folder.name or str(folder), "total_files": len(both["files"]),
                "formats": both["formats"], "subfolders": both["subfolders"], "same_book_pairs": both["same_book_pairs"],
                "unsupported": [str(p) for p in both["unsupported"]][:50], "unsupported_count": len(both["unsupported"]),
                "mobi": [str(p) for p in both["mobi"]][:50], "mobi_count": len(both["mobi"]),
                "already_imported": sum(1 for f in both["files"] if str(f) in have),
                "would_import": {p: len(scans[p]["keep"]) for p in self.PREFER},
                "author_folders": sorted({f.parent.name for f in both["files"] if f.parent != folder
                                          and f.suffix.casefold() == ".txt"})[:200]}

    def import_folder(self, payload: dict) -> dict:
        reject_unknown(payload, {"path", "name", "prefer", "author_from_folder"})
        folder = self._path(payload.get("path"))
        if not folder.is_dir():
            raise err("folder_missing", "That folder is not available.", 404)
        name = clean_name(payload["name"]) if payload.get("name") is not None else (folder.name or str(folder))
        prefer = self._prefer(payload)
        author_from_folder = payload.get("author_from_folder", False)
        if not isinstance(author_from_folder, bool):
            raise err("invalid_request", "author_from_folder must be true or false.", 422)
        scan = self.scan_folder(folder, prefer)
        sources, errors = [], []
        for full in scan["keep"]:
            try:
                source, created = self.import_one(str(full))
                if created and author_from_folder and not source["authors"] and full.parent != folder:
                    source = self.patch_source(source["id"], {"authors": [full.parent.name]})
                source["already_imported"] = not created
                sources.append(source)
            except WispError as exc:
                errors.append({"path": str(full), **exc.as_detail()})
        collection_id = new_id("col")
        stamp = now()
        with self.db.tx():
            self.db.run("INSERT INTO collection(id,name,description,tags,created_at) VALUES(?,?,?,?,?)",
                        (collection_id, name, "", "[]", stamp))
            self.db.many("INSERT INTO collection_member(collection_id,source_id,added_at) VALUES(?,?,?)",
                         [(collection_id, s["id"], stamp) for s in sources])
        return {"collection": self.collection(collection_id, with_members=True), "sources": self.decorate_sources(sources),
                "unsupported": [str(p) for p in scan["unsupported"]], "errors": errors,
                "mobi": [str(p) for p in scan["mobi"]],
                "left_out": [str(p) for p in scan["left_out"]]}

    def list_sources(self, q: str | None, tag: str | None) -> list[dict]:
        rows = self.db.all("SELECT * FROM source_text WHERE deleted_at IS NULL ORDER BY imported_at, rowid")
        out = []
        for row in rows:
            item = source_dict(row)
            if q:
                hay = " ".join([item["title"], item["path"], *item["authors"], *item["tags"]]).casefold()
                if q.casefold() not in hay:
                    continue
            if tag and tag.casefold() not in {t.casefold() for t in item["tags"]}:
                continue
            out.append(item)
        return self.decorate_sources(out)

    def patch_source(self, source_id: str, payload: dict) -> dict:
        reject_unknown(payload, {"title", "authors", "tags", "metadata"})
        self.get_source(source_id)
        sets, params = [], []
        if "title" in payload:
            sets.append("title=?"); params.append(clean_name(payload["title"], "title"))
        if "authors" in payload:
            sets.append("authors=?"); params.append(dumps(clean_authors(payload["authors"])))
        if "tags" in payload:
            sets.append("tags=?"); params.append(dumps(self._tags_clean(payload["tags"])))
        if "metadata" in payload:
            sets.append("metadata=?"); params.append(dumps(clean_metadata(payload["metadata"])))
        if sets:
            with self.db.tx():
                self.db.run(f"UPDATE source_text SET {','.join(sets)} WHERE id=?", (*params, source_id))
        return self.source_view(source_id)

    def verify(self, source_id: str) -> dict:
        row = self.get_source(source_id)
        path = Path(row["path"])
        if path.is_symlink() or not path.is_file():
            status = "missing"
        else:
            status = "ok" if sha256_file(path) == row["sha256"] else "changed"
        if status != row["status"]:
            with self.db.tx():
                self.db.run("UPDATE source_text SET status=? WHERE id=?", (status, source_id))
        return self.source_view(source_id)

    def relink(self, source_id: str, payload: dict) -> dict:
        reject_unknown(payload, {"path", "accept_changed"})
        row = self.get_source(source_id)
        path = self._path(payload.get("path"))
        self._check_file(path)
        accept = payload.get("accept_changed", False)
        if not isinstance(accept, bool):
            raise err("invalid_request", "accept_changed must be true or false.", 422)
        clash = self.db.one("SELECT id FROM source_text WHERE path=? AND deleted_at IS NULL AND id<>?", (str(path), source_id))
        if clash is not None:
            raise err("source_path_in_use", "Another source already uses that path.", 409, source_id=clash["id"])
        sha = sha256_file(path)
        if sha != row["sha256"] and not accept:
            raise err("source_changed", "That file's content differs from the original. Relink with accept_changed to use it for future embeddings.",
                      409, expected_sha256=row["sha256"], actual_sha256=sha)
        extract(path)
        with self.db.tx():
            self.db.run("UPDATE source_text SET path=?, sha256=?, size_bytes=?, format=?, status='ok' WHERE id=?",
                        (str(path), sha, path.stat().st_size, format_of(path), source_id))
        self._drop_cache(source_id)
        return self.source_view(source_id)

    def _drop_cache(self, source_id: str) -> None:
        with self._lock:
            for key in [k for k in self._extractions if k[0] == source_id]:
                del self._extractions[key]

    def verified_extraction(self, source_id: str) -> tuple[Any, Extracted]:
        """Extract a source only if its file still matches the stored hash."""
        row = self.get_source(source_id)
        path = Path(row["path"])
        if path.is_symlink() or not path.is_file():
            self._mark(source_id, "missing")
            raise err("source_missing", "The source file is missing. Relink it to a new path.", 409, source_id=source_id)
        stat = path.stat()
        key = (source_id, row["sha256"], stat.st_mtime_ns, stat.st_size)
        with self._lock:
            cached = self._extractions.get(key)
            if cached is not None:
                self._extractions.move_to_end(key)
                return row, cached
        if sha256_file(path) != row["sha256"]:
            self._mark(source_id, "changed")
            raise err("source_changed", "The source file changed since import. Verify or relink it first.", 409, source_id=source_id)
        extracted = extract(path)
        with self._lock:
            self._extractions[key] = extracted
            while len(self._extractions) > 4:
                self._extractions.popitem(last=False)
        return row, extracted

    def _mark(self, source_id: str, status: str) -> None:
        with self.db.tx():
            self.db.run("UPDATE source_text SET status=? WHERE id=?", (status, source_id))

    def source_text(self, source_id: str, offset: int, limit: int) -> dict:
        _, extracted = self.verified_extraction(source_id)
        text = extracted.text
        if offset > len(text):
            raise err("invalid_source_page", "That offset is beyond the source text.", 422)
        end = min(len(text), offset + limit)
        return {"source_id": source_id, "text": text[offset:end], "offset": offset,
                "next_offset": end if end < len(text) else None, "total": len(text)}

    # ----- passages left out (saved with the source) ----------------------------
    def saved_exclusions(self, source_id: str) -> dict:
        """What the creator left out of this source: markers, sections and single passages (see exclusions.py)."""
        return exclusions_mod.load(self.get_source(source_id)["exclusions"])

    def exclusions_fingerprint(self, source_id: str) -> str:
        return exclusions_mod.fingerprint(self.saved_exclusions(source_id))

    def save_exclusions(self, source_id: str, raw: Any) -> dict:
        """Checks the exclusions against the source's text and saves them. Returns the saved form and any stale anchors."""
        _, extracted = self.verified_extraction(source_id)
        clean, stale = exclusions_mod.normalize(raw, extracted.text)
        resolution = exclusions_mod.resolve(extracted, clean)
        if not exclusions_mod.kept_pieces(extracted, resolution):          # refuses an unusable result before anything is saved
            raise err("nothing_left", "Everything would be left out. Keep some of the text.", 409, source_id=source_id)
        with self.db.tx():
            self.db.run("UPDATE source_text SET exclusions=? WHERE id=?", (exclusions_mod.serialize(clean), source_id))
        return {"exclusions": clean, "stale": stale}

    # ----- collections ----------------------------------------------------
    def get_collection(self, collection_id: str, *, include_deleted: bool = False):
        row = self.db.one("SELECT * FROM collection WHERE id=?", (collection_id,))
        if row is None or (row["deleted_at"] and not include_deleted):
            raise not_found("collection", collection_id)
        return row

    def active_member_ids(self, collection_id: str) -> list[str]:
        rows = self.db.all("SELECT m.source_id FROM collection_member m JOIN source_text s ON s.id=m.source_id "
                           "WHERE m.collection_id=? AND m.removed_at IS NULL AND s.deleted_at IS NULL "
                           "ORDER BY m.added_at, m.rowid", (collection_id,))
        return [r["source_id"] for r in rows]

    def collection(self, collection_id: str, *, with_members: bool = False) -> dict:
        row = self.get_collection(collection_id, include_deleted=True)
        members = self.active_member_ids(collection_id)
        out = collection_dict(row, len(members))
        if with_members:
            out["sources"] = self.decorate_sources([source_dict(self.get_source(s)) for s in members])
        return out

    def list_collections(self) -> list[dict]:
        return [self.collection(r["id"], with_members=True) for r in self.db.all(
            "SELECT id FROM collection WHERE deleted_at IS NULL ORDER BY created_at, rowid")]

    def _members(self, source_ids: Any) -> list[str]:
        if not isinstance(source_ids, list) or len(source_ids) > 5000 or any(not isinstance(s, str) for s in source_ids):
            raise err("invalid_request", "source_ids must be a list of source ids.", 422, field="source_ids")
        ids = list(dict.fromkeys(source_ids))
        for sid in ids:
            self.get_source(sid)
        return ids

    def create_collection(self, payload: dict) -> dict:
        reject_unknown(payload, {"name", "description", "tags", "source_ids"})
        ids = self._members(payload.get("source_ids", []))
        collection_id, stamp = new_id("col"), now()
        with self.db.tx():
            self.db.run("INSERT INTO collection(id,name,description,tags,created_at) VALUES(?,?,?,?,?)",
                        (collection_id, clean_name(payload.get("name")), clean_description(payload.get("description")),
                         dumps(self._tags_clean(payload.get("tags"))), stamp))
            self.db.many("INSERT INTO collection_member(collection_id,source_id,added_at) VALUES(?,?,?)",
                         [(collection_id, s, stamp) for s in ids])
        return self.collection(collection_id, with_members=True)

    def patch_collection(self, collection_id: str, payload: dict) -> dict:
        reject_unknown(payload, {"name", "description", "tags"})
        self.get_collection(collection_id)
        sets, params = [], []
        if "name" in payload:
            sets.append("name=?"); params.append(clean_name(payload["name"]))
        if "description" in payload:
            sets.append("description=?"); params.append(clean_description(payload["description"]))
        if "tags" in payload:
            sets.append("tags=?"); params.append(dumps(self._tags_clean(payload["tags"])))
        if sets:
            with self.db.tx():
                self.db.run(f"UPDATE collection SET {','.join(sets)} WHERE id=?", (*params, collection_id))
        return self.collection(collection_id, with_members=True)

    def add_members(self, collection_id: str, payload: dict, sync) -> dict:
        reject_unknown(payload, {"source_ids"})
        self.get_collection(collection_id)
        ids = self._members(payload.get("source_ids"))
        stamp = now()
        with self.db.tx():
            for sid in ids:
                self.db.run("INSERT INTO collection_member(collection_id,source_id,added_at) VALUES(?,?,?) "
                            "ON CONFLICT(collection_id,source_id) DO UPDATE SET removed_at=NULL, added_at=excluded.added_at "
                            "WHERE removed_at IS NOT NULL", (collection_id, sid, stamp))
            sync(collection_id)
        return self.collection(collection_id, with_members=True)

    def remove_member(self, collection_id: str, source_id: str, sync) -> dict:
        self.get_collection(collection_id)
        with self.db.tx():
            cur = self.db.run("UPDATE collection_member SET removed_at=? WHERE collection_id=? AND source_id=? AND removed_at IS NULL",
                              (now(), collection_id, source_id))
            if cur.rowcount == 0:
                raise not_found("collection_member", source_id)
            sync(collection_id)
        return self.collection(collection_id, with_members=True)

    # ----- projects -------------------------------------------------------
    def get_project(self, project_id: str, *, include_deleted: bool = False):
        row = self.db.one("SELECT * FROM project WHERE id=?", (project_id,))
        if row is None or (row["deleted_at"] and not include_deleted):
            raise not_found("project", project_id)
        return row

    def project(self, project_id: str) -> dict:
        row = self.get_project(project_id, include_deleted=True)
        items = []
        for item in self.db.all("SELECT * FROM project_item WHERE project_id=? ORDER BY added_at, rowid", (project_id,)):
            table = ITEM_TABLES[item["item_kind"]]
            column = TRASH_KINDS[item["item_kind"]][1]
            target = self.db.one(f"SELECT {column} AS label, deleted_at FROM {table} WHERE id=?", (item["item_id"],))
            items.append({"item_kind": item["item_kind"], "item_id": item["item_id"], "added_at": item["added_at"],
                          "name": target["label"] if target else None, "trashed": bool(target and target["deleted_at"]),
                          "missing": target is None})
        return {"id": row["id"], "name": row["name"], "description": row["description"], "tags": loads(row["tags"], []),
                "created_at": row["created_at"], "deleted_at": row["deleted_at"], "items": items}

    def list_projects(self) -> list[dict]:
        return [self.project(r["id"]) for r in self.db.all("SELECT id FROM project WHERE deleted_at IS NULL ORDER BY created_at, rowid")]

    def create_project(self, payload: dict) -> dict:
        reject_unknown(payload, {"name", "description", "tags"})
        project_id = new_id("prj")
        with self.db.tx():
            self.db.run("INSERT INTO project(id,name,description,tags,created_at) VALUES(?,?,?,?,?)",
                        (project_id, clean_name(payload.get("name")), clean_description(payload.get("description")),
                         dumps(self._tags_clean(payload.get("tags"))), now()))
        return self.project(project_id)

    def patch_project(self, project_id: str, payload: dict) -> dict:
        reject_unknown(payload, {"name", "description", "tags"})
        self.get_project(project_id)
        sets, params = [], []
        if "name" in payload:
            sets.append("name=?"); params.append(clean_name(payload["name"]))
        if "description" in payload:
            sets.append("description=?"); params.append(clean_description(payload["description"]))
        if "tags" in payload:
            sets.append("tags=?"); params.append(dumps(self._tags_clean(payload["tags"])))
        if sets:
            with self.db.tx():
                self.db.run(f"UPDATE project SET {','.join(sets)} WHERE id=?", (*params, project_id))
        return self.project(project_id)

    @staticmethod
    def _item(payload: Any) -> tuple[str, str]:
        if not isinstance(payload, dict):
            raise err("invalid_request", "Send item_kind and item_id.", 422)
        reject_unknown(payload, {"item_kind", "item_id"})
        kind, item_id = payload.get("item_kind"), payload.get("item_id")
        if kind not in ITEM_TABLES or not isinstance(item_id, str):
            raise err("invalid_request", "item_kind must be one of " + ", ".join(sorted(ITEM_TABLES)) + ".", 422)
        return kind, item_id

    def add_item(self, project_id: str, payload: Any) -> dict:
        self.get_project(project_id)
        kind, item_id = self._item(payload)
        target = self.db.one(f"SELECT deleted_at FROM {ITEM_TABLES[kind]} WHERE id=?", (item_id,))
        if target is None or target["deleted_at"]:
            raise not_found(kind, item_id)
        with self.db.tx():
            self.db.run("INSERT OR IGNORE INTO project_item(project_id,item_kind,item_id,added_at) VALUES(?,?,?,?)",
                        (project_id, kind, item_id, now()))
        return self.project(project_id)

    def remove_item(self, project_id: str, payload: Any) -> dict:
        self.get_project(project_id)
        kind, item_id = self._item(payload)
        with self.db.tx():
            cur = self.db.run("DELETE FROM project_item WHERE project_id=? AND item_kind=? AND item_id=?",
                              (project_id, kind, item_id))
            if cur.rowcount == 0:
                raise not_found("project_item", item_id)
        return self.project(project_id)

    # ----- trash ----------------------------------------------------------
    def trash_delete(self, kind: str, item_id: str) -> dict:
        table, column = TRASH_KINDS[kind]
        row = self.db.one(f"SELECT deleted_at FROM {table} WHERE id=?", (item_id,))
        if row is None or row["deleted_at"]:
            raise not_found(kind, item_id)
        with self.db.tx():
            self.db.run(f"UPDATE {table} SET deleted_at=? WHERE id=?", (now(), item_id))
        return {"kind": kind, "id": item_id, "deleted": True}

    def trash_list(self) -> list[dict]:
        out = []
        for kind, (table, column) in TRASH_KINDS.items():
            for row in self.db.all(f"SELECT id, {column} AS label, deleted_at FROM {table} WHERE deleted_at IS NOT NULL"):
                out.append({"kind": kind, "id": row["id"], "name": row["label"], "deleted_at": row["deleted_at"]})
        out.sort(key=lambda x: (x["deleted_at"], x["id"]), reverse=True)
        return out

    def trash_restore(self, kind: str, item_id: str) -> dict:
        if kind not in TRASH_KINDS:
            raise err("invalid_trash_kind", "Unknown kind of item.", 404, kind=kind)
        table, column = TRASH_KINDS[kind]
        row = self.db.one(f"SELECT * FROM {table} WHERE id=?", (item_id,))
        if row is None or not row["deleted_at"]:
            raise not_found(kind, item_id)
        if kind == "source":
            clash = self.db.one("SELECT id FROM source_text WHERE path=? AND deleted_at IS NULL", (row["path"],))
            if clash:
                raise err("source_path_in_use", "Another source now uses this path.", 409, source_id=clash["id"])
        if kind == "variant":
            parent = self.db.one("SELECT deleted_at FROM editable_text WHERE id=?", (row["text_id"],))
            if parent["deleted_at"]:
                raise err("entity_trashed", "Restore the parent text first.", 409, text_id=row["text_id"])
        with self.db.tx():
            self.db.run(f"UPDATE {table} SET deleted_at=NULL WHERE id=?", (item_id,))
        return {"kind": kind, "id": item_id, "restored": True}

    # ----- permanent delete -------------------------------------------------
    PURGE_ORDER = ("variant", "text", "zine", "group", "db", "collection", "source", "project")

    def _blockers(self, kind: str, item_id: str) -> list[dict]:
        """Rows that still point at this item and would be orphaned (the user must remove or purge those first)."""
        rows: list = []
        if kind == "source":
            rows = [("db", r["db_id"]) for r in self.db.all("SELECT db_id FROM db_member WHERE source_id=?", (item_id,))]
        elif kind == "collection":
            rows = [("db", r["id"]) for r in self.db.all("SELECT id FROM embedding_db WHERE collection_id=?", (item_id,))]
        elif kind == "db":
            rows = [("group", r["id"]) for r in self.db.all("SELECT id FROM paragraph_group WHERE db_id=?", (item_id,))]
            job = self.db.one("SELECT id FROM embed_job WHERE db_id=? AND status IN ('queued','running') AND kind<>'layout'", (item_id,))
            if job:
                rows.append(("job", job["id"]))
        elif kind == "group":
            rows = [("variant", r["id"]) for r in self.db.all("SELECT id FROM variant WHERE group_id=?", (item_id,))]
        return [{"kind": k, "id": i} for k, i in rows]

    def _named_blockers(self, kind: str, item_id: str) -> list[dict]:
        """The blockers with a name each, for the messages (what is kept, and what keeps it)."""
        out = []
        for b in self._blockers(kind, item_id):
            name = ""
            if b["kind"] == "variant":
                row = self.db.one("SELECT v.name AS name, t.title AS title FROM variant v JOIN editable_text t ON t.id=v.text_id "
                                  "WHERE v.id=?", (b["id"],))
                name = f"{row['name']} of {row['title']}" if row else ""
            elif b["kind"] == "job":
                name = "a job that is still running"
            elif b["kind"] in TRASH_KINDS:
                table, column = TRASH_KINDS[b["kind"]]
                row = self.db.one(f"SELECT {column} AS name FROM {table} WHERE id=?", (b["id"],))
                name = row["name"] if row else ""
            out.append({**b, "name": name})
        return out

    def _purge_rows(self, kind: str, item_id: str) -> None:
        """Deletes the item and everything it owns. Caller holds the transaction and the purge flag."""
        run = self.db.run
        if kind == "variant":
            run("UPDATE variant SET parent_variant_id=NULL WHERE parent_variant_id=?", (item_id,))
            run("DELETE FROM variant_change WHERE variant_id=?", (item_id,))
            run("DELETE FROM variant WHERE id=?", (item_id,))
        elif kind == "text":
            for v in self.db.all("SELECT id FROM variant WHERE text_id=?", (item_id,)):
                self._drop_links("variant", v["id"])
                self._purge_rows("variant", v["id"])
            run("DELETE FROM editable_text WHERE id=?", (item_id,))
        elif kind == "group":
            run("DELETE FROM group_member WHERE group_id=?", (item_id,))
            run("DELETE FROM paragraph_group WHERE id=?", (item_id,))
        elif kind == "db":
            run("DELETE FROM saved_label WHERE db_id=?", (item_id,))      # labels belong to the database (3B)
            run("DELETE FROM chunk WHERE db_id=?", (item_id,))
            run("DELETE FROM db_member WHERE db_id=?", (item_id,))
            run("DELETE FROM embed_job WHERE db_id=?", (item_id,))
            run("DELETE FROM embedding_db WHERE id=?", (item_id,))
        elif kind == "collection":
            run("DELETE FROM collection_member WHERE collection_id=?", (item_id,))
            run("DELETE FROM collection WHERE id=?", (item_id,))
        elif kind == "source":
            run("DELETE FROM collection_member WHERE source_id=?", (item_id,))
            run("DELETE FROM source_text WHERE id=?", (item_id,))      # the file on disk is never touched
        elif kind == "zine":
            run("DELETE FROM zine_export WHERE zine_id=?", (item_id,))
            run("DELETE FROM zine_job WHERE zine_id=?", (item_id,))
            run("DELETE FROM zine WHERE id=?", (item_id,))
        elif kind == "project":
            run("DELETE FROM project_item WHERE project_id=?", (item_id,))
            run("DELETE FROM project WHERE id=?", (item_id,))

    def _drop_links(self, kind: str, item_id: str) -> None:
        if kind != "project":
            self.db.run("DELETE FROM project_item WHERE item_kind=? AND item_id=?", (kind, item_id))
        self.db.run("DELETE FROM recents WHERE kind=? AND item_id=?", (kind, item_id))

    def _purge_files(self, kind: str, item_id: str) -> None:
        import shutil
        folders = {"db": ("vectors", "projections"), "zine": ("exports",)}.get(kind, ())
        for name in folders:
            shutil.rmtree(self.db.root / name / item_id, ignore_errors=True)

    def _in_trash(self, kind: str, item_id: str):
        if kind not in TRASH_KINDS:
            raise err("invalid_trash_kind", "Unknown kind of item.", 404, kind=kind)
        table = TRASH_KINDS[kind][0]
        row = self.db.one(f"SELECT deleted_at FROM {table} WHERE id=?", (item_id,))
        if row is None or not row["deleted_at"]:
            raise err("not_in_trash", "That item is not in the trash.", 404, kind=kind, id=item_id)

    def _purge(self, kind: str, item_id: str) -> None:
        with self.db.tx():
            self.db.run("INSERT INTO purge_ctx(flag) VALUES(1)")
            try:
                self._drop_links(kind, item_id)
                self._purge_rows(kind, item_id)
            finally:
                self.db.run("DELETE FROM purge_ctx")
        self._purge_files(kind, item_id)

    def trash_purge(self, kind: str, item_id: str) -> dict:
        """DELETE /trash/{kind}/{id}: permanently removes one trashed item (never the source files on disk)."""
        self._in_trash(kind, item_id)
        blockers = self._named_blockers(kind, item_id)
        if blockers:
            raise err("trash_item_in_use", "Other items still depend on this one. Remove or permanently delete them first.", 409,
                      kind=kind, id=item_id, blockers=blockers)
        self._purge(kind, item_id)
        return {"kind": kind, "id": item_id, "purged": True}

    def trash_empty(self) -> dict:
        """DELETE /trash: permanently removes everything in the trash that nothing else depends on."""
        purged, skipped = [], []
        listed = {(i["kind"], i["id"]) for i in self.trash_list()}
        for kind in self.PURGE_ORDER:
            for item in [i for i in self.trash_list() if i["kind"] == kind]:
                key = (kind, item["id"])
                if key not in listed:
                    continue
                blockers = self._named_blockers(kind, item["id"])
                if blockers:
                    skipped.append({"kind": kind, "id": item["id"], "name": item["name"], "reason": "in_use", "blockers": blockers})
                    continue
                self._purge(kind, item["id"])
                purged.append({"kind": kind, "id": item["id"], "name": item["name"]})
        return {"purged": purged, "skipped": skipped}
