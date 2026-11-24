"""Project import: reads a `.speculate` archive and merges it into the library. It never replaces anything.

Order of work (see docs/project-archive-format.md): open and validate the zip as untrusted input, check every checksum
(nothing is written to the library until the whole archive has passed), plan what will be added, reused or renamed,
write the files the library keeps outside the database, then write all rows in one transaction. A failure or a cancel
removes the files that were written and leaves the library as it was.

What happens when an id already exists (ids are ULIDs, so the same id means the same item):
  * a source is matched by its sha256 first, and reused;
  * any other item whose id is already in the library and whose content is identical is reused (importing the same
    archive twice adds nothing, and the preview says so);
  * one whose id exists but whose content differs (it was edited here or there since) is added as a new item with a
    fresh id and a name like "Name (2)": nothing is overwritten and nothing is lost.
"""
from __future__ import annotations

import hashlib
import io
import json
import re
import shutil
import stat
import uuid
import zipfile
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Any, Callable, Iterator

import numpy as np

from ..errors import WispError
from .archive import (BLOCK, FORMAT, FORMAT_VERSION, MAX_IMAGE_BYTES, MAX_JSON_BYTES, MAX_MANIFEST_BYTES, MAX_MEMBERS,
                      MAX_RATIO, MAX_SOURCE_BYTES, MAX_TOTAL_BYTES, MAX_VECTOR_BYTES, SOURCE_FORMATS, ZINE_FORMATS, Records,
                      archive_error, remap_refs, safe_filename, source_settings_importers, walk_refs)
from . import archive_theme_words as theme_words
from .embedding_options import cluster_file
from .labels import label_record
from .tags import clean_tag_name
from .util import dumps, new_id, now, sha256_text

_NUMBERED = re.compile(r"\s*\(\d+\)$")
SHA = re.compile(r"^[0-9a-f]{64}$")
IMAGE_NAME = re.compile(r"^[0-9a-f]{64}\.(png|jpg)$")
LAYOUT_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$")
JSON_SUFFIXES = (".json", ".jsonl", ".md", ".csv")
PREFIXES = {"source": "src", "collection": "col", "database": "edb", "group": "grp", "text": "txt", "zine": "zine",
            "project": "prj", "variant": "var", "change": "chg", "chunk": "chk", "label": "lbl"}


# ---------------------------------------------------------------------------------------------- reading
def check_member_name(name: Any) -> str:
    bad = (not isinstance(name, str) or not name or len(name) > 400 or "\\" in name or "\x00" in name or ":" in name
           or any(ord(c) < 32 for c in name))
    if not bad:
        p = PurePosixPath(name)
        bad = p.is_absolute() or any(part in ("", ".", "..") or len(part) > 200 for part in p.parts) or name.startswith("/")
    if bad:
        raise archive_error("archive_unsafe", "This file contains a path that is not allowed, so it was not opened. "
                            "Only open .speculate files from people you trust.")
    return name


def size_limit(name: str) -> int:
    if name == "manifest.json":
        return MAX_MANIFEST_BYTES
    if name.startswith("sources/files/"):
        return MAX_SOURCE_BYTES
    if name.startswith("zines/images/"):
        return MAX_IMAGE_BYTES
    if name.endswith((".npy", ".npz")):
        return MAX_VECTOR_BYTES
    return MAX_JSON_BYTES


