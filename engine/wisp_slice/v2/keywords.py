"""Distinctive words for a selection of passages (Observe phase D1): which words it uses more than the rest.

Words are counted with `vocab` (and `regions.Corpus`), the tokenizer the region labels use, so a word in this list is
a word the labels could have shown. A selection is one of: a region (`region`: level and id, optionally narrowed by the
source filter and Must contain), the passages the filters leave (`only_sources` and/or `must_contain`), a saved group
(`group_id`) or a list of passages (`chunk_ids`). Everything else in the database is "the rest".

Keyness is the weighted log-odds ratio with an informative Dirichlet prior (Monroe, Colaresi and Quinn 2008): the log
odds of a word in the selection against the rest, each smoothed toward the word's overall frequency, divided by its
standard deviation. The division is what keeps a word seen once in a small selection from outranking a word used fifty
times: rare words get a small z-score, not a large one. Only words used more often (per word) in the selection than in
the rest are returned, best first.

Counts are word occurrences after plural folding ("machine" counts "machines" too), the same as the labels.
"""
from __future__ import annotations

import threading
from collections import OrderedDict
from typing import Any

import numpy as np

from . import regions as regions_mod
from .db import Database
from .util import err, reject_unknown, require_object

PRIOR = 500.0                  # strength of the prior, in words: a word needs more than this much evidence to stand out
DEFAULT_LIMIT = 30
MAX_LIMIT = 100
SMALL_SELECTION = 3            # a selection of fewer passages than this keeps words seen only once
SELECTION_KEYS = {"region", "only_sources", "must_contain", "group_id", "chunk_ids"}


