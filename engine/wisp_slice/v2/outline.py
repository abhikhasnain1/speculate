"""An outline for a source that is one long run of text (TXT, and Markdown or Word without headings).

EPUBs have chapters and PDFs have pages; for plain text the sections are guessed from the text itself:

1. headings: "CHAPTER I", "Part Two", a lone roman or arabic numeral, a short line in capitals;
2. else scene breaks: two or more blank lines between paragraphs;
3. else one section for the whole text.

Pure functions over paragraph texts and their gaps, so they are easy to test.
"""
from __future__ import annotations

import re

MAX_SECTIONS = 1500
MIN_HEADINGS = 2
MAX_HEADING_CHARS = 80

_HEADING_WORDS = re.compile(
    r"^(?:chapter|part|book|section|act|scene|canto|volume|stave|letter|prologue|epilogue|preface|introduction|foreword|"
    r"afterword|appendix|contents|dedication|acknowledg\w*|interlude|chapitre|kapitel)\b", re.IGNORECASE)
_NUMERAL = re.compile(r"^(?:[IVXLCDM]{1,8}|\d{1,3})[.):]?$")


def looks_like_heading(text: str) -> bool:
    flat = text.strip()
    if not flat or "\n" in flat or len(flat) > MAX_HEADING_CHARS or flat.startswith("*") or "gutenberg" in flat.casefold():
        return False
    if len(flat.split()) > 10:
        return False
    if _HEADING_WORDS.match(flat) or _NUMERAL.match(flat):
        return True
    letters = [c for c in flat if c.isalpha()]
    return len(letters) >= 3 and flat.upper() == flat and len(flat) <= 60 and not flat.endswith((".", ",", ";"))


def _words(text: str, count: int = 6) -> str:
    flat = " ".join(text.split())
    parts = flat.split(" ")
    return " ".join(parts[:count]) + ("…" if len(parts) > count else "")


def outline(texts: list[str], gaps: list[int]) -> list[tuple[str, str, list[int]]]:
    """Sections as (label, kind, paragraph indexes). `gaps[i]` is the number of blank lines between paragraph i and
    paragraph i+1 in the source (two or more is a scene break); `kind` is 'heading' or 'section'."""
    n = len(texts)
    if n == 0:
        return []
    heads = [i for i, t in enumerate(texts) if looks_like_heading(t)]
    if len(heads) >= MIN_HEADINGS:
        sections = _by_headings(texts, heads)
        if 1 < len(sections) <= MAX_SECTIONS:
            return sections
    breaks = [i + 1 for i, g in enumerate(gaps[:n - 1]) if g >= 2]
    if breaks and len(breaks) + 1 <= MAX_SECTIONS:
        bounds = [0, *breaks, n]
        return [(f"Section {k + 1}: {_words(texts[a])}", "section", list(range(a, b)))
                for k, (a, b) in enumerate(zip(bounds, bounds[1:], strict=False))]
    return [("Whole text", "section", list(range(n)))]


def _by_headings(texts: list[str], heads: list[int]) -> list[tuple[str, str, list[int]]]:
    sections: list[tuple[str, str, list[int]]] = []
    headset = set(heads)
    first = heads[0]
    if first > 0:
        sections.append(("Before the first heading", "section", list(range(first))))
    i = 0
    n = len(texts)
    while i < n:
        if i not in headset:
            i += 1
            continue
        label = " ".join(texts[i].split())
        members = [i]
        j = i + 1
        while j < n and j in headset and len(label) < MAX_HEADING_CHARS:     # "CHAPTER I" then "THE BOY": one heading
            label += " · " + " ".join(texts[j].split())
            members.append(j)
            j += 1
        while j < n and j not in headset:
            members.append(j)
            j += 1
        sections.append((label[:120], "heading", members))
        i = j
    return sections
