"""Invented numerical fixtures, never user corpus data or live model output."""
from copy import deepcopy
import io
import json
from types import SimpleNamespace

import pytest
from pypdf import PdfReader

from wisp_slice.errors import WispError
from wisp_slice.publishing import PAGE_SIZES, PublicationStore, render_publication
from wisp_slice.research_figures import freeze_figure, validate_figure
from wisp_slice.workspace import WorkspaceStore
from .test_publishing import _segmented_poem, _text_fill_colors, poem


def invented_experiment(count=12):
    passages = [{"passage_id": f"passage-{i:04d}", "book_id": "book-synthetic", "source_id": "source-synthetic",
                 "section_id": "section-1", "source_order": i, "paragraph_id": i,
                 "start": i * 10, "end": i * 10 + 9, "content_sha256": str(i).zfill(64),
                 "preview": "PRIVATE_PASSAGE_PREVIEW_NOT_FOR_PDF"} for i in range(count)]
    values = [round((i % 9) / 5 - .8, 5) for i in range(count)]
    return {"schema_version": 1, "experiment_id": "experiment-invented-proof", "experiment_sha256": "e" * 64,
            "settings": {"queries": ["the house remembers", "the occupants remember"], "retrieval_mode": "per_book", "top_k": 5, "seed": 42},
            "queries": [{"query_id": "query-0", "text": "the house remembers"}, {"query_id": "query-1", "text": "the occupants remember"}],
            "passages": passages, "collection": {"embedding_id": "embedding-test", "sha256": "a" * 64},
            "sampling": {"total_passages": count, "shown_passages": count, "label": "Invented numerical proof; not model findings."},
            "runs": [{"model": {"name": "invented-model-A", "identity": "test-A", "dimension": 3},
                      "book_ids": ["book-synthetic"], "passage_count": count,
                      "scores": [values, list(reversed(values))],
                      "ranks": [list(range(1, count + 1)), list(range(count, 0, -1))],
                      "projection": {"method": "pca", "dimensions": 3, "seed": 42, "cache_key": "test-projection",
                                     "coordinates": [[v, values[(i + 3) % count], values[(i + 6) % count]] for i, v in enumerate(values)]},
                      "ribbons": [{"book_id": "book-synthetic", "title": "Invented book", "query_index": 0, "total_count": count,
                                   "bins": [{"start_order": i, "end_order": i, "count": 1, "min": v, "mean": v, "max": v, "passage_id": passages[i]["passage_id"]} for i, v in enumerate(values)]}]},
                     {"model": {"name": "invented-model-B", "identity": "test-B", "dimension": 4}, "book_ids": ["book-synthetic"]}],
            "disagreement": {"available": True, "queries": [{"query_id": "query-0", "overlap_count": 2, "union_count": 8,
                "jaccard": .25, "overlap_at_k": .4, "items": [{"passage_id": passages[i]["passage_id"],
                "rank_a": i + 1 if i < 5 else None, "rank_b": 8 - i if i >= 3 else None, "shared": 3 <= i < 5} for i in range(min(count, 8))]}]}}


def figure_options():
    return [{"kind": kind, "caption": "Invented proof of frozen analytical settings.", "query_indices": [0, 1],
             "selected_passage_ids": ["passage-0002"]} for kind in ("compass", "heatmap", "ribbon", "constellation", "disagreement")]


def test_frozen_figures_deterministic_exact_and_independent_of_later_changes():
    experiment = invented_experiment()
    for options in figure_options():
        frozen = freeze_figure(experiment, options)
        assert frozen == freeze_figure(deepcopy(experiment), deepcopy(options))
        assert frozen["experiment_sha256"] == "e" * 64
        assert frozen["provenance"]["collection"]["sha256"] == "a" * 64
        changed = deepcopy(experiment)
        changed["settings"]["top_k"] = 3
        assert freeze_figure(changed, options)["figure_id"] != frozen["figure_id"]
        changed["passages"][0]["source_order"] = 99
        assert frozen["provenance"]["passages"][0]["source_order"] == 0
        assert "PRIVATE_PASSAGE" not in json.dumps(frozen)
        assert validate_figure(frozen) == frozen
        frozen["caption"] = "changed"
        with pytest.raises(WispError, match="integrity"):
            validate_figure(frozen)


