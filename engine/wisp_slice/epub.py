"""Defensive EPUB inspection and paragraph extraction.

The parser intentionally implements only the EPUB surface needed by the research
slice.  It never evaluates document instructions, JavaScript, DTDs, or external
resources.  The original archive remains untouched.
"""

from __future__ import annotations

import hashlib
import io
import os
import posixpath
import re
import stat
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable
from urllib.parse import unquote, urlsplit

from lxml import etree

from .constants import (
    MAX_ARCHIVE_BYTES,
    MAX_ARCHIVE_ENTRIES,
    MAX_EXTRACTED_TEXT_CHARACTERS,
    MAX_MANIFEST_ITEMS,
    MAX_MEMBER_BYTES,
    MAX_MEMBER_COMPRESSION_RATIO,
    MAX_NAVIGATION_CANDIDATES,
    MAX_PARAGRAPH_CHARACTERS,
    MAX_PARAGRAPHS_PER_BOOK,
    MAX_PARAGRAPHS_PER_SECTION,
    MAX_SPINE_ITEMS,
    MAX_TOTAL_COMPRESSION_RATIO,
    MAX_TOTAL_UNCOMPRESSED_BYTES,
    MAX_XML_BYTES,
)
from .errors import WispError
from .textsplit import split_spans

EPUB_NS = "http://www.idpf.org/2007/ops"
CONTAINER_NS = "urn:oasis:names:tc:opendocument:xmlns:container"
DC_NS = "http://purl.org/dc/elements/1.1/"

_WORD_RE = re.compile(r"[^\W_]+(?:['’\-][^\W_]+)*", re.UNICODE)
_SPACE_RE = re.compile(r"\s+")
_BAD_XML_RE = re.compile(br"<!\s*(?:ENTITY|DOCTYPE)\b", re.IGNORECASE)

_NARRATIVE_SEMANTICS = {
    "bodymatter",
    "chapter",
    "part",
    "prologue",
    "epilogue",
    "conclusion",
}
_FRONT_SEMANTICS = {
    "frontmatter",
    "cover",
    "titlepage",
    "copyright-page",
    "dedication",
    "toc",
    "foreword",
    "preface",
    "introduction",
}
_BACK_SEMANTICS = {
    "backmatter",
    "afterword",
    "acknowledgments",
    "bibliography",
    "colophon",
    "copyright-page",
    "endnotes",
    "footnotes",
    "glossary",
    "index",
}
_NEGATIVE_TOKENS = {
    "about the author",
    "about author",
    "acknowledgment",
    "acknowledgments",
    "acknowledgement",
    "acknowledgements",
    "advertisement",
    "also by",
    "afterword",
    "author",
    "author interview",
    "author note",
    "back matter",
    "bibliography",
    "book list",
    "colophon",
    "contents",
    "copyright",
    "cover",
    "dedication",
    "endnotes",
    "excerpt",
    "foreword",
    "front matter",
    "glossary",
    "imprint",
    "index",
    "interview",
    "introduction",
    "meet the author",
    "meet author",
    "newsletter",
    "notes",
    "other books",
    "praise",
    "preface",
    "preview",
    "sample",
    "table of contents",
    "title page",
}
_POSITIVE_TOKENS = {
    "chapter",
    "epilogue",
    "part",
    "prologue",
}


@dataclass(slots=True)
class Paragraph:
    id: str
    section_id: str
    section_label: str
    text: str
    href: str
    block_index: int

    def source_for_slice(self, start: int, end: int) -> dict[str, object]:
        """Optional format-specific provenance; legacy EPUB records stay unchanged."""
        return {}

    def to_cache(self) -> dict[str, object]:
        return {
            "id": self.id,
            "section_id": self.section_id,
            "section_label": self.section_label,
            "text": self.text,
            "source": {"href": self.href, "block_index": self.block_index},
        }


@dataclass(slots=True)
class EmbeddingChunk:
    """One exact, non-overlapping slice of a canonical EPUB paragraph.

    ``paragraph_char_start`` and ``paragraph_char_end`` are Python/Godot Unicode
    codepoint offsets into ``Paragraph.text``. Sentence windows partition one
    source paragraph and never cross into another paragraph.
    """

    id: str
    paragraph_id: str
    section_id: str
    section_label: str
    text: str
    href: str
    block_index: int
    paragraph_char_start: int
    paragraph_char_end: int
    sentence_start: int
    sentence_end: int
    sentence_count: int
    word_count: int
    source_details: dict[str, object] = field(default_factory=dict)

    def to_cache(self) -> dict[str, object]:
        return {
            "id": self.id,
            "paragraph_id": self.paragraph_id,
            "section_id": self.section_id,
            "section_label": self.section_label,
            "text": self.text,
            "word_count": self.word_count,
            "sentence_count": self.sentence_count,
            "source": {
                **self.source_details,
                "href": self.href,
                "block_index": self.block_index,
                "paragraph_id": self.paragraph_id,
                "paragraph_char_start": self.paragraph_char_start,
                "paragraph_char_end": self.paragraph_char_end,
                "sentence_start": self.sentence_start,
                "sentence_end": self.sentence_end,
            },
        }


