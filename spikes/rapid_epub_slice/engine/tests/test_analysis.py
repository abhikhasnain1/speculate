"""Invented source/vector evidence only; all storage is pytest external tmp_path."""
from __future__ import annotations

from copy import deepcopy
import hashlib
import json
import threading
import time

from fastapi.testclient import TestClient
import numpy as np
import pytest

from wisp_slice.analysis import AnalysisEngine, fixed_sample, passage_identity, pca_projection, stable_ranks, validate_request
from wisp_slice.analysis_service import AnalysisService
from wisp_slice.embeddings import NOMIC_PROFILE
from wisp_slice.engine import WispEngine
from wisp_slice.errors import WispError
from wisp_slice.experiments import ExperimentStore, canonical, digest
from wisp_slice.service import create_app
from wisp_slice.storage import CacheStore

from .test_engine import FakeCandidates, FakeEmbedder


class OtherModel(FakeEmbedder):
    model_name = "synthetic-other:latest"

    def model_identity(self):
        return "synthetic-other:latest@invented"

    def configuration(self):
        return {"document_prefix": "", "query_prefix": "", "truncate": False, "normalization": "l2", "version": 1}


def cache_book(store, *, key="first", source="source-one", texts=None, vectors=None, model=None, window=False):
    texts = texts or ["The red house remembers. The blue door waits.", "A blue bird crossed the yard.", "Quiet stars returned."]
    vectors = np.asarray(vectors if vectors is not None else [[1, 0, 0], [0, 1, 0], [0, 0, 1]], dtype=np.float32)
    model = model or {"name": "nomic-embed-text:latest", "identity": "nomic-embed-text:latest@synthetic", "dimension": 3}
    book_id = store.book_id_for(key)
    paragraphs = []
    offset = 0
    for i, text in enumerate(texts):
        paragraphs.append({"id": f"paragraph-{0 if window else i}" + (f":c{i:04d}" if window else ""),
                           "paragraph_id": f"paragraph-{0 if window else i}", "text": text, "section_id": "section-1",
                           "section_label": "Invented chapter", "source": {"href": "OPS/chapter.xhtml", "block_index": 0 if window else i,
                               "paragraph_char_start": offset if window else 0, "paragraph_char_end": (offset if window else 0) + len(text)}})
        offset += len(text)
    metadata = {"book_id": book_id, "content_sha256": hashlib.sha256(source.encode()).hexdigest(), "title": "Invented book " + source,
                "authors": ["Example Writer"], "paragraph_count": 1 if window else len(texts), "chunk_count": len(texts),
                "selected_section_ids": ["section-1"], "model": model,
                "chunking": {"mode": "sentence_window" if window else "paragraph", "sentences_per_chunk": 1 if window else 0,
                             "sentence_model_identity": "en_core_web_sm@synthetic"}}
    store.save(book_id, metadata, paragraphs, vectors)
    return book_id


def build(tmp_path):
    store = CacheStore(tmp_path / "private-research")
    engine = WispEngine(store=store, embedder=FakeEmbedder(), pos_extractor=FakeCandidates())
    experiments = ExperimentStore(store.root)
    return AnalysisEngine(engine, store, experiments), store


def request(ids, **options):
    return {"book_ids": ids, "queries": ["red", "blue"], "point_limit": 20, "top_k": 1, **options}


