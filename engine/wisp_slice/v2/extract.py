"""Extraction and chunking on top of the existing readers (epub.py, sources.py).

The "extracted text" of a source is the reader's document text for TXT, Markdown, Word and PDF, and every EPUB
section's paragraphs joined by a blank line, in reading order. Chunk offsets index it. Nothing is deleted from it:
what is not the story (front matter, a copyright page, a one-line fragment) stays in the text and is only left out
of the passages, as a *suggestion* that the creator can overrule (see exclusions.py and cleanup.py).
"""
from __future__ import annotations

from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any

from ..epub import build_embedding_chunks, count_words
from ..errors import WispError
from ..sources import ParsedSourceBook, SafeSourceReader
from ..textsplit import split_spans
from .cleanup import CleanupDecision, classify_passages, suggest_sections
from .exclusions import kept_pieces, resolve
from .outline import outline

SUPPORTED_SUFFIXES = {".txt": "txt", ".epub": "epub", ".pdf": "pdf", ".md": "md", ".markdown": "md", ".docx": "docx"}
# Kindle formats are refused: the usual readers for them are GPL, and Calibre converts them to EPUB in a minute.
MOBI_SUFFIXES = (".mobi", ".azw", ".azw3")
MOBI_MESSAGE = ("MOBI and Kindle files (.mobi, .azw, .azw3) can’t be imported. Convert the book to EPUB first, "
                "for example with Calibre, then import the EPUB.")
UNSUPPORTED_MESSAGE = "Choose an EPUB, Word (.docx), Markdown, TXT or text-bearing PDF file."


@dataclass
class ExtractedParagraph:
    paragraph: Any
    base: int
    page: int | None
    skip: CleanupDecision | None = None    # set by the cleanup step: a suggestion to leave it out (still in the text)
    section: int = 0                       # index into Extracted.sections
    long_split: bool = False               # one of the pieces a very long paragraph was cut into when it was read


@dataclass
class ExtractedSection:
    """One entry of the book's outline: a chapter (EPUB), a page (PDF) or a heading's section (text, Markdown, Word)."""
    index: int
    label: str
    kind: str                              # chapter | page | heading | section
    char_start: int
    char_end: int
    words: int
    paragraphs: int
    suggestion: CleanupDecision | None = None   # the cleanup step's guess that this is not the story


@dataclass
class Extracted:
    format: str
    title: str
    authors: list[str]
    text: str
    paragraphs: list[ExtractedParagraph]
    decisions: list[CleanupDecision] = field(default_factory=list)   # everything the cleanup step suggests leaving out
    sections: list[ExtractedSection] = field(default_factory=list)
    sentence_cache: dict = field(default_factory=dict, repr=False)   # paragraph text -> sentence spans (spaCy is slow)

    @property
    def reading_text(self) -> str:
        """The text of the story for an editable text: an EPUB without the sections the cleanup step would leave out."""
        if self.format != "epub" or not any(s.suggestion for s in self.sections):
            return self.text
        return "\n\n".join(e.paragraph.text for e in self.paragraphs if self.sections[e.section].suggestion is None)


@dataclass
class ChunkDraft:
    text: str
    char_start: int
    char_end: int
    page_start: int | None
    page_end: int | None
    section_label: str | None
    split: bool = False                    # cut from a longer passage at a sentence end, so the model can read it
    section: int = 0                       # outline entry it belongs to


def format_of(path: Path) -> str:
    suffix = path.suffix.casefold()
    if suffix in MOBI_SUFFIXES:
        raise WispError("mobi_not_supported", MOBI_MESSAGE, status_code=422)
    fmt = SUPPORTED_SUFFIXES.get(suffix)
    if fmt is None:
        raise WispError("unsupported_source", UNSUPPORTED_MESSAGE, status_code=422)
    return fmt


def extract(path: Path) -> Extracted:
    fmt = format_of(path)
    book = SafeSourceReader().inspect(path)
    book_sections = [s for s in book.sections if s.paragraphs]
    if not book_sections:
        raise WispError("no_usable_text", "This source has no usable text.", status_code=422)
    items: list[ExtractedParagraph] = []
    owner: list[int] = []                  # which book section each paragraph was read from
    cursor, parts = 0, []
    for si, section in enumerate(book_sections):
        for p in section.paragraphs:
            if isinstance(book, ParsedSourceBook):
                loc = p.location
                base = int(loc["source_char_start"])
                page = int(loc["page_index"]) + 1 if fmt == "pdf" else None
            else:
                base, page = cursor, None
                parts.append(p.text)
                cursor += len(p.text) + 2
            items.append(ExtractedParagraph(p, base, page))
            owner.append(si)
    text = book.document["text"] if isinstance(book, ParsedSourceBook) else "\n\n".join(parts)
    for k in range(len(items) - 1):
        if items[k].base + len(items[k].paragraph.text) == items[k + 1].base:
            items[k].long_split = items[k + 1].long_split = True
    # The outline: the book's own sections (chapters, pages, headings), or for one long run of text a guessed one.
    suggestions = suggest_sections(book_sections)
    if len(book_sections) == 1 and fmt in ("txt", "md", "docx"):
        gaps = [_blank_lines(text, items[k], items[k + 1]) if k + 1 < len(items) else 0 for k in range(len(items))]
        groups = outline([e.paragraph.text for e in items], gaps)
        guesses: list[CleanupDecision | None] = [None] * len(groups)
    else:
        kind = {"epub": "chapter", "pdf": "page"}.get(fmt, "heading")
        groups = [(s.label or f"Section {i + 1}", kind, [k for k, o in enumerate(owner) if o == i])
                  for i, s in enumerate(book_sections)]
        guesses = suggestions
    sections: list[ExtractedSection] = []
    for index, ((label, kind, members), guess) in enumerate(zip(groups, guesses, strict=True)):
        first, last = items[members[0]], items[members[-1]]
        section = ExtractedSection(index, label, kind, first.base, last.base + len(last.paragraph.text),
                                   sum(count_words(items[k].paragraph.text) for k in members), len(members), guess)
        if guess is not None:
            guess.char_start, guess.char_end = section.char_start, section.char_end
        for k in members:
            items[k].section = index
        sections.append(section)
    result = Extracted(fmt, book.title, list(book.authors), text, items, sections=sections)
    apply_cleanup(result, [g for g in guesses if g is not None])
    return result


