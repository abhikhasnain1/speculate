"""Invented UTF-8/PDF fixtures: exact extraction, review and offline provenance."""
import hashlib
import io
import json

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfReader, PdfWriter
from reportlab.pdfgen.canvas import Canvas

from wisp_slice.epub import SafeEpubReader, build_embedding_chunks
from wisp_slice.engine import WispEngine
from wisp_slice.errors import WispError
from wisp_slice.library import LibraryStore
from wisp_slice.service import create_app
from wisp_slice.sources import SafeSourceReader
from wisp_slice.storage import CacheStore

from .helpers import make_epub, standard_sections
from .test_engine import FakeCandidates, FakeEmbedder


def make_pdf(path, pages=None, *, labels=False):
    buffer = io.BytesIO()
    canvas = Canvas(buffer, invariant=True)
    canvas.setTitle("Invented source for extraction")
    for lines in pages or [["Red planets. Blue moons."], ["A passage on the second page."]]:
        for index, line in enumerate(lines):
            canvas.drawString(60, 760 - index * 20, line)
        canvas.showPage()
    canvas.save()
    writer = PdfWriter(clone_from=PdfReader(io.BytesIO(buffer.getvalue())))
    if labels:
        writer.set_page_label(0, len(writer.pages) - 1, style="/r")
    with path.open("wb") as target:
        writer.write(target)
    return path


def test_txt_preserves_bom_unicode_crlf_blank_lines_and_exact_chunk_offsets(tmp_path):
    text = "  Red café.\r\nBlue 星.\r\n \t\r\n\r\nLast 🚀 sentence.\n"
    raw = b"\xef\xbb\xbf" + text.encode("utf-8")
    path = tmp_path / "Invented notebook.txt"
    path.write_bytes(raw)
    parsed = SafeSourceReader().inspect(path)
    assert parsed.title == "Invented notebook"
    assert parsed.content_sha256 == hashlib.sha256(raw).hexdigest()
    assert parsed.document["text"] == text
    assert parsed.extraction["bom_bytes"] == 3
    assert parsed.extraction["paragraph_policy"] == "blank_line_v1"
    paragraphs = parsed.selected_paragraphs(["text-v1"])
    assert [p.text for p in paragraphs] == ["  Red café.\r\nBlue 星.\r\n", "Last 🚀 sentence.\n"]
    assert [p.to_cache()["source"]["line_start"] for p in paragraphs] == [1, 5]
    assert [p.to_cache()["source"]["line_end"] for p in paragraphs] == [2, 5]
    spans = FakeCandidates().sentence_boundaries([p.text for p in paragraphs])
    chunks = build_embedding_chunks(paragraphs, spans, 1)
    assert "".join(c.text for c in chunks[:2]) == paragraphs[0].text
    for chunk in chunks:
        source = chunk.to_cache()["source"]
        assert text[source["source_char_start"]:source["source_char_end"]] == chunk.text
        assert raw[source["source_utf8_start"]:source["source_utf8_end"]].decode("utf-8") == chunk.text
        assert "page_index" not in source and "page_start" not in source


@pytest.mark.parametrize("raw,code", [(b"\xffnot utf8", "invalid_source_encoding"),
    (b"\xef\xbb\xbf\r\n \t", "no_usable_text"), (b"a\x00b", "invalid_text_source")])
def test_txt_invalid_encoding_empty_and_binary_refuse_without_guessing(tmp_path, raw, code):
    path = tmp_path / "unusable.txt"
    path.write_bytes(raw)
    with pytest.raises(WispError) as error:
        SafeSourceReader().inspect(path)
    assert error.value.code == code


def test_txt_has_explicit_size_paragraph_and_count_limits_not_truncation(tmp_path, monkeypatch):
    from wisp_slice import sources
    path = tmp_path / "bounded.txt"
    path.write_text("First paragraph.\n\nSecond paragraph.", encoding="utf-8")
    for setting, value, code in [("MAX_TEXT_SOURCE_BYTES", 3, "source_too_large"),
                                  ("MAX_PARAGRAPHS_PER_BOOK", 1, "source_paragraph_limit")]:
        with monkeypatch.context() as patch:
            patch.setattr(sources, setting, value)
            with pytest.raises(WispError) as error:
                SafeSourceReader().inspect(path)
            assert error.value.code == code


