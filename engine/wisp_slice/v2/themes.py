"""Themes: a direction in meaning-space, defined by an anchor and a contrast (R11 package 3A).

This is the shared core of the word features. The theme-words panel (`theme_words.py`) is built on it; saved labels
(3B) and theme-steered swaps (3C) are meant to use the same objects. What the 3P prototype found is the
design:

* A **theme** is "like this, not that": an *anchor* and a *contrast*. The score of anything with a vector `x` (a word, a
  passage, a phrase) is `x . anchor - x . contrast`, closeness to the anchor minus closeness to the contrast. That is
  linear, so a theme is one vector, `Direction.vector`, and anything else that can produce such a vector (a label learned
  from ticked examples: the mean of the examples minus the mean of the counter-examples) scores through the same code.
* The **anchor** comes from the library's own top passages for a search (recommended: a single typed phrase is a poor
  anchor), from 8 to 12 phrases the person types (embedded as `search_query:`), or both. Explicit passages work too.
* The **contrast** defaults to a few phrases for plain everyday writing (the contrast the prototype measured: 0.97
  separation against 0.83 raw). It can be other phrases, the library's own average passage (a poor choice when the
  library is all one genre), or nothing.
* A **vocabulary** is the library's distinct words embedded once per database and model as `search_document: a word: X`
  and kept as a 16-bit cache that rebuilds (reusing vectors for words that are still there) when the database changes.
* Licence and front-matter passages are left out of every word feature (`excluded_rows`).

Interface for other packages (all in this module):

    themes = service.themes
    rt = themes.resolve(db_id, {"phrases": [...], "search": {"text": "...", "top": 200}})   # -> ResolvedTheme
    rt.direction.vector                 # unit-scale-free vector d: score(x) = x @ d
    rt.score(vectors)                   # scores for rows of unit vectors (words, passages)
    themes.word_scores(db_id, rt, ["machine", "orchard"])   # {word: score}; uses the cache, embeds the rest
    Direction.from_vectors(anchor, contrast)                # a direction from anything else (3B labels)
    themes.get_theme(theme_id) / list_themes(db_id)         # saved themes (migration 10, table `theme`)
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

import numpy as np

from ..embeddings import validate_and_normalize
from ..errors import WispError
from . import cleanup as cleanup_mod
from . import regions as regions_mod
from .archive_jobs import ArchiveJobs
from .db import Database
from .util import clean_int, clean_name, dumps, err, loads, new_id, not_found, now, reject_unknown, require_object

# ------------------------------------------------------------------------------------------------ constants
VOCAB_VERSION = 1
LICENCE_VERSION = 1
TEMPLATE = "a word: {word}"          # embedded as a document: matches the engine's passage vectors (report, section 1)
MAX_WORD_CHARS = 32
EMBED_SLICE = 128                    # words per request to the embedding model
DEFAULT_TOP_PASSAGES = 200           # report: 200 to 1,000 passages make a stable anchor
MIN_TOP, MAX_TOP = 20, 1000
MAX_PHRASES = 40
MAX_PHRASE_CHARS = 300
MAX_ANCHOR_PASSAGES = 200
RECOMMENDED_PHRASES = (8, 12)
# Time per word, from real runs: nomic-embed-text on Ollama prepared 26,761 words in 172 to 174 s (0.0065 s a word). The
# prototype's GPU run was faster (208 s for 48,059 words, 0.0043 s), so the slower measure is used: better early than late.
SECONDS_PER_WORD = 0.0065
# The words are counted exactly (the same rule the preparation uses) up to this many passages; beyond it counting would make
# opening the panel wait, so the count is estimated from the passages (distinct words grow slower than passages).
EXACT_COUNT_MAX_PASSAGES = 60_000
# words = 764 * passages ** 0.363: through 17,944 passages -> 26,759 words (the sample project) and 89,925 -> 48,059 (the prototype)
WORDS_FIT_SCALE, WORDS_FIT_POWER = 764.0, 0.363


def estimated_words_from_passages(passages: int) -> int:
    """A guess at the words the preparation will find, used only for a database too big to count on opening the panel."""
    return int(WORDS_FIT_SCALE * max(passages, 0) ** WORDS_FIT_POWER) if passages else 0


def vocabulary_keep(terms: list[str], total: np.ndarray) -> list[int]:
    """Indices of the words that get a vector: used at least once and short enough. One rule for the preparation and
    for the estimate before it, so the panel's number is the count that is then prepared."""
    return [i for i, t in enumerate(terms) if total[i] >= 1 and len(t) <= MAX_WORD_CHARS]

# The default contrast: plain everyday writing. These are the prototype's own four phrases (the contrast it measured).
CONTRAST_PHRASES = ("realist literary fiction", "a story about ordinary everyday life", "a pastoral nature poem",
                    "a historical romance novel")
