"""Embedding databases: create / add / embed-changes jobs, vectors, chunks, map."""
from __future__ import annotations

import re
import shutil
import threading
from collections import OrderedDict
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from ..embeddings import max_passage_chars, supports_clustering, validate_and_normalize
from ..textsplit import split_spans
from ..errors import WispError
from .db import Database
from .extract import ChunkDraft, chunk_source, split_draft
from . import exclusions as exclusions_mod
from . import layout as layout_mod
from . import regions as regions_mod
from .jobs import JobRunner
from .library import Library
from .embedding_options import DEFAULT_OPTIONS, cluster_file, db_options, normalize_options  # noqa: F401
from .names import NameHider
from .util import (clean_description, clean_int, clean_name, clean_tags, dumps, err, loads, new_id, not_found, now,
                   reject_unknown)

EMBED_BATCH = 32
OLLAMA_ENDPOINT = "http://127.0.0.1:11434"
MAP_SEED = 1337


def normalize_chunking(value: Any) -> dict:
    if not isinstance(value, dict):
        raise err("invalid_request", 'chunking must be {"mode":"paragraph"} or {"mode":"sentences","size":N}.', 422, field="chunking")
    mode = value.get("mode")
    if mode == "paragraph" and set(value) == {"mode"}:
        return {"mode": "paragraph"}
    if mode == "sentences" and set(value) == {"mode", "size"}:
        return {"mode": "sentences", "size": clean_int(value["size"], "chunking.size", 1, 50)}
    raise err("invalid_request", 'chunking must be {"mode":"paragraph"} or {"mode":"sentences","size":N} with 1 ≤ N ≤ 50.', 422, field="chunking")


@dataclass
class DbIndex:
    db_id: str
    matrix: np.ndarray
    chunk_ids: list[str]
    source_ids: list[str]
    seq: np.ndarray
    global_seq: np.ndarray
    source_counts: dict[str, int]
    source_order: list[str]
    vector_batch: list[str] | None = None        # where each passage's vectors are (files `<batch>.npy`, and `<batch>.cluster.npy`)
    vector_row: list[int] | None = None


