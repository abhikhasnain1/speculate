"""Queries (text / arithmetic / axis / both / examples / contrast / surprise), compare, paragraph groups and lexicon."""
from __future__ import annotations

import threading
from collections import OrderedDict
from typing import Any

import numpy as np

from ..arithmetic import MAX_OPERANDS, combine_vectors
from ..embeddings import validate_and_normalize
from ..errors import WispError
from . import vocab as vocab_mod
from .db import Database
from .embedding import Embedding
from .grammar import is_swappable_form
from .util import (clean_description, clean_int, clean_name, clean_number, dumps, err, loads, new_id, not_found, now,
                   reject_unknown, require_object)

ANCHOR_POOL = 200
MAX_QUERY_TEXT = 500
MIN_BOTH, MAX_BOTH = 2, 4
MAX_EXAMPLES = 20
SURPRISE_WINDOW = 3
MMR_LAMBDA = 0.7
MMR_POOL_FACTOR = 10
MMR_POOL_MAX = 1000


def _term_text(value: Any, field: str) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > MAX_QUERY_TEXT:
        raise err("invalid_request", f"{field} must be text of 1–{MAX_QUERY_TEXT} characters.", 422, field=field)
    return value


def _fmt_weight(w: float) -> str:
    return f"{w:g}"


def _display_term(text: str) -> str:
    return f'"{text}"' if any(c.isspace() or c in "+-−*" for c in text) else text


def _id_list(value: Any, field: str, low: int, high: int, code: str = "invalid_query") -> list[str]:
    if not isinstance(value, list) or not low <= len(value) <= high or any(not isinstance(x, str) or not x for x in value):
        raise err(code, f"{field} must be a list of {low}–{high} ids.", 422, field=field)
    return list(dict.fromkeys(value))


def _plural(n: int, noun: str) -> str:
    return f"{n} {noun}" if n == 1 else f"{n} {noun}s"


def contrast_display(spec: dict, titles: dict[str, str] | None = None) -> str:
    """`distinctive passages: Salt Atlas vs the rest` / `... vs The Lantern Archive` (source ids stand in until titles are known)."""
    name = lambda ids: ", ".join((titles or {}).get(i) or i for i in ids)  # noqa: E731
    against = spec.get("against")
    return f"distinctive passages: {name(spec['target'])} vs {name(against) if against else 'the rest'}"


def parse_query(raw: Any, titles: dict[str, str] | None = None) -> tuple[dict, str]:
    """Validate a query spec; returns (normalised spec, display string)."""
    spec = require_object(raw)
    kind = spec.get("kind")
    if kind == "text":
        reject_unknown(spec, {"kind", "text"})
        text = _term_text(spec.get("text"), "text")
        return {"kind": "text", "text": text}, f'"{text}"'
    if kind == "arithmetic":
        reject_unknown(spec, {"kind", "terms"})
        terms = spec.get("terms")
        if not isinstance(terms, list) or not 1 <= len(terms) <= MAX_OPERANDS:
            raise err("invalid_arithmetic", f"Use 1–{MAX_OPERANDS} terms.", 422)
        clean, parts = [], []
        for i, term in enumerate(terms):
            term = require_object(term)
            reject_unknown(term, {"text", "weight"})
            text = _term_text(term.get("text"), "terms.text")
            weight = clean_number(term.get("weight", 1), "terms.weight")
            if weight == 0:
                raise err("invalid_arithmetic", "A term's weight cannot be zero.", 422)
            clean.append({"text": text, "weight": weight})
            magnitude = abs(weight)
            body = _display_term(text) if magnitude == 1 else f"{_fmt_weight(magnitude)} × {_display_term(text)}"
            sign = "−" if weight < 0 else "+"
            parts.append(("−" + body if weight < 0 else body) if i == 0 else f"{sign} {body}")
        return {"kind": "arithmetic", "terms": clean}, " ".join(parts)
    if kind == "axis":
        reject_unknown(spec, {"kind", "negative", "positive", "anchor"})
        negative, positive = _term_text(spec.get("negative"), "negative"), _term_text(spec.get("positive"), "positive")
        out = {"kind": "axis", "negative": negative, "positive": positive}
        display = f"{negative} ↔ {positive}"
        if spec.get("anchor") is not None:
            out["anchor"] = _term_text(spec["anchor"], "anchor")
            display += f', about "{out["anchor"]}"'
        return out, display
    if kind == "both":
        reject_unknown(spec, {"kind", "terms"})
        terms = spec.get("terms")
        if not isinstance(terms, list) or not MIN_BOTH <= len(terms) <= MAX_BOTH:
            raise err("invalid_query", f"Use {MIN_BOTH}–{MAX_BOTH} terms.", 422, field="terms")
        clean = [_term_text(t, "terms") for t in terms]
        return {"kind": "both", "terms": clean}, " & ".join(clean)
    if kind == "examples":
        reject_unknown(spec, {"kind", "like", "unlike"})
        like = _id_list(spec.get("like"), "like", 1, MAX_EXAMPLES)
        unlike = _id_list(spec.get("unlike", []), "unlike", 0, MAX_EXAMPLES)
        out = {"kind": "examples", "like": like}
        display = f"like {_plural(len(like), 'passage')}"
        if unlike:
            out["unlike"] = unlike
            display += f", not {len(unlike)}"
        return out, display
    if kind == "contrast":
        reject_unknown(spec, {"kind", "target", "against"})
        target = _id_list(spec.get("target"), "target", 1, 10_000, "invalid_contrast")
        out = {"kind": "contrast", "target": target}
        if spec.get("against") is not None:
            out["against"] = _id_list(spec["against"], "against", 1, 10_000, "invalid_contrast")
            if set(out["against"]) & set(target):
                raise err("invalid_contrast", "A source cannot be on both sides of a contrast.", 422)
        return out, contrast_display(out, titles)
    if kind == "surprise":
        reject_unknown(spec, {"kind", "scope", "near"})
        scope = spec.get("scope")
        if scope not in ("neighbours", "book"):
            raise err("invalid_query", "scope must be neighbours or book.", 422, field="scope")
        out = {"kind": "surprise", "scope": scope}
        display = f"outliers ({'compared with nearby passages' if scope == 'neighbours' else 'compared with the whole source'})"
        if spec.get("near") is not None:
            out["near"] = _term_text(spec["near"], "near")
            display += f' about "{out["near"]}"'
        return out, display
    if kind == "region":
        reject_unknown(spec, {"kind", "level", "region", "label", "grouping"})
        level, region = spec.get("level"), spec.get("region")
        if level not in ("coarse", "fine"):
            raise err("invalid_query", "level must be coarse or fine.", 422, field="level")
        if not isinstance(region, int) or isinstance(region, bool) or region < 0:
            raise err("invalid_query", "region must be a region id.", 422, field="region")
        out = {"kind": "region", "level": level, "region": region, **_grouping_of(spec)}
        label = spec.get("label")
        if label is not None:
            if not isinstance(label, str) or len(label) > MAX_QUERY_TEXT:
                raise err("invalid_query", "label must be text.", 422, field="label")
            out["label"] = label.strip()
        return out, f"region: {out['label']}" if out.get("label") else f"region {region}"
    if kind == "bridge":
        return parse_bridge(spec)
    raise err("invalid_query", "query.kind must be text, arithmetic, axis, both, examples, contrast, surprise, region or bridge.", 422)