CONTRAST_MODES = ("default", "phrases", "library", "none")
CONTRAST_LABELS = {"default": "plain everyday writing", "phrases": "your own phrases", "library": "the library's average passage",
                   "none": "nothing (raw closeness)"}

SPEC_KEYS = {"phrases", "search", "passage_ids", "contrast"}


# ------------------------------------------------------------------------------------------------ licence passages
_LICENCE_MARKERS = [re.compile(p, re.IGNORECASE) for p in (
    r"project gutenberg", r"gutenberg\.org|gutenberg literary archive", r"licen[cs]e", r"redistribut", r"trademark",
    r"public domain", r"electronic (?:work|copy|version|file)", r"\be-?text\b|\be-?books?\b", r"copyright",
    r"all rights reserved", r"\bisbn\b", r"proofread", r"transcriber", r"produced by", r"\bdonat", r"volunteer",
    r"royalt", r"\*{3}", r"release date|character set encoding|language: english")]
_GUTENBERG_RE = re.compile(r"project gutenberg|gutenberg\.org|gutenberg literary archive", re.IGNORECASE)
_DROP_CODES = frozenset({"gutenberg", "publisher_page", "promo_page"})


def licence_like(text: str) -> bool:
    """True for licence, copyright and publisher text, wherever it sits: three different licence-ish markers, or the
    Project Gutenberg name with one more. Meant for databases built before 0.10.0 (whose cleanup step did not run); a
    passage of a story that merely mentions a licence once is kept."""
    seen = sum(1 for p in _LICENCE_MARKERS if p.search(text))
    return seen >= 3 or (seen >= 2 and bool(_GUTENBERG_RE.search(text)))


def excluded_rows(texts: list[str], source_ids: list[str], seq: np.ndarray) -> tuple[np.ndarray, dict[str, int]]:
    """Which passages every word feature leaves out: (boolean mask, counts by reason).

    The 0.10.0 cleanup step's judgement is reused (`cleanup.classify_passages`: Project Gutenberg text, title and
    publisher pages at the start, author pages at the end), run again on the passages of each source in reading order,
    plus `licence_like` for text the cleanup would not place. Short fragments are not left out here (poems are short).
    """
    n = len(texts)
    out = np.zeros(n, dtype=bool)
    counts: dict[str, int] = {}
    by_source: dict[str, list[int]] = {}
    for i, sid in enumerate(source_ids):
        by_source.setdefault(sid, []).append(i)
    for rows in by_source.values():
        rows.sort(key=lambda i: int(seq[i]))
        verdicts = cleanup_mod.classify_passages([texts[i] for i in rows])
        for i, v in zip(rows, verdicts, strict=True):
            if v is not None and v[0] in _DROP_CODES:
                out[i] = True
                counts[v[0]] = counts.get(v[0], 0) + 1
    for i, text in enumerate(texts):
        if not out[i] and licence_like(text):
            out[i] = True
            counts["licence"] = counts.get("licence", 0) + 1
    return out, counts


# ------------------------------------------------------------------------------------------------ the theme spec
def parse_spec(raw: Any, *, field: str = "theme") -> dict:
    """The normal form of a theme: {phrases, search, passage_ids, contrast}. At least one anchor is needed."""
    raw = require_object(raw)
    reject_unknown(raw, SPEC_KEYS)
    phrases = raw.get("phrases") or []
    if not isinstance(phrases, list) or len(phrases) > MAX_PHRASES or any(not isinstance(p, str) for p in phrases):
        raise err("invalid_theme", f"phrases must be a list of up to {MAX_PHRASES} phrases.", 422, field=field)
    cleaned: list[str] = []
    for p in phrases:
        p = " ".join(p.split())
        if len(p) > MAX_PHRASE_CHARS:
            raise err("invalid_theme", f"A phrase is longer than {MAX_PHRASE_CHARS} characters.", 422, field=field)
        if p and p.casefold() not in {c.casefold() for c in cleaned}:
            cleaned.append(p)
    search = raw.get("search")
    if search is not None:
        search = require_object(search)
        reject_unknown(search, {"text", "top"})
        text = " ".join(str(search.get("text") or "").split())
        if not text or len(text) > MAX_PHRASE_CHARS:
            raise err("invalid_theme", f"The search text must be 1 to {MAX_PHRASE_CHARS} characters.", 422, field=field)
        search = {"text": text, "top": clean_int(search.get("top", DEFAULT_TOP_PASSAGES), "search.top", MIN_TOP, MAX_TOP)}
    ids = raw.get("passage_ids")
    if ids is not None:
        if (not isinstance(ids, list) or len(ids) > MAX_ANCHOR_PASSAGES or any(not isinstance(i, str) for i in ids)):
            raise err("invalid_theme", f"passage_ids must be a list of up to {MAX_ANCHOR_PASSAGES} passage ids.", 422, field=field)
        ids = list(dict.fromkeys(ids)) or None
    if not cleaned and search is None and not ids:
        raise err("theme_needs_anchor", "Give the theme some phrases, the top passages of a search, or passages.", 422, field=field)
    contrast = raw.get("contrast")
    contrast = {"mode": "default", "phrases": []} if contrast is None else _parse_contrast(contrast, field)
    return {"phrases": cleaned, "search": search, "passage_ids": ids, "contrast": contrast}


