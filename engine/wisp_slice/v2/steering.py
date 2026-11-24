"""Theme-steered swaps and the poem drift meter (R11 package 3C, from the 3P prototype's findings).

Both are opt-in and read-only with respect to the poem: a steered swap is an ordinary swap (it goes through
`Compose.cycle` or `LanguageTools.choose`), and the meter only measures.

STEERING. A *steer* names a direction in the group's database: a saved theme (`theme_id`), a saved label (`label_id`,
3B) or phrases typed on the spot (`phrases`, or a full `theme` spec, resolved by 3A's `Themes.resolve`). Candidates are
scored by the calibrated word score (`Themes.word_scores`: the word's vector dotted with the direction) and **softly
re-ranked**: the new key blends where the candidate already stood (the group's own order, best passage first) with how
well it fits the theme among the other candidates, `(1 - strength) * old + strength * fit`, where `fit` is the word's
z-score within the pool squeezed into 0..1 (so a pool of words that are all equally on or off the theme is left alone).
Nothing is added or removed, and with no steer nothing here runs.

The 3P report measured this: steered picks moved a poem about 5 to 7 times more than random picks in the direction asked.
It also warned that the theme's top words are rare words that may not be among a group's candidates; this only reorders
what the group has.

* In the **cycle** (a plain click) the steered list starts at one of the first `SPREAD` stops (chosen per word, like the
  plain cycle's offset, so different nouns do not all begin with the same word) instead of anywhere in the list.
* In the **ranked list** it is the `theme` ranker, added through `LanguageTools.RANKERS`.

THE METER. For a variant: embed the poem with its swaps undone ("before") and as it is now ("after") as search documents
(the model of the group's database), and take the change along the steer's direction, `(after - before) . d`. Compare it
with a **noise band**: 50 to 100 random swap sets of the same size, every swapped word replaced by a random word from the
same candidate pool the click draws from, measured the same way. A change counts only beyond `CLEAR_UNITS` (2) noise
units, after taking away the average drift random swaps have; otherwise the result is "no clear movement yet". The
swaps that did the most are found by leave-one-swap-out (the poem without that one swap), and only those above the noise a
single swap of that poem has (the band divided by the square root of the number of swaps) are named. Poems of
`LONG_WORDS` words or more get a "weaker signal" flag: the prototype measured 2 noise units at 10 swaps in a 547-word poem
against 3 at 10 swaps in a 151-word poem. Texts longer than the model reads whole are embedded in parts and averaged.

It runs in a background thread (a few seconds) and is cached by (variant, revision, steer, model); asking again returns
the cached result or the progress of the run in hand. The numbers are "the model's sense of closeness to the theme",
not facts about the poem.
"""
from __future__ import annotations

import hashlib
import threading
import time
import zlib
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any

import numpy as np

from ..embeddings import max_passage_chars, validate_and_normalize
from . import language
from .themes import AnchorParts, Direction, ResolvedTheme, parse_spec, quick_fingerprint
from .util import dumps, err, loads, reject_unknown, require_object

DEFAULT_STRENGTH = 0.6
SPREAD = 4                   # a steered click starts at one of this many top stops
CLEAR_UNITS = 2.0            # noise units a change must exceed to be called movement
LONG_WORDS = 300             # words from which the signal is called weaker (the report: 547 words weaker than 151)
TRIALS_SHORT, TRIALS_LONG = 80, 50
SHORT_WORDS = 200
MAX_ATTRIBUTION = 80         # swaps measured one by one; more are pre-selected by the instant word score
TOP_SWAPS = 3
EMBED_BATCH = 16
CACHE_SIZE = 64
STEER_KEYS = {"theme_id", "label_id", "phrases", "theme", "strength"}


# ------------------------------------------------------------------------------------------------ the pure parts
def clamp_strength(value: Any) -> float:
    if value is None:
        return DEFAULT_STRENGTH
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0.0 <= float(value) <= 1.0:
        raise err("invalid_steer", "strength must be a number from 0 to 1.", 422, field="strength")
    return float(value)


