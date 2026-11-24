"""Real durable-worker routes with invented source data only."""
from threading import Event

from fastapi.testclient import TestClient

from wisp_slice.service import create_app
from wisp_slice.inquiry_analysis import MAX_PROBE_CHARACTERS
from wisp_slice.inquiry_analysis import InquiryAnalysis
from wisp_slice.exploration_store import ExplorationStore
from wisp_slice.workspace import WorkspaceStore
from wisp_slice.errors import WispError
import pytest
from .test_analysis import build, cache_book
from .test_exploration_service import wait_job


def test_probe_lens_comparison_endpoints_replay_and_restart(tmp_path):
    analysis, cache = build(tmp_path)
    book = cache_book(cache)
    app = create_app(analysis.engine, cache_store=cache)
    with TestClient(app) as client:
        prepared = wait_job(client, client.post("/v1/explorations/jobs", json={"book_ids": [book]}))
        base = f"/v1/explorations/{prepared['experiment_id']}"
        response = client.post(base + "/probes/jobs", json={"text": "red", "top_k": 1, "request_id": "probe-a"})
        first_job = response.json()["job_id"]
        before = wait_job(client, response)
        replay = client.post(base + "/probes/jobs", json={"text": "red", "top_k": 1, "request_id": "probe-a"})
        assert replay.json()["job_id"] == first_job
        assert client.post(base + "/probes/jobs", json={"text": "blue", "request_id": "probe-a"}).status_code == 409
        after = wait_job(client, client.post(base + "/probes/jobs", json={"text": "blue", "top_k": 1}))
        lens = wait_job(client, client.post(base + "/lenses/jobs", json={"axes": [{"negative": "blue", "positive": "red"}]}))
        comparison = client.post(base + "/probes/compare", json={"before_probe_id": before["probe_id"], "after_probe_id": after["probe_id"]})
        assert comparison.status_code == 200, comparison.text
        comparison = comparison.json()
        assert comparison["counts"] == {"retained": 0, "gained": 1, "lost": 1}
        assert client.get(base + "/probes?limit=1").json()["next_offset"] == 1
        assert client.get(base + "/probes?offset=1&limit=1").json()["next_offset"] is None
        assert client.get(base + "/lenses").json()["lenses"] == [lens]
        points = client.get(base + f"/lenses/{lens['lens_id']}/points?limit=2").json()
        assert points["total"] == 3 and points["next_offset"] == 2
        assert points["points"][0]["coordinates"] == [1, 0, 0]
        markers = client.post(base + f"/lenses/{lens['lens_id']}/markers", json={"comparison_id": comparison["comparison_id"]})
        assert markers.json()["markers"] == {"before": [1, 0, 0], "after": [-1, 0, 0]}
        assert client.post(base + "/probes/jobs", json={"text": "x" * (MAX_PROBE_CHARACTERS + 1)}).status_code == 413
        assert client.post(base + "/lenses/jobs", json={"axes": []}).status_code == 422
    analysis.engine.provider_for_model = lambda _: (_ for _ in ()).throw(AssertionError("Saved records work offline"))
    restarted = create_app(analysis.engine, cache_store=cache)
    with TestClient(restarted) as client:
        assert client.get(base + f"/probes/{before['probe_id']}").json() == before
        assert client.get(base + f"/comparisons/{comparison['comparison_id']}").json() == comparison
        assert client.get(base + f"/lenses/{lens['lens_id']}").json() == lens
        assert client.get("/v1/analysis/jobs/" + first_job).json()["result"] == before


def test_durable_queue_uses_captured_payload_not_caller_mutation(tmp_path):
    analysis, cache = build(tmp_path)
    book = cache_book(cache)
    app = create_app(analysis.engine, cache_store=cache)
    entered, release = Event(), Event()
    worker = app.state.analysis_service
    def hold(payload, check, progress):
        entered.set()
        assert release.wait(10)
        return {"held": True}
    worker.register_job_handler("synthetic_hold", hold)
    with TestClient(app) as client:
        prepared = wait_job(client, client.post("/v1/explorations/jobs", json={"book_ids": [book]}))
        worker.submit_operation("synthetic_hold", {})
        assert entered.wait(5)
        payload = {"experiment_id": prepared["experiment_id"], "request": {"text": "red", "version_label": "Before edit"}}
        submitted = worker.submit_operation("inquiry_probe", payload)
        payload["request"]["text"] = "blue"
        payload["request"]["version_label"] = "After edit"
        release.set()
        for _ in range(300):
            current = client.get("/v1/analysis/jobs/" + submitted["job_id"])
            if current.json()["status"] == "completed":
                break
            Event().wait(.01)
        result = current.json()["result"]
        assert result["text"] == "red" and result["version_label"] == "Before edit"


