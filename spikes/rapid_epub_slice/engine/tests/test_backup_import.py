"""Portable recovery uses invented archives and an unrelated empty workspace."""
from pathlib import Path
import struct
import threading
import zipfile

from fastapi.testclient import TestClient
import pytest

from wisp_slice.backup_import import archive_fingerprint
from wisp_slice.candidate_store import CandidateStore
from wisp_slice.data_operations import DataOperationGate
from wisp_slice.errors import WispError
from wisp_slice.library import LibraryStore
from wisp_slice.service import create_app
from wisp_slice.storage import CacheStore
from wisp_slice.workspace import WorkspaceStore
from wisp_slice.workspace_backup import WorkspaceBackup, _bounded_zip_directory, MAX_DIRECTORY_BYTES

from .test_analysis import build, wait_job
from .test_candidate_store import DRAFT, draft_request
from .test_library import setup_library, add_book, review


def original_archive(tmp_path):
    original = tmp_path / "original"
    original.mkdir()
    engine, _, library = setup_library(original)
    _, source = add_book(original, library)
    books = engine.index_sources(library, [review(library, source)])["books"]
    workspace = WorkspaceStore(engine.store.root)
    project = workspace.create_project("Invented portable project")
    session = workspace.create_session(project["project_id"], "Untouched history")
    snapshot = workspace.save_session_snapshot(session["session_id"], expected_revision=0, payload={"editor_text": "  quiet\r\n  stars"})
    draft = CandidateStore(engine.store.root).save_draft(DRAFT, draft_request())
    saved = WorkspaceBackup(engine.store.root, DataOperationGate()).create(backup_id="backup-" + "f" * 32, name="Portable invented archive")
    return saved, engine, source, session, snapshot, draft, books[0]["book_id"]


def fresh_app(tmp_path):
    analysis, cache = build(tmp_path / "fresh")
    return create_app(analysis.engine, cache_store=cache)


def submit(client, path, body):
    response = client.post(path, json=body)
    assert response.status_code == 202, response.text
    return response.json()


def test_empty_workspace_import_restores_original_sources_and_history(tmp_path):
    saved, original, source, session, snapshot, draft, book_id = original_archive(tmp_path)
    original_bytes = Path(saved["archive_path"]).read_bytes()
    app = fresh_app(tmp_path)
    assert not app.state.cache_store.root.exists()
    payload = {"archive_path": saved["archive_path"], "idempotency_key": "open-portable"}
    with TestClient(app) as client:
        job = submit(client, "/v1/backups/import/jobs", payload)
        completed = wait_job(app.state.analysis_service, job["job_id"])
        assert completed["status"] == "completed", completed
        imported = completed["result"]["backup"]
        assert imported["imported"] and imported["original_backup_id"] == saved["backup_id"]
        assert imported["backup_id"] != saved["backup_id"]
        assert client.post("/v1/backups/" + imported["backup_id"] + "/verify", json={}).status_code == 200
        assert Path(saved["archive_path"]).read_bytes() == original_bytes
        destination = tmp_path / "portable-restored"
        restore = submit(client, "/v1/backups/" + imported["backup_id"] + "/restore", {"destination": str(destination), "idempotency_key": "new-copy"})
        result = wait_job(app.state.analysis_service, restore["job_id"])
        assert result["status"] == "completed", result
        assert WorkspaceStore(destination).get_session(session["session_id"])["latest_snapshot"] == snapshot
        assert CandidateStore(destination).get("draft", DRAFT) == draft
        assert LibraryStore(destination).source_path(source["source_id"]).parent == destination / "library" / "Books"
        assert CacheStore(destination).artifact_checksums(book_id) == original.store.artifact_checksums(book_id)
        again = submit(client, "/v1/backups/import/jobs", {**payload, "idempotency_key": "same-archive-again"})
        assert wait_job(app.state.analysis_service, again["job_id"])["result"]["backup"] == imported
        assert len(client.get("/v1/backups").json()["backups"]) == 1
    Path(saved["archive_path"]).unlink()
    reopened = create_app(app.state.engine, cache_store=app.state.cache_store)
    with TestClient(reopened) as client:
        replay = submit(client, "/v1/backups/import/jobs", payload)
        assert replay["job_id"] == job["job_id"] and replay["result"]["backup"] == imported


def test_corrupt_import_is_rejected_before_catalog_publication(tmp_path):
    saved, *_ = original_archive(tmp_path)
    corrupt = tmp_path / "corrupt.wispbundle"
    with zipfile.ZipFile(saved["archive_path"]) as source, zipfile.ZipFile(corrupt, "w") as target:
        for info in source.infolist():
            value = source.read(info)
            if info.filename == "files/candidate.sqlite3":
                value = b"x" + value[1:]
            target.writestr(info, value)
    before = corrupt.read_bytes()
    app = fresh_app(tmp_path)
    with TestClient(app) as client:
        job = submit(client, "/v1/backups/import/jobs", {"archive_path": str(corrupt), "idempotency_key": "bad-copy"})
        failed = wait_job(app.state.analysis_service, job["job_id"])
        assert failed["status"] == "failed" and failed["error"]["code"] == "backup_invalid", failed
        assert client.get("/v1/backups").json()["backups"] == []
        assert corrupt.read_bytes() == before