def parse_steer(raw: Any) -> dict:
    """The normal form of a steer: exactly one of theme_id, label_id, phrases (a list) or theme (a spec), and a strength."""
    raw = require_object(raw)
    reject_unknown(raw, STEER_KEYS)
    sources = [k for k in ("theme_id", "label_id", "phrases", "theme") if raw.get(k) is not None]
    if len(sources) != 1:
        raise err("invalid_steer", "Steer toward exactly one of: a saved theme, a saved label, phrases, a theme.", 422)
    kind = sources[0]
    out: dict[str, Any] = {"strength": clamp_strength(raw.get("strength"))}
    if kind in ("theme_id", "label_id"):
        if not isinstance(raw[kind], str) or not raw[kind]:
            raise err("invalid_steer", f"{kind} must be an id.", 422, field=kind)
        out[kind] = raw[kind]
    elif kind == "phrases":
        out["theme"] = parse_spec({"phrases": raw["phrases"]}, field="phrases")
    else:
        out["theme"] = parse_spec(raw["theme"], field="theme")
    return out


def steer_from_query(theme_id: str | None, label_id: str | None, phrases: list[str] | None, strength: float | None) -> dict | None:
    """The steer of a GET request's parameters (None when none was given)."""
    raw: dict[str, Any] = {}
    if theme_id:
        raw["theme_id"] = theme_id
    if label_id:
        raw["label_id"] = label_id
    if phrases:
        raw["phrases"] = [p for p in phrases if p and p.strip()]
    if not raw.get("phrases") and "phrases" in raw:
        del raw["phrases"]
    if not raw:
        return None
    if strength is not None:
        raw["strength"] = strength
    return parse_steer(raw)


def blend_order(base_fit: list[float | None], strength: float) -> tuple[list[int], list[float | None]]:
    """The soft re-rank. `base_fit` is each candidate's theme score in the order they stand now. Returns the new order
    (indices into that list) and each candidate's fit, 0 to 1 (None where it had no score). Unscored words keep a middle
    fit; a pool with no spread, or fewer than two scored words, comes back in the order it was."""
    n = len(base_fit)
    known = np.array([s for s in base_fit if s is not None], dtype=np.float64)
    if n < 2 or len(known) < 2 or float(known.std()) < 1e-9:
        return list(range(n)), [None if s is None else 0.5 for s in base_fit]
    mean, sd = float(known.mean()), float(known.std())
    fit: list[float | None] = []
    for s in base_fit:
        fit.append(None if s is None else float((np.clip((s - mean) / sd, -2.0, 2.0) + 2.0) / 4.0))
    key = [(1.0 - strength) * (1.0 - i / (n - 1)) + strength * (0.5 if f is None else f) for i, f in enumerate(fit)]
    order = sorted(range(n), key=lambda i: (-key[i], i))
    return order, fit


def verdict_of(delta: float, mean: float, sd: float) -> tuple[str, float]:
    """(verdict, noise units) of a change against the noise: the units are (delta - the drift random swaps have) / sd."""
    units = (delta - mean) / sd if sd > 1e-12 else 0.0
    if units >= CLEAR_UNITS:
        return "toward", units
    if units <= -CLEAR_UNITS:
        return "away", units
    return "none", units


def split_text(text: str, cap: int) -> list[str]:
    """Pieces of at most `cap` characters, cut at line ends where it can (a text that fits is one piece)."""
    if len(text) <= cap:
        return [text]
    pieces, cur = [], ""
    for line in text.splitlines(keepends=True):
        while len(line) > cap:
            if cur:
                pieces.append(cur)
                cur = ""
            cut = line.rfind(" ", 0, cap)
            cut = cap if cut < cap // 2 else cut + 1
            pieces.append(line[:cut])
            line = line[cut:]
        if len(cur) + len(line) > cap and cur:
            pieces.append(cur)
            cur = ""
        cur += line
    if cur:
        pieces.append(cur)
    return pieces


def replace_spans(text: str, spans: list[tuple[int, int, str]]) -> str:
    """`text` with each (start, end, new) replaced; the spans are in the coordinates of `text` and do not overlap."""
    for s, e, new in sorted(spans, key=lambda t: -t[0]):
        text = text[:s] + new + text[e:]
    return text


# ------------------------------------------------------------------------------------------------ a resolved steer
@dataclass
class Steer:
    db_id: str
    key: str
    kind: str                       # theme | label | phrases
    name: str
    strength: float
    rt: ResolvedTheme
    model: str

    @property
    def vector(self) -> np.ndarray:
        return self.rt.direction.vector.astype(np.float32)

    def public(self) -> dict:
        return {"kind": self.kind, "name": self.name, "strength": self.strength}


def _phrases_name(phrases: list[str]) -> str:
    if not phrases:
        return "your theme"
    first = phrases[0] if len(phrases[0]) <= 28 else phrases[0][:27] + "…"
    return first + (f" +{len(phrases) - 1}" if len(phrases) > 1 else "")