class ArchiveReader:
    """A validated, read-only view of an archive. Opening checks the structure; `verify()` checks every byte."""

    def __init__(self, path: Path) -> None:
        self.path = path
        try:
            self.zf = zipfile.ZipFile(path)
        except (zipfile.BadZipFile, OSError):
            raise archive_error("archive_invalid", "This file is not a Speculate project. It is not a valid archive, or it "
                                "did not finish copying.") from None
        try:
            self._open()
        except BaseException:
            self.zf.close()
            raise

    def _open(self) -> None:
        infos = self.zf.infolist()
        if len(infos) > MAX_MEMBERS:
            raise archive_error("archive_too_large", "This file lists far more parts than any Speculate project has, so it was not opened.")
        self.infos: dict[str, zipfile.ZipInfo] = {}
        total = 0
        for info in infos:
            if info.filename.endswith("/"):
                check_member_name(info.filename.rstrip("/") or "x")
                continue
            name = check_member_name(info.filename)
            if name in self.infos:
                raise archive_error("archive_invalid", "This project file lists the same part twice, so it was not opened.")
            if info.flag_bits & 0x1:
                raise archive_error("archive_invalid", "This project file is password protected, which Speculate projects never are.")
            if info.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
                raise archive_error("archive_invalid", "This project file uses a compression Speculate does not read.")
            if stat.S_ISLNK(info.external_attr >> 16):
                raise archive_error("archive_unsafe", "This file contains a link, which is not allowed, so it was not opened.")
            if info.file_size > size_limit(name):
                raise archive_error("archive_too_large", "A part of this project is larger than Speculate accepts, so it was not opened.",
                                    member=name)
            if info.file_size > BLOCK and info.compress_type == zipfile.ZIP_DEFLATED and info.file_size > max(info.compress_size, 1) * MAX_RATIO:
                raise archive_error("archive_unsafe", "This file expands to far more than it should (it looks like a zip bomb), so it was not opened.")
            total += info.file_size
            self.infos[name] = info
        if total > MAX_TOTAL_BYTES:
            raise archive_error("archive_too_large", "This project is larger than Speculate accepts, so it was not opened.")
        if "manifest.json" not in self.infos:
            raise archive_error("archive_invalid", "This zip is not a Speculate project (it has no manifest).")
        try:
            manifest = json.loads(self.read("manifest.json"))
        except ValueError:
            raise archive_error("archive_invalid", "This project's manifest cannot be read, so it was not opened.") from None
        if not isinstance(manifest, dict) or manifest.get("format") != FORMAT:
            raise archive_error("archive_invalid", "This zip is not a Speculate project.")
        version = manifest.get("format_version")
        if not isinstance(version, int) or isinstance(version, bool) or version < 1:
            raise archive_error("archive_invalid", "This project's manifest is incomplete, so it was not opened.")
        written = manifest.get("written_by") if isinstance(manifest.get("written_by"), dict) else {}
        if version > FORMAT_VERSION:
            raise archive_error(
                "archive_newer_format",
                "This project was saved by a newer version of Speculate"
                + (f" ({written['app_version']})" if isinstance(written.get("app_version"), str) else "")
                + " and cannot be opened by this one. Update Speculate, then open it again.",
                409, found=version, supported=FORMAT_VERSION, written_by=written.get("app_version"))
        files = manifest.get("files")
        if not isinstance(files, dict):
            raise archive_error("archive_invalid", "This project's manifest is incomplete, so it was not opened.")
        for name, entry in files.items():
            check_member_name(name)
            if (not isinstance(entry, dict) or not isinstance(entry.get("sha256"), str) or not SHA.match(entry["sha256"])
                    or not isinstance(entry.get("size"), int)):
                raise archive_error("archive_invalid", "This project's manifest is incomplete, so it was not opened.")
            info = self.infos.get(name)
            if info is None:
                raise archive_error("archive_corrupt", "This project is incomplete: a part the manifest lists is missing. "
                                    "Copy or export it again.", member=name)
            if info.file_size != entry["size"]:
                raise archive_error("archive_corrupt", "This project is damaged: a part is not the size it should be. "
                                    "Copy or export it again.", member=name)
        extra = [n for n in self.infos if n != "manifest.json" and n not in files]
        if extra:
            raise archive_error("archive_unsafe", "This project contains parts its manifest does not list, so it was not opened.",
                                member=extra[0])
        self.manifest = manifest
        self.files: dict[str, dict] = files
        self.version = version

    # ----- reading
    def _stream(self, name: str) -> Iterator[bytes]:
        info = self.infos[name]
        seen = 0
        with self.zf.open(info) as src:
            while block := src.read(BLOCK):
                seen += len(block)
                if seen > info.file_size:
                    raise archive_error("archive_corrupt", "This project is damaged: a part is larger than it says.", member=name)
                yield block
        if seen != info.file_size:
            raise archive_error("archive_corrupt", "This project is damaged: a part is shorter than it says.", member=name)

    def read(self, name: str) -> bytes:
        if name not in self.infos:
            raise archive_error("archive_corrupt", "This project is incomplete: a part is missing.", member=name)
        try:
            return b"".join(self._stream(name))
        except (zipfile.BadZipFile, EOFError, OSError, RuntimeError, ValueError) as exc:
            raise archive_error("archive_corrupt", "This project is damaged and cannot be read.", member=name) from exc

    def json(self, name: str) -> Any:
        try:
            return json.loads(self.read(name).decode("utf-8-sig"))
        except (ValueError, UnicodeDecodeError):
            raise archive_error("archive_corrupt", "This project is damaged: a part of it cannot be read.", member=name) from None

    def lines(self, name: str) -> Iterator[dict]:
        if name not in self.infos:
            raise archive_error("archive_corrupt", "This project is incomplete: a part is missing.", member=name)
        buf = b""
        try:
            for block in self._stream(name):
                buf += block
                *done, buf = buf.split(b"\n")
                for line in done:
                    if line.strip():
                        yield json.loads(line)
            if buf.strip():
                yield json.loads(buf)
        except (ValueError, zipfile.BadZipFile, EOFError, OSError) as exc:
            raise archive_error("archive_corrupt", "This project is damaged: a part of it cannot be read.", member=name) from exc

    def extract(self, name: str, dest: Path, check: Callable[[], None]) -> str:
        """Copies one member to `dest`, hashing it on the way, and refuses it if it does not match the manifest."""
        h = hashlib.sha256()
        dest.parent.mkdir(parents=True, exist_ok=True)
        try:
            with dest.open("wb") as out:
                for block in self._stream(name):
                    check()
                    h.update(block)
                    out.write(block)
        except BaseException:
            dest.unlink(missing_ok=True)
            raise
        if h.hexdigest() != self.files[name]["sha256"]:
            dest.unlink(missing_ok=True)
            raise archive_error("archive_corrupt", "This project is damaged: a part does not match its checksum. "
                                "Copy or export it again.", member=name)
        return h.hexdigest()

    def verify(self, check: Callable[[], None], progress: Callable[..., None]) -> None:
        """Hashes every member against the manifest. Nothing is written to the library before this passes."""
        total = len(self.files)
        for n, (name, entry) in enumerate(sorted(self.files.items()), 1):
            check()
            h = hashlib.sha256()
            try:
                for block in self._stream(name):
                    h.update(block)
            except (zipfile.BadZipFile, EOFError, OSError, RuntimeError, ValueError) as exc:
                raise archive_error("archive_corrupt", "This project is damaged and cannot be read. Copy or export it again.",
                                    member=name) from exc
            if h.hexdigest() != entry["sha256"]:
                raise archive_error("archive_corrupt", "This project is damaged: a part does not match its checksum, so nothing was "
                                    "imported. Copy or export it again.", member=name)
            if n % 20 == 0 or n == total:
                progress("checking", n, total)

    def close(self) -> None:
        self.zf.close()


# ---------------------------------------------------------------------------------------------- planning
def _text(value: Any, limit: int, default: str = "") -> str:
    return value[:limit] if isinstance(value, str) else default


def _strings(value: Any, limit: int, count: int) -> list[str]:
    return [v.strip()[:limit] for v in value[:count] if isinstance(v, str) and v.strip()] if isinstance(value, list) else []


def _metadata(value: Any) -> dict[str, str]:
    if not isinstance(value, dict):
        return {}
    return {str(k)[:200]: str(v)[:5000] for k, v in list(value.items())[:200]}


def _option(rec: dict, name: str) -> bool:
    """A build option the archive records for a database (3D). Archives from before the options existed have none."""
    options = (rec.get("embedding") or {}).get("options")
    return isinstance(options, dict) and options.get(name) is True


def _int(value: Any, default: int = 0) -> int:
    return value if isinstance(value, int) and not isinstance(value, bool) else default


@dataclass
class Entry:
    kind: str
    rec: dict
    action: str                  # add | reuse | copy
    target: str                  # the id the item has in the library afterwards
    name: str = ""               # the name it will have
    renamed: bool = False
    extra: dict = field(default_factory=dict)


class Names:
    """Unique names among the active rows of one table: a clash becomes "Name (2)", then "(3)"."""

    def __init__(self, db: Any, table: str, column: str) -> None:
        self.taken = {r["n"].casefold() for r in db.all(f"SELECT {column} AS n FROM {table} WHERE deleted_at IS NULL")}

    def unique(self, name: str) -> tuple[str, bool]:
        if name.casefold() not in self.taken:
            self.taken.add(name.casefold())
            return name, False
        base = re.sub(r"\s*\(\d+\)$", "", name) or name
        n = 2
        while f"{base} ({n})".casefold() in self.taken:
            n += 1
        out = f"{base} ({n})"
        self.taken.add(out.casefold())
        return out, True


class Plan:
    def __init__(self) -> None:
        self.project: Entry | None = None
        self.sources: list[Entry] = []
        self.collections: list[Entry] = []
        self.databases: list[Entry] = []
        self.groups: list[Entry] = []
        self.labels: list[Entry] = []
        self.texts: list[Entry] = []
        self.zines: list[Entry] = []
        self.images: list[dict] = []
        self.warnings: list[str] = []
        self.maps: dict[str, dict[str, str]] = {k: {} for k in ("source", "collection", "database", "group", "text", "variant", "chunk", "zine")}
        self.tags: list[dict] = []


