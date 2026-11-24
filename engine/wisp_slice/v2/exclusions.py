"""Text a source leaves out of embedding, saved with the source (never with one database).

What is left out is always described by *text*, never by passage number or page, so it survives a change of passage
size and stays true for every database built from the source:

* a start marker ("the story starts here") and an end marker ("the story ends here"): positions in the extracted text;
* sections of the book (a chapter, a page, a heading's section), ticked off or, for the ones the cleanup step
  suggested leaving out, ticked back on;
* single passages, left out by the stretch of text they cover (or put back, for a cleanup suggestion).

Each position is stored with a fingerprint of the text it covers. If the file later changes, an anchor whose text
can no longer be found is reported as stale and ignored; one whose text moved is found again.

Stored form (`Exclusions`, JSON):
    {"version": 1, "start": Anchor | null, "end": Anchor | null,
     "sections": [Anchor + {"include": bool}], "passages": [Anchor + {"include": bool}]}
    Anchor = {"start": int, "end": int, "hash": str, "probe": str}

`resolve` turns the stored form and the cleanup suggestions into the ranges of text that are left out, each with
the reasons, and `kept_pieces` cuts the paragraphs along them.
"""
from __future__ import annotations

import hashlib
import json
from bisect import bisect_left
from dataclasses import dataclass, field, replace
from typing import Any

from ..errors import WispError

VERSION = 1
MAX_ENTRIES = 5000
PROBE = 60
MAX_PROBE = 200


def empty() -> dict:
    return {"version": VERSION, "start": None, "end": None, "sections": [], "passages": []}


def is_empty(value: dict | None) -> bool:
    return not value or not (value.get("start") or value.get("end") or value.get("sections") or value.get("passages"))


def serialize(value: dict | None) -> str:
    """What is stored in `source_text.exclusions`: '' when nothing is left out."""
    if is_empty(value):
        return ""
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def fingerprint(value: dict | None) -> str:
    """Identifies a set of exclusions (what `db_member.exclusions_hash` remembers); '' when there are none."""
    text = serialize(value)
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:16] if text else ""


def fingerprint_of_stored(stored: str | None) -> str:
    """The fingerprint of exclusions as they are saved in `source_text.exclusions` ('' when there are none)."""
    return hashlib.sha1(stored.encode("utf-8")).hexdigest()[:16] if stored else ""


def load(stored: str | None) -> dict:
    if not stored:
        return empty()
    try:
        value = json.loads(stored)
    except ValueError:
        return empty()
    return value if isinstance(value, dict) else empty()


def _text_hash(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:16]


def _bad(message: str, **context: Any) -> WispError:
    return WispError("invalid_request", message, status_code=422, context=context)