def test_sample_membership_bound_and_missing_scores_are_truthful():
    experiment = invented_experiment(1200)
    experiment["runs"][0]["scores"][0][0] = None
    compass = freeze_figure(experiment, {"kind": "compass"})
    assert len(compass["data"]["points"]) == 511
    assert not any(p["passage_id"] == "passage-0000" for p in compass["data"]["points"])
    assert any("1200" in note and "512" in note for note in compass["notes"])
    heatmap = freeze_figure(experiment, {"kind": "heatmap"})
    assert len(heatmap["data"]["passage_ids"]) == 32
    assert heatmap["data"]["rows"][0]["values"][0] is None
    assert heatmap["data"]["passage_ids"][0] == "passage-0000"
    assert heatmap["data"]["passage_ids"][-1] == "passage-1199"


@pytest.mark.parametrize("invalid", [float("nan"), float("inf"), True, "0.1"])
def test_invalid_scores_refuse_frozen_figures(invalid):
    experiment = invented_experiment()
    experiment["runs"][0]["scores"][0][0] = invalid
    with pytest.raises(WispError) as caught:
        freeze_figure(experiment, {"kind": "compass"})
    assert caught.value.code == "invalid_research_figure"


def test_3d_figure_records_real_frozen_camera_transform():
    experiment = invented_experiment()
    flat = freeze_figure(experiment, {"kind": "constellation"})
    orbit = freeze_figure(experiment, {"kind": "constellation", "dimensions": 3, "yaw": 1.2, "pitch": .3})
    assert orbit["data"]["points"] != flat["data"]["points"]
    assert orbit["data"]["camera"] == {"dimensions": 3, "yaw": 1.2, "pitch": .3}
    assert orbit["data"]["projection"]["cache_key"] == "test-projection"


def test_print_subset_keeps_selected_identity_and_filter_dimming_is_fixed():
    experiment = invented_experiment(1200)
    experiment["passages"][1]["metadata"] = {"theme": "Remembering"}
    settings = {"color_field": "theme", "filter_field": "theme", "filter_value": "MEM", "camera": {"zoom": 2.5, "pan": [.2, -.4]}}
    frozen = freeze_figure(experiment, {"kind": "compass", "selected_passage_ids": ["passage-0001"], "settings": settings})
    selected = next(p for p in frozen["data"]["points"] if p["passage_id"] == "passage-0001")
    assert not selected["dimmed"]
    assert all(p["dimmed"] for p in frozen["data"]["points"] if p["passage_id"] != "passage-0001")
    assert frozen["settings"]["view"] == settings
    plain = freeze_figure(experiment, {"kind": "compass", "selected_passage_ids": ["passage-0001"]})
    assert [(p["x"], p["y"]) for p in frozen["data"]["points"]] == [(p["x"], p["y"]) for p in plain["data"]["points"]]