def test_txt_overlong_paragraph_is_split_at_sentences_not_refused(tmp_path, monkeypatch):
    from wisp_slice import sources
    sentences = [f"This is sentence {n} of the long paragraph." for n in range(40)]
    body = " ".join(sentences)
    path = tmp_path / "blazing.txt"
    path.write_text("Short opening paragraph here.\n\n" + body + "\n\nShort closing paragraph here.", encoding="utf-8")
    monkeypatch.setattr(sources, "MAX_PARAGRAPH_CHARACTERS", 300)
    book = SafeSourceReader().inspect(path)
    paragraphs = [p for s in book.sections for p in s.paragraphs]
    assert len(paragraphs) > 3 and all(len(p.text) <= 300 for p in paragraphs)
    text = book.document["text"]
    for p in paragraphs:          # every piece is an exact slice of the document text
        loc = p.location
        assert text[loc["source_char_start"]:loc["source_char_end"]] == p.text
    middle = [p.text for p in paragraphs[1:-1]]
    assert "".join(middle).strip() == body and all(m.rstrip().endswith(".") for m in middle)


def test_pdf_exact_pages_labels_boundaries_and_source_spans(tmp_path):
    path = make_pdf(tmp_path / "source.pdf", labels=True)
    reader = PdfReader(path)
    page_texts = [page.extract_text(extraction_mode="plain") for page in reader.pages]
    book = SafeSourceReader().inspect(path)
    assert book.document["text"] == "\n\n".join(page_texts)
    assert book.extraction["cross_page_paragraphs"] is False
    assert book.extraction["library_version"]
    assert [s.label for s in book.sections] == ["PDF page 1 · label i", "PDF page 2 · label ii"]
    paragraphs = book.selected_paragraphs([s.id for s in book.sections])
    for paragraph in paragraphs:
        location = paragraph.to_cache()["source"]
        index = location["page_index"]
        assert location["page_start"] == location["page_end"] == index
        span = location["spans"][0]
        assert page_texts[index][span["page_char_start"]:span["page_char_end"]] == paragraph.text
        assert book.document["text"][location["source_char_start"]:location["source_char_end"]] == paragraph.text
        assert location["utf8_byte_basis"] == "extracted_text"
    without_labels = SafeSourceReader().inspect(make_pdf(tmp_path / "unlabeled.pdf"))
    assert all(p["page_label"] is None for p in without_labels.document["pages"])


def test_pdf_mixed_empty_pages_explicit_warning_but_image_only_refuses(tmp_path):
    book = SafeSourceReader().inspect(make_pdf(tmp_path / "mixed.pdf", [["Invented text."], []]))
    assert len(book.sections) == 2 and not book.sections[1].selected_by_default
    assert any("No text was extracted" in warning and "2" in warning for warning in book.warnings)
    blank = make_pdf(tmp_path / "blank.pdf", [[]])
    with pytest.raises(WispError) as error:
        SafeSourceReader().inspect(blank)
    assert error.value.code == "pdf_text_unavailable"
    assert "OCR" in error.value.message


def test_pdf_malformed_encrypted_and_page_content_limits_refuse(tmp_path, monkeypatch):
    from wisp_slice import sources
    malformed = tmp_path / "broken.pdf"
    malformed.write_bytes(b"%PDF-1.7\nnot a document")
    with pytest.raises(WispError, match="safely"):
        SafeSourceReader().inspect(malformed)
    path = make_pdf(tmp_path / "ordinary.pdf")
    encrypted = tmp_path / "encrypted.pdf"
    writer = PdfWriter(clone_from=PdfReader(path))
    writer.encrypt("invented-password")
    writer.write(encrypted)
    with pytest.raises(WispError) as error:
        SafeSourceReader().inspect(encrypted)
    assert error.value.code == "encrypted_pdf_not_supported"
    for setting, value, code in [("MAX_PDF_PAGES", 1, "pdf_page_limit"),
                                  ("MAX_PDF_PAGE_CONTENT_BYTES", 1, "pdf_content_limit")]:
        with monkeypatch.context() as patch:
            patch.setattr(sources, setting, value)
            with pytest.raises(WispError) as error:
                SafeSourceReader().inspect(path)
            assert error.value.code == code


def test_retained_text_is_bounded_immutable_verified_and_available_without_original(tmp_path):
    path = tmp_path / "original.txt"
    text = "Red source.\n\nBlue source.\n"
    path.write_bytes(text.encode("utf-8"))
    library = LibraryStore(tmp_path / "private")
    source = library.import_source(str(path))
    assert source["title"] == "original" and source["format"] == "txt"
    assert source["source_path"].endswith(".txt")
    assert path.read_bytes() == text.encode("utf-8")
    extraction_id, source_id = source["extraction_id"], source["source_id"]
    inspected = library.inspect_source(source_id)
    assert inspected["preview"]["review_required"] and inspected["preview"]["total"] == 2
    from pathlib import Path
    Path(source["source_path"]).unlink()
    path.unlink()
    assert library.read_source(source_id)["text"] == text
    first = library.read_source(source_id, extraction_id, offset=0, limit=4)
    assert first["text"] == "Red " and first["next_offset"] == 4 and first["total"] == len(text)
    with pytest.raises(WispError):
        library.read_source(source_id, extraction_id, limit=24001)
    with pytest.raises(WispError):
        library.read_source("source-" + "f" * 24, extraction_id)
    artifact = library.root / "library" / "Extracted" / (extraction_id + ".json")
    envelope = json.loads(artifact.read_text(encoding="utf-8"))
    envelope["payload"]["text"] = "Changed invented text."
    artifact.write_text(json.dumps(envelope), encoding="utf-8")
    with pytest.raises(WispError) as error:
        library.read_source(source_id, extraction_id)
    assert error.value.code == "source_text_changed"


