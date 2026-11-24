"""The shared text format layer (S2.2): block style + inline runs. Used by variants (Compose) and zine text frames.

Stored sparse (only non-default values); `public()` returns the full shape. Offsets are Unicode code points into the
text the format belongs to. Pure functions; no database access.

    block: {font, size, leading, tracking, align, color, effects, paper}
    runs:  [{start, end, bold, italic, underline, strike, color, highlight, case, size_step, font}]  sorted, disjoint
"""
from __future__ import annotations

import json
import math
from copy import deepcopy
from typing import Any

from ..errors import WispError
from .riso import clean_colour

FONTS = ("serif", "sans", "display", "mono")
ALIGNS = ("left", "center", "right", "justify")
CASES = ("upper", "lower")
BOOLS = ("bold", "italic", "underline", "strike")
RUN_KEYS = {"start", "end", *BOOLS, "color", "highlight", "case", "size_step", "size_mult", "font"}
RUN_ATTRS = RUN_KEYS - {"start", "end"}
BLOCK_KEYS = ("font", "size", "leading", "tracking", "align", "color", "effects", "paper")
# The sheet's paper in Compose (a composition setting, kept in the block so it is saved, undone and restored with it).
# Absent means the older free-width sheet, so compositions made before paper sizes keep the layout they have.
PAPER_SIZES = ("a3", "a4", "a5", "a6", "b5", "letter", "legal", "tabloid")
PAPER_ORIENTATIONS = ("portrait", "landscape")
DEFAULT_BLOCK = {"font": "serif", "size": 18, "leading": 1.5, "tracking": 0, "align": "left", "color": "#1C1A17", "effects": {}}
DEFAULT_RUN = {"bold": False, "italic": False, "underline": False, "strike": False, "color": None, "highlight": None,
               "case": None, "size_step": 0, "font": None}
SIZE_STEP = (-3, 6)
SIZE_MULT = (0.05, 100.0)      # zines: an exact size, as a multiple of the frame's own size (1 is the frame's)
MAX_RUNS = 2000
EMPTY = {"block": {}, "runs": []}


def bad(message: str, **context: Any) -> WispError:
    return WispError("invalid_format", message, status_code=422, context=context or None)


def empty() -> dict:
    return {"block": {}, "runs": []}


# ----------------------------------------------------------------------------------------------------- validation
def _num(value: Any, field: str, lo: float, hi: float) -> float | int:
    if type(value) not in (int, float) or isinstance(value, bool) or not math.isfinite(value) or not lo <= value <= hi:
        raise bad(f"{field} must be a number from {lo:g} to {hi:g}.", field=field)
    return value


def _effects(value: Any) -> dict:
    if not isinstance(value, dict) or set(value) - {"preset", "marks", "passages", "text"}:
        raise bad("effects may hold preset, marks, passages and text only.", field="effects")
    out: dict = {}
    if "preset" in value:
        preset = value["preset"]
        if preset is not None and (not isinstance(preset, str) or not 1 <= len(preset) <= 40):
            raise bad("effects.preset must be null or a short name.", field="effects.preset")
        out["preset"] = preset
    for key in ("marks", "passages", "text"):
        if key in value:
            if not isinstance(value[key], dict) or len(json.dumps(value[key])) > 4000:
                raise bad(f"effects.{key} must be an object.", field=f"effects.{key}")
            out[key] = deepcopy(value[key])
    return out


def _paper(value: Any) -> dict:
    if not isinstance(value, dict) or set(value) - {"size", "orientation"} or "size" not in value:
        raise bad("block.paper must be {size, orientation?}.", field="block.paper")
    if value["size"] not in PAPER_SIZES:
        raise bad("block.paper.size must be one of " + ", ".join(PAPER_SIZES) + ".", field="block.paper.size")
    orientation = value.get("orientation", "portrait")
    if orientation not in PAPER_ORIENTATIONS:
        raise bad("block.paper.orientation must be portrait or landscape.", field="block.paper.orientation")
    return {"size": value["size"], "orientation": orientation}


