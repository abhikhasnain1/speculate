"""Immutable forward-only query → NLP candidate → human selection evidence.

Kept in an additive, lazy database. Legacy selections never borrow the latest
probe. UI occurrence IDs belong to the poem, not to source vector rows.
"""
from __future__ import annotations

from contextlib import contextmanager
from copy import deepcopy
from datetime import datetime, timezone
import hashlib
import json
import re
import sqlite3
import uuid

from .errors import WispError
from .storage import CacheStore

_ID = re.compile(r"^retrieval-[0-9a-f]{32}$")
MAX_TRAIL_BYTES = 8 * 1024 * 1024


class RetrievalHistory:
    def __init__(self, root):
        self.root = CacheStore(root).root

    @contextmanager
    def _connection(self):
        self.root.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(self.root / "retrievals.sqlite3", timeout=30)
        try:
            version = connection.execute("PRAGMA user_version").fetchone()[0]
            if version not in (0, 1):
                raise WispError("retrieval_version", "This retrieval history needs a compatible engine.", status_code=409)
            connection.execute("CREATE TABLE IF NOT EXISTS retrievals (id TEXT PRIMARY KEY, payload TEXT NOT NULL, sha256 TEXT NOT NULL)")
            for operation in ("UPDATE", "DELETE"):
                connection.execute(f"CREATE TRIGGER IF NOT EXISTS retrievals_no_{operation.lower()} BEFORE {operation} ON retrievals BEGIN SELECT RAISE(ABORT,'Retrievals are immutable'); END")
            connection.execute("PRAGMA user_version=1")
            connection.execute("PRAGMA synchronous=FULL")
            yield connection
            connection.commit()
        finally:
            connection.close()

    def record(self, result, *, input_probe, indexes, extraction_model, selection_id=None):
        frozen = deepcopy(result)
        identifier = "retrieval-" + (hashlib.sha256(selection_id.encode("utf-8")).hexdigest()[:32] if selection_id else uuid.uuid4().hex)
        if selection_id:
            try:
                return self.get(identifier)
            except WispError as exc:
                if exc.code != "retrieval_unavailable":
                    raise
        frozen.update(retrieval_id=identifier, version=1, input_probe=input_probe,
                      created_at=datetime.now(timezone.utc).isoformat(), indexes=indexes,
                      extraction_model=extraction_model,
                      scoring={"method": "cosine", "normalization": "l2", "ties": "selected book order, source chunk order"})
        if frozen.get("retrieval_mode") == "passage_selection":
            frozen["scoring"] = {"method": "none", "explanation": "Explicitly selected passages; any search scores belong only to each recorded originating search."}
        for candidates in frozen.get("candidates_by_pos", {}).values():
            for candidate in candidates:
                candidate["retrieval_id"] = identifier
                for source in candidate.get("provenance", []):
                    source["retrieval_id"] = identifier
        encoded = json.dumps(frozen, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
        digest = hashlib.sha256(encoded.encode("utf-8")).hexdigest()
        with self._connection() as connection:
            connection.execute("INSERT OR IGNORE INTO retrievals VALUES(?,?,?)", (identifier, encoded, digest))
            if selection_id:
                row = connection.execute("SELECT payload,sha256 FROM retrievals WHERE id=?", (identifier,)).fetchone()
                saved = json.loads(row[0])
                saved["snapshot_sha256"] = row[1]
                return saved
        frozen["snapshot_sha256"] = digest
        return frozen

    def get(self, identifier):
        if not isinstance(identifier, str) or not _ID.fullmatch(identifier):
            raise WispError("retrieval_unavailable", "Historical query evidence is unavailable.", status_code=404)
        with self._connection() as connection:
            row = connection.execute("SELECT payload,sha256 FROM retrievals WHERE id=?", (identifier,)).fetchone()
        if row is None:
            raise WispError("retrieval_unavailable", "Historical query evidence is unavailable.", status_code=404)
        if hashlib.sha256(row[0].encode("utf-8")).hexdigest() != row[1]:
            raise WispError("retrieval_corrupt", "Historical query evidence failed checksum verification.", status_code=409)
        try:
            result = json.loads(row[0])
        except (ValueError, TypeError) as exc:
            raise WispError("retrieval_corrupt", "Historical query evidence is unreadable.", status_code=409) from exc
        if not isinstance(result, dict) or result.get("retrieval_id") != identifier:
            raise WispError("retrieval_corrupt", "Historical query evidence has an invalid identity.", status_code=409)
        if type(result.get("version")) is not int or result["version"] != 1:
            raise WispError("retrieval_version", "This retrieval record needs a compatible engine.", status_code=409)
        result["snapshot_sha256"] = row[1]
        return result

    def trail(self, occurrences, *, offset=0, limit=100):
        if not isinstance(occurrences, list) or len(occurrences) > 20_000:
            raise WispError("trail_limit", "The composition trail supports up to 20,000 occurrences.", status_code=422)
        if type(offset) is not int or offset < 0 or type(limit) is not int or not 1 <= limit <= 100:
            raise WispError("trail_limit", "Read 1–100 trail rows per page.", status_code=422)
        words = [word for word in occurrences if isinstance(word, dict) and word.get("kind", "word") == "word"]
        rows, cached = [], {}
        payload_bytes = 1024
        byte_limited = False
        for word in words[offset:offset + limit]:
            candidate = word.get("candidate", {})
            if not isinstance(candidate, dict):
                candidate = {}
            identifier = candidate.get("retrieval_id")
            row = {"occurrence": word.get("occurrence"), "original": word.get("original", ""),
                   "selected_text": word.get("text", ""), "pos": word.get("pos", "X"),
                   "candidate": candidate, "history_status": "unavailable" if candidate else "no_retrieval",
                   "retrievals": [], "stage_labels": ["Source passage", "Machine retrieval", "Observed NLP candidate", "Human selection", "Composition occurrence"]}
            if identifier:
                if not isinstance(identifier, str):
                    identifier = ""
                if identifier not in cached:
                    try:
                        cached[identifier] = self.get(identifier)
                    except WispError:
                        cached[identifier] = None
                record = cached[identifier]
                if (record is not None and isinstance(candidate.get("pos"), str)
                        and word.get("text") == candidate.get("text")
                        and candidate in record.get("candidates_by_pos", {}).get(candidate.get("pos"), [])):
                    row["history_status"] = "available"
                    if record.get("retrieval_mode") == "passage_selection":
                        row["stage_labels"][1] = "Deliberate passage selection"
                    sources = {(source.get("book_id"), source.get("chunk_id", source.get("paragraph_id")))
                               for source in candidate.get("provenance", [])}
                    books = []
                    for book in record.get("books", []):
                        matches = [match for match in book.get("matches", [])
                                   if (book["book_id"], match.get("chunk_id", match.get("paragraph_id"))) in sources]
                        if matches:
                            books.append({**book, "matches": matches})
                    row["retrievals"] = [{key: record.get(key) for key in (
                        "retrieval_id", "probe", "input_probe", "top_k", "retrieval_mode", "model", "extraction_model", "snapshot_sha256", "selection", "scoring")}
                        | {"books": books}]
            try:
                row_bytes = len(json.dumps(row, ensure_ascii=False, allow_nan=False).encode("utf-8")) + 2
            except (TypeError, ValueError) as exc:
                raise WispError("invalid_trail", "Composition trail data must contain finite JSON values.", status_code=422) from exc
            if payload_bytes + row_bytes > MAX_TRAIL_BYTES:
                if not rows:
                    raise WispError("trail_payload_limit", "This occurrence's source evidence exceeds the 8 MiB trail limit.", status_code=413)
                byte_limited = True
                break
            rows.append(row)
            payload_bytes += row_bytes
        return {"rows": rows, "total": len(words), "offset": offset,
                "next_offset": offset + len(rows), "has_more": offset + len(rows) < len(words),
                "page_limited_by_bytes": byte_limited,
                "legacy_note": "Selections without verified historical retrieval IDs have unavailable query history."}