class Planner:
    def __init__(self, service: Any, reader: ArchiveReader) -> None:
        self.service = service
        self.db = service.db
        self.reader = reader
        self.records = Records(self.db, Path(service.root))
        self.minted: set[str] = set()

    def claim(self, kind: str, table: str, wanted: str) -> str:
        """The wanted id when it is free in the library (trashed rows count), else a new one."""
        if (isinstance(wanted, str) and re.fullmatch(r"[A-Za-z0-9_]{3,64}", wanted) and wanted not in self.minted
                and self.db.one(f"SELECT 1 FROM {table} WHERE id=?", (wanted,)) is None):
            self.minted.add(wanted)
            return wanted
        fresh = new_id(PREFIXES[kind])
        self.minted.add(fresh)
        return fresh

    def build(self, for_import: bool) -> Plan:
        r, plan = self.reader, Plan()
        project = r.json("project.json")
        if not isinstance(project, dict):
            raise archive_error("archive_corrupt", "This project is damaged: its description cannot be read.")
        self._tags(plan, project)
        self._sources(plan)
        self._collections(plan)
        self._databases(plan, for_import)
        self._groups(plan)
        self._labels(plan)
        self._texts(plan, for_import)
        self._zines(plan)
        self._project(plan, project)
        return plan

    # ----- tags
    def _tags(self, plan: Plan, project: dict) -> None:
        listed = self.reader.json("tags.json")
        have = {t["name"].casefold() for t in self.db.all("SELECT name FROM tags")}
        for t in (listed.get("tags", []) if isinstance(listed, dict) else []):
            if not isinstance(t, dict) or not isinstance(t.get("name"), str):
                continue
            try:
                name = clean_tag_name(t["name"])
            except WispError:
                plan.warnings.append(f"The tag “{t['name'][:40]}” is not a valid tag name here and was left out.")
                continue
            plan.tags.append({"name": name, "color": t.get("color") if isinstance(t.get("color"), str) else None,
                              "exists": name.casefold() in have})

    # ----- sources
    def _sources(self, plan: Plan) -> None:
        by_sha: dict[str, str] = {}
        for rec in self._source_records():
            sha = rec["sha256"]
            existing = self.db.one("SELECT id FROM source_text WHERE sha256=? AND deleted_at IS NULL ORDER BY (id=?) DESC, imported_at, rowid LIMIT 1",
                                   (sha, rec["id"]))
            if sha in by_sha:
                entry = Entry("source", rec, "reuse", by_sha[sha], rec["title"])
            elif existing is not None:
                entry = Entry("source", rec, "reuse", existing["id"], rec["title"])
            else:
                entry = Entry("source", rec, "add", self.claim("source", "source_text", rec["id"]), rec["title"],
                              extra={"has_file": bool(rec.get("file"))})
            by_sha.setdefault(sha, entry.target)
            plan.maps["source"][rec["id"]] = entry.target
            plan.sources.append(entry)

    def _source_records(self) -> list[dict]:
        """The manifest lists sources briefly; the full records (details, settings, file member) are in sources/index.json."""
        listed = self.reader.json("sources/index.json")
        out = []
        for rec in (listed.get("sources", []) if isinstance(listed, dict) else []):
            if (not isinstance(rec, dict) or not isinstance(rec.get("id"), str) or not isinstance(rec.get("sha256"), str)
                    or not SHA.match(rec["sha256"])):
                raise archive_error("archive_corrupt", "This project is damaged: its list of sources cannot be read.")
            if rec.get("format") not in SOURCE_FORMATS:
                raise archive_error("archive_unsupported", "This project holds a kind of source this version of Speculate cannot open "
                                    "yet. Update Speculate and try again.", 409, format=str(rec.get("format"))[:20])
            rec = {**rec, "title": _text(rec.get("title"), 200, "Untitled") or "Untitled",
                   "authors": _strings(rec.get("authors"), 500, 100), "tags": rec.get("tags") or [],
                   "metadata": _metadata(rec.get("metadata")), "size_bytes": _int(rec.get("size_bytes")),
                   "settings": rec.get("settings") if isinstance(rec.get("settings"), dict) else {}}
            f = rec.get("file")
            if f is not None and (not isinstance(f, str) or f not in self.reader.files):
                raise archive_error("archive_corrupt", "This project is damaged: a book file it lists is missing.", member=str(f)[:200])
            out.append(rec)
        return out

    # ----- collections
    def _collections(self, plan: Plan) -> None:
        names = Names(self.db, "collection", "name")
        listed = self.reader.json("collections.json")
        for rec in (listed.get("collections", []) if isinstance(listed, dict) else []):
            name = _text(rec.get("name"), 200, "Collection") or "Collection"
            existing = self.db.one("SELECT * FROM collection WHERE id=?", (rec["id"],))
            key = Records.collection_key(rec.get("members", []), plan.maps["source"])
            if existing is not None and self.records.collection(existing)["content_key"] == key:
                entry = Entry("collection", rec, "reuse", rec["id"], existing["name"])
            else:
                final, renamed = names.unique(name)
                entry = Entry("collection", rec, "copy" if existing is not None else "add",
                              self.claim("collection", "collection", rec["id"]), final, renamed)
            plan.maps["collection"][rec["id"]] = entry.target
            plan.collections.append(entry)

    # ----- databases
    def _databases(self, plan: Plan, for_import: bool) -> None:
        names = Names(self.db, "embedding_db", "title")
        for item in self.reader.manifest.get("contents", {}).get("databases", []):
            d = item["dir"]
            rec = self.reader.json(f"{d}/database.json")
            rec["_dir"] = d
            title = _text(rec.get("title"), 200, "Database") or "Database"
            existing = self.db.one("SELECT * FROM embedding_db WHERE id=?", (rec["id"],))
            if existing is not None and self.records.database(existing)["content_key"] == rec.get("content_key"):
                entry = Entry("database", rec, "reuse", rec["id"], existing["title"])
                for m in self.db.all("SELECT id FROM chunk WHERE db_id=?", (rec["id"],)):
                    plan.maps["chunk"][m["id"]] = m["id"]
            else:
                final, renamed = names.unique(title)
                new_id_ = self.claim("database", "embedding_db", rec["id"])
                entry = Entry("database", rec, "copy" if existing is not None else "add", new_id_, final, renamed)
                remap = existing is not None
                if for_import and not remap:
                    remap = self._chunk_conflict(rec)
                entry.extra["remap_chunks"] = remap
                if for_import:
                    for line in self.reader.lines(f"{d}/{rec['passages']}"):
                        cid = line.get("id")
                        plan.maps["chunk"][cid] = self.claim("chunk", "chunk", cid) if remap else cid
            plan.maps["database"][rec["id"]] = entry.target
            plan.databases.append(entry)

    def _chunk_conflict(self, rec: dict) -> bool:
        ids = [line.get("id") for line in self.reader.lines(f"{rec['_dir']}/{rec['passages']}")]
        if any(not isinstance(x, str) or not re.fullmatch(r"[A-Za-z0-9_]{3,64}", x) for x in ids):
            return True                                       # ids this engine would not have made: replace them all
        for i in range(0, len(ids), 500):
            part = [x for x in ids[i:i + 500] if isinstance(x, str)]
            if part and self.db.one(f"SELECT 1 FROM chunk WHERE id IN ({','.join('?' * len(part))}) LIMIT 1", part):
                return True
        return False

    # ----- groups
    def _groups(self, plan: Plan) -> None:
        names = Names(self.db, "paragraph_group", "name")
        for item in self.reader.manifest.get("contents", {}).get("groups", []):
            rec = self.reader.json(item["file"])
            if rec["db_id"] not in plan.maps["database"]:
                raise archive_error("archive_corrupt", "This project is damaged: a paragraph group refers to a database it does not hold.")
            existing = self.db.one("SELECT * FROM paragraph_group WHERE id=?", (rec["id"],))
            key = Records.group_key(rec, plan.maps["database"], plan.maps["chunk"])
            if existing is not None and self.records.group(existing)["content_key"] == key:
                entry = Entry("group", rec, "reuse", rec["id"], existing["name"])
            else:
                final, renamed = names.unique(_text(rec.get("name"), 200, "Group") or "Group")
                entry = Entry("group", rec, "copy" if existing is not None else "add",
                              self.claim("group", "paragraph_group", rec["id"]), final, renamed)
            plan.maps["group"][rec["id"]] = entry.target
            plan.groups.append(entry)

    # ----- saved labels (3B): per database; their examples are passage ids, mapped like a group's members
    def _labels(self, plan: Plan) -> None:
        taken: dict[str, set[str]] = {}
        for item in self.reader.manifest.get("contents", {}).get("labels", []):
            rec = self.reader.json(item["file"])
            if not isinstance(rec, dict) or not isinstance(rec.get("id"), str) or not isinstance(rec.get("name"), str):
                raise archive_error("archive_corrupt", DAMAGED)
            if rec.get("db_id") not in plan.maps["database"]:
                raise archive_error("archive_corrupt", "This project is damaged: a label refers to a database it does not hold.")
            rec["like"] = [x for x in rec.get("like", []) if isinstance(x, str)] if isinstance(rec.get("like"), list) else []
            rec["unlike"] = [x for x in rec.get("unlike", []) if isinstance(x, str)] if isinstance(rec.get("unlike"), list) else []
            rec["seed"] = rec["seed"] if isinstance(rec.get("seed"), dict) else None
            target_db = plan.maps["database"][rec["db_id"]]
            existing = self.db.one("SELECT * FROM saved_label WHERE id=?", (rec["id"],))
            key = Records.label_key(rec, plan.maps["database"], plan.maps["chunk"], plan.maps["source"])
            if existing is not None and Records.label_key(label_record(existing), None, None) == key:
                entry = Entry("label", rec, "reuse", rec["id"], existing["name"])
            else:
                if target_db not in taken:
                    taken[target_db] = {r["name"].casefold() for r in self.db.all("SELECT name FROM saved_label WHERE db_id=?", (target_db,))}
                wanted = _text(rec.get("name"), 200, "Label").strip() or "Label"
                base, final, n = _NUMBERED.sub("", wanted) or wanted, wanted, 1
                while final.casefold() in taken[target_db]:
                    n += 1
                    final = f"{base} ({n})"
                taken[target_db].add(final.casefold())
                entry = Entry("label", rec, "copy" if existing is not None else "add",
                              self.claim("label", "saved_label", rec["id"]), final, final != wanted)
            plan.maps.setdefault("label", {})[rec["id"]] = entry.target
            plan.labels.append(entry)

    # ----- texts
    def _texts(self, plan: Plan, for_import: bool) -> None:
        names = Names(self.db, "editable_text", "title")
        for item in self.reader.manifest.get("contents", {}).get("texts", []):
            d = item["dir"]
            rec = self.reader.json(f"{d}/text.json")
            rec["_dir"] = d
            existing = self.db.one("SELECT * FROM editable_text WHERE id=?", (rec["id"],))
            variants = (self.reader.json(f"{d}/{rec.get('variants', 'variants.json')}")["variants"]
                        if existing is not None or for_import else [])
            key = Records.text_key(rec["original_sha256"], variants, plan.maps["group"], plan.maps["chunk"])
            if existing is not None and self.records.text(existing)[0]["content_key"] == key:
                entry = Entry("text", rec, "reuse", rec["id"], existing["title"], extra={"variants": variants})
                for v in variants:
                    plan.maps["variant"][v["id"]] = v["id"]
            else:
                final, renamed = names.unique(_text(rec.get("title"), 200, "Untitled") or "Untitled")
                entry = Entry("text", rec, "copy" if existing is not None else "add",
                              self.claim("text", "editable_text", rec["id"]), final, renamed, extra={"variants": variants})
                for v in variants:
                    plan.maps["variant"][v["id"]] = self.claim("variant", "variant", v["id"])
            plan.maps["text"][rec["id"]] = entry.target
            plan.texts.append(entry)

    # ----- zines
    def _zines(self, plan: Plan) -> None:
        names = Names(self.db, "zine", "title")
        m = plan.maps
        for item in self.reader.manifest.get("contents", {}).get("zines", []):
            rec = self.reader.json(f"{item['dir']}/zine.json")
            if rec.get("format") not in ZINE_FORMATS:
                raise archive_error("archive_unsupported", "This project holds a zine format this version of Speculate cannot open yet. "
                                    "Update Speculate and try again.", 409)
            mapped = {**rec, "pages": remap_refs(rec.get("pages", []), m["variant"], m["group"], m["chunk"]),
                      "theme": remap_refs(rec.get("theme", {}), m["variant"], m["group"], m["chunk"])}
            existing = self.db.one("SELECT * FROM zine WHERE id=?", (rec["id"],))
            if existing is not None and self.records.zine(existing)["content_key"] == Records.zine_key(mapped):
                entry = Entry("zine", mapped, "reuse", rec["id"], existing["title"])
            else:
                final, renamed = names.unique(_text(rec.get("title"), 200, "Zine") or "Zine")
                entry = Entry("zine", mapped, "copy" if existing is not None else "add",
                              self.claim("zine", "zine", rec["id"]), final, renamed)
            m["zine"][rec["id"]] = entry.target
            plan.zines.append(entry)
        for image in self.reader.manifest.get("contents", {}).get("images", []):
            member = image.get("file")
            if member in self.reader.files and IMAGE_NAME.match(PurePosixPath(member).name):
                plan.images.append(image)

    # ----- project
    def _project(self, plan: Plan, project: dict) -> None:
        names = Names(self.db, "project", "name")
        item_map = {"source": "source", "collection": "collection", "db": "database", "group": "group", "text": "text",
                    "variant": "variant", "zine": "zine"}
        items = []
        for it in project.get("items", []):
            target = plan.maps.get(item_map.get(it.get("kind"), ""), {}).get(it.get("id"))
            if target:
                items.append({"kind": it["kind"], "id": target, "added_at": it.get("added_at")})
        existing = self.db.one("SELECT * FROM project WHERE id=? AND deleted_at IS NULL", (project.get("id"),))
        name = _text(project.get("name"), 200, "Imported project") or "Imported project"
        everything_reused = all(e.action == "reuse" for e in (*plan.sources, *plan.collections, *plan.databases,
                                                              *plan.groups, *plan.labels, *plan.texts, *plan.zines))
        if existing is not None and everything_reused and all(
                self.db.one("SELECT 1 FROM project_item WHERE project_id=? AND item_kind=? AND item_id=?",
                            (existing["id"], i["kind"], i["id"])) for i in items):
            plan.project = Entry("project", {**project, "items": items}, "reuse", existing["id"], existing["name"])
            return
        final, renamed = names.unique(name)
        plan.project = Entry("project", {**project, "items": items}, "add", self.claim("project", "project", project.get("id", "")),
                             final, renamed)


