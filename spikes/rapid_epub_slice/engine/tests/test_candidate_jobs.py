import json
import threading

import pytest
from fastapi.testclient import TestClient

from wisp_slice.analysis_service import AnalysisService
from wisp_slice.data_operations import DataOperationGate
from wisp_slice.errors import WispError
from wisp_slice.service import create_app

from .test_analysis import build, cache_book, request, wait_job


def test_analysis_job_replay_survives_restart_without_reloading_indexes(tmp_path):
    analysis, cache = build(tmp_path)
    book = cache_book(cache)
    service = AnalysisService(analysis.engine, cache)
    payload = request([book], request_id="durable-replay")
    submitted = service.submit(payload)
    completed = wait_job(service, submitted["job_id"])
    assert completed["status"] == "completed"
    service.close()
    reopened = AnalysisService(analysis.engine, cache)
    reopened.initialize()
    original_checksums = cache.artifact_checksums
    cache.artifact_checksums = lambda *_: (_ for _ in ()).throw(AssertionError("Replay must not reload current indexes"))
    try:
        replay = reopened.submit(payload)
    finally:
        cache.artifact_checksums = original_checksums
        reopened.close()
    assert replay["job_id"] == submitted["job_id"] and replay["experiment_id"] == completed["experiment_id"]


def test_retry_interrupted_analysis_starts_new_attempt_and_rejects_changed_input(tmp_path):
    analysis, cache = build(tmp_path)
    book = cache_book(cache)
    service = AnalysisService(analysis.engine, cache)
    payload = request([book], request_id="interrupted")
    from wisp_slice.analysis import validate_request
    normalized = validate_request(payload)
    interrupted, _ = service.durable.create("analysis", normalized, service._fingerprint("analysis", normalized), key="interrupted")
    service.durable.update(interrupted["job_id"], event="started", status="running")
    service.initialize()
    metadata_path = cache.root / "books" / book / "metadata.json"
    original = metadata_path.read_bytes()
    metadata = json.loads(original)
    metadata["title"] = "Changed"
    metadata_path.write_text(json.dumps(metadata), encoding="utf-8")
    with pytest.raises(WispError) as error:
        service.retry(interrupted["job_id"], {"idempotency_key": "retry"})
    assert error.value.code == "job_inputs_changed"
    metadata_path.write_bytes(original)
    retry = service.retry(interrupted["job_id"], {"idempotency_key": "retry"})
    assert wait_job(service, retry["job_id"])["status"] == "completed"
    assert service.durable.get(retry["job_id"])["attempt"] == 2
    service.close()


def test_maintenance_excludes_complete_durable_terminal_transition(tmp_path):
    analysis, cache = build(tmp_path)
    gate = DataOperationGate()
    service = AnalysisService(analysis.engine, cache, operation_gate=gate)
    terminal_started, release = threading.Event(), threading.Event()
    original_update = service.durable.update
    def held_update(identifier, *, event, **changes):
        if event == "completed":
            terminal_started.set()
            assert release.wait(3)
        return original_update(identifier, event=event, **changes)
    service.durable.update = held_update
    job = service._submit("test", {}, lambda *_: {})
    assert terminal_started.wait(2)
    assert gate.status()["active_operations"] == 1
    try:
        with pytest.raises(WispError) as error, gate.maintenance():
            pass
        assert error.value.code == "workspace_busy"
    finally:
        release.set()
    assert wait_job(service, job["job_id"])["status"] == "completed"
    with gate.maintenance():
        assert gate.status()["maintenance"]
    service.close()


def test_maintenance_job_waits_until_submission_gate_releases(tmp_path):
    analysis, cache = build(tmp_path)
    gate = DataOperationGate()
    service = AnalysisService(analysis.engine, cache, operation_gate=gate)
    started = threading.Event()
    def work(payload, check, progress):
        with gate.maintenance():
            started.set()
        return {"verified": True}
    service.register_job_handler("backup", work, maintenance=True)
    with gate.maintenance():
        job = service.submit_operation("backup", {"idempotency_key": "one-backup"})
        assert not started.wait(.05)
        assert service.durable.get(job["job_id"])["status"] == "queued"
    assert wait_job(service, job["job_id"])["status"] == "completed"
    assert started.is_set()
    service.close()


def test_http_job_polling_stays_readonly_and_available_during_maintenance(tmp_path):
    analysis, cache = build(tmp_path)
    app = create_app(analysis.engine, cache_store=cache)
    service = app.state.analysis_service
    with TestClient(app) as client:
        submitted = service._submit("test", {}, lambda *_: {"done": True})
        completed = wait_job(service, submitted["job_id"])
        assert completed["status"] == "completed"
        service._jobs.clear()  # Force the persisted read-only fallback.
        service.durable.store.connection = lambda **_: (_ for _ in ()).throw(AssertionError("A status poll must not open the lazy writer"))
        with app.state.data_operation_gate.maintenance():
            for prefix in ("/v1/jobs/", "/v1/analysis/jobs/"):
                response = client.get(prefix + submitted["job_id"])
                assert response.status_code == 200, response.text
                assert response.json()["status"] == "completed"
            assert client.get("/v1/jobs").status_code == 200
            assert client.get("/v1/recovery/drafts").status_code == 409


def test_fingerprint_bounds_actual_artifacts_before_hashing(tmp_path):
    from wisp_slice.analysis import MAX_VECTOR_BYTES
    analysis, cache = build(tmp_path)
    book = cache_book(cache)
    with (cache.root / "books" / book / "vectors.npy").open("r+b") as stream:
        stream.truncate(MAX_VECTOR_BYTES + 1)
    cache.artifact_checksums = lambda *_: (_ for _ in ()).throw(AssertionError("Oversized inputs must not be hashed"))
    service = AnalysisService(analysis.engine, cache)
    with pytest.raises(WispError) as error:
        service.submit(request([book]))
    assert error.value.code == "analysis_limit"
    service.close()