@pytest.mark.parametrize("size", PAGE_SIZES)
def test_research_edition_determinism_highlights_imposition_and_private_snapshot(tmp_path, size):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = _segmented_poem(workspace, "sun and moon", {0: ("star", 1), 2: ("moon", 0)})
    store = PublicationStore(workspace)
    figures = [freeze_figure(invented_experiment(), options) for options in figure_options()]
    zine = store.create(title="Research signal", page_size=size,
                        poems=[{"poem_id": saved["poem_id"], "revision": 1}], figures=figures)
    assert zine["template"] == "wisp-signal-research-v3"
    result = render_publication(zine)
    assert result == render_publication(store.get(zine["zine_id"]))
    reader_bytes, imposed_bytes, manifest = result
    reader, imposed = PdfReader(io.BytesIO(reader_bytes)), PdfReader(io.BytesIO(imposed_bytes))
    assert manifest["figures"] == figures
    assert manifest["poems"] == [saved]
    assert manifest["version"] == 2
    assert len(reader.pages) % 4 == 0
    assert len(imposed.pages) * 2 == len(reader.pages)
    text = "\n".join(page.extract_text() for page in reader.pages)
    for title in ("Two-query compass", "Query variation heatmap", "Book relevance ribbon", "Passage constellation", "Model disagreement"):
        assert title in text
    assert "PRIVATE_PASSAGE" not in text
    colors = [paint for page in reader.pages for paint in _text_fill_colors(page) if paint[0] in {"star", "moon"}]
    imposed_colors = [paint for page in imposed.pages for paint in _text_fill_colors(page) if paint[0] in {"star", "moon"}]
    assert sorted(colors) == sorted(imposed_colors)
    assert colors[0][1] == pytest.approx((5 / 255,) * 3, abs=1e-6)
    assert colors[1][1] == pytest.approx((191 / 255, 201 / 255, 216 / 255), abs=1e-6)
    # All printed text stays inside the paper, including long immutable hashes.
    for page in reader.pages:
        def visitor(value, cm, tm, font, size):
            if value.strip() and cm[1] == 0 and cm[2] == 0:
                assert 0 <= tm[4] < float(page.mediabox.width)
                assert 0 < tm[5] <= float(page.mediabox.height)
        page.extract_text(visitor_text=visitor)
    exported = store.render(zine["zine_id"])
    figures[0]["caption"] = "external mutation"
    assert store.render(zine["zine_id"]) == exported
    assert store.get(zine["zine_id"])["figures"][0]["caption"] != "external mutation"


def test_failed_figure_export_preserves_saved_definition_for_retry(tmp_path, monkeypatch):
    from wisp_slice import publishing
    workspace = WorkspaceStore(tmp_path / "private")
    saved = poem(workspace)
    store = PublicationStore(workspace)
    zine = store.create(title="Research signal", page_size="A6", poems=[{"poem_id": saved["poem_id"], "revision": 1}],
                        figures=[freeze_figure(invented_experiment(), {"kind": "compass"})])
    with monkeypatch.context() as failure:
        failure.setattr(publishing, "draw_figure", lambda *a, **kw: (_ for _ in ()).throw(WispError("temporary", "temporary")))
        with pytest.raises(WispError):
            store.render(zine["zine_id"])
    assert store.get(zine["zine_id"])["export"] is None
    assert not (store.root / zine["zine_id"]).exists()
    assert store.render(zine["zine_id"])["reader_pages"] >= 4


def test_legacy_poem_only_definition_and_empty_figures_are_identical(tmp_path):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = poem(workspace)
    store = PublicationStore(workspace)
    options = dict(title="Signal", page_size="A6", poems=[{"poem_id": saved["poem_id"], "revision": 1}])
    original, explicit_empty = store.create(**options), store.create(**options, figures=[])
    assert original["definition_sha256"] == explicit_empty["definition_sha256"]
    assert original["template"] == explicit_empty["template"] == "wisp-signal-print-v2"
    assert "figures" not in original
    assert render_publication(original) == render_publication(explicit_empty)


def test_zine_route_resolves_pin_in_server_storage_and_checks_parent(tmp_path):
    from .test_service_library import client_fixture
    client, engine, _ = client_fixture(tmp_path)
    workspace = client.app.state.workspace_store
    saved = poem(workspace)
    frozen = freeze_figure(invented_experiment(), {"kind": "compass"})
    client.app.state.analysis_service = SimpleNamespace(experiments=SimpleNamespace(get_figure=lambda identifier: deepcopy(frozen)))
    body = {"title": "Research signal", "page_size": "A6", "poems": [{"poem_id": saved["poem_id"], "revision": 1}],
            "figures": [{"experiment_id": frozen["experiment_id"], "figure_id": frozen["figure_id"]}]}
    response = client.post("/v1/zines", json=body)
    assert response.status_code == 201, response.text
    assert response.json()["zine"]["figures"] == [frozen]
    body["figures"][0]["experiment_id"] = "another-experiment"
    assert client.post("/v1/zines", json=body).status_code == 400


