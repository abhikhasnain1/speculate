import io
import json
import re
from copy import deepcopy
from pathlib import Path

import pytest
from pypdf import PdfReader

from wisp_slice.errors import WispError
from wisp_slice import publishing
from wisp_slice.publishing import PAGE_SIZES, PublicationStore, impose_pairs, render_publication
from wisp_slice.workspace import WorkspaceStore


def poem(store, title="Night signal", text="  Two\tstars\r\n\r\nreturn  \n"):
    return store.create_poem(name=title, authors=["Test Poet"], metadata={"theme": "space"},
                             original_text=text, transformed_text=text, occurrences=[],
                             provenance={"probe": "science fiction"}, session_payload={"draft": text},
                             embedding_snapshot={"embedding_ids": ["test-manifest"], "top_k": 5})


def test_imposition_order_and_validation():
    assert impose_pairs(4) == [[4, 1], [2, 3]]
    assert impose_pairs(8) == [[8, 1], [2, 7], [6, 3], [4, 5]]
    assert impose_pairs(12) == [[12, 1], [2, 11], [10, 3], [4, 9], [8, 5], [6, 7]]
    with pytest.raises(ValueError):
        impose_pairs(5)


@pytest.mark.parametrize("size", PAGE_SIZES)
def test_render_determinism_size_lineation_and_pinned_revision(tmp_path, size):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = poem(workspace)
    publications = PublicationStore(workspace)
    zine = publications.create(title="Night signals", page_size=size,
                                poems=[{"poem_id": saved["poem_id"], "revision": 1}])
    workspace.update_poem_metadata(saved["poem_id"], expected_revision=1, title="Later", authors=[], metadata={})
    first_reader, first_print, manifest = render_publication(zine)
    second_reader, second_print, second_manifest = render_publication(publications.get(zine["zine_id"]))
    assert first_reader == second_reader
    assert first_print == second_print
    assert manifest == second_manifest
    assert manifest["poems"][0] == saved
    assert manifest["pages"][1]["lines"] == ["  Two   stars", "", "return  ", ""]
    reader = PdfReader(io.BytesIO(first_reader))
    imposed = PdfReader(io.BytesIO(first_print))
    assert len(reader.pages) == 4 and len(imposed.pages) == 2
    assert float(reader.pages[0].mediabox.width) == pytest.approx(PAGE_SIZES[size][0], abs=.001)
    assert float(imposed.pages[0].mediabox.width) == pytest.approx(2 * PAGE_SIZES[size][0], abs=.001)
    assert float(imposed.pages[0].mediabox.height) == float(reader.pages[0].mediabox.height)
    assert float(imposed.pages[0].mediabox.width) == 2 * float(reader.pages[0].mediabox.width)
    assert "Night signal" in reader.pages[1].extract_text()
    assert "END TRANSMISSION" in imposed.pages[1].extract_text()
    fonts = reader.pages[1]["/Resources"]["/Font"]
    assert any("/FontFile2" in f.get_object().get("/FontDescriptor", {}).get_object()
               for f in fonts.values() if "/FontDescriptor" in f.get_object())


def test_tall_poem_paginates_on_explicit_lines_without_reflow(tmp_path):
    workspace = WorkspaceStore(tmp_path / "private")
    text = "\n".join(f"  Line {index:02d}  " for index in range(90))
    saved = poem(workspace, text=text)
    store = PublicationStore(workspace)
    zine = store.create(title="Long signal", page_size="A6", poems=[{"poem_id": saved["poem_id"], "revision": 1}])
    _, _, manifest = render_publication(zine)
    printed_lines = [line for page in manifest["pages"] if page["kind"] == "poem" for line in page["lines"]]
    assert printed_lines == text.split("\n")
    assert manifest["reader_pages"] % 4 == 0
    assert len([page for page in manifest["pages"] if page["kind"] == "poem"]) > 1


@pytest.mark.parametrize("text,code", [("x" * 100, "publication_line_overflow"),
                                       ("A star 🪐", "publication_unsupported_glyph"),
                                       ("e\u0301", "publication_unsupported_glyph")])
