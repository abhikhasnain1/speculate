from copy import deepcopy
import sqlite3
import uuid

from fastapi.testclient import TestClient
import pytest

from wisp_slice.candidate_service import initialize_candidate
from wisp_slice.candidate_store import CandidateStore
from wisp_slice.errors import WispError
from wisp_slice.project_workflows import ProjectWorkflows
from wisp_slice.retrieval_history import RetrievalHistory
from wisp_slice.service import create_app
from wisp_slice.transformation_history import TransformationHistory
from wisp_slice.workspace import WorkspaceStore

from .test_analysis import build, cache_book, request, wait_job
from .test_candidate_store import DRAFT, draft_request, retrieval


def test_project_rename_archive_and_atomic_full_history_copy(tmp_path):
    workspace = WorkspaceStore(tmp_path)
    project = workspace.create_project("Original project")
    session = workspace.create_session(project["project_id"], "Session")
    fields = {"name": "Poem", "original_text": "the moon", "transformed_text": "the relay", "occurrences": [], "provenance": {"retrieval_id": "old-exact-reference"}, "session_payload": {"editor_text": "the moon"}}
    poem = workspace.create_poem(session["session_id"], **fields)
    fields["session_payload"] = {"editor_text": "the moon", "poem_id": poem["poem_id"], "poem_revision": 2}
    updated = workspace.save_poem_revision(poem["poem_id"], expected_revision=1, **fields)
    session_snapshot = workspace.save_session_snapshot(session["session_id"], expected_revision=0, payload={"editor_text": "the moon", "poem_id": poem["poem_id"], "poem_revision": 2})
    workflows = ProjectWorkflows(workspace)
    renamed = workflows.action(project["project_id"], "rename", {"name": "Renamed", "expected_revision": 1, "idempotency_key": "rename"})
    assert renamed["revision"] == 2
    assert workspace.get_project(project["project_id"])["name"] == "Renamed"
    archived = workflows.action(project["project_id"], "archive", {"archived": True, "expected_revision": 2, "idempotency_key": "archive"})
    assert workflows.list() == [] and workflows.list(include_archived=True)[0]["archived"]
    payload = {"name": "Independent copy", "expected_revision": 3, "idempotency_key": "clone"}
    clone = workflows.action(project["project_id"], "duplicate", payload)
    assert workflows.action(project["project_id"], "duplicate", payload) == clone
    assert not clone["archived"] and clone["revision"] == 1
    cloned_poem = clone["copied_from"]["poem_ids"][poem["poem_id"]]
    cloned_session = clone["copied_from"]["session_ids"][session["session_id"]]
    assert workspace.get_poem(cloned_poem)["revision"] == 2
    assert workspace.get_poem_revision(cloned_poem, 1)["original_text"] == poem["original_text"]
    assert workspace.get_poem(cloned_poem)["provenance"] == updated["provenance"]
    assert workspace.get_poem(cloned_poem)["session_payload"]["poem_id"] == cloned_poem
    assert workspace.get_session(cloned_session)["latest_snapshot"]["payload"]["poem_id"] == cloned_poem
    assert workspace.get_poem(poem["poem_id"]) == updated
    assert workspace.get_session(session["session_id"])["latest_snapshot"] == session_snapshot
    assert len(workflows.session_history(cloned_session)["history"]) == 1
    with pytest.raises(WispError) as error:
        workflows.action(project["project_id"], "rename", {"name": "Stale", "expected_revision": 2, "idempotency_key": "old"})
    assert error.value.code == "revision_conflict"


def test_session_history_keeps_current_revision_for_next_append(tmp_path):
    workspace = WorkspaceStore(tmp_path)
    project = workspace.create_project("Signals")
    session = workspace.create_session(project["project_id"], "Session")
    workspace.save_session_snapshot(session["session_id"], expected_revision=0, payload={"editor_text": "older"})
    workspace.save_session_snapshot(session["session_id"], expected_revision=1, payload={"editor_text": "newer"})
    historical = ProjectWorkflows(workspace).session_revision(session["session_id"], 1)
    assert historical["revision"] == 2 and historical["viewed_revision"] == 1
    assert historical["latest_snapshot"]["payload"]["editor_text"] == "older"


def model(text="moon", candidate=None):
    return {"segments": [{"kind": "word", "occurrence": 0, "original": "moon", "text": text, "start": 0, "end": 4,
                           "pos": "NOUN", "candidate": candidate or {}, "cycle_cursor": 0}],
            "text": text, "candidate_groups": {}, "undo": [], "selected_occurrence": 0, "candidate_revision": 0, "match_grammar": True}


