from __future__ import annotations

import stat
import zipfile

import pytest

import wisp_slice.epub as epub_module
from wisp_slice.epub import Paragraph, SafeEpubReader, build_embedding_chunks
from wisp_slice.errors import WispError

from .helpers import make_epub, standard_sections


def test_sentence_windows_partition_each_source_paragraph_with_exact_offsets():
    paragraphs = [
        Paragraph("p1", "s1", "One", "One.  Two! Three?", "one.xhtml", 3),
        Paragraph("p2", "s1", "One", "Four. Five.", "one.xhtml", 4),
    ]
    boundaries = [[(0, 4), (6, 10), (11, 17)], [(0, 5), (6, 11)]]

    chunks = build_embedding_chunks(paragraphs, boundaries, sentences_per_chunk=2)

    first_paragraph = [chunk for chunk in chunks if chunk.paragraph_id == "p1"]
    second_paragraph = [chunk for chunk in chunks if chunk.paragraph_id == "p2"]
    assert "".join(chunk.text for chunk in first_paragraph) == paragraphs[0].text
    assert "".join(chunk.text for chunk in second_paragraph) == paragraphs[1].text
    assert [chunk.text for chunk in first_paragraph] == ["One.  Two! ", "Three?"]
    assert [chunk.sentence_count for chunk in first_paragraph] == [2, 1]
    assert [chunk.word_count for chunk in first_paragraph] == [2, 1]
    assert first_paragraph[0].paragraph_char_start == 0
    assert first_paragraph[0].paragraph_char_end == 11
    assert first_paragraph[1].paragraph_char_start == 11
    assert first_paragraph[1].paragraph_char_end == len(paragraphs[0].text)
    assert all(chunk.section_id == "s1" for chunk in chunks)


def test_zero_sentence_window_preserves_source_paragraphs_as_embedding_units():
    paragraph = Paragraph("p1", "s1", "One", "One. Two.", "one.xhtml", 1)

    chunks = build_embedding_chunks([paragraph], [[(0, 4), (5, 9)]], sentences_per_chunk=0)

    assert len(chunks) == 1
    assert chunks[0].id == paragraph.id
    assert chunks[0].text == paragraph.text
    assert chunks[0].sentence_count == 2
    assert chunks[0].to_cache()["source"] == {
        "href": "one.xhtml",
        "block_index": 1,
        "paragraph_id": "p1",
        "paragraph_char_start": 0,
        "paragraph_char_end": len(paragraph.text),
        "sentence_start": 0,
        "sentence_end": 2,
    }


def test_invalid_sentence_offsets_are_rejected_without_content_in_error():
    paragraph = Paragraph("p1", "s1", "One", "private marker.", "one.xhtml", 1)

    with pytest.raises(WispError) as error:
        build_embedding_chunks([paragraph], [[(0, 8), (7, 15)]], sentences_per_chunk=1)

    assert error.value.code == "invalid_sentence_boundaries"
    assert "private marker" not in str(error.value)


def test_epub3_story_boundaries_are_reviewable_and_dense_afterword_is_excluded(tmp_path):
    source = make_epub(tmp_path / "story.epub", standard_sections())

    book = SafeEpubReader().inspect(source)

    assert book.title == "Synthetic Orbit"
    assert book.authors == ["Example Writer"]
    assert book.language == "en"
    assert book.epub_version == "3.0"
    selected = [section for section in book.sections if section.selected_by_default]
    assert [section.label for section in selected] == ["Chapter One", "Chapter Two"]
    afterword = next(section for section in book.sections if section.label == "Afterword")
    assert not afterword.selected_by_default
    assert "front/back-matter filename or heading" in afterword.reasons
    assert all(section.reasons for section in book.sections)
    assert all(0.0 <= section.confidence <= 1.0 for section in book.sections)
    assert "heuristic" in book.warnings[-1].casefold()


def test_selected_paragraphs_follow_spine_order_and_reject_unknown_ids(tmp_path):
    book = SafeEpubReader().inspect(make_epub(tmp_path / "story.epub", standard_sections()))
    chapters = [section for section in book.sections if section.selected_by_default]

    paragraphs = book.selected_paragraphs([chapters[1].id, chapters[0].id])

    assert paragraphs[0].section_id == chapters[0].id
    with pytest.raises(WispError, match="selected sections") as error:
        book.selected_paragraphs(["s9999-missing"])
    assert error.value.code == "unknown_section"


