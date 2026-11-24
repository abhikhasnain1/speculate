"""Facets for the Observe Filters panel: the sources of one database, grouped by every field they carry.

Read from the live source rows (title, authors, tags and metadata as they are now), never from the per-passage
`source_snapshot`: fixing a typo in a source's metadata must not need re-embedding. Sources in the trash or deleted are
left out. Every facet is source-level, so the client turns any filter combination into a list of source ids and the
query endpoint only needs `only_sources`.
"""
from __future__ import annotations

import math
import re
from typing import Any

from .db import Database
from .util import loads

MAX_VALUES = 12             # shown values per field; more than this become the top 11 plus "Other"
OTHER, MISSING = "__other__", "__missing__"
YEAR_LOW, YEAR_HIGH = 1000, 2100
NUMERIC_BINS = 8
DISCRETE_LIMIT = 10         # a numeric field with at most this many distinct values lists each value


def _number(text: str) -> float | None:
    try:
        n = float(text.strip().replace(",", "")) if text.strip() else None
    except ValueError:
        return None
    return n if n is not None and math.isfinite(n) else None


_DECADE_WORD = re.compile(r"^(\d{3}0)'?s$")


def _time_number(text: str) -> float | None:
    """A number, or a decade written as a word ("1950s", "1950's") as the year it starts: those are time, not categories."""
    n = _number(text)
    if n is not None:
        return n
    m = _DECADE_WORD.match(text.strip())
    return float(m.group(1)) if m else None


def _fmt(n: float) -> str:
    return f"{n:g}"


def _nice_step(raw: float) -> float:
    if raw <= 0:
        return 1.0
    mag = 10 ** math.floor(math.log10(raw))
    for m in (1, 2, 2.5, 5, 10):
        if raw <= m * mag:
            return m * mag
    return 10 * mag


def _entry(value: str, label: str, source_ids: list[str], chunks: dict[str, int], role: str = "value") -> dict:
    return {"value": value, "label": label, "role": role, "sources": len(source_ids),
            "passages": sum(chunks.get(s, 0) for s in source_ids), "source_ids": source_ids}


def _categorical(per_source: dict[str, list[str]], order: list[str], chunks: dict[str, int]) -> tuple[list[dict], bool]:
    """Values by number of sources, most first. Spellings that differ only in case or spacing are one value, shown the way
    most sources spell it. Returns the entries and whether any source has several values."""
    groups: dict[str, dict[str, Any]] = {}
    multi = False
    for sid in order:
        seen: set[str] = set()
        values = per_source.get(sid, [])
        multi = multi or len(values) > 1
        for raw in values:
            text = " ".join(raw.split())
            key = text.casefold()
            if not key or key in seen:
                continue
            seen.add(key)
            g = groups.setdefault(key, {"ids": [], "spellings": {}})
            g["ids"].append(sid)
            g["spellings"][text] = g["spellings"].get(text, 0) + 1
    ranked = sorted(groups.values(), key=lambda g: (-len(g["ids"]), -sum(chunks.get(s, 0) for s in g["ids"]),
                                                   min(g["spellings"]).casefold()))
    label = lambda g: min(g["spellings"].items(), key=lambda kv: (-kv[1], kv[0]))[0]  # noqa: E731
    keep = ranked if len(ranked) <= MAX_VALUES else ranked[:MAX_VALUES - 1]
    out = [_entry(label(g), label(g), g["ids"], chunks) for g in keep]
    if len(ranked) > len(keep):
        folded = sorted({s for g in ranked[len(keep):] for s in g["ids"]}, key=order.index)
        out.append(_entry(OTHER, "Other", folded, chunks, "other"))
    return out, multi


