"""Pure text helpers: tokenising, page breaks and the variant change-log replay.

All offsets are Unicode code points (Python str indices), exactly as Godot's String.
Text is never normalised: tabs, CRLF, blank lines and combining marks survive untouched.
"""
from __future__ import annotations

import json
import re
import unicodedata
from copy import deepcopy
from difflib import SequenceMatcher
from dataclasses import asdict, dataclass, field

from ..errors import WispError
from .formatting import remap_runs, remap_spans

_BREAKS = re.compile(r"\f|(?:\r\n|\n|\r){3,}")


def detect_page_breaks(text: str) -> list[int]:
    """Offset of the first character of each new page: after a form feed or a run of 3+ line breaks."""
    matches = list(_BREAKS.finditer(text))
    # A short epigraph above the poem (a quoted line and its "--Source", then a couple of blank lines) belongs with the
    # poem: it is not a page of its own. A form feed is always the writer's own page.
    if matches and matches[0].group() != "\f" and _is_epigraph(text[:matches[0].start()]):
        matches = matches[1:]
    found = {m.end() for m in matches}
    return sorted(b for b in found if 0 < b < len(text))


def _is_epigraph(block: str) -> bool:
    lines = [ln.strip() for ln in block.splitlines() if ln.strip()]
    return (0 < len(lines) <= 3 and len(block.strip()) <= 160
            and (lines[0].startswith(('"', "“", "‘")) or lines[-1].startswith(("--", "—", "–"))))


def validate_breaks(offsets: object, length: int) -> list[int]:
    if (not isinstance(offsets, list) or len(offsets) > 10_000
            or any(type(o) is not int or not 0 < o < length for o in offsets)):
        raise WispError("invalid_page_breaks", "Page breaks must be integer offsets strictly inside the text.", status_code=422)
    return sorted(set(offsets))


def pages_of(breaks: list[int], length: int) -> list[dict]:
    bounds = [0, *breaks, length]
    return [{"index": i, "char_start": bounds[i], "char_end": bounds[i + 1]} for i in range(len(bounds) - 1)]


def _is_word_char(ch: str) -> bool:
    return ch.isalnum() or unicodedata.category(ch).startswith("M")


def tokenize(text: str) -> list[tuple[int, int, bool]]:
    """Cover the whole text with (start, end, is_word) segments. Words may hold inner ' ’ - joins."""
    tokens: list[tuple[int, int, bool]] = []
    i, n = 0, len(text)
    while i < n:
        start = i
        if _is_word_char(text[i]):
            i += 1
            while i < n:
                if _is_word_char(text[i]):
                    i += 1
                elif text[i] in "'’-" and i + 1 < n and _is_word_char(text[i + 1]):
                    i += 2
                else:
                    break
            tokens.append((start, i, True))
        else:
            i += 1
            while i < n and not _is_word_char(text[i]):
                i += 1
            # keep non-word runs one segment per character class boundary: whitespace vs other
            tokens.extend(_split_nonword(text, start, i))
    return tokens


def changed_word_count(original: str, current: str) -> int:
    """How many words differ between two texts: the words of `original` that were replaced or removed, or the words that
    were added, whichever is more, in each stretch that changed. Equal texts give 0."""
    if original == current:
        return 0
    a = [original[s:e] for s, e, word in tokenize(original) if word]
    b = [current[s:e] for s, e, word in tokenize(current) if word]
    if len(a) == len(b):                       # swaps replace words one for one: compare position by position
        differing = sum(1 for x, y in zip(a, b) if x != y)
        if differing or a != b:
            return differing
    lo = 0                                     # otherwise align them, after trimming what both ends share
    while lo < len(a) and lo < len(b) and a[lo] == b[lo]:
        lo += 1
    hi = 0
    while hi < len(a) - lo and hi < len(b) - lo and a[-1 - hi] == b[-1 - hi]:
        hi += 1
    a, b = a[lo:len(a) - hi], b[lo:len(b) - hi]
    if len(a) * len(b) > 4_000_000:            # a very long rewrite: not worth a quadratic alignment
        return max(len(a), len(b))
    total = 0
    for tag, i1, i2, j1, j2 in SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if tag != "equal":
            total += max(i2 - i1, j2 - j1)
    return total