def _parse_contrast(raw: Any, field: str) -> dict:
    raw = require_object(raw)
    reject_unknown(raw, {"mode", "phrases"})
    mode = raw.get("mode", "default")
    if mode not in CONTRAST_MODES:
        raise err("invalid_theme", f"contrast.mode must be one of {', '.join(CONTRAST_MODES)}.", 422, field=field)
    phrases = [" ".join(str(p).split()) for p in (raw.get("phrases") or []) if isinstance(p, str) and p.strip()]
    if len(phrases) > MAX_PHRASES or any(len(p) > MAX_PHRASE_CHARS for p in phrases):
        raise err("invalid_theme", "The contrast phrases are too many or too long.", 422, field=field)
    if mode == "phrases" and not phrases:
        raise err("invalid_theme", "Give the contrast at least one phrase, or choose another contrast.", 422, field=field)
    return {"mode": mode, "phrases": phrases if mode == "phrases" else []}


# ------------------------------------------------------------------------------------------------ direction
def unit(v: np.ndarray) -> np.ndarray:
    v = np.asarray(v, dtype=np.float64)
    n = float(np.linalg.norm(v))
    return v / n if n > 1e-12 else v


@dataclass
class Direction:
    """The one thing scoring needs: `score(x) = x @ vector`. `vector` is the anchor minus the contrast (not unit length).

    Saved labels (3B) and steering (3C) build one with `from_vectors`; for a label, the anchor is the mean of the ticked
    examples and the contrast the mean of the counter-examples."""
    vector: np.ndarray
    anchor: np.ndarray
    contrast: np.ndarray | None = None

    @classmethod
    def from_vectors(cls, anchor: np.ndarray, contrast: np.ndarray | None = None) -> "Direction":
        a = unit(anchor)
        c = unit(contrast) if contrast is not None else None
        return cls((a - c) if c is not None else a.copy(), a, c)

    def score(self, vectors: np.ndarray) -> np.ndarray:
        return np.asarray(vectors, dtype=np.float32) @ self.vector.astype(np.float32)


@dataclass
class AnchorParts:
    """What the anchor is made of, kept so it can be resampled for the stability marks: typed phrases (query vectors) and
    passages (document vectors). The anchor is the unit mean of each kind, added and made unit again."""
    phrases: np.ndarray | None = None
    passages: np.ndarray | None = None

    @property
    def items(self) -> int:
        return (0 if self.phrases is None else len(self.phrases)) + (0 if self.passages is None else len(self.passages))

    def anchor(self, phrase_idx: np.ndarray | None = None, passage_idx: np.ndarray | None = None) -> np.ndarray:
        parts = []
        if self.phrases is not None:
            parts.append(unit((self.phrases if phrase_idx is None else self.phrases[phrase_idx]).mean(axis=0)))
        if self.passages is not None:
            parts.append(unit((self.passages if passage_idx is None else self.passages[passage_idx]).mean(axis=0)))
        return unit(np.sum(parts, axis=0))


@dataclass
class ResolvedTheme:
    """A theme with its vectors worked out. `info` is what the panel shows about how the anchor was made."""
    spec: dict
    direction: Direction
    parts: AnchorParts
    contrast: np.ndarray | None
    info: dict = field(default_factory=dict)

    def score(self, vectors: np.ndarray) -> np.ndarray:
        return self.direction.score(vectors)

    def direction_with(self, anchor: np.ndarray) -> np.ndarray:
        c = self.contrast
        return (anchor - c) if c is not None else anchor


# ------------------------------------------------------------------------------------------------ passages of a database
@dataclass
class Prepared:
    """A database ready for word features: its passages, the word counts without licence text, and the vocabulary index."""
    db_id: str
    index: Any
    fingerprint: str
    texts: list[str]
    corpus: Any                      # regions.Corpus over the passages that are kept (the others are blank)
    total: np.ndarray                # uses per term (float64)
    npass: np.ndarray                # passages per term
    proper: np.ndarray               # name flag per term (a flag, never a filter)
    excluded: np.ndarray             # per passage row: licence / front matter
    exclusion_counts: dict[str, int]
    src_idx: np.ndarray              # per row: index into `books`
    books: list[str]
    titles: dict[str, str]
    term_pos: dict[str, int]

    @property
    def ok(self) -> np.ndarray:
        return ~self.excluded

    def title_of(self, source_id: str) -> str:
        return self.titles.get(source_id, "")