def clean_block_patch(patch: Any) -> dict:
    """Validate a partial block. A key set to null removes the override (back to the default)."""
    if not isinstance(patch, dict) or set(patch) - set(BLOCK_KEYS):
        raise bad("block may hold " + ", ".join(BLOCK_KEYS) + ".", field="block")
    out: dict = {}
    for key, value in patch.items():
        if value is None:
            out[key] = None
        elif key == "font":
            if value not in FONTS:
                raise bad("block.font must be one of " + ", ".join(FONTS) + ".", field="block.font")
            out[key] = value
        elif key == "size":
            out[key] = _num(value, "block.size", 4, 400)
        elif key == "leading":
            out[key] = _num(value, "block.leading", 0.8, 4)
        elif key == "tracking":
            out[key] = _num(value, "block.tracking", -0.2, 2)
        elif key == "align":
            if value not in ALIGNS:
                raise bad("block.align must be one of " + ", ".join(ALIGNS) + ".", field="block.align")
            out[key] = value
        elif key == "color":
            out[key] = clean_colour(value, "block.color")
        elif key == "paper":
            out[key] = _paper(value)
        else:
            out[key] = _effects(value)
    return out


def clean_run_attrs(attrs: dict, where: str = "run") -> dict:
    """Validate run attributes (no start/end). Defaults (false/null/0) are dropped, so the result is sparse."""
    out: dict = {}
    for key, value in attrs.items():
        if key in BOOLS:
            if type(value) is not bool:
                raise bad(f"{where}.{key} must be true or false.", field=key)
            if value:
                out[key] = True
        elif key in ("color", "highlight"):
            if value is not None:
                out[key] = clean_colour(value, f"{where}.{key}")
        elif key == "case":
            if value is not None:
                if value not in CASES:
                    raise bad(f"{where}.case must be upper, lower or null.", field=key)
                out[key] = value
        elif key == "size_step":
            if type(value) is not int or not SIZE_STEP[0] <= value <= SIZE_STEP[1]:
                raise bad(f"{where}.size_step must be an integer from {SIZE_STEP[0]} to {SIZE_STEP[1]}.", field=key)
            if value:
                out[key] = value
        elif key == "size_mult":
            if value is not None:
                if type(value) not in (int, float) or isinstance(value, bool) or not math.isfinite(value)                         or not SIZE_MULT[0] <= value <= SIZE_MULT[1]:
                    raise bad(f"{where}.size_mult must be a number from {SIZE_MULT[0]:g} to {SIZE_MULT[1]:g} or null.", field=key)
                if round(float(value), 5) != 1:
                    out[key] = round(float(value), 5)
        elif key == "font":
            if value is not None:
                if value not in FONTS:
                    raise bad(f"{where}.font must be one of " + ", ".join(FONTS) + " or null.", field=key)
                out[key] = value
        else:
            raise bad(f"{where} has an unsupported attribute: {key}.", field=key)
    return out


def _span(run: Any, length: int, where: str) -> tuple[int, int]:
    if not isinstance(run, dict):
        raise bad(f"{where} must be an object with start and end.")
    s, e = run.get("start"), run.get("end")
    if type(s) is not int or type(e) is not int or not 0 <= s < e <= length:
        raise bad(f"{where} start/end must be integers with 0 <= start < end <= {length}.", field=where)
    return s, e


def clean_runs(runs: Any, length: int) -> list[dict]:
    """Validate a stored/submitted run list: sorted, disjoint, inside the text. Returns the sparse normalised list."""
    if not isinstance(runs, list) or len(runs) > MAX_RUNS:
        raise bad(f"runs must be a list of up to {MAX_RUNS} runs.", field="runs")
    out, last = [], 0
    for n, run in enumerate(runs):
        s, e = _span(run, length, f"runs[{n}]")
        if s < last:
            raise bad("Runs must be sorted and must not overlap.", field=f"runs[{n}]")
        attrs = clean_run_attrs({k: v for k, v in run.items() if k not in ("start", "end")}, f"runs[{n}]")
        last = e
        if attrs:
            out.append({"start": s, "end": e, **attrs})
    return normalise_runs(out)


