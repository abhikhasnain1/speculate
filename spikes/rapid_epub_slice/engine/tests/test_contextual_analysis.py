"""Context tools inherit exact frozen map evidence, never the writing selection."""
import pytest

from wisp_slice.analysis import validate_request
from wisp_slice.analysis_service import AnalysisService
from wisp_slice.errors import WispError
from .test_analysis import OtherModel, build, cache_book, request


def test_context_tool_uses_frozen_collection_after_live_collection_disappears(tmp_path):
    analysis, store = build(tmp_path)
    book = cache_book(store)
    collection_id = "embedding-" + "a" * 32
    class Library:
        def get_embedding(self, identifier, *, verify):
            return {"embedding_id": identifier, "name": "Frozen selection", "manifest_sha256": "a" * 64,
                    "book_ids": [book], "members": [{"book_id": book, "artifact_sha256": store.artifact_checksums(book),
                    "title": "Title captured when preparing the map", "metadata_revision": 4}]}
    analysis.library = Library()
    source = analysis.prepare_map({"book_ids": [book], "embedding_id": collection_id})
    original = analysis.map_points(source["experiment_id"])
    analysis.library.get_embedding = lambda *_a, **_k: (_ for _ in ()).throw(AssertionError("Do not reread a live collection"))
    result = analysis.run(request([book], source_experiment_id=source["experiment_id"], embedding_id=collection_id))
    assert result["source_exploration"]["map_id"] == source["map_id"]
    assert result["source_exploration"]["corpus_id"] == source["corpus_id"]
    assert result["runs"][0]["books"][0]["title"] == "Title captured when preparing the map"
    assert result["runs"][0]["collection"]["embedding_id"] == collection_id
    assert analysis.map_points(source["experiment_id"]) == original
    with pytest.raises(WispError) as exc:
        analysis.run(request([book], source_experiment_id=source["experiment_id"], embedding_id="embedding-" + "b" * 32))
    assert exc.value.code == "analysis_source_mismatch"


def test_context_request_and_job_fingerprint_refuse_different_or_changed_indexes(tmp_path, monkeypatch):
    analysis, store = build(tmp_path)
    book = cache_book(store)
    other = cache_book(store, key="other", source="other")
    source = analysis.prepare_map({"book_ids": [book]})
    settings = request([book], source_experiment_id=source["experiment_id"])
    worker = AnalysisService(analysis.engine, store)
    fingerprint = worker._fingerprint("analysis", settings)
    assert fingerprint["source_exploration"]["experiment_sha256"] == source["experiment_sha256"]
    with pytest.raises(WispError) as exc:
        analysis.run({**settings, "book_ids": [other]})
    assert exc.value.code == "analysis_source_mismatch"
    with pytest.raises(WispError) as exc:
        worker._fingerprint("analysis", {**settings, "book_ids": [other]})
    assert exc.value.code == "analysis_source_mismatch"
    monkeypatch.setattr(store, "artifact_checksums", lambda _: {})
    with pytest.raises(WispError) as exc:
        worker._fingerprint("analysis", settings)
    assert exc.value.code == "analysis_index_changed"
    with pytest.raises(WispError) as exc:
        analysis.run(settings)
    assert exc.value.code == "analysis_index_changed"
    for invalid in ([], "experiment-invalid", "../experiment-" + "a" * 32):
        with pytest.raises(WispError) as exc:
            validate_request({**settings, "source_experiment_id": invalid})
        assert exc.value.code == "invalid_source_experiment"


def test_context_model_comparison_requires_same_exact_source_passages(tmp_path):
    analysis, store = build(tmp_path)
    first = cache_book(store)
    source = analysis.prepare_map({"book_ids": [first]})
    provider = OtherModel()
    analysis.engine.model_providers["other"] = provider
    model = {"name": provider.model_name, "identity": provider.model_identity(), "dimension": provider.dimension,
             "configuration": provider.configuration()}
    second = cache_book(store, key="second-model", model=model)
    result = analysis.run(request([first], source_experiment_id=source["experiment_id"], comparison_book_ids=[second]))
    assert result["disagreement"]["available"] and result["disagreement"]["matched_passage_count"] == 3
    different = cache_book(store, key="foreign-source", source="different-book", model=model)
    with pytest.raises(WispError) as exc:
        analysis.run(request([first], source_experiment_id=source["experiment_id"], comparison_book_ids=[different]))
    assert exc.value.code == "analysis_comparison_mismatch"


def test_context_final_publication_rechecks_frozen_indexes(tmp_path, monkeypatch):
    analysis, store = build(tmp_path)
    first = cache_book(store)
    source = analysis.prepare_map({"book_ids": [first]})
    original = analysis.experiments.list()
    checksums = store.artifact_checksums
    changed = False
    def progress(stage, *_):
        nonlocal changed
        if stage.startswith("scoring"):
            changed = True
    monkeypatch.setattr(store, "artifact_checksums", lambda book: {} if changed else checksums(book))
    with pytest.raises(WispError) as exc:
        analysis.run(request([first], source_experiment_id=source["experiment_id"]), progress=progress)
    assert exc.value.code == "analysis_index_changed"
    assert analysis.experiments.list() == original