def test_exact_scores_ranks_all_passages_and_both_retrieval_scopes(tmp_path):
    analysis, store = build(tmp_path)
    a = cache_book(store)
    b = cache_book(store, key="second", source="source-two", vectors=[[0.8, 0.6, 0], [0, 1, 0], [0, 0, 1]])
    combined = analysis.run(request([a, b], retrieval_mode="combined"))
    per_book = analysis.run(request([a, b], retrieval_mode="per_book"))
    single = analysis.run(request([a], retrieval_mode="per_book"))
    assert len(combined["runs"][0]["top_passage_ids"][0]) == 1
    assert len(per_book["runs"][0]["top_passage_ids"][0]) == 2
    assert per_book["runs"][0]["ranks"][0][:3] == single["runs"][0]["ranks"][0]
    assert combined["runs"][0]["scores"][0] == pytest.approx([1, 0, 0, .8, 0, 0])
    assert combined["runs"][0]["ranks"][0] == [1, 3, 4, 2, 5, 6]
    assert "text" not in combined["passages"][0]
    assert '"vectors":' not in json.dumps(combined)
    detail = analysis.passage(combined["experiment_id"], combined["passages"][0]["passage_id"])
    assert detail["text"] == "The red house remembers. The blue door waits."
    assert detail["measures"][0]["scores"] == [1, 0]


def test_identity_matches_models_but_not_text_boundaries_or_source_bytes(tmp_path):
    analysis, store = build(tmp_path)
    a = cache_book(store)
    cached = store.load(a)
    identity = passage_identity(cached.metadata, cached.paragraphs[0])
    metadata = {**cached.metadata, "book_id": "another-cache", "model": {"name": "unrelated"}}
    assert passage_identity(metadata, cached.paragraphs[0]) == identity
    changed = deepcopy(cached.paragraphs[0])
    changed["source"]["paragraph_char_start"] = 1
    assert passage_identity(metadata, changed) != identity
    changed = {**cached.paragraphs[0], "text": cached.paragraphs[0]["text"] + " "}
    assert passage_identity(metadata, changed) != identity
    assert passage_identity({**metadata, "content_sha256": "a" * 64}, cached.paragraphs[0]) != identity


def test_projection_fixed_between_queries_cache_and_sample_not_tied_to_topk(tmp_path):
    analysis, store = build(tmp_path)
    book = cache_book(store)
    first = analysis.run(request([book], point_limit=2))
    second = analysis.run(request([book], point_limit=2, queries=["quiet", "red"], top_k=3))
    assert [p["passage_id"] for p in first["passages"]] == [p["passage_id"] for p in second["passages"]]
    assert first["runs"][0]["projection"]["coordinates"] == second["runs"][0]["projection"]["coordinates"]
    assert second["runs"][0]["projection"]["cache_hit"] is True
    assert first["sampling"]["shown_passages"] == 2
    assert first["sampling"]["total_passages"] == 3
    assert sum(b["count"] for b in first["runs"][0]["ribbons"][0]["bins"]) == 3
    assert analysis.passages(first["experiment_id"], limit=1, offset=2)["total"] == 3


def test_pca_degenerate_inputs_are_finite_and_preserve_original_matrix():
    matrix = np.ones((1, 3), dtype=np.float32)
    before = matrix.copy()
    projection = pca_projection(matrix, ["p"], seed=0, cache_key="test")
    assert projection["coordinates"] == [[0.0, 0.0, 0.0]]
    assert projection["explained_variance_ratio"] == [0.0, 0.0, 0.0]
    np.testing.assert_array_equal(before, matrix)
    result = pca_projection(np.asarray([[1, 0], [0, 1]], dtype=np.float32), ["a", "b"], seed=5, cache_key="test")
    assert np.asarray(result["coordinates"]).shape == (2, 3)
    assert sum(result["explained_variance_ratio"]) == pytest.approx(1)


@pytest.mark.parametrize("vectors", [[[0, 0, 0]] * 3, [[1, 0, 0], [float("nan"), 0, 0], [0, 0, 1]]])
def test_invalid_vectors_fail_without_creating_experiment(tmp_path, vectors):
    analysis, store = build(tmp_path)
    book = cache_book(store, vectors=vectors)
    with pytest.raises(WispError):
        analysis.run(request([book]))
    assert analysis.experiments.list() == []


