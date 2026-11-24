"""Shared helpers for the 3P theme-words prototype (read-only on the private sample copy; not wired into the app).

- load_library(): passages, source titles and the stored vectors of the "All eras" database, read with sqlite + numpy.
- Embedder: nomic-embed-text through Ollama's HTTP /api/embed, with a disk cache so reruns are cheap.
- the engine's own tokenizer (wisp_slice.v2.vocab) and keyness code (wisp_slice.v2.keywords.keyness) are imported
  directly, so word lists here are the ones the app's Distinctive words / region labels would produce.
"""
from __future__ import annotations

import hashlib
import json
import os
import sqlite3
import sys
import time
import urllib.request
from pathlib import Path

import numpy as np

ENGINE = Path(__file__).resolve().parents[2]            # .../spikes/rapid_epub_slice/engine
if str(ENGINE) not in sys.path:
    sys.path.insert(0, str(ENGINE))

BUILDS = Path(os.environ.get("SPECULATE_BUILDS", r"F:\Files and Projects\Godot Projects\Speculate-builds"))
DATA = Path(os.environ.get("SPECULATE_3P_DATA", BUILDS / "sample-3p" / "data-speculate-v2"))
CACHE = Path(os.environ.get("SPECULATE_3P_CACHE", BUILDS / "tmp" / "3p-cache"))
OLLAMA = "http://127.0.0.1:11434"
MODEL = "nomic-embed-text"
DOC, QRY = "search_document: ", "search_query: "
ALL_ERAS = "edb_01M7WS9Y6EFA1Y36VP61THCPX2"
CACHE.mkdir(parents=True, exist_ok=True)


def _readonly_db() -> sqlite3.Connection:
    # immutable read of the private copy; never the live data folder
    assert "sample-3p" in str(DATA), "refusing to open anything but the private sample copy"
    return sqlite3.connect(f"file:{(DATA / 'speculate.sqlite').as_posix()}?mode=ro", uri=True)


class Library:
    def __init__(self, db_id: str = ALL_ERAS) -> None:
        c = _readonly_db()
        rows = c.execute("SELECT id, source_id, seq, global_seq, text, vector_batch, vector_row FROM chunk "
                         "WHERE db_id=? ORDER BY global_seq", (db_id,)).fetchall()
        self.chunk_ids = [r[0] for r in rows]
        self.source_ids = [r[1] for r in rows]
        self.seq = np.array([r[2] for r in rows])
        self.texts = [r[4] for r in rows]
        self.titles = {r[0]: r[1] for r in c.execute("SELECT id, title FROM source_text")}
        self.authors = {r[0]: json.loads(r[1]) for r in c.execute("SELECT id, authors FROM source_text")}
        self.poems = c.execute("SELECT id, title, original_text FROM editable_text").fetchall()
        c.close()
        dim = 768
        self.matrix = np.empty((len(rows), dim), dtype=np.float32)
        by_batch: dict[str, tuple[list[int], list[int]]] = {}
        for pos, r in enumerate(rows):
            slots = by_batch.setdefault(r[5], ([], []))
            slots[0].append(pos)
            slots[1].append(r[6])
        for batch, (positions, vrows) in by_batch.items():
            self.matrix[positions] = np.load(DATA / "vectors" / db_id / f"{batch}.npy")[vrows]
        self.source_order = list(dict.fromkeys(self.source_ids))
        self.row_of = {cid: i for i, cid in enumerate(self.chunk_ids)}

    def title_of_row(self, i: int) -> str:
        return self.titles[self.source_ids[i]]

    def rows_of_title(self, title_start: str) -> np.ndarray:
        sid = [s for s in self.source_order if self.titles[s].lower().startswith(title_start.lower())]
        assert len(sid) == 1, (title_start, sid)
        return np.flatnonzero(np.array(self.source_ids) == sid[0])


def _l2(m: np.ndarray) -> np.ndarray:
    n = np.linalg.norm(m, axis=-1, keepdims=True)
    return m / np.maximum(n, 1e-12)