def quick_fingerprint(db: Database, db_id: str, model: str, model_digest: str) -> str:
    """Changes when the passages of a database do (added, removed, refreshed, cut differently), the model does, or the
    way words are counted or licence text is found does."""
    h = hashlib.sha256()
    h.update(f"{VOCAB_VERSION}|{LICENCE_VERSION}|{TEMPLATE}|{model}|{model_digest}".encode())
    for r in db.all("SELECT id, source_id, length(text) AS n, char_start FROM chunk WHERE db_id=? ORDER BY global_seq", (db_id,)):
        h.update(f"{r['id']}|{r['source_id']}|{r['n']}|{r['char_start']}\n".encode())
    return h.hexdigest()[:32]


# ------------------------------------------------------------------------------------------------ the vocabulary cache
class VocabularyStore:
    """`<data>/themes/<db_id>/vocab.npz` (terms and 16-bit vectors) and `vocab.json` (what it was built from)."""

    def __init__(self, root: Path) -> None:
        self.root = Path(root)

    def dir(self, db_id: str) -> Path:
        return self.root / "themes" / db_id

    def meta(self, db_id: str) -> dict | None:
        path = self.dir(db_id) / "vocab.json"
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None

    def load(self, db_id: str) -> tuple[dict, list[str], np.ndarray] | None:
        meta = self.meta(db_id)
        path = self.dir(db_id) / "vocab.npz"
        if meta is None or not path.is_file():
            return None
        try:
            with np.load(path, allow_pickle=False) as z:
                return meta, [str(t) for t in z["terms"]], z["vectors"]
        except (OSError, ValueError, KeyError):
            return None

    def save(self, db_id: str, meta: dict, terms: list[str], vectors: np.ndarray) -> int:
        d = self.dir(db_id)
        d.mkdir(parents=True, exist_ok=True)
        buf = io.BytesIO()
        np.savez(buf, terms=np.array(terms, dtype=str), vectors=vectors.astype(np.float16))
        tmp = d / "vocab.npz.tmp"
        tmp.write_bytes(buf.getvalue())
        os.replace(tmp, d / "vocab.npz")
        size = (d / "vocab.npz").stat().st_size
        (d / "vocab.json").write_text(json.dumps({**meta, "bytes": size}, ensure_ascii=False), encoding="utf-8")
        return size

    def delete(self, db_id: str) -> None:
        for name in ("vocab.npz", "vocab.json", "vocab.npz.tmp"):
            try:
                (self.dir(db_id) / name).unlink()
            except OSError:
                pass


class ThemeJobs(ArchiveJobs):
    """In-memory jobs for building a vocabulary: the same behaviour as the archive jobs under their own id prefix, so
    a long build never waits behind (or holds up) a project export. Served through GET /v2/jobs/{id}."""
    PREFIX = "tjob_"
    NAME = "tjob"