def test_multi_model_comparison_aligns_identity_and_shared_eligible_universe(tmp_path):
    analysis, store = build(tmp_path)
    a = cache_book(store)
    other = OtherModel()
    analysis.engine.model_providers["other"] = other
    model = {"name": other.model_name, "identity": other.model_identity(), "dimension": 3, "configuration": other.configuration()}
    b = cache_book(store, key="other", vectors=[[0, 1, 0], [1, 0, 0], [0, 0, 1]], model=model)
    extra = cache_book(store, key="extra", source="different-source", model=model)
    experiment = analysis.run(request([a], comparison_book_ids=[b, extra], retrieval_mode="combined"))
    disagreement = experiment["disagreement"]
    assert disagreement["available"] is True
    assert disagreement["matched_passage_count"] == 3
    assert disagreement["unmatched_b"] == 3
    assert disagreement["queries"][0]["overlap_count"] == 0
    assert disagreement["queries"][0]["jaccard"] == 0
    assert any(value is None for value in experiment["runs"][0]["scores"][0])
    assert all(value is not None for value in experiment["runs"][1]["scores"][0])
    with pytest.raises(WispError, match="same exact model"):
        analysis.run(request([a, b]))


def test_offline_immutable_save_pages_and_cached_original_neighbors(tmp_path):
    analysis, store = build(tmp_path)
    book = cache_book(store)
    experiment = analysis.run(request([book]))
    pid = experiment["passages"][0]["passage_id"]
    neighbors = analysis.neighbors(experiment["experiment_id"], pid, k=2)
    assert neighbors["available"] and len(neighbors["original_neighbors"]) == 2
    path = store.root / "books" / book / "vectors.npy"
    original_bytes = path.read_bytes()
    path.unlink()
    assert analysis.passage(experiment["experiment_id"], pid)["text"].startswith("The red")
    assert analysis.neighbors(experiment["experiment_id"], pid, k=2)["cached"]
    assert analysis.neighbors(experiment["experiment_id"], pid, k=1)["available"] is False
    saved = analysis.experiments.save(experiment["experiment_id"], "Frozen offline reading")
    assert saved["saved"] and saved["parent_experiment_id"] == experiment["experiment_id"]
    assert saved["experiment_id"] != experiment["experiment_id"]
    assert analysis.experiments.get(experiment["experiment_id"])["experiment_sha256"] == experiment["experiment_sha256"]
    assert original_bytes


def test_context_uses_exact_boundaries_and_fixed_references_and_offline_cache(tmp_path):
    analysis, store = build(tmp_path)
    book = cache_book(store, window=True, texts=["The red house remembers. ", "The blue door waits."], vectors=[[1, 0, 0], [0, 1, 0]])
    experiment = analysis.run(request([book]))
    pid = experiment["passages"][0]["passage_id"]
    context = analysis.context(experiment["experiment_id"], pid, {"sentence_index": 1, "reference_k": 2})
    assert context["versions"][0]["text"] == "The blue door waits."
    assert context["versions"][1]["text"] == "The red house remembers. The blue door waits."
    for version in context["versions"]:
        assert [r["passage_id"] for r in version["reference_scores"]] == context["reference"]["passage_ids"]
        assert -1 <= version["score"] <= 1
    source = context["versions"][0]["segments"][0]
    assert source["end"] - source["start"] == len(source["text"])
    calls = analysis.engine.embedder.document_calls
    second = analysis.run(request([book], queries=["blue", "quiet"]))
    analysis.context(second["experiment_id"], pid, {"sentence_index": 1, "reference_k": 2})
    assert analysis.engine.embedder.document_calls == calls  # exact text version cache crosses query experiments
    analysis.engine.embedder.model_identity = lambda: (_ for _ in ()).throw(WispError("offline", "Offline"))
    analysis.engine._sentence_model_identity = lambda: (_ for _ in ()).throw(WispError("offline", "Offline"))
    assert analysis.context(experiment["experiment_id"], pid, {"sentence_index": 1, "reference_k": 2})["cached"]
    with pytest.raises(WispError):
        analysis.context(experiment["experiment_id"], pid, {"sentence_index": 0, "reference_k": 2})


