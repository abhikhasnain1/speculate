"""Invented roots only: bootstrap must precede every canonical write."""
from pathlib import Path
import ctypes
import os
import sqlite3
import threading
from unittest.mock import MagicMock

from fastapi.testclient import TestClient
import pytest

from wisp_slice.data_operations import DataOperationGate
from wisp_slice.errors import WispError
from wisp_slice.runtime import RuntimeContext, preflight_schemas
from wisp_slice.runtime_security import DataRootLock, ParentProcess, private_json, restrict_private
from wisp_slice.service import create_app
from wisp_slice.storage import CacheStore
from wisp_slice.workspace import WorkspaceStore


class FakeEngine:
    def __init__(self, store):
        self.store = store

    def health(self):
        return {"ready": True}


@pytest.fixture
def runtime(tmp_path):
    root = tmp_path / "invented-workspace"
    store = CacheStore(root)
    context = RuntimeContext(build_id="test-build", port=43123)
    app = create_app(FakeEngine(store), cache_store=store, runtime=context)
    with TestClient(app, base_url="http://127.0.0.1:43123") as client:
        yield root, context, app, client


def authorize(client, context):
    client.headers["Authorization"] = "Bearer " + context.token


def test_unauthorized_and_incompatible_launches_never_create_databases(runtime):
    root, context, _, client = runtime
    assert client.get("/v1/health").status_code == 401
    assert client.post("/v1/projects", json={"name": "Invented"}).status_code == 401
    assert not root.exists()
    authorize(client, context)
    assert client.get("/v1/health").json()["state"] == "BOOTSTRAP"
    assert client.get("/v1/projects").status_code == 503
    mismatch = {**context.compatibility(), "client_request_id": "first", "engine_version": "wrong"}
    assert client.post("/v1/bootstrap/initialize", json=mismatch).status_code == 409
    mismatch = {**context.compatibility(), "client_request_id": "first", "schema_versions": {"workspace": 3, "library": 2, "candidate": True, "retrievals": 1}}
    assert client.post("/v1/bootstrap/initialize", json=mismatch).status_code == 409
    assert not root.exists()


def test_initialization_idempotence_and_domain_gate(runtime):
    root, context, app, client = runtime
    authorize(client, context)
    payload = {**context.compatibility(), "client_request_id": "first"}
    result = client.post("/v1/bootstrap/initialize", json=payload)
    assert result.status_code == 200, result.text
    assert result.json()["state"] == "READY"
    assert {p.name for p in root.glob("*.sqlite3")} == {"workspace.sqlite3", "library.sqlite3", "candidate.sqlite3", "retrievals.sqlite3"}
    assert client.post("/v1/bootstrap/initialize", json=payload).json() == result.json()
    assert client.post("/v1/bootstrap/initialize", json={**payload, "client_request_id": "second"}).status_code == 409
    assert client.post("/v1/projects", json={"name": "Invented project"}).status_code == 201
    with app.state.data_operation_gate.maintenance():
        assert client.get("/v1/projects").status_code == 409
        assert client.get("/v1/health").status_code == 200
    assert client.get("/v1/projects").status_code == 200


def test_unknown_schema_blocks_all_initialization_writes(runtime):
    root, context, _, client = runtime
    root.mkdir()
    database = root / "candidate.sqlite3"
    with sqlite3.connect(database) as connection:
        connection.execute("PRAGMA user_version=999")
    before = database.read_bytes()
    authorize(client, context)
    response = client.post("/v1/bootstrap/initialize", json={**context.compatibility(), "client_request_id": "unknown"})
    assert response.status_code == 409
    assert database.read_bytes() == before
    assert not (root / "workspace.sqlite3").exists()
    assert client.get("/v1/health").json()["state"] == "FAILED"


@pytest.mark.parametrize("broken_store,table,version", [
    ("candidate", "workflow_current", 1),
    ("library", "library_documents", 2),
    ("retrievals", "retrievals", 1),
])
def test_malformed_later_store_never_migrates_older_workspace(runtime, broken_store, table, version):
    root, context, _, client = runtime
    root.mkdir()
    database = root / "workspace.sqlite3"
    with sqlite3.connect(database) as connection:
        WorkspaceStore._create_schema(connection)
        connection.execute("DROP TABLE poem_catalog_snapshots")
        connection.execute("DROP TABLE trash_items")
        connection.execute("UPDATE workspace_meta SET value='1' WHERE key='schema_version'")
        connection.execute("PRAGMA user_version=0")
    with sqlite3.connect(root / (broken_store + ".sqlite3")) as connection:
        connection.execute(f"CREATE TABLE {table}(wrong TEXT)")
        connection.execute(f"PRAGMA user_version={version}")
    before = {path.name: path.read_bytes() for path in root.iterdir()}
    authorize(client, context)
    response = client.post("/v1/bootstrap/initialize", json={**context.compatibility(), "client_request_id": "shape-check"})
    assert response.status_code == 409, response.text
    assert {path.name: path.read_bytes() for path in root.iterdir()} == before