def test_saved_lens_view_preserves_camera_reopens_offline_and_rejects_mismatch(tmp_path):
    analysis, cache = build(tmp_path)
    book = cache_book(cache)
    prepared = analysis.prepare_map({"book_ids": [book]})
    exp = prepared["experiment_id"]
    advanced = InquiryAnalysis(analysis)
    lens = advanced.create_lens(exp, {"axes": [{"negative": "blue", "positive": "red"}]})
    workspace = WorkspaceStore(cache.root)
    project = workspace.create_project("Lens restore proof")["project_id"]
    state = ExplorationStore(workspace, analysis)
    camera = {"yaw": .7, "pitch": .2, "zoom": 1.3, "pan": [10, -5]}
    payload = {"expected_revision": 0, "idempotency_key": "lens-view", "experiment_id": exp,
               "view_settings": {"map_id": prepared["map_id"], "lens_id": lens["lens_id"], "camera": camera}}
    saved = state.change(project, "save", payload)
    analysis.engine.provider_for_model = lambda _: (_ for _ in ()).throw(AssertionError("Saved lens does not need live encoder"))
    assert ExplorationStore(WorkspaceStore(cache.root), analysis).get(project)["view_settings"] == payload["view_settings"]
    assert state.change(project, "save", payload) == saved
    other = analysis.prepare_map({"book_ids": [book], "seed": 9})
    for index, (invalid_view, changed_exp, code) in enumerate((( {"lens_id": []}, exp, "invalid_exploration_view"),
            ({"lens_id": "lens-" + "0" * 64}, exp, "experiment_not_found"),
            ({"lens_id": lens["lens_id"]}, other["experiment_id"], "inquiry_space_mismatch"))):
        with pytest.raises(WispError) as exc:
            state.change(project, "save", {"expected_revision": 1, "idempotency_key": "reject-lens-" + str(index),
                                           "experiment_id": changed_exp, "view_settings": invalid_view})
        assert exc.value.code == code
    assert state.get(project) == saved
    cleared = state.change(project, "save", {"expected_revision": 1, "idempotency_key": "clear-lens", "experiment_id": exp,
                                               "view_settings": {"lens_id": "", "camera": camera}})
    assert cleared["view_settings"] == {"lens_id": "", "camera": camera}


def test_probe_bookmark_retains_exact_origin_and_refuses_false_membership(tmp_path):
    analysis, cache = build(tmp_path)
    prepared = analysis.prepare_map({"book_ids": [cache_book(cache)]})
    exp = prepared["experiment_id"]
    inquiry = InquiryAnalysis(analysis)
    probe = inquiry.create_probe(exp, {"text": "red", "top_k": 1})
    workspace = WorkspaceStore(cache.root)
    project = workspace.create_project("Probe source trail")["project_id"]
    state = ExplorationStore(workspace, analysis)
    pid = probe["results"][0]["passage_id"]
    request = {"experiment_id": exp, "passage_id": pid, "probe_id": probe["probe_id"], "expected_revision": 0, "idempotency_key": "probe-bookmark"}
    saved = state.change(project, "bookmark", request)
    assert saved["bookmarks"][0]["probe_id"] == probe["probe_id"]
    assert saved["bookmarks"][0]["query_experiment_id"] == ""
    assert state.change(project, "bookmark", request) == saved
    not_selected = analysis.map_points(exp)["points"][1]["passage_id"]
    with pytest.raises(WispError) as exc:
        state.change(project, "bookmark", {**request, "passage_id": not_selected, "expected_revision": 1, "idempotency_key": "false-membership"})
    assert exc.value.code == "bookmark_query_mismatch"
    with pytest.raises(WispError) as exc:
        state.change(project, "bookmark", {**request, "query_experiment_id": exp, "expected_revision": 1, "idempotency_key": "dual-origin"})
    assert exc.value.code == "bookmark_query_mismatch"
    other = analysis.prepare_map({"book_ids": prepared["settings"]["book_ids"], "seed": 4})
    with pytest.raises(WispError) as exc:
        state.change(project, "bookmark", {**request, "experiment_id": other["experiment_id"], "expected_revision": 1, "idempotency_key": "other-map"})
    assert exc.value.code == "inquiry_space_mismatch"
    assert state.get(project) == saved