def test_store_integrity_version_gate_and_no_source_paths(tmp_path):
    analysis, store = build(tmp_path)
    book = cache_book(store)
    experiment = analysis.run(request([book], queries=["  red\nquery  "]))
    assert experiment["queries"][0]["text"] == "  red\nquery  "
    path = analysis.experiments.root / (experiment["experiment_id"] + ".json")
    envelope = json.loads(path.read_text(encoding="utf-8"))
    assert str(tmp_path) not in json.dumps(envelope)
    envelope["payload"]["name"] = "tampered"
    path.write_text(json.dumps(envelope), encoding="utf-8")
    with pytest.raises(WispError, match="checksum"):
        analysis.experiments.get(experiment["experiment_id"])
    envelope["schema_version"] = 99
    path.write_text(json.dumps(envelope), encoding="utf-8")
    with pytest.raises(WispError, match="newer engine"):
        analysis.experiments.get(experiment["experiment_id"])
    with pytest.raises(WispError):
        analysis.experiments.get_document("../../outside")


@pytest.mark.parametrize("options", [{"queries": []}, {"queries": ["a"] * 13}, {"queries": [" "]}, {"top_k": True}, {"point_limit": 2001}, {"seed": -1}, {"retrieval_mode": "invented"}, {"private_path": "unexpected"}, {"embedding_id": ["invalid"]}])
def test_research_bounds_are_validated(options):
    with pytest.raises(WispError):
        validate_request(request(["book-" + "a" * 24], **options))


def wait_job(service, identifier):
    until = time.monotonic() + 5
    while time.monotonic() < until:
        job = service.get_job(identifier)
        if job["status"] in ("completed", "failed", "cancelled"):
            return job
        time.sleep(.01)
    pytest.fail("Research job did not finish within five seconds")


def test_worker_cancellation_queue_bound_and_safe_errors(tmp_path):
    analysis, store = build(tmp_path)
    book = cache_book(store)
    service = AnalysisService(analysis.engine, store)
    started, release = threading.Event(), threading.Event()

    def blocked(check, progress):
        started.set()
        release.wait(3)
        check()
        return {}

    first = service._submit("test", {}, blocked)
    assert started.wait(1)
    queued = [service.submit(request([book])) for _ in range(3)]
    with pytest.raises(WispError, match="four pending"):
        service.submit(request([book]))
    service.cancel(first["job_id"])
    for job in queued:
        service.cancel(job["job_id"])
    release.set()
    assert wait_job(service, first["job_id"])["status"] == "cancelled"
    for job in queued:
        assert wait_job(service, job["job_id"])["status"] == "cancelled"
    failed = service._submit("test", {}, lambda *_: (_ for _ in ()).throw(ValueError("PRIVATE SOURCE TEXT")))
    assert "PRIVATE" not in json.dumps(wait_job(service, failed["job_id"]))
    service.close()


