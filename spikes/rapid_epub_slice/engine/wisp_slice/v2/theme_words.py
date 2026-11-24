"""Theme words for Observe (R11 package 3A): what the theme-words panel asks the engine.

Built on `themes.py` (the theme, its direction, the vocabulary cache, the licence-free corpus). Three routes find
words, because they answer different questions and overlap little (3P report, section 4):

1. `sounds_like`  bare-word closeness: the word's own vector scored against the theme (theme minus contrast). The only
   route that finds one-off words, so words used once are behind a switch.
2. `used_where`   contextual closeness: how on-theme the passages that contain the word are, each passage scored as
   theme minus contrast with its own book's average set aside, a word seen few times pulled toward the average. No
   word is embedded, so the spelling traps of route 1 (a look-alike spelling) do not happen.
3. `stands_out`   keyness of the theme's top passages against the rest (the Distinctive words maths, licence text left
   out): the plain topic words and a book's own coinages.

Scope: the whole library, or one book. In a book the lists are the book's words, and `best_in_book` sorts by route 1 and
route 2 added as z-scores (the report's "most <theme> words in this book"). `weak` says when a book has little of the
theme, so the panel can say so instead of listing weak words.

Also here: the passages of a word (click-through), leave-one-out for a passage, the same word in each book, and words
placed along an A to B axis. Names are flagged, never dropped. Percentiles are among the library's words.
"""
from __future__ import annotations

import re
from typing import Any

import numpy as np

from ..embeddings import validate_and_normalize
from . import keywords as keywords_mod
from . import vocab as vocab_mod
from .themes import EMBED_SLICE, Prepared, ResolvedTheme, Themes
from .util import clean_int, err, reject_unknown, require_object

DEFAULT_LIMIT = 30
MAX_LIMIT = 100
SHRINK_K = 5.0                  # a word seen in few passages is pulled toward the average (report, section 4)
TOP_STABLE = 50                 # "in the top 50" is what the stability marks count
STEADY_SHARE = 0.7              # a word in the top 50 of at least 70 % of the re-scored anchors is steady
HALF_PAIRS = 20                 # pairs of disjoint halves of the anchor, for the theme's own steady / wobbly mark
SUBSET_DRAWS = 40               # random 70 % subsets of the anchor, for each word's mark
SUBSET_SHARE = 0.7
STEADY_AGREE, FAIRLY_AGREE = 0.30, 0.15     # share of the top 50 two halves of the anchor agree on
MIN_BOOK_PASSAGES = 3
LIBRARY_MIN_PASSAGES = 3        # route 2 over the whole library: a word needs this many passages (fewer in a small database)
STRENGTH_TOP = 10               # a book's strength is the mean closeness of its best passages
WEAK_RELATIVE = 1 / 3            # below a third of what the strongest books reach (above the library's middle), a book is weak
MIN_BOOKS_FOR_WEAK = 5          # "little of the theme" is relative to the other books: with fewer, there is nothing to compare with
WEAK_BARE_PERCENTILE = 97.0     # or no word of the book is above this percentile among the library's words
LOO_MAX_WORDS = 260
LOO_NOISE_SDS = 2.0
LIFT_NOISE = 0.03               # differences smaller than this between books are noise (report, section 7)
SNIPPET_CHARS = 180
PASSAGE_CHARS = 700
_WORD = re.compile(r"[^\W\d_]+(?:['’][^\W\d_]+)?")


# ------------------------------------------------------------------------------------------------ small pure helpers
def min_passages(n_kept: int) -> int:
    """Passages a word needs for the whole-library contextual list: 3 in a real library, fewer in a small database, where
    nothing would qualify otherwise."""
    return LIBRARY_MIN_PASSAGES if n_kept >= 500 else 2 if n_kept >= 60 else 1


def top_indices(score: np.ndarray, mask: np.ndarray, k: int) -> np.ndarray:
    """The k best of the masked positions, best first, ties by position."""
    idx = np.flatnonzero(mask)
    if idx.size == 0:
        return idx
    order = np.lexsort((idx, -score[idx]))
    return idx[order][:k]


def zscores(x: np.ndarray, mask: np.ndarray) -> np.ndarray:
    out = np.zeros_like(x, dtype=np.float64)
    v = x[mask].astype(np.float64)
    if v.size:
        out[mask] = (v - v.mean()) / (v.std() + 1e-12)
    return out


def percentile_in(ref_sorted: np.ndarray, value: float) -> float:
    """Where `value` falls among the reference scores, 0 to 100 (the share of reference words at or below it)."""
    if ref_sorted.size == 0:
        return 0.0
    return 100.0 * float(np.searchsorted(ref_sorted, value, side="right")) / ref_sorted.size