def _split_nonword(text: str, start: int, end: int) -> list[tuple[int, int, bool]]:
    out, i = [], start
    while i < end:
        j = i + 1
        space = text[i].isspace()
        while space and j < end and text[j].isspace():
            j += 1
        out.append((i, j, False))
        i = j
    return out


def _last_word(text: str) -> str:
    """The word a swap is about: the whole text of an ordinary swap, the last word when an article came with it."""
    parts = text.rsplit(None, 1)
    return parts[-1] if parts and text.strip() else text


@dataclass
class Mark:
    start: int
    end: int
    original: str
    current: str
    pos: str
    index: int
    change_id: str | None = None
    kind: str | None = None
    group_id: str | None = None
    chunk_id: str | None = None
    chunk_char_start: int | None = None
    chunk_char_end: int | None = None
    rank: int | None = None
    score: float | None = None

    def public(self) -> dict:
        return asdict(self)


@dataclass
class VariantState:
    text: str
    breaks: list[int]
    marks: list[Mark] = field(default_factory=list)
    counter: int = 0
    stack: list = field(default_factory=list)
    redo: list = field(default_factory=list)                 # changes undone since the last new change, newest last
    fmt: dict = field(default_factory=lambda: {"block": {}, "runs": []})
    pos_over: list[dict] = field(default_factory=list)       # [{start, end, pos}]: "Treat as ..." overrides
    base_breaks: list[int] = field(default_factory=list)
    base_fmt: dict = field(default_factory=lambda: {"block": {}, "runs": []})

    def mark_at(self, start: int, end: int) -> Mark | None:
        for m in self.marks:
            if m.start == start and m.end == end:
                return m
        return None

    def overlapping(self, start: int, end: int) -> list[Mark]:
        return [m for m in self.marks if m.start < end and start < m.end and not (m.start == start and m.end == end)]

    def override_at(self, start: int, end: int) -> str | None:
        for o in self.pos_over:
            if o["start"] == start and o["end"] == end:
                return o["pos"]
        return None

    def _snapshot(self, ch: dict) -> tuple:
        return (ch, deepcopy(self.marks), list(self.breaks), self.counter, deepcopy(self.fmt), deepcopy(self.pos_over))

    def apply(self, ch: dict) -> None:
        kind = ch["kind"]
        if kind == "undo":
            top = self.stack.pop() if self.stack else None
            if top is None or top[0]["id"] != ch["undoes"]:
                raise WispError("variant_log_inconsistent", "The change log cannot be replayed.", status_code=500)
            target, self.marks, self.breaks, self.counter, self.fmt, self.pos_over = top
            if target["kind"] not in ("page_break", "format", "pos_override"):
                cs = target["char_start"]
                self.text = self.text[:cs] + target["before"] + self.text[cs + len(target["after"]):]
            self.redo.append(target)
            return
        if kind == "redo":
            if not self.redo or self.redo[-1]["id"] != ch["undoes"]:
                raise WispError("variant_log_inconsistent", "The change log cannot be replayed.", status_code=500)
            target = self.redo.pop()
            rest = self.redo
            target = {**target, "undoes": None}   # a step that took a run's place is put back as it stands, not merged again
            self.apply(target)  # the undone change again, exactly as first made; it clears the redo stack...
            self.redo = rest    # ...which the rest of the undone changes keep
            return
        self.redo = []  # any new change ends the redo line
        if kind in ("swap", "cycle", "revert") and ch.get("undoes"):
            # One more click on a word whose swap is the newest change: it takes that change's place instead of adding a
            # step. The log stays append-only, so the new row names the one it replaces (`undoes`) and carries the run's
            # own `before`. The old step comes off first, which puts the text and marks back as they were before the run
            # began. A row with nothing to change is the run coming back to where it started: the old step goes and
            # nothing replaces it.
            top = self.stack.pop() if self.stack else None
            if top is None or top[0]["id"] != ch["undoes"]:
                raise WispError("variant_log_inconsistent", "The change log cannot be replayed.", status_code=500)
            old, self.marks, self.breaks, self.counter, self.fmt, self.pos_over = top
            cs0 = old["char_start"]
            self.text = self.text[:cs0] + old["before"] + self.text[cs0 + len(old["after"]):]
            if ch["before"] == ch["after"]:
                return
        self.stack.append(self._snapshot(ch))
        if kind == "page_break":
            self.breaks = json.loads(ch["after"])
            return
        if kind == "format":
            self.fmt = json.loads(ch["after"])
            return
        if kind == "pos_override":
            cs, ce = ch["char_start"], ch["char_end"]
            self.pos_over = [o for o in self.pos_over if not (o["start"] == cs and o["end"] == ce)]
            if ch["after"]:
                self.pos_over.append({"start": cs, "end": ce, "pos": ch["after"]})
                self.pos_over.sort(key=lambda o: o["start"])
            return
        if kind == "revert_all":
            self.text, self.breaks = ch["after"], list(self.base_breaks)
            self.marks, self.counter, self.fmt, self.pos_over = [], 0, deepcopy(self.base_fmt), []
            return
        cs, ce, after = ch["char_start"], ch["char_end"], ch["after"]
        delta = len(after) - (ce - cs)
        self.text = self.text[:cs] + after + self.text[ce:]
        self.fmt = {"block": self.fmt.get("block", {}), "runs": remap_runs(self.fmt.get("runs", []), cs, ce, len(after))}
        self.pos_over = remap_spans(self.pos_over, cs, ce, len(after))
        target = None
        # A swap may also have fixed the article before the word ("an apple" becomes "a craft"): the change then spans
        # the article and the word, and the mark belongs to the word alone, the last of the words in the span.
        word_before, word_after = _last_word(ch["before"]), _last_word(after)
        lead_before, lead_after = len(ch["before"]) - len(word_before), len(after) - len(word_after)
        if kind in ("swap", "cycle", "revert"):
            target = self.mark_at(cs + lead_before, ce)
        kept: list[Mark] = []
        for m in self.marks:
            if m is target or m.end <= cs:
                kept.append(m)
            elif m.start >= ce:
                m.start += delta
                m.end += delta
                kept.append(m)
            # otherwise overlapped by an edit: the word became plain text again
        self.marks = kept
        if kind in ("swap", "cycle", "revert"):
            if target is None:
                target = Mark(cs + lead_after, cs + len(after), word_before, word_after, ch["pos"] or "X", self.counter)
                self.counter += 1
                self.marks.append(target)
            target.start = cs + lead_after
            target.end = target.start + len(word_after)
            target.current = word_after
            target.change_id, target.kind, target.group_id = ch["id"], kind, ch["group_id"]
            target.chunk_id, target.chunk_char_start, target.chunk_char_end = ch["chunk_id"], ch["chunk_char_start"], ch["chunk_char_end"]
            target.rank, target.score = ch["rank"], ch["score"]
            self.marks.sort(key=lambda m: m.start)
        new_breaks = []
        for b in self.breaks:
            if b <= cs:
                nb = b
            elif b >= ce:
                nb = b + delta
            else:
                nb = cs + len(after)
            if 0 < nb < len(self.text):
                new_breaks.append(nb)
        self.breaks = sorted(set(new_breaks))

    def changed_marks(self) -> list[Mark]:
        return [m for m in self.marks if m.current != m.original]


def replay(base_text: str, base_breaks: list[int], changes: list[dict], base_format: dict | None = None) -> VariantState:
    fmt = deepcopy(base_format) if base_format else {"block": {}, "runs": []}
    state = VariantState(base_text, list(base_breaks), base_breaks=list(base_breaks), fmt=fmt, base_fmt=deepcopy(fmt))
    for change in changes:
        state.apply(change)
    return state