@dataclass(slots=True)
class Section:
    id: str
    spine_index: int
    href: str
    label: str
    semantic_types: list[str]
    linear: bool
    paragraphs: list[Paragraph] = field(default_factory=list)
    word_count: int = 0
    selected_by_default: bool = False
    confidence: float = 0.0
    reasons: list[str] = field(default_factory=list)
    excluded_by_semantics: bool = False

    def to_public(self) -> dict[str, object]:
        return {
            "id": self.id,
            "spine_index": self.spine_index,
            "href": self.href,
            "label": self.label,
            "semantic_types": self.semantic_types,
            "word_count": self.word_count,
            "paragraph_count": len(self.paragraphs),
            "selected_by_default": self.selected_by_default,
            "confidence": self.confidence,
            "reasons": self.reasons,
        }


@dataclass(slots=True)
class ParsedBook:
    source_path: Path
    content_sha256: str
    title: str
    authors: list[str]
    language: str | None
    epub_version: str
    sections: list[Section]
    warnings: list[str]

    @property
    def inspection_id(self) -> str:
        return f"inspection-{self.content_sha256[:20]}"

    def public_book(self) -> dict[str, object]:
        return {
            "inspection_id": self.inspection_id,
            "content_sha256": self.content_sha256,
            "title": self.title,
            "authors": self.authors,
            "language": self.language,
            "epub_version": self.epub_version,
        }

    def selected_paragraphs(self, selected_section_ids: Iterable[str]) -> list[Paragraph]:
        requested = list(dict.fromkeys(selected_section_ids))
        known = {section.id: section for section in self.sections}
        unknown = sorted(set(requested) - set(known))
        if unknown:
            raise WispError(
                "unknown_section",
                "One or more selected sections do not belong to this book inspection.",
                context={"section_ids": unknown},
            )
        if not requested:
            raise WispError("no_sections_selected", "Select at least one story section before indexing.")
        selected = set(requested)
        paragraphs = [
            paragraph
            for section in self.sections
            if section.id in selected
            for paragraph in section.paragraphs
        ]
        if not paragraphs:
            raise WispError(
                "no_story_text",
                "The selected sections contain no usable paragraph text.",
            )
        return paragraphs


def build_embedding_chunks(
    paragraphs: list[Paragraph],
    sentence_boundaries: list[list[tuple[int, int]]],
    sentences_per_chunk: int,
) -> list[EmbeddingChunk]:
    """Create paragraph chunks or exact sentence windows without crossing paragraphs.

    A value of ``0`` preserves each source paragraph as one embedding unit. A
    positive value partitions each paragraph into consecutive windows containing
    at most that many sentence spans. Inter-sentence whitespace is assigned to the
    preceding window so concatenating a paragraph's chunks reproduces its exact
    canonical text.
    """
    if len(paragraphs) != len(sentence_boundaries):
        raise WispError(
            "sentence_boundary_mismatch",
            "Sentence analysis did not return one result for every source paragraph.",
            status_code=500,
        )

    chunks: list[EmbeddingChunk] = []
    for paragraph, raw_boundaries in zip(paragraphs, sentence_boundaries, strict=True):
        boundaries = _validate_sentence_boundaries(paragraph.text, raw_boundaries)
        if sentences_per_chunk == 0:
            chunks.append(
                _embedding_chunk(
                    paragraph,
                    chunk_index=None,
                    start=0,
                    end=len(paragraph.text),
                    sentence_start=0,
                    sentence_end=len(boundaries),
                )
            )
            continue

        for sentence_start in range(0, len(boundaries), sentences_per_chunk):
            sentence_end = min(sentence_start + sentences_per_chunk, len(boundaries))
            # Partition the full paragraph rather than dropping whitespace between
            # spaCy sentence spans. The first/last windows also retain any edge text.
            start = 0 if sentence_start == 0 else boundaries[sentence_start][0]
            end = (
                len(paragraph.text)
                if sentence_end == len(boundaries)
                else boundaries[sentence_end][0]
            )
            chunks.append(
                _embedding_chunk(
                    paragraph,
                    chunk_index=sentence_start // sentences_per_chunk,
                    start=start,
                    end=end,
                    sentence_start=sentence_start,
                    sentence_end=sentence_end,
                )
            )
    return chunks