def test_real_analysis_pin_freezes_exact_source_offsets_and_exports_without_indexes(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from wisp_slice.service import create_app
    from .test_analysis import build, cache_book, request
    analysis, cache = build(tmp_path)
    book_id = cache_book(cache)
    app = create_app(analysis.engine, cache_store=cache)
    with TestClient(app) as client:
        experiment = app.state.analysis_service.analysis.run(request([book_id]))
        identifier = experiment["experiment_id"]
        response = client.post(f"/v1/experiments/{identifier}/figures", json={"kind": "compass"})
        assert response.status_code == 200, response.text
        figure = response.json()["figure"]
        source = figure["provenance"]["passages"][0]
        assert source["source"]["paragraph_char_start"] == 0
        assert source["source"]["paragraph_char_end"] == len("The red house remembers. The blue door waits.")
        assert len(source["text_sha256"]) == 64
        assert figure["provenance"]["indexes"][0]["indexes"]
        saved = poem(app.state.workspace_store)
        response = client.post("/v1/zines", json={"title": "Saved experiment", "page_size": "A6",
            "poems": [{"poem_id": saved["poem_id"], "revision": 1}],
            "figures": [{"experiment_id": identifier, "figure_id": figure["figure_id"]}]})
        assert response.status_code == 201, response.text
        zine_id = response.json()["zine"]["zine_id"]
        monkeypatch.setattr(cache, "load", lambda *_: (_ for _ in ()).throw(WispError("offline", "unavailable")))
        monkeypatch.setattr(app.state.analysis_service.experiments, "get_figure", lambda *_: (_ for _ in ()).throw(WispError("offline", "unavailable")))
        assert client.post(f"/v1/zines/{zine_id}/render").status_code == 200


def test_context_and_legacy_trail_pins_resolve_server_evidence_without_latest_query_attribution(tmp_path):
    from fastapi.testclient import TestClient
    from wisp_slice.service import create_app
    from .test_analysis import build, cache_book, request
    analysis, cache = build(tmp_path)
    book_id = cache_book(cache)
    app = create_app(analysis.engine, cache_store=cache)
    with TestClient(app) as client:
        service = app.state.analysis_service
        experiment = service.analysis.run(request([book_id]))
        identifier = experiment["experiment_id"]
        context_id = "context-" + "a" * 32
        service.experiments.put_document(context_id, {"context_id": context_id, "experiment_id": identifier, "model_index": 0,
            "settings": {"query_index": 1}, "versions": [{"label": "Sentence", "score": .5,
                "segments": [{"paragraph_id": "paragraph-0", "start": 0, "end": 9}], "text": "Invented."}]})
        context = client.post(f"/v1/experiments/{identifier}/figures", json={"kind": "telescope", "context_id": context_id,
            "run_index": 99, "query_indices": [0]})
        assert context.status_code == 200, context.text
        assert context.json()["figure"]["settings"]["run_index"] == 0
        assert context.json()["figure"]["settings"]["query_indices"] == [1]
        saved = _segmented_poem(app.state.workspace_store, "sun stays", {0: ("star", 1)})
        response = client.post(f"/v1/experiments/{identifier}/figures", json={"kind": "trail", "poem_id": saved["poem_id"],
            "poem_revision": 1, "selected_occurrence": 0})
        assert response.status_code == 200, response.text
        figure = response.json()["figure"]
        assert figure["data"]["trail"]["poem_revision"] == 1
        assert figure["data"]["trail"]["rows"][0]["history_status"] == "no_retrieval"
        zine = PublicationStore(app.state.workspace_store).create(title="Historical signal", page_size="A6",
            poems=[{"poem_id": saved["poem_id"], "revision": 1}], figures=[figure])
        reader, _, _ = render_publication(zine)
        text = "\n".join(page.extract_text() for page in PdfReader(io.BytesIO(reader)).pages)
        assert "Query unavailable" in text
        assert "Q1: red" not in text and "Q2: blue" not in text
        assert "host experiment is not evidence" in text.lower()
        invalid = client.post(f"/v1/experiments/{identifier}/figures", json={"kind": "trail", "poem_id": saved["poem_id"],
            "poem_revision": 1, "trail": {"rows": []}})
        assert invalid.status_code == 422
