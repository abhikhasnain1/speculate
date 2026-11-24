"""Synthetic corpus tests for real API, project ownership and frozen save/export."""
from copy import deepcopy
import time
import zipfile
import json

import pytest
from fastapi.testclient import TestClient

from wisp_slice.service import create_app
from wisp_slice.workspace import WorkspaceStore
from wisp_slice.exploration_store import ExplorationStore
from wisp_slice.exploration_service import model_readiness
from wisp_slice.errors import WispError
from wisp_slice.data_operations import DataOperationGate
from wisp_slice.workspace_backup import WorkspaceBackup
from wisp_slice.analysis import AnalysisEngine
from wisp_slice.experiments import ExperimentStore
from wisp_slice.storage import CacheStore
from wisp_slice.project_workflows import ProjectWorkflows
from .test_analysis import build, cache_book


def setup_state(tmp_path):
    analysis, cache = build(tmp_path)
    book = cache_book(cache)
    saved = analysis.prepare_map({"book_ids": [book]})
    workspace = WorkspaceStore(cache.root)
    project = workspace.create_project("Synthetic project")
    store = ExplorationStore(workspace, analysis)
    passage = analysis.map_points(saved["experiment_id"])["points"][0]["passage_id"]
    return analysis, cache, saved, workspace, project["project_id"], store, passage


def test_bookmarks_survive_queries_reopen_and_corpus_revision(tmp_path):
    analysis, cache, saved, workspace, project, state, passage = setup_state(tmp_path)
    payload = {"expected_revision": 0, "idempotency_key": "bookmark-one", "experiment_id": saved["experiment_id"], "passage_id": passage}
    first = state.change(project, "bookmark", payload)
    assert state.change(project, "bookmark", payload) == first
    again = state.change(project, "bookmark", {**payload, "expected_revision": 1, "idempotency_key": "bookmark-again"})
    assert len(again["bookmarks"]) == 1
    other_book = cache_book(cache, key="another", source="source-two")
    new_map = analysis.prepare_map({"book_ids": [other_book]})
    state.change(project, "save", {"expected_revision": 2, "idempotency_key": "save-new-map", "experiment_id": new_map["experiment_id"]})
    reopened = ExplorationStore(WorkspaceStore(cache.root), analysis).get(project)
    assert reopened["experiment_id"] == new_map["experiment_id"]
    old = reopened["bookmarks"][0]
    assert old["experiment_id"] == saved["experiment_id"]
    assert analysis.passage(old["experiment_id"], old["passage_id"])["text"].startswith("The red house")
    removed = state.change(project, "unbookmark", {"expected_revision": 3, "idempotency_key": "remove-one"}, old["bookmark_id"])
    assert not removed["bookmarks"]
    assert analysis.passage(old["experiment_id"], old["passage_id"])["text"]


def test_rejects_wrong_revision_session_query_and_foreign_passage(tmp_path):
    analysis, cache, saved, workspace, project, state, passage = setup_state(tmp_path)
    second_project = workspace.create_project("Other project")["project_id"]
    session = workspace.create_session(second_project, "Other session")
    base = {"expected_revision": 0, "idempotency_key": "save-one", "experiment_id": saved["experiment_id"]}
    with pytest.raises(WispError, match="session belonging"):
        state.change(project, "save", {**base, "session_id": session["session_id"]})
    with pytest.raises(WispError):
        state.change(project, "save", {**base, "selected_passage_id": "missing-passage"})
    state.change(project, "save", base)
    with pytest.raises(WispError) as exc:
        state.change(project, "save", {**base, "idempotency_key": "new-stale-write"})
    assert exc.value.code == "revision_conflict"
    assert state.get(project)["revision"] == 1
    with pytest.raises(WispError):
        state.change(project, "bookmark", {"expected_revision": 1, "idempotency_key": "bad-query", "experiment_id": saved["experiment_id"], "passage_id": passage, "query_experiment_id": saved["experiment_id"]})


def test_saved_query_state_is_immutable_and_bookmark_provenance_is_historical(tmp_path):
    analysis, cache, saved, workspace, project, state, passage = setup_state(tmp_path)
    preview = analysis.preview_query(saved["experiment_id"], {"mode": "text", "text": "red"})
    completed = analysis.save_preview(saved["experiment_id"], preview["preview_id"])
    first = state.change(project, "bookmark", {"expected_revision": 0, "idempotency_key": "historical", "experiment_id": saved["experiment_id"], "passage_id": passage, "query_experiment_id": completed["experiment_id"]})
    analysis.preview_query(saved["experiment_id"], {"mode": "text", "text": "blue"})
    assert state.get(project) == first
    assert analysis.experiments.get(first["bookmarks"][0]["query_experiment_id"])["queries"][0]["text"] == "red"


@pytest.mark.parametrize("fields", [{"session_id": {}}, {"view_settings": {"camera": {"pan": ["bad", {}]}}}, {"view_settings": {"dimension": "x"}}, {"view_settings": {"map_id": "other"}}])
def test_rejects_invalid_saved_view_before_publishing_a_revision(tmp_path, fields):
    analysis, cache, saved, workspace, project, state, passage = setup_state(tmp_path)
    with pytest.raises(WispError):
        state.change(project, "save", {"expected_revision": 0, "idempotency_key": "invalid-view", "experiment_id": saved["experiment_id"], **fields})
    assert state.get(project)["revision"] == 0


