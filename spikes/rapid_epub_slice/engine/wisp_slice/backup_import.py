"""Open a portable bundle without relying on its original workspace catalog."""
from __future__ import annotations

import hashlib
from pathlib import Path
import zipfile

from fastapi import Body

from .candidate_store import encode, request_key
from .errors import WispError
from .workspace_backup import MAX_FILES, MAX_MANIFEST_BYTES, MAX_TOTAL_BYTES, _bounded_zip_directory, _link


def _archive(path):
    if not isinstance(path, str) or not 1 <= len(path) <= 4096 or not Path(path).is_absolute():
        raise WispError("invalid_backup_import", "Choose an absolute path to a Wisp backup archive.", status_code=422)
    location = Path(path)
    try:
        if any(_link(part) for part in (location, *location.parents)) or not location.is_file():
            raise WispError("backup_unavailable", "The selected backup is unavailable or uses a linked path. Choose its local file.", status_code=409)
        stat = location.stat()
        if stat.st_size > MAX_TOTAL_BYTES:
            raise WispError("backup_size_limit", "Choose a Wisp backup archive no larger than 32 GiB.", status_code=413)
        return location, {"bytes": stat.st_size, "modified_ns": stat.st_mtime_ns, "device": stat.st_dev, "file_identity": stat.st_ino}
    except OSError as exc:
        raise WispError("backup_unavailable", "The selected backup could not be read. Choose an available local file.", status_code=409) from exc


def archive_fingerprint(payload):
    """A bounded reference check; full archive verification belongs to the worker."""
    path, before = _archive(payload["archive_path"])
    try:
        _bounded_zip_directory(path)
        with zipfile.ZipFile(path) as bundle:
            if not 1 <= len(bundle.infolist()) <= MAX_FILES + 1:
                raise ValueError("entry limit")
            info = bundle.getinfo("manifest.json")
            if info.file_size > MAX_MANIFEST_BYTES:
                raise ValueError("manifest limit")
            manifest_sha = hashlib.sha256(bundle.read(info)).hexdigest()
        if _archive(payload["archive_path"])[1] != before:
            raise ValueError("changed archive")
    except (OSError, ValueError, KeyError, RuntimeError, zipfile.BadZipFile, EOFError) as exc:
        raise WispError("backup_invalid", "The selected file is not a readable Wisp backup. Its contents were left unchanged.", status_code=409) from exc
    return {"archive": before, "manifest_sha256": manifest_sha}


def _checked_hash(path, check, progress):
    location, info = _archive(path)
    checksum, count = hashlib.sha256(), 0
    try:
        with location.open("rb") as stream:
            while chunk := stream.read(1024 * 1024):
                check()
                count += len(chunk)
                if count > info["bytes"]:
                    raise WispError("backup_changed", "The archive changed while it was being verified. Choose it again.", status_code=409)
                checksum.update(chunk)
                progress("checking archive bytes", count, info["bytes"])
        if count != info["bytes"] or _archive(path)[1] != info:
            raise WispError("backup_changed", "The archive changed while it was being verified. Choose it again.", status_code=409)
    except OSError as exc:
        raise WispError("backup_unavailable", "The selected archive became unavailable. Choose it again.", status_code=409) from exc
    return checksum.hexdigest()


def register_backup_import(app):
    jobs, store, backups = app.state.analysis_service, app.state.candidate_store, app.state.workspace_backup

    def import_archive(payload, check, progress):
        reference = archive_fingerprint(payload)
        original_job = jobs.durable.lookup("backup_import", payload, key=payload["idempotency_key"])
        if original_job is None or original_job["fingerprint"] != reference:
            raise WispError("job_inputs_changed", "The chosen archive changed while waiting. Choose it again to start a new verified import.", status_code=409)
        check()
        checksum = _checked_hash(payload["archive_path"], check, progress)
        progress("verifying manifest and workspace records", 0, 1)
        verified = backups.verify(payload["archive_path"], expected_manifest_sha256=reference["manifest_sha256"], check=check)
        if (_checked_hash(payload["archive_path"], check, progress) != checksum
                or archive_fingerprint(payload) != reference):
            raise WispError("backup_changed", "The archive changed during verification. No backup was registered.", status_code=409)
        check()
        manifest = verified["manifest"]
        # The same archive can be opened from another location without changing
        # an existing catalog path. Its original identity remains in provenance.
        identity = encode({"archive_sha256": checksum, "archive_path": str(Path(payload["archive_path"]).resolve())})[1]
        local_id = "backup-" + identity[:32]
        record = {key: manifest[key] for key in ("name", "include_sources", "include_vectors", "omitted_counts", "file_count", "byte_count")}
        record.update(backup_id=local_id, original_backup_id=manifest["backup_id"], source_root=manifest["source_root"],
                      imported=True, status="verified", archive_path=payload["archive_path"], archive_sha256=checksum,
                      manifest_sha256=verified["manifest_sha256"])
        try:
            saved = store.get("backup", local_id)
        except WispError as exc:
            if exc.code != "workflow_not_found":
                raise
            saved = store.put("backup", local_id, expected_revision=0, key=payload["idempotency_key"], request=payload, payload=record)
        else:
            if any(saved.get(key) != value for key, value in record.items()):
                raise WispError("backup_identity_conflict", "This archive conflicts with a saved backup identity. Existing records were preserved.", status_code=409)
        progress("verified backup registered", 1, 1)
        return {"backup": saved}

    jobs.register_job_handler("backup_import", import_archive, fingerprint=archive_fingerprint)

    @app.post("/v1/backups/import/jobs", status_code=202)
    def import_backup(payload: dict = Body(...)):
        if set(payload) != {"archive_path", "idempotency_key"}:
            raise WispError("invalid_backup_import", "Choose a Wisp backup archive and send a request key.", status_code=422)
        request_key(payload["idempotency_key"])
        path = payload["archive_path"]
        if not isinstance(path, str) or not 1 <= len(path) <= 4096 or not Path(path).is_absolute():
            raise WispError("invalid_backup_import", "Choose an absolute path to a Wisp backup archive.", status_code=422)
        # Do not read the archive before idempotency replay can find its saved
        # result: completed imports remain inspectable when the file is offline.
        clean = {"archive_path": str(Path(path)), "idempotency_key": payload["idempotency_key"]}
        return jobs.submit_operation("backup_import", clean)