# ------------------------------------------------------------------------------------------------ the service
class Themes:
    """Saved themes, the vocabulary cache, and resolving a theme to vectors. See the module docstring."""

    def __init__(self, db: Database, embedding: Any, root: Path) -> None:
        self.db = db
        self.embedding = embedding
        self.store = VocabularyStore(root)
        self.jobs = ThemeJobs()
        self._prepared: OrderedDict[tuple[str, str], Prepared] = OrderedDict()
        self._vectors: OrderedDict[tuple[str, str], tuple[dict[str, int], np.ndarray]] = OrderedDict()
        self._queries: OrderedDict[tuple[str, str], np.ndarray] = OrderedDict()
        self._building: dict[str, str] = {}
        self._failed: dict[str, dict] = {}
        self._lock = threading.RLock()
        self._prep_lock = threading.Lock()

    def close(self) -> None:
        self.jobs.close()

    # ----- saved themes ---------------------------------------------------------------------------------
    @staticmethod
    def theme_dict(row: Any) -> dict:
        return {"id": row["id"], "db_id": row["db_id"], "name": row["name"], "spec": loads(row["spec"], {}),
                "created_at": row["created_at"], "updated_at": row["updated_at"]}

    def get_theme(self, theme_id: str) -> dict:
        row = self.db.one("SELECT * FROM theme WHERE id=?", (theme_id,))
        if row is None:
            raise not_found("theme", theme_id)
        return self.theme_dict(row)

    def list_themes(self, db_id: str) -> list[dict]:
        self.embedding.get_db(db_id)
        return [self.theme_dict(r) for r in self.db.all("SELECT * FROM theme WHERE db_id=? ORDER BY created_at, rowid", (db_id,))]

    def create_theme(self, db_id: str, payload: dict) -> dict:
        payload = require_object(payload)
        reject_unknown(payload, {"name", "spec"})
        self.embedding.get_db(db_id)
        name = clean_name(payload.get("name"), "name", maximum=120)
        spec = parse_spec(payload.get("spec"), field="spec")
        if self.db.one("SELECT 1 FROM theme WHERE db_id=? AND lower(name)=lower(?)", (db_id, name)):
            raise err("theme_name_taken", f'This database already has a theme called "{name}".', 409)
        theme_id, stamp = new_id("thm"), now()
        with self.db.tx():
            self.db.run("INSERT INTO theme(id, db_id, name, spec, created_at, updated_at) VALUES(?,?,?,?,?,?)",
                        (theme_id, db_id, name, dumps(spec), stamp, stamp))
        return self.get_theme(theme_id)

    def patch_theme(self, theme_id: str, payload: dict) -> dict:
        payload = require_object(payload)
        reject_unknown(payload, {"name", "spec"})
        cur = self.get_theme(theme_id)
        name = clean_name(payload["name"], "name", maximum=120) if "name" in payload else cur["name"]
        spec = parse_spec(payload["spec"], field="spec") if "spec" in payload else cur["spec"]
        if self.db.one("SELECT 1 FROM theme WHERE db_id=? AND lower(name)=lower(?) AND id<>?", (cur["db_id"], name, theme_id)):
            raise err("theme_name_taken", f'This database already has a theme called "{name}".', 409)
        with self.db.tx():
            self.db.run("UPDATE theme SET name=?, spec=?, updated_at=? WHERE id=?", (name, dumps(spec), now(), theme_id))
        return self.get_theme(theme_id)

    def delete_theme(self, theme_id: str) -> dict:
        self.get_theme(theme_id)
        with self.db.tx():
            self.db.run("DELETE FROM theme WHERE id=?", (theme_id,))
        return {"id": theme_id, "deleted": True}

    # ----- the passages of a database (licence text left out) ----------------------------------------------
    def prepared(self, db_id: str) -> Prepared:
        row = self.embedding.get_db(db_id)
        index = self.embedding.index(db_id)
        fp = quick_fingerprint(self.db, db_id, row["model"], row["model_digest"])
        key = (db_id, fp)
        with self._prep_lock:
            hit = self._prepared.get(key)
            if hit is not None and hit.index is index:
                self._prepared.move_to_end(key)
                return hit
            rows = self.db.all("SELECT id, source_id, seq, text FROM chunk WHERE db_id=? ORDER BY global_seq", (db_id,))
            ids = [r["id"] for r in rows]
            if ids != list(index.chunk_ids):
                raise err("themes_stale", "The passages changed while the words were prepared. Try again.", 409)
            texts = [r["text"] for r in rows]
            excluded, counts = excluded_rows(texts, list(index.source_ids), np.asarray(index.seq))
            corpus = regions_mod.Corpus(["" if excluded[i] else t for i, t in enumerate(texts)])
            total = np.asarray(corpus.counts.sum(axis=0), dtype=np.float64).ravel()
            npass = np.asarray(corpus.binary.sum(axis=0), dtype=np.float64).ravel()
            books = list(index.source_order)
            pos = {s: i for i, s in enumerate(books)}
            src_idx = np.array([pos[s] for s in index.source_ids], dtype=np.int64)
            first = {}
            for i, sid in enumerate(index.source_ids):
                first.setdefault(sid, index.chunk_ids[i])
            snap = {r["id"]: loads(r["source_snapshot"], {}) for r in self.db.all(
                f"SELECT id, source_snapshot FROM chunk WHERE id IN ({','.join('?' * len(first))})", list(first.values()))} if first else {}
            titles = {sid: snap.get(cid, {}).get("title", "") for sid, cid in first.items()}
            n_terms = len(corpus.terms)
            prep = Prepared(db_id, index, fp, texts, corpus, total[:n_terms], npass[:n_terms], np.asarray(corpus.proper[:n_terms]),
                            excluded, counts, src_idx, books, titles, {t: i for i, t in enumerate(corpus.terms)})
            self._prepared[key] = prep
            while len(self._prepared) > 2:
                self._prepared.popitem(last=False)
            return prep

    # ----- the vocabulary -------------------------------------------------------------------------------------
    def vocabulary_status(self, db_id: str) -> dict:
        row = self.embedding.get_db(db_id)
        chunks = self.db.one("SELECT COUNT(*) AS n FROM chunk WHERE db_id=?", (db_id,))["n"]
        out = {"db_id": db_id, "status": "none", "words": 0, "bytes": 0, "built_at": None, "seconds": None,
               "model": row["model"], "estimated_words": 0, "estimated_seconds": 1,
               "job": None, "error": None, "passages": chunks}
        with self._lock:
            job_id = self._building.get(db_id)
            failed = self._failed.get(db_id)
        if job_id:
            try:
                job = self.jobs.get(job_id)
            except WispError:
                job = None
            if job and job["status"] in ("queued", "running"):
                guess = estimated_words_from_passages(chunks)       # not counted again while it is being prepared
                out.update(status="building", job=job, estimated_words=guess, estimated_seconds=int(guess * SECONDS_PER_WORD) + 1)
                return out
        meta = self.store.meta(db_id)
        if meta is not None and chunks:
            current = quick_fingerprint(self.db, db_id, row["model"], row["model_digest"])
            fresh = meta.get("fingerprint") == current and meta.get("model_digest") == row["model_digest"]
            out.update(status="ready" if fresh else "stale", words=int(meta.get("words", 0)), bytes=int(meta.get("bytes", 0)),
                       built_at=meta.get("built_at"), seconds=meta.get("seconds"))
        if out["status"] != "ready" and failed:
            out.update(status="failed" if out["status"] == "none" else out["status"], error=failed)
        words = out["words"] if out["status"] == "ready" else self._estimate_words(db_id, chunks)
        out.update(estimated_words=words, estimated_seconds=int(words * SECONDS_PER_WORD) + 1)
        return out

    def _estimate_words(self, db_id: str, chunks: int) -> int:
        """The words the preparation will embed. For a database of ordinary size they are counted now with the preparation's
        own rule (the counts stay cached for it, so it does not count twice); a very big one is estimated from its passages."""
        if 0 < chunks <= EXACT_COUNT_MAX_PASSAGES:
            try:
                prep = self.prepared(db_id)
                return len(vocabulary_keep(list(prep.corpus.terms), prep.total))
            except WispError:
                pass
        return estimated_words_from_passages(chunks)

    def start_vocabulary(self, db_id: str) -> dict:
        row = self.embedding.get_db(db_id)
        if self.db.one("SELECT 1 FROM chunk WHERE db_id=? LIMIT 1", (db_id,)) is None:
            raise err("database_empty", "This database has no embedded passages yet.", 409)
        with self._lock:
            current = self._building.get(db_id)
            if current:
                try:
                    job = self.jobs.get(current)
                    if job["status"] in ("queued", "running"):
                        return job
                except WispError:
                    pass
            self._failed.pop(db_id, None)
            title = row["title"]

            def run(check: Callable[[], None], progress: Callable[..., None]) -> dict:
                try:
                    return self._build_vocabulary(db_id, check, progress)
                except WispError as exc:
                    if exc.code != "job_cancelled":
                        with self._lock:
                            self._failed[db_id] = exc.as_detail()
                    raise
                finally:
                    with self._lock:
                        self._building.pop(db_id, None)

            job = self.jobs.submit("theme_vocabulary", title, run)
            self._building[db_id] = job["id"]
            return job

    def _build_vocabulary(self, db_id: str, check: Callable[[], None], progress: Callable[..., None]) -> dict:
        t0 = time.perf_counter()
        row = self.embedding.get_db(db_id)
        provider = self.embedding.provider(row["model"])
        if str(provider.model_identity()) != row["model_digest"]:
            raise err("model_identity_changed", "The embedding model build changed since this database was created.", 409)
        progress("counting words", 0, 1)
        prep = self.prepared(db_id)
        terms = list(prep.corpus.terms)
        surface = [prep.corpus.surface[i] for i in range(len(terms))]
        keep = vocabulary_keep(terms, prep.total)
        dim = int(row["dimension"])
        old = self.store.load(db_id)
        have: dict[str, np.ndarray] = {}
        if old is not None and old[0].get("model_digest") == row["model_digest"] and old[0].get("template") == TEMPLATE \
                and old[0].get("version") == VOCAB_VERSION and old[2].shape[1] == dim:
            have = {t: old[2][j] for j, t in enumerate(old[1])}
        todo = [i for i in keep if terms[i] not in have]
        total = len(todo)
        vectors = np.zeros((len(keep), dim), dtype=np.float16)
        done = 0
        progress("embedding words", 0, max(total, 1), words=len(keep), reused=len(keep) - total)
        fresh: dict[str, np.ndarray] = {}
        for start in range(0, total, EMBED_SLICE):
            check()
            part = todo[start:start + EMBED_SLICE]
            raw = provider.embed_documents([TEMPLATE.format(word=surface[i]) for i in part])
            vecs = validate_and_normalize(raw, expected_rows=len(part), expected_dimension=dim)
            for i, v in zip(part, vecs, strict=True):
                fresh[terms[i]] = v
            done += len(part)
            progress("embedding words", done, total, words=len(keep), reused=len(keep) - total)
        for k, i in enumerate(keep):
            vectors[k] = fresh[terms[i]] if terms[i] in fresh else have[terms[i]]
        check()
        seconds = round(time.perf_counter() - t0, 1)
        meta = {"version": VOCAB_VERSION, "model": row["model"], "model_digest": row["model_digest"], "template": TEMPLATE,
                "fingerprint": prep.fingerprint, "words": len(keep), "dimension": dim, "built_at": now(), "seconds": seconds,
                "excluded_passages": int(prep.excluded.sum())}
        size = self.store.save(db_id, meta, [terms[i] for i in keep], vectors)
        with self._lock:
            for k in [k for k in self._vectors if k[0] == db_id]:
                del self._vectors[k]
        progress("complete", max(total, 1), max(total, 1), words=len(keep), reused=len(keep) - total)
        return {"db_id": db_id, "words": len(keep), "embedded": total, "reused": len(keep) - total, "bytes": size, "seconds": seconds}

    def vocabulary_vectors(self, prep: Prepared) -> np.ndarray | None:
        """Unit vectors for every term of `prep.corpus`, or None when the vocabulary is missing or out of date. Terms the
        cache does not hold (a word used only in a licence passage that is now kept, say) are zero rows."""
        row = self.embedding.get_db(prep.db_id)
        key = (prep.db_id, prep.fingerprint)
        with self._lock:
            hit = self._vectors.get(key)
            if hit is not None:
                self._vectors.move_to_end(key)
                return hit[1]
        loaded = self.store.load(prep.db_id)
        if loaded is None:
            return None
        meta, terms, vecs = loaded
        if meta.get("fingerprint") != prep.fingerprint or meta.get("model_digest") != row["model_digest"]:
            return None
        matrix = np.zeros((len(prep.corpus.terms), vecs.shape[1]), dtype=np.float32)
        pos = prep.term_pos
        for j, t in enumerate(terms):
            i = pos.get(t)
            if i is not None:
                matrix[i] = vecs[j]
        norms = np.linalg.norm(matrix, axis=1, keepdims=True)
        matrix = matrix / np.where(norms < 1e-9, 1.0, norms)
        with self._lock:
            self._vectors[key] = ({}, matrix)
            while len(self._vectors) > 1:
                self._vectors.popitem(last=False)
        return matrix

    def word_scores(self, db_id: str, rt: ResolvedTheme, words: list[str]) -> dict[str, float]:
        """Score any words (3C: the candidates of a swap) against a theme. Words in the vocabulary use its vectors; the
        others are embedded now, in one batch, the same way. A word that cannot be embedded is left out."""
        # The word counts of a big library take seconds to prepare and are only needed to find a word in the vocabulary cache:
        # with no vocabulary every word is embedded now (3C's first steered click must not wait for them).
        prep = self.prepared(db_id) if self.store.meta(db_id) is not None else None
        vecs = self.vocabulary_vectors(prep) if prep is not None else None
        out: dict[str, float] = {}
        missing: list[str] = []
        for w in words:
            t = prep.term_pos.get(_fold(w)) if prep is not None else None
            if vecs is not None and t is not None and float(np.abs(vecs[t]).sum()) > 0:
                out[w] = float(vecs[t] @ rt.direction.vector.astype(np.float32))
            else:
                missing.append(w)
        if missing:
            row = self.embedding.get_db(db_id)
            provider = self.embedding.provider(row["model"])
            for start in range(0, len(missing), EMBED_SLICE):
                part = missing[start:start + EMBED_SLICE]
                raw = provider.embed_documents([TEMPLATE.format(word=w) for w in part])
                v = validate_and_normalize(raw, expected_rows=len(part), expected_dimension=int(row["dimension"]))
                for w, s in zip(part, rt.score(v), strict=True):
                    out[w] = float(s)
        return out

    # ----- resolving a theme ------------------------------------------------------------------------------------
    def query_vector(self, db_id: str, text: str) -> np.ndarray:
        """`search_query:` embedding of a phrase (cached for the session)."""
        row = self.embedding.get_db(db_id)
        key = (row["model_digest"], text)
        with self._lock:
            hit = self._queries.get(key)
            if hit is not None:
                self._queries.move_to_end(key)
                return hit
        provider = self.embedding.provider(row["model"])
        if str(provider.model_identity()) != row["model_digest"]:
            raise err("model_identity_changed", "The embedding model build changed since this database was created.", 409)
        raw = np.asarray(provider.embed_query(text), dtype=np.float32)
        if raw.ndim != 1:
            raise err("invalid_embeddings", "The embedding model returned an invalid query vector.", 502)
        vec = validate_and_normalize([raw], expected_rows=1, expected_dimension=int(row["dimension"]))[0]
        with self._lock:
            self._queries[key] = vec
            while len(self._queries) > 512:
                self._queries.popitem(last=False)
        return vec

    def theme_from_payload(self, payload: dict, db_id: str) -> tuple[dict, str | None]:
        """(normalised spec, saved theme id) of a request that names a saved theme (`theme_id`) or gives one (`theme`)."""
        saved = payload.get("theme_id")
        if saved is not None:
            if not isinstance(saved, str):
                raise err("invalid_request", "theme_id must be a theme id.", 422, field="theme_id")
            t = self.get_theme(saved)
            if t["db_id"] != db_id:
                raise err("invalid_theme", "That theme belongs to another database.", 422, field="theme_id")
            return parse_spec(t["spec"]), saved
        if payload.get("theme") is None:
            raise err("invalid_request", "Give a theme or a theme_id.", 422, field="theme")
        return parse_spec(payload["theme"]), None

    def resolve(self, db_id: str, spec_raw: dict, prep: Prepared | None = None) -> ResolvedTheme:
        """Works out the vectors of a theme spec for one database."""
        spec = parse_spec(spec_raw)
        # Typed phrases against the default contrast need no passage counts: the library is only prepared when the anchor
        # or the contrast reads its passages (3C resolves a phrase theme on the first steered click, which must be quick).
        reads_passages = bool(spec["search"] is not None or spec["passage_ids"] or spec["contrast"]["mode"] == "library")
        prep = prep or (self.prepared(db_id) if reads_passages else None)
        index = prep.index if prep is not None else None
        P = index.matrix if index is not None else None
        parts = AnchorParts()
        info: dict[str, Any] = {"phrases": list(spec["phrases"]), "search": None, "passages": 0}
        if spec["phrases"]:
            parts.phrases = np.stack([self.query_vector(db_id, p) for p in spec["phrases"]]).astype(np.float64)
        rows: list[int] = []
        if spec["search"] is not None:
            q = self.query_vector(db_id, spec["search"]["text"])
            scores = P @ q
            scores = np.where(prep.ok, scores, -np.inf)
            top = min(spec["search"]["top"], int(prep.ok.sum()))
            order = np.argsort(-scores, kind="stable")[:top]
            rows += order.tolist()
            info["search"] = {"text": spec["search"]["text"], "top": spec["search"]["top"], "passages": len(order)}
        if spec["passage_ids"]:
            pos = {c: i for i, c in enumerate(index.chunk_ids)}
            unknown = [c for c in spec["passage_ids"] if c not in pos]
            if unknown:
                raise err("unknown_passage", "Some passages are not in this database.", 422, passage_ids=unknown[:20])
            rows += [pos[c] for c in spec["passage_ids"] if prep.ok[pos[c]]]
        rows = list(dict.fromkeys(rows))
        if rows:
            parts.passages = P[rows].astype(np.float64)
        info["passages"] = len(rows)
        if parts.items == 0:
            raise err("theme_needs_anchor", "Nothing is left to anchor this theme: its passages are licence or front-matter text.", 422)
        anchor = parts.anchor()
        contrast = self._contrast(db_id, spec["contrast"], prep)
        info["contrast"] = {"mode": spec["contrast"]["mode"], "label": CONTRAST_LABELS[spec["contrast"]["mode"]],
                            "phrases": list(CONTRAST_PHRASES) if spec["contrast"]["mode"] == "default" else spec["contrast"]["phrases"]}
        info["anchor_items"] = parts.items
        info["recommended_phrases"] = list(RECOMMENDED_PHRASES)
        direction = Direction.from_vectors(anchor, contrast)
        return ResolvedTheme(spec, direction, parts, direction.contrast, info)

    def _contrast(self, db_id: str, spec: dict, prep: Prepared) -> np.ndarray | None:
        mode = spec["mode"]
        if mode == "none":
            return None
        if mode == "library":
            return unit(prep.index.matrix[prep.ok].astype(np.float64).mean(axis=0))
        phrases = list(CONTRAST_PHRASES) if mode == "default" else spec["phrases"]
        return unit(np.stack([self.query_vector(db_id, p) for p in phrases]).astype(np.float64).mean(axis=0))


_APOS = "’"


def _fold(word: str):
    from . import vocab as vocab_mod  # noqa: PLC0415
    w = word.casefold().replace(_APOS, "'")
    if "'" in w:
        w = w.split("'", 1)[0]
    return vocab_mod.fold(w)