def _blank_lines(text: str, first: ExtractedParagraph, second: ExtractedParagraph) -> int:
    """Blank lines between two paragraphs of the extracted text (a TXT paragraph keeps its own line ending)."""
    between = text.count(chr(10), first.base + len(first.paragraph.text), second.base)
    return between if first.paragraph.text.endswith(chr(10)) else max(0, between - 1)


def apply_cleanup(extracted: Extracted, section_skips: list[CleanupDecision]) -> None:
    """The shared cleanup step: marks what is suggested to be left out and records why (see cleanup.py). Paragraphs inside
    a section that is already suggested are not judged again."""
    decisions = list(section_skips)
    active = [i for i, e in enumerate(extracted.paragraphs) if extracted.sections[e.section].suggestion is None]
    verdicts = classify_passages([extracted.paragraphs[i].paragraph.text for i in active])
    for index, verdict in zip(active, verdicts, strict=True):
        if verdict is None:
            continue
        item = extracted.paragraphs[index]
        text = item.paragraph.text
        flat = " ".join(text.split())
        item.skip = CleanupDecision("passage", verdict[0], verdict[1], item.paragraph.section_label or None, index + 1,
                                    item.base, item.base + len(text), count_words(text),
                                    flat[:89] + ("…" if len(flat) > 89 else ""))
        decisions.append(item.skip)
    extracted.decisions = decisions


def _sentence_boundaries(extractor: Any, texts: list[str], cache: dict | None = None) -> list[list[tuple[int, int]]]:
    method = getattr(extractor, "sentence_boundaries", None)
    if not callable(method):
        return [[(0, len(t))] for t in texts]
    if cache is None:
        return method(texts)
    missing = list(dict.fromkeys(t for t in texts if t not in cache))
    if missing:
        for text, spans in zip(missing, method(missing), strict=True):
            cache[text] = spans
        while len(cache) > 60_000:
            cache.pop(next(iter(cache)))
    return [cache[t] for t in texts]


DEFAULT_MAX_PASSAGE_CHARS = 4000
DENSE_MAX_PASSAGE_CHARS = 1500


def passage_limit(text: str, base: int) -> int:
    """Characters one passage may hold for a model whose usual limit is `base`. Digits, symbols and non-Latin
    scripts take far more of the model's context per character than plain prose, so they get a smaller one."""
    sample = text[:2000]
    plain = sum(1 for ch in sample if (ch.isascii() and ch.isalpha()) or ch in " \n\t.,;:'\"-")
    if sample and plain / len(sample) < 0.85:
        return min(base, DENSE_MAX_PASSAGE_CHARS)
    return base


def split_draft(draft: ChunkDraft, spans: list[tuple[int, int]]) -> list[ChunkDraft]:
    """Cut one draft along `spans` (as from split_spans); every character stays, in order."""
    return [replace(draft, text=draft.text[a:b], char_start=draft.char_start + a, char_end=draft.char_start + b, split=True)
            for a, b in spans]


def chunk_source(extracted: Extracted, chunking: dict, extractor: Any, max_chars: int | None = None,
                 exclusions: dict | None = None, resolution: Any = None) -> list[ChunkDraft]:
    """Passages of a source. What is left out (the cleanup suggestions, changed by the saved `exclusions`) is cut away
    first; a passage longer than `max_chars` (what the embedding model can read) is split at sentence boundaries,
    never truncated."""
    resolution = resolution or resolve(extracted, exclusions)
    pieces = kept_pieces(extracted, resolution)
    paragraphs = [p.paragraph for p in pieces]
    size = int(chunking.get("size", 0)) if chunking["mode"] == "sentences" else 0
    texts = [p.text for p in paragraphs]
    boundaries = _sentence_boundaries(extractor, texts, extracted.sentence_cache) if size else [[(0, len(t))] for t in texts]
    built = build_embedding_chunks(paragraphs, boundaries, size)
    info = {p.paragraph.id: p for p in pieces}
    has_form_feed = extracted.format == "txt" and "\f" in extracted.text
    base_limit = max_chars or DEFAULT_MAX_PASSAGE_CHARS
    drafts: list[ChunkDraft] = []
    for chunk in built:
        owner = info[chunk.paragraph_id]
        start = owner.base + chunk.paragraph_char_start
        end = owner.base + chunk.paragraph_char_end
        page_start = page_end = owner.page
        if has_form_feed:
            page_start = 1 + extracted.text.count("\f", 0, start)
            page_end = 1 + extracted.text.count("\f", 0, max(start, end - 1))
        draft = ChunkDraft(chunk.text, start, end, page_start, page_end, chunk.section_label or None,
                           split=owner.long_split, section=owner.section)
        limit = passage_limit(draft.text, base_limit)
        if len(draft.text) > limit:
            drafts.extend(split_draft(draft, split_spans(draft.text, limit)))
        else:
            drafts.append(draft)
    return drafts