def test_unsafe_layout_is_rejected_without_artifacts_or_poem_changes(tmp_path, text, code):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = poem(workspace, text=text)
    store = PublicationStore(workspace)
    zine = store.create(title="Signal", page_size="A6", poems=[{"poem_id": saved["poem_id"], "revision": 1}])
    with pytest.raises(WispError) as caught:
        store.render(zine["zine_id"])
    assert caught.value.code == code
    assert store.get(zine["zine_id"])["export"] is None
    assert not (store.root / zine["zine_id"]).exists()
    assert workspace.get_poem(saved["poem_id"]) == saved


def test_publication_artifacts_saved_verified_reopened_and_manifest_selfcontained(tmp_path):
    workspace = WorkspaceStore(tmp_path / "private")
    one, two = poem(workspace, title="One"), poem(workspace, title="Two")
    store = PublicationStore(workspace)
    zine = store.create(title="Signals", page_size="HALF_LETTER",
                        poems=[{"poem_id": two["poem_id"], "revision": 1}, {"poem_id": one["poem_id"], "revision": 1}])
    export = store.render(zine["zine_id"])
    assert set(export["files"]) == {"reader", "print", "manifest", "font_license"}
    reopened = PublicationStore(WorkspaceStore(workspace.root))
    assert reopened.render(zine["zine_id"]) == export
    manifest = json.loads(reopened.artifact_path(zine["zine_id"], "manifest").read_text("utf-8"))
    assert [p["name"] for p in manifest["poems"]] == ["Two", "One"]
    assert manifest["poems"][0]["session_payload"] == two["session_payload"]
    assert manifest["poems"][0]["embedding_snapshot"] == two["embedding_snapshot"]
    assert "Bitstream" in reopened.artifact_path(zine["zine_id"], "font_license").read_text("utf-8")
    with pytest.raises(WispError):
        reopened.artifact_path(zine["zine_id"], "../../private")
    # Simulate external corruption of a generated test artifact.
    reader_path = reopened.artifact_path(zine["zine_id"], "reader")
    reader_path.write_bytes(b"corrupt")
    with pytest.raises(WispError) as caught:
        reopened.render(zine["zine_id"])
    assert caught.value.code == "publication_corrupt"


def test_publication_artifact_resolved_path_cannot_escape_private_root(tmp_path, monkeypatch):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = poem(workspace)
    store = PublicationStore(workspace)
    zine = store.create(title="Signals", page_size="A5", poems=[{"poem_id": saved["poem_id"], "revision": 1}])
    store.render(zine["zine_id"])
    artifact = store.artifact_path(zine["zine_id"], "reader")
    actual_resolve = Path.resolve

    def redirected_resolve(path, *args, **kwargs):
        # Model a junction/symlink resolution without requiring Windows symlink privileges.
        if path == artifact:
            return tmp_path / "outside" / "private.pdf"
        return actual_resolve(path, *args, **kwargs)

    monkeypatch.setattr(Path, "resolve", redirected_resolve)
    with pytest.raises(WispError) as caught:
        store.artifact_path(zine["zine_id"], "reader")
    assert caught.value.code == "publication_path_unsafe"


def test_publication_root_must_stay_under_workspace(tmp_path):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = poem(workspace)
    store = PublicationStore(workspace)
    zine = store.create(title="Signals", page_size="A5", poems=[{"poem_id": saved["poem_id"], "revision": 1}])
    store.root = tmp_path / "outside"
    with pytest.raises(WispError) as caught:
        store.render(zine["zine_id"])
    assert caught.value.code == "publication_path_unsafe"
    assert not store.root.exists()


def _segmented_poem(workspace, original, replacements):
    """Invented editor-shaped state; highlight order is independent of word order."""
    segments = []
    cursor = 0
    for occurrence, match in enumerate(re.finditer(r"\w+", original)):
        if match.start() > cursor:
            segments.append({"kind": "separator", "text": original[cursor:match.start()]})
        text, highlight = replacements.get(occurrence, (match.group(), -1))
        segments.append({"kind": "word", "occurrence": occurrence, "original": match.group(),
                         "text": text, "start": match.start(), "end": match.end(),
                         "highlight": highlight, "pos": "NOUN", "morph": {}, "candidate": {},
                         "cycle_cursor": 0, "cycle_revision": 0})
        cursor = match.end()
    if cursor < len(original):
        segments.append({"kind": "separator", "text": original[cursor:]})
    transformed = "".join(segment["text"] for segment in segments)
    return workspace.create_poem(
        name="Quiet orbit", authors=["Test Poet"], metadata={}, original_text=original,
        transformed_text=transformed, occurrences=segments, provenance={},
        session_payload={"poem_model": {"segments": deepcopy(segments), "text": transformed}},
        embedding_snapshot={},
    )