def _decades(nums: dict[str, float], order: list[str], chunks: dict[str, int]) -> list[dict]:
    bins: dict[int, list[str]] = {}
    for sid in order:
        if sid in nums:
            bins.setdefault(int(nums[sid] // 10 * 10), []).append(sid)
    return [_entry(str(d), f"{d}s", ids, chunks) for d, ids in sorted(bins.items())]


def _numeric_bins(nums: dict[str, float], order: list[str], chunks: dict[str, int]) -> list[dict]:
    distinct = sorted(set(nums.values()))
    if len(distinct) <= DISCRETE_LIMIT:
        return [_entry(_fmt(v), _fmt(v), [s for s in order if nums.get(s) == v], chunks) for v in distinct]
    lo, hi = distinct[0], distinct[-1]
    step = _nice_step((hi - lo) / NUMERIC_BINS)
    start = math.floor(lo / step) * step
    count = max(1, int(math.floor((hi - start) / step)) + 1)
    bins: list[list[str]] = [[] for _ in range(count)]
    for sid in order:
        if sid in nums:
            bins[min(int((nums[sid] - start) // step), count - 1)].append(sid)
    out = []
    for i, ids in enumerate(bins):
        a, b = start + i * step, start + (i + 1) * step
        out.append(_entry(_fmt(a), f"{_fmt(a)}\u2013{_fmt(b)}", ids, chunks))
    return out


def _field(key: str, label: str, per_source: dict[str, list[str]], order: list[str], chunks: dict[str, int],
           multi_kind: bool = False) -> dict | None:
    present = [s for s in order if any(v.strip() for v in per_source.get(s, []))]
    if not present:
        return None
    missing = [s for s in order if s not in present]
    kind, multi = "categorical", multi_kind
    nums: dict[str, float] = {}
    if not multi_kind:
        parsed = {s: _time_number(per_source[s][0]) for s in present}
        if all(v is not None for v in parsed.values()):
            nums = {s: v for s, v in parsed.items() if v is not None}
    if nums:
        year = all(float(v).is_integer() and YEAR_LOW <= v <= YEAR_HIGH for v in nums.values())
        kind = "year" if year else "numeric"
        values = _decades(nums, order, chunks) if year else _numeric_bins(nums, order, chunks)
    else:
        values, multi = _categorical({s: [v for v in per_source.get(s, []) if v.strip()] for s in present}, order, chunks)
        multi = multi or multi_kind
    if missing:
        values.append(_entry(MISSING, "Not set", missing, chunks, "missing"))
    return {"key": key, "label": label, "kind": kind, "multi": multi, "set_count": len(present), "values": values}


def build_facets(db: Database, db_id: str) -> dict:
    """The database's live sources with their fields, and one entry per field value with the sources that carry it."""
    rows = db.all("SELECT s.id, s.title, s.authors, s.tags, s.metadata, COUNT(c.id) AS n "
                  "FROM chunk c JOIN source_text s ON s.id=c.source_id "
                  "WHERE c.db_id=? AND s.deleted_at IS NULL GROUP BY s.id ORDER BY MIN(c.global_seq)", (db_id,))
    order = [r["id"] for r in rows]
    chunks = {r["id"]: r["n"] for r in rows}
    sources, authors, tags, meta = [], {}, {}, {}
    for r in rows:
        a, t, m = loads(r["authors"], []), loads(r["tags"], []), loads(r["metadata"], {})
        sources.append({"id": r["id"], "title": r["title"], "authors": a, "tags": t, "metadata": m, "chunk_count": r["n"]})
        authors[r["id"]], tags[r["id"]] = [x for x in a if isinstance(x, str)], [x for x in t if isinstance(x, str)]
        for k, v in m.items():
            if isinstance(v, str):
                meta.setdefault(k, {})[r["id"]] = [v]
    fields = [f for f in (_field("authors", "Author", authors, order, chunks, True),
                          _field("tags", "Tag", tags, order, chunks, True)) if f]
    for k in sorted(meta, key=lambda k: (-len(meta[k]), k.casefold())):
        f = _field(f"meta:{k}", k, meta[k], order, chunks)
        if f:
            fields.append(f)
    return {"db_id": db_id, "source_count": len(order), "passage_count": sum(chunks.values()),
            "sources": sources, "fields": fields}
