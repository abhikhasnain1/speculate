import io
import json
from copy import deepcopy

import pytest
from pypdf import PdfReader

from wisp_slice.errors import WispError
from wisp_slice.publishing import PublicationStore, render_publication, _sha
from wisp_slice.publishing_studio import PublishingStudio
from wisp_slice.workspace import WorkspaceStore
from .test_publishing import poem


def setup(tmp_path, **definition):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = poem(workspace, text="  One\tstar\r\n\r\nreturns  \n")
    studio = PublishingStudio(workspace)
    payload = {"name": "Working edition", "expected_revision": 0, "idempotency_key": "save-one",
               "definition": {"title": "Quiet signals", "page_size": "A5", "poems": [{"poem_id": saved["poem_id"], "revision": 1}], **definition}}
    draft = studio.save("draft", payload)
    return studio, draft, payload


def freeze(studio, draft, key="freeze-one"):
    return studio.freeze(draft["draft_id"], {"expected_revision": draft["revision"], "idempotency_key": key})


def test_versioned_drafts_replay_and_frozen_metadata(tmp_path):
    studio, draft, request = setup(tmp_path)
    assert studio.save("draft", request) == draft
    frozen = freeze(studio, draft)
    pin = draft["definition"]["poems"][0]
    studio.workspace.update_poem_metadata(pin["poem_id"], expected_revision=1, title="Later title", authors=[], metadata={})
    request.update(draft_id=draft["draft_id"], expected_revision=1, idempotency_key="save-two")
    request["definition"]["title"] = "A newer edition"
    newer = studio.save("draft", request)
    assert newer["revision"] == 2
    assert studio.get("draft", draft["draft_id"], 1)["definition"]["title"] == "Quiet signals"
    assert studio.publications.get(frozen["zine_id"])["poems"][0]["name"] == "Night signal"
    assert freeze(studio, draft) == frozen
    with pytest.raises(WispError, match="changed"):
        freeze(studio, draft, "stale-freeze")
    assert studio.get("draft", draft["draft_id"])["definition"]["poems"][0]["revision"] == 1


def test_saved_collections_templates_archive_and_restore(tmp_path):
    studio, draft, _ = setup(tmp_path)
    pins = draft["definition"]["poems"]
    collection = studio.save("collection", {"name": "Reading order", "poems": pins + pins,
                              "expected_revision": 0, "idempotency_key": "collection-one"})
    assert collection["poems"] == pins + pins
    template = studio.save("template", {"name": "Wide print", "layout": {"settings": {"orientation": "landscape", "theme": "print", "columns": 2}},
                           "expected_revision": 0, "idempotency_key": "template-one"})
    assert template["layout"]["settings"]["columns"] == 2
    archived = studio.archive("draft", draft["draft_id"], {"expected_revision": 1, "idempotency_key": "archive-one", "archived": True})
    assert archived["archived"] and studio.list("draft")[0]["archived"]
    with pytest.raises(WispError) as caught:
        freeze(studio, archived)
    assert caught.value.code == "publication_archived"
    restored = studio.archive("draft", draft["draft_id"], {"expected_revision": 2, "idempotency_key": "restore-one", "archived": False})
    assert not restored["archived"] and restored["revision"] == 3
    assert studio.get("draft", draft["draft_id"], 1)["revision"] == 1


@pytest.mark.parametrize("mode", ["original", "transformed", "comparison"])
def test_original_and_comparison_keep_exact_lines_and_correct_marks(tmp_path, mode):
    studio, draft, payload = setup(tmp_path, settings={"text_mode": mode})
    # The original and replacement differ in length. No transformed offsets may color original text.
    original, transformed = "  café café\n", "  constellations café\n"
    segments = [{"kind": "separator", "text": "  "},
                {"kind": "word", "text": "constellations", "original": "café", "occurrence": 0, "start": 2, "end": 6, "highlight": 1},
                {"kind": "separator", "text": " "},
                {"kind": "word", "text": "café", "original": "café", "occurrence": 1, "start": 7, "end": 11, "highlight": -1},
                {"kind": "separator", "text": "\n"}]
    saved = studio.workspace.create_poem(name="Two forms", authors=[], metadata={}, original_text=original,
              transformed_text=transformed, occurrences=segments, provenance={}, session_payload={})
    payload.update(draft_id=draft["draft_id"], expected_revision=1, idempotency_key="save-marks")
    payload["definition"]["poems"] = [{"poem_id": saved["poem_id"], "revision": 1}]
    draft = studio.save("draft", payload)
    record = studio.publications.get(freeze(studio, draft)["zine_id"])
    reader, _, manifest = render_publication(record)
    assert len(PdfReader(io.BytesIO(reader)).pages) == manifest["reader_pages"]
    for variant in (["original", "transformed"] if mode == "comparison" else [mode]):
        pages = [p for p in manifest["pages"] if p.get("variant") == variant]
        assert [line for p in pages for col in p["columns"] for line in col["lines"]] == (original if variant == "original" else transformed).split("\n")
        marks = [mark for p in pages for col in p["columns"] for line in col["highlights"] for mark in line]
        assert (marks == []) if variant == "original" else (marks[0]["end"] - marks[0]["start"] == 14)