class Embedding:
    def __init__(self, db: Database, library: Library, embedders: dict[str, Any], extractor: Any) -> None:
        self.db = db
        self.library = library
        self.embedders = embedders
        self.extractor = extractor
        self.runner = JobRunner(db, self._handle_job, self._job_finished)
        self._index_cache: OrderedDict[tuple[str, int], DbIndex] = OrderedDict()
        # Layout jobs that ended badly this session (db id -> 'failed' | 'cancelled'): not retried until the
        # database changes or the map is asked for with layout=umap, so a failing fit cannot loop.
        self._layout_halted: dict[str, str] = {}      # keyed by `_halt_key`: the default arrangement by db id, "theme" by db id + ":theme"
        self._arranged: dict[tuple, tuple[DbIndex, np.ndarray]] = {}   # (db id, mode) -> (the index, the matrix a theme layout is fitted to)
        self._lock = threading.Lock()
        self._regions_lock = threading.Lock()

    # ----- models ----------------------------------------------------------
    def _tags_clean(self, value: Any) -> list[str]:
        return self.library.tag_registry.canon(clean_tags(value))

    def provider(self, model: str) -> Any:
        provider = self.embedders.get(model)
        if provider is None:
            raise err("model_not_configured", "Choose a configured local embedding model.", 422, model=model)
        return provider

    def models(self) -> dict:
        rows = []
        down = None   # every model is served by the same Ollama: once it does not answer, do not ask again (F24)
        for name, provider in self.embedders.items():
            row = {"name": name, "dimension": int(provider.dimension), "clustering": supports_clustering(provider)}
            if down is not None:
                row.update(digest=None, available=False, error=down)
                rows.append(row)
                continue
            try:
                row.update(digest=str(provider.model_identity()), available=True)
            except WispError as exc:
                row.update(digest=None, available=False, error=exc.as_detail())
                if exc.code == "ollama_unavailable":
                    down = row["error"]
            rows.append(row)
        healthy = any(r["available"] for r in rows)
        if healthy:
            message = "Ollama is running."
        else:
            first = next((r["error"]["message"] for r in rows if r.get("error")), "")
            message = first or "No embedding models are configured."
        return {"models": rows, "healthy": healthy, "health": {"ok": healthy, "endpoint": OLLAMA_ENDPOINT, "message": message}}

    # ----- database rows ---------------------------------------------------
    def get_db(self, db_id: str, *, include_deleted: bool = False):
        row = self.db.one("SELECT * FROM embedding_db WHERE id=?", (db_id,))
        if row is None or (row["deleted_at"] and not include_deleted):
            raise not_found("database", db_id)
        return row

    def db_dict(self, row) -> dict:
        db_id = row["id"]
        chunk_count = self.db.one("SELECT COUNT(*) AS n FROM chunk WHERE db_id=?", (db_id,))["n"]
        members = self.db.one("SELECT COUNT(*) AS n FROM db_member WHERE db_id=?", (db_id,))["n"]
        removed = pending = 0
        pending_ids: list[str] = []
        if row["kind"] == "collection":
            pending_ids = self.pending_members(row)
            pending = len(pending_ids)
            removed = self.db.one("SELECT COUNT(*) AS n FROM db_member WHERE db_id=? AND removed_from_collection=1", (db_id,))["n"]
        job = self.runner.latest_for(db_id, not_kind="layout")
        stale_passages = sum(1 for r in self.db.all(
            "SELECT m.exclusions_hash AS h, s.exclusions AS e FROM db_member m JOIN source_text s ON s.id=m.source_id "
            "WHERE m.db_id=? AND s.deleted_at IS NULL", (db_id,)) if exclusions_mod.fingerprint_of_stored(r["e"]) != r["h"])
        titles = [r["title"] for r in self.db.all(
            "SELECT s.title FROM db_member m JOIN source_text s ON s.id=m.source_id WHERE m.db_id=? ORDER BY m.embedded_at, s.rowid", (db_id,))]
        collection = self.db.one("SELECT name FROM collection WHERE id=?", (row["collection_id"],)) if row["collection_id"] else None
        return {"id": db_id, "title": row["title"], "description": row["description"], "tags": loads(row["tags"], []),
                "kind": row["kind"], "collection_id": row["collection_id"], "model": row["model"],
                "model_digest": row["model_digest"], "chunking": loads(row["chunking"]), "dimension": row["dimension"],
                "options": db_options(row),
                "pinned": bool(row["pinned"]), "sort_order": row["sort_order"], "created_at": row["created_at"],
                "deleted_at": row["deleted_at"], "member_count": members, "chunk_count": chunk_count,
                "out_of_date": pending > 0, "pending_members": pending, "removed_members": removed,
                "latest_job": job, "passages_out_of_date": stale_passages, "source_titles": titles, "collection_name": collection["name"] if collection else None}

    def list_dbs(self, q: str | None, tag: str | None) -> list[dict]:
        rows = self.db.all("SELECT * FROM embedding_db WHERE deleted_at IS NULL "
                           "ORDER BY pinned DESC, sort_order ASC, created_at DESC, rowid DESC")
        out = []
        for row in rows:
            item = self.db_dict(row)
            if q and q.casefold() not in (item["title"] + " " + item["description"]).casefold():
                continue
            if tag and tag.casefold() not in {t.casefold() for t in item["tags"]}:
                continue
            out.append(item)
        return out

    def pending_members(self, row) -> list[str]:
        active = self.library.active_member_ids(row["collection_id"])
        have = {r["source_id"] for r in self.db.all("SELECT source_id FROM db_member WHERE db_id=?", (row["id"],))}
        return [s for s in active if s not in have]

    def sync_removed_flags(self, collection_id: str) -> None:
        """Flag db_members whose source is no longer in the collection (frozen snapshot keeps them)."""
        active = set(self.library.active_member_ids(collection_id))
        for row in self.db.all("SELECT id FROM embedding_db WHERE collection_id=?", (collection_id,)):
            for member in self.db.all("SELECT source_id, removed_from_collection FROM db_member WHERE db_id=?", (row["id"],)):
                flag = int(member["source_id"] not in active)
                if flag != member["removed_from_collection"]:
                    self.db.run("UPDATE db_member SET removed_from_collection=? WHERE db_id=? AND source_id=?",
                                (flag, row["id"], member["source_id"]))

    # ----- create / add / embed-changes -------------------------------------
    def _usable_sources(self, source_ids: Any) -> list[str]:
        if not isinstance(source_ids, list) or not source_ids or any(not isinstance(s, str) for s in source_ids):
            raise err("invalid_request", "source_ids must be a non-empty list of source ids.", 422, field="source_ids")
        ids = list(dict.fromkeys(source_ids))
        for sid in ids:
            row = self.library.get_source(sid)
            if row["status"] == "missing":
                raise err("source_missing", "A selected source file is missing. Relink it first.", 409, source_id=sid)
        return ids

    def create(self, payload: dict) -> dict:
        reject_unknown(payload, {"title", "description", "tags", "model", "chunking", "source_ids", "collection_id", "options"})
        title = clean_name(payload.get("title"), "title")
        has_sources, has_collection = payload.get("source_ids") is not None, payload.get("collection_id") is not None
        if has_sources == has_collection:
            raise err("invalid_request", "Give either source_ids or collection_id, not both.", 422)
        model = payload.get("model")
        if not isinstance(model, str):
            raise err("invalid_request", "model is required.", 422, field="model")
        provider = self.provider(model)
        chunking = normalize_chunking(payload.get("chunking"))
        options = normalize_options(payload.get("options"))
        self._check_options(provider, model, options)
        digest = str(provider.model_identity())
        if has_sources:
            kind, collection_id, source_ids = "sources", None, self._usable_sources(payload["source_ids"])
        else:
            collection_id = payload["collection_id"]
            if not isinstance(collection_id, str):
                raise err("invalid_request", "collection_id must be an id.", 422)
            self.library.get_collection(collection_id)
            kind, source_ids = "collection", self.library.active_member_ids(collection_id)
            if not source_ids:
                raise err("empty_collection", "That collection has no sources to embed.", 409)
            self._usable_sources(source_ids)
        db_id = new_id("edb")
        with self.db.tx():
            self.db.run("INSERT INTO embedding_db(id,title,description,tags,kind,collection_id,model,model_digest,chunking,dimension,created_at,"
                        "options) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                        (db_id, title, clean_description(payload.get("description")), dumps(self._tags_clean(payload.get("tags"))),
                         kind, collection_id, model, digest, dumps(chunking), int(provider.dimension), now(), dumps(options)))
            job = self.runner.submit("create", db_id, {"source_ids": source_ids})
        return {"database": self.db_dict(self.get_db(db_id)), "job": job}

    def add_sources(self, db_id: str, payload: dict) -> dict:
        if any(k in payload for k in ("model", "chunking", "collection_id")):
            raise err("db_settings_fixed", "Adding to a database always uses its own model and chunking.", 422)
        reject_unknown(payload, {"source_ids"})
        row = self.get_db(db_id)
        if row["kind"] != "sources":
            raise err("collection_database_rejects_sources", "A collection database can only be extended through its collection.", 409)
        ids = self._usable_sources(payload.get("source_ids"))
        have = {r["source_id"] for r in self.db.all("SELECT source_id FROM db_member WHERE db_id=?", (db_id,))}
        dup = [s for s in ids if s in have]
        if dup:
            raise err("source_already_in_database", "Some sources are already in this database.", 409, source_ids=dup)
        self._ensure_idle(db_id)
        return {"database": self.db_dict(row), "job": self.runner.submit("add", db_id, {"source_ids": ids})}

    def embed_changes(self, db_id: str) -> dict:
        row = self.get_db(db_id)
        if row["kind"] != "collection":
            raise err("embed_changes_needs_collection", "Only a collection database can embed changes.", 409)
        with self.db.tx():
            self.sync_removed_flags(row["collection_id"])
        pending = self.pending_members(row)
        if not pending:
            raise err("database_up_to_date", "This database already contains every collection member.", 409)
        self._ensure_idle(db_id)
        self._usable_sources(pending)
        return {"database": self.db_dict(row), "job": self.runner.submit("embed_changes", db_id, {"source_ids": pending})}

    def _ensure_idle(self, db_id: str) -> None:
        job = self.runner.latest_for(db_id, not_kind="layout")
        if job and job["status"] in ("queued", "running"):
            raise err("database_busy", "This database is still embedding.", 409, job_id=job["id"])

    def patch(self, db_id: str, payload: dict) -> dict:
        reject_unknown(payload, {"title", "description", "tags", "pinned", "sort_order"})
        self.get_db(db_id)
        sets, params = [], []
        if "title" in payload:
            sets.append("title=?"); params.append(clean_name(payload["title"], "title"))
        if "description" in payload:
            sets.append("description=?"); params.append(clean_description(payload["description"]))
        if "tags" in payload:
            sets.append("tags=?"); params.append(dumps(self._tags_clean(payload["tags"])))
        if "pinned" in payload:
            if not isinstance(payload["pinned"], bool):
                raise err("invalid_request", "pinned must be true or false.", 422)
            sets.append("pinned=?"); params.append(int(payload["pinned"]))
        if "sort_order" in payload:
            sets.append("sort_order=?"); params.append(clean_int(payload["sort_order"], "sort_order", -1_000_000, 1_000_000))
        if sets:
            with self.db.tx():
                self.db.run(f"UPDATE embedding_db SET {','.join(sets)} WHERE id=?", (*params, db_id))
        return self.db_dict(self.get_db(db_id))

    # ----- job execution ---------------------------------------------------
    def _handle_job(self, job: dict, check, progress) -> None:
        if job["kind"] == "layout":
            return self._handle_layout(job, check, progress)
        if job["request"].get("rebuild") is not None:
            return self._handle_rebuild(job, check, progress)
        db_row = self.get_db(job["db_id"], include_deleted=True)
        source_ids = job["request"]["source_ids"]
        provider = self.provider(db_row["model"])
        if str(provider.model_identity()) != db_row["model_digest"]:
            raise err("model_identity_changed", "The embedding model build changed since this database was created.", 409)
        chunking = loads(db_row["chunking"])
        options = db_options(db_row)
        hider = NameHider(self.extractor) if options["hide_names"] else None
        total = len(source_ids)
        refresh = bool(job["request"].get("refresh"))
        progress("starting", 0, total)
        for position, source_id in enumerate(source_ids):
            check()
            if db_row["kind"] == "collection" and not refresh and source_id not in self.library.active_member_ids(db_row["collection_id"]):
                continue  # invariant 3: only current collection members
            source, extracted = self.library.verified_extraction(source_id)
            progress(f"{'updating' if refresh else 'embedding'} {source['title']}", position, total, source_id=source_id)
            exclusions = self.library.saved_exclusions(source_id)
            fingerprint = exclusions_mod.fingerprint(exclusions)
            drafts = chunk_source(extracted, chunking, self.extractor, max_passage_chars(provider), exclusions)
            if not drafts:
                raise err("nothing_left", f'Everything in "{source["title"]}" is left out. Keep some text, or leave the source out.', 409,
                          source_id=source_id)
            try:
                if refresh:
                    self._refresh_source(db_row, source, drafts, fingerprint, provider, check)
                    continue
                drafts, matrix = self._embed_drafts(provider, drafts, db_row["dimension"], check, hider)
                cluster = (self._embed_texts(provider, [d.text for d in drafts], db_row["dimension"], check, "clustering", hider)
                           if options["clustering"] else None)
            except WispError as exc:
                if exc.code == "job_cancelled":
                    raise
                raise WispError(exc.code, f'Embedding "{source["title"]}" failed: {exc.message}', status_code=exc.status_code,
                                context={**exc.context, "source_id": source_id, "source_title": source["title"]}) from exc
            check()
            self._commit_source(db_row, source, drafts, matrix, fingerprint, cluster)
        progress("complete", total, total)

    def _check_options(self, provider, model: str, options: dict) -> None:
        if options["clustering"] and not supports_clustering(provider):
            raise err("clustering_not_supported", f"{model} has no clustering instruction, so it cannot make the second set of vectors.",
                      422, model=model)

    @staticmethod
    def _readable(texts: list[str], hider: NameHider | None) -> list[str]:
        """What the embedder is given: the passages as written, or with names hidden."""
        return hider.hide(texts) if hider is not None else texts

    def _embed_texts(self, provider, texts: list[str], dimension: int, check, task: str, hider: NameHider | None = None) -> np.ndarray:
        """Vectors for texts, one row each, in batches. `task` is "document" (search) or "clustering" (the map and regions)."""
        embed = provider.embed_documents if task == "document" else provider.embed_clustering
        parts: list[np.ndarray] = []
        for start in range(0, len(texts), EMBED_BATCH):
            check()
            batch = texts[start:start + EMBED_BATCH]
            try:
                parts.append(validate_and_normalize(embed(self._readable(batch, hider)), expected_rows=len(batch), expected_dimension=dimension))
            except WispError as exc:
                if exc.code == "job_cancelled":
                    raise
                raise WispError(exc.code, f"{exc.message} (passages {start + 1} to {start + len(batch)} of {len(texts):,}, {task} vectors)",
                                status_code=exc.status_code, context={**exc.context, "task": task}) from exc
        matrix = np.concatenate(parts, axis=0) if parts else np.empty((0, dimension), dtype=np.float32)
        return np.ascontiguousarray(matrix, dtype=np.float32)

    def _embed_drafts(self, provider, drafts: list[ChunkDraft], dimension: int, check,
                      hider: NameHider | None = None) -> tuple[list[ChunkDraft], np.ndarray]:
        """Vectors for every draft. A passage the model refuses as too long is split at sentence boundaries and
        its parts embedded instead (never truncated); any other failure names the passage that hit it. With a `hider`
        the embedder reads the text with names hidden; the drafts keep their real text."""
        out: list[ChunkDraft] = []
        parts: list[np.ndarray] = []
        for start in range(0, len(drafts), EMBED_BATCH):
            check()
            batch = drafts[start:start + EMBED_BATCH]
            try:
                vectors = provider.embed_documents(self._readable([d.text for d in batch], hider))
                parts.append(validate_and_normalize(vectors, expected_rows=len(batch), expected_dimension=dimension))
                out.extend(batch)
            except WispError as exc:
                if exc.code not in ("embedding_input_too_long", "embedding_failed"):
                    raise
                for offset, draft in enumerate(batch):
                    check()
                    try:
                        done, matrix = self._embed_halving(provider, draft, dimension, hider)
                    except WispError as inner:
                        raise WispError(inner.code, f"{inner.message} (passage {start + offset + 1} of {len(drafts):,}, "
                                                    f"{len(draft.text):,} characters)", status_code=inner.status_code,
                                        context={**inner.context, "passage": start + offset + 1,
                                                 "passage_characters": len(draft.text)}) from inner
                    out.extend(done)
                    parts.append(matrix)
        matrix = np.concatenate(parts, axis=0) if parts else np.empty((0, dimension), dtype=np.float32)
        return out, np.ascontiguousarray(matrix, dtype=np.float32)

    def _embed_halving(self, provider, draft: ChunkDraft, dimension: int,
                       hider: NameHider | None = None) -> tuple[list[ChunkDraft], np.ndarray]:
        try:
            vectors = provider.embed_documents(self._readable([draft.text], hider))
            return [draft], validate_and_normalize(vectors, expected_rows=1, expected_dimension=dimension)
        except WispError as exc:
            if exc.code != "embedding_input_too_long" or len(draft.text) < 200:
                raise
            spans = split_spans(draft.text, (len(draft.text) + 1) // 2)
            if len(spans) < 2:
                raise
        out: list[ChunkDraft] = []
        parts: list[np.ndarray] = []
        for piece in split_draft(draft, spans):
            done, matrix = self._embed_halving(provider, piece, dimension, hider)
            out.extend(done)
            parts.append(matrix)
        return out, np.concatenate(parts, axis=0)

    def _write_vectors(self, db_id: str, batch_id: str, matrix: np.ndarray, cluster: np.ndarray | None) -> list[Path]:
        """Writes a batch: `<batch>.npy` and, when there is a clustering set, `<batch>.cluster.npy` (same rows). Each file
        is written under a temporary name and renamed, so a crash leaves no half-written file a database could use."""
        directory = self.db.root / "vectors" / db_id
        directory.mkdir(parents=True, exist_ok=True)
        made: list[Path] = []
        try:
            for final, data in ((directory / f"{batch_id}.npy", matrix), (cluster_file(directory, batch_id), cluster)):
                if data is None:
                    continue
                temp = directory / f".{final.name}.tmp.npy"
                np.save(temp, data)
                temp.replace(final)
                made.append(final)
        except BaseException:
            for path in made:
                path.unlink(missing_ok=True)
            raise
        return made

    def _commit_source(self, db_row, source, drafts, matrix: np.ndarray, fingerprint: str = "",
                       cluster: np.ndarray | None = None) -> None:
        db_id = db_row["id"]
        batch_id = new_id("bat")
        files = self._write_vectors(db_id, batch_id, matrix, cluster)
        snapshot = dumps({"title": source["title"], "authors": loads(source["authors"], []),
                          "tags": loads(source["tags"], []), "metadata": loads(source["metadata"], {})})
        try:
            with self.db.tx():
                if self.db.one("SELECT 1 FROM db_member WHERE db_id=? AND source_id=?", (db_id, source["id"])):
                    raise err("source_already_in_database", "That source is already embedded here.", 409)
                base = self.db.one("SELECT COALESCE(MAX(global_seq),-1)+1 AS n FROM chunk WHERE db_id=?", (db_id,))["n"]
                self.db.many(
                    "INSERT INTO chunk(id,db_id,source_id,seq,global_seq,text,char_start,char_end,page_start,page_end,"
                    "section_label,vector_batch,vector_row,source_snapshot) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    [(new_id("chk"), db_id, source["id"], i, base + i, d.text, d.char_start, d.char_end, d.page_start,
                      d.page_end, d.section_label, batch_id, i, snapshot) for i, d in enumerate(drafts)])
                self.db.run("INSERT INTO db_member(db_id,source_id,source_sha256_at_embed,chunk_count,embedded_at,removed_from_collection,"
                            "exclusions_hash) VALUES(?,?,?,?,?,0,?)",
                            (db_id, source["id"], source["sha256"], len(drafts), now(), fingerprint))
        except BaseException:
            for path in files:
                path.unlink(missing_ok=True)
            raise

    # ----- changing what a source leaves out, for a database that already exists ---------------------------------------
    def _plan_refresh(self, db_row, source_id: str) -> dict:
        """The passages this source would now make in this database, and which existing passages stay as they are (same
        text, so the same vector), which are new and which go."""
        source, extracted = self.library.verified_extraction(source_id)
        provider = self.provider(db_row["model"])
        exclusions = self.library.saved_exclusions(source_id)
        drafts = chunk_source(extracted, loads(db_row["chunking"]), self.extractor, max_passage_chars(provider), exclusions)
        existing = self.db.all("SELECT * FROM chunk WHERE db_id=? AND source_id=? ORDER BY seq", (db_row["id"], source_id))
        pool: dict[str, list] = {}
        for row in existing:
            pool.setdefault(row["text"], []).append(row)
        matched = [(pool[d.text].pop(0) if pool.get(d.text) else None) for d in drafts]
        removed = [row for rows in pool.values() for row in rows]
        return {"source": source, "drafts": drafts, "matched": matched, "removed": removed,
                "fingerprint": exclusions_mod.fingerprint(exclusions)}

    def _groups_using(self, chunk_ids: list[str]) -> list[str]:
        """Names of the saved groups (trashed ones too: they keep their passages until deleted for good) that hold any of these passages."""
        names: dict[str, str] = {}
        for start in range(0, len(chunk_ids), 500):
            batch = chunk_ids[start:start + 500]
            marks = ",".join("?" * len(batch))
            for r in self.db.all(f"SELECT DISTINCT g.id, g.name, g.deleted_at FROM group_member m JOIN paragraph_group g ON g.id=m.group_id "
                                 f"WHERE m.chunk_id IN ({marks})", batch):
                names[r["id"]] = r["name"] + (" (in Trash)" if r["deleted_at"] else "")
        return sorted(names.values())

    def passage_changes(self, db_id: str) -> dict:
        """Sources of this database whose saved exclusions changed since their passages were made, and what would change."""
        row = self.get_db(db_id)
        out = []
        for member in self.db.all("SELECT m.source_id, m.exclusions_hash, s.title FROM db_member m JOIN source_text s ON s.id=m.source_id "
                                  "WHERE m.db_id=? AND s.deleted_at IS NULL ORDER BY m.embedded_at, s.rowid", (db_id,)):
            current = self.library.exclusions_fingerprint(member["source_id"])
            if current == member["exclusions_hash"]:
                continue
            item = {"source_id": member["source_id"], "title": member["title"], "kept": 0, "added": 0, "removed": 0,
                    "blocked_by_groups": [], "error": None}
            try:
                plan = self._plan_refresh(row, member["source_id"])
                item.update(kept=sum(1 for m in plan["matched"] if m is not None),
                            added=sum(1 for m in plan["matched"] if m is None), removed=len(plan["removed"]),
                            blocked_by_groups=self._groups_using([r["id"] for r in plan["removed"]]))
            except WispError as exc:
                item["error"] = exc.as_detail()
            out.append(item)
        return {"db_id": db_id, "up_to_date": not out, "sources": out}

    def refresh_passages(self, db_id: str, payload: dict) -> dict:
        """Starts a job that brings this database's passages in line with the saved exclusions. Only passages whose text
        changed are embedded again; the rest keep their vectors."""
        reject_unknown(payload, {"source_ids"})
        row = self.get_db(db_id)
        changes = self.passage_changes(db_id)
        wanted = payload.get("source_ids")
        if wanted is not None and (not isinstance(wanted, list) or any(not isinstance(x, str) for x in wanted)):
            raise err("invalid_request", "source_ids must be a list of source ids.", 422, field="source_ids")
        todo = [c for c in changes["sources"] if wanted is None or c["source_id"] in wanted]
        if not todo:
            raise err("passages_up_to_date", "This database already matches what the sources leave out.", 409)
        for c in todo:
            if c["error"]:
                raise WispError(c["error"]["code"], c["error"]["message"], status_code=409, context={"source_id": c["source_id"]})
            if c["blocked_by_groups"]:
                raise err("passages_in_use", f'"{c["title"]}" has passages that saved groups use: ' + ", ".join(c["blocked_by_groups"])
                          + ". Delete those groups first, or keep the passages.", 409, source_id=c["source_id"],
                          groups=c["blocked_by_groups"])
        self._ensure_idle(db_id)
        self._usable_sources([c["source_id"] for c in todo])
        return {"database": self.db_dict(row),
                "job": self.runner.submit("embed_changes", db_id, {"source_ids": [c["source_id"] for c in todo], "refresh": True})}

    def _refresh_source(self, db_row, source, drafts: list[ChunkDraft], fingerprint: str, provider, check) -> None:
        db_id, source_id = db_row["id"], source["id"]
        plan = self._plan_refresh(db_row, source_id)
        if self._groups_using([r["id"] for r in plan["removed"]]):
            raise err("passages_in_use", "Saved groups use passages that would be left out.", 409, source_id=source_id)
        fresh = [d for d, m in zip(plan["drafts"], plan["matched"], strict=True) if m is None]
        options = db_options(db_row)
        hider = NameHider(self.extractor) if options["hide_names"] else None
        embedded, matrix = (self._embed_drafts(provider, fresh, db_row["dimension"], check, hider)
                            if fresh else ([], np.empty((0, db_row["dimension"]), dtype=np.float32)))
        cluster = (self._embed_texts(provider, [d.text for d in embedded], db_row["dimension"], check, "clustering", hider)
                   if options["clustering"] and embedded else None)
        check()
        final: list[tuple[ChunkDraft, Any, int | None]] = [(d, m, None) for d, m in zip(plan["drafts"], plan["matched"], strict=True) if m is not None]
        final += [(d, None, i) for i, d in enumerate(embedded)]
        final.sort(key=lambda item: (item[0].char_start, item[0].char_end))
        batch_id = new_id("bat")
        written = self._write_vectors(db_id, batch_id, matrix, cluster) if len(embedded) else []
        snapshot = dumps({"title": source["title"], "authors": loads(source["authors"], []), "tags": loads(source["tags"], []),
                          "metadata": loads(source["metadata"], {})})
        try:
            with self.db.tx():
                order = [r["source_id"] for r in self.db.all("SELECT source_id FROM chunk WHERE db_id=? GROUP BY source_id "
                                                             "ORDER BY MIN(global_seq)", (db_id,))]
                if source_id not in order:
                    order.append(source_id)
                for r in plan["removed"]:
                    self.db.run("DELETE FROM chunk WHERE id=?", (r["id"],))
                self.db.run("UPDATE chunk SET global_seq = global_seq + 2000000000 WHERE db_id=?", (db_id,))
                for seq, (d, existing, vrow) in enumerate(final):
                    if existing is not None:
                        self.db.run("UPDATE chunk SET seq=?, char_start=?, char_end=?, page_start=?, page_end=?, section_label=? WHERE id=?",
                                    (seq, d.char_start, d.char_end, d.page_start, d.page_end, d.section_label, existing["id"]))
                    else:
                        self.db.run("INSERT INTO chunk(id,db_id,source_id,seq,global_seq,text,char_start,char_end,page_start,page_end,"
                                    "section_label,vector_batch,vector_row,source_snapshot) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                                    (new_id("chk"), db_id, source_id, seq, 3000000000 + seq, d.text, d.char_start, d.char_end,
                                     d.page_start, d.page_end, d.section_label, batch_id, vrow, snapshot))
                number = 0
                for sid in order:
                    for r in self.db.all("SELECT id FROM chunk WHERE db_id=? AND source_id=? ORDER BY seq", (db_id, sid)):
                        self.db.run("UPDATE chunk SET global_seq=? WHERE id=?", (number, r["id"]))
                        number += 1
                self.db.run("UPDATE db_member SET chunk_count=?, exclusions_hash=? WHERE db_id=? AND source_id=?",
                            (len(final), fingerprint, db_id, source_id))
        except BaseException:
            for path in written:
                path.unlink(missing_ok=True)
            raise
        self._invalidate(db_id)

    # ----- rebuild with other options (3D) -------------------------------------------------------------------------------
    def rebuild(self, db_id: str, payload: dict) -> dict:
        """Starts a job that gives this database other build options (hide names, the clustering set). The passages
        and their ids stay exactly as they are, so saved groups keep working; only vectors change. What can be reused
        is: the search vectors when only clustering changes (and nothing at all when clustering is only switched off)."""
        reject_unknown(payload, {"options"})
        row = self.get_db(db_id)
        wanted = normalize_options(payload.get("options"))
        if wanted == db_options(row):
            raise err("options_unchanged", "This database is already built with these options.", 409)
        self._check_options(self.provider(row["model"]), row["model"], wanted)
        self._ensure_idle(db_id)
        if self.db.one("SELECT 1 FROM chunk WHERE db_id=? LIMIT 1", (db_id,)) is None:
            raise err("database_empty", "This database has no embedded chunks yet.", 409)
        sources = [r["source_id"] for r in self.db.all("SELECT source_id FROM chunk WHERE db_id=? GROUP BY source_id ORDER BY MIN(global_seq)", (db_id,))]
        # (no source file is read: a rebuild works from the passages the database already has)
        return {"database": self.db_dict(row), "job": self.runner.submit("embed_changes", db_id, {"source_ids": sources, "rebuild": wanted})}

    def _handle_rebuild(self, job: dict, check, progress) -> None:
        """Re-embeds a database's existing passages under new options. Everything is written beside the old vectors first;
        one transaction then points the passages at it (chunk rows are updated, never replaced) and the old files go. A
        failure or cancel leaves the database exactly as it was."""
        db_id = job["db_id"]
        row = self.get_db(db_id)
        provider = self.provider(row["model"])
        if str(provider.model_identity()) != row["model_digest"]:
            raise err("model_identity_changed", "The embedding model build changed since this database was created.", 409)
        wanted = normalize_options(job["request"]["rebuild"])
        old = db_options(row)
        self._check_options(provider, row["model"], wanted)
        hider = NameHider(self.extractor) if wanted["hide_names"] else None
        names_changed = wanted["hide_names"] != old["hide_names"]
        new_cluster = wanted["clustering"] and (names_changed or not old["clustering"])
        dim = row["dimension"]
        sources = job["request"]["source_ids"]
        directory = self.db.root / "vectors" / db_id
        old_batches = {r["vector_batch"] for r in self.db.all("SELECT DISTINCT vector_batch FROM chunk WHERE db_id=?", (db_id,))}
        plans: list[tuple[list[str], str]] = []
        written: list[Path] = []
        total = len(sources)
        progress("starting", 0, total, rebuild=wanted)
        try:
            if names_changed or new_cluster:                       # otherwise the clustering set is only being dropped
                for position, source_id in enumerate(sources):
                    check()
                    title = self.db.one("SELECT title FROM source_text WHERE id=?", (source_id,))["title"]
                    progress(f"embedding {title}", position, total, source_id=source_id, rebuild=wanted)
                    chunks = self.db.all("SELECT id, text, vector_batch, vector_row FROM chunk WHERE db_id=? AND source_id=? ORDER BY seq",
                                         (db_id, source_id))
                    places = [(c["vector_batch"], c["vector_row"]) for c in chunks]
                    texts = [c["text"] for c in chunks]
                    try:
                        doc = (self._embed_texts(provider, texts, dim, check, "document", hider) if names_changed
                               else self._gather_rows(db_id, places, dim, ""))
                        cluster = (self._embed_texts(provider, texts, dim, check, "clustering", hider) if new_cluster
                                   else None)
                    except WispError as exc:
                        if exc.code == "job_cancelled":
                            raise
                        raise WispError(exc.code, f'Embedding "{title}" failed: {exc.message}', status_code=exc.status_code,
                                        context={**exc.context, "source_id": source_id, "source_title": title}) from exc
                    check()
                    batch_id = new_id("bat")
                    written += self._write_vectors(db_id, batch_id, doc, cluster)
                    plans.append(([c["id"] for c in chunks], batch_id))
            check()
            with self.db.tx():
                for ids, batch_id in plans:
                    self.db.many("UPDATE chunk SET vector_batch=?, vector_row=? WHERE id=?", [(batch_id, i, cid) for i, cid in enumerate(ids)])
                self.db.run("UPDATE embedding_db SET options=? WHERE id=?", (dumps(wanted), db_id))
        except BaseException:
            for path in written:
                path.unlink(missing_ok=True)
            raise
        self._invalidate(db_id)
        for batch in old_batches:                                   # nothing refers to these any more
            if plans:
                (directory / f"{batch}.npy").unlink(missing_ok=True)
            cluster_file(directory, batch).unlink(missing_ok=True)
        progress("complete", total, total, rebuild=wanted)

    def _invalidate(self, db_id: str) -> None:
        """The passages of a database changed in place: forget what was worked out from the old ones."""
        with self._lock:
            for key in [k for k in self._index_cache if k[0] == db_id]:
                del self._index_cache[key]
        with self._lock:
            for key in [k for k in self._arranged if k[0] == db_id]:
                del self._arranged[key]
        shutil.rmtree(self.db.root / "projections" / db_id, ignore_errors=True)
        for key in [k for k in self._layout_halted if k == db_id or k.startswith(f"{db_id}:")]:
            self._layout_halted.pop(key, None)

    def _job_finished(self, job: dict) -> None:
        """A finished embedding job queues the layout; a cancelled/failed create job that embedded nothing leaves no database behind."""
        if job["kind"] == "layout":
            mode = self._job_mode(job["id"])
            if job["status"] in ("failed", "cancelled"):
                self._layout_halted[self._halt_key(job["db_id"], mode)] = job["status"]
            return
        if job["status"] == "completed":
            for m in layout_mod.MODES:
                self._layout_halted.pop(self._halt_key(job["db_id"], m), None)
            self.submit_layout(job["db_id"])
            return
        if job["kind"] != "create":
            return
        db_id = job["db_id"]
        if self.db.one("SELECT 1 FROM db_member WHERE db_id=?", (db_id,)) is None:
            with self.db.tx():
                self.db.run("DELETE FROM embedding_db WHERE id=?", (db_id,))
            shutil.rmtree(self.db.root / "vectors" / db_id, ignore_errors=True)

    # ----- similarity layout ----------------------------------------------------
    def _layout_cache(self, row, index: DbIndex, mode: str = layout_mod.DEFAULT_MODE) -> layout_mod.LayoutCache:
        safe = re.sub(r"[^A-Za-z0-9._-]", "_", row["model"])
        directory = self.db.root / "projections" / row["id"]
        vectors = "clustering" if db_options(row)["clustering"] else "document"
        return layout_mod.LayoutCache(directory, len(index.chunk_ids), safe, layout_mod.chunk_hash(index.chunk_ids), mode, vectors=vectors)

    def _job_mode(self, job_id: str) -> str:
        row = self.db.one("SELECT request FROM embed_job WHERE id=?", (job_id,))
        mode = loads(row["request"], {}).get("mode") if row else None
        return mode if mode in layout_mod.MODES else layout_mod.DEFAULT_MODE

    @staticmethod
    def _halt_key(db_id: str, mode: str) -> str:
        return db_id if mode == layout_mod.DEFAULT_MODE else f"{db_id}:{mode}"

    def _check_grouping(self, index: DbIndex, grouping: str) -> str:
        """The arrangement to use: "theme" needs at least two sources (with one, the mean of the source is the mean of everything)."""
        layout_mod.check_mode(grouping)
        if grouping == "theme" and len(index.source_counts) < layout_mod.MIN_THEME_SOURCES:
            raise err("theme_needs_sources", "Group by theme needs at least two sources: with one, there is no book flavour to set aside.",
                      409, sources=len(index.source_counts))
        return grouping

    def _base_matrix(self, index: DbIndex) -> np.ndarray:
        """The vectors the map and regions are arranged from: the clustering set when the database has one, else the
        search vectors. Searches never use this: they rank by `index.matrix`."""
        if not db_options(self.get_db(index.db_id))["clustering"]:
            return index.matrix
        key = (index.db_id, "@clustering")
        with self._lock:
            held = self._arranged.get(key)
        if held is not None and held[0] is index:
            return held[1]
        matrix = self._gather(index, ".cluster")
        self._hold(key, index, matrix)
        return matrix

    def cluster_matrix(self, index: DbIndex) -> np.ndarray:
        """The clustering vectors of a database built with them (rows in map order), for the project archive."""
        return self._gather(index, ".cluster")

    def _hold(self, key: tuple, index: DbIndex, matrix: np.ndarray) -> None:
        with self._lock:
            self._arranged[key] = (index, matrix)
            while len(self._arranged) > 4:
                self._arranged.pop(next(iter(self._arranged)))

    def _arranged_matrix(self, index: DbIndex, mode: str) -> np.ndarray:
        """What the layout of `mode` is fitted to: the base vectors, or (theme) the base vectors with each source's mean set aside."""
        if mode == layout_mod.DEFAULT_MODE:
            return self._base_matrix(index)
        key = (index.db_id, mode)
        with self._lock:
            held = self._arranged.get(key)
        if held is not None and held[0] is index:           # the same loaded index: nothing changed under it
            return held[1]
        matrix = layout_mod.theme_matrix(self._base_matrix(index), index.source_ids)
        self._hold(key, index, matrix)
        return matrix

    def submit_layout(self, db_id: str, mode: str = layout_mod.DEFAULT_MODE) -> dict | None:
        """Queues a layout job (for one arrangement) unless the database is too small or one is already waiting. Never raises."""
        try:
            with self._lock:
                row = self.db.one("SELECT deleted_at FROM embedding_db WHERE id=?", (db_id,))
                count = self.db.one("SELECT COUNT(*) AS n FROM chunk WHERE db_id=?", (db_id,))["n"]
                if row is None or row["deleted_at"] or count < layout_mod.MIN_PASSAGES:
                    return None
                active = self.runner.latest_for(db_id, kind="layout", active_only=True, mode=mode)
                if active:
                    return active
                self._layout_halted.pop(self._halt_key(db_id, mode), None)
                return self.runner.submit("layout", db_id, {} if mode == layout_mod.DEFAULT_MODE else {"mode": mode})
        except Exception:
            return None

    def _handle_layout(self, job: dict, check, progress) -> None:
        db_id = job["db_id"]
        mode = (job.get("request") or {}).get("mode", layout_mod.DEFAULT_MODE)
        row = self.get_db(db_id)
        index = self.index(db_id)
        self._check_grouping(index, mode)
        cache = self._layout_cache(row, index, mode)
        build_regions = lambda c2, c3: self._compute_regions(db_id, index, c2, c3, check, cache.pagerank())  # noqa: E731
        if mode != layout_mod.DEFAULT_MODE:                       # the progress note names the arrangement
            plain = progress
            progress = lambda stage, done, total, **extra: plain(stage, done, total, mode=mode, **extra)  # noqa: E731
        if cache.valid():
            if cache.load_regions() is None:                       # a layout from before regions existed
                progress(layout_mod.REGIONS_STAGE[0], layout_mod.REGIONS_STAGE[1], 100)
                with self._regions_lock:
                    cache.save_regions(build_regions(cache.load(2), cache.load(3)))
            progress("complete", 100, 100)
            return
        layout_mod.build(self._arranged_matrix(index, mode), cache, check=check, progress=progress, regions=build_regions)

    def _compute_regions(self, db_id: str, index: DbIndex, coords2: np.ndarray, coords3: np.ndarray,
                         check=lambda: None, pagerank: np.ndarray | None = None) -> dict:
        texts = [r["text"] for r in self.db.all("SELECT text FROM chunk WHERE db_id=? ORDER BY global_seq", (db_id,))]
        if len(texts) != len(index.chunk_ids):
            raise err("regions_stale", "The passages changed while the regions were computed.", 409)
        titles = {r["source_id"]: loads(r["source_snapshot"], {}).get("title", "") for r in self.db.all(
            "SELECT source_id, source_snapshot FROM chunk WHERE db_id=? AND global_seq IN "
            "(SELECT MIN(global_seq) FROM chunk WHERE db_id=? GROUP BY source_id)", (db_id, db_id))}
        return regions_mod.build(coords2, coords3, texts, index.chunk_ids, index.source_ids, titles, check=check,
                                 pagerank=pagerank)

    def regions(self, db_id: str, grouping: str = layout_mod.DEFAULT_MODE) -> dict:
        """Regions, outlines and labels for the Overview (of one arrangement). `status`: ready | computing | failed | unavailable."""
        row = self.get_db(db_id)
        index = self.index(db_id)
        count = len(index.chunk_ids)
        self._check_grouping(index, grouping)
        cache = self._layout_cache(row, index, grouping)
        status, job_id = self._layout_state(db_id, cache, count, "auto")
        out: dict[str, Any] = {"db_id": db_id, "chunk_count": count, "grouping": grouping, "status": status, "job_id": job_id,
                               "grid": None, "levels": [], "regions": [], "point_region": [], "point_region_coarse": [],
                               "points2d": []}
        if status != "ready":
            return out
        payload = cache.load_regions()
        if payload is None:
            active = self.runner.latest_for(db_id, kind="layout", active_only=True, mode=grouping)
            if active:                                              # the job's last stage writes them
                return {**out, "status": "computing", "job_id": active["id"]}
            if self._layout_halted.get(self._halt_key(db_id, grouping)) == "failed":
                return {**out, "status": "failed"}
            with self._regions_lock:
                payload = cache.load_regions()
                if payload is None:
                    try:
                        payload = self._compute_regions(db_id, index, cache.load(2), cache.load(3), pagerank=cache.pagerank())
                        cache.save_regions(payload)
                    except Exception:
                        return {**out, "status": "failed"}
        # The 2D positions the contours and the Overview's dots share (flat x, y per passage, map order).
        points2d = np.round(cache.load(2).astype(np.float64), 3).ravel().tolist()
        return {**out, "points2d": points2d,
                **{k: payload[k] for k in ("grid", "levels", "regions", "point_region", "point_region_coarse")}}

    def bridges(self, db_id: str, level: str, between: list[int] | None = None, grouping: str = layout_mod.DEFAULT_MODE) -> dict:
        """Bridge fields per passage in index order (graph.bridge_scores, or graph.pair_scores for two regions)."""
        from . import graph as graph_mod  # noqa: PLC0415
        found = self.regions(db_id, grouping)
        if found["status"] != "ready":
            raise err("regions_unavailable", "The regions are not ready yet.", 409, regions_status=found["status"])
        assignment = np.asarray(found["point_region" if level == "fine" else "point_region_coarse"])
        if between is not None:
            known = {r["id"] for r in found["regions"] if r["level"] == level}
            if any(r not in known for r in between):
                raise err("unknown_region", "That region no longer exists. Open the Overview again.", 422)
        row, index = self.get_db(db_id), self.index(db_id)
        nn_idx = self._layout_cache(row, index, grouping).load_graph()[0]
        if between is not None:
            return graph_mod.pair_scores(nn_idx, assignment, between[0], between[1])
        return graph_mod.bridge_scores(nn_idx, assignment)

    def _layout_state(self, db_id: str, cache: layout_mod.LayoutCache, count: int, request: str) -> tuple[str, str | None]:
        """(status, job id) for the map: ready | computing | failed | unavailable. `request` is auto | umap | pca."""
        if count < layout_mod.MIN_PASSAGES:
            return "unavailable", None
        if cache.valid():
            return "ready", None
        mode = cache.mode
        active = self.runner.latest_for(db_id, kind="layout", active_only=True, mode=mode)
        if active:
            return "computing", active["id"]
        if request == "umap":
            self._layout_halted.pop(self._halt_key(db_id, mode), None)
        halted = self._layout_halted.get(self._halt_key(db_id, mode))
        if halted:
            return ("failed" if halted == "failed" else "unavailable"), None
        if request == "pca":
            return "unavailable", None
        job = self.submit_layout(db_id, mode)
        return ("computing", job["id"]) if job else ("unavailable", None)

    # ----- chunks ------------------------------------------------------------
    def chunk_dict(self, row, *, full: bool = False) -> dict:
        out = {"id": row["id"], "db_id": row["db_id"], "source_id": row["source_id"], "seq": row["seq"],
               "global_seq": row["global_seq"], "text": row["text"], "char_start": row["char_start"],
               "char_end": row["char_end"], "page_start": row["page_start"], "page_end": row["page_end"],
               "section_label": row["section_label"]}
        if full:
            out["source_snapshot"] = loads(row["source_snapshot"], {})
            out["vector_batch"], out["vector_row"] = row["vector_batch"], row["vector_row"]
        return out

    def list_chunks(self, db_id: str, offset: int, limit: int) -> dict:
        self.get_db(db_id)
        total = self.db.one("SELECT COUNT(*) AS n FROM chunk WHERE db_id=?", (db_id,))["n"]
        rows = self.db.all("SELECT * FROM chunk WHERE db_id=? ORDER BY global_seq LIMIT ? OFFSET ?", (db_id, limit, offset))
        return {"db_id": db_id, "total": total, "offset": offset, "limit": limit,
                "chunks": [self.chunk_dict(r) for r in rows]}

    def get_chunk(self, chunk_id: str) -> dict:
        row = self.db.one("SELECT * FROM chunk WHERE id=?", (chunk_id,))
        if row is None:
            raise not_found("chunk", chunk_id)
        out = self.chunk_dict(row, full=True)
        prev = self.db.one("SELECT id FROM chunk WHERE db_id=? AND source_id=? AND seq=?", (row["db_id"], row["source_id"], row["seq"] - 1))
        nxt = self.db.one("SELECT id FROM chunk WHERE db_id=? AND source_id=? AND seq=?", (row["db_id"], row["source_id"], row["seq"] + 1))
        gprev = self.db.one("SELECT id FROM chunk WHERE db_id=? AND global_seq=?", (row["db_id"], row["global_seq"] - 1))
        gnext = self.db.one("SELECT id FROM chunk WHERE db_id=? AND global_seq=?", (row["db_id"], row["global_seq"] + 1))
        out["neighbours"] = {"previous_id": prev["id"] if prev else None, "next_id": nxt["id"] if nxt else None,
                             "global_previous_id": gprev["id"] if gprev else None,
                             "global_next_id": gnext["id"] if gnext else None}
        return out

    # ----- vectors -----------------------------------------------------------
    def _gather_rows(self, db_id: str, places: list[tuple[str, int]], dimension: int, suffix: str) -> np.ndarray:
        """The vectors at (batch, row) places, in that order. `suffix` "" is the search set, ".cluster" the clustering set."""
        matrix = np.empty((len(places), dimension), dtype=np.float32)
        by_batch: dict[str, tuple[list[int], list[int]]] = {}
        for position, (batch, vrow) in enumerate(places):
            slots = by_batch.setdefault(batch, ([], []))
            slots[0].append(position)
            slots[1].append(vrow)
        for batch, (positions, vrows) in by_batch.items():
            path = self.db.root / "vectors" / db_id / f"{batch}{suffix}.npy"
            if not path.is_file():
                raise err("vectors_missing", "A vector file for this database is missing.", 409, batch=batch)
            matrix[positions] = np.load(path)[vrows]
        return matrix

    def _gather(self, index: DbIndex, suffix: str) -> np.ndarray:
        return self._gather_rows(index.db_id, list(zip(index.vector_batch or [], index.vector_row or [], strict=True)),
                                 index.matrix.shape[1], suffix)

    def index(self, db_id: str) -> DbIndex:
        row = self.get_db(db_id)
        count = self.db.one("SELECT COUNT(*) AS n FROM chunk WHERE db_id=?", (db_id,))["n"]
        if count == 0:
            raise err("database_empty", "This database has no embedded chunks yet.", 409)
        key = (db_id, count)
        with self._lock:
            cached = self._index_cache.get(key)
            if cached is not None:
                self._index_cache.move_to_end(key)
                return cached
        rows = self.db.all("SELECT id, source_id, seq, global_seq, vector_batch, vector_row FROM chunk WHERE db_id=? ORDER BY global_seq", (db_id,))
        matrix = self._gather_rows(db_id, [(r["vector_batch"], r["vector_row"]) for r in rows], row["dimension"], "")
        counts: dict[str, int] = {}
        order: list[str] = []
        for r in rows:
            if r["source_id"] not in counts:
                order.append(r["source_id"])
            counts[r["source_id"]] = counts.get(r["source_id"], 0) + 1
        index = DbIndex(db_id, matrix, [r["id"] for r in rows], [r["source_id"] for r in rows],
                        np.array([r["seq"] for r in rows]), np.array([r["global_seq"] for r in rows]), counts, order,
                        [r["vector_batch"] for r in rows], [int(r["vector_row"]) for r in rows])
        with self._lock:
            self._index_cache[key] = index
            while len(self._index_cache) > 3:
                self._index_cache.popitem(last=False)
        return index

    # ----- map ---------------------------------------------------------------
    def map(self, db_id: str, edges: bool = True, layout: str = "auto", grouping: str = layout_mod.DEFAULT_MODE) -> dict:
        """The 3D map. `layout`: auto / umap show the similarity layout once it is ready (PCA until then); pca forces PCA.
        `grouping`: "source" (the default: the stored vectors are laid out) or "theme" (each source's own mean is set aside first)."""
        from ..exploration import full_projection

        if layout not in ("auto", "umap", "pca"):
            raise err("invalid_request", "layout must be auto, umap or pca.", 422, field="layout")
        row = self.get_db(db_id)
        index = self.index(db_id)
        count = len(index.chunk_ids)
        self._check_grouping(index, grouping)
        matrix = self._arranged_matrix(index, grouping)
        safe = re.sub(r"[^A-Za-z0-9._-]", "_", row["model"])
        directory = self.db.root / "projections" / db_id
        directory.mkdir(parents=True, exist_ok=True)
        tag = "" if grouping == layout_mod.DEFAULT_MODE else f"-{layout_mod.chunk_hash(index.chunk_ids)}.{grouping}"
        coord_path, knn_path = directory / f"{count}-{safe}{tag}.npy", directory / f"{count}-{safe}{tag}.knn.npy"
        cached = False
        coords = None
        if coord_path.is_file():
            loaded = np.load(coord_path)
            if loaded.shape == (count, 3):
                coords, cached = loaded, True
        if coords is None:
            result = full_projection(matrix, index.chunk_ids, seed=MAP_SEED, cache_key=f"{db_id}:{count}:{grouping}")
            coords = np.asarray(result["coordinates"], dtype=np.float32)
            np.save(coord_path, coords)
        cache = self._layout_cache(row, index, grouping)
        status, job_id = self._layout_state(db_id, cache, count, layout)
        used = "pca"
        if layout != "pca" and status == "ready":
            coords, used, cached = cache.load(3), "umap", True
        points = [{"chunk_id": index.chunk_ids[i], "x": float(coords[i, 0]), "y": float(coords[i, 1]),
                   "z": float(coords[i, 2]), "source_id": index.source_ids[i], "seq": int(index.seq[i])}
                  for i in range(count)]
        out = {"db_id": db_id, "chunk_count": count, "model": row["model"], "cached": cached, "points": points,
               "layout": used, "layout_status": status, "layout_job_id": job_id, "grouping": grouping}
        if edges:
            if knn_path.is_file() and (loaded := np.load(knn_path)).ndim == 2 and loaded.shape[1] == 2:
                pairs = loaded
            else:
                pairs = knn_edges(matrix, 3)
                np.save(knn_path, pairs)
            out["edges"] = pairs.tolist()
            out["k"] = 3
        return out


def knn_edges(matrix: np.ndarray, k: int) -> np.ndarray:
    """Undirected, de-duplicated k-nearest-neighbour index pairs by exact cosine (rows are unit).

    Each block of rows is multiplied against all rows and only the k best of every row are picked out (a partition, not
    a full sort of 20,000 similarities per row: 18 s down to about 2 s at 18,000 passages)."""
    n = len(matrix)
    if n < 2:
        return np.empty((0, 2), dtype=np.int64)
    k = min(k, n - 1)
    found: list[np.ndarray] = []
    block = 1024
    for start in range(0, n, block):
        sims = matrix[start:start + block] @ matrix.T
        rows = np.arange(sims.shape[0])
        sims[rows, start + rows] = -np.inf
        top = np.argpartition(sims, n - k, axis=1)[:, n - k:]
        a = np.repeat(start + rows, k)
        b = top.ravel().astype(np.int64)
        found.append(np.stack([np.minimum(a, b), np.maximum(a, b)], axis=1))
    return np.unique(np.concatenate(found), axis=0).astype(np.int64).reshape(-1, 2)
