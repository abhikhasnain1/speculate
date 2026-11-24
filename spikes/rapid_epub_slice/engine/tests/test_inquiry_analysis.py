"""Composition/lens evidence uses invented texts, vectors, and temporary stores."""
from copy import deepcopy
import hashlib
import json
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pytest

from wisp_slice.embeddings import NOMIC_PROFILE
from wisp_slice.errors import WispError
from wisp_slice.inquiry_analysis import InquiryAnalysis, MAX_PROBE_CHARACTERS, lens_coordinates
from .test_analysis import build, cache_book


def setup(tmp_path, **kwargs):
    analysis, store = build(tmp_path)
    book = cache_book(store, **kwargs)
    manifest = analysis.prepare_map({"book_ids": [book]})
    return InquiryAnalysis(analysis), analysis, store, manifest


def test_exact_probe_text_versions_full_space_and_fixed_pca(tmp_path):
    inquiry, analysis, _, manifest = setup(tmp_path)
    exp = manifest["experiment_id"]
    original_points = analysis.map_points(exp)
    request = {"text": "  red\n\n", "version_label": "First draft", "input_role": "draft", "top_k": 1}
    calls = []
    original = analysis.engine.embedder.embed_query
    analysis.engine.embedder.embed_query = lambda text: (calls.append(text), original(text))[1]
    before = inquiry.create_probe(exp, request)
    request["text"] = "mutated input"
    assert before["text"] == "  red\n\n" and calls == ["  red\n\n"]
    assert before["text_sha256"] == hashlib.sha256(before["text"].encode()).hexdigest()
    assert before["encoder_role"] == "query" and before["encoder"]["configuration"]["truncate"] is False
    assert before["input_role"] == "draft" and before["text_was_truncated"] is False
    assert "evidence" not in before and before["results"][0]["score"] == pytest.approx(1)
    after = inquiry.create_probe(exp, {"text": "blue", "version_label": "Second draft", "top_k": 1})
    comparison = inquiry.compare(exp, {"before_probe_id": before["probe_id"], "after_probe_id": after["probe_id"]})
    assert comparison["counts"] == {"retained": 0, "gained": 1, "lost": 1}
    assert comparison["lost"][0]["before_score"] == 1
    assert comparison["lost"][0]["after_score"] == 0
    assert comparison["lost"][0]["after_selected"] is False
    assert comparison["markers"]["before"] == before["markers"]["search"]
    assert comparison["before"]["input_role"] == "draft"
    assert analysis.map_points(exp) == original_points
    # Caller mutation cannot rewrite a published immutable record.
    before["results"].clear()
    assert inquiry.get_probe(before["probe_id"])["results"]


def test_probe_rejects_length_scope_and_incompatible_model(tmp_path):
    inquiry, analysis, _, manifest = setup(tmp_path)
    exp = manifest["experiment_id"]
    with pytest.raises(WispError) as exc:
        inquiry.create_probe(exp, {"text": "x" * (MAX_PROBE_CHARACTERS + 1)})
    assert exc.value.code == "inquiry_text_too_long"
    a = inquiry.create_probe(exp, {"text": "red", "top_k": 1})
    b = inquiry.create_probe(exp, {"text": "blue", "top_k": 2})
    with pytest.raises(WispError) as exc:
        inquiry.compare(exp, {"before_probe_id": a["probe_id"], "after_probe_id": b["probe_id"]})
    assert exc.value.code == "inquiry_configuration_mismatch"
    other = analysis.prepare_map({"book_ids": manifest["settings"]["book_ids"], "seed": 9})
    with pytest.raises(WispError) as exc:
        inquiry.validate_record_for_experiment("probe", a["probe_id"], other["experiment_id"])
    assert exc.value.code == "inquiry_space_mismatch"
    # Live provider configuration may change even when model digest is stable.
    analysis.engine.provider_for_model = lambda _: analysis.engine.embedder
    analysis.engine.embedder.configuration = lambda: {**NOMIC_PROFILE.preparation(), "query_prefix": "changed: "}
    with pytest.raises(WispError) as exc:
        inquiry.create_probe(exp, {"text": "uncached new input"})
    assert exc.value.code == "model_identity_changed"