def keyness(selected: np.ndarray, total: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """(z-score, over-represented) per word from its count in the selection and in the whole database."""
    rest = total - selected
    n_sel, n_rest = float(selected.sum()), float(rest.sum())
    alpha = PRIOR * total / max(float(total.sum()), 1.0)                  # the prior: the overall word frequencies
    a_sel, a_rest = selected + alpha, rest + alpha
    with np.errstate(divide="ignore", invalid="ignore"):
        odds_sel = np.log(a_sel / np.maximum(n_sel + PRIOR - a_sel, 1e-12))
        odds_rest = np.log(a_rest / np.maximum(n_rest + PRIOR - a_rest, 1e-12))
        z = (odds_sel - odds_rest) / np.sqrt(1.0 / np.maximum(a_sel, 1e-12) + 1.0 / np.maximum(a_rest, 1e-12))
    z = np.nan_to_num(z, nan=0.0, posinf=0.0, neginf=0.0)
    over = selected * max(n_rest, 1.0) > rest * max(n_sel, 1.0)          # a larger share of the selection's words
    return z, over


class Keywords:
    """The /keywords service: resolves a selection to passage rows and scores its words against the rest."""

    def __init__(self, db: Database, embedding: Any, observe: Any) -> None:
        self.db, self.embedding, self.observe = db, embedding, observe
        self._corpora: OrderedDict[int, tuple[Any, Any, np.ndarray]] = OrderedDict()
        self._lock = threading.Lock()

    def _corpus(self, index: Any) -> tuple[Any, np.ndarray]:
        """(Corpus, total count per word), built once per index (a 20k-passage database tokenises in a few seconds)."""
        key = id(index)
        with self._lock:
            hit = self._corpora.get(key)
            if hit is not None and hit[0] is index:
                self._corpora.move_to_end(key)
                return hit[1], hit[2]
        by_id = {r["id"]: r["text"] for r in self.db.all("SELECT id, text FROM chunk WHERE db_id=?", (index.db_id,))}
        corpus = regions_mod.Corpus([by_id.get(cid, "") for cid in index.chunk_ids])
        total = np.asarray(corpus.counts.sum(axis=0), dtype=np.float64).ravel()
        with self._lock:
            self._corpora[key] = (index, corpus, total)      # holds the index, so its id cannot be reused while cached
            while len(self._corpora) > 2:
                self._corpora.popitem(last=False)
        return corpus, total

    # ----- the selection -------------------------------------------------------
    def _region_rows(self, db_id: str, spec: Any) -> np.ndarray:
        spec = require_object(spec)
        reject_unknown(spec, {"level", "region", "grouping"})
        level, region = spec.get("level"), spec.get("region")
        if spec.get("grouping") not in (None, "source", "theme"):
            raise err("invalid_selection", "region.grouping must be source or theme.", 422, field="region")
        if level not in ("coarse", "fine"):
            raise err("invalid_selection", "region.level must be coarse or fine.", 422, field="region")
        if type(region) is not int or region < 0:
            raise err("invalid_selection", "region.region must be a region id.", 422, field="region")
        found = self.embedding.regions(db_id, spec.get("grouping", "source"))
        if found["status"] != "ready":
            raise err("regions_unavailable", "The regions are not ready yet.", 409, regions_status=found["status"])
        rows = np.asarray(found["point_region" if level == "fine" else "point_region_coarse"]) == region
        if not rows.any():
            raise err("unknown_region", "That region no longer exists. Open the Overview again.", 422)
        return rows

    def _rows(self, db_id: str, index: Any, payload: dict) -> tuple[str, np.ndarray]:
        """(kind, boolean mask over the index rows) for the one selection the payload names."""
        n = len(index.chunk_ids)
        group_id, chunk_ids = payload.get("group_id"), payload.get("chunk_ids")
        has_filters = payload.get("only_sources") is not None or payload.get("must_contain") is not None
        has_region = payload.get("region") is not None
        named = [name for name, on in (("region", has_region), ("filters", has_filters), ("group", group_id is not None),
                                       ("chunks", chunk_ids is not None)) if on]
        if not named:
            raise err("invalid_selection", "Choose a selection: a region, filters, a saved group or passages.", 422)
        if len(named) > 1 and not (set(named) <= {"region", "filters"}):
            raise err("invalid_selection", "Choose one selection: a region (with filters), a saved group or passages.",
                      422, selections=named)
        if group_id is not None:
            if not isinstance(group_id, str):
                raise err("invalid_selection", "group_id must be a group id.", 422, field="group_id")
            group = self.observe.get_group(group_id)
            if group["db_id"] != db_id:
                raise err("invalid_selection", "That group belongs to another database.", 422, field="group_id")
            ids = [m["chunk_id"] for m in self.observe.group_members(group_id, include_excluded=False)]
            kind = "group"
        elif chunk_ids is not None:
            if not isinstance(chunk_ids, list) or any(not isinstance(c, str) for c in chunk_ids):
                raise err("invalid_selection", "chunk_ids must be a list of passage ids.", 422, field="chunk_ids")
            ids, kind = list(dict.fromkeys(chunk_ids)), "chunks"
        else:
            ids = None
        if ids is not None:
            position = {cid: i for i, cid in enumerate(index.chunk_ids)}
            unknown = [c for c in ids if c not in position]
            if unknown and kind == "chunks":
                raise err("unknown_passage", "Some passages are not in this database.", 422, passage_ids=unknown[:20])
            rows = np.zeros(n, dtype=bool)
            rows[[position[c] for c in ids if c in position]] = True
            return kind, rows
        rows = self._region_rows(db_id, payload["region"]) if has_region else np.ones(n, dtype=bool)
        from . import observe as observe_mod  # noqa: PLC0415
        only = observe_mod.parse_only_sources(payload.get("only_sources"))
        must = observe_mod.parse_must_contain(payload.get("must_contain"))
        allowed = self.observe.filter_mask(index, only, must)
        if allowed is not None:
            rows = rows & allowed
        return ("region" if has_region else "filters"), rows

    # ----- the words ---------------------------------------------------------------
    def _score(self, db_id: str, payload: dict, min_count: int | None) -> dict[str, Any]:
        """Scores every word of the selection: the shared step of `run` (the panel) and `word_scores` (Compose)."""
        self.embedding.get_db(db_id)
        index = self.embedding.index(db_id)
        kind, rows = self._rows(db_id, index, payload)
        corpus, total = self._corpus(index)
        size = int(rows.sum())
        out: dict[str, Any] = {"kind": kind, "size": size, "n": len(rows), "corpus": corpus, "words": None}
        if size == 0 or size == len(rows) or not len(corpus.terms) or corpus.counts.shape[1] == 0:
            return out
        selected = np.asarray(corpus.counts.T @ rows.astype(np.float32), dtype=np.float64).ravel()
        z, over = keyness(selected, total)
        need = min_count if min_count is not None else (1 if size < SMALL_SELECTION else 2)
        keep = np.flatnonzero(over & (selected >= need) & (z > 0))
        out.update(words=keep[np.lexsort((keep, -z[keep]))], selected=selected, total=total, z=z, rows=rows)
        return out                                                         # ties by word index: deterministic

    def word_scores(self, db_id: str, payload: dict) -> dict[str, float]:
        """Folded word -> keyness z-score for every word the selection uses more than the rest (no limit).

        The same words, in the same order, as the Distinctive words panel would list with an unlimited `limit`: Compose
        orders a group's swap words by it (`observe.Observe.lexicon`). A word that is not here does not stand out."""
        scored = self._score(db_id, payload, None)
        if scored["words"] is None:
            return {}
        terms, z = scored["corpus"].terms, scored["z"]
        return {terms[t]: float(z[t]) for t in scored["words"].tolist()}

    def run(self, db_id: str, payload: dict) -> dict:
        reject_unknown(payload, SELECTION_KEYS | {"limit", "min_count"})
        limit = payload.get("limit", DEFAULT_LIMIT)
        if type(limit) is not int or not 1 <= limit <= MAX_LIMIT:
            raise err("invalid_request", f"limit must be an integer from 1 to {MAX_LIMIT}.", 422, field="limit")
        min_count = payload.get("min_count")
        if min_count is not None and (type(min_count) is not int or not 1 <= min_count <= 1000):
            raise err("invalid_request", "min_count must be an integer from 1 to 1000.", 422, field="min_count")
        scored = self._score(db_id, payload, min_count)
        size = scored["size"]
        out: dict[str, Any] = {"db_id": db_id, "method": "weighted_log_odds",
                               "selection": {"kind": scored["kind"], "passages": size, "words": 0},
                               "rest": {"passages": scored["n"] - size, "words": 0}, "words": []}
        if scored["words"] is None:
            return out
        corpus, selected, total, z = scored["corpus"], scored["selected"], scored["total"], scored["z"]
        passages = np.asarray(corpus.binary.T @ scored["rows"].astype(np.float32), dtype=np.float64).ravel()
        out["selection"]["words"] = int(selected.sum())
        out["rest"]["words"] = int(total.sum() - selected.sum())
        order = scored["words"][:limit]
        out["words"] = [{"word": corpus.surface[t], "count": int(selected[t]), "rest_count": int(total[t] - selected[t]),
                         "passages": int(passages[t]), "score": round(float(z[t]), 4)} for t in order.tolist()]
        return out
