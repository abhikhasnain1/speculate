"""Complete synthetic maps and numerical contracts; no Ollama/private corpus."""
from copy import deepcopy
import hashlib
import io
import json
import zipfile

import numpy as np
import pytest

from wisp_slice.arithmetic import combine_vectors, parse_expression, query_definition
from wisp_slice.errors import WispError
from wisp_slice.exploration import full_projection, project_vectors

from .test_analysis import build, cache_book, request


def test_parser_preserves_quotes_hyphens_and_normalizes_only_operators():
    assert parse_expression('"science − fiction" + 0.8 × gorilla - 2e-1 * Philippines') == [
        {"text": "science − fiction", "coefficient": 1}, {"text": "gorilla", "coefficient": .8},
        {"text": "Philippines", "coefficient": -.2}]
    assert parse_expression('sci-fi - "C++"')[0]["text"] == "sci-fi"
    assert parse_expression('-2 * red + blue')[0]["coefficient"] == -2
    assert query_definition({"mode": "text", "text": "red + blue"})["operands"] == [{"text": "red + blue", "coefficient": 1}]


@pytest.mark.parametrize("text", ["", "red +", "red + + blue", '"unterminated', "red / blue", "(red)",
                                  "float('inf') * red", "1e999 * red", "red blue", '"red" "blue"',
                                  " + ".join(["red"] * 13)])
def test_parser_refuses_unsupported_grammar(text):
    with pytest.raises(WispError):
        parse_expression(text)


def test_arithmetic_full_space_and_scale_relative_zero_check():
    rows = np.asarray([[1, 0, 0], [0, 1, 0]], dtype=float)
    raw, search = combine_vectors(rows, [2, -3])
    assert raw == pytest.approx([2, -3, 0])
    assert search == pytest.approx(raw / np.linalg.norm(raw))
    tiny_raw, tiny_search = combine_vectors(rows, [2e-200, -3e-200])
    assert np.array_equal(tiny_search, search)
    assert np.isfinite(tiny_raw).all()
    with pytest.raises(WispError, match="cancel"):
        combine_vectors(np.asarray([[1, 0], [1, 0]]), [1, -1])
    with pytest.raises(WispError):
        combine_vectors(rows, [0, 0])


def test_pca_transform_centering_arithmetic_and_degenerate_padding():
    rows = np.asarray([[1, 0, 0], [0, 1, 0], [.6, .8, 0]], dtype=np.float32)
    projection = full_projection(rows, ["a", "b", "c"], seed=0, cache_key="projection-" + "a" * 32)
    assert project_vectors(rows, projection) == pytest.approx(np.asarray(projection["coordinates"]))
    origin = project_vectors(np.zeros((1, 3)), projection)[0]
    points = project_vectors(rows[:2], projection)
    for weights in ([1, 1], [1, -1], [.2, -.7]):
        raw = np.asarray(weights) @ rows[:2]
        expected = np.asarray(weights) @ points + (1 - sum(weights)) * origin
        assert project_vectors(raw[None, :], projection)[0] == pytest.approx(expected)
    single = full_projection(rows[:1], ["a"], seed=0, cache_key="projection-" + "b" * 32)
    assert single["active_components"] == 0
    assert single["coordinates"] == [[0, 0, 0]]
    assert single["basis"] == [[0, 0, 0]] * 3


def test_complete_map_over_old_cap_pages_offline_reopen_and_stable_id(tmp_path):
    analysis, store = build(tmp_path)
    count = 2107
    vectors = np.random.default_rng(5).normal(size=(count, 3)).astype(np.float32)
    book = cache_book(store, texts=[f"Invented passage {i}." for i in range(count)], vectors=vectors)
    analysis.engine.provider_for_model = lambda _: (_ for _ in ()).throw(AssertionError("Map preparation must not encode"))
    manifest = analysis.prepare_map({"book_ids": [book]})
    assert manifest["queries"] == [] and manifest["point_count"] == count
    assert manifest["map_projection"]["fit_count"] == 384
    points, offset = [], 0
    while offset is not None:
        page = analysis.map_points(manifest["experiment_id"], offset=offset)
        assert len(page["points"]) <= 1000
        points.extend(page["points"])
        offset = page["next_offset"]
    assert len({p["passage_id"] for p in points}) == count
    assert points[-1]["preview"] == f"Invented passage {count - 1}."
    assert analysis.prepare_map({"book_ids": [book]})["experiment_id"] == manifest["experiment_id"]
    assert analysis.experiments.list()[0]["passage_count"] == count
    renamed = analysis.experiments.save(manifest["experiment_id"], "No query", view_settings={"query_x": 0, "view": "constellation"})
    assert renamed["queries"] == []
    assert analysis.map_points(renamed["experiment_id"], offset=2000)["total"] == count