def test_dense_source_reader_preserves_all_text_and_reports_bounded_location_metadata(tmp_path):
    path = tmp_path / "Dense.txt"
    text = "".join(f"Line {i}.\n\n" for i in range(500))
    path.write_bytes(text.encode("utf-8"))
    library = LibraryStore(tmp_path / "private")
    source = library.import_source(str(path))
    result = library.read_source(source["source_id"])
    assert result["text"] == text and result["next_offset"] is None
    assert len(result["paragraphs"]) == 200 and result["paragraph_metadata_has_more"]
    preview = library.inspect_source(source["source_id"])["preview"]
    assert preview["shown"] == 20 and preview["total"] == 500 and preview["has_more"]


@pytest.mark.parametrize("format_name", ["txt", "pdf"])
def test_inspect_review_index_cache_and_source_read_http_without_embedding_on_preview(tmp_path, format_name):
    path = tmp_path / ("Invented source." + format_name)
    if format_name == "txt":
        path.write_text("Red planet.\n\nBlue moon.", encoding="utf-8")
    else:
        make_pdf(path)
    provider = FakeEmbedder()
    engine = WispEngine(store=CacheStore(tmp_path / "private"), embedder=provider, pos_extractor=FakeCandidates())
    app = create_app(engine, cache_store=engine.store)
    with TestClient(app) as client:
        imported = client.post("/v1/library/sources/import", json={"path": str(path)})
        assert imported.status_code == 201, imported.text
        source = imported.json()["source"]
        updated = client.put("/v1/library/sources/" + source["source_id"], json={"title": "Reviewed editable title", "authors": ["Invented author"], "metadata": {}, "expected_revision": source["revision"]})
        assert updated.status_code == 200
        inspected = client.post("/v1/books/inspect", json={"path": source["source_path"]}).json()
        assert inspected["book"]["title"] == "Reviewed editable title"
        assert inspected["preview"]["passages"] and provider.document_calls == 0
        request = {"path": source["source_path"], "selected_section_ids": [s["id"] for s in inspected["sections"] if s["selected_by_default"]], "expected_inspection_id": inspected["book"]["inspection_id"], "sentences_per_chunk": 1}
        prepared = client.post("/v1/books/index", json=request)
        assert prepared.status_code == 200, prepared.text
        book_id = prepared.json()["book"]["book_id"]
        cached = engine.store.load(book_id)
        assert cached.metadata["format"] == format_name
        assert engine.store.get_book_summary(book_id)["extraction_id"] == source["extraction_id"]
        assert cached.metadata["title"] == "Reviewed editable title"
        retained = client.get(f"/v1/library/sources/{source['source_id']}/text", params={"extraction_id": source["extraction_id"]}).json()
        for chunk in cached.paragraphs:
            loc = chunk["source"]
            assert chunk["text"] == retained["text"][loc["source_char_start"]:loc["source_char_end"]]
        replay = client.post("/v1/books/index", json=request)
        assert replay.status_code == 200 and replay.json()["book"]["cache_hit"] and provider.document_calls == 1
        wrong = {**request, "expected_inspection_id": "inspection-" + "0" * 20}
        assert client.post("/v1/books/index", json=wrong).status_code == 409
        assert provider.document_calls == 1


def test_epub_dispatch_preserves_public_cache_and_inspection_identity(tmp_path):
    path = make_epub(tmp_path / "legacy.epub", standard_sections())
    original, dispatched = SafeEpubReader().inspect(path), SafeSourceReader().inspect(path)
    assert dispatched.public_book() == original.public_book()
    assert [s.to_public() for s in dispatched.sections] == [s.to_public() for s in original.sections]
    selection = [s.id for s in original.sections if s.selected_by_default]
    paragraphs = original.selected_paragraphs(selection)
    spans = FakeCandidates().sentence_boundaries([p.text for p in paragraphs])
    original_chunks = build_embedding_chunks(paragraphs, spans, 1)
    for chunk in original_chunks:
        assert set(chunk.to_cache()["source"]) == {"href", "block_index", "paragraph_id", "paragraph_char_start", "paragraph_char_end", "sentence_start", "sentence_end"}
    assert [p.to_cache() for p in dispatched.selected_paragraphs(selection)] == [p.to_cache() for p in paragraphs]


