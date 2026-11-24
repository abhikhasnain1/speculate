"""Markdown texts (editable poems): title and poet come from the file, the lines come through exactly as written.

The expected shape is the one most poem folders use:

    # Title

    *Poet*

    First line of the poem,
    second line...

A leading `---` front-matter block (`title:` and `author:` or `poet:`) is read too. Nothing in the poem itself is
touched: line breaks, blank lines between stanzas, indentation and trailing spaces all survive.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path

from ..errors import WispError

MARKDOWN_SUFFIXES = (".md", ".markdown")
MAX_MARKDOWN_BYTES = 8 * 1024 * 1024

_TITLE = re.compile(r"^\s{0,3}#{1,2}[ \t]+(.+?)[ \t]*#*[ \t]*$")
_POET = re.compile(r"^\s*(?:\*(?!\*)([^*].*?)\*|_(?!_)([^_].*?)_)\s*$")
_FRONT_KEY = re.compile(r"^\s*(title|author|authors|poet)\s*:\s*(.*?)\s*$", re.IGNORECASE)


@dataclass
class MarkdownText:
    title: str | None
    authors: list[str] = field(default_factory=list)
    text: str = ""


def is_markdown(path: Path) -> bool:
    return path.suffix.casefold() in MARKDOWN_SUFFIXES


def _unquote(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        return value[1:-1].strip()
    return value


def _poet_name(value: str) -> str:
    name = " ".join(value.split())
    return name[3:].strip() if name.casefold().startswith("by ") else name


def parse_markdown_text(raw: str) -> MarkdownText:
    lines = raw.splitlines(keepends=True)
    i, n = 0, len(lines)
    title: str | None = None
    authors: list[str] = []

    def skip_blank() -> None:
        nonlocal i
        while i < n and not lines[i].strip():
            i += 1

    skip_blank()
    if i < n and lines[i].strip() == "---":
        end = next((j for j in range(i + 1, n) if lines[j].strip() in ("---", "...")), None)
        if end is not None:
            for line in lines[i + 1:end]:
                found = _FRONT_KEY.match(line)
                if not found or not _unquote(found.group(2)):
                    continue
                if found.group(1).casefold() == "title":
                    title = title or _unquote(found.group(2))
                elif not authors:
                    authors = [_poet_name(_unquote(found.group(2)))]
            i = end + 1
            skip_blank()
    if i < n:
        match = _TITLE.match(lines[i].rstrip("\r\n"))
        if match:
            title = _unquote(match.group(1)) or title
            i += 1
            skip_blank()
    if i < n and not authors and title:
        match = _POET.match(lines[i].rstrip("\r\n"))
        if match:
            authors = [_poet_name(match.group(1) or match.group(2))]
            i += 1
            skip_blank()
    body = "".join(lines[i:]).rstrip()
    return MarkdownText(title or None, [a for a in authors if a], body)


def read_markdown_text(path: Path) -> MarkdownText:
    try:
        if path.stat().st_size > MAX_MARKDOWN_BYTES:
            raise WispError("source_too_large", "This Markdown file is larger than 8 MB.", status_code=413)
        raw = path.read_bytes().decode("utf-8-sig")
    except WispError:
        raise
    except UnicodeDecodeError as exc:
        raise WispError("invalid_text", "This Markdown file is not UTF-8 text. Save it as UTF-8 and try again.",
                        status_code=422) from exc
    except OSError as exc:
        raise WispError("source_missing", "That file could not be read.", status_code=404) from exc
    parsed = parse_markdown_text(raw)
    if not parsed.text.strip():
        raise WispError("invalid_text", "This Markdown file has no text after its title.", status_code=422)
    if parsed.title is None:
        parsed.title = path.stem
    return parsed


# ---- Markdown as a SOURCE (a book or an essay): paragraphs, with headings as the outline -----------------------------
_HEADING = re.compile(r"^\s{0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$")
_FENCE = re.compile(r"^\s{0,3}(```|~~~)")
_RULE = re.compile(r"^\s{0,3}([-*_][ \t]*){3,}$")
_IMAGE = re.compile(r"!\[[^\]]*\]\([^)]*\)")
_LINK = re.compile(r"\[([^\]]+)\]\([^)]*\)")
_BOLD = re.compile(r"(\*\*|__)(?=\S)(.+?)(?<=\S)\1")
_ITALIC_STAR = re.compile(r"\*(?=[^\s*])([^*\n]+?)(?<=[^\s*])\*")
_ITALIC_UNDER = re.compile(r"(?<![\w])_(?=[^\s_])([^_\n]+?)(?<=[^\s_])_(?![\w])")
_CODE = re.compile(r"`([^`\n]+)`")
_TAG = re.compile(r"</?[A-Za-z][^>\n]*>")
_QUOTE = re.compile(r"^\s{0,3}>[ \t]?")
_BULLET = re.compile(r"^\s{0,6}(?:[-*+]|\d{1,3}[.)])[ \t]+")


@dataclass
class MarkdownSource:
    title: str | None
    authors: list[str]
    parts: list[tuple[str, str]]       # (label, text) per heading section, in reading order


def _plain_line(line: str) -> str:
    line = _QUOTE.sub("", line)
    line = _BULLET.sub("", line)
    line = _IMAGE.sub("", line)
    line = _LINK.sub(r"\1", line)
    line = _BOLD.sub(r"\2", line)
    line = _ITALIC_STAR.sub(r"\1", line)
    line = _ITALIC_UNDER.sub(r"\1", line)
    line = _CODE.sub(r"\1", line)
    return _TAG.sub("", line).rstrip()


def parse_markdown_source(raw: str) -> MarkdownSource:
    """Paragraphs are separated by blank lines; every heading starts a new part and is kept as its first paragraph."""
    lines = raw.splitlines()
    i, n = 0, len(lines)
    title: str | None = None
    authors: list[str] = []
    while i < n and not lines[i].strip():
        i += 1
    if i < n and lines[i].strip() == "---":
        end = next((j for j in range(i + 1, n) if lines[j].strip() in ("---", "...")), None)
        if end is not None:
            for line in lines[i + 1:end]:
                found = _FRONT_KEY.match(line)
                if found and _unquote(found.group(2)):
                    if found.group(1).casefold() == "title":
                        title = title or _unquote(found.group(2))
                    elif not authors:
                        authors = [_poet_name(_unquote(found.group(2)))]
            i = end + 1
    # The title and poet lines at the top, read as a Markdown text reads them: "# Title" names the book, and an
    # italic line right under the title ("*Poet*", "_by Poet_") names its author instead of becoming a passage.
    j = i
    while j < n and not lines[j].strip():
        j += 1
    if j < n and title is None:
        top = _HEADING.match(lines[j])
        if top and len(top.group(1)) == 1:
            title = _plain_line(top.group(2)).strip()
            i, j = j + 1, j + 1
            while j < n and not lines[j].strip():
                j += 1
    if j < n and not authors and title:
        poet = _POET.match(lines[j])
        if poet:
            authors = [_poet_name(poet.group(1) or poet.group(2))]
            i = j + 1
    parts: list[tuple[str, list[list[str]]]] = []
    label, paragraphs, current = "Text", [], []
    in_code = False

    def close_paragraph() -> None:
        nonlocal current
        if current and any(x.strip() for x in current):
            paragraphs.append(current)
        current = []

    def close_part() -> None:
        close_paragraph()
        if paragraphs:
            parts.append((label, list(paragraphs)))
        paragraphs.clear()

    first_heading_seen = False
    for line in lines[i:]:
        if _FENCE.match(line):
            in_code = not in_code
            close_paragraph()
            continue
        heading = None if in_code else _HEADING.match(line)
        if heading:
            text = _plain_line(heading.group(2)).strip()
            if not first_heading_seen and title is None and len(heading.group(1)) == 1 and not paragraphs and not current and not parts:
                title, first_heading_seen = text, True        # a leading "# Title" names the book, it is not a chapter
                continue
            first_heading_seen = True
            close_part()
            label = text[:120] or "Section"
            if text:
                paragraphs.append([text])
            continue
        if not line.strip() or (not in_code and _RULE.match(line)):
            close_paragraph()
            continue
        current.append(line.rstrip() if in_code else _plain_line(line))
    close_part()
    joined = [(lab, "\n\n".join("\n".join(p) for p in paras)) for lab, paras in parts]
    joined = [(lab, text) for lab, text in joined if text.strip()]
    return MarkdownSource(title, [a for a in authors if a], joined)


def read_markdown_source(path: Path) -> MarkdownSource:
    try:
        if path.stat().st_size > MAX_MARKDOWN_BYTES:
            raise WispError("source_too_large", "This Markdown file is larger than 8 MB.", status_code=413)
        raw = path.read_bytes().decode("utf-8-sig")
    except WispError:
        raise
    except UnicodeDecodeError as exc:
        raise WispError("invalid_source_encoding", "This Markdown file is not UTF-8 text. Save a UTF-8 copy and import it; no encoding was guessed.",
                        status_code=422) from exc
    except OSError as exc:
        raise WispError("source_missing", "That file could not be read.", status_code=404) from exc
    if "\x00" in raw:
        raise WispError("invalid_text_source", "This Markdown file contains null bytes and cannot be treated as ordinary text.", status_code=422)
    parsed = parse_markdown_source(raw)
    if not parsed.parts:
        raise WispError("no_usable_text", "This Markdown file has no text to prepare.", status_code=422)
    return parsed
