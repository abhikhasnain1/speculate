"""Saved labels (R11 1.6, package 3B): a direction in the database's search vectors learned from examples.

A label is a set of passages the person ticked as examples ("like these"), optionally a set of counter-examples ("not
these"), and optionally a seed: a book tag or source field whose books stand for the label ("planetary romance"). It is
stored per database (`saved_label`, migration 10) as passage ids; nothing else is kept, so a label always follows the
passages as they are now.

The score of a passage is its dot product with the label's direction:

    direction = mean(unit vectors of the examples) - mean(unit vectors of the counter-examples)
    score(p)  = unit_vector(p) . direction / |direction|

(just the mean of the examples when there are no counter-examples). The 3P prototype found this as good as logistic
regression up to about 100 examples per side, and it is explainable and instant to update. Every passage is scored; the
number shown is its **percentile within the database**, a ranking, not a probability. Licence and front-matter passages
are left out of the examples and of the scores (their score and percentile are null).

THE SEAM for the theme-words (3A) and theme-steered swaps (3C) packages: `Labels.direction(label_id)` returns the label's
unit direction as a float32 vector in the space of the database's *search* vectors (the same vectors a typed query
searches), or raises. `direction_of(matrix, like_rows, unlike_rows)` is the pure maths. A caller that needs the vector of
a label for a different embedding of the same passages (3D's clustering vectors) should take `Labels.example_ids(label_id)`
and average its own vectors the same way; the label itself is always computed from the search vectors.
"""
from __future__ import annotations

import re
import threading
from collections import OrderedDict
from typing import Any

import numpy as np

from . import cleanup
from .facets import build_facets
from .util import (clean_description, clean_name, dumps, err, loads, new_id, not_found, now, reject_unknown,
                   require_object)

MAX_EXAMPLES = 1000          # per side, explicit passages
MAX_LABELS = 200             # per database
TOP_N = 10
FEW, MANY = 5, 25            # examples per side: under FEW the ranking is rough, from MANY it is steadier (3P, section 10)

_BOILERPLATE = re.compile(r"\ball rights reserved\b|\bisbn\b|©", re.IGNORECASE)


def is_boilerplate(text: str) -> bool:
    """Licence, front matter and publisher text: not the book, so never an example and never scored."""
    return bool(cleanup._GUTENBERG_START.search(text) or cleanup._GUTENBERG_END.search(text)
                or (cleanup._GUTENBERG_WORDS.search(text) and cleanup._GUTENBERG_TOPIC.search(text))
                or _BOILERPLATE.search(text))


# ----------------------------------------------------------------------------------------------- the maths
def unit_rows(matrix: np.ndarray) -> np.ndarray:
    m = matrix.astype(np.float64)
    norms = np.linalg.norm(m, axis=1, keepdims=True)
    return m / np.where(norms < 1e-12, 1.0, norms)


def direction_of(units: np.ndarray, like_rows: np.ndarray, unlike_rows: np.ndarray) -> np.ndarray | None:
    """The unit direction of a label from the row numbers of its examples and counter-examples (rows of unit vectors).
    None when the examples cancel each other out (or there are none)."""
    if len(like_rows) == 0:
        return None
    d = units[like_rows].mean(axis=0)
    if len(unlike_rows):
        d = d - units[unlike_rows].mean(axis=0)
    norm = float(np.linalg.norm(d))
    return d / norm if norm > 1e-9 else None


def percentiles(scores: np.ndarray) -> np.ndarray:
    """0 to 100 for every finite score (rank among the finite ones; ties share an average rank); NaN stays NaN."""
    out = np.full(len(scores), np.nan)
    ok = np.flatnonzero(np.isfinite(scores))
    n = len(ok)
    if n == 0:
        return out
    order = np.argsort(scores[ok], kind="stable")
    ranks = np.empty(n, dtype=np.float64)
    ranks[order] = np.arange(n)
    sorted_scores = scores[ok][order]
    # average the rank of equal scores
    start = 0
    while start < n:
        end = start
        while end + 1 < n and sorted_scores[end + 1] == sorted_scores[start]:
            end += 1
        if end > start:
            ranks[order[start:end + 1]] = (start + end) / 2
        start = end + 1
    out[ok] = ranks / max(n - 1, 1) * 100.0
    return out