# =====================================================================================================================
# Bridges (Observe update, phase D5). Everything the `bridge` search kind adds to this module lives in this section:
# its spec, its candidates and the per-result annotation. The graph maths is in graph.py. `parse_query` and `run_query`
# call in with one line each.
# =====================================================================================================================
def _grouping_of(spec: dict) -> dict:
    """`{"grouping": "theme"}` when a region or bridge query names the theme arrangement (its region ids belong to it), else {}."""
    grouping = spec.get("grouping")
    if grouping not in (None, "source", "theme"):
        raise err("invalid_query", "grouping must be source or theme.", 422, field="grouping")
    return {"grouping": "theme"} if grouping == "theme" else {}


def parse_bridge(spec: dict) -> tuple[dict, str]:
    """{"kind": "bridge", "level"?: "coarse"|"fine" (default fine), "between"?: [region, region], "labels"?: [text, text]}."""
    reject_unknown(spec, {"kind", "level", "between", "labels", "grouping"})
    level = spec.get("level", "fine")
    if level not in ("coarse", "fine"):
        raise err("invalid_query", "level must be coarse or fine.", 422, field="level")
    out: dict[str, Any] = {"kind": "bridge", "level": level, **_grouping_of(spec)}
    between, labels = spec.get("between"), spec.get("labels")
    names = ["", ""]
    if between is not None:
        if (not isinstance(between, list) or len(between) != 2 or any(type(r) is not int or r < 0 for r in between)
                or between[0] == between[1]):
            raise err("invalid_query", "between must be two different region ids.", 422, field="between")
        out["between"] = list(between)
        names = [f"region {r}" for r in between]
        if labels is not None:
            if (not isinstance(labels, list) or len(labels) != 2
                    or any(not isinstance(t, str) or len(t) > MAX_QUERY_TEXT for t in labels)):
                raise err("invalid_query", "labels must be two names.", 422, field="labels")
            out["labels"] = [t.strip() for t in labels]
            names = [t or n for t, n in zip(out["labels"], names)]
    return out, f"bridges between {names[0]} and {names[1]}" if between is not None else "bridges between regions"


def bridge_pool(embedding: Any, db_id: str, spec: dict) -> tuple[np.ndarray, np.ndarray, dict]:
    """(scores, candidate rows, graph fields) for a bridge query: every passage with a bridge score above 0, best first
    once ranked. The source filters apply afterwards, with the other kinds, so they narrow what is ranked."""
    found = embedding.bridges(db_id, spec["level"], spec.get("between"), spec.get("grouping", "source"))
    scores = found["score"].astype(np.float32)
    return scores, np.flatnonzero(scores > 0), found


def bridge_annotate(results: list[dict], index: Any, found: dict) -> None:
    """Adds `bridge` ({regions: [a, b], shares: [share a, share b]}) to each result."""
    position = {cid: i for i, cid in enumerate(index.chunk_ids)}
    for item in results:
        i = position[item["chunk_id"]]
        item["bridge"] = {"regions": [int(found["a"][i]), int(found["b"][i])],
                          "shares": [round(float(found["share_a"][i]), 4), round(float(found["share_b"][i]), 4)]}


# =====================================================================================================================
# Filters (Observe update, phase C): `only_sources` and `must_contain`. Kept apart from the query kinds above so a later
# phase can add its own search kind without touching them. Both narrow the candidates *before* top N, per source and
# Spread out, so a filtered query still returns a full list when enough passages qualify.
# =====================================================================================================================
MAX_MUST_TEXT = 200
MUST_MODES = ("word", "phrase")
_APOSTROPHES = str.maketrans({"\u2019": "'", "\u2018": "'", "\u02bc": "'"})


def parse_only_sources(value: Any) -> list[str] | None:
    """None (no filter) or the de-duplicated list of source ids. An empty list is a filter that nothing passes."""
    if value is None:
        return None
    if not isinstance(value, list) or any(not isinstance(x, str) or not x for x in value):
        raise err("invalid_request", "only_sources must be a list of source ids.", 422, field="only_sources")
    return list(dict.fromkeys(value))