def test_supported_old_and_current_table_shapes_are_recognized(runtime):
    root, context, _, client = runtime
    root.mkdir()
    with sqlite3.connect(root / "workspace.sqlite3") as connection:
        WorkspaceStore._create_schema(connection)
        connection.execute("DROP TABLE trash_items")
        connection.execute("UPDATE workspace_meta SET value='2' WHERE key='schema_version'")
        connection.execute("PRAGMA user_version=2")
    preflight_schemas(root)
    authorize(client, context)
    response = client.post("/v1/bootstrap/initialize", json={**context.compatibility(), "client_request_id": "recognized-upgrade"})
    assert response.status_code == 200, response.text
    assert list(root.glob("workspace.schema-v2.*.sqlite3"))
    preflight_schemas(root)


def test_host_origin_auth_and_body_boundaries(runtime):
    _, context, _, client = runtime
    authorize(client, context)
    assert client.get("/v1/health", headers={"Host": "attacker.invalid"}).status_code == 403
    assert client.get("/v1/health", headers={"Origin": "null"}).status_code == 403
    assert client.get("/v1/health", headers={"Authorization": "Bearer wrong"}).status_code == 401
    assert client.post("/v1/bootstrap/initialize", content=b"{}").status_code == 415
    # A streamed body without Content-Length must obey the same actual limit.
    response = client.post("/v1/bootstrap/initialize", content=iter([b"x" * (1024 * 1024)] * 17), headers={"Content-Type": "application/json"})
    assert response.status_code == 413
    response = client.get("/v1/health", headers=[("Authorization", "Bearer " + context.token), ("Authorization", "Bearer " + context.token)])
    assert response.status_code == 401


def test_shutdown_requires_own_instance(runtime):
    _, context, _, client = runtime
    authorize(client, context)
    called = []
    context.shutdown = lambda: called.append(True)
    assert client.post("/v1/shutdown", json={"instance_nonce": "wrong"}).status_code == 409
    assert not called
    assert client.post("/v1/shutdown", json={"instance_nonce": context.instance_nonce}).status_code == 200
    assert called == [True]


def test_process_lock_can_be_reacquired_after_close(tmp_path):
    with DataRootLock(tmp_path):
        with pytest.raises(WispError, match="already open"):
            DataRootLock(tmp_path).acquire()
    with DataRootLock(tmp_path):
        assert (tmp_path / ".wisp-writer.lock").exists()


def test_private_atomic_launch_file(tmp_path):
    restrict_private(tmp_path, directory=True)
    private_json(tmp_path / "launch.json", {"invented": True})
    assert (tmp_path / "launch.json").read_text() == '{"invented":true}'
    assert not list(tmp_path.glob("*.tmp"))


@pytest.mark.skipif(os.name != "nt", reason="Windows process-handle errors")
def test_process_checks_distinguish_missing_from_unverifiable(monkeypatch):
    kernel = MagicMock()
    kernel.OpenProcess.return_value = None
    monkeypatch.setattr(ctypes, "WinDLL", lambda *_args, **_kwargs: kernel)
    monkeypatch.setattr(ctypes, "get_last_error", lambda: 5)
    with pytest.raises(WispError) as denied:
        ParentProcess(os.getpid() + 1)
    assert denied.value.code == "parent_check_failed"
    monkeypatch.setattr(ctypes, "get_last_error", lambda: 87)
    with pytest.raises(WispError) as missing:
        ParentProcess(os.getpid() + 1)
    assert missing.value.code == "parent_unavailable"
    kernel.OpenProcess.return_value = 123
    parent = ParentProcess(os.getpid() + 1)
    try:
        kernel.WaitForSingleObject.return_value = 0xFFFFFFFF
        with pytest.raises(WispError) as failed:
            parent.alive()
        assert failed.value.code == "parent_check_failed"
        kernel.WaitForSingleObject.return_value = 0x102
        assert parent.alive()
        kernel.WaitForSingleObject.return_value = 0
        assert not parent.alive()
    finally:
        parent.close()


def test_maintenance_refuses_live_work_and_releases_after_failure():
    gate = DataOperationGate()
    active, release = threading.Event(), threading.Event()

    def run():
        with gate.operation():
            active.set()
            release.wait(5)

    worker = threading.Thread(target=run)
    worker.start()
    assert active.wait(5)
    try:
        with pytest.raises(WispError, match="current processing"):
            with gate.maintenance():
                pytest.fail("maintenance overlapped a writer")
    finally:
        release.set()
        worker.join(5)
    with pytest.raises(RuntimeError):
        with gate.maintenance():
            raise RuntimeError("invented failure")
    with gate.operation():
        assert gate.status()["active_operations"] == 1