def _embedding_chunk(
    paragraph: Paragraph,
    *,
    chunk_index: int | None,
    start: int,
    end: int,
    sentence_start: int,
    sentence_end: int,
) -> EmbeddingChunk:
    text = paragraph.text[start:end]
    return EmbeddingChunk(
        id=paragraph.id if chunk_index is None else f"{paragraph.id}:c{chunk_index:04d}",
        paragraph_id=paragraph.id,
        section_id=paragraph.section_id,
        section_label=paragraph.section_label,
        text=text,
        href=paragraph.href,
        block_index=paragraph.block_index,
        paragraph_char_start=start,
        paragraph_char_end=end,
        sentence_start=sentence_start,
        sentence_end=sentence_end,
        sentence_count=sentence_end - sentence_start,
        word_count=_word_count(text),
        source_details=paragraph.source_for_slice(start, end),
    )


def _validate_sentence_boundaries(
    text: str, boundaries: list[tuple[int, int]]
) -> list[tuple[int, int]]:
    if not boundaries:
        return [(0, len(text))]
    validated: list[tuple[int, int]] = []
    previous_end = 0
    for boundary in boundaries:
        if (
            not isinstance(boundary, (tuple, list))
            or len(boundary) != 2
            or type(boundary[0]) is not int
            or type(boundary[1]) is not int
        ):
            valid = False
        else:
            start, end = boundary
            valid = 0 <= previous_end <= start < end <= len(text)
        if not valid:
            raise WispError(
                "invalid_sentence_boundaries",
                "Sentence analysis returned invalid source offsets.",
                status_code=500,
            )
        validated.append((start, end))
        previous_end = end
    return validated


@dataclass(slots=True)
class _ManifestItem:
    id: str
    member: str
    media_type: str
    properties: set[str]