def book_means(c: np.ndarray, src_idx: np.ndarray, ok: np.ndarray, n_books: int) -> np.ndarray:
    """Mean of c over the kept passages of each book."""
    s = np.bincount(src_idx[ok], weights=c[ok], minlength=n_books)
    n = np.bincount(src_idx[ok], minlength=n_books)
    return s / np.maximum(n, 1)


def context_scores(binary: Any, lift: np.ndarray, n_w: np.ndarray, prior: float = 0.0, k: float = SHRINK_K) -> np.ndarray:
    """Route 2's score per term: the mean lift of the passages containing the term, pulled toward `prior`."""
    sums = np.asarray(binary.T @ lift, dtype=np.float64).ravel()
    return (sums + k * prior) / (n_w + k)


def snippet(text: str, word: str, width: int = SNIPPET_CHARS) -> str:
    """A short stretch of the passage around the word (its first use), on one line."""
    flat = " ".join(text.split())
    m = re.search(rf"\b{re.escape(word)}\w*", flat, re.IGNORECASE)
    if not m or len(flat) <= width:
        return flat if len(flat) <= width else flat[: width - 1].rstrip() + "…"
    start = max(0, m.start() - width // 2)
    end = min(len(flat), start + width)
    start = max(0, end - width)
    out = flat[start:end].strip()
    return ("…" if start > 0 else "") + out + ("…" if end < len(flat) else "")


def passage_text(text: str) -> str:
    flat = " ".join(text.split())
    return flat if len(flat) <= PASSAGE_CHARS else flat[: PASSAGE_CHARS - 1].rstrip() + "…"


def _jaccard(a: np.ndarray, b: np.ndarray) -> float:
    sa, sb = set(a.tolist()), set(b.tolist())
    return len(sa & sb) / max(len(sa | sb), 1)


# ------------------------------------------------------------------------------------------------ the service
class ThemeWords:
    def __init__(self, themes: Themes, embedding: Any) -> None:
        self.themes = themes
        self.embedding = embedding
        self.db = themes.db

    # ----- shared set-up ----------------------------------------------------------------------------------
    def _setup(self, db_id: str, payload: dict) -> tuple[Prepared, ResolvedTheme, str | None]:
        prep = self.themes.prepared(db_id)
        spec, saved = self.themes.theme_from_payload(payload, db_id)
        return prep, self.themes.resolve(db_id, spec, prep), saved

    @staticmethod
    def _scope(prep: Prepared, payload: dict) -> int | None:
        sid = payload.get("source_id")
        if sid is None:
            return None
        if sid not in prep.books:
            raise err("unknown_source", "That book is not in this database.", 422, source_id=sid)
        return prep.books.index(sid)

    @staticmethod
    def _limit(payload: dict) -> int:
        return clean_int(payload.get("limit", DEFAULT_LIMIT), "limit", 1, MAX_LIMIT)

    @staticmethod
    def _flag(payload: dict, key: str) -> bool:
        v = payload.get(key, False)
        if not isinstance(v, bool):
            raise err("invalid_request", f"{key} must be true or false.", 422, field=key)
        return v

    # ----- the three lists ----------------------------------------------------------------------------------
    def words(self, db_id: str, payload: dict) -> dict:
        payload = require_object(payload)
        reject_unknown(payload, {"theme", "theme_id", "source_id", "limit", "include_once", "hide_names", "stability"})
        limit = self._limit(payload)
        include_once, hide_names = self._flag(payload, "include_once"), self._flag(payload, "hide_names")
        want_stability = payload.get("stability", True) is not False
        prep, rt, saved = self._setup(db_id, payload)
        book = self._scope(prep, payload)
        P = prep.index.matrix
        d = rt.direction.vector
        c = (P @ d.astype(np.float32)).astype(np.float64)
        ok = prep.ok
        nb = len(prep.books)
        corpus = prep.corpus
        V = self.themes.vocabulary_vectors(prep)
        status = self.themes.vocabulary_status(db_id)
        n_terms = len(corpus.terms)
        surface = corpus.surface

        names_ok = ~prep.proper if hide_names else np.ones(n_terms, dtype=bool)
        eligible_ref = (prep.total >= 2) & ~prep.proper                       # "the library's words", for percentiles
        s1 = (V @ d.astype(np.float32)).astype(np.float64) if V is not None else None
        ref1 = np.sort(s1[eligible_ref & (np.abs(V).sum(axis=1) > 0)]) if s1 is not None else None

        # library-wide contextual scores (the percentile reference for route 2, and the whole-library list)
        mean_b = book_means(c, prep.src_idx, ok, nb)
        lift = np.where(ok, c - mean_b[prep.src_idx], 0.0)
        prior = float(lift[ok].mean()) if ok.any() else 0.0
        s3_lib = context_scores(corpus.binary, lift, prep.npass, prior)
        min_pass = min_passages(int(ok.sum()))
        ref3 = np.sort(s3_lib[eligible_ref & (prep.npass >= min_pass)])

        out: dict[str, Any] = {
            "db_id": db_id, "theme_id": saved, "theme": rt.info,
            "scope": self._scope_info(prep, book), "vocabulary": _brief(status),
            "licence": {"passages_left_out": int(prep.excluded.sum()), "reasons": prep.exclusion_counts},
            "settings": {"limit": limit, "include_once": include_once, "hide_names": hide_names},
            "lists": {}, "top_passages": [], "weak": None, "stability": None, "best_in_book": None,
        }

        if book is None:
            rows_in = np.ones(len(ok), dtype=bool)
            uses, passes = prep.total, prep.npass
            s3, ctx_raw = s3_lib, None
            cand3 = (prep.npass >= min_pass) & names_ok
        else:
            rows_in = (prep.src_idx == book) & ok
            rows = np.flatnonzero(prep.src_idx == book)
            sub = corpus.binary[rows]
            sub_counts = corpus.counts[rows]
            passes = np.asarray(sub.sum(axis=0), dtype=np.float64).ravel()[:n_terms]
            uses = np.asarray(sub_counts.sum(axis=0), dtype=np.float64).ravel()[:n_terms]
            cb = c[rows] * ok[rows]
            mean = float(c[rows][ok[rows]].mean()) if ok[rows].any() else 0.0
            lb = np.where(ok[rows], c[rows] - mean, 0.0)
            s3 = context_scores(sub, lb, passes, 0.0)
            ctx_raw = np.asarray(sub.T @ cb, dtype=np.float64).ravel() / np.maximum(passes, 1)
            cand3 = (passes >= 1) & names_ok
            if not include_once:
                cand3 &= prep.total >= 2

        # the stability marks are worked out for the whole library; a book's lists carry the theme's mark only
        has_vec = (np.abs(V).sum(axis=1) > 0) if V is not None else None
        lib1 = (names_ok & has_vec & ((prep.total >= 1) if include_once else (prep.total >= 2))) if V is not None else None
        lib3 = (prep.npass >= min_pass) & names_ok
        stable = self._stability(rt, prep, V, lib1, lib3) if want_stability else None
        out["stability"] = stable["theme"] if stable else None
        stable1 = stable["words1"] if stable and book is None and V is not None else None
        stable3 = stable["words3"] if stable and book is None else None

        # route 1: sounds like the theme
        if s1 is not None:
            cand1 = lib1.copy()
            if book is not None:
                cand1 &= passes >= 1
            order = top_indices(s1, cand1, limit)
            out["lists"]["sounds_like"] = {"available": True, "words": [
                self._item(t, surface, uses, passes, prep, s1[t], percentile_in(ref1, s1[t]),
                           None if stable1 is None else bool(stable1[t] >= STEADY_SHARE), include_once) for t in order.tolist()]}
        else:
            out["lists"]["sounds_like"] = {"available": False, "words": [], "reason": _no_vocabulary(status)}

        # route 2: used where the theme is
        order3 = top_indices(s3, cand3, limit)
        out["lists"]["used_where"] = {"available": True, "words": [
            self._item(t, surface, uses, passes, prep, s3[t], percentile_in(ref3, s3[t]),
                       None if stable3 is None else bool(stable3[t] >= STEADY_SHARE), include_once,
                       context=None if ctx_raw is None else float(ctx_raw[t])) for t in order3.tolist()]}

        # route 3: stands out in the top passages (keyness)
        out["lists"]["stands_out"] = self._stands_out(prep, c, book, limit, hide_names)

        # the theme's top passages (for leave-one-out)
        out["top_passages"] = self._top_passages(prep, c, rows_in, 8)

        if book is not None:
            strength = self._book_strength(prep, c, book)
            out["best_in_book"] = None
            if s1 is not None:
                comb = zscores(s1, cand1 & cand3) + zscores(s3, cand1 & cand3)
                order_c = top_indices(comb, cand1 & cand3, limit)
                out["best_in_book"] = {"available": True, "words": [
                    self._item(t, surface, uses, passes, prep, comb[t], percentile_in(ref1, s1[t]), None, include_once,
                               context=float(ctx_raw[t]) if ctx_raw is not None else None) for t in order_c.tolist()]}
                best_pct = [percentile_in(ref1, s1[t]) for t in order_c[:10].tolist()]
            else:
                best_pct = []
            weak = len(prep.books) >= MIN_BOOKS_FOR_WEAK and (
                strength["relative"] < WEAK_RELATIVE or (bool(best_pct) and max(best_pct) < WEAK_BARE_PERCENTILE))
            strength["weak"] = bool(weak)
            strength["reason"] = ("This book has little of the theme: its best passages are no closer to it than ordinary ones."
                                  if strength["relative"] < WEAK_RELATIVE
                                  else "No word in this book sounds much like the theme.") if weak else ""
            out["weak"] = strength
        return out

    def _item(self, t: int, surface: list[str], uses: np.ndarray, passes: np.ndarray, prep: Prepared, score: float,
              pct: float, steady: bool | None, include_once: bool, context: float | None = None) -> dict:
        item = {"word": surface[t], "uses": int(uses[t]), "passages": int(passes[t]), "percentile": round(pct, 1),
                "score": round(float(score), 4), "name": bool(prep.proper[t]), "once": bool(prep.total[t] <= 1),
                "steady": steady}
        if context is not None:
            item["context"] = round(context, 4)
        return item

    def _scope_info(self, prep: Prepared, book: int | None) -> dict:
        if book is None:
            return {"kind": "library", "source_id": None, "title": None, "passages": int(prep.ok.sum()), "books": len(prep.books)}
        sid = prep.books[book]
        return {"kind": "book", "source_id": sid, "title": prep.title_of(sid), "passages": int(((prep.src_idx == book) & prep.ok).sum()),
                "books": len(prep.books)}

    def _top_passages(self, prep: Prepared, c: np.ndarray, rows_in: np.ndarray, k: int) -> list[dict]:
        order = top_indices(c, rows_in, k)
        out = []
        for rank, i in enumerate(order.tolist(), start=1):
            sid = prep.index.source_ids[i]
            out.append({"rank": rank, "chunk_id": prep.index.chunk_ids[i], "source_id": sid, "source_title": prep.title_of(sid),
                        "seq": int(prep.index.seq[i]), "score": round(float(c[i]), 4), "text": passage_text(prep.texts[i])})
        return out

    def _stands_out(self, prep: Prepared, c: np.ndarray, book: int | None, limit: int, hide_names: bool) -> dict:
        corpus = prep.corpus
        ok = prep.ok
        n_terms = len(corpus.terms)
        if book is None:
            pool = np.flatnonzero(ok)
            n_pick = int(min(1000, max(10, 0.011 * pool.size)))
            n_pick = max(1, min(n_pick, pool.size // 2)) if pool.size >= 2 else 0
            universe = np.ones(len(ok), dtype=bool)
        else:
            pool = np.flatnonzero((prep.src_idx == book) & ok)
            n_pick = max(1, min(int(np.ceil(0.1 * pool.size)), pool.size // 2)) if pool.size >= 2 else 0
            universe = prep.src_idx == book
        if n_pick == 0:
            return {"available": True, "words": [], "selection": {"passages": 0, "of": int(pool.size)}}
        picks = pool[np.lexsort((pool, -c[pool]))][:n_pick]
        sel = np.zeros(len(ok), dtype=bool)
        sel[picks] = True
        counts = corpus.counts[np.flatnonzero(universe)]
        rows_u = np.flatnonzero(universe)
        in_sel = sel[rows_u].astype(np.float32)
        total = np.asarray(counts.sum(axis=0), dtype=np.float64).ravel()[:n_terms]
        selected = np.asarray(counts.T @ in_sel, dtype=np.float64).ravel()[:n_terms]
        passages = np.asarray(corpus.binary[rows_u].T @ in_sel, dtype=np.float64).ravel()[:n_terms]
        z, over = keywords_mod.keyness(selected, total)
        need = 1 if n_pick < keywords_mod.SMALL_SELECTION else 2
        keep = over & (selected >= need) & (z > 0)
        if hide_names:
            keep &= ~prep.proper
        ref = np.sort(z[(prep.total >= 2) & ~prep.proper & (total > 0)])
        order = top_indices(z, keep, limit)
        words = []
        for t in order.tolist():
            words.append({"word": corpus.surface[t], "uses": int(selected[t]), "passages": int(passages[t]),
                          "percentile": round(percentile_in(ref, z[t]), 1), "score": round(float(z[t]), 4),
                          "name": bool(prep.proper[t]), "once": bool(prep.total[t] <= 1), "steady": None,
                          "rest_uses": int(total[t] - selected[t])})
        return {"available": True, "words": words, "selection": {"passages": int(n_pick), "of": int(pool.size)}}

    def _book_strength(self, prep: Prepared, c: np.ndarray, book: int) -> dict:
        """How much of the theme a book has: the mean closeness of its best passages, against what the books of the library
        reach (relative to the library's middle book, 1.0 at its strongest tenth)."""
        nb = len(prep.books)
        strengths = np.zeros(nb)
        for b in range(nb):
            v = c[(prep.src_idx == b) & prep.ok]
            strengths[b] = float(np.sort(v)[::-1][:STRENGTH_TOP].mean()) if v.size else -np.inf
        finite = strengths[np.isfinite(strengths)]
        mid = float(np.median(finite)) if finite.size else 0.0
        top = float(np.percentile(finite, 90)) if finite.size else mid
        mine = float(strengths[book])
        rel = (mine - mid) / (top - mid) if top - mid > 1e-9 else 0.0
        rank = int(1 + (finite > mine).sum())
        return {"strength": round(mine, 4), "middle": round(mid, 4), "strong": round(top, 4), "relative": round(float(rel), 3),
                "rank": rank, "of": int(finite.size), "weak": False, "reason": ""}

    # ----- stability marks ---------------------------------------------------------------------------------
    def _stability(self, rt: ResolvedTheme, prep: Prepared, V: np.ndarray | None, cand1: np.ndarray | None,
                   cand3: np.ndarray | None) -> dict:
        """Re-scores with resampled anchors. The theme's mark: how much the top 50 changes between two disjoint halves of
        the anchor. Each word's mark: the share of random 70 % subsets of the anchor whose top 50 holds it."""
        parts = rt.parts
        rng = np.random.default_rng(1337)
        n_terms = len(prep.corpus.terms)
        empty = {"theme": {"label": "wobbly", "agreement": None, "shared": None, "draws": 0,
                           "note": "One phrase cannot be re-sampled, and a single phrase is a poor anchor: add more phrases or use "
                                   "the top passages of a search."},
                 "words1": np.zeros(n_terms), "words3": np.zeros(n_terms)}
        if parts.items < 2:
            return empty

        def subset(share: float | None) -> tuple[np.ndarray | None, np.ndarray | None, np.ndarray | None, np.ndarray | None]:
            """Indices for one draw: (phrases, passages, and the complementary ones when halving)."""
            outs: list[np.ndarray | None] = []
            for arr in (parts.phrases, parts.passages):
                if arr is None:
                    outs.append(None); outs.append(None)
                    continue
                m = len(arr)
                perm = rng.permutation(m)
                if share is None:                       # halves
                    h = max(m // 2, 1)
                    a, b = perm[:h], perm[h:] if m > 1 else perm
                    outs.append(a); outs.append(b if len(b) else a)
                else:
                    k = max(int(round(share * m)), 1) if m > 1 else 1
                    outs.append(perm[:k]); outs.append(None)
            return outs[0], outs[2], outs[1], outs[3]

        def anchors(draws: list[tuple]) -> np.ndarray:
            return np.stack([rt.direction_with(parts.anchor(pi, qi)) for pi, qi in draws])

        halves = [subset(None) for _ in range(HALF_PAIRS)]
        half_draws = [(h[0], h[1]) for h in halves] + [(h[2], h[3]) for h in halves]
        sub_draws = [subset(SUBSET_SHARE)[:2] for _ in range(SUBSET_DRAWS)]
        D = anchors(half_draws + sub_draws).astype(np.float32)               # (draws, dim)
        nh = len(half_draws)
        out = {"words1": np.zeros(n_terms), "words3": np.zeros(n_terms)}
        tops_half = None

        def topsets(scores: np.ndarray, mask: np.ndarray) -> np.ndarray:
            idx = np.flatnonzero(mask)
            if idx.size == 0:
                return np.zeros((scores.shape[1], 0), dtype=int)
            k = min(TOP_STABLE, idx.size)
            sub = scores[idx]
            part = np.argpartition(-sub, k - 1, axis=0)[:k]
            return idx[part].T

        if V is not None and cand1 is not None:
            S = V @ D.T
            ts = topsets(S, cand1)
            tops_half = ts[:nh]
            share = np.zeros(n_terms)
            for row in ts[nh:]:
                share[row] += 1
            out["words1"] = share / max(len(ts) - nh, 1)
        if cand3 is not None:
            P = prep.index.matrix
            C = (P @ D.T).astype(np.float64)                                   # (rows, draws)
            ok = prep.ok
            nb = len(prep.books)
            counts = np.bincount(prep.src_idx[ok], minlength=nb)
            lifts = np.zeros_like(C)
            for j in range(C.shape[1]):
                m = np.bincount(prep.src_idx[ok], weights=C[ok, j], minlength=nb) / np.maximum(counts, 1)
                lifts[:, j] = np.where(ok, C[:, j] - m[prep.src_idx], 0.0)
            sums = np.asarray(prep.corpus.binary.T @ lifts)[:n_terms]
            S3 = sums / (prep.npass[:, None] + SHRINK_K)
            ts3 = topsets(S3, cand3)
            if tops_half is None:
                tops_half = ts3[:nh]
            share = np.zeros(n_terms)
            for row in ts3[nh:]:
                share[row] += 1
            out["words3"] = share / max(len(ts3) - nh, 1)
        if tops_half is None or tops_half.shape[1] == 0:
            return {**empty, "words1": out["words1"], "words3": out["words3"]}
        agree = float(np.mean([_jaccard(tops_half[i], tops_half[i + HALF_PAIRS]) for i in range(HALF_PAIRS)]))
        shared = int(round(agree * 2 / (1 + agree) * TOP_STABLE))             # |A and B| of 50 from Jaccard J = s / (100 - s)
        label = "steady" if agree >= STEADY_AGREE else "fairly steady" if agree >= FAIRLY_AGREE else "wobbly"
        note = {"steady": "Different halves of the anchor find mostly the same words.",
                "fairly steady": "Different halves of the anchor agree on part of the list. Trust the words marked steady.",
                "wobbly": "Different halves of the anchor find different words. Add phrases, or use the top passages of a search."}[label]
        out["theme"] = {"label": label, "agreement": round(agree, 3), "shared": shared, "draws": nh + SUBSET_DRAWS, "note": note}
        return out

    # ----- a word's passages (the click-through) -----------------------------------------------------------------
    def _term_of(self, prep: Prepared, word: Any) -> int:
        if not isinstance(word, str) or not word.strip():
            raise err("invalid_request", "word must be a word.", 422, field="word")
        t = prep.term_pos.get(vocab_mod.fold(word.strip().casefold()))
        if t is None:
            raise err("word_not_found", "That word is not used in this database's passages.", 404, word=word)
        return t

    def _passage_rows(self, prep: Prepared, t: int) -> np.ndarray:
        col = prep.corpus.binary.getcol(t).toarray().ravel() > 0
        return np.flatnonzero(col & prep.ok)

    def word_passages(self, db_id: str, payload: dict) -> dict:
        payload = require_object(payload)
        reject_unknown(payload, {"theme", "theme_id", "word", "source_id", "limit"})
        limit = clean_int(payload.get("limit", 8), "limit", 1, 50)
        prep, rt, _ = self._setup(db_id, payload)
        book = self._scope(prep, payload)
        t = self._term_of(prep, payload.get("word"))
        c = (prep.index.matrix @ rt.direction.vector.astype(np.float32)).astype(np.float64)
        mean_b = book_means(c, prep.src_idx, prep.ok, len(prep.books))
        rows = self._passage_rows(prep, t)
        if book is not None:
            rows = rows[prep.src_idx[rows] == book]
        lift = c[rows] - mean_b[prep.src_idx[rows]]
        order = np.lexsort((rows, -lift))[:limit]
        word = prep.corpus.surface[t]
        items = []
        for k in order.tolist():
            i = int(rows[k])
            sid = prep.index.source_ids[i]
            items.append({"chunk_id": prep.index.chunk_ids[i], "source_id": sid, "source_title": prep.title_of(sid),
                          "seq": int(prep.index.seq[i]), "lift": round(float(lift[k]), 4), "score": round(float(c[i]), 4),
                          "text": snippet(prep.texts[i], word)})
        return {"db_id": db_id, "word": word, "total": int(rows.size), "uses": int(prep.total[t]),
                "name": bool(prep.proper[t]), "passages": items}

    # ----- same word, different book ---------------------------------------------------------------------------
    def word_books(self, db_id: str, payload: dict) -> dict:
        payload = require_object(payload)
        reject_unknown(payload, {"theme", "theme_id", "word", "min_passages"})
        min_passages = clean_int(payload.get("min_passages", MIN_BOOK_PASSAGES), "min_passages", 1, 50)
        prep, rt, _ = self._setup(db_id, payload)
        t = self._term_of(prep, payload.get("word"))
        c = (prep.index.matrix @ rt.direction.vector.astype(np.float32)).astype(np.float64)
        ok, nb = prep.ok, len(prep.books)
        rows = self._passage_rows(prep, t)
        word = prep.corpus.surface[t]
        n_book = np.bincount(prep.src_idx[ok], minlength=nb)
        sum_book = np.bincount(prep.src_idx[ok], weights=c[ok], minlength=nb)
        n_w = np.bincount(prep.src_idx[rows], minlength=nb)
        sum_w = np.bincount(prep.src_idx[rows], weights=c[rows], minlength=nb)
        uses = np.asarray(prep.corpus.counts.getcol(t).toarray()).ravel()
        uses_b = np.bincount(prep.src_idx, weights=uses * ok, minlength=nb)
        books, skipped = [], 0
        for b in np.flatnonzero(n_w > 0).tolist():
            if n_w[b] < min_passages or n_book[b] <= n_w[b]:
                skipped += 1
                continue
            other = (sum_book[b] - sum_w[b]) / (n_book[b] - n_w[b])
            mine = sum_w[b] / n_w[b]
            in_book = rows[prep.src_idx[rows] == b]
            best = in_book[int(np.argmax(c[in_book] - other))]
            sid = prep.books[b]
            books.append({"source_id": sid, "source_title": prep.title_of(sid), "passages": int(n_w[b]), "uses": int(uses_b[b]),
                          "lift": round(float(mine - other), 4), "mean": round(float(mine), 4),
                          "reliable": bool(n_w[b] >= 5),
                          "best": {"chunk_id": prep.index.chunk_ids[best], "text": snippet(prep.texts[best], word),
                                   "score": round(float(c[best]), 4)}})
        books.sort(key=lambda x: (-x["lift"], x["source_title"]))
        lifts = np.array([b["lift"] for b in books]) if books else np.zeros(0)
        return {"db_id": db_id, "word": word, "name": bool(prep.proper[t]), "books": books, "skipped_books": skipped,
                "min_passages": min_passages, "noise": LIFT_NOISE,
                "spread": round(float(lifts.std()), 4) if lifts.size > 1 else 0.0}

    # ----- which words make a passage read as the theme ----------------------------------------------------------
    def leave_one_out(self, db_id: str, payload: dict) -> dict:
        payload = require_object(payload)
        reject_unknown(payload, {"theme", "theme_id", "chunk_id"})
        prep, rt, _ = self._setup(db_id, payload)
        cid = payload.get("chunk_id")
        pos = {x: i for i, x in enumerate(prep.index.chunk_ids)}
        if not isinstance(cid, str) or cid not in pos:
            raise err("unknown_passage", "That passage is not in this database.", 422, field="chunk_id")
        i = pos[cid]
        text = prep.texts[i]
        spans = [(m.group().casefold().replace("’", "'"), m.start(), m.end()) for m in _WORD.finditer(text)]
        if len(spans) > LOO_MAX_WORDS:
            raise err("passage_too_long", f"This passage has {len(spans)} words; the check reads passages of up to {LOO_MAX_WORDS}.",
                      422, words=len(spans))
        row = self.embedding.get_db(db_id)
        provider = self.embedding.provider(row["model"])
        if str(provider.model_identity()) != row["model_digest"]:
            raise err("model_identity_changed", "The embedding model build changed since this database was created.", 409)
        variants = []
        for _, a, b in spans:
            variants.append(text[:a].rstrip(" ") + (" " if a > 0 and b < len(text) else "") + text[b:].lstrip(" "))
        dim = int(row["dimension"])
        vecs = []
        batch = [text] + variants
        for start in range(0, len(batch), EMBED_SLICE):
            part = batch[start:start + EMBED_SLICE]
            vecs.append(validate_and_normalize(provider.embed_documents(part), expected_rows=len(part), expected_dimension=dim))
        score = np.concatenate(vecs) @ rt.direction.vector.astype(np.float32)
        base = float(score[0])
        drops = base - score[1:]
        words: dict[str, dict] = {}
        noise_values = []
        sid = prep.index.source_ids[i]
        for (w, a, b), drop in zip(spans, drops.tolist(), strict=True):
            bare = w.split("'", 1)[0]
            if len(bare) < vocab_mod.MIN_LENGTH or bare in vocab_mod.STOP_WORDS:
                noise_values.append(drop)                           # function words carry no theme: the noise floor
                continue
            e = words.setdefault(bare, {"word": bare, "drop": 0.0, "count": 0, "spans": []})
            e["drop"] += drop
            e["count"] += 1
            e["spans"].append([a, b])
        noise = np.array(noise_values) if len(noise_values) >= 3 else np.array([d for d in drops.tolist()])
        mean, sd = (float(noise.mean()), float(noise.std())) if noise.size else (0.0, 0.0)
        names = {w for w, kind in vocab_mod.word_cases(text) if kind == "cap"}
        out_words = []
        for e in words.values():
            t = prep.term_pos.get(vocab_mod.fold(e["word"]))
            is_name = e["word"] in names or (t is not None and bool(prep.proper[t]))
            clear = (not is_name) and e["drop"] > mean + LOO_NOISE_SDS * sd
            out_words.append({**e, "drop": round(e["drop"], 5), "name": is_name, "clear": bool(clear)})
        out_words.sort(key=lambda e: (-e["drop"], e["word"]))
        ref = np.sort((prep.index.matrix[prep.ok] @ rt.direction.vector.astype(np.float32)).astype(np.float64))
        return {"db_id": db_id, "chunk_id": cid, "source_id": sid, "source_title": prep.title_of(sid), "text": text,
                "base": round(base, 4), "percentile": round(percentile_in(ref, base), 1),
                "noise": {"mean": round(mean, 5), "sd": round(sd, 5), "words": int(noise.size), "sds": LOO_NOISE_SDS},
                "words": out_words}

    # ----- words along an axis -----------------------------------------------------------------------------------
    def axis_words(self, db_id: str, payload: dict) -> dict:
        payload = require_object(payload)
        reject_unknown(payload, {"negative", "positive", "source_id", "bins", "per_bin", "include_once", "hide_names"})
        neg, pos = payload.get("negative"), payload.get("positive")
        for name, v in (("negative", neg), ("positive", pos)):
            if not isinstance(v, str) or not v.strip() or len(v) > 300:
                raise err("invalid_request", f"{name} must be a short phrase.", 422, field=name)
        bins = clean_int(payload.get("bins", 10), "bins", 3, 24)
        per_bin = clean_int(payload.get("per_bin", 3), "per_bin", 1, 8)
        include_once, hide_names = self._flag(payload, "include_once"), self._flag(payload, "hide_names")
        prep = self.themes.prepared(db_id)
        book = self._scope(prep, payload)
        V = self.themes.vocabulary_vectors(prep)
        if V is None:
            raise err("vocabulary_missing", "Prepare the word list for this database first.", 409,
                      vocabulary=_brief(self.themes.vocabulary_status(db_id)))
        a = self.themes.query_vector(db_id, " ".join(neg.split()))
        b = self.themes.query_vector(db_id, " ".join(pos.split()))
        axis = (b - a).astype(np.float32)
        if float(np.linalg.norm(axis)) < 1e-7:
            raise err("undefined_query", "These two ends produce no axis. Choose different words.", 422)
        value = V @ axis
        has = np.abs(V).sum(axis=1) > 0
        ref = has & (prep.total >= 2) & ~prep.proper
        lo, hi = (float(np.percentile(value[ref], 1)), float(np.percentile(value[ref], 99))) if ref.any() else (0.0, 1.0)
        if hi - lo < 1e-9:
            hi = lo + 1e-3
        n_terms = len(prep.corpus.terms)
        if book is None:
            uses, passes = prep.total, prep.npass
        else:
            rows = np.flatnonzero(prep.src_idx == book)
            uses = np.asarray(prep.corpus.counts[rows].sum(axis=0), dtype=np.float64).ravel()[:n_terms]
            passes = np.asarray(prep.corpus.binary[rows].sum(axis=0), dtype=np.float64).ravel()[:n_terms]
        cand = has & ((prep.total >= 1) if include_once else (prep.total >= 2)) & (passes >= 1)
        if hide_names:
            cand &= ~prep.proper
        edges = np.linspace(lo, hi, bins + 1)
        which = np.clip(np.searchsorted(edges, value, side="right") - 1, 0, bins - 1)
        words = []
        for k in range(bins):
            idx = np.flatnonzero(cand & (which == k))
            if idx.size == 0:
                continue
            order = idx[np.lexsort((idx, -uses[idx]))][:per_bin]
            for t in order.tolist():
                words.append({"word": prep.corpus.surface[t], "value": round(float(value[t]), 4), "uses": int(uses[t]),
                              "passages": int(passes[t]), "name": bool(prep.proper[t]), "bin": k})
        words.sort(key=lambda w: (w["value"], w["word"]))
        return {"db_id": db_id, "negative": neg.strip(), "positive": pos.strip(), "lo": round(lo, 4), "hi": round(hi, 4),
                "bins": bins, "per_bin": per_bin, "scope": self._scope_info(prep, book), "words": words}


def _brief(status: dict) -> dict:
    return {k: status[k] for k in ("status", "words", "estimated_seconds", "estimated_words") if k in status}


def _no_vocabulary(status: dict) -> str:
    if status["status"] == "building":
        return "The word list is being prepared."
    if status["status"] == "stale":
        return "The passages changed since the word list was prepared. Prepare it again."
    return "The word list has not been prepared for this database yet."