def _zine_for_poem(workspace, saved, size="A6"):
    return PublicationStore(workspace).create(
        title="Signal record", page_size=size,
        poems=[{"poem_id": saved["poem_id"], "revision": saved["revision"]}],
    )


def _text_fill_colors(pdf_page):
    """Read real PDF paint operators, not just the renderer's declared manifest."""
    paints, _ = _pdf_painting(pdf_page)
    return [(text, fill) for text, fill, _ in paints]


def _pdf_painting(pdf_page):
    fill = (0.0, 0.0, 0.0)
    stack = []
    paints = []
    rectangles = []
    pending_rectangles = []
    position = (0.0, 0.0)
    for operands, operator in pdf_page.get_contents().operations:
        if operator == b"q":
            stack.append(fill)
        elif operator == b"Q":
            fill = stack.pop()
        elif operator == b"rg":
            fill = tuple(float(value) for value in operands)
        elif operator == b"g":
            fill = (float(operands[0]),) * 3
        elif operator == b"Tm":
            position = (float(operands[4]), float(operands[5]))
        elif operator == b"re":
            pending_rectangles.append(tuple(float(value) for value in operands))
        elif operator in (b"f", b"f*", b"B", b"B*"):
            rectangles.extend((rectangle, fill) for rectangle in pending_rectangles)
            pending_rectangles = []
        elif operator in (b"n", b"S", b"s"):
            pending_rectangles = []
        elif operator == b"Tj":
            paints.append((str(operands[0]), fill, position))
    return paints, rectangles


@pytest.mark.parametrize("size", PAGE_SIZES)
def test_editor_highlight_flags_survive_changed_lengths_tabs_newlines_and_reverts(tmp_path, size):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = _segmented_poem(workspace, "  sun\tand sun,\r\n\tmoon  stays\rveil\n", {
        0: ("ion-drive", 1), 2: ("star", 0),
        # A cycled/reverted word keeps its editor highlight until undo clears it.
        3: ("moon", 0),
    })
    zine = _zine_for_poem(workspace, saved, size)
    reader, imposed, manifest = render_publication(zine)
    assert zine["template"] == "wisp-signal-print-v2"
    assert manifest["template"] == zine["template"]
    page = manifest["pages"][1]
    assert page["lines"] == ["  ion-drive and star,", "    moon  stays", "veil", ""]
    assert page["highlights"] == [
        [{"start": 2, "end": 11, "highlight": 1, "occurrence": 0},
         {"start": 16, "end": 20, "highlight": 0, "occurrence": 2}],
        [{"start": 4, "end": 8, "highlight": 0, "occurrence": 3}], [], [],
    ]
    assert manifest["layout"]["highlights"]["colors"] == {
        "black": {"background": "#050505", "foreground": "#bfc9d8"},
        "orange": {"background": "#e55715", "foreground": "#050505"},
    }
    assert manifest["layout"]["highlights"]["source"] == "saved occurrence highlight flags"
    assert manifest["layout"]["highlights"]["offsets"] == "zero-based half-open display columns after tab expansion"
    paints, rectangles = _pdf_painting(PdfReader(io.BytesIO(reader)).pages[1])
    from reportlab.pdfbase import pdfmetrics

    for word, color, background in (
        ("ion-drive", (5 / 255,) * 3, (229 / 255, 87 / 255, 21 / 255)),
        ("star", (191 / 255, 201 / 255, 216 / 255), (5 / 255,) * 3),
        ("moon", (191 / 255, 201 / 255, 216 / 255), (5 / 255,) * 3),
    ):
        painted = [(fill, position) for text, fill, position in paints if text == word]
        assert len(painted) == 1
        fill, (x, y) = painted[0]
        assert fill == pytest.approx(color, abs=1e-6)
        word_width = pdfmetrics.stringWidth(word, publishing._FONT_NAME, manifest["layout"]["body_points"])
        assert any(rect_fill == pytest.approx(background, abs=1e-6)
                   and rect_x == pytest.approx(x, abs=1e-4)
                   and rect_width == pytest.approx(word_width, abs=1e-4)
                   and rect_y < y < rect_y + rect_height
                   and 0 < rect_height < manifest["layout"]["leading_points"]
                   for (rect_x, rect_y, rect_width, rect_height), rect_fill in rectangles)
    assert render_publication(deepcopy(zine)) == (reader, imposed, manifest)
    assert manifest["poems"] == [saved]
    assert workspace.get_poem(saved["poem_id"]) == saved