def test_cancelled_import_can_retry_without_partial_catalog(tmp_path):
    saved, *_ = original_archive(tmp_path)
    app = fresh_app(tmp_path)
    started, release = threading.Event(), threading.Event()
    original_verify = app.state.workspace_backup.verify
    def held(*args, **kwargs):
        started.set()
        assert release.wait(5)
        return original_verify(*args, **kwargs)
    app.state.workspace_backup.verify = held
    with TestClient(app) as client:
        job = submit(client, "/v1/backups/import/jobs", {"archive_path": saved["archive_path"], "idempotency_key": "cancel-import"})
        assert started.wait(3)
        try:
            assert client.delete("/v1/jobs/" + job["job_id"]).json()["cancel_requested"]
        finally:
            release.set()
        assert wait_job(app.state.analysis_service, job["job_id"])["status"] == "cancelled"
        assert client.get("/v1/backups").json()["backups"] == []
        retry = submit(client, "/v1/jobs/" + job["job_id"] + "/retry", {"idempotency_key": "retry-import"})
        assert wait_job(app.state.analysis_service, retry["job_id"])["status"] == "completed"


def test_interrupted_import_reopens_and_retries_original_verified_archive(tmp_path):
    saved, *_ = original_archive(tmp_path)
    app = fresh_app(tmp_path)
    payload = {"archive_path": saved["archive_path"], "idempotency_key": "original-import"}
    job, _ = app.state.analysis_service.durable.create("backup_import", payload, archive_fingerprint(payload), key=payload["idempotency_key"])
    app.state.analysis_service.durable.update(job["job_id"], event="started", status="running")
    app.state.analysis_service.close()
    reopened = create_app(app.state.engine, cache_store=app.state.cache_store)
    reopened.state.analysis_service.initialize()
    with TestClient(reopened) as client:
        assert client.get("/v1/jobs/" + job["job_id"]).json()["status"] == "interrupted"
        retry = submit(client, "/v1/jobs/" + job["job_id"] + "/retry", {"idempotency_key": "retry-after-restart"})
        completed = wait_job(reopened.state.analysis_service, retry["job_id"])
        assert completed["status"] == "completed" and completed["attempt"] == 2, completed


def test_changed_archive_while_waiting_cannot_register_new_catalog(tmp_path):
    saved, *_ = original_archive(tmp_path)
    app = fresh_app(tmp_path)
    payload = {"archive_path": saved["archive_path"], "idempotency_key": "changed-import"}
    job, _ = app.state.analysis_service.durable.create("backup_import", payload, archive_fingerprint(payload), key=payload["idempotency_key"])
    app.state.analysis_service.initialize()
    with Path(saved["archive_path"]).open("ab") as stream:
        stream.write(b"changed")
    with TestClient(app) as client:
        rejected = client.post("/v1/jobs/" + job["job_id"] + "/retry", json={"idempotency_key": "reject-changed"})
        assert rejected.status_code == 409
        assert client.get("/v1/backups").json()["backups"] == []


def test_oversized_zip_directory_is_refused_before_zipfile_allocation(tmp_path, monkeypatch):
    archive = tmp_path / "invented-directory.wispbundle"
    archive.write_bytes(struct.pack("<4s4H2IH", b"PK\x05\x06", 0, 0, 1, 1, MAX_DIRECTORY_BYTES + 1, 0, 0))
    monkeypatch.setattr(zipfile, "ZipFile", lambda *_: (_ for _ in ()).throw(AssertionError("ZipFile must not allocate an oversized directory")))
    with pytest.raises(WispError) as error:
        archive_fingerprint({"archive_path": str(archive)})
    assert error.value.code == "backup_invalid"


def test_bounded_directory_accepts_valid_zip64_directory(tmp_path):
    archive = tmp_path / "small-zip64.zip"
    with zipfile.ZipFile(archive, "w") as target:
        target.writestr("manifest.json", "{}")
    raw = archive.read_bytes()
    end = raw.rfind(b"PK\x05\x06")
    _, _, _, _, count, size, offset, _ = struct.unpack("<4s4H2IH", raw[end:])
    record = struct.pack("<4sQ2H2I4Q", b"PK\x06\x06", 44, 45, 45, 0, 0, count, count, size, offset)
    locator = struct.pack("<4sIQI", b"PK\x06\x07", 0, end, 1)
    eocd = struct.pack("<4s4H2IH", b"PK\x05\x06", 0, 0, 65535, 65535, 0xFFFFFFFF, 0xFFFFFFFF, 0)
    archive.write_bytes(raw[:end] + record + locator + eocd)
    _bounded_zip_directory(archive)
    with zipfile.ZipFile(archive) as verified:
        assert verified.read("manifest.json") == b"{}"


def test_classic_zip_at_exact_entry_count_boundary_does_not_require_zip64(tmp_path):
    archive = tmp_path / "classic-boundary.zip"
    with zipfile.ZipFile(archive, "w") as target:
        target.writestr("manifest.json", "{}")
    raw = archive.read_bytes()
    end = raw.rfind(b"PK\x05\x06")
    _, _, _, _, _, size, offset, _ = struct.unpack("<4s4H2IH", raw[end:])
    archive.write_bytes(raw[:end] + struct.pack("<4s4H2IH", b"PK\x05\x06", 0, 0, 65535, 65535, size, offset, 0))
    # This checks the allocation bound only. The verifier subsequently counts
    # every real entry and matches it with the manifest.
    _bounded_zip_directory(archive)
