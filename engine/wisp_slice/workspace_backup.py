"""Versioned private workspace bundles and verified restore to a new directory.

SQLite's online backup API captures each database while the application owns its
exclusive maintenance gate. All managed bytes are staged during that same gate;
compression can then run without preventing composition saves.
"""
from __future__ import annotations

from contextlib import closing
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import sqlite3
import stat
import struct
import tempfile
import uuid
import zipfile

from .fsmove import move_into_place
from .candidate_store import encode, now
from .errors import WispError
from .storage import CacheStore

SCHEMA_VERSION = 1
MAX_FILES = 100_000
MAX_TOTAL_BYTES = 32 * 1024**3
MAX_FILE_BYTES = 8 * 1024**3
MAX_MANIFEST_BYTES = 24 * 1024**2
MAX_DIRECTORY_BYTES = 128 * 1024**2
DATABASE_VERSIONS = {"workspace.sqlite3": 3, "library.sqlite3": 2, "retrievals.sqlite3": 1, "candidate.sqlite3": 1}
MANAGED_TREES = {"books", "library", "Trash", "publications", "experiments"}
_RESERVED = re.compile(r"^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)", re.I)


def _fail(message="This backup failed verification. No workspace was replaced.", code="backup_invalid"):
    return WispError(code, message, status_code=409)


def _link(path: Path) -> bool:
    return path.is_symlink() or (hasattr(path, "is_junction") and path.is_junction())


def _safe_path(path: Path, root: Path) -> None:
    if not path.resolve().is_relative_to(root.resolve()):
        raise _fail("A managed file is outside the private storage boundary.", "backup_path_unsafe")
    for part in (path, *path.parents):
        if _link(part):
            raise _fail("Backups cannot follow linked files or folders.", "backup_path_unsafe")
        if part == root:
            break


def _relative(value: str) -> str:
    if not isinstance(value, str) or not value or len(value) > 1024 or any(ord(char) < 32 or char in '\\:<>"|?*' for char in value):
        raise _fail()
    path = PurePosixPath(value)
    if path.is_absolute() or str(path) != value or any(part in (".", "..") or part.endswith((" ", ".")) or _RESERVED.match(part) for part in path.parts):
        raise _fail()
    return value


def _allowed(relative: str) -> bool:
    path = PurePosixPath(relative)
    if len(path.parts) == 1:
        return relative in DATABASE_VERSIONS or bool(re.fullmatch(r"(?:workspace|library)\.schema-v[0-9]+(?:[.-][A-Za-z0-9]+)?\.sqlite3", relative))
    return path.parts[0] in MANAGED_TREES and not any(part.startswith(".") for part in path.parts)