def test_preview_cached_operands_offline_weight_changes_save_and_neighbors(tmp_path):
    analysis, store = build(tmp_path)
    book = cache_book(store)
    manifest = analysis.prepare_map({"book_ids": [book]})
    before = analysis.map_points(manifest["experiment_id"])
    calls = []
    original = analysis.engine.embedder.embed_query
    analysis.engine.embedder.embed_query = lambda text: (calls.append(text), original(text))[1]
    first = analysis.preview_query(manifest["experiment_id"], {"mode": "arithmetic", "text": "red + blue", "top_k": 3})
    assert calls == ["red", "blue"]
    analysis.engine.provider_for_model = lambda _: (_ for _ in ()).throw(WispError("offline", "Offline"))
    second = analysis.preview_query(manifest["experiment_id"], {"mode": "arithmetic", "text": "red + blue", "coefficients": [1, -2], "top_k": 3})
    assert calls == ["red", "blue"]
    assert second["query"]["operands"][1]["coefficient"] == -2
    assert analysis.map_points(manifest["experiment_id"]) == before
    with pytest.raises(WispError, match="near-zero"):
        analysis.preview_query(manifest["experiment_id"], {"mode": "arithmetic", "text": "red - red"})
    saved = analysis.save_preview(manifest["experiment_id"], first["preview_id"])
    assert saved["query"]["operands"][1]["coefficient"] == 1
    assert saved["map_id"] == manifest["map_id"]
    assert analysis.save_preview(manifest["experiment_id"], first["preview_id"])["experiment_id"] == saved["experiment_id"]
    pid = before["points"][0]["passage_id"]
    assert analysis.passage(saved["experiment_id"], pid)["measures"][0]["scores"] == pytest.approx([2 ** -.5])
    neighbors = analysis.neighbors(manifest["experiment_id"], pid)
    assert neighbors["available"] and neighbors["projected_neighbors"]
    assert "Complete" in neighbors["projection_scope"]


def test_preview_cannot_save_against_different_map_or_model(tmp_path):
    analysis, store = build(tmp_path)
    book = cache_book(store)
    one = analysis.prepare_map({"book_ids": [book], "seed": 1})
    two = analysis.prepare_map({"book_ids": [book], "seed": 2})
    preview = analysis.preview_query(one["experiment_id"], {"text": "red"})
    with pytest.raises(WispError, match="different exploration"):
        analysis.save_preview(two["experiment_id"], preview["preview_id"])
    analysis.engine.embedder.model_identity = lambda: "changed-model"
    with pytest.raises(WispError):
        analysis.preview_query(one["experiment_id"], {"text": "uncached"})


def test_canceled_preparation_retains_old_map_and_verified_checkpoint(tmp_path, monkeypatch):
    analysis, store = build(tmp_path)
    book = cache_book(store)
    old = analysis.prepare_map({"book_ids": [book]})
    canceled = False
    original = analysis.experiments.put_document
    def put(identifier, payload):
        nonlocal canceled
        result = original(identifier, payload)
        if identifier.startswith("projection-"):
            canceled = True
        return result
    monkeypatch.setattr(analysis.experiments, "put_document", put)
    def check():
        if canceled:
            raise WispError("canceled", "Canceled")
    with pytest.raises(WispError, match="Canceled"):
        analysis.prepare_map({"book_ids": [book], "seed": 1}, check=check)
    assert analysis.experiments.list()[0]["experiment_id"] == old["experiment_id"]
    monkeypatch.setattr("wisp_slice.exploration.full_projection", lambda *_a, **_k: (_ for _ in ()).throw(AssertionError("reuse completed projection")))
    recovered = analysis.prepare_map({"book_ids": [book], "seed": 1})
    assert recovered["map_id"] != old["map_id"]
    assert len(analysis.map_points(old["experiment_id"])["points"]) == 3