def test_highlights_follow_continuation_pages_without_resets_or_reflow(tmp_path):
    workspace = WorkspaceStore(tmp_path / "private")
    original = "\r\n".join("  star\tstays  " for _ in range(90)) + "\r\n"
    replacements = {index * 2: ("relay", index % 2) for index in range(90)}
    saved = _segmented_poem(workspace, original, replacements)
    reader, imposed, manifest = render_publication(_zine_for_poem(workspace, saved))
    poem_pages = [page for page in manifest["pages"] if page["kind"] == "poem"]
    assert len(poem_pages) > 1
    assert [line for page in poem_pages for line in page["lines"]] == ["  relay stays  "] * 90 + [""]
    expected = [[{"start": 2, "end": 7, "highlight": index % 2, "occurrence": index * 2}]
                for index in range(90)] + [[]]
    assert [line for page in poem_pages for line in page["highlights"]] == expected
    next_line = 1
    for page in poem_pages:
        assert page["first_line"] == next_line
        assert page["continued"] == (next_line != 1)
        assert len(page["highlights"]) == len(page["lines"])
        next_line += len(page["lines"])
    pdf_reader = PdfReader(io.BytesIO(reader))
    pdf_imposed = PdfReader(io.BytesIO(imposed))
    assert len(pdf_reader.pages) % 4 == 0
    assert len(pdf_imposed.pages) * 2 == len(pdf_reader.pages)
    # Imposition embeds the already-painted reader content; highlights survive every sheet.
    reader_colors = [paint for page in pdf_reader.pages for paint in _text_fill_colors(page) if paint[0] == "relay"]
    imposed_colors = [paint for page in pdf_imposed.pages for paint in _text_fill_colors(page) if paint[0] == "relay"]
    assert len(reader_colors) == len(imposed_colors) == 90
    assert sorted(reader_colors) == sorted(imposed_colors)


def test_highlighted_replacement_spanning_explicit_lines_and_tabs_is_split_not_reflowed(tmp_path):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = _segmented_poem(workspace, "x star!", {1: ("ion\r\n\trelay", 1)})
    _, _, manifest = render_publication(_zine_for_poem(workspace, saved))
    assert manifest["pages"][1]["lines"] == ["x ion", "    relay!"]
    assert manifest["pages"][1]["highlights"] == [
        [{"start": 2, "end": 5, "highlight": 1, "occurrence": 1}],
        [{"start": 0, "end": 9, "highlight": 1, "occurrence": 1}],
    ]


def test_highlight_columns_are_unicode_characters_not_utf8_bytes(tmp_path):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = _segmented_poem(workspace, "étoile\tmoon", {0: ("naïve", 1), 1: ("lune", 0)})
    reader, _, manifest = render_publication(_zine_for_poem(workspace, saved))
    assert manifest["pages"][1]["lines"] == ["naïve   lune"]
    assert manifest["pages"][1]["highlights"] == [[
        {"start": 0, "end": 5, "highlight": 1, "occurrence": 0},
        {"start": 8, "end": 12, "highlight": 0, "occurrence": 1},
    ]]
    assert "naïve" in PdfReader(io.BytesIO(reader)).pages[1].extract_text()
    assert manifest["poems"][0] == saved