def clean_format(value: Any, length: int) -> dict:
    if not isinstance(value, dict) or set(value) - {"block", "runs"}:
        raise bad("format is {block, runs}.")
    block = {k: v for k, v in clean_block_patch(value.get("block", {})).items() if v is not None}
    return {"block": block, "runs": clean_runs(value.get("runs", []), length)}


# ----------------------------------------------------------------------------------------------------- run algebra
def _attrs(run: dict) -> dict:
    return {k: v for k, v in run.items() if k not in ("start", "end")}


def normalise_runs(runs: list[dict]) -> list[dict]:
    """Sorted, disjoint, no empty spans, no attribute-less runs, adjacent identical runs merged."""
    out: list[dict] = []
    for run in sorted(runs, key=lambda r: (r["start"], r["end"])):
        if run["end"] <= run["start"] or not _attrs(run):
            continue
        if out and out[-1]["end"] == run["start"] and _attrs(out[-1]) == _attrs(run):
            out[-1] = {**out[-1], "end": run["end"]}
        else:
            out.append(dict(run))
    return out


def _cut(runs: list[dict], a: int, b: int) -> list[dict]:
    """Runs with the range [a, b) removed (pieces outside kept)."""
    out = []
    for r in runs:
        if r["end"] <= a or r["start"] >= b:
            out.append(r)
            continue
        if r["start"] < a:
            out.append({**r, "end": a})
        if r["end"] > b:
            out.append({**r, "start": b})
    return out


def set_attrs(runs: list[dict], a: int, b: int, attrs: dict) -> list[dict]:
    """Apply attributes over [a, b): existing attributes are kept unless overridden (null/false removes one)."""
    pieces: list[dict] = []
    cursor = a
    for r in sorted((r for r in runs if r["start"] < b and r["end"] > a), key=lambda r: r["start"]):
        s, e = max(r["start"], a), min(r["end"], b)
        if s > cursor:
            pieces.append({"start": cursor, "end": s, **attrs})
        merged = {**_attrs(r), **attrs}
        pieces.append({"start": s, "end": e, **merged})
        cursor = e
    if cursor < b:
        pieces.append({"start": cursor, "end": b, **attrs})
    # `attrs` here is already sparse: explicit removals are expressed by `clear_attrs`
    return normalise_runs(_cut(runs, a, b) + pieces)


def clear_attrs(runs: list[dict], a: int, b: int, names: list[str] | None) -> list[dict]:
    """Remove all formatting over [a, b), or only the named attributes."""
    if names is None:
        return normalise_runs(_cut(runs, a, b))
    inside = []
    for r in runs:
        if r["start"] < b and r["end"] > a:
            s, e = max(r["start"], a), min(r["end"], b)
            kept = {k: v for k, v in _attrs(r).items() if k not in names}
            inside.append({"start": s, "end": e, **kept})
    return normalise_runs(_cut(runs, a, b) + inside)


def remap_runs(runs: list[dict], cs: int, ce: int, new_len: int) -> list[dict]:
    """Remap runs when text [cs, ce) is replaced by `new_len` characters.

    * a run that covers the whole replaced span (start <= cs and end >= ce; for a pure insertion strictly inside the
      run) stretches or shrinks with the replacement, so a bold word swapped for another stays bold;
    * runs before the span stay, runs after it shift;
    * a run partly inside the span keeps the part outside it; runs wholly inside the span are dropped;
    * the new text itself is plain unless a covering run extends over it.
    """
    delta = new_len - (ce - cs)
    out: list[dict] = []
    for r in runs:
        s, e = r["start"], r["end"]
        if cs == ce:
            if e <= cs:
                out.append(r)
            elif s >= cs:
                out.append({**r, "start": s + delta, "end": e + delta})
            else:
                out.append({**r, "end": e + delta})
            continue
        if e <= cs:
            out.append(r)
        elif s >= ce:
            out.append({**r, "start": s + delta, "end": e + delta})
        elif s <= cs and e >= ce:
            out.append({**r, "end": e + delta})
        else:
            if s < cs:
                out.append({**r, "end": cs})
            if e > ce:
                out.append({**r, "start": cs + new_len, "end": e + delta})
    return normalise_runs(out)


