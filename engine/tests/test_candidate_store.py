"""Only invented snapshots and pytest-owned external temporary directories."""
from copy import deepcopy
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import sqlite3

import pytest

from wisp_slice.candidate_store import CandidateStore, encode
from wisp_slice.durable_jobs import DurableJobs
from wisp_slice.errors import WispError
from wisp_slice.retrieval_history import RetrievalHistory

DRAFT = "draft-" + "a" * 32


def draft_request(**overrides):
    return {"kind": "workspace", "name": "Unsent signal", "payload": {"schema": 1, "editor_text": "  lunar\r\nrelay 🪐", "poem_model": {"text": "  lunar\r\nrelay 🪐", "undo": [{"cursor": 2}]}, "scroll_y": 18}, "expected_revision": 0, "idempotency_key": "first-save", **overrides}


def retrieval(history):
    return history.record({"candidates_by_pos": {"NOUN": [{"text": "relay", "pos": "NOUN", "provenance": [{"book_id": "invented-book", "chunk_id": "invented-chunk"}]}]}},
                          input_probe="lunar", indexes=[], extraction_model={"name": "invented-pos", "version": "1"})


def test_draft_exact_recovery_discard_and_immutable_revision(tmp_path):
    store = CandidateStore(tmp_path)
    request = draft_request()
    first = store.save_draft(DRAFT, request)
    assert first["payload"] == request["payload"]
    assert store.save_draft(DRAFT, request) == first
    recovered = store.resolve_draft(DRAFT, "recover", {"expected_revision": 1, "idempotency_key": "recover-1"})
    assert recovered["state"] == "recovered" and recovered["revision"] == 2
    assert store.list("draft") == []
    assert store.get("draft", DRAFT, version=1) == first
    assert store.resolve_draft(DRAFT, "recover", {"expected_revision": 1, "idempotency_key": "recover-1"}) == recovered
    again = store.save_draft(DRAFT, draft_request(expected_revision=2, idempotency_key="save-after-recovery"))
    assert again["state"] == "active"
    discarded = store.resolve_draft(DRAFT, "discard", {"expected_revision": 3, "idempotency_key": "discard"})
    assert discarded["state"] == "discarded"
    assert store.get("draft", DRAFT, version=3)["payload"] == first["payload"]
    with sqlite3.connect(store.database_path) as connection:
        with pytest.raises(sqlite3.IntegrityError):
            connection.execute("DELETE FROM workflow_revisions")


def test_draft_conflicts_across_instances_and_reused_request_key(tmp_path):
    store = CandidateStore(tmp_path)
    store.save_draft(DRAFT, draft_request())
    with pytest.raises(WispError) as error:
        store.save_draft(DRAFT, draft_request(name="Changed"))
    assert error.value.code == "request_conflict"
    def save(index):
        try:
            return CandidateStore(tmp_path).save_draft(DRAFT, draft_request(name=str(index), expected_revision=1, idempotency_key=f"parallel-{index}"))["revision"]
        except WispError as exc:
            return exc.code
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(save, (1, 2)))
    assert sorted(str(item) for item in results) == ["2", "revision_conflict"]


@pytest.mark.parametrize("value", [float("nan"), {"nested": float("inf")}, {1: "invalid key"}])
def test_nonfinite_and_invalid_json_rejected(value):
    with pytest.raises(WispError):
        encode(value)


def test_deep_or_oversize_snapshot_rejected(tmp_path):
    deep = {}
    for _ in range(40):
        deep = {"nested": deep}
    for payload in (deep, {"text": "x" * (4 * 1024 * 1024)}):
        with pytest.raises(WispError):
            CandidateStore(tmp_path).save_draft(DRAFT, draft_request(payload=payload))