def test_exact_pdf_preview_precedes_export_and_survives_new_draft(tmp_path):
    studio, draft, request = setup(tmp_path, settings={"theme": "print", "orientation": "landscape", "columns": 2},
                                  editorial={"subtitle": "A short edition", "creator": "Invented Poet", "date": "2026", "edition": "First",
                                             "introduction": "An introduction.\n\nAnother line.", "colophon": "A closing note.", "include_provenance": True})
    frozen = freeze(studio, draft)
    preview = studio.preview(frozen["zine_id"], frozen["definition_sha256"])
    assert studio.publications.get(frozen["zine_id"])["export"] is None
    assert preview["ready"] and len(preview["pages"]) == preview["reader_pages"]
    assert all(max(p["width"], p["height"]) <= 1200 for p in preview["pages"])
    assert studio.page_path(frozen["zine_id"], 1).read_bytes().startswith(b"\x89PNG")
    assert studio.preview(frozen["zine_id"], frozen["definition_sha256"]) == preview
    request.update(draft_id=draft["draft_id"], expected_revision=1, idempotency_key="edited")
    request["definition"]["title"] = "A changed title"
    studio.save("draft", request)
    with pytest.raises(WispError):
        studio.export(frozen["zine_id"], "0" * 64)
    exported = studio.export(frozen["zine_id"], preview["preview_sha256"])
    assert exported["files"]["reader"]["sha256"] == preview["reader_sha256"]
    assert exported["files"]["print"]["sha256"] == preview["print_sha256"]
    assert studio.publications.render(frozen["zine_id"]) == exported
    manifest = json.loads(studio.publications.artifact_path(frozen["zine_id"], "manifest").read_text())
    assert manifest["title"] == "Quiet signals"
    assert any(p["kind"] == "provenance" for p in manifest["pages"])
    assert manifest["layout"]["columns"] == 2
    assert manifest["page_size_points"][0] > manifest["page_size_points"][1]


def test_preview_cancellation_tamper_and_page_bounds(tmp_path):
    studio, draft, _ = setup(tmp_path)
    frozen = freeze(studio, draft)
    counter = 0
    def cancel():
        nonlocal counter
        counter += 1
        if counter == 3:
            raise WispError("job_cancelled", "Cancelled")
    with pytest.raises(WispError, match="Cancelled"):
        studio.preview(frozen["zine_id"], frozen["definition_sha256"], cancel)
    assert not (studio._preview_root() / frozen["zine_id"]).exists()
    assert not list(studio._preview_root().glob(".preview-*"))
    preview = studio.preview(frozen["zine_id"], frozen["definition_sha256"])
    with pytest.raises(WispError):
        studio.page_path(frozen["zine_id"], 0)
    page = studio.page_path(frozen["zine_id"], 1)
    page.write_bytes(b"tamper")
    with pytest.raises(WispError) as caught:
        studio.page_path(frozen["zine_id"], 1)
    assert caught.value.code == "publication_corrupt"
    with pytest.raises(WispError):
        studio.preview(frozen["zine_id"], frozen["definition_sha256"])


def test_too_wide_poem_reports_exact_position_and_does_not_publish(tmp_path):
    studio, draft, request = setup(tmp_path, settings={"columns": 2})
    saved = poem(studio.workspace, text="x" * 120)
    request.update(draft_id=draft["draft_id"], expected_revision=1, idempotency_key="wide")
    request["definition"]["poems"] = [{"poem_id": saved["poem_id"], "revision": 1}]
    draft = studio.save("draft", request)
    frozen = freeze(studio, draft)
    with pytest.raises(WispError) as caught:
        studio.preview(frozen["zine_id"], frozen["definition_sha256"])
    assert caught.value.code == "publication_line_overflow"
    assert caught.value.context["poem_number"] == caught.value.context["line_number"] == 1
    assert caught.value.context["field"] == "transformed"
    assert studio.publications.get(frozen["zine_id"])["export"] is None
    assert studio.workspace.get_poem(saved["poem_id"])["transformed_text"] == "x" * 120


def test_legacy_export_preview_does_not_reinterpret_bytes(tmp_path):
    workspace = WorkspaceStore(tmp_path / "legacy")
    saved = poem(workspace)
    publications = PublicationStore(workspace)
    edition = publications.create(title="Existing edition", page_size="A5", poems=[{"poem_id": saved["poem_id"], "revision": 1}])
    exported = publications.render(edition["zine_id"])
    original_reader = publications.artifact_path(edition["zine_id"], "reader").read_bytes()
    studio = PublishingStudio(workspace)
    preview = studio.preview(edition["zine_id"], edition["definition_sha256"])
    assert preview["reader_sha256"] == _sha(original_reader)
    assert studio.export(edition["zine_id"], preview["preview_sha256"]) == exported
    assert publications.artifact_path(edition["zine_id"], "reader").read_bytes() == original_reader