def test_pdf_extraction_version_requires_new_review_and_preserves_old_index_and_text(tmp_path, monkeypatch):
    import pypdf
    from wisp_slice.indexing_jobs import IndexingJobs
    path = make_pdf(tmp_path / "Versioned.pdf")
    engine = WispEngine(store=CacheStore(tmp_path / "private"), embedder=FakeEmbedder(), pos_extractor=FakeCandidates())
    old = engine.inspect_book(str(path))
    selected = [s["id"] for s in old["sections"]]
    first = engine.index_book(str(path), selected, old["book"]["inspection_id"])["book"]
    checksums = engine.store.artifact_checksums(first["book_id"])
    monkeypatch.setattr(pypdf, "__version__", pypdf.__version__ + ".invented-policy-change")
    revised = engine.inspect_book(str(path))
    assert revised["book"]["content_sha256"] == old["book"]["content_sha256"]
    assert revised["book"]["inspection_id"] != old["book"]["inspection_id"]
    assert revised["book"]["extraction"]["extraction_id"] != old["book"]["extraction"]["extraction_id"]
    with pytest.raises(WispError) as error:
        IndexingJobs._source(path, old["book"]["inspection_id"])
    assert error.value.code == "inspection_changed"
    second = engine.index_book(str(path), selected, revised["book"]["inspection_id"])["book"]
    assert second["book_id"] != first["book_id"]
    assert engine.store.artifact_checksums(first["book_id"]) == checksums
    library = LibraryStore(engine.store.root)
    before = library.read_source(old["preview"]["source_id"], old["preview"]["extraction_id"])
    after = library.read_source(revised["preview"]["source_id"], revised["preview"]["extraction_id"])
    assert before["text"] == after["text"] and before["extraction"] != after["extraction"]


def test_backup_restore_keeps_txt_pdf_retained_reader_and_exact_prepared_artifacts(tmp_path):
    from wisp_slice.data_operations import DataOperationGate
    from wisp_slice.workspace_backup import WorkspaceBackup
    root = tmp_path / "private"
    engine = WispEngine(store=CacheStore(root), embedder=FakeEmbedder(), pos_extractor=FakeCandidates())
    library = LibraryStore(root)
    text = tmp_path / "Invented.txt"
    text.write_bytes(b"\xef\xbb\xbfRed source.\r\n\r\nBlue source.\r\n")
    sources, artifacts = [], {}
    for path in (text, make_pdf(tmp_path / "Invented.pdf", labels=True)):
        source = library.import_source(str(path))
        sources.append(source)
        review = engine.inspect_book(source["source_path"])
        indexed = engine.index_book(source["source_path"], [s["id"] for s in review["sections"]], review["book"]["inspection_id"])
        book_id = indexed["book"]["book_id"]
        artifacts[book_id] = engine.store.artifact_checksums(book_id)
    backup = WorkspaceBackup(root, DataOperationGate())
    saved = backup.create(backup_id="backup-" + "d" * 32, name="Invented new formats")
    destination = tmp_path / "restored"
    backup.restore(saved["archive_path"], destination=str(destination))
    restored = LibraryStore(destination)
    for source in sources:
        assert restored.read_source(source["source_id"], source["extraction_id"]) == library.read_source(source["source_id"], source["extraction_id"])
        assert restored.source_path(source["source_id"]).suffix == "." + source["format"]
    for book_id, expected in artifacts.items():
        assert CacheStore(destination).artifact_checksums(book_id) == expected


def test_pdf_reader_cross_page_context_is_independent_of_embedding_model(tmp_path):
    from .test_analysis import build
    analysis, store = build(tmp_path)
    analysis.library = LibraryStore(store.root)
    path = make_pdf(tmp_path / "Surrounding pages.pdf", [["Before the chosen page."], ["Selected passage."], ["After the chosen page."]], labels=True)
    source = analysis.library.import_source(str(path))
    inspected = analysis.engine.inspect_book(source["source_path"])
    indexed = analysis.engine.index_book(source["source_path"], [s["id"] for s in inspected["sections"]], inspected["book"]["inspection_id"])
    manifest = analysis.prepare_map({"book_ids": [indexed["book"]["book_id"]]})
    points = analysis.map_points(manifest["experiment_id"])["points"]
    anchor = next(point for point in points if point["source"]["page_index"] == 1)
    analysis.engine.provider_for_model = lambda _: (_ for _ in ()).throw(AssertionError("Reading cannot call a model"))
    from pathlib import Path
    Path(source["source_path"]).unlink()
    surrounding = analysis.read_surrounding(manifest["experiment_id"], anchor["passage_id"])
    assert surrounding["requires_model"] is False
    assert [page["page_index"] for page in surrounding["source_context"]["pages"]] == [0, 1, 2]
    assert "Before" in surrounding["source_context"]["text"] and "After" in surrounding["source_context"]["text"]