def test_ready_requires_actual_valid_embedding_and_stable_identity(tmp_path):
    analysis, _ = build(tmp_path)
    engine = analysis.engine
    assert model_readiness(engine, {"model_key": "nomic"})["status"] == "ready"
    provider = engine.model_providers["nomic"]
    provider.embed_query = lambda _: [0, 0, 0]
    with pytest.raises(WispError) as exc:
        model_readiness(engine, {"model_key": "nomic"})
    assert exc.value.code == "invalid_embeddings"
    with pytest.raises(WispError) as exc:
        model_readiness(engine, {"model_key": "unknown"})
    assert exc.value.code == "model_not_configured"
    with pytest.raises(WispError) as exc:
        model_readiness(engine, {"model_key": []})
    assert exc.value.code == "model_not_configured"


def wait_job(client, response):
    assert response.status_code == 202, response.text
    job = response.json()
    for _ in range(300):
        job = client.get("/v1/analysis/jobs/" + job["job_id"]).json()
        if job["status"] not in ("queued", "running"):
            assert job["status"] == "completed", job
            return job["result"]
        time.sleep(.01)
    pytest.fail("Research worker did not complete")


def test_api_browse_save_export_frozen_shortlist_and_download(tmp_path):
    analysis, cache = build(tmp_path)
    book = cache_book(cache)
    app = create_app(analysis.engine, cache_store=cache)
    with TestClient(app) as client:
        prepared = wait_job(client, client.post("/v1/explorations/jobs", json={"book_ids": [book], "request_id": "prepare"}))
        eid = prepared["experiment_id"]
        points = client.get(f"/v1/explorations/{eid}/points?limit=1").json()
        assert points["total"] == 3 and len(points["points"]) == 1
        pid = points["points"][0]["passage_id"]
        assert client.get(f"/v1/explorations/{eid}/passages/{pid}/surrounding").status_code == 200
        project = app.state.workspace_store.create_project("Export project")["project_id"]
        state_path = f"/v1/projects/{project}/exploration"
        bookmarked = client.post(state_path + "/bookmarks", json={"expected_revision": 0, "idempotency_key": "keep", "experiment_id": eid, "passage_id": pid}).json()
        submitted = client.post(f"/v1/explorations/{eid}/export/jobs", json={"project_id": project, "expected_revision": 1, "request_id": "export-one"})
        client.request("DELETE", state_path + "/bookmarks/" + bookmarked["bookmarks"][0]["bookmark_id"], json={"expected_revision": 1, "idempotency_key": "remove"})
        exported = wait_job(client, submitted)
        artifact = client.get("/v1/research/exports/" + exported["export_id"] + "/artifact")
        assert artifact.status_code == 200 and artifact.content[:2] == b"PK"
        with zipfile.ZipFile(exported["artifact"]["path"]) as bundle:
            frozen = json.loads(bundle.read("shortlist.json"))
        assert len(frozen["bookmarks"]) == 1 and frozen["revision"] == 1
        assert not client.get(state_path).json()["bookmarks"]


def test_recent_returns_actual_latest_saved_session(tmp_path):
    analysis, cache = build(tmp_path)
    app = create_app(analysis.engine, cache_store=cache)
    with TestClient(app) as client:
        assert client.get("/v1/workspace/recent").json()["session"] is None
        workspace = app.state.workspace_store
        project = workspace.create_project("Writing")["project_id"]
        session = workspace.create_session(project, "A draft")
        workspace.save_session_snapshot(session["session_id"], expected_revision=0, payload={"invented": "work"})
        assert client.get("/v1/workspace/recent").json()["session"]["session_id"] == session["session_id"]


def test_workspace_backup_recognizes_and_restores_exploration_history(tmp_path):
    analysis, cache, saved, workspace, project, state, passage = setup_state(tmp_path)
    original = state.change(project, "bookmark", {"expected_revision": 0, "idempotency_key": "backup-bookmark", "experiment_id": saved["experiment_id"], "passage_id": passage})
    backups = WorkspaceBackup(cache.root, DataOperationGate())
    receipt = backups.create(backup_id="backup-" + "a" * 32, name="Exploration backup")
    destination = tmp_path / "restored-exploration"
    backups.restore(receipt["archive_path"], destination=str(destination), expected_manifest_sha256=receipt["manifest_sha256"])
    restored_analysis = AnalysisEngine(analysis.engine, CacheStore(destination), ExperimentStore(destination))
    restored = ExplorationStore(WorkspaceStore(destination), restored_analysis)
    assert restored.get(project) == original
    assert restored_analysis.passage(saved["experiment_id"], passage)["text"].startswith("The red house")


def test_project_duplicate_preserves_shortlist_without_relabeling_source_evidence(tmp_path):
    analysis, cache, saved, workspace, project, state, passage = setup_state(tmp_path)
    original = state.change(project, "bookmark", {"expected_revision": 0, "idempotency_key": "bookmark-before-copy", "experiment_id": saved["experiment_id"], "passage_id": passage})
    copied = ProjectWorkflows(workspace).action(project, "duplicate", {"expected_revision": 1, "idempotency_key": "copy-project", "name": "Copied project"})
    reopened = state.get(copied["project_id"])
    assert reopened["bookmarks"] == original["bookmarks"]
    assert reopened["copied_from"]["project_id"] == project
    assert state.get(project) == original


def test_backup_without_vectors_also_omits_full_matrix_export_bundles(tmp_path):
    analysis, cache, saved, workspace, project, state, passage = setup_state(tmp_path)
    exported = analysis.export_exploration(saved["experiment_id"])
    backup = WorkspaceBackup(cache.root, DataOperationGate()).create(backup_id="backup-" + "c" * 32, name="Without matrices", include_vectors=False)
    with zipfile.ZipFile(backup["archive_path"]) as archive:
        assert not any(name.endswith(exported["export_id"] + ".zip") for name in archive.namelist())
        assert not any(name.endswith("vectors.npy") for name in archive.namelist())
    assert backup["omitted_counts"]["vectors"] == 2