def test_epub2_ncx_labels_are_resolved_without_loading_its_external_dtd(tmp_path):
    source = make_epub(
        tmp_path / "epub2.epub",
        standard_sections()[:3],
        version="2.0",
        use_ncx=True,
    )

    book = SafeEpubReader().inspect(source)

    assert book.epub_version == "2.0"
    assert book.sections[1].label == "NCX Chapter One"


def test_structural_semantics_on_section_descendant_are_used(tmp_path):
    sections = standard_sections()
    sections[3]["filename"] = "text/neutral-ending.xhtml"
    sections[3]["label"] = "Closing Material"
    sections[3]["semantic"] = "backmatter afterword"
    sections[3]["semantic_container"] = True
    book = SafeEpubReader().inspect(make_epub(tmp_path / "nested-semantics.epub", sections))

    ending = next(section for section in book.sections if section.label == "Closing Material")

    assert "backmatter" in ending.semantic_types
    assert "afterword" in ending.semantic_types
    assert not ending.selected_by_default


@pytest.mark.parametrize(
    ("member_name", "expected_code"),
    [("../escape.xhtml", "unsafe_archive"), ("C:/escape.xhtml", "unsafe_archive")],
)
def test_archive_rejects_traversal_and_absolute_members(tmp_path, member_name, expected_code):
    source = tmp_path / "unsafe.epub"
    with zipfile.ZipFile(source, "w") as archive:
        archive.writestr("mimetype", "application/epub+zip")
        archive.writestr(member_name, "unsafe")
    with pytest.raises(WispError) as error:
        SafeEpubReader().inspect(source)
    assert error.value.code == expected_code


def test_archive_rejects_case_insensitive_duplicate_members(tmp_path):
    source = tmp_path / "duplicate.epub"
    with zipfile.ZipFile(source, "w") as archive:
        archive.writestr("mimetype", "application/epub+zip")
        archive.writestr("OPS/Text.xhtml", "one")
        archive.writestr("ops/text.xhtml", "two")
    with pytest.raises(WispError) as error:
        SafeEpubReader().inspect(source)
    assert error.value.code == "unsafe_archive"


def test_archive_rejects_symlinks(tmp_path):
    source = tmp_path / "symlink.epub"
    info = zipfile.ZipInfo("OPS/link.xhtml")
    info.create_system = 3
    info.external_attr = (stat.S_IFLNK | 0o777) << 16
    with zipfile.ZipFile(source, "w") as archive:
        archive.writestr("mimetype", "application/epub+zip")
        archive.writestr(info, "target")
    with pytest.raises(WispError) as error:
        SafeEpubReader().inspect(source)
    assert error.value.code == "unsafe_archive"


def test_package_rejects_repeated_or_excessive_spine_items(tmp_path, monkeypatch):
    repeated = make_epub(
        tmp_path / "repeated-spine.epub",
        standard_sections(),
        repeat_first_spine=True,
    )
    with pytest.raises(WispError) as repeated_error:
        SafeEpubReader().inspect(repeated)
    assert repeated_error.value.code == "invalid_epub"

    monkeypatch.setattr(epub_module, "MAX_SPINE_ITEMS", 2)
    excessive = make_epub(tmp_path / "excessive-spine.epub", standard_sections())
    with pytest.raises(WispError) as excessive_error:
        SafeEpubReader().inspect(excessive)
    assert excessive_error.value.code == "unsafe_package"


@pytest.mark.parametrize("use_ncx", [False, True], ids=["epub3-nav", "epub2-ncx"])
def test_package_rejects_excessive_navigation_candidates(tmp_path, monkeypatch, use_ncx):
    monkeypatch.setattr(epub_module, "MAX_NAVIGATION_CANDIDATES", 1)
    source = make_epub(
        tmp_path / f"excessive-navigation-{use_ncx}.epub",
        standard_sections(),
        version="2.0" if use_ncx else "3.0",
        use_ncx=use_ncx,
        extra_navigation_candidates=1,
    )

    with pytest.raises(WispError) as error:
        SafeEpubReader().inspect(source)

    assert error.value.code == "unsafe_package"