def test_http_research_journey_preserves_composition_and_pins(tmp_path):
    analysis, store = build(tmp_path)
    book = cache_book(store)
    app = create_app(analysis.engine, cache_store=store)
    with TestClient(app) as client:
        response = client.post("/v1/analysis/jobs", json=request([book], request_id="view-1"))
        assert response.status_code == 202
        job = wait_job(app.state.analysis_service, response.json()["job_id"])
        assert job["status"] == "completed", job
        assert job["request_id"] == "view-1"
        identifier = job["experiment_id"]
        experiment = client.get(f"/v1/experiments/{identifier}").json()
        pid = experiment["passages"][0]["passage_id"]
        assert client.get(f"/v1/experiments/{identifier}/passages/{pid}").status_code == 200
        saved = client.post(f"/v1/experiments/{identifier}/save", json={"name": "HTTP synthetic experiment"})
        assert saved.status_code == 200
        assert client.get("/v1/experiments").json()["experiments"]
        figure = client.post(f"/v1/experiments/{identifier}/figures", json={"kind": "compass", "query_indices": [0, 1], "caption": "Invented fixture"})
        assert figure.status_code == 200, figure.text
        assert client.get("/v1/research/figures/" + figure.json()["figure_id"]).status_code == 200
        saved_with_pin = client.post(f"/v1/experiments/{identifier}/save", json={"name": "Linked choice", "selected_passage_ids": [pid],
                                    "view_settings": {"view": "compass", "query_x": 0, "query_y": 1, "camera": {"zoom": 1.2}}}).json()
        assert saved_with_pin["selected_passage_ids"] == [pid]
        assert saved_with_pin["view_settings"]["camera"]["zoom"] == 1.2
        assert saved_with_pin["figures"][0]["figure_id"] == figure.json()["figure_id"]
        assert saved_with_pin["figures"][0]["experiment_id"] == identifier
        assert saved_with_pin["figures"][0]["inherited"] is True
        assert client.post(f"/v1/experiments/{identifier}/save", json={"name": "Invalid", "selected_passage_ids": ["passage-not-in-run"]}).status_code == 422
        assert client.post(f"/v1/experiments/{identifier}/save", json={"name": "Invalid", "view_settings": {"oversized": "x" * 8192}}).status_code == 422
        assert client.post(f"/v1/experiments/{identifier}/figures", json={"kind": "telescope", "telescope": {"versions": []}}).status_code == 422
        assert client.get("/v1/library/poems").json().get("poems", []) == []


def test_neighbor_dimension_is_part_of_cache_and_endpoint_scope(tmp_path):
    analysis, store = build(tmp_path)
    book = cache_book(store)
    experiment = analysis.run(request([book]))
    pid = experiment["passages"][0]["passage_id"]
    two = analysis.neighbors(experiment["experiment_id"], pid, dimensions=2)
    three = analysis.neighbors(experiment["experiment_id"], pid, dimensions=3)
    assert two["dimensions"] == 2 and three["dimensions"] == 3
    assert not three["cached"]
    assert two["original_neighbors"] == three["original_neighbors"]
    assert analysis.neighbors(experiment["experiment_id"], pid, dimensions=2)["cached"]
    with pytest.raises(WispError):
        analysis.experiments.get("contextvector-" + "a" * 64)


def test_authored_empty_authors_and_frozen_metadata_survive_collection_changes(tmp_path):
    analysis, store = build(tmp_path)
    book = cache_book(store)

    class MetadataLibrary:
        def get_source(self, source_id):
            return {"title": "Authored title", "authors": [], "metadata": {"period": "invented"}, "revision": 3}

    analysis.library = MetadataLibrary()
    experiment = analysis.run(request([book]))
    assert experiment["passages"][0]["authors"] == []
    assert experiment["runs"][0]["books"][0]["metadata_revision"] == 3
    analysis.library.get_source = lambda *_: {"title": "Changed", "authors": ["Someone"], "metadata": {}, "revision": 4}
    detail = analysis.passage(experiment["experiment_id"], experiment["passages"][0]["passage_id"])
    assert detail["title"] == "Authored title"
    assert detail["metadata"] == {"period": "invented"}


def test_compact_byte_limit_fails_truthfully(tmp_path, monkeypatch):
    analysis, store = build(tmp_path)
    book = cache_book(store)
    monkeypatch.setattr("wisp_slice.analysis.MAX_PUBLIC_BYTES", 100)
    with pytest.raises(WispError, match="payload limit"):
        analysis.run(request([book]))
    assert analysis.experiments.list() == []


