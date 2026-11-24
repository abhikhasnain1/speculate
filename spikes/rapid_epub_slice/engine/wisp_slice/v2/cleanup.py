"""The one cleanup step every source format goes through before its text is cut into passages.

It decides what is *not* the book: front matter and title or publisher pages, Project Gutenberg licence text,
advertisements and "about the author" pages, and fragments too short to be a passage. Every skip is recorded
as a `CleanupDecision` (what, where and why in plain words), so a later screen can show and overrule it.

Nothing is deleted from the extracted text: skipped passages stay in it (offsets stay valid) and are only
left out of embedding. Sections the EPUB reader judged to be outside the story are decided here too: the
reader supplies its reasons, this step records them.
"""
from __future__ import annotations

import re
from dataclasses import asdict, dataclass
from typing import Any

from ..epub import count_words

MIN_PASSAGE_WORDS = 8
LEADING_REGION = 40      # paragraphs that can still be a title or publisher page
TRAILING_REGION = 40     # paragraphs that can still be an advertisement or author page

_GUTENBERG_START = re.compile(r"\*{3}\s*START OF (?:THE|THIS) PROJECT GUTENBERG", re.IGNORECASE)
_GUTENBERG_END = re.compile(r"\*{3}\s*END OF (?:THE|THIS) PROJECT GUTENBERG", re.IGNORECASE)
_GUTENBERG_WORDS = re.compile(r"project gutenberg|gutenberg\.org|gutenberg literary archive", re.IGNORECASE)
_GUTENBERG_TOPIC = re.compile(r"licen[cs]e|trademark|e-?book|e-?text|donat|copyright|public domain|volunteer|transcriber|"
                              r"produced by|\*{3}|terms|agreement|refund|distribut|proofread|credits?\b|html version", re.IGNORECASE)
# Licence and credit lines that do not name the project: the licence's own numbered paragraphs ("1.F.3"), its refund clause,
# a "Credits: Produced by ..." line and a volunteer's transcriber's note. Anywhere in a book, these are never the story.
_GUTENBERG_BOILERPLATE = re.compile(
    r"paragraphs?\s+1\.[A-F]\b|full refund of any money paid|^\W*credits?\s*:|^\W*\[?\s*transcriber.?s?\s+notes?\b|"
    r"online distributed proofreading|distributed proofreaders|^\W*end of (?:the )?project gutenberg", re.IGNORECASE)
_GUTENBERG_LABEL = re.compile(r"gutenberg", re.IGNORECASE)
_PUBLISHER_PAGE = re.compile(
    r"^\W*(?:copyright\b|©|\(c\)|all rights reserved|isbn\b|first (?:published|edition|printing|ebook|digital)|published (?:by|in)\b|"
    r"printed (?:in|by)\b|library of congress|cover (?:design|art|illustration|photo)|illustrated by|"
    r"translated by|edited by|e-?book (?:edition|isbn)|ebook\b|this (?:is a )?work of fiction|any resemblance|"
    r"manufactured in|all characters|www\.|https?://|visit us|sign up|for more (?:information|books)|"
    r"title:|author:|release date:|language:|produced by|character set encoding)", re.IGNORECASE)
_PROMO_PAGE = re.compile(
    r"^\W*(?:about the author|about the authors|also by\b|other books (?:by|from)|books by\b|praise for\b|"
    r"coming soon|read on for|an excerpt from|newsletter|follow (?:us|the author)|acknowledg(?:e)?ments?\b|"
    r"a note on the author)", re.IGNORECASE)

REASONS = {
    "front_matter": "Looks like front matter (title, copyright or publisher page).",
    "back_matter": "Looks like back matter (author page, notes or advertisement).",
    "section_front": "The EPUB's own structure marks this section as front matter, not the story.",
    "section_back": "The EPUB's own structure marks this section as back matter, not the story.",
    "section_other": "This section is outside the story's main chapters.",
    "gutenberg": "Project Gutenberg licence or header text, not part of the book.",
    "publisher_page": "Looks like a title, copyright or publisher page.",
    "promo_page": "Looks like an advertisement or an author page.",
    "too_short": f"Fewer than {MIN_PASSAGE_WORDS} words, too short to be a passage on its own.",
}


@dataclass
class CleanupDecision:
    """One thing left out of embedding. `scope` is 'section' (a whole EPUB section) or 'passage'."""
    scope: str
    code: str
    reason: str
    section: str | None
    ordinal: int | None       # passage number in reading order (1-based) for scope 'passage'
    char_start: int | None
    char_end: int | None
    words: int
    excerpt: str

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


def _excerpt(text: str) -> str:
    flat = " ".join(text.split())
    return flat if len(flat) <= 90 else flat[:89] + "…"


_LABEL_REASONS = (
    (re.compile(r"copyright|colophon|imprint|rights", re.I), "Looks like a copyright page."),
    (re.compile(r"\bcontents?\b|table of contents|\btoc\b", re.I), "Looks like a table of contents."),
    (re.compile(r"title ?page|half ?title|\bcover\b|frontispiece", re.I), "Looks like a title page or cover."),
    (re.compile(r"dedicat", re.I), "Looks like a dedication."),
    (re.compile(r"acknowledg", re.I), "Looks like acknowledgements."),
    (re.compile(r"about the author|author bio|the author|about the", re.I), "Looks like an author page."),
    (re.compile(r"also by|other books|books by|praise|reviews?|endorse", re.I), "Looks like a page of praise or other books."),
    (re.compile(r"newsletter|sign ?up|excerpt|preview|coming soon", re.I), "Looks like an advertisement."),
    (re.compile(r"licen[cs]e|gutenberg|terms", re.I), "Looks like licence text."),
    (re.compile(r"\bnotes?\b|endnotes?|footnotes?|glossary|bibliograph|index|appendix|afterword", re.I), "Looks like notes or other back matter."),
    (re.compile(r"foreword|preface|introduction|prologue|epigraph", re.I), "Looks like an introduction before the story."),
)