def test_export_numeric_roundtrip_shortlist_and_corruption_refusal(tmp_path):
    analysis, store = build(tmp_path)
    manifest = analysis.prepare_map({"book_ids": [cache_book(store)]})
    preview = analysis.preview_query(manifest["experiment_id"], {"mode": "arithmetic", "text": "2 * red - blue", "top_k": 3})
    saved = analysis.save_preview(manifest["experiment_id"], preview["preview_id"])
    shortlist = {"project_id": "synthetic", "revision": 1, "bookmarks": []}
    receipt = analysis.export_exploration(saved["experiment_id"], shortlist=shortlist)
    path = analysis.export_artifact(receipt["export_id"])
    with zipfile.ZipFile(path) as bundle:
        meta = json.loads(bundle.read("manifest.json"))
        assert meta["query_present"] and meta["shortlist_present"]
        for name, expected in meta["files"].items():
            raw = bundle.read(name)
            assert hashlib.sha256(raw).hexdigest() == expected["sha256"]
            assert len(raw) == expected["size_bytes"]
        load = lambda name: np.load(io.BytesIO(bundle.read(name + ".npy")), allow_pickle=False)
        vectors, search, scores = load("passage_vectors"), load("search_vector"), load("scores")
        assert vectors.dtype == np.float32
        assert vectors @ search == pytest.approx(scores)
        assert (vectors.astype(float) - load("pca_mean")) @ load("pca_basis").T == pytest.approx(load("coordinates"))
        rows = [json.loads(row) for row in bundle.read("passages.jsonl").splitlines()]
        assert [row["passage_id"] for row in rows] == meta["row_ids"]
        assert str(tmp_path) not in bundle.read("manifest.json").decode()
    assert analysis.export_exploration(saved["experiment_id"], shortlist=shortlist) == receipt
    browse = analysis.export_exploration(manifest["experiment_id"])
    with zipfile.ZipFile(analysis.export_artifact(browse["export_id"])) as bundle:
        assert not json.loads(bundle.read("manifest.json"))["query_present"]
        assert "search_vector.npy" not in bundle.namelist()
    path.write_bytes(path.read_bytes() + b"changed")
    with pytest.raises(WispError, match="checksum"):
        analysis.export_artifact(receipt["export_id"])


def test_frozen_reader_and_map_survive_missing_vectors_export_refuses(tmp_path):
    analysis, store = build(tmp_path)
    book = cache_book(store)
    manifest = analysis.prepare_map({"book_ids": [book]})
    pid = analysis.map_points(manifest["experiment_id"])["points"][1]["passage_id"]
    (store.root / "books" / book / "vectors.npy").unlink()
    assert analysis.read_surrounding(manifest["experiment_id"], pid)["requires_model"] is False
    assert analysis.map_points(manifest["experiment_id"])["total"] == 3
    with pytest.raises(WispError):
        analysis.export_exploration(manifest["experiment_id"])


def test_legacy_sampled_experiment_unchanged_and_query_is_optional_only_for_maps(tmp_path):
    analysis, store = build(tmp_path)
    book = cache_book(store)
    legacy = analysis.run(request([book], point_limit=1))
    frozen = deepcopy(analysis.experiments.get_document(legacy["experiment_id"]))
    analysis.prepare_map({"book_ids": [book]})
    assert analysis.experiments.get_document(legacy["experiment_id"]) == frozen
    assert len(legacy["passages"]) == 1
    with pytest.raises(WispError):
        analysis.run({"book_ids": [book], "queries": []})


def test_coefficients_reject_bool_infinity_and_numeric_overflow():
    for weight in (True, float("inf"), float("nan"), 10 ** 400):
        with pytest.raises(WispError):
            query_definition({"mode": "arithmetic", "text": "red", "coefficients": [weight]})


def test_coincident_points_preserve_all_independent_passage_ids(tmp_path):
    analysis, store = build(tmp_path)
    book = cache_book(store, vectors=[[1, 0, 0]] * 3)
    manifest = analysis.prepare_map({"book_ids": [book]})
    points = analysis.map_points(manifest["experiment_id"])["points"]
    assert len({p["passage_id"] for p in points}) == 3
    assert [p["coordinates"] for p in points] == [[0, 0, 0]] * 3
    assert len({analysis.passage(manifest["experiment_id"], p["passage_id"])["text"] for p in points}) == 3