def test_immutable_publication_is_exclusive_across_store_instances(tmp_path, monkeypatch):
    import os
    from concurrent.futures import ThreadPoolExecutor
    one = ExperimentStore(tmp_path / "private")
    two = ExperimentStore(tmp_path / "private")
    identifier = "context-" + "a" * 64
    barrier = threading.Barrier(2)
    original_link = os.link

    def racing_link(source, destination):
        barrier.wait(timeout=2)
        return original_link(source, destination)

    monkeypatch.setattr("wisp_slice.experiments.os.link", racing_link)
    with ThreadPoolExecutor(max_workers=2) as workers:
        futures = [workers.submit(instance.put_document, identifier, {"context_id": identifier, "value": value}) for instance, value in ((one, 1), (two, 2))]
        outcomes = []
        for future in futures:
            try:
                outcomes.append(future.result())
            except WispError as exc:
                assert exc.code == "immutable_experiment"
    assert len(outcomes) == 1
    assert one.get_document(identifier) == outcomes[0]


def test_experiment_listing_reads_compact_summaries(tmp_path, monkeypatch):
    analysis, store = build(tmp_path)
    book = cache_book(store)
    experiment = analysis.run(request([book]))
    get_document = analysis.experiments.get_document

    def summaries_only(identifier):
        assert not identifier.startswith("experiment-")
        return get_document(identifier)

    monkeypatch.setattr(analysis.experiments, "get_document", summaries_only)
    assert analysis.experiments.list()[0]["experiment_id"] == experiment["experiment_id"]


def test_saved_collection_artifact_change_after_verification_is_rejected(tmp_path):
    analysis, store = build(tmp_path)
    book = cache_book(store)
    frozen_checksums = store.artifact_checksums(book)

    class RacingLibrary:
        def get_embedding(self, identifier, *, verify):
            assert verify
            np.save(store.root / "books" / book / "vectors.npy", np.asarray([[0, 1, 0], [1, 0, 0], [0, 0, 1]], dtype=np.float32))
            return {"embedding_id": identifier, "book_ids": [book], "members": [{"book_id": book, "artifact_sha256": frozen_checksums}]}

    analysis.library = RacingLibrary()
    with pytest.raises(WispError) as error:
        analysis.run(request([book], embedding_id="embedding-" + "a" * 32))
    assert error.value.code == "analysis_collection_artifact_changed"
    assert analysis.experiments.list() == []


def test_neighbor_post_load_hash_check_rejects_racing_vector_replacement(tmp_path, monkeypatch):
    analysis, store = build(tmp_path)
    book = cache_book(store)
    experiment = analysis.run(request([book]))
    load = store.load

    def changing_load(identifier):
        np.save(store.root / "books" / identifier / "vectors.npy", np.asarray([[0, 1, 0], [1, 0, 0], [0, 0, 1]], dtype=np.float32))
        return load(identifier)

    monkeypatch.setattr(store, "load", changing_load)
    result = analysis.neighbors(experiment["experiment_id"], experiment["passages"][0]["passage_id"])
    assert result["available"] is False
    assert "changed while" in result["reason"]
    assert list(analysis.experiments.root.glob("neighbors-*.json")) == []


@pytest.mark.parametrize("change", ["payload-version", "payload-id", "boolean-envelope-version"])
def test_checksum_valid_copied_or_unsupported_experiment_payload_is_rejected(tmp_path, change):
    analysis, store = build(tmp_path)
    experiment = analysis.run(request([cache_book(store)]))
    path = analysis.experiments.root / (experiment["experiment_id"] + ".json")
    envelope = json.loads(path.read_text(encoding="utf-8"))
    if change == "payload-version":
        envelope["payload"]["schema_version"] = 2
    elif change == "payload-id":
        envelope["payload"]["experiment_id"] = "experiment-" + "b" * 32
    else:
        envelope["schema_version"] = True
    envelope["sha256"] = digest(envelope["payload"])
    path.write_text(json.dumps(envelope), encoding="utf-8")
    with pytest.raises(WispError) as error:
        analysis.experiments.get(experiment["experiment_id"])
    assert error.value.code in ("experiment_version", "experiment_corrupt")