def _sha(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        while block := stream.read(1024 * 1024):
            digest.update(block)
    return digest.hexdigest()


def _bounded_zip_directory(path: Path) -> None:
    """Bound the central directory before ZipFile allocates its entire contents."""
    try:
        size = path.stat().st_size
        with path.open("rb") as stream:
            tail_start = max(0, size - 65557)
            stream.seek(tail_start)
            tail = stream.read(65557)
            offset = tail.rfind(b"PK\x05\x06")
            if offset < 0 or offset + 22 > len(tail):
                raise ValueError("missing directory")
            _, disk, directory_disk, disk_count, count, directory_size, directory_offset, comment = struct.unpack_from("<4s4H2IH", tail, offset)
            if offset + 22 + comment != len(tail) or disk or directory_disk or disk_count != count:
                raise ValueError("unsupported directory")
            boundary = tail_start + offset
            locator = b""
            if boundary >= 20:
                stream.seek(boundary - 20)
                locator = stream.read(20)
            zip64 = directory_size == 0xFFFFFFFF or directory_offset == 0xFFFFFFFF or (count == 65535 and locator.startswith(b"PK\x06\x07"))
            if zip64:
                if boundary < 20:
                    raise ValueError("missing ZIP64 locator")
                signature, locator_disk, record_offset, disks = struct.unpack("<4sIQI", locator)
                if signature != b"PK\x06\x07" or locator_disk or disks != 1 or record_offset + 56 > boundary - 20:
                    raise ValueError("invalid ZIP64 locator")
                stream.seek(record_offset)
                signature, length, _, _, disk, directory_disk, disk_count, count, directory_size, directory_offset = struct.unpack("<4sQ2H2I4Q", stream.read(56))
                if signature != b"PK\x06\x06" or not 44 <= length <= 1024 or record_offset + 12 + length > boundary - 20 or disk or directory_disk or disk_count != count:
                    raise ValueError("invalid ZIP64 directory")
                boundary = record_offset
            if not 1 <= count <= MAX_FILES + 1 or directory_size > MAX_DIRECTORY_BYTES or directory_offset + directory_size > boundary:
                raise ValueError("directory limit")
    except (OSError, ValueError, struct.error) as exc:
        raise _fail("This backup has an unreadable or oversized archive directory.") from exc


def _private(path: Path, *, directory=False):
    from .runtime_security import restrict_private
    try:
        restrict_private(path, directory=directory)
    except WispError as exc:
        raise WispError("backup_permissions_failed", "The backup location cannot protect private workspace files. Choose a local folder with private file permissions.", status_code=409) from exc


def _database(path: Path, expected_name: str, *, verify_records=True, check=lambda: None) -> int:
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=10)) as connection:
        if verify_records and connection.execute("PRAGMA quick_check").fetchone()[0] != "ok":
            raise _fail("A database snapshot failed its integrity check.")
        version = connection.execute("PRAGMA user_version").fetchone()[0]
        base_name = expected_name.split(".schema-v")[0] + ".sqlite3" if ".schema-v" in expected_name else expected_name
        if version < 0 or version > DATABASE_VERSIONS.get(base_name, -1):
            raise _fail("This backup needs a newer compatible engine.", "backup_schema_incompatible")
        tables = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")}
        from .workspace_preflight import validate_table_shapes
        try:
            validate_table_shapes(connection, base_name.removesuffix(".sqlite3"), version, tables)
        except ValueError as exc:
            raise _fail("A database does not match a supported workspace schema.", "backup_schema_incompatible") from exc
        required = {"workspace.sqlite3": {"workspace_meta", "projects", "sessions", "session_snapshots", "poems", "poem_snapshots"},
                    "library.sqlite3": {"library_documents", "library_revisions"}, "retrievals.sqlite3": {"retrievals"},
                    "candidate.sqlite3": {"workflow_current", "workflow_revisions", "workflow_requests"}}[base_name]
        if tables and not required <= tables:
            raise _fail("A database does not match the supported workspace schema.", "backup_schema_incompatible")
        if "workspace_meta" in tables:
            row = connection.execute("SELECT value FROM workspace_meta WHERE key='schema_version'").fetchone()
            if row is None or row[0] not in ("1", "2", "3") or (version and int(row[0]) != version):
                raise _fail("The workspace schema versions do not agree.", "backup_schema_incompatible")
        if verify_records and connection.execute("PRAGMA foreign_key_check").fetchone() is not None:
            raise _fail("A database snapshot has broken record references.")
        if verify_records:
            _record_checksums(connection, check=check)
    return version