# ---------------------------------------------------------------------------------------------- preview
DAMAGED = ("This file opened as a Speculate project but its contents are not in the shape Speculate writes, so it was "
           "not imported. It may be damaged, or written by something else.")


def preview(service: Any, path: Path) -> dict:
    try:
        return _preview(service, path)
    except (KeyError, TypeError, ValueError, AttributeError, IndexError) as exc:
        raise archive_error("archive_corrupt", DAMAGED) from exc


def _preview(service: Any, path: Path) -> dict:
    reader = ArchiveReader(path)
    try:
        plan = Planner(service, reader).build(for_import=False)
        m = reader.manifest
        counts: dict[str, dict] = {}
        items: list[dict] = []
        for kind, entries in (("source", plan.sources), ("collection", plan.collections), ("database", plan.databases),
                              ("group", plan.groups), ("label", plan.labels), ("text", plan.texts), ("zine", plan.zines)):
            c = {"add": 0, "reuse": 0, "rename": 0, "missing_file": 0}
            for e in entries:
                if e.action == "reuse":
                    c["reuse"] += 1
                else:
                    c["add"] += 1
                    if e.renamed:
                        c["rename"] += 1
                    if kind == "source" and not e.extra.get("has_file"):
                        c["missing_file"] += 1
                label = e.rec.get("title") or e.rec.get("name") or ""
                items.append({"kind": kind, "name": label, "action": "reuse" if e.action == "reuse" else "add",
                              "new_name": e.name if e.renamed else None,
                              "note": ("book file not in the archive" if kind == "source" and e.action == "add" and not e.extra.get("has_file")
                                       else "already in your library" if e.action == "reuse" else None)})
            counts[kind] = c
        written = m.get("written_by") if isinstance(m.get("written_by"), dict) else {}
        sources_bytes = sum(e.rec["size_bytes"] for e in plan.sources if e.action == "add" and e.extra.get("has_file"))
        project = plan.project
        assert project is not None
        out = {"path": str(path), "size_bytes": path.stat().st_size, "format_version": reader.version,
               "app_version": written.get("app_version"), "created_at": m.get("created_at"),
               "include_book_files": bool(m.get("options", {}).get("include_book_files", True)),
               "project": {"name": project.rec.get("name"), "description": project.rec.get("description", ""),
                           "final_name": project.name, "renamed": project.renamed,
                           "already_imported": project.action == "reuse"},
               "counts": counts, "items": items[:2000],
               "tags": {"add": [t["name"] for t in plan.tags if not t["exists"]], "existing": sum(1 for t in plan.tags if t["exists"])},
               "book_file_bytes": sources_bytes,
               "passages": sum(int(e.rec.get("passage_count", 0)) for e in plan.databases if e.action != "reuse"),
               **_theme_words_preview(reader, plan),
               "models": _model_status(service, plan), "warnings": plan.warnings}
        return out
    finally:
        reader.close()