def test_wordbanks_freeze_exact_authority_version_and_load_offline(tmp_path):
    history = RetrievalHistory(tmp_path)
    record = retrieval(history)
    store = CandidateStore(tmp_path)
    request = {"name": "Moon nouns", "retrieval_ids": [record["retrieval_id"]], "metadata": {"purpose": "invented test"}, "idempotency_key": "bank-first"}
    first = store.save_wordbank(history, request)
    assert first["candidates_by_pos"] == record["candidates_by_pos"]
    assert first["retrievals"][0]["snapshot_sha256"] == record["snapshot_sha256"]
    second = store.save_wordbank(history, {**request, "name": "Moon words", "expected_revision": 1, "idempotency_key": "bank-second"}, wordbank_id=first["wordbank_id"])
    assert second["revision"] == 2
    assert store.get("wordbank", first["wordbank_id"], version=1) == first
    assert store.list("wordbank")[0]["counts"] == {"NOUN": 1}
    class Offline:
        def get(self, *_):
            raise AssertionError("Replay must not reload external authority")
    assert store.save_wordbank(Offline(), request) == first
    assert CandidateStore(tmp_path).get("wordbank", first["wordbank_id"])["candidates_by_pos"] == first["candidates_by_pos"]
    with pytest.raises(WispError):
        store.save_wordbank(history, {**request, "candidates_by_pos": {}, "idempotency_key": "untrusted"})


def test_store_initialization_is_lazy_and_future_schema_rejected(tmp_path):
    root = tmp_path / "lazy"
    CandidateStore(root)
    DurableJobs(root)
    assert not root.exists()
    root.mkdir()
    with sqlite3.connect(root / "candidate.sqlite3") as connection:
        connection.execute("PRAGMA user_version=900")
    with pytest.raises(WispError) as error:
        CandidateStore(root).list("draft")
    assert error.value.code == "candidate_version"


def test_jobs_interruption_attempt_events_and_verified_retry(tmp_path):
    jobs = DurableJobs(tmp_path)
    request = {"book_ids": ["invented"]}
    job, fresh = jobs.create("analysis", request, {"checksum": "original"}, key="request-1")
    assert fresh
    duplicate, fresh = jobs.create("analysis", request, {"checksum": "other"}, key="request-1")
    assert duplicate["job_id"] == job["job_id"] and not fresh
    jobs.update(job["job_id"], event="started", status="running")
    reopened = DurableJobs(tmp_path)
    assert reopened.initialize() == {"interrupted_jobs": 1}
    interrupted = reopened.get(job["job_id"])
    assert interrupted["attempt"] == 1 and interrupted["status"] == "interrupted"
    with pytest.raises(WispError) as error:
        reopened.retry(job["job_id"], {"checksum": "changed"}, key="retry-1")
    assert error.value.code == "job_inputs_changed"
    retried, fresh = reopened.retry(job["job_id"], {"checksum": "original"}, key="retry-1")
    assert fresh and retried["status"] == "queued"
    reopened.update(job["job_id"], event="started", status="running")
    reopened.update(job["job_id"], event="completed", status="completed", experiment_id="invented")
    assert reopened.get(job["job_id"])["attempt"] == 2
    assert [row["event_type"] for row in reopened.events(job["job_id"])["events"]] == ["queued", "started", "interrupted", "retry_queued", "started", "completed"]
    with pytest.raises(WispError):
        reopened.retry(job["job_id"], {"checksum": "original"}, key="new-retry")


def test_readonly_store_rejects_tampered_oversize_sqlite_values(tmp_path):
    store = CandidateStore(tmp_path)
    store.save_draft(DRAFT, draft_request())
    with sqlite3.connect(store.database_path) as connection:
        connection.execute("DROP TRIGGER workflow_revisions_no_update")
        connection.execute("UPDATE workflow_revisions SET payload=?", ("x" * (9 * 1024 * 1024),))
    with pytest.raises(WispError) as error:
        store.get_readonly("draft", DRAFT)
    assert error.value.code == "workflow_corrupt"