def event(before, after, *, expected=0, kind="cycle", **options):
    token = uuid.uuid4().hex
    return {"event_id": "event-" + token, "stream_id": DRAFT, "expected_revision": expected, "idempotency_key": token,
            "operation": {"kind": kind, "occurrence": 0}, "original_text": "moon", "before": before, "after": after, **options}


def test_transformation_authority_chain_and_navigation_preserve_full_snapshots(tmp_path):
    history = RetrievalHistory(tmp_path)
    record = retrieval(history)
    candidate = record["candidates_by_pos"]["NOUN"][0]
    transforms = TransformationHistory(tmp_path, history)
    before, after = model(), model("relay", candidate)
    request = event(before, after)
    first = transforms.record(request)
    assert transforms.record(request) == first
    frozen = transforms.get(first["event_id"])
    assert frozen["before"] == before and frozen["after"] == after
    assert frozen["evidence"]["after"]["retrieval_ids"] == [record["retrieval_id"]]
    selected = deepcopy(after)
    selected["selected_occurrence"] = -1
    reverted = transforms.record(event(selected, model(), expected=1, kind="revert"))
    assert reverted["revision"] == 2 and reverted["previous_event_id"] == first["event_id"]
    assert [row["revision"] for row in transforms.list(DRAFT)["events"]] == [2, 1]
    with sqlite3.connect(tmp_path / "candidate.sqlite3") as connection:
        with pytest.raises(sqlite3.IntegrityError):
            connection.execute("DELETE FROM workflow_transform_events")


def test_transformations_reject_forged_source_candidate_and_stale_before(tmp_path):
    history = RetrievalHistory(tmp_path)
    record = retrieval(history)
    candidate = record["candidates_by_pos"]["NOUN"][0]
    transforms = TransformationHistory(tmp_path, history)
    forged = {**candidate, "text": "invented substitution"}
    with pytest.raises(WispError, match="differs from its saved retrieval"):
        transforms.record(event(model(), model(forged["text"], forged)))
    invalid_source = model("relay", candidate)
    invalid_source["segments"][0]["end"] = 900
    with pytest.raises(WispError):
        transforms.record(event(model(), invalid_source))
    transforms.record(event(model(), model("relay", candidate)))
    with pytest.raises(WispError) as error:
        transforms.record(event(model(), model("relay", candidate), expected=1))
    assert error.value.code == "transformation_conflict"


def test_unattributed_human_forms_and_context_events_keep_truthful_lineage(tmp_path):
    transforms = TransformationHistory(tmp_path, RetrievalHistory(tmp_path))
    first = transforms.record(event(model(), model("handwritten"), kind="assign"))
    assert first["evidence"]["after"]["unattributed_occurrences"] == [0]
    before = model("handwritten")
    after = deepcopy(before)
    after["candidate_revision"] = 1
    second = transforms.record(event(before, after, kind="context", expected=1))
    assert second["revision"] == 2
    with pytest.raises(WispError, match="preserve selected word forms"):
        transforms.record(event(after, model("other"), kind="grammar", expected=2))


def test_candidate_authority_accepts_equivalent_numbers_but_rejects_boolean_coercion(tmp_path):
    history = RetrievalHistory(tmp_path)
    recorded = history.record({"candidates_by_pos": {"NOUN": [{"text": "relay", "pos": "NOUN", "count": 1, "score": 1.0, "provenance": []}]}},
                              input_probe="moon", indexes=[], extraction_model={"name": "invented"})
    candidate = recorded["candidates_by_pos"]["NOUN"][0]
    transforms = TransformationHistory(tmp_path, history)
    equivalent = {**candidate, "score": 1}
    assert transforms.record(event(model(), model("relay", equivalent)))["revision"] == 1
    forged = {**candidate, "count": True}
    with pytest.raises(WispError, match="differs from its saved retrieval"):
        transforms.record(event(model("relay", equivalent), model("relay", forged), expected=1))