def test_archive_rejects_extreme_member_compression_ratio(tmp_path):
    source = tmp_path / "bomb.epub"
    with zipfile.ZipFile(source, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("mimetype", "application/epub+zip")
        archive.writestr("OPS/repeated.txt", "x" * (2 * 1024 * 1024))
    with pytest.raises(WispError) as error:
        SafeEpubReader().inspect(source)
    assert error.value.code == "unsafe_archive"


def test_package_document_rejects_dtd_and_entities(tmp_path):
    declaration = '<!DOCTYPE package [<!ENTITY secret SYSTEM "file:///local-secret">]>'
    source = make_epub(
        tmp_path / "entity.epub",
        standard_sections(),
        unsafe_opf_declaration=declaration,
    )
    with pytest.raises(WispError) as error:
        SafeEpubReader().inspect(source)
    assert error.value.code == "unsafe_xml"


def test_encrypted_spine_content_is_rejected(tmp_path):
    source = make_epub(
        tmp_path / "encrypted.epub",
        standard_sections(),
        encryption_ref="OPS/text/chapter-01.xhtml",
    )
    with pytest.raises(WispError) as error:
        SafeEpubReader().inspect(source)
    assert error.value.code == "encrypted_content_not_supported"


def test_rights_managed_epub_is_rejected(tmp_path):
    source = make_epub(tmp_path / "rights.epub", standard_sections(), rights=True)
    with pytest.raises(WispError) as error:
        SafeEpubReader().inspect(source)
    assert error.value.code == "drm_not_supported"


def test_fixed_layout_and_image_only_epubs_are_rejected(tmp_path):
    fixed = make_epub(tmp_path / "fixed.epub", standard_sections(), fixed_layout=True)
    ibooks_fixed = make_epub(
        tmp_path / "ibooks-fixed.epub",
        standard_sections(),
        ibooks_fixed_layout=True,
    )
    image = make_epub(tmp_path / "image.epub", standard_sections()[:2], image_only=True)
    wrapped_image = make_epub(
        tmp_path / "wrapped-image.epub",
        standard_sections()[:2],
        image_wrappers_only=True,
    )
    with pytest.raises(WispError) as fixed_error:
        SafeEpubReader().inspect(fixed)
    with pytest.raises(WispError) as ibooks_fixed_error:
        SafeEpubReader().inspect(ibooks_fixed)
    with pytest.raises(WispError) as image_error:
        SafeEpubReader().inspect(image)
    with pytest.raises(WispError) as wrapped_image_error:
        SafeEpubReader().inspect(wrapped_image)
    assert fixed_error.value.code == "fixed_layout_not_supported"
    assert ibooks_fixed_error.value.code == "fixed_layout_not_supported"
    assert image_error.value.code == "image_only_not_supported"
    assert wrapped_image_error.value.code == "image_only_not_supported"


def test_overlong_paragraph_is_split_at_sentences_not_refused(tmp_path, monkeypatch):
    sentences = [f"Sentence number {n} of one very long paragraph." for n in range(30)]
    long_sections = standard_sections()
    long_sections[1]["paragraphs"] = [" ".join(sentences)]
    monkeypatch.setattr(epub_module, "MAX_PARAGRAPH_CHARACTERS", 200)
    book = SafeEpubReader().inspect(make_epub(tmp_path / "long-paragraph.epub", long_sections))
    parts = [p for s in book.sections for p in s.paragraphs if p.text.startswith(("Sentence number", "Sentence"))]
    assert len(parts) > 1 and all(len(p.text) <= 200 for p in parts)
    assert len({p.id for p in parts}) == len(parts)
    assert " ".join(p.text for p in parts) == " ".join(sentences)   # nothing lost, nothing truncated
    assert all(p.text.endswith(".") for p in parts)                  # cut only at sentence ends


def test_book_text_limit_fails_before_embedding(tmp_path, monkeypatch):
    monkeypatch.setattr(epub_module, "MAX_PARAGRAPH_CHARACTERS", 16_000)
    monkeypatch.setattr(epub_module, "MAX_EXTRACTED_TEXT_CHARACTERS", 100)
    with pytest.raises(WispError) as book_error:
        SafeEpubReader().inspect(make_epub(tmp_path / "too-much-text.epub", standard_sections()))
    assert book_error.value.code == "book_text_limit"