def test_encoder_mutation_during_embedding_is_not_published(tmp_path):
    inquiry, analysis, _, manifest = setup(tmp_path)
    provider = analysis.engine.embedder
    config = NOMIC_PROFILE.preparation()
    provider.configuration = lambda: deepcopy(config)
    def encode(_):
        config["query_prefix"] = "changed: "
        return [1, 0, 0]
    provider.embed_query = encode
    with pytest.raises(WispError) as exc:
        inquiry.create_probe(manifest["experiment_id"], {"text": "captured input"})
    assert exc.value.code == "model_identity_changed"
    assert list(inquiry.documents.root.glob("probe-*.json")) == []


def test_lens_literal_cosine_difference_normalizes_inputs_and_zero_pads():
    rows = [[2, 0, 0], [0, 5, 0], [0, 0, .2]]
    actual = lens_coordinates(rows, [[0, 4, 0]], [[3, 0, 0]])
    assert actual == pytest.approx(np.asarray([[1, 0, 0], [-1, 0, 0], [0, 0, 0]]))
    assert lens_coordinates([[1e-300, 0, 0], [1e300, 0, 0]], [[0, 4, 0]], [[3, 0, 0]]) == pytest.approx(np.asarray([[1, 0, 0], [1, 0, 0]]))
    with pytest.raises(WispError, match="zero vector"):
        lens_coordinates([[0, 0, 0]], [[0, 1, 0]], [[1, 0, 0]])
    with pytest.raises(WispError):
        lens_coordinates([[float("nan"), 0, 1]], [[0, 1, 0]], [[1, 0, 0]])


def test_complete_lens_pages_preserve_sources_scores_pca_and_offline_markers(tmp_path):
    count = 2013
    inquiry, analysis, _, manifest = setup(tmp_path, texts=[f"Invented source {i}." for i in range(count)],
        vectors=np.random.default_rng(7).normal(size=(count, 3)))
    exp = manifest["experiment_id"]
    pca = analysis.map_points(exp, offset=2000)
    query = analysis.preview_query(exp, {"text": "red + blue", "mode": "arithmetic"})
    probe = inquiry.create_probe(exp, {"text": "red"})
    lens = inquiry.create_lens(exp, {"name": "Color contrast", "axes": [{"negative": "blue", "positive": "red"}]})
    assert lens["projection_id"] != manifest["map_id"] and lens["base_map_id"] == manifest["map_id"]
    assert lens["display_coverage"] == "complete" and lens["point_count"] == count
    assert lens["display_scaling"] == "none" and lens["orthogonalized"] is False
    assert "evidence" not in lens and "coordinates" not in lens
    points, offset = [], 0
    while offset is not None:
        page = inquiry.lens_points(exp, lens["lens_id"], offset=offset)
        assert len(page["points"]) <= 1000
        points += page["points"]
        offset = page["next_offset"]
    assert len(points) == len({p["passage_id"] for p in points}) == count
    assert all(p["coordinates"][1:] == [0, 0] for p in points)
    assert points[-1]["source"] == pca["points"][-1]["source"]
    analysis.engine.provider_for_model = lambda _: (_ for _ in ()).throw(AssertionError("No live model for saved evidence"))
    markers = inquiry.markers(exp, lens["lens_id"], {"preview_id": query["preview_id"]})
    assert markers["markers"]["origin"] is None
    assert markers["markers"]["raw"] == pytest.approx(markers["markers"]["search"])
    assert inquiry.markers(exp, lens["lens_id"], {"probe_id": probe["probe_id"]})["markers"]["search"] == [1, 0, 0]
    assert analysis.preview_query(exp, {"text": "red + blue", "mode": "arithmetic"}) == query
    assert analysis.map_points(exp, offset=2000) == pca
    assert inquiry.get_lens(lens["lens_id"]) == lens


def test_degenerate_and_correlated_poles_warn_without_changing_axes(tmp_path):
    inquiry, _, _, manifest = setup(tmp_path)
    axes = [{"negative": "blue", "positive": "red"}, {"negative": "blue", "positive": "red"},
            {"negative": "red", "positive": "red"}]
    lens = inquiry.create_lens(manifest["experiment_id"], {"axes": axes})
    warnings = {w["code"] for w in lens["warnings"]}
    assert {"correlated_axes", "identical_poles", "weak_range"} <= warnings
    assert lens["axis_count"] == 3 and lens["axes"][0]["negative"] == "blue"
    points = inquiry.lens_points(manifest["experiment_id"], lens["lens_id"])["points"]
    assert all(p["coordinates"][0] == p["coordinates"][1] and p["coordinates"][2] == 0 for p in points)