def _theme_words_preview(reader: ArchiveReader, plan: Plan) -> dict:
    """How many databases arrive with their theme words prepared (they may still be dropped if they do not fit)."""
    offered = [e for e in plan.databases if e.action != "reuse" and theme_words.offered(reader, e.rec) is not None]
    return {"theme_words": len(offered),
            "theme_words_bytes": sum(int(e.rec["theme_words"].get("bytes") or 0) for e in offered
                                     if isinstance(e.rec["theme_words"].get("bytes"), int))}


def _model_status(service: Any, plan: Plan) -> list[dict]:
    """The embedding models the archive's databases used, and whether this computer has them. The map, regions, groups
    and compositions work either way; only new searches and embedding more need the model."""
    wanted: dict[str, list[str]] = {}
    for e in plan.databases:
        if e.action == "reuse":
            continue
        model = (e.rec.get("embedding") or {}).get("model")
        if isinstance(model, str):
            wanted.setdefault(model, []).append(e.name)
    if not wanted:
        return []
    try:
        known = {m["name"]: m for m in service.embedding.models()["models"]}
    except Exception:
        known = {}
    out = []
    for model, titles in wanted.items():
        m = known.get(model)
        if m is None:
            status, msg = "not_configured", f"This version of Speculate does not include the embedding model {model}. You can browse the map and use the groups, but new searches need it."
        elif m.get("available"):
            status, msg = "ready", None
        elif (m.get("error") or {}).get("code") == "ollama_unavailable":
            status, msg = "ollama_down", "Ollama is not running, so new searches are not possible until you start it."
        else:
            status, msg = "not_installed", f"The embedding model {model} is not installed in Ollama. Install it to search these databases."
        out.append({"model": model, "databases": titles, "status": status, "message": msg})
    return out