def parse_must_contain(value: Any) -> dict | None:
    """None or {"text", "mode"} with the text trimmed. Mode defaults to "word"."""
    if value is None:
        return None
    spec = require_object(value)
    reject_unknown(spec, {"text", "mode"})
    text, mode = spec.get("text"), spec.get("mode", "word")
    if not isinstance(text, str) or not text.strip() or len(text.strip()) > MAX_MUST_TEXT:
        raise err("invalid_must_contain", f"must_contain.text must be 1\u2013{MAX_MUST_TEXT} characters.", 422, field="must_contain")
    if mode not in MUST_MODES:
        raise err("invalid_must_contain", "must_contain.mode must be word or phrase.", 422, field="must_contain")
    return {"text": " ".join(text.split()), "mode": mode}


def _fold_text(text: str) -> str:
    """Lowercase, one apostrophe, single spaces: what both the passages and the typed text are reduced to before matching."""
    return " ".join(text.lower().translate(_APOSTROPHES).split())


def _is_word_char(ch: str) -> bool:
    return ch.isalnum() or ch == "_"


def must_contain_needles(must: dict) -> list[tuple[str, bool, bool]]:
    """(text, check the left edge, check the right edge) for each piece a passage must contain. An edge is checked for
    "word boundary" only where it is a letter or digit, so "don't" and "C++" work. word: each word of the text, in any
    order. phrase: the words as one piece (passages are reduced to single spaces, so a phrase is a plain substring)."""
    tokens = _fold_text(must["text"]).split()
    pieces = [" ".join(tokens)] if must["mode"] == "phrase" else list(dict.fromkeys(tokens))
    return [(p, _is_word_char(p[0]), _is_word_char(p[-1])) for p in pieces]


def _has_whole(text: str, needle: str, left: bool, right: bool) -> bool:
    i, n = text.find(needle), len(needle)
    while i != -1:
        j = i + n
        if (not left or i == 0 or not _is_word_char(text[i - 1])) and (not right or j == len(text) or not _is_word_char(text[j])):
            return True
        i = text.find(needle, i + 1)
    return False


def must_contain_mask(texts: list[str], must: dict) -> np.ndarray:
    """Boolean mask over passage texts already reduced by `_fold_text`. Plain substring searches only (no regex), which
    keeps a 20,000-passage scan to a few tens of milliseconds."""
    needles = must_contain_needles(must)
    first = needles[0][0]
    rest = needles[1:]
    mask = np.zeros(len(texts), dtype=bool)
    for i, t in enumerate(texts):
        if first in t and _has_whole(t, *needles[0]) and all(_has_whole(t, *n) for n in rest):
            mask[i] = True
    return mask


def must_contain_words(must: dict) -> list[str]:
    """The words a result card should mark for this filter."""
    return list(dict.fromkeys(_fold_text(must["text"]).split()))


def filter_note(filters: dict | None) -> str:
    """` · in 3 sources · containing "sea"`: what a saved group's query text adds when it was filtered."""
    if not filters:
        return ""
    parts = []
    if filters.get("only_sources") is not None:
        parts.append("in " + _plural(len(filters["only_sources"]), "source"))
    if filters.get("must_contain"):
        parts.append(f'containing "{filters["must_contain"]["text"]}"')
    return "".join(f" · {p}" for p in parts)


class PassageFilters:
    """Row masks for `only_sources` and `must_contain`. Keeps the lowercased text of each in-memory index so a scan is cheap."""

    def __init__(self, db: Database) -> None:
        self.db = db
        self._texts: OrderedDict[int, tuple[Any, list[str]]] = OrderedDict()
        self._lock = threading.Lock()

    def lowered(self, index) -> list[str]:
        key = id(index)
        with self._lock:
            hit = self._texts.get(key)
            if hit is not None and hit[0] is index:
                self._texts.move_to_end(key)
                return hit[1]
        by_id = {}
        for r in self.db.all("SELECT id, text FROM chunk WHERE db_id=?", (index.db_id,)):
            by_id[r["id"]] = _fold_text(r["text"])
        texts = [by_id.get(cid, "") for cid in index.chunk_ids]
        with self._lock:
            self._texts[key] = (index, texts)     # holds the index, so its id cannot be reused while cached
            while len(self._texts) > 3:
                self._texts.popitem(last=False)
        return texts

    def mask(self, index, only: list[str] | None, must: dict | None) -> np.ndarray | None:
        """None when there is no filter; else a boolean array aligned to the index rows."""
        if only is None and must is None:
            return None
        allowed = np.ones(len(index.chunk_ids), dtype=bool)
        if only is not None:
            known = set(index.source_order)
            unknown = [s for s in only if s not in known]
            if unknown:
                raise err("unknown_source", "Some sources are not in this database.", 422, source_ids=unknown)
            allowed &= np.isin(np.array(index.source_ids), only) if only else False
        if must is not None:
            allowed &= must_contain_mask(self.lowered(index), must)
        return allowed

    @staticmethod
    def echo(allowed: np.ndarray | None, only: list[str] | None, must: dict | None) -> dict:
        return {"only_sources": only, "must_contain": must, "matching_passages": int(allowed.sum()) if allowed is not None else None,
                **({"must_contain_words": must_contain_words(must)} if must else {})}