def confidence(like: int, unlike: int, seed: dict | None) -> dict:
    """How sure the label is, from the examples it has (not a measurement of this label: a statement of what the
    prototype measured for labels with that many examples)."""
    notes: list[str] = []
    seeded = bool(seed)
    if seeded:
        what = seed.get("label") or seed.get("value") or "this value"
        notes.append(f"Started from the books tagged “{what}”. A tag describes the book, not every passage, "
                     "so most passages in those books will score low.")
    if seeded:
        level = "book"
    elif like < FEW:
        level = "few"
        notes.insert(0, f"Only {like} example{'s' if like != 1 else ''}: the ranking is rough. "
                        f"Five or more on each side gives a steadier one.")
    elif like < MANY:
        level = "some"
        notes.insert(0, "A fair ranking of passages like the examples. More examples steady it.")
    else:
        level = "many"
        notes.insert(0, "A steady ranking of passages like the examples. It is still a ranking, not a yes or no.")
    if unlike == 0:
        notes.append("Add some “not these” passages: counter-examples separated the passages best in testing.")
    return {"level": level, "notes": notes}


# ----------------------------------------------------------------------------------------------- the service
class Labels:
    def __init__(self, service: Any) -> None:
        self.service = service
        self.db = service.db
        self._boiler: OrderedDict[int, tuple[Any, np.ndarray]] = OrderedDict()
        self._units: OrderedDict[int, tuple[Any, np.ndarray]] = OrderedDict()
        self._lock = threading.Lock()

    # ----- rows
    def _row(self, label_id: Any):
        row = self.db.one("SELECT * FROM saved_label WHERE id=?", (label_id,)) if isinstance(label_id, str) else None
        if row is None:
            raise not_found("label", str(label_id))
        return row

    def _db_row(self, db_id: Any):
        if not isinstance(db_id, str):
            raise err("invalid_request", "db_id is required.", 422, field="db_id")
        row = self.db.one("SELECT * FROM embedding_db WHERE id=? AND deleted_at IS NULL", (db_id,))
        if row is None:
            raise not_found("database", db_id)
        return row

    @staticmethod
    def _seed_of(row) -> dict | None:
        return loads(row["seed"], None)

    def summary(self, row, *, ids: bool = False) -> dict:
        like, unlike = loads(row["like_ids"], []), loads(row["unlike_ids"], [])
        seed = self._seed_of(row)
        out = {"id": row["id"], "db_id": row["db_id"], "name": row["name"], "description": row["description"],
               "like_count": len(like), "unlike_count": len(unlike),
               "seed": None if seed is None else {k: seed[k] for k in ("field", "field_label", "value", "label", "others_as_counter",
                                                                       "like_source_count", "unlike_source_count") if k in seed},
               "created_at": row["created_at"], "updated_at": row["updated_at"]}
        if ids:
            out["like"], out["unlike"] = like, unlike
        return out

    # ----- validation
    @staticmethod
    def _id_list(value: Any, field: str) -> list[str]:
        if value is None:
            return []
        if (not isinstance(value, list) or len(value) > MAX_EXAMPLES
                or any(not isinstance(x, str) or not x or len(x) > 100 for x in value)):
            raise err("invalid_request", f"{field} must be a list of up to {MAX_EXAMPLES} passage ids.", 422, field=field)
        return list(dict.fromkeys(value))

    def _check_ids(self, db_id: str, ids: list[str]) -> None:
        for i in range(0, len(ids), 500):
            part = ids[i:i + 500]
            found = {r["id"] for r in self.db.all(f"SELECT id FROM chunk WHERE db_id=? AND id IN ({','.join('?' * len(part))})",
                                                  (db_id, *part))}
            missing = [x for x in part if x not in found]
            if missing:
                raise err("unknown_passage", "Some passages are not in this database.", 422, passage_ids=missing)

    def _seed(self, db_id: str, raw: Any) -> dict | None:
        """A book tag or source field as the seed of a label: resolved to the database's sources now and kept."""
        if raw is None:
            return None
        spec = require_object(raw)
        reject_unknown(spec, {"field", "value", "others_as_counter"})
        field, value = spec.get("field"), spec.get("value")
        if not isinstance(field, str) or not isinstance(value, str) or not field or not value:
            raise err("invalid_seed", "A seed needs a source field and one of its values.", 422)
        others = spec.get("others_as_counter", True)
        if not isinstance(others, bool):
            raise err("invalid_seed", "others_as_counter must be true or false.", 422)
        facets = build_facets(self.db, db_id)
        f = next((x for x in facets["fields"] if x["key"] == field), None)
        v = next((x for x in f["values"] if x["value"] == value and x["role"] == "value"), None) if f else None
        if f is None or v is None:
            raise err("invalid_seed", "No source in this database has that value.", 422, field=field, value=value)
        like = list(v["source_ids"])
        every = [s["id"] for s in facets["sources"]]
        unlike = [s for s in every if s not in set(like)] if others else []
        return {"field": field, "field_label": f["label"], "value": value, "label": v["label"], "others_as_counter": others,
                "like_sources": like, "unlike_sources": unlike, "like_source_count": len(like), "unlike_source_count": len(unlike)}

    # ----- create, list, read, edit, delete
    def create(self, db_id: str, payload: dict) -> dict:
        reject_unknown(payload, {"name", "description", "like", "unlike", "seed"})
        self._db_row(db_id)
        name = clean_name(payload.get("name"))
        like, unlike = self._id_list(payload.get("like"), "like"), self._id_list(payload.get("unlike"), "unlike")
        seed = self._seed(db_id, payload.get("seed"))
        if not like and not seed:
            raise err("no_examples", "Pick at least one passage that is like the label, or start it from a book tag.", 422)
        unlike = [x for x in unlike if x not in set(like)]
        self._check_ids(db_id, like + unlike)
        self._unique_name(db_id, name)
        count = self.db.one("SELECT COUNT(*) AS n FROM saved_label WHERE db_id=?", (db_id,))["n"]
        if count >= MAX_LABELS:
            raise err("too_many_labels", f"A database can keep {MAX_LABELS} labels.", 409)
        label_id, stamp = new_id("lbl"), now()
        with self.db.tx():
            self.db.run("INSERT INTO saved_label(id,db_id,name,description,like_ids,unlike_ids,seed,created_at,updated_at) "
                        "VALUES(?,?,?,?,?,?,?,?,?)",
                        (label_id, db_id, name, clean_description(payload.get("description")), dumps(like), dumps(unlike),
                         dumps(seed) if seed else None, stamp, stamp))
        return self.summary(self._row(label_id), ids=True)

    def _unique_name(self, db_id: str, name: str, ignore: str | None = None) -> None:
        for r in self.db.all("SELECT id, name FROM saved_label WHERE db_id=?", (db_id,)):
            if r["id"] != ignore and r["name"].casefold() == name.casefold():
                raise err("label_name_taken", "This database already has a label with that name.", 409, name=name)

    def list(self, db_id: str) -> list[dict]:
        self._db_row(db_id)
        return [self.summary(r) for r in self.db.all("SELECT * FROM saved_label WHERE db_id=? ORDER BY created_at, rowid", (db_id,))]

    def get(self, label_id: str) -> dict:
        return self.summary(self._row(label_id), ids=True)

    def patch(self, label_id: str, payload: dict) -> dict:
        reject_unknown(payload, {"name", "description", "like", "unlike", "seed"})
        row = self._row(label_id)
        sets: dict[str, Any] = {}
        if "name" in payload:
            sets["name"] = clean_name(payload["name"])
            self._unique_name(row["db_id"], sets["name"], ignore=label_id)
        if "description" in payload:
            sets["description"] = clean_description(payload["description"])
        cur_like, cur_unlike = loads(row["like_ids"], []), loads(row["unlike_ids"], [])
        like = self._id_list(payload["like"], "like") if "like" in payload else cur_like
        unlike = self._id_list(payload["unlike"], "unlike") if "unlike" in payload else cur_unlike
        if "unlike" in payload and "like" not in payload:
            like = [x for x in like if x not in set(unlike)]      # what was just sent wins
        else:
            unlike = [x for x in unlike if x not in set(like)]
        seed = self._seed(row["db_id"], payload["seed"]) if "seed" in payload else self._seed_of(row)
        if "like" in payload or "unlike" in payload:
            self._check_ids(row["db_id"], [x for x in (like + unlike) if x not in set(cur_like + cur_unlike)])
            sets["like_ids"], sets["unlike_ids"] = dumps(like), dumps(unlike)
        if "seed" in payload:
            sets["seed"] = dumps(seed) if seed else None
        if not like and not seed:
            raise err("no_examples", "A label needs at least one passage that is like it, or a book tag to start from.", 422)
        if sets:
            sets["updated_at"] = now()
            with self.db.tx():
                self.db.run(f"UPDATE saved_label SET {','.join(k + '=?' for k in sets)} WHERE id=?", (*sets.values(), label_id))
        return self.summary(self._row(label_id), ids=True)

    def delete(self, label_id: str) -> dict:
        self._row(label_id)
        with self.db.tx():
            self.db.run("DELETE FROM saved_label WHERE id=?", (label_id,))
        return {"kind": "label", "id": label_id, "deleted": True}

    # ----- scoring
    def _cached(self, store: OrderedDict, index: Any, build) -> np.ndarray:
        key = id(index)
        with self._lock:
            hit = store.get(key)
            if hit is not None and hit[0] is index:
                store.move_to_end(key)
                return hit[1]
        value = build()
        with self._lock:
            store[key] = (index, value)        # holds the index, so its id cannot be reused while cached
            while len(store) > 2:
                store.popitem(last=False)
        return value

    def _units_of(self, index) -> np.ndarray:
        return self._cached(self._units, index, lambda: unit_rows(index.matrix))

    def _boilerplate(self, index) -> np.ndarray:
        def build() -> np.ndarray:
            by_id = {r["id"]: is_boilerplate(r["text"]) for r in self.db.all("SELECT id, text FROM chunk WHERE db_id=?", (index.db_id,))}
            return np.array([by_id.get(c, False) for c in index.chunk_ids], dtype=bool)
        return self._cached(self._boiler, index, build)

    def resolve(self, row, index) -> dict:
        """The rows of the index a label stands on: explicit examples, then the passages of its seed's books. Passages that
        are gone from the database, and licence passages, are counted and left out."""
        position = {cid: i for i, cid in enumerate(index.chunk_ids)}
        boiler = self._boilerplate(index)
        like_ids, unlike_ids = loads(row["like_ids"], []), loads(row["unlike_ids"], [])
        gone = [c for c in (*like_ids, *unlike_ids) if c not in position]
        explicit_like = np.array([position[c] for c in like_ids if c in position], dtype=int)
        explicit_unlike = np.array([position[c] for c in unlike_ids if c in position], dtype=int)
        skipped = int(boiler[explicit_like].sum() + boiler[explicit_unlike].sum()) if len(explicit_like) + len(explicit_unlike) else 0
        explicit_like, explicit_unlike = explicit_like[~boiler[explicit_like]], explicit_unlike[~boiler[explicit_unlike]]
        like, unlike = explicit_like, explicit_unlike
        seed = self._seed_of(row)
        seed_like = seed_unlike = 0
        if seed:
            sources = np.array(index.source_ids)
            from_like = np.flatnonzero(np.isin(sources, seed.get("like_sources", [])) & ~boiler)
            from_unlike = np.flatnonzero(np.isin(sources, seed.get("unlike_sources", [])) & ~boiler)
            seed_like, seed_unlike = len(from_like), len(from_unlike)
            like = np.union1d(like, from_like)
            unlike = np.setdiff1d(np.union1d(unlike, from_unlike), like)       # a ticked example is never also a counter-example
        return {"like": like.astype(int), "unlike": unlike.astype(int), "explicit_like": explicit_like,
                "explicit_unlike": explicit_unlike, "gone": len(gone), "boilerplate": skipped,
                "seed_like": seed_like, "seed_unlike": seed_unlike, "seed": seed}

    def _scored(self, label_id: str):
        row = self._row(label_id)
        index = self.service.embedding.index(row["db_id"])
        res = self.resolve(row, index)
        units = self._units_of(index)
        d = direction_of(units, res["like"], res["unlike"])
        if d is None:
            raise err("undefined_label", "These examples cancel each other out, or none of them can be used. "
                                         "Choose different passages.", 422)
        return row, index, res, units, d

    def direction(self, label_id: str) -> np.ndarray:
        """THE SEAM: the label's unit direction (float32) in the database's search vectors. See the module notes."""
        return self._scored(label_id)[4].astype(np.float32)

    def example_ids(self, label_id: str) -> dict[str, list[str]]:
        """The passage ids the label stands on, as {"like": [...], "unlike": [...]}: explicit examples plus the passages of its seed's books."""
        row = self._row(label_id)
        index = self.service.embedding.index(row["db_id"])
        res = self.resolve(row, index)
        return {"like": [index.chunk_ids[i] for i in res["like"]], "unlike": [index.chunk_ids[i] for i in res["unlike"]]}

    def scores(self, label_id: str, top: int = TOP_N) -> dict:
        row, index, res, units, d = self._scored(label_id)
        boiler = self._boilerplate(index)
        raw = units @ d
        raw[boiler] = np.nan
        pct = percentiles(raw)
        listed = np.ones(len(raw), dtype=bool)
        listed[boiler] = False
        listed[np.concatenate([res["explicit_like"], res["explicit_unlike"]]).astype(int)] = False   # ticked passages are not shown back to the person
        ok = np.flatnonzero(listed & np.isfinite(raw))
        order = ok[np.argsort(-raw[ok], kind="stable")]
        top_rows, bottom_rows = order[:top], order[::-1][:top]
        shown = {int(i): None for i in (*top_rows, *bottom_rows)}
        texts = self._passages([index.chunk_ids[i] for i in shown])

        def entry(i: int) -> dict:
            cid = index.chunk_ids[i]
            return {"chunk_id": cid, "source_id": index.source_ids[i], "source_title": texts[cid]["source_title"],
                    "text": texts[cid]["text"], "score": round(float(raw[i]), 6), "percentile": round(float(pct[i]), 1)}

        n_like, n_unlike = len(res["explicit_like"]), len(res["explicit_unlike"])
        return {"label_id": label_id, "db_id": row["db_id"], "model": self.service.embedding.get_db(row["db_id"])["model"],
                "passage_count": int(len(raw)), "scored_count": int(np.isfinite(raw).sum()),
                "counts": {"like": n_like, "unlike": n_unlike, "seed_like_passages": res["seed_like"],
                           "seed_unlike_passages": res["seed_unlike"], "gone": res["gone"], "licence": res["boilerplate"],
                           "used_like": int(len(res["like"])), "used_unlike": int(len(res["unlike"]))},
                "confidence": confidence(n_like, n_unlike, res["seed"]),
                "percentile": [None if not np.isfinite(p) else round(float(p), 1) for p in pct],
                "top": [entry(int(i)) for i in top_rows], "bottom": [entry(int(i)) for i in bottom_rows]}

    def _passages(self, ids: list[str]) -> dict[str, dict]:
        out: dict[str, dict] = {}
        for i in range(0, len(ids), 500):
            part = ids[i:i + 500]
            for r in self.db.all(f"SELECT id, text, source_snapshot FROM chunk WHERE id IN ({','.join('?' * len(part))})", part):
                out[r["id"]] = {"text": r["text"], "source_title": loads(r["source_snapshot"], {}).get("title", "")}
        return out

    # ----- project archives (see archive.py and archive_import.py)
    def records(self, db_id: str) -> list[dict]:
        """Every label of a database as plain records for an archive: examples by passage id."""
        return [label_record(r) for r in self.db.all("SELECT * FROM saved_label WHERE db_id=? ORDER BY created_at, rowid", (db_id,))]


def label_record(r) -> dict:
    """A label row as the plain record an archive holds."""
    return {"id": r["id"], "db_id": r["db_id"], "name": r["name"], "description": r["description"],
            "like": loads(r["like_ids"], []), "unlike": loads(r["unlike_ids"], []), "seed": loads(r["seed"], None),
            "created_at": r["created_at"], "updated_at": r["updated_at"]}


def labels_of(service: Any) -> Labels:
    """The label service of an engine (made on first use)."""
    cached = getattr(service, "_labels", None)
    if cached is None:
        cached = service._labels = Labels(service)
    return cached