class SafeEpubReader:
    """Read an EPUB without extracting archive members to the filesystem."""

    def inspect(self, source: str | os.PathLike[str]) -> ParsedBook:
        path = Path(source).expanduser()
        if not path.is_file():
            raise WispError("source_missing", "The selected EPUB file is unavailable.", status_code=404)
        if path.suffix.casefold() != ".epub":
            raise WispError("unsupported_source", "The selected source must be an EPUB file.")

        archive_bytes = self._read_source(path)
        content_hash = hashlib.sha256(archive_bytes).hexdigest()
        try:
            with zipfile.ZipFile(io.BytesIO(archive_bytes), "r") as archive:
                members, warnings = self._validate_archive(archive)
                return self._parse_archive(path, content_hash, archive, members, warnings)
        except WispError:
            raise
        except (zipfile.BadZipFile, zipfile.LargeZipFile, OSError) as exc:
            raise WispError("invalid_epub_archive", "The selected file is not a readable EPUB archive.") from exc

    @staticmethod
    def _read_source(path: Path) -> bytes:
        try:
            if path.stat().st_size > MAX_ARCHIVE_BYTES:
                raise WispError(
                    "unsafe_archive",
                    "The EPUB archive exceeds the safe source-size limit.",
                )
            with path.open("rb") as handle:
                data = handle.read(MAX_ARCHIVE_BYTES + 1)
            if len(data) > MAX_ARCHIVE_BYTES:
                raise WispError(
                    "unsafe_archive",
                    "The EPUB archive exceeds the safe source-size limit.",
                )
        except OSError as exc:
            raise WispError("source_unreadable", "The selected EPUB could not be read.") from exc
        return data

    def _validate_archive(
        self, archive: zipfile.ZipFile
    ) -> tuple[dict[str, zipfile.ZipInfo], list[str]]:
        infos = archive.infolist()
        if not infos or len(infos) > MAX_ARCHIVE_ENTRIES:
            raise WispError("unsafe_archive", "The EPUB archive has an unsafe number of entries.")

        members: dict[str, zipfile.ZipInfo] = {}
        canonical_names: set[str] = set()
        total_uncompressed = 0
        total_compressed = 0
        for info in infos:
            normalized = _normalize_member_name(info.filename)
            canonical = normalized.casefold()
            if canonical in canonical_names:
                raise WispError("unsafe_archive", "The EPUB archive contains duplicate member paths.")
            canonical_names.add(canonical)
            if info.flag_bits & 0x1:
                raise WispError("encrypted_archive", "Encrypted ZIP members are not supported.")
            unix_mode = info.external_attr >> 16
            if unix_mode and stat.S_ISLNK(unix_mode):
                raise WispError("unsafe_archive", "Symbolic links are not allowed in EPUB archives.")
            if info.is_dir():
                members[canonical] = info
                continue
            if info.file_size < 0 or info.file_size > MAX_MEMBER_BYTES:
                raise WispError("unsafe_archive", "An EPUB archive member exceeds the safe size limit.")
            total_uncompressed += info.file_size
            total_compressed += info.compress_size
            if total_uncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES:
                raise WispError("unsafe_archive", "The EPUB archive exceeds the safe expanded-size limit.")
            ratio = info.file_size / max(info.compress_size, 1)
            if info.file_size >= 1024 * 1024 and ratio > MAX_MEMBER_COMPRESSION_RATIO:
                raise WispError("unsafe_archive", "The EPUB archive contains an extreme compression ratio.")
            members[canonical] = info

        total_ratio = total_uncompressed / max(total_compressed, 1)
        if total_uncompressed >= 4 * 1024 * 1024 and total_ratio > MAX_TOTAL_COMPRESSION_RATIO:
            raise WispError("unsafe_archive", "The EPUB archive has an unsafe aggregate compression ratio.")

        warnings: list[str] = []
        mimetype_info = members.get("mimetype")
        if mimetype_info is None:
            warnings.append("The EPUB has no root mimetype member.")
        else:
            mimetype = self._read_member(archive, mimetype_info, max_bytes=256).strip()
            if mimetype != b"application/epub+zip":
                warnings.append("The root mimetype member is non-standard.")
        try:
            corrupt_member = archive.testzip()
        except (zipfile.BadZipFile, RuntimeError, OSError) as exc:
            raise WispError("invalid_epub_archive", "The EPUB archive failed its CRC check.") from exc
        if corrupt_member is not None:
            raise WispError("invalid_epub_archive", "The EPUB archive failed its CRC check.")
        return members, warnings

    def _parse_archive(
        self,
        path: Path,
        content_hash: str,
        archive: zipfile.ZipFile,
        members: dict[str, zipfile.ZipInfo],
        warnings: list[str],
    ) -> ParsedBook:
        if "meta-inf/rights.xml" in members:
            raise WispError("drm_not_supported", "DRM-managed EPUBs are not supported by this slice.")

        container_info = members.get("meta-inf/container.xml")
        if container_info is None:
            raise WispError("invalid_epub", "The EPUB container descriptor is missing.")
        container = _parse_xml(
            self._read_member(archive, container_info, max_bytes=MAX_XML_BYTES),
            "container descriptor",
        )
        rootfiles = container.xpath("//*[local-name()='rootfile']/@full-path")
        if not rootfiles:
            raise WispError("invalid_epub", "The EPUB package document is not declared.")
        opf_member = _normalize_member_name(str(rootfiles[0]))
        opf_info = members.get(opf_member.casefold())
        if opf_info is None:
            raise WispError("invalid_epub", "The declared EPUB package document is missing.")
        opf_data = self._read_member(archive, opf_info, max_bytes=MAX_XML_BYTES)
        opf = _parse_xml(opf_data, "package document")
        epub_version = (opf.get("version") or "unknown").strip()

        if self._is_fixed_layout(opf):
            raise WispError("fixed_layout_not_supported", "Fixed-layout EPUBs are not supported by this slice.")

        title = _first_text(opf.xpath("//*[local-name()='metadata']/*[local-name()='title']")) or "Untitled"
        authors = _all_text(opf.xpath("//*[local-name()='metadata']/*[local-name()='creator']"))
        language = _first_text(opf.xpath("//*[local-name()='metadata']/*[local-name()='language']"))

        manifest = self._read_manifest(opf, opf_member)
        spine_refs = self._read_spine(opf)
        spine_members = {
            manifest[idref].member.casefold()
            for idref, _linear in spine_refs
            if idref in manifest
            and manifest[idref].media_type in {"application/xhtml+xml", "text/html"}
        }
        if not spine_members:
            raise WispError("image_only_not_supported", "The EPUB has no text-based spine documents.")
        self._reject_encrypted_spine(archive, members, spine_members)

        nav_labels, landmarks = self._read_navigation(archive, members, manifest)
        ncx_labels = self._read_ncx(archive, members, opf, manifest)
        labels = {**ncx_labels, **nav_labels}

        sections: list[Section] = []
        total_paragraphs = 0
        total_text_characters = 0
        for spine_index, (idref, linear) in enumerate(spine_refs):
            item = manifest.get(idref)
            if item is None:
                warnings.append(f"Spine item {spine_index + 1} has no manifest entry.")
                continue
            if item.media_type not in {"application/xhtml+xml", "text/html"}:
                continue
            item_info = members.get(item.member.casefold())
            if item_info is None:
                warnings.append(f"Spine item {spine_index + 1} is missing from the archive.")
                continue
            document = _parse_content_document(
                self._read_member(archive, item_info, max_bytes=MAX_MEMBER_BYTES)
            )
            doc_label = labels.get(item.member) or _document_heading(document) or _fallback_label(item.member)
            semantics = sorted(
                set(item.properties)
                | _document_semantics(document)
                | set(landmarks.get(item.member, set()))
            )
            section_id = f"s{spine_index:04d}-{hashlib.sha1(item.member.encode('utf-8')).hexdigest()[:8]}"
            blocks = _paragraph_blocks(document)
            total_paragraphs += len(blocks)
            total_text_characters += sum(len(text) for _block_index, text in blocks)
            if total_paragraphs > MAX_PARAGRAPHS_PER_BOOK:
                raise WispError(
                    "book_text_limit",
                    "The EPUB contains too many paragraph blocks for this bounded slice.",
                )
            if total_text_characters > MAX_EXTRACTED_TEXT_CHARACTERS:
                raise WispError(
                    "book_text_limit",
                    "The EPUB contains more extracted text than this bounded slice can process safely.",
                )
            paragraphs = [
                Paragraph(
                    id=f"{section_id}:p{block_index:05d}" + (f"s{part:02d}" if part else ""),
                    section_id=section_id,
                    section_label=doc_label,
                    text=text,
                    href=item.member,
                    block_index=block_index,
                )
                for block_index, part, text in _numbered_parts(blocks)
            ]
            sections.append(
                Section(
                    id=section_id,
                    spine_index=spine_index,
                    href=item.member,
                    label=doc_label,
                    semantic_types=semantics,
                    linear=linear,
                    paragraphs=paragraphs,
                    word_count=sum(_word_count(p.text) for p in paragraphs),
                )
            )

        if not sections or not any(section.paragraphs for section in sections):
            raise WispError("image_only_not_supported", "The EPUB spine has no readable text documents.")
        self._infer_story_sections(sections)
        if not any(section.selected_by_default for section in sections):
            warnings.append("No story range was selected automatically; choose sections manually.")
        else:
            warnings.append("Automatic story boundaries are heuristic; review them before indexing.")
        return ParsedBook(
            source_path=path,
            content_sha256=content_hash,
            title=title,
            authors=authors,
            language=language,
            epub_version=epub_version,
            sections=sections,
            warnings=warnings,
        )

    @staticmethod
    def _read_manifest(opf: etree._Element, opf_member: str) -> dict[str, _ManifestItem]:
        manifest: dict[str, _ManifestItem] = {}
        elements = opf.xpath("//*[local-name()='manifest']/*[local-name()='item']")
        if len(elements) > MAX_MANIFEST_ITEMS:
            raise WispError("unsafe_package", "The EPUB manifest exceeds the safe item limit.")
        for element in elements:
            item_id = (element.get("id") or "").strip()
            href = (element.get("href") or "").strip()
            if not item_id or not href:
                continue
            if item_id in manifest:
                raise WispError("invalid_epub", "The EPUB manifest contains duplicate item identifiers.")
            member = _resolve_href(opf_member, href)
            manifest[item_id] = _ManifestItem(
                id=item_id,
                member=member,
                media_type=(element.get("media-type") or "").strip().casefold(),
                properties=set((element.get("properties") or "").split()),
            )
        return manifest

    @staticmethod
    def _read_spine(opf: etree._Element) -> list[tuple[str, bool]]:
        result: list[tuple[str, bool]] = []
        itemrefs = opf.xpath("//*[local-name()='spine']/*[local-name()='itemref']")
        if len(itemrefs) > MAX_SPINE_ITEMS:
            raise WispError("unsafe_package", "The EPUB spine exceeds the safe item limit.")
        seen: set[str] = set()
        for itemref in itemrefs:
            idref = (itemref.get("idref") or "").strip()
            if idref:
                if idref in seen:
                    raise WispError("invalid_epub", "The EPUB spine repeats a manifest item.")
                seen.add(idref)
                result.append((idref, (itemref.get("linear") or "yes").casefold() != "no"))
        if not result:
            raise WispError("invalid_epub", "The EPUB package has no reading-order spine.")
        return result

    @staticmethod
    def _is_fixed_layout(opf: etree._Element) -> bool:
        for meta in opf.xpath("//*[local-name()='metadata']/*[local-name()='meta']"):
            prop = (meta.get("property") or meta.get("name") or "").strip().casefold()
            value = ((meta.text or "") if meta.get("property") else (meta.get("content") or ""))
            value = value.strip().casefold()
            if prop in {"rendition:layout", "fixed-layout", "ibooks:fixed-layout"} and value in {
                "pre-paginated",
                "true",
                "yes",
            }:
                return True
        return False

    def _reject_encrypted_spine(
        self,
        archive: zipfile.ZipFile,
        members: dict[str, zipfile.ZipInfo],
        spine_members: set[str],
    ) -> None:
        encryption_info = members.get("meta-inf/encryption.xml")
        if encryption_info is None:
            return
        encryption = _parse_xml(
            self._read_member(archive, encryption_info, max_bytes=MAX_XML_BYTES),
            "encryption descriptor",
        )
        encrypted: set[str] = set()
        for uri in encryption.xpath("//*[local-name()='CipherReference']/@URI"):
            try:
                encrypted.add(_normalize_member_name(unquote(urlsplit(str(uri)).path)).casefold())
            except WispError:
                raise WispError("unsafe_archive", "The encryption descriptor contains an unsafe member path.")
        if encrypted & spine_members:
            raise WispError("encrypted_content_not_supported", "Encrypted story content is not supported.")

    def _read_navigation(
        self,
        archive: zipfile.ZipFile,
        members: dict[str, zipfile.ZipInfo],
        manifest: dict[str, _ManifestItem],
    ) -> tuple[dict[str, str], dict[str, set[str]]]:
        labels: dict[str, str] = {}
        landmarks: dict[str, set[str]] = {}
        nav_items = [item for item in manifest.values() if "nav" in item.properties]
        if len(nav_items) > MAX_NAVIGATION_CANDIDATES:
            raise WispError(
                "unsafe_package",
                "The EPUB declares too many navigation document candidates.",
            )
        for item in nav_items:
            info = members.get(item.member.casefold())
            if info is None:
                continue
            document = _parse_content_document(self._read_member(archive, info, max_bytes=MAX_XML_BYTES))
            for nav in document.xpath("//*[local-name()='nav']"):
                nav_types = _semantic_tokens(nav)
                is_landmarks = "landmarks" in nav_types
                is_toc = "toc" in nav_types or not nav_types
                for link in nav.xpath(".//*[local-name()='a'][@href]"):
                    try:
                        target = _resolve_href(item.member, link.get("href") or "")
                    except WispError:
                        continue
                    text = _clean_text("".join(link.itertext()))
                    if is_toc and text and target not in labels:
                        labels[target] = text
                    if is_landmarks:
                        landmarks.setdefault(target, set()).update(_semantic_tokens(link))
        return labels, landmarks

    def _read_ncx(
        self,
        archive: zipfile.ZipFile,
        members: dict[str, zipfile.ZipInfo],
        opf: etree._Element,
        manifest: dict[str, _ManifestItem],
    ) -> dict[str, str]:
        spine = next(iter(opf.xpath("//*[local-name()='spine']")), None)
        toc_id = spine.get("toc") if spine is not None else None
        items = [
            item
            for item in manifest.values()
            if item.media_type == "application/x-dtbncx+xml" or (toc_id and item.id == toc_id)
        ]
        if len(items) > MAX_NAVIGATION_CANDIDATES:
            raise WispError(
                "unsafe_package",
                "The EPUB declares too many NCX navigation document candidates.",
            )
        labels: dict[str, str] = {}
        for item in items:
            info = members.get(item.member.casefold())
            if info is None:
                continue
            ncx = _parse_xml(
                self._read_member(archive, info, max_bytes=MAX_XML_BYTES),
                "NCX navigation document",
                allow_doctype=True,
            )
            for point in ncx.xpath("//*[local-name()='navPoint']"):
                sources = point.xpath("./*[local-name()='content']/@src")
                if not sources:
                    continue
                try:
                    target = _resolve_href(item.member, str(sources[0]))
                except WispError:
                    continue
                label_nodes = point.xpath("./*[local-name()='navLabel']/*[local-name()='text']")
                text = _first_text(label_nodes)
                if text and target not in labels:
                    labels[target] = text
        return labels

    @staticmethod
    def _infer_story_sections(sections: list[Section]) -> None:
        scores: dict[str, float] = {}
        eligible: list[int] = []
        for index, section in enumerate(sections):
            semantics = {value.casefold() for value in section.semantic_types}
            descriptor = _token_descriptor(section.href, section.label)
            score = 0.0
            reasons: list[str] = []
            narrative = semantics & _NARRATIVE_SEMANTICS
            excluded = semantics & (_FRONT_SEMANTICS | _BACK_SEMANTICS)
            if narrative:
                score += 1.0
                reasons.append("explicit EPUB narrative semantics")
            if excluded:
                score -= 1.3
                reasons.append("explicit EPUB front/back-matter semantics")
            if _contains_token(descriptor, _POSITIVE_TOKENS):
                score += 0.55
                reasons.append("chapter-like filename or heading")
            if _contains_token(descriptor, _NEGATIVE_TOKENS):
                score -= 0.9
                reasons.append("front/back-matter filename or heading")
                section.excluded_by_semantics = True
            if excluded:
                section.excluded_by_semantics = True
            if not section.linear:
                score -= 0.35
                reasons.append("marked non-linear in the EPUB spine")
            if section.word_count >= 300 and len(section.paragraphs) >= 3:
                score += 0.35
                reasons.append("sustained paragraph-text density")
            elif section.word_count >= 80 and len(section.paragraphs) >= 2:
                score += 0.2
                reasons.append("paragraph-text density")
            elif section.word_count < 25:
                score -= 0.2
                reasons.append("very little paragraph text")
            scores[section.id] = score
            section.reasons = reasons or ["no strong structural signal"]
            section.confidence = round(max(0.05, min(0.99, 0.5 + abs(score) * 0.35)), 2)
            if (
                section.paragraphs
                and not section.excluded_by_semantics
                and (score >= 0.25 or bool(narrative))
            ):
                eligible.append(index)

        if not eligible:
            return
        first = min(eligible)
        last = max(eligible)
        # Explicit back matter is a hard end boundary even if a later preview is dense.
        for index in range(first + 1, len(sections)):
            if sections[index].excluded_by_semantics:
                last = min(last, index - 1)
                break
        for index, section in enumerate(sections):
            if not (first <= index <= last) or section.excluded_by_semantics or not section.paragraphs:
                continue
            score = scores[section.id]
            if score >= 0.25 or section.word_count >= 20:
                section.selected_by_default = True
                section.reasons.append("within inferred contiguous narrative range")

    @staticmethod
    def _read_member(archive: zipfile.ZipFile, info: zipfile.ZipInfo, *, max_bytes: int) -> bytes:
        if info.file_size > max_bytes:
            raise WispError("unsafe_archive", "An EPUB member exceeds its safe read limit.")
        try:
            with archive.open(info, "r") as handle:
                data = handle.read(max_bytes + 1)
        except (zipfile.BadZipFile, RuntimeError, OSError) as exc:
            raise WispError("invalid_epub_archive", "An EPUB archive member could not be verified.") from exc
        if len(data) > max_bytes:
            raise WispError("unsafe_archive", "An EPUB member exceeds its safe read limit.")
        return data