def _record_checksums(connection, *, check):
    """Verify existing authority hashes, rather than blessing corrupt DB bytes.

    Incremental BLOB reads also work on SQLite TEXT storage and keep memory
    bounded when a historical retrieval contains a large amount of evidence.
    Names below are fixed application schema identifiers, never archive input.
    """
    tables = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    pairs = {
        "library_documents": [("payload", "sha256")], "library_revisions": [("payload", "sha256")],
        "retrievals": [("payload", "sha256")], "session_snapshots": [("payload_json", "payload_sha256")],
        "poem_snapshots": [("original_text", "original_sha256"), ("transformed_text", "transformed_sha256")],
        "poem_catalog_snapshots": [("payload_json", "payload_sha256")],
        "zine_definitions": [("definition_json", "definition_sha256")], "zine_exports": [("manifest_json", "manifest_sha256")],
        "zine_previews": [("manifest_json", "manifest_sha256")],
        "publishing_revisions": [("payload", "sha256")], "publishing_requests": [("payload", "sha256")],
        "workflow_revisions": [("payload", "sha256")], "workflow_requests": [("response", "response_sha256")],
        "workflow_job_events": [("payload", "sha256")], "workflow_transform_events": [("payload", "sha256")],
        "workflow_transform_summaries": [("payload", "sha256")],
        "project_workflow_revisions": [("payload", "sha256")], "project_workflow_requests": [("response", "sha256")],
        "exploration_revisions": [("payload", "sha256")], "exploration_requests": [("payload", "sha256")],
        "inquiry_revisions": [("payload", "sha256")], "inquiry_requests": [("payload", "sha256")],
        "inquiry_job_requests": [("payload", "sha256")],
    }
    for table, columns in pairs.items():
        if table not in tables:
            continue
        for column, checksum_column in columns:
            for row_id, expected in connection.execute(f"SELECT rowid,{checksum_column} FROM {table}"):
                check()
                digest = hashlib.sha256()
                with connection.blobopen(table, column, row_id, readonly=True) as stream:
                    while block := stream.read(1024 * 1024):
                        check()
                        digest.update(block)
                if digest.hexdigest() != expected:
                    raise _fail("A saved workspace record failed its original checksum check.", "backup_record_corrupt")
    if "poem_snapshots" in tables:
        from .workspace import _poem_snapshot
        connection.row_factory = sqlite3.Row
        for row in connection.execute("SELECT rowid, length(original_text)+length(transformed_text)+length(occurrences_json)+length(provenance_json)+length(session_payload_json) AS size FROM poem_snapshots"):
            check()
            if row["size"] > 16 * 1024 * 1024:
                raise _fail("A saved poem exceeds the supported snapshot size.")
            snapshot = connection.execute("SELECT ps.*,p.session_id,s.project_id FROM poem_snapshots ps JOIN poems p ON p.id=ps.poem_id JOIN sessions s ON s.id=p.session_id WHERE ps.rowid=?", (row["rowid"],)).fetchone()
            _poem_snapshot(snapshot)
        connection.row_factory = None