def test_empty_projection_cache_and_checksum_valid_foreign_context_vector(tmp_path):
    analysis, store = build(tmp_path)
    key = "projection-" + "b" * 64
    projection = pca_projection(np.empty((0, 3), dtype=np.float32), [], seed=0, cache_key=key)
    analysis.experiments.put_document(key, projection)
    assert analysis.experiments.get_document(key)["coordinates"] == []
    book = cache_book(store)
    experiment = analysis.run(request([book]))
    pid = experiment["passages"][0]["passage_id"]
    analysis.context(experiment["experiment_id"], pid, {})
    vector_path = next(analysis.experiments.root.glob("contextvector-*.json"))
    envelope = json.loads(vector_path.read_text(encoding="utf-8"))
    envelope["payload"]["text_sha256"] = "0" * 64
    envelope["sha256"] = digest(envelope["payload"])
    vector_path.write_text(json.dumps(envelope), encoding="utf-8")
    with pytest.raises(WispError) as error:
        analysis.context(experiment["experiment_id"], pid, {"query_index": 1})
    assert error.value.code == "analysis_context_cache_changed"


def test_accepted_cancellation_cannot_be_overwritten_by_completion(tmp_path):
    analysis, store = build(tmp_path)
    service = AnalysisService(analysis.engine, store)
    started, release, attempted = threading.Event(), threading.Event(), threading.Event()
    cancel_threads = []

    def work(check, progress):
        started.set()
        assert release.wait(2)
        return {"result": "invented"}

    job = service._submit("test", {}, work)
    assert started.wait(1)
    real_event = service._jobs[job["job_id"]]["_cancel"]

    def cancel_while_final_check_runs():
        def cancel():
            attempted.set()
            service.cancel(job["job_id"])
        thread = threading.Thread(target=cancel)
        cancel_threads.append(thread)
        thread.start()
        assert attempted.wait(1)
        # Under the terminal-transition lock the cancellation must wait; outside
        # it (the previous bug), it can be accepted then overwritten by completion.
        threading.Event().wait(.05)
        return False

    real_event.is_set = cancel_while_final_check_runs
    release.set()
    result = wait_job(service, job["job_id"])
    for thread in cancel_threads:
        thread.join(timeout=1)
    result = service.get_job(job["job_id"])
    assert not (result["status"] == "completed" and result.get("cancel_requested"))
    service.close()
    with pytest.raises(WispError) as error:
        service.submit(request(["book-" + "a" * 24]))
    assert error.value.code == "analysis_service_closed"


@pytest.mark.parametrize("settings", [
    {"query_x": {}}, {"query_x": True}, {"query_y": 2}, {"model_index": -1}, {"dimension": 4},
    {"filter_value": {}}, {"column_offset": -1}, {"sort_by_rank": 1}, {"camera": []},
    {"camera": {"pan": ["bad", {}]}}, {"camera": {"zoom": 9}}, {"camera": {"yaw": True}},
    {"camera": {"unsupported": 4}}, {"view": ["compass"]}, {"unsupported": "setting"},
])
def test_saved_view_settings_reject_unsafe_client_casts(tmp_path, settings):
    analysis, store = build(tmp_path)
    experiment = analysis.run(request([cache_book(store)]))
    with pytest.raises(WispError) as error:
        analysis.experiments.save(experiment["experiment_id"], "Invalid view", view_settings=settings)
    assert error.value.code == "invalid_experiment_view"
    assert error.value.status_code == 422