def _normalize_member_name(name: str) -> str:
    if not name or "\x00" in name:
        raise WispError("unsafe_archive", "The EPUB archive contains an invalid member path.")
    decoded = unquote(name).replace("\\", "/")
    if decoded.startswith("/") or re.match(r"^[A-Za-z]:", decoded):
        raise WispError("unsafe_archive", "Absolute paths are not allowed in EPUB archives.")
    parts = decoded.split("/")
    if any(part == ".." for part in parts):
        raise WispError("unsafe_archive", "Path traversal is not allowed in EPUB archives.")
    normalized = posixpath.normpath(decoded)
    if normalized in {"", ".", ".."} or normalized.startswith("../"):
        raise WispError("unsafe_archive", "The EPUB archive contains an invalid member path.")
    return normalized


def _resolve_href(base_member: str, href: str) -> str:
    parsed = urlsplit(href)
    if parsed.scheme or parsed.netloc:
        raise WispError("unsafe_archive", "External resources are not valid EPUB reading-order members.")
    target = unquote(parsed.path)
    if not target:
        target = posixpath.basename(base_member)
    joined = posixpath.join(posixpath.dirname(base_member), target)
    return _normalize_member_name(joined)


def _parse_xml(data: bytes, role: str, *, allow_doctype: bool = False) -> etree._Element:
    if len(data) > MAX_XML_BYTES:
        raise WispError("unsafe_xml", f"The EPUB {role} exceeds its safe size limit.")
    if _BAD_XML_RE.search(data) and not allow_doctype:
        raise WispError("unsafe_xml", f"DTD and entity declarations are not allowed in the EPUB {role}.")
    if re.search(br"<!\s*ENTITY\b", data, re.IGNORECASE):
        raise WispError("unsafe_xml", f"Entity declarations are not allowed in the EPUB {role}.")
    parser = etree.XMLParser(
        resolve_entities=False,
        load_dtd=False,
        no_network=True,
        recover=False,
        huge_tree=False,
        remove_comments=True,
    )
    try:
        return etree.fromstring(data, parser=parser)
    except (etree.XMLSyntaxError, ValueError) as exc:
        raise WispError("invalid_epub_xml", f"The EPUB {role} is malformed.") from exc


