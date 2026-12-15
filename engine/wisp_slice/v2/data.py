"""Data folder management (S9b): the data-folder path, backup to a .zip and restore from one.

A backup is a zip of the data-v2 root: ``manifest.json`` (format, backup version, schema version, per-file sha256
and size) plus ``data/<relative path>`` for every file. The SQLite database is written with SQLite's online backup
API, so a backup taken while the engine runs is consistent. Source texts are referenced in place and are not part
of a backup (the manifest says so).

Restore never touches the live folder until the archive has been fully validated in a staging folder next to it:
every member is hashed, the database passes ``PRAGMA integrity_check`` and a schema newer than this engine is
refused. Then the writers are stopped, the live folder is renamed to ``<name>.before-restore-<stamp>`` (kept, so
nothing is lost) and the staged folder is renamed into place; a failure at any step renames the original back.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import sqlite3
import stat
import time
import uuid
import zipfile
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from typing import Any, Callable

from ..fsmove import move_into_place
from ..errors import WispError
from .migrations import LATEST_VERSION
from .util import err

BACKUP_FORMAT = "speculate-backup"
BACKUP_VERSION = 1
DB_NAME = "speculate.sqlite"
# Never part of a backup: the writer lock, SQLite sidecars (the snapshot is checkpointed) and the import inbox.
SKIP_NAMES = {".wisp-writer.lock", DB_NAME + "-wal", DB_NAME + "-shm", DB_NAME + "-journal"}
SKIP_TOP = {"inbox"}
MAX_MEMBERS = 2_000_000
CHUNK = 1024 * 1024


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while block := f.read(CHUNK):
            h.update(block)
    return h.hexdigest()


def _iter_files(root: Path):
    for current, dirs, names in os.walk(root):
        cur = Path(current)
        rel_dir = cur.relative_to(root)
        if rel_dir == Path("."):
            dirs[:] = [d for d in dirs if d not in SKIP_TOP]
        dirs[:] = [d for d in dirs if not (cur / d).is_symlink()]
        for name in sorted(names):
            p = cur / name
            if p.is_symlink() or name in SKIP_NAMES or name == DB_NAME:
                continue
            yield p, (rel_dir / name).as_posix()


def folder_stats(root: Path) -> tuple[int, int]:
    size = count = 0
    for p, _ in _iter_files(root):
        try:
            size += p.stat().st_size
            count += 1
        except OSError:
            pass
    db = root / DB_NAME
    if db.exists():
        size += db.stat().st_size
        count += 1
    return size, count


class DataManager:
    """Operates on one SpeculateService; restore replaces the service held by the app."""

    def __init__(self, service: Any) -> None:
        self.service = service

    # ----------------------------------------------------------------------------------- info
    def info(self) -> dict:
        root = self.service.root
        size, count = folder_stats(root)
        return {"path": str(root.resolve()), "exists": root.exists(), "schema_version": self.service.db.schema_version,
                "latest_schema_version": LATEST_VERSION, "size_bytes": size, "file_count": count,
                "backup_version": BACKUP_VERSION}

    # ----------------------------------------------------------------------------------- backup
    def backup(self, payload: dict) -> dict:
        target = _zip_path(payload.get("path"), must_exist=False)
        root = self.service.root.resolve()
        resolved = target.resolve()
        if resolved == root or root in resolved.parents:
            raise err("backup_inside_data", "Choose a location outside the data folder for the backup.", 400)
        if target.exists() and not payload.get("overwrite"):
            raise err("backup_exists", "A file with that name already exists.", 409, path=str(target))
        if not target.parent.is_dir():
            raise err("backup_folder_missing", "The folder for the backup does not exist.", 400, path=str(target.parent))
        tmp_dir = target.parent / f".speculate-backup-{uuid.uuid4().hex[:8]}"
        tmp_dir.mkdir()
        partial = target.parent / (target.name + f".{uuid.uuid4().hex[:8]}.part")
        try:
            snapshot = tmp_dir / DB_NAME
            self._snapshot_db(snapshot)
            files: list[dict] = []
            sources: list[tuple[Path, str]] = [(snapshot, DB_NAME)] + list(_iter_files(root))
            with zipfile.ZipFile(partial, "w", zipfile.ZIP_DEFLATED, compresslevel=6, allowZip64=True) as zf:
                for path, rel in sources:
                    try:
                        files.append({"path": rel, "size": path.stat().st_size, "sha256": _sha256(path)})
                        zf.write(path, "data/" + rel)
                    except FileNotFoundError:
                        files = [f for f in files if f["path"] != rel]  # vanished while running (e.g. a temp file)
                manifest = {"format": BACKUP_FORMAT, "backup_version": BACKUP_VERSION,
                            "schema_version": self.service.db.schema_version,
                            "created_at": datetime.now(timezone.utc).isoformat(),
                            "source": "speculate-engine", "file_count": len(files),
                            "total_bytes": sum(f["size"] for f in files),
                            "note": "Source texts are referenced in place and are not included.", "files": files}
                zf.writestr("manifest.json", json.dumps(manifest, indent=1))
            os.replace(partial, target)
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)
            if partial.exists():
                partial.unlink(missing_ok=True)
        return {"path": str(target), "size_bytes": target.stat().st_size, "file_count": len(files),
                "schema_version": manifest["schema_version"], "created_at": manifest["created_at"]}

    def _snapshot_db(self, dest: Path) -> None:
        db = self.service.db
        with db._rlock:  # one consistent view: no writer runs while the pages are copied
            out = sqlite3.connect(dest)
            try:
                db.conn.backup(out)
            finally:
                out.close()

    # ----------------------------------------------------------------------------------- restore
    def inspect(self, path: Any) -> dict:
        """Validate a backup without changing anything: returns its manifest summary."""
        archive = _zip_path(path, must_exist=True)
        manifest = _read_manifest(archive)
        return _summary(archive, manifest)

    def restore(self, payload: dict, app: Any, lock: Any) -> dict:
        archive = _zip_path(payload.get("path"), must_exist=True)
        manifest = _read_manifest(archive)  # also refuses a newer schema before anything else happens
        summary = _summary(archive, manifest)
        if payload.get("dry_run"):
            return {**summary, "restored": False}
        if payload.get("confirm") is not True:
            raise err("restore_not_confirmed", "Restoring replaces the current library. Send confirm: true.", 400)
        old = self.service
        root = old.root
        stamp = time.strftime("%Y%m%d-%H%M%S")
        staging = root.parent / f"{root.name}.restore-{uuid.uuid4().hex[:8]}"
        before = root.parent / f"{root.name}.before-restore-{stamp}"
        n = 1
        while before.exists():
            n += 1
            before = root.parent / f"{root.name}.before-restore-{stamp}-{n}"
        try:
            _extract_validated(archive, manifest, staging)
            _check_db(staging / DB_NAME)
        except BaseException:
            shutil.rmtree(staging, ignore_errors=True)
            raise
        # Writers stop here. The lock makes concurrent requests wait for the new service.
        with lock:
            if not old.wait_idle(0.5):
                shutil.rmtree(staging, ignore_errors=True)
                raise err("restore_busy", "A job is still running. Wait for it to finish or cancel it, then try again.", 409)
            app.state.speculate = None
            embedders, extractor = old.embedders, old.extractor
            old.close()
            try:
                move_into_place(root, before, replace=True)
            except OSError as exc:
                self._reopen(app, root, embedders, extractor)
                shutil.rmtree(staging, ignore_errors=True)
                raise err("restore_failed", "The current library could not be moved aside; nothing was changed.", 500,
                          detail=str(exc)) from exc
            try:
                move_into_place(staging, root, replace=True)
                from .service import SpeculateService
                app.state.speculate = SpeculateService(root, embedders=embedders, extractor=extractor)
            except BaseException as exc:
                shutil.rmtree(root, ignore_errors=True)
                shutil.rmtree(staging, ignore_errors=True)
                move_into_place(before, root, replace=True)
                self._reopen(app, root, embedders, extractor)
                if isinstance(exc, WispError):
                    raise
                raise err("restore_failed", "The backup could not be activated; your library was left as it was.", 500,
                          detail=str(exc)) from exc
        return {**summary, "restored": True, "previous_path": str(before), "path": str(root)}

    @staticmethod
    def _reopen(app: Any, root: Path, embedders: Any, extractor: Any) -> None:
        from .service import SpeculateService
        app.state.speculate = SpeculateService(root, embedders=embedders, extractor=extractor)


# --------------------------------------------------------------------------------------- helpers
def _zip_path(value: Any, *, must_exist: bool) -> Path:
    if not isinstance(value, str) or not value.strip():
        raise err("invalid_path", "Give the full path of a .zip file.", 400)
    p = Path(value)
    if not p.is_absolute():
        raise err("invalid_path", "Give the full path of a .zip file.", 400)
    if p.suffix.lower() != ".zip":
        raise err("invalid_path", "A backup is a .zip file.", 400, path=value)
    if must_exist and not p.is_file():
        raise err("backup_not_found", "That backup file does not exist.", 404, path=value)
    return p


def _read_manifest(archive: Path) -> dict:
    try:
        with zipfile.ZipFile(archive) as zf:
            try:
                raw = zf.read("manifest.json")
            except KeyError:
                raise err("backup_invalid", "This zip is not a Speculate backup (no manifest).", 422) from None
            if len(raw) > 64 * 1024 * 1024:
                raise err("backup_invalid", "The backup manifest is too large.", 422)
    except zipfile.BadZipFile:
        raise err("backup_invalid", "This file is not a valid zip.", 422) from None
    try:
        manifest = json.loads(raw)
    except ValueError:
        raise err("backup_invalid", "The backup manifest is not valid.", 422) from None
    if not isinstance(manifest, dict) or manifest.get("format") != BACKUP_FORMAT or not isinstance(manifest.get("files"), list):
        raise err("backup_invalid", "This zip is not a Speculate backup.", 422)
    version, schema = manifest.get("backup_version"), manifest.get("schema_version")
    if not isinstance(version, int) or not isinstance(schema, int):
        raise err("backup_invalid", "The backup manifest is incomplete.", 422)
    if version > BACKUP_VERSION:
        raise err("backup_newer_format", "This backup was made by a newer Speculate. Update the app to restore it.", 409,
                  found=version, supported=BACKUP_VERSION)
    if schema > LATEST_VERSION:
        raise err("backup_newer_schema", "This backup was made by a newer Speculate. Update the app to restore it.", 409,
                  found=schema, supported=LATEST_VERSION)
    if len(manifest["files"]) > MAX_MEMBERS:
        raise err("backup_invalid", "The backup lists too many files.", 422)
    return manifest


def _summary(archive: Path, manifest: dict) -> dict:
    return {"backup_path": str(archive), "backup_version": manifest["backup_version"],
            "schema_version": manifest["schema_version"], "created_at": manifest.get("created_at"),
            "file_count": len(manifest["files"]), "total_bytes": int(manifest.get("total_bytes") or 0),
            "needs_migration": manifest["schema_version"] < LATEST_VERSION}


def _safe_rel(rel: Any) -> PurePosixPath:
    if not isinstance(rel, str) or not rel or "\\" in rel or "\x00" in rel or ":" in rel:
        raise err("backup_invalid", "The backup contains an unsafe path.", 422)
    p = PurePosixPath(rel)
    if p.is_absolute() or any(part in ("", ".", "..") for part in p.parts):
        raise err("backup_invalid", "The backup contains an unsafe path.", 422)
    if p.parts[0] in SKIP_TOP or p.name in SKIP_NAMES:
        raise err("backup_invalid", "The backup contains a file that is not allowed.", 422)
    return p


def _extract_validated(archive: Path, manifest: dict, staging: Path) -> None:
    listed: dict[str, dict] = {}
    for f in manifest["files"]:
        if not isinstance(f, dict):
            raise err("backup_invalid", "The backup manifest is not valid.", 422)
        rel = _safe_rel(f.get("path"))
        key = str(rel)
        if key in listed:
            raise err("backup_invalid", "The backup lists a file twice.", 422)
        listed[key] = f
    if DB_NAME not in listed:
        raise err("backup_invalid", "The backup has no database.", 422)
    staging.mkdir(parents=True)
    with zipfile.ZipFile(archive) as zf:
        names = {i.filename: i for i in zf.infolist()}
        for rel, entry in listed.items():
            info = names.get("data/" + rel)
            if info is None:
                raise err("backup_invalid", "The backup is missing a file.", 422, path=rel)
            if stat.S_ISLNK(info.external_attr >> 16):
                raise err("backup_invalid", "The backup contains a link.", 422, path=rel)
            dest = staging.joinpath(*PurePosixPath(rel).parts)
            dest.parent.mkdir(parents=True, exist_ok=True)
            h = hashlib.sha256()
            size = 0
            with zf.open(info) as src, dest.open("wb") as out:
                while block := src.read(CHUNK):
                    h.update(block)
                    size += len(block)
                    out.write(block)
            if h.hexdigest() != entry.get("sha256") or size != entry.get("size"):
                raise err("backup_corrupt", "A file in the backup does not match its checksum.", 422, path=rel)
        extra = [n for n in names if n != "manifest.json" and not n.endswith("/") and n[5:] not in listed]
        if extra:
            raise err("backup_invalid", "The backup contains files that its manifest does not list.", 422, path=extra[0])
    for sub in ("vectors", "projections", "assets", "exports", "trash"):
        (staging / sub).mkdir(exist_ok=True)


def _check_db(path: Path) -> None:
    try:
        conn = sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True)
    except sqlite3.Error as exc:
        raise err("backup_corrupt", "The backup database cannot be opened.", 422, detail=str(exc)) from exc
    try:
        try:
            verdict = conn.execute("PRAGMA integrity_check").fetchone()[0]
            version = conn.execute("SELECT MAX(version) FROM schema_version").fetchone()[0]
        except sqlite3.Error as exc:
            raise err("backup_corrupt", "The backup database is damaged.", 422, detail=str(exc)) from exc
        if verdict != "ok":
            raise err("backup_corrupt", "The backup database failed its integrity check.", 422, detail=str(verdict))
        if not isinstance(version, int):
            raise err("backup_invalid", "The backup database has no schema version.", 422)
        if version > LATEST_VERSION:
            raise err("backup_newer_schema", "This backup was made by a newer Speculate. Update the app to restore it.", 409,
                      found=version, supported=LATEST_VERSION)
    finally:
        conn.close()