class Steering:
    """Resolves steers, scores candidates and runs the meter. One per engine (`steering_of(service)`)."""

    def __init__(self, service: Any) -> None:
        self.service = service
        self._lock = threading.RLock()
        self._steers: OrderedDict[str, Steer] = OrderedDict()
        self._scores: OrderedDict[tuple[str, str], float] = OrderedDict()
        self._results: OrderedDict[tuple, dict] = OrderedDict()
        self._running: dict[tuple, dict] = {}

    # ----- resolving ------------------------------------------------------------------------------------------
    def resolve(self, db_id: str, steer: dict) -> Steer:
        """A parsed steer worked out for one database (cached while the theme, the label and the passages stay as they are)."""
        from .labels import labels_of  # noqa: PLC0415
        themes = self.service.themes
        row = self.service.embedding.get_db(db_id)
        # the quick fingerprint (passages and model), not the prepared word counts: those take seconds on a big library
        fingerprint = quick_fingerprint(self.service.db, db_id, row["model"], row["model_digest"])
        strength = steer["strength"]
        if "theme_id" in steer:
            saved = themes.get_theme(steer["theme_id"])
            if saved["db_id"] != db_id:
                raise err("invalid_steer", "That theme belongs to another database.", 422, field="theme_id")
            ident, kind, name, spec = ("theme", saved["id"], saved["updated_at"]), "theme", saved["name"], saved["spec"]
        elif "label_id" in steer:
            lab = labels_of(self.service)._row(steer["label_id"])
            if lab["db_id"] != db_id:
                raise err("invalid_steer", "That label belongs to another database.", 422, field="label_id")
            ident, kind, name, spec = ("label", lab["id"], lab["updated_at"]), "label", lab["name"], None
        else:
            spec = steer["theme"]
            ident, kind = ("spec", dumps(spec)), "phrases"
            plain = not (spec.get("search") or spec.get("passage_ids"))
            name = _phrases_name(spec.get("phrases") or []) if plain else "your theme"
        key = hashlib.sha1(dumps([ident, db_id, fingerprint, row["model_digest"]]).encode()).hexdigest()
        with self._lock:
            hit = self._steers.get(key)
            if hit is not None:
                self._steers.move_to_end(key)
                return Steer(hit.db_id, key, hit.kind, hit.name, strength, hit.rt, hit.model)
        if kind == "label":
            d = labels_of(self.service).direction(steer["label_id"]).astype(np.float64)
            if d.shape[0] != int(row["dimension"]):
                raise err("invalid_steer", "That label does not fit this database.", 422)
            rt = ResolvedTheme({}, Direction(d, d), AnchorParts(), None, {})
        else:
            rt = themes.resolve(db_id, spec)
        made = Steer(db_id, key, kind, name, strength, rt, row["model"])
        with self._lock:
            self._steers[key] = made
            while len(self._steers) > 16:
                self._steers.popitem(last=False)
        return made

    def for_group(self, group_id: str, steer: dict) -> Steer:
        group = self.service.observe.get_group(group_id)
        return self.resolve(group["db_id"], steer)

    # ----- scoring and re-ranking ------------------------------------------------------------------------------
    def word_scores(self, st: Steer, words: list[str]) -> dict[str, float]:
        """Calibrated score of each word (cached per steer). A word that cannot be embedded is left out."""
        out: dict[str, float] = {}
        missing: list[str] = []
        with self._lock:
            for w in words:
                v = self._scores.get((st.key, w.casefold()))
                if v is None:
                    missing.append(w)
                else:
                    out[w] = v
        if missing:
            got = self.service.themes.word_scores(st.db_id, st.rt, list(dict.fromkeys(missing)))
            with self._lock:
                for w, v in got.items():
                    self._scores[(st.key, w.casefold())] = v
                while len(self._scores) > 60000:
                    self._scores.popitem(last=False)
            out.update(got)
        return out

    def rerank(self, st: Steer, forms: list[str]) -> tuple[list[int], list[float | None]]:
        """(new order, fit) for candidate forms in their present order."""
        scores = self.word_scores(st, forms)
        return blend_order([scores.get(f) for f in forms], st.strength)

    def order_cands(self, group_id: str, cands: list[dict], steer: dict) -> tuple[list[dict], Steer]:
        """The cycle's candidates, re-ranked. Each carries `fit`."""
        st = self.for_group(group_id, steer)
        order, fit = self.rerank(st, [c["form"] for c in cands])
        return [{**cands[i], "fit": fit[i]} for i in order], st

    # ----- the meter -----------------------------------------------------------------------------------------------
    def drift(self, compose: Any, variant_id: str, payload: dict) -> dict:
        """POST /variants/{id}/drift {steer, expected_revision?}: the cached result, or the progress of the run in hand
        (started now if there is none). Ask again until `status` is ready."""
        reject_unknown(payload, {"steer", "expected_revision"})
        if payload.get("steer") is None:
            raise err("invalid_steer", "Choose a theme to measure toward.", 422, field="steer")
        steer = parse_steer(payload["steer"])
        row = compose.get_variant(variant_id)
        if payload.get("expected_revision") is not None and payload["expected_revision"] != row["revision"]:
            raise err("stale_revision", "The variant changed since it was loaded.", 409, current_revision=row["revision"])
        state = compose._state(row)
        marks = state.changed_marks()
        base = {"variant_id": variant_id, "revision": row["revision"], "swaps": len(marks), "threshold": CLEAR_UNITS}
        if not marks or not row["group_id"]:
            return {**base, "status": "none", "swaps": 0}
        group_id = row["group_id"]
        st = self.for_group(group_id, steer)
        words = len(state.text.split())
        base.update(theme=st.public(), words=words, long=words >= LONG_WORDS)
        key = (variant_id, row["revision"], st.key)
        with self._lock:
            done = self._results.get(key)
            if done is not None:
                self._results.move_to_end(key)
                return {**base, **done, "status": "ready"}
            run = self._running.get(key)
            if run is not None and run["status"] == "failed":
                del self._running[key]            # said once; asking again tries again
                return {**base, "status": "failed", "error": run["error"]}
            if run is not None:
                return {**base, "status": "computing", "progress": dict(run["progress"])}
            for other_key, other in self._running.items():     # an older run of this variant is not wanted any more
                if other_key[0] == variant_id:
                    other["cancel"].set()
            run = {"status": "computing", "progress": {"done": 0, "total": 1}, "cancel": threading.Event()}
            self._running[key] = run
        # everything the worker reads from the database is read here, in the request's thread
        provider = self.service.embedding.provider(st.model)
        job = {
            "text": state.text, "dim": int(self.service.embedding.get_db(st.db_id)["dimension"]), "provider": provider,
            "marks": [{"start": m.start, "end": m.end, "original": m.original, "current": m.current, "pos": m.pos,
                       "pool": [c["form"] for c in compose.candidates(m.group_id or group_id, m.pos, m.original)]}
                      for m in marks],
            "words": words, "seed": zlib.crc32(f"{variant_id}|{row['revision']}|{st.key}".encode()),
            "steer": st, "group_id": group_id,
        }
        # the instant word score, used only to pre-select swaps when there are too many to measure one by one
        if len(marks) > MAX_ATTRIBUTION:
            names = [w for m in job["marks"] for w in (m["original"], m["current"])]
            sc = self.word_scores(st, names)
            for m in job["marks"]:
                m["preview"] = abs(sc.get(m["current"], 0.0) - sc.get(m["original"], 0.0))
        threading.Thread(target=self._run, args=(key, run, job), daemon=True, name="speculate-drift").start()
        return {**base, "status": "computing", "progress": dict(run["progress"])}

    def _run(self, key: tuple, run: dict, job: dict) -> None:
        started = time.monotonic()
        try:
            result = self._measure(run, job)
            result["seconds"] = round(time.monotonic() - started, 2)
            with self._lock:
                if not run["cancel"].is_set():
                    self._results[key] = result
                    while len(self._results) > CACHE_SIZE:
                        self._results.popitem(last=False)
        except _Cancelled:
            pass
        except Exception as exc:       # the meter is optional: a failure is shown, never thrown at the poem
            code = getattr(exc, "code", None) or "drift_failed"
            with self._lock:
                run["status"], run["error"] = "failed", {"code": code, "message": str(getattr(exc, "message", exc))[:300]}
            return
        with self._lock:
            self._running.pop(key, None)

    def _embed(self, run: dict, job: dict, texts: list[str]) -> np.ndarray:
        """Unit vectors of whole texts (long ones in parts, averaged by length), as search documents."""
        provider, dim = job["provider"], job["dim"]
        cap = (max_passage_chars(provider) or 4000) - 200
        pieces: list[str] = []
        spans: list[tuple[int, int]] = []
        for t in texts:
            parts = split_text(t, cap)
            spans.append((len(pieces), len(pieces) + len(parts)))
            pieces += parts
        vecs = np.zeros((len(pieces), dim), dtype=np.float64)
        for s in range(0, len(pieces), EMBED_BATCH):
            if run["cancel"].is_set():
                raise _Cancelled()
            part = pieces[s:s + EMBED_BATCH]
            raw = provider.embed_documents(part)
            vecs[s:s + len(part)] = validate_and_normalize(raw, expected_rows=len(part), expected_dimension=dim)
            with self._lock:
                run["progress"]["done"] += len(part)
        out = np.zeros((len(texts), dim), dtype=np.float64)
        for i, ((a, b), t) in enumerate(zip(spans, texts, strict=True)):
            if b - a == 1:
                out[i] = vecs[a]
            else:
                w = np.array([len(p) for p in pieces[a:b]], dtype=np.float64)
                v = (vecs[a:b] * w[:, None]).sum(axis=0)
                out[i] = v / max(float(np.linalg.norm(v)), 1e-12)
        return out

    def _measure(self, run: dict, job: dict) -> dict:
        marks, current, steer = job["marks"], job["text"], job["steer"]
        d = steer.vector.astype(np.float64)
        k = len(marks)
        rng = np.random.default_rng(job["seed"])
        trials = TRIALS_SHORT if job["words"] <= SHORT_WORDS else TRIALS_LONG
        # which swaps are measured one by one
        if k > MAX_ATTRIBUTION:
            keep = sorted(sorted(range(k), key=lambda i: -marks[i].get("preview", 0.0))[:MAX_ATTRIBUTION])
        else:
            keep = list(range(k))
        with self._lock:
            run["progress"] = {"done": 0, "total": 2 + trials + len(keep)}
        before_text = replace_spans(current, [(m["start"], m["end"], m["original"]) for m in marks])
        texts = [before_text, current]
        for _ in range(trials):
            spans = []
            for m in marks:
                pool = m["pool"] or [m["original"]]
                spans.append((m["start"], m["end"], pool[int(rng.integers(len(pool)))]))
            texts.append(replace_spans(current, spans))
        for i in keep:
            texts.append(replace_spans(current, [(marks[i]["start"], marks[i]["end"], marks[i]["original"])]))
        vecs = self._embed(run, job, texts)
        scores = vecs @ d
        s_before, s_now = float(scores[0]), float(scores[1])
        delta = s_now - s_before
        noise = scores[2:2 + trials] - s_before
        mean, sd = float(noise.mean()), float(noise.std(ddof=1)) if trials > 1 else 0.0
        verdict, units = verdict_of(delta, mean, sd)
        sd1 = sd / np.sqrt(k)
        sign = 1.0 if delta >= 0 else -1.0
        movers = []
        for j, i in enumerate(keep):
            effect = s_now - float(scores[2 + trials + j]) - mean / k
            u = effect / sd1 if sd1 > 1e-12 else 0.0
            if sign * u >= CLEAR_UNITS:
                m = marks[i]
                movers.append({"char_start": m["start"], "char_end": m["end"], "before": m["original"], "after": m["current"],
                               "pos": m["pos"], "effect": effect, "units": u})
        movers.sort(key=lambda r: -sign * r["effect"])
        return {"delta": delta, "units": units, "verdict": verdict,
                "noise": {"mean": mean, "sd": sd, "trials": trials, "low": mean - CLEAR_UNITS * sd, "high": mean + CLEAR_UNITS * sd},
                "movers": movers[:TOP_SWAPS], "measured": len(keep)}


class _Cancelled(Exception):
    pass


def steering_of(service: Any) -> Steering:
    """The steering of an engine (made on first use)."""
    cached = getattr(service, "_steering", None)
    if cached is None:
        cached = service._steering = Steering(service)
    return cached


# ------------------------------------------------------------------------------------------------ the "theme" ranker
def rank_by_theme(items: list[dict], context: dict) -> list[dict]:
    """The group's own order (`rank_by_source`) softly re-ranked toward the steer in `context["steer"]`; each item gets
    its `fit` (0 to 1). Forms that fit the slot (keep the form) stay ahead of those that do not, as in the source ranking."""
    base = language.LanguageTools.rank_by_source(items, context)
    steering, st = context["steering"], context["steer"]
    out: list[dict] = []
    for fitting in (True, False):
        part = [i for i in base if bool(i.get("form_match", True)) == fitting]
        order, fit = steering.rerank(st, [i["form"] for i in part])
        out += [{**part[i], "fit": fit[i]} for i in order]
    return out


language.LanguageTools.RANKERS["theme"] = rank_by_theme