def test_named_save_reuses_exact_context_and_neighbors_without_provider_or_vectors(tmp_path):
    analysis, store = build(tmp_path)
    book = cache_book(store)
    experiment = analysis.run(request([book]))
    pid = experiment["passages"][0]["passage_id"]
    context = analysis.context(experiment["experiment_id"], pid, {"query_index": 1})
    neighbors = analysis.neighbors(experiment["experiment_id"], pid, dimensions=3)
    saved = analysis.experiments.save(experiment["experiment_id"], "Named source moment", selected_passage_ids=[pid])
    assert saved["origin_experiment_id"] == experiment["experiment_id"]
    (store.root / "books" / book / "vectors.npy").unlink()
    analysis.engine.embedder.model_identity = lambda: (_ for _ in ()).throw(WispError("offline", "Offline"))
    analysis.engine._sentence_model_identity = lambda: (_ for _ in ()).throw(WispError("offline", "Offline"))
    reopened_context = analysis.context(saved["experiment_id"], pid, {"query_index": 1})
    reopened_neighbors = analysis.neighbors(saved["experiment_id"], pid, dimensions=3)
    assert reopened_context["cached"] and reopened_neighbors["cached"]
    assert reopened_context["versions"] == context["versions"]
    assert reopened_context["inherited_context_id"] == context["context_id"]
    assert reopened_context["experiment_id"] == saved["experiment_id"]
    assert reopened_context["context_id"] != context["context_id"]
    assert reopened_neighbors["original_neighbors"] == neighbors["original_neighbors"]
    assert reopened_neighbors["inherited_neighbor_cache_key"] == neighbors["cache_key"]
    assert analysis.context(saved["experiment_id"], pid, {"query_index": 1})["cached"]


def test_origin_cache_reuse_rejects_changed_scientific_evidence(tmp_path):
    analysis, store = build(tmp_path)
    experiment = analysis.run(request([cache_book(store)]))
    pid = experiment["passages"][0]["passage_id"]
    analysis.neighbors(experiment["experiment_id"], pid)
    saved = analysis.experiments.save(experiment["experiment_id"], "Named reading")
    path = analysis.experiments.root / (saved["experiment_id"] + ".json")
    envelope = json.loads(path.read_text(encoding="utf-8"))
    envelope["payload"]["evidence"]["runs"][0]["scores"][0][0] = -.5
    envelope["sha256"] = digest(envelope["payload"])
    path.write_text(json.dumps(envelope), encoding="utf-8")
    with pytest.raises(WispError) as error:
        analysis.neighbors(saved["experiment_id"], pid)
    assert error.value.code == "analysis_origin_mismatch"


def test_corrupt_sibling_pin_does_not_block_intact_experiment(tmp_path):
    analysis, store = build(tmp_path)
    experiment = analysis.run(request([cache_book(store)]))
    unrelated_figure = analysis.experiments.root / ("figure-" + "b" * 32 + ".json")
    unrelated_pin = analysis.experiments.root / ("pin-" + "b" * 32 + ".json")
    unrelated_figure.write_text("broken", encoding="utf-8")
    unrelated_pin.write_text("broken", encoding="utf-8")
    reopened = analysis.experiments.get(experiment["experiment_id"])
    assert reopened["experiment_sha256"] == experiment["experiment_sha256"]
    assert unrelated_figure.exists() and unrelated_pin.exists()
    with pytest.raises(WispError):
        analysis.experiments.get_figure(unrelated_figure.stem)


def test_corrupt_pin_summary_falls_back_to_verified_owned_figure(tmp_path):
    analysis, store = build(tmp_path)
    experiment = analysis.run(request([cache_book(store)]))
    service = AnalysisService(analysis.engine, store)
    figure = service.pin_figure(experiment["experiment_id"], {"kind": "compass"})
    pin_path = analysis.experiments.root / (figure["figure_id"].replace("figure-", "pin-") + ".json")
    pin_path.write_text("broken summary", encoding="utf-8")
    reopened = analysis.experiments.get(experiment["experiment_id"])
    assert reopened["figures"][0]["figure_id"] == figure["figure_id"]
    assert pin_path.read_text(encoding="utf-8") == "broken summary"
    assert service.experiments.get_figure(figure["figure_id"])["figure_id"] == figure["figure_id"]