def test_exact_cached_artifacts_and_evidence_reopen_without_indexes_or_model(tmp_path):
    inquiry, analysis, store, manifest = setup(tmp_path)
    exp = manifest["experiment_id"]
    request = {"text": "red", "top_k": 1}
    probe = inquiry.create_probe(exp, request)
    lens_request = {"axes": [{"negative": "blue", "positive": "red"}]}
    lens = inquiry.create_lens(exp, lens_request)
    comparison = inquiry.compare(exp, {"before_probe_id": probe["probe_id"], "after_probe_id": probe["probe_id"]})
    assert comparison["counts"] == {"retained": 1, "gained": 0, "lost": 0}
    store.artifact_checksums = lambda _: (_ for _ in ()).throw(AssertionError("Historical read must not need indexes"))
    analysis.engine.provider_for_model = lambda _: (_ for _ in ()).throw(AssertionError("Historical read must not need Ollama"))
    assert inquiry.create_probe(exp, request) == probe
    assert inquiry.create_lens(exp, lens_request) == lens
    assert inquiry.get_comparison(comparison["comparison_id"]) == comparison
    assert inquiry.list_records(exp, "probe")["probes"] == [probe]
    exported = inquiry.export_records(comparison_ids=[comparison["comparison_id"]], lens_ids=[lens["lens_id"]])
    assert set(exported) == {comparison["comparison_id"], lens["lens_id"], probe["probe_id"]}
    assert exported[lens["lens_id"]]["record"]["coordinates"]
    assert exported[probe["probe_id"]]["record"]["evidence"]["scores"] == [1, 0, 0]
    assert exported[probe["probe_id"]]["row_ids"] == [p["passage_id"] for p in analysis.map_points(exp)["points"]]
    assert inquiry.markers(exp, lens["lens_id"], {"comparison_id": comparison["comparison_id"]})["markers"] == {"before": [1, 0, 0], "after": [1, 0, 0]}


@pytest.mark.parametrize("method,payload", [("create_probe", {"text": "red"}),
    ("create_lens", {"axes": [{"negative": "blue", "positive": "red"}]})])
def test_index_change_during_work_prevents_publication(tmp_path, method, payload):
    inquiry, _, store, manifest = setup(tmp_path)
    original = store.artifact_checksums
    changed = False
    def progress(stage, *_):
        nonlocal changed
        if stage.startswith(("scoring", "projecting")):
            changed = True
    store.artifact_checksums = lambda book: {} if changed else original(book)
    with pytest.raises(WispError) as exc:
        getattr(inquiry, method)(manifest["experiment_id"], payload, progress=progress)
    assert exc.value.code == "analysis_index_changed"
    assert not list(inquiry.documents.root.glob(("probe" if method == "create_probe" else "lens") + "-*.json"))


def test_concurrent_identical_capture_is_one_immutable_record_and_corruption_rejected(tmp_path):
    inquiry, _, _, manifest = setup(tmp_path)
    with ThreadPoolExecutor(max_workers=2) as pool:
        records = list(pool.map(lambda _: inquiry.create_probe(manifest["experiment_id"], {"text": "red"}), range(2)))
    assert records[0] == records[1]
    assert len(list(inquiry.documents.root.glob("probe-*.json"))) == 1
    path = inquiry.documents._path(records[0]["probe_id"])
    envelope = json.loads(path.read_text())
    envelope["payload"]["text"] = "tampered"
    path.write_text(json.dumps(envelope))
    with pytest.raises(WispError) as exc:
        inquiry.get_probe(records[0]["probe_id"])
    assert exc.value.code == "experiment_corrupt"


def test_aggregate_export_bound_is_explicit_and_does_not_modify_evidence(tmp_path, monkeypatch):
    inquiry, _, _, manifest = setup(tmp_path)
    probe = inquiry.create_probe(manifest["experiment_id"], {"text": "red"})
    monkeypatch.setattr("wisp_slice.inquiry_analysis.MAX_EXPORT_EVIDENCE_BYTES", 64)
    with pytest.raises(WispError) as exc:
        inquiry.export_records(probe_ids=[probe["probe_id"]])
    assert exc.value.code == "inquiry_export_limit"
    assert inquiry.get_probe(probe["probe_id"]) == probe