def remap_spans(spans: list[dict], cs: int, ce: int, new_len: int) -> list[dict]:
    """Same for point annotations ({start, end, ...}): shifted when after, dropped when overlapped by the edit."""
    delta = new_len - (ce - cs)
    out = []
    for sp in spans:
        if sp["end"] <= cs:
            out.append(sp)
        elif sp["start"] >= ce:
            out.append({**sp, "start": sp["start"] + delta, "end": sp["end"] + delta})
        # overlapped by the edit: the annotation no longer describes the text
    return out


def check_runs(runs: list[dict], length: int) -> None:
    """Invariants the property tests assert: sorted, disjoint, non-empty, inside the text."""
    last = 0
    for r in runs:
        if not (last <= r["start"] < r["end"] <= length):
            raise AssertionError(f"bad run {r} (previous end {last}, text length {length})")
        last = r["end"]


# ----------------------------------------------------------------------------------------------------- public shape
def public(fmt: dict) -> dict:
    block = {**DEFAULT_BLOCK, **{k: v for k, v in fmt.get("block", {}).items() if v is not None}}
    if "effects" not in fmt.get("block", {}):
        block["effects"] = {}
    runs = [{"start": r["start"], "end": r["end"], **DEFAULT_RUN, **_attrs(r)} for r in fmt.get("runs", [])]
    return {"block": block, "runs": runs}


def dumps_fmt(fmt: dict) -> str:
    return json.dumps(fmt, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def apply_request(fmt: dict, length: int, payload: dict) -> dict:
    """New format after a `format` request {block?, runs_set?, runs_clear?}. Raises when nothing would change."""
    new = {"block": dict(fmt.get("block", {})), "runs": [dict(r) for r in fmt.get("runs", [])]}
    if "block" in payload:
        for key, value in clean_block_patch(payload["block"]).items():
            if value is None:
                new["block"].pop(key, None)
            elif key == "effects":
                merged = {**new["block"].get("effects", {}), **value}
                new["block"]["effects"] = {k: v for k, v in merged.items() if v is not None}
            else:
                new["block"][key] = value
    for field, op in (("runs_set", "set"), ("runs_clear", "clear")):
        items = payload.get(field)
        if items is None:
            continue
        if not isinstance(items, list) or len(items) > 500:
            raise bad(f"{field} must be a list of up to 500 items.", field=field)
        for n, item in enumerate(items):
            s, e = _span(item, length, f"{field}[{n}]")
            if op == "set":
                raw = {k: v for k, v in item.items() if k not in ("start", "end")}
                if not raw:
                    raise bad(f"{field}[{n}] sets no attribute.", field=field)
                # attributes written as false/null/0 remove that attribute from the range
                removals = [k for k, v in raw.items() if k in RUN_ATTRS and (v is None or v is False or (k == "size_step" and v == 0))]
                setting = clean_run_attrs({k: v for k, v in raw.items() if k not in removals}, f"{field}[{n}]")
                for k in removals:
                    clean_run_attrs({k: DEFAULT_RUN.get(k)}, f"{field}[{n}]")     # validates the key
                if removals:
                    new["runs"] = clear_attrs(new["runs"], s, e, removals)
                if setting:
                    new["runs"] = set_attrs(new["runs"], s, e, setting)
            else:
                names = item.get("attrs")
                if names is not None and (not isinstance(names, list) or any(n_ not in RUN_ATTRS for n_ in names)):
                    raise bad(f"{field}[{n}].attrs must be a list of run attributes.", field=field)
                new["runs"] = clear_attrs(new["runs"], s, e, names)
    check_runs(new["runs"], length)
    return new