class Embedder:
    """nomic-embed-text over HTTP with an on-disk cache keyed by (prefix, text). Vectors are L2-normalised like the engine's."""

    def __init__(self, batch: int = 128) -> None:
        self.batch = batch
        self.path = CACHE / "embed_cache.sqlite"
        self.db = sqlite3.connect(self.path, timeout=300)
        self.db.execute("CREATE TABLE IF NOT EXISTS e (k TEXT PRIMARY KEY, v BLOB)")
        self.seconds = 0.0
        self.calls = 0
        self.computed = 0

    @staticmethod
    def key(prefix: str, text: str) -> str:
        return hashlib.sha1((prefix + "\x00" + text).encode("utf-8")).hexdigest()

    def _post(self, inputs: list[str]) -> np.ndarray:
        body = json.dumps({"model": MODEL, "input": inputs, "truncate": False}).encode()
        req = urllib.request.Request(OLLAMA + "/api/embed", data=body, headers={"Content-Type": "application/json"})
        last = None
        for attempt in range(6):            # Ollama's runner occasionally restarts between big batches: retry
            try:
                with urllib.request.urlopen(req, timeout=600) as r:
                    return np.asarray(json.loads(r.read())["embeddings"], dtype=np.float32)
            except Exception as exc:        # noqa: BLE001
                last = exc
                time.sleep(2 + 3 * attempt)
        raise RuntimeError(f"embedding failed after retries: {last}")

    def embed(self, texts: list[str], prefix: str = DOC, progress: bool = False) -> np.ndarray:
        keys = [self.key(prefix, t) for t in texts]
        have: dict[str, np.ndarray] = {}
        uniq = list(dict.fromkeys(keys))
        for i in range(0, len(uniq), 500):
            part = uniq[i:i + 500]
            q = "SELECT k, v FROM e WHERE k IN (%s)" % ",".join("?" * len(part))
            for k, v in self.db.execute(q, part):
                have[k] = np.frombuffer(v, dtype=np.float32)
        todo = {}
        for k, t in zip(keys, texts):
            if k not in have and k not in todo:
                todo[k] = t
        items = list(todo.items())
        for i in range(0, len(items), self.batch):
            chunk = items[i:i + self.batch]
            t0 = time.perf_counter()
            vecs = _l2(self._post([prefix + t for _, t in chunk]))
            self.seconds += time.perf_counter() - t0
            self.calls += 1
            self.computed += len(chunk)
            self.db.executemany("INSERT OR REPLACE INTO e VALUES (?,?)",
                                [(k, vecs[j].astype(np.float32).tobytes()) for j, (k, _) in enumerate(chunk)])
            for j, (k, _) in enumerate(chunk):
                have[k] = vecs[j]
            if (i // self.batch) % 20 == 0:
                self.db.commit()
                if progress:
                    print(f"  embedded {i + len(chunk)}/{len(items)}  ({self.seconds:.0f}s)", flush=True)
        self.db.commit()
        if not texts:
            return np.empty((0, 768), dtype=np.float32)
        return np.stack([have[k] for k in keys])


def rbo(a: list, b: list, p: float = 0.9) -> float:
    """Rank-biased overlap (Webber et al. 2010), truncated at the shorter list, extrapolated-free (a lower bound)."""
    depth = min(len(a), len(b))
    seen_a, seen_b, score = set(), set(), 0.0
    for d in range(1, depth + 1):
        seen_a.add(a[d - 1]); seen_b.add(b[d - 1])
        score += (p ** (d - 1)) * len(seen_a & seen_b) / d
    return (1 - p) * score


def jaccard(a, b) -> float:
    a, b = set(a), set(b)
    return len(a & b) / max(len(a | b), 1)


def table(rows: list[list], header: list[str]) -> str:
    out = ["| " + " | ".join(header) + " |", "|" + "|".join("---" for _ in header) + "|"]
    for r in rows:
        out.append("| " + " | ".join(str(x).replace("|", "/") for x in r) + " |")
    return "\n".join(out)