class WorkspaceBackup:
    def __init__(self, root, gate, *, pending_jobs=lambda: 0):
        self.root = CacheStore(root).root
        self.gate, self.pending_jobs = gate, pending_jobs
        self.backup_root = self.root / "backups"

    def create(self, *, backup_id, name, include_sources=True, include_vectors=True, destination=None, check=lambda: None, progress=lambda *args: None):
        if not re.fullmatch(r"backup-[0-9a-f]{32}", backup_id):
            raise _fail()
        self.root.mkdir(parents=True, exist_ok=True)
        _safe_path(self.backup_root, self.root)
        self.backup_root.mkdir(exist_ok=True)
        archive = self.backup_root / (backup_id + ".wispbundle")
        if destination is not None:
            archive = self._new_destination(destination, directory=False, allow_existing=True)
        if archive.exists() or _link(archive):
            # An interruption may occur after exclusive archive publication but
            # before its catalog receipt. Reuse only this exact verified bundle.
            if _link(archive):
                raise _fail("Choose a new backup filename. Existing files are never replaced.", "backup_destination_exists")
            verified = self.verify(archive, check=check)
            previous = verified["manifest"]
            if any(previous.get(key) != value for key, value in {
                "backup_id": backup_id, "name": name, "include_sources": include_sources,
                "include_vectors": include_vectors, "source_root": str(self.root)}.items()):
                raise _fail("The destination contains a different backup. It was left unchanged.", "backup_destination_exists")
            return {key: previous[key] for key in ("backup_id", "name", "include_sources", "include_vectors", "omitted_counts", "file_count", "byte_count")} | {
                "status": "verified", "archive_path": str(archive), "manifest_sha256": verified["manifest_sha256"],
                "archive_sha256": _sha(archive), "reused_verified_archive": True}
        # TemporaryDirectory owns only the exact new random directory it creates.
        with tempfile.TemporaryDirectory(prefix=".backup-stage-", dir=self.backup_root) as folder:
            stage = Path(folder)
            _private(stage, directory=True)
            manifest = {"format": "wisp-workspace-bundle", "schema_version": SCHEMA_VERSION,
                        "backup_id": backup_id, "name": name, "created_at": now(), "source_root": str(self.root),
                        "include_sources": include_sources, "include_vectors": include_vectors,
                        "model_files_included": False, "files": [], "database_versions": {},
                        "omitted_counts": {"sources": 0, "vectors": 0},
                        "limitations": ["Exact old snapshots retain original paths; unfinished external file reviews may need their files selected again.",
                                        "Model software and weights, runtime tokens, locks, logs and other backups are excluded."]}
            with self.gate.maintenance():
                if self.pending_jobs():
                    raise _fail("Wait for pending research jobs to finish or cancel them before backing up.", "backup_jobs_pending")
                paths = []
                for child in self.root.iterdir():
                    if child.name in DATABASE_VERSIONS or (child.is_file() and _allowed(child.name)):
                        paths.append(child)
                    elif child.name in MANAGED_TREES:
                        _safe_path(child, self.root)
                        for directory, subdirs, files in os.walk(child, followlinks=False):
                            for subdir in subdirs:
                                _safe_path(Path(directory) / subdir, self.root)
                            for filename in files:
                                paths.append(Path(directory) / filename)
                            if len(paths) > MAX_FILES:
                                raise _fail("This workspace exceeds the 100,000-file backup limit.", "backup_size_limit")
                total = 0
                for index, source in enumerate(sorted(paths)):
                    check()
                    _safe_path(source, self.root)
                    relative = _relative(source.relative_to(self.root).as_posix())
                    if not _allowed(relative):
                        continue
                    is_source = relative.startswith(("library/Books/", "Trash/Sources/"))
                    is_vector = (source.name == "vectors.npy" or source.name.startswith("contextvector-")
                                 or (relative.startswith("experiments/exports/") and source.suffix == ".zip"))
                    if (is_source and not include_sources) or (is_vector and not include_vectors):
                        manifest["omitted_counts"]["sources" if is_source else "vectors"] += 1
                        continue
                    if source.stat().st_size > MAX_FILE_BYTES:
                        raise _fail("A workspace file exceeds the 8 GiB backup limit.", "backup_size_limit")
                    target = stage / "files" / relative
                    target.parent.mkdir(parents=True, exist_ok=True)
                    if relative in DATABASE_VERSIONS:
                        with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True, timeout=10)) as original, closing(sqlite3.connect(target)) as copied:
                            original.backup(copied, pages=1024, progress=lambda *_: check())
                            copied.commit()
                        manifest["database_versions"][relative] = _database(target, relative, verify_records=False)
                    else:
                        shutil.copyfile(source, target, follow_symlinks=False)
                        _safe_path(source, self.root)
                        _safe_path(target, stage)
                        if _sha(source) != _sha(target):
                            raise _fail("A managed file changed while the backup was being copied. Try again.", "backup_source_changed")
                    size = target.stat().st_size
                    total += size
                    if total > MAX_TOTAL_BYTES or size > MAX_FILE_BYTES:
                        raise _fail("This workspace exceeds the 32 GiB backup limit.", "backup_size_limit")
                    manifest["files"].append({"path": relative, "bytes": size, "sha256": _sha(target)})
                    progress("copying workspace", index + 1, len(paths))
            manifest.update(file_count=len(manifest["files"]), byte_count=total)
            raw, manifest_sha = encode(manifest, limit=MAX_MANIFEST_BYTES)
            temporary = stage / "bundle.wispbundle"
            with zipfile.ZipFile(temporary, "x", compression=zipfile.ZIP_DEFLATED, compresslevel=6, allowZip64=True) as bundle:
                bundle.writestr("manifest.json", raw.encode("utf-8"))
                for index, item in enumerate(manifest["files"]):
                    check()
                    bundle.write(stage / "files" / item["path"], "files/" + item["path"])
                    progress("packing verified workspace", index + 1, len(manifest["files"]))
            self.verify(temporary, expected_manifest_sha256=manifest_sha, check=check)
            check()
            # Exclusive hard-link publication avoids overwrites on both Windows
            # and POSIX. A cross-volume target is first copied beside itself.
            publish_temp = None
            try:
                if archive.parent.resolve() == temporary.parent.resolve():
                    os.link(temporary, archive)
                else:
                    descriptor, temp_name = tempfile.mkstemp(prefix=".wisp-backup-", dir=archive.parent)
                    publish_temp = Path(temp_name)
                    with os.fdopen(descriptor, "wb") as outgoing, temporary.open("rb") as incoming:
                        _private(publish_temp)
                        shutil.copyfileobj(incoming, outgoing, length=1024 * 1024)
                        outgoing.flush()
                        os.fsync(outgoing.fileno())
                    if _sha(publish_temp) != _sha(temporary):
                        raise _fail()
                    os.link(publish_temp, archive)
            except FileExistsError as exc:
                raise _fail("The backup destination now exists. It was left unchanged.", "backup_destination_exists") from exc
            finally:
                if publish_temp is not None:
                    publish_temp.unlink(missing_ok=True)
        return {key: manifest[key] for key in ("backup_id", "name", "include_sources", "include_vectors", "omitted_counts", "file_count", "byte_count")} | {
            "status": "verified", "archive_path": str(archive), "manifest_sha256": manifest_sha, "archive_sha256": _sha(archive)}

    @staticmethod
    def _new_destination(value, *, directory, allow_existing=False):
        if not isinstance(value, str) or len(value) > 4096 or not Path(value).is_absolute():
            raise _fail("Choose a new absolute destination path.", "backup_destination_invalid")
        raw = Path(value).expanduser()
        if any(_link(part) for part in (raw, *raw.parents)):
            raise _fail("Choose a destination without linked folders.", "backup_destination_invalid")
        path = raw.resolve()
        CacheStore(path if directory else path.parent)  # Never create private artifacts in Git.
        if (path.exists() or _link(path)) and not (allow_existing and not directory and path.is_file() and not _link(path)):
            raise _fail("Choose a destination that does not already exist. Existing workspaces are never replaced.", "backup_destination_exists")
        if not path.parent.is_dir():
            raise _fail("The destination's parent folder must already exist.", "backup_destination_invalid")
        return path

    def verify(self, archive, *, expected_manifest_sha256=None, check=lambda: None, extract_to=None):
        path = Path(archive)
        if not path.is_file() or _link(path) or path.stat().st_size > MAX_TOTAL_BYTES:
            raise _fail("This backup archive is unavailable or exceeds the size limit.")
        try:
            _bounded_zip_directory(path)
            with zipfile.ZipFile(path) as bundle:
                entries = bundle.infolist()
                if not 1 <= len(entries) <= MAX_FILES + 1:
                    raise _fail()
                names, total = set(), 0
                for info in entries:
                    _relative(info.filename)
                    mode = (info.external_attr >> 16) & 0xFFFF
                    if (info.filename.casefold() in names or info.is_dir() or stat.S_ISLNK(mode)
                            or (stat.S_IFMT(mode) not in (0, stat.S_IFREG)) or info.flag_bits & 1
                            or info.file_size > MAX_FILE_BYTES or info.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)):
                        raise _fail()
                    names.add(info.filename.casefold())
                    total += info.file_size
                    if total > MAX_TOTAL_BYTES + MAX_MANIFEST_BYTES:
                        raise _fail()
                info = bundle.getinfo("manifest.json")
                if info.file_size > MAX_MANIFEST_BYTES:
                    raise _fail()
                raw = bundle.read(info)
                checksum = hashlib.sha256(raw).hexdigest()
                if expected_manifest_sha256 is not None and checksum != expected_manifest_sha256:
                    raise _fail("The backup manifest no longer matches its saved checksum.")
                manifest = json.loads(raw)
                if (not isinstance(manifest, dict) or manifest.get("format") != "wisp-workspace-bundle"
                        or type(manifest.get("schema_version")) is not int or manifest["schema_version"] != SCHEMA_VERSION):
                    raise _fail("This backup format needs a compatible engine.", "backup_schema_incompatible")
                required = {"format", "schema_version", "backup_id", "name", "created_at", "source_root", "include_sources", "include_vectors",
                            "model_files_included", "files", "database_versions", "omitted_counts", "limitations", "file_count", "byte_count"}
                if set(manifest) != required or not isinstance(manifest["backup_id"], str) or not re.fullmatch(r"backup-[0-9a-f]{32}", manifest["backup_id"]):
                    raise _fail()
                if (not isinstance(manifest["name"], str) or not 1 <= len(manifest["name"]) <= 200
                        or not isinstance(manifest["created_at"], str) or len(manifest["created_at"]) > 100
                        or not isinstance(manifest["source_root"], str) or len(manifest["source_root"]) > 4096 or not Path(manifest["source_root"]).is_absolute()
                        or type(manifest["include_sources"]) is not bool or type(manifest["include_vectors"]) is not bool or manifest["model_files_included"] is not False
                        or type(manifest["file_count"]) is not int or type(manifest["byte_count"]) is not int or manifest["byte_count"] < 0):
                    raise _fail()
                omitted, versions, limitations = manifest["omitted_counts"], manifest["database_versions"], manifest["limitations"]
                if (not isinstance(omitted, dict) or set(omitted) != {"sources", "vectors"} or any(type(value) is not int or value < 0 for value in omitted.values())
                        or not isinstance(versions, dict) or set(versions) - set(DATABASE_VERSIONS) or any(type(value) is not int or not 0 <= value <= DATABASE_VERSIONS[key] for key, value in versions.items())
                        or not isinstance(limitations, list) or len(limitations) > 10 or any(not isinstance(value, str) or len(value) > 2000 for value in limitations)):
                    raise _fail()
                items = manifest.get("files")
                if not isinstance(items, list) or len(items) > MAX_FILES or manifest.get("file_count") != len(items):
                    raise _fail()
                expected_names, byte_count = {"manifest.json"}, 0
                with tempfile.TemporaryDirectory(prefix="wisp-verify-") as temporary:
                    database_root = Path(temporary)
                    for item in items:
                        check()
                        if not isinstance(item, dict) or set(item) != {"path", "bytes", "sha256"}:
                            raise _fail()
                        relative = _relative(item["path"])
                        if not _allowed(relative) or type(item["bytes"]) is not int or not 0 <= item["bytes"] <= MAX_FILE_BYTES or not isinstance(item["sha256"], str) or not re.fullmatch(r"[0-9a-f]{64}", item["sha256"]):
                            raise _fail()
                        member = "files/" + relative
                        if member.casefold() in expected_names:
                            raise _fail()
                        expected_names.add(member.casefold())
                        entry = bundle.getinfo(member)
                        if entry.file_size != item["bytes"]:
                            raise _fail()
                        target = Path(extract_to) / relative if extract_to is not None else database_root / relative if relative.endswith(".sqlite3") else None
                        if target is not None:
                            target.parent.mkdir(parents=True, exist_ok=True)
                        digest, copied = hashlib.sha256(), 0
                        with bundle.open(entry) as incoming:
                            outgoing = target.open("xb") if target is not None else None
                            try:
                                while block := incoming.read(1024 * 1024):
                                    check()
                                    copied += len(block)
                                    if copied > item["bytes"]:
                                        raise _fail()
                                    digest.update(block)
                                    if outgoing is not None:
                                        outgoing.write(block)
                            finally:
                                if outgoing is not None:
                                    outgoing.close()
                        if copied != item["bytes"] or digest.hexdigest() != item["sha256"]:
                            raise _fail("A backup artifact failed its checksum check.")
                        byte_count += copied
                        if relative.endswith(".sqlite3"):
                            version = _database(target, relative, check=check)
                            if relative in DATABASE_VERSIONS and manifest.get("database_versions", {}).get(relative) != version:
                                raise _fail()
                if names != expected_names or byte_count != manifest.get("byte_count"):
                    raise _fail()
            return {"status": "verified", "manifest_sha256": checksum, "manifest": manifest}
        except WispError:
            raise
        except (OSError, ValueError, KeyError, RuntimeError, sqlite3.Error, zipfile.BadZipFile, EOFError) as exc:
            raise _fail() from exc

    def restore(self, archive, *, destination, expected_manifest_sha256=None, check=lambda: None, progress=lambda *args: None):
        target = self._new_destination(destination, directory=True)
        if target.is_relative_to(self.root) or self.root.is_relative_to(target):
            raise _fail("Restore into a new folder outside the current workspace.", "backup_destination_invalid")
        stage = Path(tempfile.mkdtemp(prefix=".wisp-restore-", dir=target.parent))
        try:
            _private(stage, directory=True)
            progress("verifying and restoring workspace", 0, 1)
            verified = self.verify(archive, expected_manifest_sha256=expected_manifest_sha256, check=check, extract_to=stage)
            check()
            relocation = self._relocate_sources(stage, target, verified["manifest"])
            report = {"schema_version": 1, "backup_id": verified["manifest"]["backup_id"], "manifest_sha256": verified["manifest_sha256"],
                      "restored_at": now(), "original_root": verified["manifest"]["source_root"], "destination": str(target),
                      "include_sources": verified["manifest"]["include_sources"], "include_vectors": verified["manifest"]["include_vectors"],
                      "relocation": relocation, "limitations": verified["manifest"]["limitations"]}
            text, _ = encode(report)
            (stage / "restore-manifest.json").write_text(text, encoding="utf-8")
            check()
            if target.exists() or _link(target):
                raise _fail("The restore destination now exists. It was left unchanged.", "backup_destination_exists")
            # Windows rename is exclusive. This entire tree was created above;
            # no existing workspace is ever traversed or deleted by cleanup.
            move_into_place(stage, target)
            progress("workspace restored", 1, 1)
            return {"status": "restored", **report, "restart_required": True}
        finally:
            if stage.exists():
                shutil.rmtree(stage)

    @staticmethod
    def _relocate_sources(stage, destination, manifest):
        database = stage / "library.sqlite3"
        changed, trash_changed = 0, 0
        if not database.exists():
            return {"source_revisions_appended": 0, "trash_journals_relocated": 0}
        from .library import LibraryStore
        original = Path(manifest["source_root"])

        def relocate(value):
            if not isinstance(value, str):
                return value
            path = Path(value)
            try:
                relative = path.relative_to(original)
            except ValueError:
                return value
            if relative.parts[:2] not in (("library", "Books"), ("Trash", "Sources")):
                return value
            return str(destination / relative)

        with closing(sqlite3.connect(database)) as connection:
            connection.row_factory = sqlite3.Row
            connection.execute("BEGIN IMMEDIATE")
            for row in connection.execute("SELECT * FROM library_documents WHERE kind='source'").fetchall():
                payload = json.loads(row["payload"])
                if hashlib.sha256(row["payload"].encode("utf-8")).hexdigest() != row["sha256"]:
                    raise _fail("A source card failed its saved checksum check.")
                updated = relocate(payload.get("source_path"))
                if updated != payload.get("source_path"):
                    payload["source_path"] = updated
                    LibraryStore._put_in_transaction(connection, "source", row["id"], payload, expected_revision=row["revision"])
                    changed += 1
            if connection.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='trash_items'").fetchone():
                for row in connection.execute("SELECT kind,entity_id,files_json FROM trash_items WHERE kind='source'").fetchall():
                    files = json.loads(row["files_json"])
                    edited = False
                    for item in files:
                        for key in ("source_path", "trash_path", "restore_path"):
                            if key in item:
                                value = relocate(item[key])
                                edited |= value != item[key]
                                item[key] = value
                    if edited:
                        text, _ = encode(files)
                        connection.execute("UPDATE trash_items SET files_json=? WHERE kind=? AND entity_id=?", (text, row["kind"], row["entity_id"]))
                        trash_changed += 1
            connection.commit()
        return {"source_revisions_appended": changed, "trash_journals_relocated": trash_changed}