def test_unmodified_and_pre_highlight_snapshots_remain_plain_and_integral_json_numbers_work(tmp_path):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = _segmented_poem(workspace, "star stays", {0: ("relay", -1)})
    zine = _zine_for_poem(workspace, saved)
    words = [segment for segment in zine["poems"][0]["occurrences"] if segment["kind"] == "word"]
    for segment in words:
        segment.pop("highlight")
    _, _, manifest = render_publication(zine)
    assert manifest["pages"][1]["highlights"] == [[]]
    for segment in words:
        for field in ("occurrence", "start", "end"):
            segment[field] = float(segment[field])
        segment["highlight"] = 1.0
    _, _, manifest = render_publication(zine)
    assert manifest["pages"][1]["highlights"] == [[
        {"start": 0, "end": 5, "highlight": 1, "occurrence": 0},
        {"start": 6, "end": 11, "highlight": 1, "occurrence": 1},
    ]]
    # No historical occurrence state means no invented diff-based attribution.
    zine["poems"][0]["occurrences"] = []
    _, _, manifest = render_publication(zine)
    assert manifest["pages"][1]["highlights"] == [[]]


@pytest.mark.parametrize("field,value", [
    ("highlight", True), ("highlight", "1"), ("highlight", 2), ("highlight", 0.5),
    ("occurrence", True), ("occurrence", 1), ("start", 1), ("end", 3),
    ("original", "moon"), ("text", "other"), ("kind", "unknown"),
])
def test_invalid_occurrence_state_refuses_highlight_guessing(tmp_path, field, value):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = _segmented_poem(workspace, "star stays", {0: ("relay", 0)})
    zine = _zine_for_poem(workspace, saved)
    zine["poems"][0]["occurrences"][0][field] = value
    with pytest.raises(WispError) as caught:
        render_publication(zine)
    assert caught.value.code == "publication_snapshot_mismatch"
    assert workspace.get_poem(saved["poem_id"]) == saved


def test_invalid_saved_highlight_export_leaves_no_artifacts_and_does_not_change_poem(tmp_path):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = workspace.create_poem(name="Malformed snapshot", original_text="star", transformed_text="relay",
                                  occurrences=[{"kind": "word", "original": "star", "text": "relay",
                                                "start": 0, "end": 4, "occurrence": 0, "highlight": True}],
                                  provenance={}, session_payload={})
    store = PublicationStore(workspace)
    zine = _zine_for_poem(workspace, saved)
    with pytest.raises(WispError) as caught:
        store.render(zine["zine_id"])
    assert caught.value.code == "publication_snapshot_mismatch"
    assert store.get(zine["zine_id"])["export"] is None
    assert not (store.root / zine["zine_id"]).exists()
    assert workspace.get_poem(saved["poem_id"]) == saved


def test_legacy_template_stays_plain_immutable_and_can_render_after_default_changes(tmp_path, monkeypatch):
    workspace = WorkspaceStore(tmp_path / "private")
    saved = _segmented_poem(workspace, "star stays", {0: ("relay", 0)})
    with monkeypatch.context() as legacy:
        legacy.setattr(publishing, "TEMPLATE_VERSION", "wisp-signal-print-v1")
        zine = _zine_for_poem(workspace, saved)
    assert publishing.TEMPLATE_VERSION == "wisp-signal-print-v2"
    baseline = render_publication(zine)
    store = PublicationStore(workspace)
    reopened = store.get(zine["zine_id"])
    assert reopened == zine
    assert render_publication(reopened) == baseline
    reader, imposed, manifest = baseline
    assert manifest["template"] == "wisp-signal-print-v1"
    assert "highlights" not in manifest["layout"]
    assert all("highlights" not in page for page in manifest["pages"])
    assert PdfReader(io.BytesIO(reader)).metadata.creator == "wisp-signal-print-v1"
    assert PdfReader(io.BytesIO(imposed)).metadata.creator == "wisp-signal-print-v1"
    export = store.render(zine["zine_id"])
    assert store.artifact_path(zine["zine_id"], "reader").read_bytes() == reader
    assert store.artifact_path(zine["zine_id"], "print").read_bytes() == imposed
    assert store.render(zine["zine_id"]) == export
    assert store.get(zine["zine_id"])["definition_sha256"] == zine["definition_sha256"]


@pytest.mark.parametrize("template", ["wisp-signal-print-v0", "wisp-signal-print-v999", "", None])
def test_unknown_or_missing_template_is_not_silently_upgraded(tmp_path, template):
    workspace = WorkspaceStore(tmp_path / "private")
    zine = _zine_for_poem(workspace, poem(workspace))
    if template is None:
        zine.pop("template")
    else:
        zine["template"] = template
    with pytest.raises(WispError) as caught:
        render_publication(zine)
    assert caught.value.code == "publication_template_unsupported"