def _reason_for(section: Any, code: str) -> str:
    """The plain-words reason for a section the EPUB reader left out: what its name looks like, else the general one."""
    descriptor = f"{section.label or ''} {getattr(section, 'href', '') or ''}"
    for pattern, reason in _LABEL_REASONS:
        if pattern.search(descriptor):
            return reason
    return REASONS[code]


def suggest_sections(sections: list) -> list[CleanupDecision | None]:
    """For each section (reading order) None to keep it or a decision to leave it out.

    The EPUB reader scores each section from its structure and headings (`selected_by_default`, `reasons`); this
    step is where that judgement is acted on and recorded. Plain TXT, Word, Markdown and PDF sources have no such
    scoring and keep every section. When the reader found no story at all, nothing is left out.
    """
    out: list[CleanupDecision | None] = [None] * len(sections)
    # A section the book itself names as Project Gutenberg's ("THE FULL PROJECT GUTENBERG LICENSE") is never the story,
    # whatever the structure scoring made of it. A book that is nothing but such sections is left alone.
    named = [i for i, s in enumerate(sections) if s.paragraphs and _GUTENBERG_LABEL.search(s.label or "")]
    if len(named) < sum(1 for s in sections if s.paragraphs):
        for i in named:
            s = sections[i]
            out[i] = CleanupDecision("section", "gutenberg", REASONS["gutenberg"], s.label or None, None, None, None,
                                     int(s.word_count), _excerpt(s.paragraphs[0].text))
    selected = [s for s in sections if s.selected_by_default]
    if not selected or len(selected) == len(sections):
        return out
    keep = {id(s) for s in selected}
    first = min(i for i, s in enumerate(sections) if id(s) in keep)
    for index, section in enumerate(sections):
        if id(section) in keep or not section.paragraphs or out[index] is not None:
            continue
        if section.excluded_by_semantics:
            code = "section_front" if index < first else "section_back"
        else:
            code = "section_other"
        reason = _reason_for(section, code)
        if section.label and reason == REASONS[code]:
            reason += f' ("{section.label[:60]}")'
        out[index] = CleanupDecision("section", code, reason, section.label or None, None, None, None,
                                     int(section.word_count), _excerpt(section.paragraphs[0].text))
    return out


def choose_sections(sections: list) -> tuple[list, list[CleanupDecision]]:
    """The sections whose text is read (the story) and the decisions for the ones left out."""
    decisions = suggest_sections(sections)
    kept = [s for s, d in zip(sections, decisions, strict=True) if d is None]
    return kept, [d for d in decisions if d is not None]


def _prose(text: str) -> bool:
    return count_words(text) >= 25 and not _PUBLISHER_PAGE.search(text) and not _PROMO_PAGE.search(text)


def classify_passages(texts: list[str]) -> list[tuple[str, str] | None]:
    """For each paragraph (reading order) None to keep it, or (code, reason) to leave it out."""
    n = len(texts)
    verdict: list[tuple[str, str] | None] = [None] * n
    start_marker = next((i for i, t in enumerate(texts) if _GUTENBERG_START.search(t)), None)
    end_marker = next((i for i in range(n - 1, -1, -1) if _GUTENBERG_END.search(texts[i])), None)
    if start_marker is not None and (end_marker is None or start_marker < end_marker):
        for i in range(start_marker + 1):
            verdict[i] = ("gutenberg", REASONS["gutenberg"])
    if end_marker is not None and (start_marker is None or end_marker > start_marker):
        for i in range(end_marker, n):
            verdict[i] = ("gutenberg", REASONS["gutenberg"])
    first_prose = next((i for i, t in enumerate(texts) if _prose(t)), n)
    last_prose = next((i for i in range(n - 1, -1, -1) if _prose(texts[i])), -1)
    for i, text in enumerate(texts):
        if verdict[i] is not None:
            continue
        if (_GUTENBERG_WORDS.search(text) and _GUTENBERG_TOPIC.search(text)) or _GUTENBERG_BOILERPLATE.search(text):
            verdict[i] = ("gutenberg", REASONS["gutenberg"])
        elif i < min(first_prose, LEADING_REGION) and _PUBLISHER_PAGE.search(text):
            verdict[i] = ("publisher_page", REASONS["publisher_page"])
        elif i > max(last_prose, n - TRAILING_REGION - 1) and _PROMO_PAGE.search(text):
            verdict[i] = ("promo_page", REASONS["promo_page"])
        elif count_words(text) < MIN_PASSAGE_WORDS:
            verdict[i] = ("too_short", REASONS["too_short"])
    # A cleanup that would leave nothing is no cleanup: tiny sources are kept whole.
    if all(v is not None for v in verdict):
        return [None] * n
    return verdict


def summarize(decisions: list[CleanupDecision]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for d in decisions:
        counts[d.code] = counts.get(d.code, 0) + 1
    return counts
