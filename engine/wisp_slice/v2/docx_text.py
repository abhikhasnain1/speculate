"""Word (.docx) files, read with python-docx (MIT).

Two readers share one safe opener:

* `read_docx_source` turns a book into text parts: every heading starts a part (so the outline of the book is its
  headings) and every non-empty paragraph, table cell and heading is a paragraph of the extracted text.
* `read_docx_text` reads a poem or other editable text: the lines are kept exactly (an empty paragraph is a blank
  line between stanzas, a soft line break stays a line break), and the title and poet come from the file when it
  has them, as for Markdown texts.

Only the text of the document body is read. Headers, footers, footnotes, comments, images and macros are not.
"""
from __future__ import annotations

import re
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ..errors import WispError

DOCX_SUFFIXES = (".docx",)
MAX_DOCX_BYTES = 32 * 1024 * 1024
MAX_DOCX_UNPACKED_BYTES = 256 * 1024 * 1024
MAX_DOCX_ENTRIES = 5000

_HEADING_STYLE = re.compile(r"^heading\s*\d", re.IGNORECASE)
_GENERIC_AUTHORS = {"python-docx", "user", "admin", "administrator", "author", "unknown", "microsoft", "microsoft office user",
                    "microsoft account", "owner", "word", "windows user", "default", "guest"}
_BY_LINE = re.compile(r"^\s*by[ \t]+(\S.{0,80}?)\s*$", re.IGNORECASE)


@dataclass
class DocxText:
    title: str | None
    authors: list[str] = field(default_factory=list)
    text: str = ""


@dataclass
class DocxSource:
    title: str | None
    authors: list[str]
    parts: list[tuple[str, str]]       # (label, text) per heading section, in reading order


def is_docx(path: Path) -> bool:
    return path.suffix.casefold() in DOCX_SUFFIXES


def _open(path: Path) -> Any:
    """The document, after checks that a damaged or hostile file cannot use unbounded memory."""
    try:
        if path.is_symlink() or not path.is_file():
            raise WispError("source_missing", "That file is not available as a regular file.", status_code=404)
        if path.stat().st_size > MAX_DOCX_BYTES:
            raise WispError("source_too_large", f"This Word file is larger than {MAX_DOCX_BYTES // (1024 * 1024)} MB.", status_code=413)
        with zipfile.ZipFile(path) as archive:
            infos = archive.infolist()
            if len(infos) > MAX_DOCX_ENTRIES or sum(i.file_size for i in infos) > MAX_DOCX_UNPACKED_BYTES:
                raise WispError("invalid_docx", "This Word file is larger inside than Speculate reads. Save a plain copy and try again.",
                                status_code=422)
            if "word/document.xml" not in {i.filename for i in infos}:
                raise WispError("invalid_docx", "This file is not a Word (.docx) document.", status_code=422)
        import docx  # noqa: PLC0415 - only loaded when a Word file is read
        return docx.Document(str(path))
    except WispError:
        raise
    except zipfile.BadZipFile as exc:
        raise WispError("invalid_docx", "This file is not a Word (.docx) document. Old .doc files must be saved as .docx first.",
                        status_code=422) from exc
    except OSError as exc:
        raise WispError("source_missing", "That file could not be read.", status_code=404) from exc
    except Exception as exc:
        raise WispError("invalid_docx", "This Word file could not be read. Save it again as .docx and try again.",
                        status_code=422) from exc


def _style(paragraph: Any) -> str:
    try:
        return str(paragraph.style.name or "")
    except Exception:
        return ""


def _real_author(value: str | None) -> list[str]:
    name = " ".join((value or "").split())
    return [name[:200]] if name and name.casefold() not in _GENERIC_AUTHORS else []


def _blocks(document: Any):
    """Paragraphs of the body and of its tables' cells, in order."""
    for block in document.iter_inner_content():
        if hasattr(block, "rows"):
            for row in block.rows:
                seen: set[int] = set()
                for cell in row.cells:
                    if id(cell._tc) in seen:            # a merged cell repeats
                        continue
                    seen.add(id(cell._tc))
                    yield from cell.paragraphs
        else:
            yield block


def _all_italic(paragraph: Any) -> bool:
    runs = [r for r in paragraph.runs if r.text.strip()]
    return bool(runs) and all(r.italic for r in runs)


def read_docx_source(path: Path) -> DocxSource:
    document = _open(path)
    parts: list[tuple[str, list[str]]] = []
    label, paragraphs = "Text", []
    title: str | None = None
    for paragraph in _blocks(document):
        text = paragraph.text.replace("\r", "\n").strip()
        if not text:
            continue
        name = _style(paragraph).casefold()
        if name == "title" and title is None:
            title = " ".join(text.split())
            continue
        if _HEADING_STYLE.match(name):
            if paragraphs:
                parts.append((label, paragraphs))
            label, paragraphs = " ".join(text.split())[:120], [text]
            continue
        paragraphs.append(text)
    if paragraphs:
        parts.append((label, paragraphs))
    joined = [(lab, "\n\n".join(paras)) for lab, paras in parts if any(p.strip() for p in paras)]
    if not joined:
        raise WispError("no_usable_text", "This Word file has no text to prepare.", status_code=422)
    core = document.core_properties
    title = title or " ".join((core.title or "").split()) or None
    return DocxSource(title[:200] if title else None, _real_author(core.author), joined)


def read_docx_text(path: Path) -> DocxText:
    document = _open(path)
    paragraphs = list(document.paragraphs)
    lines = [p.text.replace("\r", "\n") for p in paragraphs]
    index = next((i for i, line in enumerate(lines) if line.strip()), None)
    if index is None:
        raise WispError("invalid_text", "This Word file has no text.", status_code=422)
    title: str | None = None
    authors: list[str] = []
    start = 0
    first_style = _style(paragraphs[index]).casefold()
    if first_style == "title" or _HEADING_STYLE.match(first_style):
        title = " ".join(lines[index].split())
        start = index + 1
        nxt = next((i for i in range(start, len(lines)) if lines[i].strip()), None)
        if nxt is not None and "\n" not in lines[nxt].strip():
            by = _BY_LINE.match(lines[nxt])
            if _style(paragraphs[nxt]).casefold() == "subtitle" or by or (
                    _all_italic(paragraphs[nxt]) and len(lines[nxt].strip()) <= 80):
                authors = [" ".join((by.group(1) if by else lines[nxt]).split())]
                start = nxt + 1
    core = document.core_properties
    if title is None:
        title = " ".join((core.title or "").split()) or None
    if not authors:
        authors = _real_author(core.author)
    body = "\n".join(lines[start:]).lstrip("\n").rstrip()
    if not body.strip():
        raise WispError("invalid_text", "This Word file has no text after its title.", status_code=422)
    return DocxText((title or path.stem)[:200], authors, body)