# ---------------------------------------------------------------------------------------------- import
class Importer:
    def __init__(self, service: Any) -> None:
        self.service = service
        self.db = service.db
        self.root = Path(service.root)

    def run(self, path: Path, check: Callable[[], None], progress: Callable[..., None]) -> dict:
        progress("opening", 0, 0)
        reader = ArchiveReader(path)
        created_files: list[Path] = []
        try:
            reader.verify(check, progress)
            progress("planning", 0, 0)
            try:
                plan = Planner(self.service, reader).build(for_import=True)
            except (KeyError, TypeError, ValueError, AttributeError, IndexError) as exc:
                raise archive_error("archive_corrupt", DAMAGED) from exc
            if plan.project is not None and plan.project.action == "reuse":
                return self._summary(plan, reader, already=True)
            try:
                self._write(reader, plan, check, progress, created_files)
            except WispError as exc:
                if exc.code == "integrity_violation":
                    raise archive_error("archive_unsupported", "Part of this project does not fit this version of Speculate, so nothing was "
                                        "imported. Update Speculate and try again.", 409) from exc
                raise
            except (KeyError, TypeError, ValueError, AttributeError, IndexError) as exc:
                raise archive_error("archive_corrupt", DAMAGED) from exc
            self._layouts(reader, plan, check)
            words = self._theme_words(reader, plan, check)
            return {**self._summary(plan, reader, already=False), "theme_words": words}
        except BaseException:
            for f in created_files:
                f.unlink(missing_ok=True)
            raise
        finally:
            reader.close()

    # ----- files outside the database
    def _write(self, reader: ArchiveReader, plan: Plan, check: Callable[[], None], progress: Callable[..., None],
               created: list[Path]) -> None:
        steps = (sum(1 for e in plan.sources if e.action == "add" and e.extra.get("has_file")) + len(plan.images)
                 + sum(1 for e in plan.databases if e.action != "reuse") + 1)
        done = 0

        def step(stage: str) -> None:
            nonlocal done
            done += 1
            check()
            progress(stage, done, steps)

        source_paths: dict[str, Path] = {}
        imported = self.root / "imported"
        for e in plan.sources:
            if e.action != "add":
                continue
            rec = e.rec
            dest = imported / f"{rec['sha256'][:16]}-{safe_filename(rec.get('original_name') or 'source')}"
            if rec.get("file"):
                if not (dest.is_file() and dest.stat().st_size == rec["size_bytes"]):
                    reader.extract(rec["file"], dest, check)
                    created.append(dest)
                step("book files")
            source_paths[e.target] = dest
        for image in plan.images:
            dest = self.root / "assets" / PurePosixPath(image["file"]).name
            if not dest.exists():
                reader.extract(image["file"], dest, check)
                if hashlib.sha256(dest.read_bytes()).hexdigest() != dest.stem:
                    dest.unlink(missing_ok=True)
                    raise archive_error("archive_corrupt", "This project is damaged: a zine image does not match its name.")
                created.append(dest)
            step("zine images")
        vectors: dict[str, tuple[str, Path]] = {}
        for e in plan.databases:
            if e.action == "reuse":
                continue
            rec = e.rec
            n, dim = int(rec.get("passage_count", 0)), int((rec.get("embedding") or {}).get("dimension", 0))
            if n and rec.get("vectors"):
                batch = new_id("bat")
                folder = self.root / "vectors" / e.target
                dest = folder / f"{batch}.npy"
                reader.extract(f"{rec['_dir']}/{rec['vectors']}", dest, check)
                created.append(dest)
                try:
                    shape = np.load(dest, mmap_mode="r", allow_pickle=False).shape
                    dtype = np.load(dest, mmap_mode="r", allow_pickle=False).dtype
                except (ValueError, OSError):
                    raise archive_error("archive_corrupt", "This project is damaged: a database's vectors cannot be read.") from None
                if shape != (n, dim) or dtype != np.float32:
                    raise archive_error("archive_corrupt", "This project is damaged: a database's vectors do not match its passages.")
                vectors[e.target] = (batch, dest)
                if _option(rec, "clustering"):           # 3D: the second vector set, beside the first and with the same rows
                    if not rec.get("cluster_vectors"):
                        raise archive_error("archive_corrupt", "This project is damaged: a database built with the clustering instruction has no second vectors.")
                    second = cluster_file(folder, batch)
                    reader.extract(f"{rec['_dir']}/{rec['cluster_vectors']}", second, check)
                    created.append(second)
                    try:
                        same = np.load(second, mmap_mode="r", allow_pickle=False)
                        ok = same.shape == (n, dim) and same.dtype == np.float32
                    except (ValueError, OSError):
                        ok = False
                    if not ok:
                        raise archive_error("archive_corrupt", "This project is damaged: a database's clustering vectors do not match its passages.")
            elif n:
                raise archive_error("archive_corrupt", "This project is damaged: a database has passages but no vectors.")
            step("databases")
        progress("writing", done, steps)
        check()
        self._rows(reader, plan, check, source_paths, vectors)
        step("writing")

    # ----- rows, one transaction
    def _rows(self, reader: ArchiveReader, plan: Plan, check: Callable[[], None], source_paths: dict[str, Path],
              vectors: dict[str, tuple[str, Path]]) -> None:
        db, lib = self.db, self.service.library
        m = plan.maps
        stamp = now()
        colors = {t["name"].casefold(): t for t in plan.tags}

        def tags(names: Any) -> list[str]:
            out: list[str] = []
            for raw in (names if isinstance(names, list) else []):
                if not isinstance(raw, str):
                    continue
                try:
                    name = clean_tag_name(raw)
                except WispError:
                    continue
                fresh = db.one("SELECT 1 FROM tags WHERE name=?", (name,)) is None
                shown = lib.tag_registry.canon([name])[0]
                info = colors.get(name.casefold())
                if fresh and info and info["color"] and re.fullmatch(r"#[0-9a-fA-F]{6}", info["color"]):
                    db.run("UPDATE tags SET color=? WHERE name=? AND color IS NULL", (info["color"].upper(), shown))
                if shown.casefold() not in {x.casefold() for x in out}:
                    out.append(shown)
            return out

        def untrash(table: str, item_id: str, trashed: bool) -> None:
            if not trashed:
                db.run(f"UPDATE {table} SET deleted_at=NULL WHERE id=? AND deleted_at IS NOT NULL", (item_id,))

        def add_themes(db_id: str, rec: dict) -> None:
            """Saved themes (3A) of a database. A name the database already has is kept as it is; a theme that cannot be read is
            skipped. Passage ids are carried to the ids the passages have here."""
            from .themes import parse_spec  # noqa: PLC0415
            for t in rec.get("themes", []) if isinstance(rec.get("themes"), list) else []:
                if not isinstance(t, dict) or not isinstance(t.get("name"), str) or not t["name"].strip():
                    continue
                spec = t.get("spec")
                if isinstance(spec, dict) and isinstance(spec.get("passage_ids"), list):
                    spec = {**spec, "passage_ids": [m["chunk"].get(x, x) for x in spec["passage_ids"] if isinstance(x, str)]}
                try:
                    spec = parse_spec(spec)
                except WispError:
                    continue
                db.run("INSERT OR IGNORE INTO theme(id,db_id,name,spec,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                       (new_id("thm"), db_id, " ".join(t["name"].split())[:120], dumps(spec),
                        _text(t.get("created_at"), 40, stamp) or stamp, stamp))

        with db.tx():
            for t in plan.tags:
                tags([t["name"]])
            # sources
            for e in plan.sources:
                rec = e.rec
                if e.action == "reuse":
                    untrash("source_text", e.target, bool(rec.get("trashed")))
                    continue
                path = source_paths[e.target]
                have = bool(rec.get("file"))
                # "Imported" is when this import happened, not the date the archive was made.
                db.run("INSERT INTO source_text(id,path,format,sha256,size_bytes,title,authors,tags,metadata,status,imported_at,deleted_at) "
                       "VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                       (e.target, str(path), rec["format"], rec["sha256"], rec["size_bytes"], rec["title"], dumps(rec["authors"]),
                        dumps(tags(rec["tags"])), dumps(rec["metadata"]),
                        "ok" if have else "missing", stamp, stamp if rec.get("trashed") else None))
            for e in plan.sources:
                if e.action == "reuse":          # a source already here keeps its own settings
                    continue
                for hook in source_settings_importers:
                    if e.rec.get("settings"):
                        hook(db, e.target, e.rec["settings"])
            check()
            # collections
            for e in plan.collections:
                rec = e.rec
                if e.action == "reuse":
                    untrash("collection", e.target, bool(rec.get("trashed")))
                    continue
                db.run("INSERT INTO collection(id,name,description,tags,created_at,deleted_at) VALUES(?,?,?,?,?,?)",
                       (e.target, e.name, _text(rec.get("description"), 20000), dumps(tags(rec.get("tags"))),
                        _text(rec.get("created_at"), 40, stamp) or stamp, stamp if rec.get("trashed") else None))
                for mem in rec.get("members", []):
                    sid = m["source"].get(mem.get("source_id"))
                    if sid:
                        db.run("INSERT OR IGNORE INTO collection_member(collection_id,source_id,added_at,removed_at) VALUES(?,?,?,?)",
                               (e.target, sid, _text(mem.get("added_at"), 40, stamp) or stamp, mem.get("removed_at")))
            # databases and passages
            for e in plan.databases:
                rec = e.rec
                if e.action == "reuse":
                    untrash("embedding_db", e.target, bool(rec.get("trashed")))
                    add_themes(e.target, rec)
                    continue
                emb = rec.get("embedding") or {}
                col = m["collection"].get(rec.get("collection_id")) if rec.get("kind") == "collection" else None
                kind = "collection" if col else "sources"
                db.run("INSERT INTO embedding_db(id,title,description,tags,kind,collection_id,model,model_digest,chunking,dimension,"
                       "pinned,sort_order,created_at,deleted_at,options) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                       (e.target, e.name, _text(rec.get("description"), 20000), dumps(tags(rec.get("tags"))), kind, col,
                        _text(emb.get("model"), 200), _text(emb.get("model_digest"), 200), dumps(rec.get("chunking") or {}),
                        _int(emb.get("dimension")), int(bool(rec.get("pinned"))), _int(rec.get("sort_order")),
                        _text(rec.get("created_at"), 40, stamp) or stamp, stamp if rec.get("trashed") else None,
                        dumps({"hide_names": _option(rec, "hide_names"),
                               "clustering": _option(rec, "clustering") and bool(vectors.get(e.target))})))
                for mem in rec.get("members", []):
                    sid = m["source"].get(mem.get("source_id"))
                    if sid:
                        db.run("INSERT OR IGNORE INTO db_member(db_id,source_id,source_sha256_at_embed,chunk_count,embedded_at,"
                               "removed_from_collection,exclusions_hash) VALUES(?,?,?,?,?,?,?)",
                               (e.target, sid, _text(mem.get("source_sha256_at_embed"), 64), _int(mem.get("chunk_count")),
                                _text(mem.get("embedded_at"), 40, stamp) or stamp, int(bool(mem.get("removed_from_collection"))),
                                _text(mem.get("exclusions_hash"), 128) or ""))
                batch = vectors.get(e.target, ("", None))[0]
                rows: list[tuple] = []
                n = int(rec.get("passage_count", 0))
                for line in reader.lines(f"{rec['_dir']}/{rec['passages']}"):
                    sid = m["source"].get(line.get("source_id"))
                    row = line.get("row")
                    if sid is None or not isinstance(row, int) or not 0 <= row < n:
                        raise archive_error("archive_corrupt", "This project is damaged: a passage refers to a source or vector it does not have.")
                    rows.append((m["chunk"][line["id"]], e.target, sid, _int(line.get("seq")), _int(line.get("global_seq")),
                                 _text(line.get("text"), 5_000_000), _int(line.get("char_start")), _int(line.get("char_end")),
                                 line.get("page_start") if isinstance(line.get("page_start"), int) else None,
                                 line.get("page_end") if isinstance(line.get("page_end"), int) else None,
                                 line.get("section_label") if isinstance(line.get("section_label"), str) else None,
                                 batch, row, dumps(line.get("source_snapshot") or {})))
                    if len(rows) >= 2000:
                        db.many("INSERT INTO chunk(id,db_id,source_id,seq,global_seq,text,char_start,char_end,page_start,page_end,"
                                "section_label,vector_batch,vector_row,source_snapshot) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)", rows)
                        rows = []
                        check()
                if rows:
                    db.many("INSERT INTO chunk(id,db_id,source_id,seq,global_seq,text,char_start,char_end,page_start,page_end,"
                            "section_label,vector_batch,vector_row,source_snapshot) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)", rows)
                add_themes(e.target, rec)
            # groups
            for e in plan.groups:
                rec = e.rec
                if e.action == "reuse":
                    untrash("paragraph_group", e.target, bool(rec.get("trashed")))
                    continue
                db.run("INSERT INTO paragraph_group(id,name,description,db_id,query,query_text,model,top_n,per_source,created_at,deleted_at) "
                       "VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                       (e.target, e.name, _text(rec.get("description"), 20000), m["database"][rec["db_id"]],
                        dumps(rec.get("query")), _text(rec.get("query_text"), 20000), _text(rec.get("model"), 200),
                        _int(rec.get("top_n")), int(bool(rec.get("per_source"))),
                        _text(rec.get("created_at"), 40, stamp) or stamp, stamp if rec.get("trashed") else None))
                db.many("INSERT OR IGNORE INTO group_member(group_id,chunk_id,rank,score,excluded) VALUES(?,?,?,?,?)",
                        [(e.target, m["chunk"].get(x["chunk_id"], x["chunk_id"]), _int(x.get("rank")), float(x.get("score") or 0.0),
                          int(bool(x.get("excluded")))) for x in rec.get("members", []) if isinstance(x.get("chunk_id"), str)])
            # saved labels
            for e in plan.labels:
                if e.action == "reuse":
                    continue
                rec = e.rec
                seed = rec.get("seed")
                if seed is not None:
                    seed = {"field": _text(seed.get("field"), 200), "field_label": _text(seed.get("field_label"), 200),
                            "value": _text(seed.get("value"), 500), "label": _text(seed.get("label"), 500),
                            "others_as_counter": bool(seed.get("others_as_counter", True)),
                            "like_sources": [m["source"][x] for x in seed.get("like_sources", []) if m["source"].get(x)],
                            "unlike_sources": [m["source"][x] for x in seed.get("unlike_sources", []) if m["source"].get(x)]}
                    seed["like_source_count"], seed["unlike_source_count"] = len(seed["like_sources"]), len(seed["unlike_sources"])
                like = [m["chunk"].get(x, x) for x in rec["like"]]
                unlike = [m["chunk"].get(x, x) for x in rec["unlike"] if m["chunk"].get(x, x) not in set(like)]
                db.run("INSERT INTO saved_label(id,db_id,name,description,like_ids,unlike_ids,seed,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
                       (e.target, m["database"][rec["db_id"]], e.name, _text(rec.get("description"), 20000), dumps(like), dumps(unlike),
                        dumps(seed) if seed else None, _text(rec.get("created_at"), 40, stamp) or stamp,
                        _text(rec.get("updated_at"), 40, stamp) or stamp))
            check()
            # texts, variants, changes
            for e in plan.texts:
                if e.action == "reuse":
                    untrash("editable_text", e.target, bool(e.rec.get("trashed")))
                    continue
                self._text_rows(reader, plan, e, tags, stamp)
            # zines
            for e in plan.zines:
                rec = e.rec
                if e.action == "reuse":
                    untrash("zine", e.target, bool(rec.get("trashed")))
                    continue
                db.run("INSERT INTO zine(id,title,description,format,page_size,custom_mm,theme,pages,revision,created_at,updated_at,"
                       "version,riso,pages_v1,deleted_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                       (e.target, e.name, _text(rec.get("description"), 20000), rec["format"], _text(rec.get("page_size"), 100),
                        dumps(rec["custom_mm"]) if rec.get("custom_mm") is not None else None, dumps(rec.get("theme") or {}),
                        dumps(rec.get("pages") or []), _int(rec.get("revision")), _text(rec.get("created_at"), 40, stamp) or stamp,
                        _text(rec.get("updated_at"), 40, stamp) or stamp, _int(rec.get("version"), 2),
                        dumps(rec.get("riso") or {"enabled": False, "inks": [], "paper": "#F7F3EA"}),
                        dumps(rec["pages_v1"]) if rec.get("pages_v1") is not None else None, stamp if rec.get("trashed") else None))
            # the project
            p = plan.project
            assert p is not None
            db.run("INSERT INTO project(id,name,description,tags,created_at) VALUES(?,?,?,?,?)",
                   (p.target, p.name, _text(p.rec.get("description"), 20000), dumps(tags(p.rec.get("tags"))), stamp))
            for it in p.rec["items"]:
                db.run("INSERT OR IGNORE INTO project_item(project_id,item_kind,item_id,added_at) VALUES(?,?,?,?)",
                       (p.target, it["kind"], it["id"], _text(it.get("added_at"), 40, stamp) or stamp))

    def _text_rows(self, reader: ArchiveReader, plan: Plan, e: Entry, tags: Callable, stamp: str) -> None:
        db, m, rec = self.db, plan.maps, e.rec
        original = reader.read(f"{rec['_dir']}/text.md").decode("utf-8")
        if sha256_text(original) != rec["original_sha256"]:
            raise archive_error("archive_corrupt", "This project is damaged: a text does not match its checksum.", member=f"{rec['_dir']}/text.md")
        db.run("INSERT INTO editable_text(id,title,authors,tags,metadata,original_text,sha256,page_breaks,origin_path,created_at,deleted_at) "
               "VALUES(?,?,?,?,?,?,?,?,?,?,?)",
               (e.target, e.name, dumps(_strings(rec.get("authors"), 500, 100)), dumps(tags(rec.get("tags"))),
                dumps(_metadata(rec.get("metadata"))), original, rec["original_sha256"], dumps(rec.get("page_breaks") or []), None,
                _text(rec.get("created_at"), 40, stamp) or stamp, stamp if rec.get("trashed") else None))
        variants = e.extra["variants"]
        ids = {v["id"] for v in variants}
        pending = list(variants)
        placed: set[str] = set()
        while pending:                                          # parents before children
            progress = False
            for v in list(pending):
                parent = v.get("parent_id")
                if parent in ids and parent not in placed:
                    continue
                pending.remove(v)
                placed.add(v["id"])
                progress = True
                vid = m["variant"][v["id"]]
                group = m["group"].get(v.get("group_id")) if v.get("group_id") else None
                db.run("INSERT INTO variant(id,text_id,parent_variant_id,name,group_id,base_text,base_page_breaks,current_text,page_breaks,"
                       "revision,mark_theme,passage_theme,created_at,updated_at,base_format,current_format) "
                       "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                       (vid, e.target, m["variant"].get(parent) if parent in ids else None, _text(v.get("name"), 200, "Variant"), group,
                        original if v.get("base_is_original") else v["base_text"], dumps(v.get("base_page_breaks") or []),
                        v["current_text"], dumps(v.get("page_breaks") or []), _int(v.get("revision")),
                        _text(v.get("mark_theme"), 40, "underline"), _text(v.get("passage_theme"), 40, "hover_all"),
                        _text(v.get("created_at"), 40, stamp) or stamp, _text(v.get("updated_at"), 40, stamp) or stamp,
                        dumps(v.get("base_format") or {"block": {}, "runs": []}),
                        dumps(v.get("current_format") or {"block": {}, "runs": []})))
                change_ids: dict[str, str] = {}
                for c in v.get("changes", []):
                    wanted = c["id"]
                    ok = isinstance(wanted, str) and re.fullmatch(r"[A-Za-z0-9_]{3,64}", wanted)
                    taken = (not ok) or self.db.one("SELECT 1 FROM variant_change WHERE id=?", (wanted,)) is not None
                    change_ids[wanted] = new_id("chg") if taken else wanted
                for c in v.get("changes", []):
                    db.run("INSERT INTO variant_change(id,variant_id,revision,kind,char_start,char_end,before,after,pos,group_id,chunk_id,"
                           "chunk_char_start,chunk_char_end,rank,score,undoes,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                           (change_ids[c["id"]], vid, c["revision"], c["kind"], c.get("char_start"), c.get("char_end"), c["before"],
                            c["after"], c.get("pos"), m["group"].get(c.get("group_id"), c.get("group_id")),
                            m["chunk"].get(c.get("chunk_id"), c.get("chunk_id")), c.get("chunk_char_start"),
                            c.get("chunk_char_end"), c.get("rank"), c.get("score"),
                            change_ids.get(c.get("undoes"), c.get("undoes")), _text(c.get("created_at"), 40, stamp) or stamp))
            if not progress:                                    # a cycle: attach what is left without a parent
                for v in pending:
                    v["parent_id"] = None
        # (variants of a text that was added are never in the trash: the text carries that)

    # ----- layouts, after the rows are safe
    def _layouts(self, reader: ArchiveReader, plan: Plan, check: Callable[[], None]) -> None:
        """Copies the layout and regions files so the map works at once. They are caches: only used when every passage id
        is unchanged, and the engine ignores any that do not fit this machine (for example another UMAP version)."""
        for e in plan.databases:
            rec = e.rec
            if e.action == "reuse" or e.extra.get("remap_chunks") or not rec.get("layouts"):
                continue
            try:
                index = reader.json(f"{rec['_dir']}/{rec['layouts']}")
                folder = self.root / "projections" / e.target
                count = int(rec.get("passage_count", 0))
                for f in index.get("files", []):
                    name = f.get("name")
                    member = f"{rec['_dir']}/layouts/{name}"
                    if (isinstance(name, str) and LAYOUT_NAME.match(name) and name.startswith(f"{count}-") and member in reader.files):
                        reader.extract(member, folder / name, check)
            except WispError as exc:
                if exc.code == "job_cancelled":
                    raise
            except Exception:
                pass

    # ----- prepared theme words, after the rows are safe (a cache: any trouble leaves the words to be prepared on first use)
    def _theme_words(self, reader: ArchiveReader, plan: Plan, check: Callable[[], None]) -> int:
        n = 0
        for e in plan.databases:
            if e.action != "reuse" and theme_words.offered(reader, e.rec) is not None:
                n += theme_words.restore(self.service, reader, e.rec, e.target, check)
        return n

    # ----- result
    def _summary(self, plan: Plan, reader: ArchiveReader, already: bool) -> dict:
        p = plan.project
        assert p is not None
        created: dict[str, int] = {}
        reused: dict[str, int] = {}
        renamed: list[dict] = []
        for kind, entries in (("sources", plan.sources), ("collections", plan.collections), ("databases", plan.databases),
                              ("groups", plan.groups), ("labels", plan.labels), ("texts", plan.texts), ("zines", plan.zines)):
            created[kind] = sum(1 for e in entries if e.action != "reuse")
            reused[kind] = sum(1 for e in entries if e.action == "reuse")
            for e in entries:
                if e.renamed:
                    renamed.append({"kind": kind[:-1], "from": e.rec.get("title") or e.rec.get("name"), "to": e.name})
        if p.renamed:
            renamed.append({"kind": "project", "from": p.rec.get("name"), "to": p.name})
        missing = sum(1 for e in plan.sources if e.action == "add" and not e.extra.get("has_file"))
        warnings = list(plan.warnings)
        if missing:
            warnings.append(f"{missing} book file{'s were' if missing != 1 else ' was'} not in the archive, so "
                            f"{'those sources show' if missing != 1 else 'that source shows'} as missing. Relink them in Sources.")
        return {"project_id": p.target, "project_name": p.name, "already_imported": already, "created": created,
                "reused": reused, "renamed": renamed, "missing_book_files": missing, "warnings": warnings,
                "models": _model_status(self.service, plan)}