def _parse_content_document(data: bytes) -> etree._Element:
    if re.search(br"<!\s*ENTITY\b", data, re.IGNORECASE):
        raise WispError("unsafe_xml", "Entity declarations are not allowed in EPUB content documents.")
    parser = etree.HTMLParser(no_network=True, recover=True, huge_tree=False, remove_comments=True)
    try:
        document = etree.parse(io.BytesIO(data), parser=parser).getroot()
    except (etree.XMLSyntaxError, ValueError) as exc:
        raise WispError("invalid_epub_xml", "An EPUB content document is malformed.") from exc
    for node in document.xpath("//*[local-name()='script' or local-name()='style' or local-name()='noscript']"):
        parent = node.getparent()
        if parent is not None:
            parent.remove(node)
    return document


def _semantic_tokens(element: etree._Element) -> set[str]:
    value = element.get(f"{{{EPUB_NS}}}type") or element.get("epub:type") or ""
    return {token.casefold() for token in value.split() if token}


def _document_semantics(document: etree._Element) -> set[str]:
    semantics = _semantic_tokens(document)
    for body in document.xpath("//*[local-name()='body']"):
        semantics.update(_semantic_tokens(body))
        for element in body.xpath("./* | ./*/*"):
            if etree.QName(element).localname.casefold() in {"article", "div", "main", "section"}:
                semantics.update(_semantic_tokens(element))
    return semantics


