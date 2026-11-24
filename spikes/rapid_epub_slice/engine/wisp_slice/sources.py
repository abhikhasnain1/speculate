"""Versioned TXT/PDF extraction behind the existing reviewed EPUB interface.

No OCR, page-layout reconstruction, text normalization, or silent truncation.
Only source-controlled text is returned; PDF actions and attachments are not run.
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import tempfile
from bisect import bisect_right
from dataclasses import dataclass, field
from pathlib import Path

from .constants import MAX_EXTRACTED_TEXT_CHARACTERS, MAX_PARAGRAPH_CHARACTERS, MAX_PARAGRAPHS_PER_BOOK
from .epub import Paragraph, ParsedBook, SafeEpubReader, Section, count_words
from .errors import WispError
from .textsplit import split_spans

SUPPORTED_SOURCE_SUFFIXES = frozenset({".epub", ".txt", ".pdf", ".md", ".markdown", ".docx"})
MAX_TEXT_SOURCE_BYTES = 32 * 1024 * 1024
MAX_PDF_SOURCE_BYTES = 64 * 1024 * 1024
MAX_PDF_PAGES = 2000
MAX_PDF_PAGE_CONTENT_BYTES = 4 * 1024 * 1024
MAX_PDF_TOTAL_CONTENT_BYTES = 32 * 1024 * 1024
MAX_EXTRACTION_FILE_BYTES = 192 * 1024 * 1024
_EXTRACTION_ID = re.compile(r"extraction-[0-9a-f]{64}")
_SOURCE_ID = re.compile(r"source-[0-9a-f]{24}")
_LINE_BREAK = re.compile(r"\r\n|\r|\n")


def _canonical(value: object) -> bytes:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")


def _digest(value: object) -> str:
    return hashlib.sha256(_canonical(value)).hexdigest()


def _read_bytes(path: Path, maximum: int) -> bytes:
    try:
        if path.is_symlink() or not path.is_file():
            raise WispError("source_missing", "Choose an available regular source file, not a link.", status_code=404)
        if path.stat().st_size > maximum:
            raise WispError("source_too_large", f"This source exceeds the supported {maximum // (1024 * 1024)} MiB limit.", status_code=413)
        with path.open("rb") as stream:
            data = stream.read(maximum + 1)
        if len(data) > maximum:
            raise WispError("source_too_large", "The source grew beyond the supported size limit.", status_code=413)
        return data
    except WispError:
        raise
    except OSError as exc:
        raise WispError("source_unavailable", "The source could not be read. Check the selected file.", status_code=404) from exc


def _line_starts(text: str) -> tuple[int, ...]:
    return (0, *(match.end() for match in _LINE_BREAK.finditer(text)))


def _paragraph_ranges(text: str):
    """blank_line_v1: retain nonblank line terminators; leave separators in source."""
    start = None
    cursor = 0
    # Only CR, LF and CRLF delimit source lines. Other Unicode whitespace is
    # retained inside its line rather than inventing an unrecorded line break.
    ends = [match.end() for match in _LINE_BREAK.finditer(text)]
    if not ends or ends[-1] != len(text):
        ends.append(len(text))
    for end in ends:
        line = text[cursor:end]
        if line.strip():
            if start is None:
                start = cursor
        elif start is not None:
            yield start, cursor
            start = None
        cursor = end
    if start is not None:
        yield start, cursor


def _bounded_ranges(text: str):
    """Paragraph ranges; one longer than the safety limit is split at sentence boundaries, never truncated or refused."""
    for start, end in _paragraph_ranges(text):
        if end - start <= MAX_PARAGRAPH_CHARACTERS:
            yield start, end
        else:
            for a, b in split_spans(text[start:end], MAX_PARAGRAPH_CHARACTERS):
                yield start + a, start + b


@dataclass(slots=True)
class SourceParagraph(Paragraph):
    location: dict = field(default_factory=dict)
    document_line_starts: tuple[int, ...] = (0,)

    def source_for_slice(self, start: int, end: int) -> dict[str, object]:
        location = dict(self.location)
        base = int(location["source_char_start"])
        location.update(source_char_start=base + start, source_char_end=base + end,
                        source_utf8_start=int(location["source_utf8_start"]) + len(self.text[:start].encode("utf-8")),
                        source_utf8_end=int(location["source_utf8_start"]) + len(self.text[:end].encode("utf-8")),
                        line_start=bisect_right(self.document_line_starts, base + start),
                        line_end=bisect_right(self.document_line_starts, max(base + start, base + end - 1)))
        if location.get("format") == "pdf":
            page_start = int(location.pop("page_source_char_start"))
            location["spans"] = [{"page_index": location["page_index"], "page_label": location.get("page_label"),
                                  "page_char_start": base + start - page_start,
                                  "page_char_end": base + end - page_start,
                                  "source_char_start": base + start, "source_char_end": base + end}]
            location["page_start"] = location["page_index"]
            location["page_end"] = location["page_index"]
        return location

    def to_cache(self) -> dict[str, object]:
        return {"id": self.id, "section_id": self.section_id, "section_label": self.section_label,
                "text": self.text, "source": {"href": self.href, "block_index": self.block_index,
                                                **self.source_for_slice(0, len(self.text))}}


@dataclass(slots=True)
class ParsedSourceBook(ParsedBook):
    source_format: str = "txt"
    extraction: dict = field(default_factory=dict)
    document: dict = field(default_factory=dict)

    @property
    def inspection_id(self) -> str:
        return "inspection-" + _digest({"source": self.content_sha256, "extraction": self.extraction})[:20]

    def public_book(self) -> dict[str, object]:
        return {"inspection_id": self.inspection_id, "content_sha256": self.content_sha256,
                "title": self.title, "authors": self.authors, "language": self.language,
                "epub_version": "", "format": self.source_format, "extraction": self.extraction}


class SafeSourceReader:
    """Keep the EPUB adapter and its existing identifiers byte-for-byte unchanged."""

    def inspect(self, source: str | os.PathLike[str]) -> ParsedBook:
        path = Path(source).expanduser()
        suffix = path.suffix.casefold()
        if suffix == ".epub":
            return SafeEpubReader().inspect(path)
        if suffix == ".txt":
            return self._text(path)
        if suffix == ".pdf":
            return self._pdf(path)
        if suffix in (".md", ".markdown"):
            return self._markdown(path)
        if suffix == ".docx":
            return self._docx(path)
        raise WispError("unsupported_source", "Choose an EPUB, Word, Markdown, strict UTF-8 TXT, or standard text-bearing PDF file.")

    def _parts_book(self, path: Path, raw: bytes, format_name: str, adapter: str, source, warnings: list[str]) -> "ParsedSourceBook":
        """A book made of heading sections (Markdown, Word): one part per section, joined by a blank line like PDF pages."""
        parts, pieces = [], []
        char_cursor = byte_cursor = 0
        for index, (label, text) in enumerate(source.parts):
            parts.append({"text": text, "source_char_start": char_cursor, "source_utf8_start": byte_cursor,
                          "section_id": f"{format_name}-section-{index:06d}", "label": label})
            pieces.append(text)
            char_cursor += len(text) + 2
            byte_cursor += len(text.encode("utf-8")) + 2
        text = "\n\n".join(pieces)
        settings = {"adapter": adapter, "version": 1, "paragraph_policy": "heading_sections_blank_line_v1",
                    "normalization": "none", "character_basis": "extracted_text", "utf8_byte_basis": "extracted_text"}
        return _build_book(path, raw, format_name, text, parts, settings, warnings, source.title or path.stem, list(source.authors))

    def _markdown(self, path: Path) -> "ParsedSourceBook":
        from .v2.markdown_text import read_markdown_source  # noqa: PLC0415
        raw = _read_bytes(path, MAX_TEXT_SOURCE_BYTES)
        source = read_markdown_source(path)
        return self._parts_book(path, raw, "md", "markdown_sections_v1", source,
                                ["Markdown marks are removed from the text; headings start the outline of the book."])

    def _docx(self, path: Path) -> "ParsedSourceBook":
        from .v2.docx_text import read_docx_source  # noqa: PLC0415
        raw = _read_bytes(path, MAX_TEXT_SOURCE_BYTES)
        source = read_docx_source(path)
        return self._parts_book(path, raw, "docx", "python_docx_v1", source,
                                ["Only the body text of the Word file is read: headings, paragraphs and table cells."])

    def _text(self, path: Path) -> ParsedSourceBook:
        raw = _read_bytes(path, MAX_TEXT_SOURCE_BYTES)
        bom = 3 if raw.startswith(b"\xef\xbb\xbf") else 0
        try:
            text = raw[bom:].decode("utf-8", errors="strict")
        except UnicodeDecodeError as exc:
            raise WispError("invalid_source_encoding", "This TXT file is not valid UTF-8. Save a UTF-8 copy and import it; no encoding was guessed.") from exc
        if "\x00" in text:
            raise WispError("invalid_text_source", "This TXT file contains null bytes and cannot be treated as ordinary UTF-8 text.")
        if not text.strip():
            raise WispError("no_usable_text", "This TXT file has no nonblank text to prepare.")
        settings = {"adapter": "strict_utf8_v1", "version": 1, "paragraph_policy": "blank_line_v1",
                    "encoding": "utf-8", "bom_bytes": bom, "normalization": "none",
                    "character_basis": "decoded_text_without_bom", "utf8_byte_basis": "original_file"}
        return _build_book(path, raw, "txt", text, [{"text": text, "source_char_start": 0, "section_id": "text-v1",
                            "label": "Text", "source_utf8_start": bom}], settings,
                           ["Review exact TXT paragraphs and line endings before preparation. Blank-line separators remain in the retained source."], path.stem, [])

    def _pdf(self, path: Path) -> ParsedSourceBook:
        import pypdf
        raw = _read_bytes(path, MAX_PDF_SOURCE_BYTES)
        if not raw.startswith(b"%PDF-"):
            raise WispError("invalid_pdf", "The selected file is not a supported PDF document.")
        try:
            reader = pypdf.PdfReader(io.BytesIO(raw), strict=True)
            if reader.is_encrypted:
                raise WispError("encrypted_pdf_not_supported", "Encrypted PDFs are not supported. Import an unencrypted text-bearing copy you are entitled to use.")
            if not 1 <= len(reader.pages) <= MAX_PDF_PAGES:
                raise WispError("pdf_page_limit", f"Prepare a PDF with 1–{MAX_PDF_PAGES} pages.", status_code=413)
            labels = reader.page_labels if "/PageLabels" in reader.trailer["/Root"] else [None] * len(reader.pages)
            parts, pieces, empty_pages = [], [], []
            char_cursor = byte_cursor = content_bytes = 0
            for index, page in enumerate(reader.pages):
                contents = page.get_contents()
                page_bytes = len(contents.get_data()) if contents is not None else 0
                content_bytes += page_bytes
                if page_bytes > MAX_PDF_PAGE_CONTENT_BYTES or content_bytes > MAX_PDF_TOTAL_CONTENT_BYTES:
                    raise WispError("pdf_content_limit", "This PDF's page content exceeds the bounded text-extraction limit. Use a simpler text-bearing PDF.", status_code=413)
                text = page.extract_text(extraction_mode="plain") or ""
                if "\x00" in text or any(0xD800 <= ord(char) <= 0xDFFF for char in text):
                    raise WispError("pdf_text_unavailable", "This PDF produced invalid text. Use a text-bearing copy with readable text; OCR and layout repair are not supported.")
                if not text.strip():
                    empty_pages.append(index + 1)
                if char_cursor + len(text) > MAX_EXTRACTED_TEXT_CHARACTERS:
                    raise WispError("source_text_limit", "This PDF exceeds the extracted-text safety limit.", status_code=413)
                label = str(labels[index]) if labels[index] is not None else None
                if label is not None and len(label) > 200:
                    raise WispError("pdf_page_label_limit", "A PDF page label exceeds the supported 200-character limit. No label was truncated.", status_code=413)
                parts.append({"text": text, "source_char_start": char_cursor, "source_utf8_start": byte_cursor,
                              "section_id": f"pdf-page-{index:06d}", "label": f"PDF page {index + 1}" + (f" · label {label}" if label else ""),
                              "page_index": index, "page_label": label})
                pieces.append(text)
                char_cursor += len(text) + 2
                byte_cursor += len(text.encode("utf-8")) + 2
            text = "\n\n".join(pieces)
            if not any(part["text"].strip() for part in parts):
                raise WispError("pdf_text_unavailable", "No usable text could be extracted. Scanned or image-only PDFs need a text-bearing version; this importer does not perform OCR.")
            metadata = reader.metadata
            title = str(metadata.title).strip()[:200] if metadata and metadata.title else path.stem
            authors = [str(metadata.author).strip()[:500]] if metadata and metadata.author and str(metadata.author).strip() else []
        except WispError:
            raise
        except Exception as exc:
            raise WispError("invalid_pdf", "The PDF could not be extracted safely. Use a standard unencrypted text-bearing PDF; OCR and complex-layout repair are not supported.") from exc
        settings = {"adapter": "pypdf_plain_v1", "version": 1, "library_version": pypdf.__version__,
                    "paragraph_policy": "page_local_blank_line_v1", "page_join_separator": "\n\n",
                    "normalization": "none", "utf8_byte_basis": "extracted_text", "character_basis": "extracted_text",
                    "cross_page_paragraphs": False, "ocr": False}
        warnings = ["PDF reading order and paragraphs are approximate. Review extracted text; tables, columns and scanned content are not reconstructed.",
                    "Passages stay within their actual PDF page. Surrounding pages remain readable; blank lines join retained pages explicitly."]
        if empty_pages:
            warnings.append(f"No text was extracted on {len(empty_pages)} page(s); page numbers: " + ", ".join(map(str, empty_pages[:30])) + (" …" if len(empty_pages) > 30 else ""))
        return _build_book(path, raw, "pdf", text, parts, settings, warnings, title, authors)


def _build_book(path, raw, format_name, text, parts, settings, warnings, title, authors):
    if len(text) > MAX_EXTRACTED_TEXT_CHARACTERS:
        raise WispError("source_text_limit", "The source exceeds the extracted-text safety limit.", status_code=413)
    fingerprint = hashlib.sha256(raw).hexdigest()
    extraction = {**settings, "source_sha256": fingerprint,
                  "text_sha256": hashlib.sha256(text.encode("utf-8")).hexdigest()}
    extraction_id = "extraction-" + _digest(extraction)
    extraction["extraction_id"] = extraction_id
    lines = _line_starts(text)
    sections, pages, ordinal = [], [], 0
    for section_index, part in enumerate(parts):
        paragraphs = []
        local_byte_cursor = local_char_cursor = 0
        for start, end in _bounded_ranges(part["text"]):
            value = part["text"][start:end]
            ordinal += 1
            if ordinal > MAX_PARAGRAPHS_PER_BOOK:
                raise WispError("source_paragraph_limit", "This source contains too many paragraphs for the supported preparation limit.", status_code=413)
            local_byte_cursor += len(part["text"][local_char_cursor:start].encode("utf-8"))
            source_start = part["source_char_start"] + start
            location = {"format": format_name, "content_sha256": fingerprint, "extraction_id": extraction_id,
                        "paragraph_ordinal": ordinal, "source_char_start": source_start, "source_char_end": part["source_char_start"] + end,
                        "source_utf8_start": part["source_utf8_start"] + local_byte_cursor,
                        "source_utf8_end": part["source_utf8_start"] + local_byte_cursor + len(value.encode("utf-8")),
                        "character_basis": settings["character_basis"], "utf8_byte_basis": settings["utf8_byte_basis"]}
            if format_name == "pdf":
                location.update(page_index=part["page_index"], page_label=part["page_label"], page_source_char_start=part["source_char_start"])
            paragraphs.append(SourceParagraph(f"{part['section_id']}:p{ordinal:06d}", part["section_id"], part["label"],
                                              value, "", ordinal, location, lines))
            local_byte_cursor += len(value.encode("utf-8"))
            local_char_cursor = end
        sections.append(Section(part["section_id"], section_index, "", part["label"], [], True, paragraphs,
                                sum(count_words(p.text) for p in paragraphs), bool(paragraphs), 1.0,
                                ["Exact extracted text; review before preparation." if paragraphs else "No extracted text on this page."]))
        if format_name == "pdf":
            pages.append({"page_index": part["page_index"], "page_label": part["page_label"],
                          "source_char_start": part["source_char_start"], "source_char_end": part["source_char_start"] + len(part["text"])})
    if not ordinal:
        raise WispError("no_usable_text", "This source has no usable nonblank paragraphs.")
    document = {"schema_version": 1, "source_id": "source-" + fingerprint[:24], "content_sha256": fingerprint,
                "extraction_id": extraction_id, "format": format_name, "extraction": extraction, "text": text,
                "pages": pages, "paragraphs": [{"paragraph_id": p.id, "section_id": p.section_id, **p.source_for_slice(0, len(p.text))}
                                               for section in sections for p in section.paragraphs]}
    return ParsedSourceBook(path, fingerprint, title[:200] or "Untitled source", authors, None, "", sections, warnings,
                            format_name, extraction, document)


def inspection_preview(book: ParsedBook) -> dict | None:
    if not isinstance(book, ParsedSourceBook):
        return None
    paragraphs = [p for section in book.sections for p in section.paragraphs]
    selected, characters = [], 0
    for paragraph in paragraphs[:20]:
        if selected and characters + len(paragraph.text) > 32_000:
            break
        selected.append(paragraph.to_cache())
        characters += len(paragraph.text)
    return {"format": book.source_format, "extraction_id": book.extraction["extraction_id"],
            "passages": selected, "shown": len(selected), "total": len(paragraphs),
            "has_more": len(selected) < len(paragraphs), "source_id": book.document["source_id"],
            "policy": book.extraction["paragraph_policy"], "review_required": True}


def retain_extraction(root: Path, book: ParsedBook) -> None:
    if not isinstance(book, ParsedSourceBook):
        return
    directory = Path(root) / "library" / "Extracted"
    if directory.is_symlink() or directory.parent.is_symlink():
        raise WispError("unsafe_extraction_path", "Extracted text must stay in private managed storage.", status_code=409)
    directory.mkdir(parents=True, exist_ok=True)
    destination = directory / (book.extraction["extraction_id"] + ".json")
    envelope = _canonical({"sha256": _digest(book.document), "payload": book.document})
    if len(envelope) > MAX_EXTRACTION_FILE_BYTES:
        raise WispError("source_text_limit", "The retained extraction exceeds its storage safety limit.", status_code=413)
    if destination.exists():
        _read_extraction(root, book.document["source_id"], book.extraction["extraction_id"])
        return
    descriptor, temporary = tempfile.mkstemp(prefix=".extraction-", dir=directory)
    try:
        with os.fdopen(descriptor, "wb") as stream:
            stream.write(envelope)
            stream.flush()
            os.fsync(stream.fileno())
        try:
            os.link(temporary, destination)
        except FileExistsError:
            _read_extraction(root, book.document["source_id"], book.extraction["extraction_id"])
    finally:
        Path(temporary).unlink(missing_ok=True)


def _read_extraction(root: Path, source_id: str, extraction_id: str) -> dict:
    if (not isinstance(source_id, str) or not isinstance(extraction_id, str)
            or not _SOURCE_ID.fullmatch(source_id) or not _EXTRACTION_ID.fullmatch(extraction_id)):
        raise WispError("invalid_source_reference", "Choose a valid saved source and extraction identity.", status_code=422)
    path = Path(root) / "library" / "Extracted" / (extraction_id + ".json")
    try:
        if path.is_symlink() or path.parent.is_symlink() or path.parent.parent.is_symlink() or path.stat().st_size > MAX_EXTRACTION_FILE_BYTES:
            raise ValueError("invalid extraction artifact")
        envelope = json.loads(path.read_text(encoding="utf-8"))
        data = envelope["payload"]
        extraction_identity = {key: value for key, value in data["extraction"].items() if key != "extraction_id"}
        if (envelope["sha256"] != _digest(data) or data["source_id"] != source_id or data["extraction_id"] != extraction_id
                or data["extraction"]["extraction_id"] != extraction_id
                or extraction_id != "extraction-" + _digest(extraction_identity)
                or data["content_sha256"] != data["extraction"]["source_sha256"]
                or source_id != "source-" + data["content_sha256"][:24]
                or hashlib.sha256(data["text"].encode("utf-8")).hexdigest() != data["extraction"]["text_sha256"]):
            raise ValueError("changed extraction")
        return data
    except FileNotFoundError as exc:
        raise WispError("source_text_unavailable", "The retained extracted text is unavailable. Existing frozen passages remain readable.", status_code=404) from exc
    except (OSError, KeyError, TypeError, ValueError) as exc:
        raise WispError("source_text_changed", "The retained extracted text failed verification. Existing frozen passages were not changed.", status_code=409) from exc


def read_retained_source(root: Path, source_id: str, extraction_id: str, *, offset: int = 0, limit: int = 12000) -> dict:
    if type(offset) is not int or offset < 0 or type(limit) is not int or not 1 <= limit <= 24000:
        raise WispError("invalid_source_page", "Read 1–24,000 source characters from a nonnegative offset.", status_code=422)
    data = _read_extraction(root, source_id, extraction_id)
    text = data["text"]
    end = min(len(text), offset + limit)
    if offset > len(text):
        raise WispError("invalid_source_page", "This source offset is outside the retained text.", status_code=422)
    starts = _line_starts(text)
    paragraphs = [p for p in data["paragraphs"] if p["source_char_start"] < end and p["source_char_end"] > offset]
    return {"source_id": source_id, "extraction_id": extraction_id, "format": data["format"],
            "content_sha256": data["content_sha256"], "extraction": data["extraction"],
            "text": text[offset:end], "offset": offset, "next_offset": end if end < len(text) else None,
            "total": len(text), "line_start": bisect_right(starts, offset),
            "pages": [page for page in data["pages"] if page["source_char_start"] < end and page["source_char_end"] > offset],
            "paragraphs": paragraphs[:200], "paragraph_metadata_has_more": len(paragraphs) > 200}