def _int(value: Any, name: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise _bad(f"{name} must be a whole number.", field=name)
    return value


def _anchor(raw: Any, text: str, name: str, stale: list[dict], kind: str) -> dict | None:
    """One anchor checked against the text: filled in when it carries no fingerprint, moved when its text moved,
    None (and reported in `stale`) when its text is gone."""
    if not isinstance(raw, dict):
        raise _bad(f"{name} must be an object with start and end.", field=name)
    start, end = _int(raw.get("start"), f"{name}.start"), _int(raw.get("end"), f"{name}.end")
    if start < 0 or start > end:
        raise _bad(f"{name} is not a stretch of text.", field=name)
    wanted = raw.get("hash")
    probe = raw.get("probe")
    if wanted is not None and (not isinstance(wanted, str) or len(wanted) > 64):
        raise _bad(f"{name}.hash is not valid.", field=name)
    if probe is not None and (not isinstance(probe, str) or len(probe) > MAX_PROBE):
        raise _bad(f"{name}.probe is not valid.", field=name)
    length = end - start
    if wanted is None:                                   # a new position from the screen: take the text as it is now
        if end > len(text):
            raise _bad(f"{name} lies outside the text.", field=name)
        return {"start": start, "end": end, "hash": _text_hash(text[start:end]), "probe": text[start:start + PROBE]}
    if end <= len(text) and _text_hash(text[start:end]) == wanted:
        return {"start": start, "end": end, "hash": wanted, "probe": text[start:start + PROBE]}
    if probe:                                            # the text moved: look for where it went
        position = text.find(probe)
        while position >= 0:
            if position + length <= len(text) and _text_hash(text[position:position + length]) == wanted:
                return {"start": position, "end": position + length, "hash": wanted, "probe": probe}
            position = text.find(probe, position + 1)
    stale.append({"kind": kind, "start": start, "end": end, "probe": (probe or "")[:80]})
    return None


def normalize(raw: Any, text: str) -> tuple[dict, list[dict]]:
    """The exclusions as given, checked against the extracted text: (clean exclusions, stale anchors dropped)."""
    if raw is None:
        return empty(), []
    if not isinstance(raw, dict):
        raise _bad("exclusions must be an object.", field="exclusions")
    unknown = set(raw) - {"version", "start", "end", "sections", "passages"}
    if unknown:
        raise _bad("exclusions has keys that are not known.", field="exclusions", unknown=sorted(unknown))
    stale: list[dict] = []
    out = empty()
    for key in ("start", "end"):
        if raw.get(key) is not None:
            out[key] = _anchor(raw[key], text, key, stale, key)
    if out["start"] and out["end"] and out["start"]["start"] >= out["end"]["end"]:
        raise _bad("The story cannot end before it starts.", field="end")
    for key in ("sections", "passages"):
        entries = raw.get(key) or []
        if not isinstance(entries, list) or len(entries) > MAX_ENTRIES:
            raise _bad(f"{key} must be a list of at most {MAX_ENTRIES} entries.", field=key)
        seen: set[tuple[int, int]] = set()
        for index, entry in enumerate(entries):
            anchor = _anchor(entry, text, f"{key}[{index}]", stale, key[:-1])
            include = entry.get("include", False)
            if not isinstance(include, bool):
                raise _bad(f"{key}[{index}].include must be true or false.", field=key)
            if anchor is None or (anchor["start"], anchor["end"]) in seen:
                continue
            seen.add((anchor["start"], anchor["end"]))
            out[key].append({**anchor, "include": include})
        out[key].sort(key=lambda a: (a["start"], a["end"]))
    return out, stale


@dataclass
class Cause:
    """Why a stretch of text is left out."""
    kind: str                  # start | end | section | passage | suggestion
    reason: str
    start: int
    end: int
    code: str | None = None    # the cleanup code for a suggestion
    scope: str | None = None   # 'section' or 'passage' for a suggestion
    label: str | None = None

    def as_dict(self) -> dict:
        return {"kind": self.kind, "reason": self.reason, "start": self.start, "end": self.end, "code": self.code,
                "scope": self.scope, "label": self.label}


@dataclass
class Resolution:
    ranges: list[tuple[int, int]] = field(default_factory=list)      # merged, sorted: what is left out
    section_ranges: list[tuple[int, int]] = field(default_factory=list)   # the same without the cleanup's single-passage guesses
    causes: list[Cause] = field(default_factory=list)
    put_back: list[Cause] = field(default_factory=list)              # suggestions the creator ticked back on
    stale: list[dict] = field(default_factory=list)
    exclusions: dict = field(default_factory=empty)                  # the checked exclusions that were applied

    def covers(self, start: int, end: int, *, quiet: bool = False) -> int:
        """How many characters of [start, end) are left out. `quiet` ignores the cleanup step's guesses about single
        passages (a heading, a one-line fragment), which are too small to make a section "partly left out"."""
        total = 0
        ranges = self.section_ranges if quiet else self.ranges
        position = bisect_left(ranges, (start, -1))
        if position:
            position -= 1
        for a, b in ranges[position:]:
            if a >= end:
                break
            total += max(0, min(b, end) - max(a, start))
        return total


def suggestions_of(extracted: Any) -> list[Cause]:
    """The cleanup step's guesses as causes: sections and single passages it would leave out."""
    out: list[Cause] = []
    for section in extracted.sections:
        if section.suggestion is not None:
            d = section.suggestion
            out.append(Cause("suggestion", d.reason, section.char_start, section.char_end, d.code, "section", section.label))
    for item in extracted.paragraphs:
        if item.skip is not None:
            out.append(Cause("suggestion", item.skip.reason, item.base, item.base + len(item.paragraph.text), item.skip.code,
                             "passage", item.paragraph.section_label or None))
    return out


def resolve(extracted: Any, exclusions: dict | None = None) -> Resolution:
    """What is left out of `extracted`: the cleanup suggestions, changed by the saved or drafted exclusions."""
    text = extracted.text
    clean, stale = normalize(exclusions, text)
    suggestions = suggestions_of(extracted)
    put_back_sections = [(a["start"], a["end"]) for a in clean["sections"] if a["include"]]
    put_back_passages = [(a["start"], a["end"]) for a in clean["passages"] if a["include"]]
    active: list[Cause] = []
    put_back: list[Cause] = []
    for cause in suggestions:
        back = put_back_sections if cause.scope == "section" else put_back_passages
        if any(a < cause.end and b > cause.start for a, b in back):
            put_back.append(cause)
        else:
            active.append(cause)
    labels = {(s.char_start, s.char_end): s.label for s in extracted.sections}
    for a in clean["sections"]:
        if not a["include"]:
            active.append(Cause("section", "You left this section out.", a["start"], a["end"],
                                label=labels.get((a["start"], a["end"]))))
    for a in clean["passages"]:
        if not a["include"]:
            active.append(Cause("passage", "You left this passage out.", a["start"], a["end"]))
    if clean["start"]:
        active.append(Cause("start", "Before the story starts.", 0, clean["start"]["start"]))
    if clean["end"]:
        active.append(Cause("end", "After the story ends.", clean["end"]["end"], len(text)))
    def merge(causes: list[Cause]) -> list[tuple[int, int]]:
        merged: list[list[int]] = []
        for cause in sorted((c for c in causes if c.end > c.start), key=lambda c: (c.start, c.end)):
            if merged and cause.start <= merged[-1][1]:
                merged[-1][1] = max(merged[-1][1], cause.end)
            else:
                merged.append([cause.start, cause.end])
        return [(a, b) for a, b in merged]

    quiet = [c for c in active if not (c.kind == "suggestion" and c.scope == "passage")]
    return Resolution(merge(active), merge(quiet), sorted(active, key=lambda c: (c.start, c.end)), put_back, stale, clean)


@dataclass
class Piece:
    """The part of one paragraph that is kept. `paragraph` is the original when nothing was cut out of it."""
    paragraph: Any
    base: int
    page: int | None
    section: int
    long_split: bool


def kept_pieces(extracted: Any, resolution: Resolution) -> list[Piece]:
    """Every paragraph with the left-out text cut away: whole, in parts, or not at all."""
    out: list[Piece] = []
    ranges = resolution.ranges
    for item in extracted.paragraphs:
        paragraph = item.paragraph
        a, b = item.base, item.base + len(paragraph.text)
        position = bisect_left(ranges, (a, -1))
        if position:
            position -= 1
        cuts = [(max(x, a), min(y, b)) for x, y in ranges[position:] if y > a and x < b]
        if not cuts:
            out.append(Piece(paragraph, item.base, item.page, item.section, item.long_split))
            continue
        cursor, n = a, 0
        for x, y in [*cuts, (b, b)]:
            if x > cursor:
                text = paragraph.text[cursor - a:x - a]
                if text.strip():
                    n += 1
                    out.append(Piece(replace(paragraph, id=f"{paragraph.id}~{n}", text=text), cursor, item.page, item.section,
                                     item.long_split))
            cursor = max(cursor, y)
    return out