def _document_heading(document: etree._Element) -> str | None:
    headings = document.xpath(
        "//*[local-name()='body']//*[local-name()='h1' or local-name()='h2' or "
        "local-name()='h3' or local-name()='h4' or local-name()='h5' or local-name()='h6']"
    )
    for heading in headings:
        text = _clean_text("".join(heading.itertext()))
        if text:
            return text[:200]
    titles = document.xpath("//*[local-name()='title']")
    return _first_text(titles)


def _paragraph_blocks(document: etree._Element) -> list[tuple[int, str]]:
    nodes = document.xpath(
        "//*[local-name()='body']//*[local-name()='p' or local-name()='blockquote' or local-name()='li']"
    )
    if len(nodes) > MAX_PARAGRAPHS_PER_SECTION * 2:
        raise WispError(
            "section_text_limit",
            "An EPUB section contains too many candidate paragraph blocks.",
        )
    blocks: list[tuple[int, str]] = []
    for source_index, node in enumerate(nodes):
        name = etree.QName(node).localname.casefold()
        if name in {"blockquote", "li"} and node.xpath(".//*[local-name()='p']"):
            continue
        text = _clean_text("".join(node.itertext()))
        if _word_count(text) >= 2:
            # An overlong paragraph is split at sentence boundaries (never truncated, never refused).
            for start, end in split_spans(text, MAX_PARAGRAPH_CHARACTERS):
                blocks.append((source_index, text[start:end].strip()))
            if len(blocks) > MAX_PARAGRAPHS_PER_SECTION:
                raise WispError(
                    "section_text_limit",
                    "An EPUB section contains too many paragraph blocks.",
                )
    if blocks:
        return blocks
    bodies = document.xpath("//*[local-name()='body']")
    if not bodies:
        return []
    fallback = _clean_text("".join(bodies[0].itertext()))
    if _word_count(fallback) < 5:
        return []
    return [(0, fallback[start:end].strip()) for start, end in split_spans(fallback, MAX_PARAGRAPH_CHARACTERS)]