def test_studio_durable_http_preview_and_export(tmp_path):
    from fastapi.testclient import TestClient
    from wisp_slice.service import create_app
    from .test_analysis import build
    from .test_exploration_service import wait_job
    analysis, cache = build(tmp_path)
    app = create_app(analysis.engine, cache_store=cache)
    with TestClient(app) as client:
        studio = app.state.publishing_studio
        saved = poem(studio.workspace, text="A river\nReturns")
        response = client.post("/v1/publishing/drafts", json={"name": "River edition", "expected_revision": 0, "idempotency_key": "http-draft",
                    "definition": {"title": "A river", "poems": [{"poem_id": saved["poem_id"], "revision": 1}]}})
        assert response.status_code == 200, response.text
        draft = response.json()["draft"]
        path = "/v1/publishing/drafts/" + draft["draft_id"]
        body = {"expected_revision": 1, "idempotency_key": "http-preview"}
        queued = client.post(path + "/preview/jobs", json=body)
        preview = wait_job(client, queued)["preview"]
        assert client.post(path + "/preview/jobs", json=body).json()["job_id"] == queued.json()["job_id"]
        page = client.get(preview["pages"][0]["url"])
        assert page.status_code == 200 and _sha(page.content) == preview["pages"][0]["sha256"]
        assert client.get(path + "/revisions/1").json()["draft"]["definition"]["title"] == "A river"
        exported = wait_job(client, client.post("/v1/zines/" + preview["zine_id"] + "/export/jobs", json={"preview_sha256": preview["preview_sha256"], "idempotency_key": "http-export"}))
        assert exported["export"]["files"]["reader"]["sha256"] == preview["reader_sha256"]


def test_collection_and_draft_retain_frozen_figures_offline(tmp_path):
    from wisp_slice.research_figures import freeze_figure
    from .test_research_figures import invented_experiment
    studio, draft, payload = setup(tmp_path)
    figure = freeze_figure(invented_experiment(), {"kind": "compass", "caption": "Invented relationships"})
    studio.figure_resolver = lambda value: deepcopy(figure)
    pin = {key: figure[key] for key in ("experiment_id", "figure_id")}
    collection = studio.save("collection", {"name": "Text and figure", "poems": draft["definition"]["poems"], "figures": [pin],
                              "expected_revision": 0, "idempotency_key": "with-figure"})
    payload.update(draft_id=draft["draft_id"], expected_revision=1, idempotency_key="draft-with-figure")
    payload["definition"]["figures"] = collection["figures"]
    draft = studio.save("draft", payload)
    studio.figure_resolver = lambda _: (_ for _ in ()).throw(AssertionError("Retained figures stay readable offline"))
    frozen = freeze(studio, draft)
    _, _, manifest = render_publication(studio.publications.get(frozen["zine_id"]))
    assert manifest["figures"] == [figure]
    assert any(page["kind"] == "research_figure" for page in manifest["pages"])
    archived = studio.archive("collection", collection["collection_id"], {"expected_revision": 1, "archived": True, "idempotency_key": "archive-figure"})
    assert archived["figure_snapshots"] == [figure]


def test_readable_provenance_uses_recorded_candidate_sources():
    from wisp_slice.publishing_studio_render import provenance_text
    text = provenance_text({"name": "One", "revision": 2, "authors": [], "occurrences": [
        {"kind": "word", "original": "river", "text": "harbor", "candidate": {"provenance": [
            {"book_title": "Invented Harbour", "section_label": "Chapter two", "source": {"page_index": 2}, "passage_id": "passage-2", "origin": "browse"},
            {"book_title": "Other", "source": {"page_label": "iv"}, "probe_id": "probe-exact", "query_rank": 2, "query_score": .5}]}}]})
    assert "river -> harbor" in text and "Invented Harbour | Chapter two | PDF page 3 | passage-2" in text
    assert "Selected while browsing; no search." in text
    assert "Page iv" in text and "Selected from captured writing: probe-exact; recorded rank 2; recorded similarity 0.5" in text
    assert "not recorded for this occurrence" not in text


def test_publishing_lists_return_only_summaries(tmp_path):
    studio, draft, _ = setup(tmp_path, editorial={"introduction": "PRIVATE_TEXT" * 100})
    summaries = studio.list("draft")
    assert summaries[0]["draft_id"] == draft["draft_id"]
    assert set(summaries[0]) == {"draft_id", "name", "revision", "archived", "created_at", "updated_at", "snapshot_sha256"}
    assert "PRIVATE_TEXT" not in json.dumps(summaries)