def test_poem_and_session_history_filters_include_earlier_unanchored_stream(tmp_path, monkeypatch):
    monkeypatch.setattr("wisp_slice.transformation_history.now", lambda: "2026-10-26T12:00:00+00:00")
    workspace = WorkspaceStore(tmp_path)
    project = workspace.create_project("History")
    session = workspace.create_session(project["project_id"], "Unsent then saved")
    poem = workspace.create_poem(session["session_id"], name="Moon", original_text="moon", transformed_text="moon", occurrences=[], provenance={}, session_payload={})
    transforms = TransformationHistory(tmp_path, RetrievalHistory(tmp_path), workspace)
    first = transforms.record(event(model(), model("human"), kind="assign", event_id="event-" + "f" * 32))
    second = transforms.record(event(model("human"), model("human"), kind="context", expected=1,
                                     poem_id=poem["poem_id"], poem_revision=1, session_id=session["session_id"], event_id="event-" + "0" * 32))
    for fields in ({"poem_id": poem["poem_id"]}, {"session_id": session["session_id"]}, {}):
        assert [row["event_id"] for row in transforms.list(**fields)["events"]] == [second["event_id"], first["event_id"]]


def test_project_copy_inherits_original_events_and_keeps_new_events_distinct(tmp_path):
    workspace = WorkspaceStore(tmp_path)
    project = workspace.create_project("Original")
    session = workspace.create_session(project["project_id"], "Session")
    poem = workspace.create_poem(session["session_id"], name="Moon", original_text="moon", transformed_text="moon", occurrences=[], provenance={}, session_payload={})
    transforms = TransformationHistory(tmp_path, RetrievalHistory(tmp_path), workspace)
    original_event = transforms.record(event(model(), model("human"), kind="assign", poem_id=poem["poem_id"], poem_revision=1, session_id=session["session_id"]))
    projects = ProjectWorkflows(workspace)
    copied = projects.action(project["project_id"], "duplicate", {"name": "Copy", "expected_revision": 1, "idempotency_key": "duplicate"})
    copy_poem = copied["copied_from"]["poem_ids"][poem["poem_id"]]
    copy_session = copied["copied_from"]["session_ids"][session["session_id"]]
    inherited = transforms.list(poem_id=copy_poem)["events"]
    assert inherited[0]["event_id"] == original_event["event_id"]
    assert inherited[0]["anchors"]["poem_id"] == poem["poem_id"]
    assert inherited[0]["inherited_from"] == {"poem_id": poem["poem_id"]}
    current_event = transforms.record(event(model(), model("different"), kind="assign", stream_id="draft-" + "b" * 32,
                                            poem_id=copy_poem, poem_revision=1, session_id=copy_session))
    listed = transforms.list(poem_id=copy_poem)["events"]
    assert [row["event_id"] for row in listed] == [current_event["event_id"], original_event["event_id"]]
    assert "inherited_from" not in listed[0]
    assert len(transforms.list(poem_id=poem["poem_id"])["events"]) == 1
    with sqlite3.connect(workspace.database_path) as connection:
        connection.execute("DROP TRIGGER project_workflow_revisions_no_update")
        connection.execute("UPDATE project_workflow_revisions SET payload=replace(payload,?,?) WHERE project_id=?", (poem["poem_id"], "poem-" + "f" * 32, copied["project_id"]))
    with pytest.raises(WispError) as error:
        transforms.list(poem_id=copy_poem)
    assert error.value.code == "project_history_corrupt"


def test_candidate_http_end_to_end_draft_bank_backup_and_durable_job(tmp_path):
    analysis, cache = build(tmp_path)
    app = create_app(analysis.engine, cache_store=cache)
    initialize_candidate(app)
    record = retrieval(app.state.retrieval_history)
    with TestClient(app) as client:
        saved = client.put("/v1/recovery/drafts/" + DRAFT, json=draft_request())
        assert saved.status_code == 200, saved.text
        assert client.get("/v1/recovery/drafts").json()["drafts"][0]["revision"] == 1
        bank = client.post("/v1/wordbanks", json={"name": "Signals", "retrieval_ids": [record["retrieval_id"]], "idempotency_key": "bank"})
        assert bank.status_code == 201, bank.text
        backed = client.post("/v1/backups", json={"name": "All private work", "include_sources": True, "include_vectors": True, "idempotency_key": "backup"})
        assert backed.status_code == 202, backed.text
        job = wait_job(app.state.analysis_service, backed.json()["job_id"])
        assert job["status"] == "completed", job
        backup = job["result"]["backup"]
        assert client.post("/v1/backups/" + backup["backup_id"] + "/verify").status_code == 200
        restored = client.post("/v1/backups/" + backup["backup_id"] + "/restore", json={"destination": str(tmp_path / "restored"), "idempotency_key": "restore"})
        assert restored.status_code == 202, restored.text
        result = wait_job(app.state.analysis_service, restored.json()["job_id"])
        assert result["status"] == "completed", result
        assert CandidateStore(tmp_path / "restored").get("draft", DRAFT)["payload"] == draft_request()["payload"]