def _numbered_parts(blocks: list[tuple[int, str]]) -> Iterable[tuple[int, int, str]]:
    """(block index, part number, text). The parts of one split paragraph are numbered from 1; others get 0."""
    run_start = 0
    while run_start < len(blocks):
        run_end = run_start
        while run_end + 1 < len(blocks) and blocks[run_end + 1][0] == blocks[run_start][0]:
            run_end += 1
        for position in range(run_start, run_end + 1):
            part = position - run_start + 1 if run_end > run_start else 0
            yield blocks[position][0], part, blocks[position][1]
        run_start = run_end + 1


def _clean_text(value: str) -> str:
    return _SPACE_RE.sub(" ", value).strip()


def _word_count(value: str) -> int:
    return len(_WORD_RE.findall(value))


def count_words(value: str) -> int:
    """Count source-observed lexical and numeric forms in canonical text."""
    return _word_count(value)


def _first_text(nodes: Iterable[etree._Element]) -> str | None:
    for node in nodes:
        text = _clean_text("".join(node.itertext()))
        if text:
            return text[:500]
    return None


def _all_text(nodes: Iterable[etree._Element]) -> list[str]:
    values: list[str] = []
    for node in nodes:
        text = _clean_text("".join(node.itertext()))
        if text and text not in values:
            values.append(text[:500])
    return values


def _fallback_label(member: str) -> str:
    stem = posixpath.splitext(posixpath.basename(member))[0]
    return re.sub(r"[_\-]+", " ", stem).strip() or "Untitled section"


def _token_descriptor(*values: str) -> str:
    joined = " ".join(values).casefold()
    return re.sub(r"[^a-z0-9]+", " ", joined).strip()


def _contains_token(descriptor: str, terms: set[str]) -> bool:
    padded = f" {descriptor} "
    return any(f" {term} " in padded for term in terms)