def test_exact_source_reader_uses_frozen_extraction_and_rejects_mismatch(tmp_path):
    analysis, store = build(tmp_path)
    book = cache_book(store)
    cached = store.load(book)
    cached.paragraphs[0]["source"].update(format="txt", extraction_id="extraction-synthetic", source_char_start=5000)
    store.save(book, cached.metadata, cached.paragraphs, cached.vectors)
    manifest = analysis.prepare_map({"book_ids": [book]})
    pid = analysis.map_points(manifest["experiment_id"])["points"][0]["passage_id"]
    seen = []
    class Reader:
        def read_source(self, source_id, extraction_id, **paging):
            seen.append((source_id, extraction_id, paging))
            return {"source_id": source_id, "extraction_id": extraction_id, "content_sha256": cached.metadata["content_sha256"],
                    "text": "Retained surrounding source.", "offset": paging["offset"], "next_offset": None}
    analysis.library = Reader()
    result = analysis.read_surrounding(manifest["experiment_id"], pid)
    assert result["source_context"]["text"] == "Retained surrounding source."
    assert seen[0][1:] == ("extraction-synthetic", {"offset": 1000, "limit": 12000})
    analysis.library.read_source = lambda *_a, **_k: {"source_id": "wrong", "extraction_id": "wrong"}
    with pytest.raises(WispError, match="source revision"):
        analysis.read_surrounding(manifest["experiment_id"], pid)


def test_export_recovers_completed_bytes_without_receipt_and_no_partial_on_cancel(tmp_path, monkeypatch):
    analysis, store = build(tmp_path)
    manifest = analysis.prepare_map({"book_ids": [cache_book(store)]})
    def cancel():
        raise WispError("canceled", "Canceled")
    with pytest.raises(WispError):
        analysis.export_exploration(manifest["experiment_id"], check=cancel)
    assert not list(analysis.experiments.root.glob("exports/*.zip"))
    original = analysis.experiments.put_document
    def interrupt_receipt(identifier, payload):
        if identifier.startswith("export-"):
            raise WispError("interrupted", "Interrupted before receipt")
        return original(identifier, payload)
    monkeypatch.setattr(analysis.experiments, "put_document", interrupt_receipt)
    with pytest.raises(WispError, match="Interrupted"):
        analysis.export_exploration(manifest["experiment_id"])
    assert len(list(analysis.experiments.root.glob("exports/*.zip"))) == 1
    monkeypatch.setattr(analysis.experiments, "put_document", original)
    receipt = analysis.export_exploration(manifest["experiment_id"])
    assert analysis.export_artifact(receipt["export_id"]).is_file()
    assert not list(analysis.experiments.root.glob("exports/*.partial"))


def test_chained_saved_queries_keep_original_browse_base_and_exact_parent(tmp_path):
    analysis, store = build(tmp_path)
    base = analysis.prepare_map({"book_ids": [cache_book(store)]})
    first_preview = analysis.preview_query(base["experiment_id"], {"text": "red"})
    first = analysis.save_preview(base["experiment_id"], first_preview["preview_id"])
    second_preview = analysis.preview_query(first["experiment_id"], {"text": "blue"})
    second = analysis.save_preview(first["experiment_id"], second_preview["preview_id"])
    assert second["base_experiment_id"] == base["experiment_id"]
    assert second["parent_experiment_id"] == first["experiment_id"]
    assert analysis.experiments.get(second["base_experiment_id"])["queries"] == []
    browse_export = analysis.export_exploration(second["base_experiment_id"])
    with zipfile.ZipFile(analysis.export_artifact(browse_export["export_id"])) as bundle:
        assert json.loads(bundle.read("manifest.json"))["query_present"] is False


@pytest.mark.parametrize("stage", ["before_publication", "during_publication"])
def test_changed_index_at_map_publication_never_returns_success(tmp_path, monkeypatch, stage):
    analysis, store = build(tmp_path)
    book = cache_book(store)
    old = analysis.prepare_map({"book_ids": [book]})
    def mutate():
        cached = store.load(book)
        store.save(book, cached.metadata, cached.paragraphs, cached.vectors[::-1])
    def progress(name, *_):
        if name == "saving complete map" and stage == "before_publication":
            mutate()
    original = analysis.experiments.put_document
    def publish(identifier, payload):
        result = original(identifier, payload)
        if identifier.startswith("experiment-") and stage == "during_publication":
            mutate()
        return result
    monkeypatch.setattr(analysis.experiments, "put_document", publish)
    with pytest.raises(WispError, match="activated"):
        analysis.prepare_map({"book_ids": [book], "seed": 2}, progress=progress)
    assert analysis.map_points(old["experiment_id"])["total"] == 3
