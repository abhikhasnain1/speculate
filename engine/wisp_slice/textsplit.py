"""Split overlong text at sentence boundaries. Nothing is ever dropped or truncated.

`split_spans(text, limit)` returns consecutive (start, end) spans that together cover the text exactly: the
whitespace between two sentences stays with the sentence before it. A span is cut, in order of preference:
at the end of a sentence, at a clause mark (; : , dash), at any space, and only for a run with no space at all,
at the limit itself.
"""
from __future__ import annotations

import re

# A sentence ends at . ! ? … (with optional closing quotes or brackets) followed by space, when the next word
# starts like a sentence (capital, digit, opening quote). Common abbreviations are not treated as an end.
_SENTENCE_END = re.compile(r"""[.!?…]+["'”’)\]]*\s+(?=["'“‘(\[]?[A-Z0-9“‘])""")
_ABBREVIATIONS = ("mr.", "mrs.", "ms.", "dr.", "st.", "prof.", "sr.", "jr.", "vs.", "etc.", "no.", "mt.", "capt.",
                  "col.", "gen.", "lt.", "sgt.", "rev.", "hon.", "i.e.", "e.g.")
_CLAUSE_END = re.compile(r"[;:,—–]\s+|\s-+\s")
_SPACE = re.compile(r"\s+")


def _is_abbreviation(text: str, end: int) -> bool:
    head = text[max(0, end - 8):end].rstrip().casefold()
    return any(head.endswith(a) and (len(head) == len(a) or not head[-len(a) - 1].isalpha()) for a in _ABBREVIATIONS)


def sentence_spans(text: str) -> list[tuple[int, int]]:
    """Consecutive sentence spans covering `text` exactly."""
    spans, cursor = [], 0
    for match in _SENTENCE_END.finditer(text):
        if _is_abbreviation(text, match.start() + 1):
            continue
        spans.append((cursor, match.end()))
        cursor = match.end()
    if cursor < len(text):
        spans.append((cursor, len(text)))
    return spans or [(0, len(text))]


def _cut_long(text: str, start: int, end: int, limit: int) -> list[tuple[int, int]]:
    """Cut one run longer than `limit` that has no sentence end inside it."""
    out = []
    while end - start > limit:
        window = text[start:start + limit]
        cut = 0
        for pattern in (_CLAUSE_END, _SPACE):
            last = None
            for match in pattern.finditer(window):
                if match.end() > limit // 4:
                    last = match
            if last is not None:
                cut = last.end()
                break
        if cut <= 0:
            cut = limit
        out.append((start, start + cut))
        start += cut
    if start < end:
        out.append((start, end))
    return out


def split_spans(text: str, limit: int) -> list[tuple[int, int]]:
    """Spans of at most `limit` characters that partition `text`; a text within the limit is one span."""
    if limit < 1:
        raise ValueError("limit must be positive")
    if len(text) <= limit:
        return [(0, len(text))]
    spans: list[tuple[int, int]] = []
    start = 0  # start of the span being filled
    cursor = 0
    for s_start, s_end in sentence_spans(text):
        if s_end - s_start > limit:
            if cursor > start:
                spans.append((start, cursor))
            spans.extend(_cut_long(text, s_start, s_end, limit))
            start = cursor = s_end
            continue
        if s_end - start > limit:
            spans.append((start, cursor))
            start = cursor
        cursor = s_end
    if cursor > start:
        spans.append((start, cursor))
    return spans