class Observe:
    def __init__(self, db: Database, embedding: Embedding, extractor: Any) -> None:
        self.db = db
        self.embedding = embedding
        self.extractor = extractor
        self._runs: OrderedDict[str, dict] = OrderedDict()
        self._lexicons: dict[str, tuple[tuple, dict]] = {}
        self.keywords: Any = None          # the Keywords service (set by SpeculateService): orders the lexicon
        self._lock = threading.Lock()
        self._filters = PassageFilters(db)

    # ----- filters (see PassageFilters) ------------------------------------
    def filter_mask(self, index, only: list[str] | None, must: dict | None) -> np.ndarray | None:
        return self._filters.mask(index, only, must)

    def filters_echo(self, index, allowed, only, must) -> dict:
        return self._filters.echo(allowed, only, must)

    # ----- query -----------------------------------------------------------
    def _embed_unit(self, provider: Any, text: str, dimension: int) -> np.ndarray:
        raw = np.asarray(provider.embed_query(text), dtype=np.float32)
        if raw.ndim != 1:
            raise err("invalid_embeddings", "The embedding model returned an invalid query vector.", 502)
        return validate_and_normalize([raw], expected_rows=1, expected_dimension=dimension)[0]

    def _source_titles(self, index) -> dict[str, str]:
        first_rows: dict[str, str] = {}
        for i, source_id in enumerate(index.source_ids):
            first_rows.setdefault(source_id, index.chunk_ids[i])
        return {r["source_id"]: loads(r["source_snapshot"], {}).get("title", "")
                for r in self._chunk_rows(list(first_rows.values()))}

    @staticmethod
    def _unit_rows(vectors: np.ndarray) -> np.ndarray:
        norms = np.linalg.norm(vectors, axis=1, keepdims=True)
        return vectors / np.where(norms < 1e-12, 1.0, norms)

    def _surprise_scores(self, index, scope: str) -> tuple[np.ndarray, np.ndarray]:
        """(scores, valid mask) for surprise queries; score = 1 - cosine with the neighbours' mean or the source centroid."""
        matrix = index.matrix.astype(np.float64)
        scores = np.zeros(len(matrix))
        valid = np.zeros(len(matrix), dtype=bool)
        by_source: dict[str, list[int]] = {}
        for i, sid in enumerate(index.source_ids):
            by_source.setdefault(sid, []).append(i)
        for rows in by_source.values():
            rows.sort(key=lambda i: int(index.seq[i]))
            vecs = matrix[rows]
            n = len(rows)
            if scope == "book":
                centre = self._unit_rows(vecs.mean(axis=0, keepdims=True))[0]
                scores[rows] = 1.0 - self._unit_rows(vecs) @ centre
                valid[rows] = True
                continue
            prefix = np.vstack([np.zeros((1, vecs.shape[1])), np.cumsum(vecs, axis=0)])
            for p in range(n):
                lo, hi = max(0, p - SURPRISE_WINDOW), min(n, p + SURPRISE_WINDOW + 1)
                total = prefix[hi] - prefix[lo] - vecs[p]
                if hi - lo < 2:
                    continue
                centre = total / (hi - lo - 1)
                norm = float(np.linalg.norm(centre))
                if norm < 1e-12:
                    continue
                scores[rows[p]] = 1.0 - float(vecs[p] @ centre) / max(float(np.linalg.norm(vecs[p])), 1e-12) / norm
                valid[rows[p]] = True
        return scores, valid

    def _mmr(self, matrix: np.ndarray, pool: list[int], scores: np.ndarray, k: int) -> list[int]:
        """Maximal marginal relevance over `pool` (already best-first): λ·score_norm − (1−λ)·max cosine to those picked."""
        if len(pool) <= 1:
            return pool[:k]
        values = scores[pool].astype(np.float64)
        low, high = float(values.min()), float(values.max())
        norm = (values - low) / (high - low) if high - low > 1e-12 else np.zeros(len(pool))
        vecs = matrix[pool].astype(np.float64)
        sims = vecs @ vecs.T
        picked: list[int] = []
        max_sim = np.full(len(pool), -np.inf)
        remaining = np.ones(len(pool), dtype=bool)
        for _ in range(min(k, len(pool))):
            mmr = MMR_LAMBDA * norm - (1 - MMR_LAMBDA) * np.where(np.isfinite(max_sim), max_sim, 0.0)
            mmr[~remaining] = -np.inf
            best = int(np.argmax(mmr))   # ties go to the earlier (better-scored) pool entry
            picked.append(best)
            remaining[best] = False
            max_sim = np.maximum(max_sim, sims[best])
        return [pool[j] for j in picked]

    def run_query(self, db_id: str, raw_query: Any, top_n: Any = 10, per_source: Any = False,
                  include_all_scores: Any = False, diversify: Any = False, only_sources: Any = None,
                  must_contain: Any = None) -> dict:
        top_n = clean_int(top_n, "top_n", 1, 100)
        if not isinstance(include_all_scores, bool):
            raise err("invalid_request", "include_all_scores must be true or false.", 422)
        if not isinstance(per_source, bool):
            raise err("invalid_request", "per_source must be true or false.", 422)
        if not isinstance(diversify, bool):
            raise err("invalid_request", "diversify must be true or false.", 422)
        spec, display = parse_query(raw_query)
        only = parse_only_sources(only_sources)
        must = parse_must_contain(must_contain)
        row = self.embedding.get_db(db_id)
        index = self.embedding.index(db_id)
        allowed = self.filter_mask(index, only, must)
        provider = self.embedding.provider(row["model"])
        if str(provider.model_identity()) != row["model_digest"]:
            raise err("model_identity_changed", "The embedding model build changed since this database was created.", 409)
        dim = row["dimension"]
        matrix = index.matrix
        kind = spec["kind"]
        axis_values = anchor_sims = term_scores = None
        excluded_rows: set[int] = set()
        if kind == "text":
            scores = matrix @ self._embed_unit(provider, spec["text"], dim)
            candidates = np.arange(len(scores))
        elif kind == "arithmetic":
            vectors = np.stack([self._embed_unit(provider, t["text"], dim) for t in spec["terms"]])
            _, unit = combine_vectors(vectors, [t["weight"] for t in spec["terms"]])
            scores = matrix @ unit.astype(np.float32)
            candidates = np.arange(len(scores))
        elif kind == "both":
            term_scores = np.stack([matrix @ self._embed_unit(provider, t, dim) for t in spec["terms"]], axis=1)
            scores = term_scores.min(axis=1)
            candidates = np.arange(len(scores))
        elif kind == "examples":
            position = {cid: i for i, cid in enumerate(index.chunk_ids)}
            unknown = [c for c in (*spec["like"], *spec.get("unlike", [])) if c not in position]
            if unknown:
                raise err("unknown_passage", "Some passages are not in this database.", 422, passage_ids=unknown)
            vecs = matrix.astype(np.float64)
            query = vecs[[position[c] for c in spec["like"]]].mean(axis=0)
            if spec.get("unlike"):
                query = query - 0.5 * vecs[[position[c] for c in spec["unlike"]]].mean(axis=0)
            norm = float(np.linalg.norm(query))
            if norm < 1e-7:
                raise err("undefined_query", "These examples cancel each other out. Choose different passages.", 422)
            scores = (matrix @ (query / norm).astype(np.float32))
            excluded_rows = {position[c] for c in (*spec["like"], *spec.get("unlike", []))}
            candidates = np.array([i for i in range(len(scores)) if i not in excluded_rows], dtype=int)
        elif kind == "contrast":
            titles = self._source_titles(index)
            known = set(index.source_order)
            unknown = [s for s in (*spec["target"], *spec.get("against", [])) if s not in known]
            if unknown:
                raise err("invalid_contrast", "Some sources are not in this database.", 422, source_ids=unknown)
            source_arr = np.array(index.source_ids)
            target_mask = np.isin(source_arr, spec["target"])
            against_mask = np.isin(source_arr, spec["against"]) if "against" in spec else ~target_mask
            if not against_mask.any():
                raise err("invalid_contrast", "There is nothing to contrast against.", 422)
            vecs = matrix.astype(np.float64)
            direction = vecs[target_mask].mean(axis=0) - vecs[against_mask].mean(axis=0)
            norm = float(np.linalg.norm(direction))
            if norm < 1e-7:
                raise err("undefined_query", "These sources have the same centre, so there is no contrast.", 422)
            scores = self._unit_rows(vecs) @ (direction / norm)
            candidates = np.flatnonzero(target_mask)
            display = contrast_display(spec, titles)
        elif kind == "axis":
            positive = self._embed_unit(provider, spec["positive"], dim).astype(np.float64)
            negative = self._embed_unit(provider, spec["negative"], dim).astype(np.float64)
            axis = positive - negative
            norm = float(np.linalg.norm(axis))
            if norm < 1e-7:
                raise err("undefined_query", "These two poles produce no axis. Choose different words.", 422)
            axis_values = matrix @ (axis / norm).astype(np.float32)
            scores = axis_values
            candidates = np.arange(len(scores))
            if "anchor" in spec:
                anchor_sims = matrix @ self._embed_unit(provider, spec["anchor"], dim)
                ranked = np.argsort(-anchor_sims, kind="stable")
                if allowed is not None:   # the pool is built from allowed passages, so it is not emptied by a filter
                    ranked = ranked[allowed[ranked]]
                candidates = ranked[:ANCHOR_POOL]
        elif kind == "region":
            # The passages of one region of the Overview, most central first (cosine to their own centre).
            found = self.embedding.regions(db_id, spec.get("grouping", "source"))
            if found["status"] != "ready":
                raise err("regions_unavailable", "The regions are not ready yet.", 409, regions_status=found["status"])
            members = np.flatnonzero(np.asarray(found["point_region" if spec["level"] == "fine" else "point_region_coarse"])
                                     == spec["region"])
            if len(members) == 0:
                raise err("unknown_region", "That region no longer exists. Open the Overview again.", 422)
            centre = matrix[members].astype(np.float64).mean(axis=0)
            norm = float(np.linalg.norm(centre))
            scores = matrix @ (centre / (norm if norm > 1e-7 else 1.0)).astype(np.float32)
            candidates = members   # the source-level filters below still apply to a region's passages
        elif kind == "bridge":
            scores, candidates, bridge_found = bridge_pool(self.embedding, db_id, spec)   # see "Bridges" above
        else:  # surprise
            scores, valid = self._surprise_scores(index, spec["scope"])
            candidates = np.flatnonzero(valid)
            if "near" in spec:
                anchor_sims = matrix @ self._embed_unit(provider, spec["near"], dim)
                ranked = np.argsort(-anchor_sims, kind="stable")
                if allowed is not None:
                    ranked = ranked[allowed[ranked]]
                pool = set(ranked[:ANCHOR_POOL].tolist())
                candidates = np.array([i for i in candidates.tolist() if i in pool], dtype=int)
        if allowed is not None:   # filters apply before top N, per-source and Spread out
            candidates = candidates[allowed[candidates]]
        order = candidates[np.argsort(-scores[candidates], kind="stable")] if len(candidates) else candidates
        picks: list[tuple[int, int]] = []  # (row index, rank)
        pool_size = min(MMR_POOL_FACTOR * top_n, MMR_POOL_MAX)

        def choose(rows: list[int]) -> list[int]:
            if diversify:
                return self._mmr(matrix, rows[:pool_size], scores, top_n)
            return rows[:top_n]

        if per_source:
            by_source: dict[str, list[int]] = {}
            for i in order.tolist():
                by_source.setdefault(index.source_ids[i], []).append(i)
            for source_id in index.source_order:
                for rank, i in enumerate(choose(by_source.get(source_id, [])), start=1):
                    picks.append((i, rank))
        else:
            picks = [(i, rank) for rank, i in enumerate(choose(order.tolist()), start=1)]
        results = self._results(index, picks, scores, axis_values, anchor_sims, term_scores)
        if kind == "bridge":
            bridge_annotate(results, index, bridge_found)
        query_id = new_id("qry")
        out = {"query_id": query_id, "db_id": db_id, "display": display, "query": spec, "model": row["model"],
               "top_n": top_n, "per_source": per_source, "diversify": diversify, "results": results,
               **self._score_stats(index, scores, results)}
        if only is not None or must is not None:
            out["filters"] = self.filters_echo(index, allowed, only, must)
        if kind == "axis":
            out["axis"] = {"negative": spec["negative"], "positive": spec["positive"], "anchor": spec.get("anchor")}
        with self._lock:
            self._runs[query_id] = out
            while len(self._runs) > 64:
                self._runs.popitem(last=False)
        if include_all_scores:
            # One float per chunk, aligned to the order of GET /databases/{id}/map `points` (the index order).
            # For axis queries this is the axis value. Returned to this caller only; never kept in the run cache.
            return {**out, "all_scores": np.round(scores.astype(np.float64), 4).tolist()}
        return out

    def _score_stats(self, index, scores: np.ndarray, results: list[dict]) -> dict:
        """What the 2D chart needs to scale itself: the score range (5th/95th percentile ignore outliers) and, per source,
        how many chunks it has and whether the query retrieved any of them."""
        all_scores = scores.astype(np.float64)
        p05, p95 = np.percentile(all_scores, [5, 95])
        retrieved: dict[str, int] = {}
        for r in results:
            retrieved[r["source_id"]] = retrieved.get(r["source_id"], 0) + 1
        first_rows = {}
        for i, source_id in enumerate(index.source_ids):
            first_rows.setdefault(source_id, index.chunk_ids[i])
        titles = {r["source_id"]: loads(r["source_snapshot"], {}).get("title", "") for r in self._chunk_rows(list(first_rows.values()))}
        sections = self._sections(index)
        sources = [{"source_id": sid, "source_title": titles.get(sid, ""), "chunk_count": index.source_counts[sid],
                    "result_count": retrieved.get(sid, 0), "has_results": retrieved.get(sid, 0) > 0,
                    "sections": sections.get(sid, [])}
                   for sid in index.source_order]
        return {"score_min": round(float(all_scores.min()), 8), "score_max": round(float(all_scores.max()), 8),
                "score_p05": round(float(p05), 8), "score_p95": round(float(p95), 8), "sources": sources}

    def _sections(self, index) -> dict[str, list[dict]]:
        """Where each chapter or section starts in each source: [{label, position}] with position 0..1, for the 2D chart's
        tick marks. Only labelled chunks count, and only the first chunk of each run of one label."""
        counts = index.source_counts
        out: dict[str, list[dict]] = {}
        last: dict[str, str] = {}
        for r in self.db.all("SELECT source_id, seq, section_label FROM chunk WHERE db_id=? AND section_label IS NOT NULL "
                             "AND section_label<>'' ORDER BY source_id, seq", (index.db_id,)):
            sid, label = r["source_id"], r["section_label"]
            if last.get(sid) == label or len(out.setdefault(sid, [])) >= 400:
                continue
            last[sid] = label
            n = counts.get(sid, 0)
            out[sid].append({"label": label, "position": (r["seq"] / (n - 1)) if n > 1 else 0.0})
        return out

    def cached_run(self, query_id: str) -> dict:
        with self._lock:
            if query_id not in self._runs:
                raise not_found("query", query_id)
            return self._runs[query_id]

    def _results(self, index, picks, scores, axis_values, anchor_sims, term_scores=None) -> list[dict]:
        if not picks:
            return []
        ids = [index.chunk_ids[i] for i, _ in picks]
        rows = {r["id"]: r for r in self._chunk_rows(ids)}
        out = []
        for i, rank in picks:
            r = rows[index.chunk_ids[i]]
            snapshot = loads(r["source_snapshot"], {})
            count = index.source_counts[r["source_id"]]
            item = {"rank": rank, "score": round(float(scores[i]), 8), "chunk_id": r["id"], "source_id": r["source_id"],
                    "source_title": snapshot.get("title", ""), "authors": snapshot.get("authors", []),
                    "page_start": r["page_start"], "page_end": r["page_end"], "seq": r["seq"],
                    "global_seq": r["global_seq"], "position": (r["seq"] / (count - 1)) if count > 1 else 0.0,
                    "section_label": r["section_label"], "text": r["text"]}
            if term_scores is not None:
                item["term_scores"] = [round(float(v), 8) for v in term_scores[i]]
            if axis_values is not None:
                item["axis_value"] = round(float(axis_values[i]), 8)
                item["anchor_similarity"] = round(float(anchor_sims[i]), 8) if anchor_sims is not None else None
            out.append(item)
        return out

    def _chunk_rows(self, ids: list[str]) -> list:
        rows = []
        for start in range(0, len(ids), 500):
            part = ids[start:start + 500]
            rows += self.db.all(f"SELECT * FROM chunk WHERE id IN ({','.join('?' * len(part))})", part)
        return rows

    # ----- compare ---------------------------------------------------------
    def compare(self, payload: dict) -> dict:
        reject_unknown(payload, {"cells"})
        cells = payload.get("cells")
        if not isinstance(cells, list) or not 1 <= len(cells) <= 9:
            raise err("invalid_request", "Compare 1–9 cells.", 422, field="cells")
        out_cells = []
        for i, cell in enumerate(cells):
            cell = require_object(cell)
            if "group_id" in cell:
                reject_unknown(cell, {"group_id"})
                group = self.get_group(cell["group_id"])
                members = self.group_members(group["id"], include_excluded=False)
                out_cells.append({"index": i, "group_id": group["id"], "db_id": group["db_id"], "display": group["query_text"],
                                  "model": group["model"], "top_n": group["top_n"], "results": members})
            else:
                reject_unknown(cell, {"db_id", "query", "top_n", "per_source", "diversify", "only_sources", "must_contain"})
                if not isinstance(cell.get("db_id"), str):
                    raise err("invalid_request", "Each cell needs db_id or group_id.", 422)
                run = self.run_query(cell["db_id"], cell.get("query"), cell.get("top_n", 10), cell.get("per_source", False),
                                     diversify=cell.get("diversify", False), only_sources=cell.get("only_sources"),
                                     must_contain=cell.get("must_contain"))
                out_cells.append({"index": i, "group_id": None, "db_id": run["db_id"], "display": run["display"],
                                  "model": run["model"], "top_n": run["top_n"], "results": run["results"],
                                  "query_id": run["query_id"], **({"filters": run["filters"]} if "filters" in run else {})})
        sets = [{r["chunk_id"] for r in c["results"]} for c in out_cells]
        matrix = []
        for a in sets:
            row = []
            for b in sets:
                union = a | b
                row.append({"shared": sorted(a & b), "count": len(a & b),
                            "jaccard": (len(a & b) / len(union)) if union else 0.0})
            matrix.append(row)
        return {"cells": out_cells, "overlap": {"size": len(out_cells), "matrix": matrix}}

    # ----- groups ------------------------------------------------------------
    def get_group(self, group_id: Any, *, include_deleted: bool = False):
        row = self.db.one("SELECT * FROM paragraph_group WHERE id=?", (group_id,)) if isinstance(group_id, str) else None
        if row is None or (row["deleted_at"] and not include_deleted):
            raise not_found("group", str(group_id))
        return row

    def group_members(self, group_id: str, *, include_excluded: bool = True) -> list[dict]:
        rows = self.db.all("SELECT m.rank, m.score, m.excluded, c.* FROM group_member m JOIN chunk c ON c.id=m.chunk_id "
                           "WHERE m.group_id=? ORDER BY m.rowid", (group_id,))
        counts: dict[str, int] = {}
        out = []
        for r in rows:
            if r["excluded"] and not include_excluded:
                continue
            if r["source_id"] not in counts:
                counts[r["source_id"]] = self.db.one("SELECT COUNT(*) AS n FROM chunk WHERE db_id=? AND source_id=?",
                                                     (r["db_id"], r["source_id"]))["n"]
            n = counts[r["source_id"]]
            snapshot = loads(r["source_snapshot"], {})
            out.append({"rank": r["rank"], "score": r["score"], "excluded": bool(r["excluded"]), "chunk_id": r["id"],
                        "source_id": r["source_id"], "source_title": snapshot.get("title", ""),
                        "authors": snapshot.get("authors", []), "page_start": r["page_start"], "page_end": r["page_end"],
                        "seq": r["seq"], "global_seq": r["global_seq"],
                        "position": (r["seq"] / (n - 1)) if n > 1 else 0.0, "section_label": r["section_label"],
                        "text": r["text"]})
        return out

    def group_dict(self, row, *, members: bool = False) -> dict:
        counts = self.db.one("SELECT COUNT(*) AS total, COALESCE(SUM(excluded),0) AS excluded FROM group_member WHERE group_id=?", (row["id"],))
        out = {"id": row["id"], "name": row["name"], "description": row["description"], "db_id": row["db_id"],
               "query": loads(row["query"]), "query_text": row["query_text"], "model": row["model"],
               "top_n": row["top_n"], "per_source": bool(row["per_source"]), "created_at": row["created_at"],
               "deleted_at": row["deleted_at"], "member_count": counts["total"] - counts["excluded"],
               "excluded_count": counts["excluded"]}
        if members:
            out["members"] = self.group_members(row["id"])
        return out

    def create_group(self, payload: dict) -> dict:
        reject_unknown(payload, {"name", "description", "db_id", "query", "top_n", "per_source", "diversify", "excluded_chunk_ids",
                                   "only_sources", "must_contain"})
        name = clean_name(payload.get("name"))
        description = clean_description(payload.get("description"))
        db_id = payload.get("db_id")
        if not isinstance(db_id, str):
            raise err("invalid_request", "db_id is required.", 422, field="db_id")
        excluded = payload.get("excluded_chunk_ids", [])
        if not isinstance(excluded, list) or any(not isinstance(x, str) for x in excluded):
            raise err("invalid_request", "excluded_chunk_ids must be a list of chunk ids.", 422)
        run = self.run_query(db_id, payload.get("query"), payload.get("top_n", 10), payload.get("per_source", False),
                             diversify=payload.get("diversify", False), only_sources=payload.get("only_sources"),
                             must_contain=payload.get("must_contain"))
        in_results = {r["chunk_id"] for r in run["results"]}
        stray = [c for c in excluded if c not in in_results]
        if stray:
            raise err("excluded_not_in_results", "Only chunks from the query results can be excluded.", 422, chunk_ids=stray)
        group_id = new_id("grp")
        excluded_set = set(excluded)
        with self.db.tx():
            self.db.run("INSERT INTO paragraph_group(id,name,description,db_id,query,query_text,model,top_n,per_source,created_at) "
                        "VALUES(?,?,?,?,?,?,?,?,?,?)",
                        (group_id, name, description, db_id, dumps(run["query"]), run["display"] + filter_note(run.get("filters")), run["model"],
                         run["top_n"], int(run["per_source"]), now()))
            self.db.many("INSERT INTO group_member(group_id,chunk_id,rank,score,excluded) VALUES(?,?,?,?,?)",
                         [(group_id, r["chunk_id"], r["rank"], r["score"], int(r["chunk_id"] in excluded_set))
                          for r in run["results"]])
        return self.group_dict(self.get_group(group_id), members=True)

    def list_groups(self, db_id: str | None) -> list[dict]:
        sql, params = "SELECT * FROM paragraph_group WHERE deleted_at IS NULL", []
        if db_id:
            sql += " AND db_id=?"
            params.append(db_id)
        return [self.group_dict(r) for r in self.db.all(sql + " ORDER BY created_at, rowid", params)]

    def patch_group(self, group_id: str, payload: dict) -> dict:
        reject_unknown(payload, {"name", "description"})
        self.get_group(group_id)
        sets, params = [], []
        if "name" in payload:
            sets.append("name=?"); params.append(clean_name(payload["name"]))
        if "description" in payload:
            sets.append("description=?"); params.append(clean_description(payload["description"]))
        if sets:
            with self.db.tx():
                self.db.run(f"UPDATE paragraph_group SET {','.join(sets)} WHERE id=?", (*params, group_id))
        return self.group_dict(self.get_group(group_id), members=True)

    # ----- lexicon -----------------------------------------------------------
    def _lexicon_key(self, group_id: str) -> tuple:
        """What a group's lexicon depends on: its non-excluded passages and the database they are scored against."""
        group = self.get_group(group_id, include_deleted=True)
        members = tuple(r["chunk_id"] for r in self.db.all(
            "SELECT chunk_id FROM group_member WHERE group_id=? AND excluded=0 ORDER BY rowid", (group_id,)))
        size = self.db.one("SELECT COUNT(*) AS n FROM chunk WHERE db_id=?", (group["db_id"],))["n"]
        return group["db_id"], members, size

    def lexicon(self, group_id: str) -> dict[str, list[dict]]:
        """POS -> deterministic list of forms with occurrences (non-excluded members only), in swap order.

        Every word of every passage is in it (no cap). The order: the best-ranked passage a form comes from first; within
        a passage, the forms most distinctive to the group's passages against the rest of the database first (the
        keyness of `keywords.py`, by the folded word), then the forms that do not stand out; then the commoner form,
        lemma, morphology and text (the extractor's order), so the list is the same every time.

        Cached per group, keyed by its passages and the size of its database, so a change to either builds it again.
        """
        key = self._lexicon_key(group_id)
        with self._lock:
            cached = self._lexicons.get(group_id)
        if cached is not None and cached[0] == key:
            return cached[1]
        members = self.group_members(group_id, include_excluded=False)
        matches = [{"text": m["text"], "score": m["score"], "rank": m["rank"], "book_id": m["source_id"],
                    "paragraph_id": m["chunk_id"], "chunk_id": m["chunk_id"], "section_id": ""} for m in members]
        grouped = self.extractor.candidates(matches, limit=None) if matches else {}
        distinct = self._distinctiveness(key[0], group_id) if matches else {}
        lexicon: dict[str, list[dict]] = {}
        for pos in sorted(grouped):
            forms: dict[str, dict] = {}
            for cand in grouped[pos]:
                entry = forms.setdefault(cand["text"], {"form": cand["text"], "lemma": cand["lemma"], "occurrences": []})
                for prov in cand["provenance"]:
                    if "chunk_char_start" not in prov:
                        continue
                    entry["occurrences"].append({"chunk_id": prov["chunk_id"], "char_start": prov["chunk_char_start"],
                                                 "char_end": prov["chunk_char_end"], "rank": prov.get("rank"),
                                                 "score": prov.get("score")})
            # page references ("p."), abbreviations, single letters, numbers and roman numerals are not words to swap in
            kept = [f for f in forms.values() if f["occurrences"] and is_swappable_form(f["form"], pos)]
            lexicon[pos] = sorted(kept, key=lambda f: swap_order(f, distinct))     # stable: ties keep the extractor's order
        with self._lock:
            self._lexicons[group_id] = (key, lexicon)
        return lexicon

    def _distinctiveness(self, db_id: str, group_id: str) -> dict[str, float]:
        """Folded word -> keyness of the group's passages against the rest of the database (empty when it cannot be
        scored, for example while the database has no index: the order then falls back to the commoner form)."""
        if self.keywords is None:
            return {}
        try:
            return self.keywords.word_scores(db_id, {"group_id": group_id})
        except WispError:
            return {}


def swap_order(form: dict, distinct: dict[str, float]) -> tuple:
    """Sort key of a lexicon form: best passage (lowest rank, then highest score), then most distinctive first."""
    ranks = [o["rank"] for o in form["occurrences"] if o.get("rank") is not None]
    scores = [o["score"] for o in form["occurrences"] if o.get("score") is not None]
    word = form["form"].casefold().replace("’", "'").split("'", 1)[0]     # as vocab.words reads it
    z = distinct.get(vocab_mod.fold(word))
    return (min(ranks) if ranks else 10 ** 9, -max(scores) if scores else 0.0,
            0 if z is not None and z > 0 else 1, -(z or 0.0))
