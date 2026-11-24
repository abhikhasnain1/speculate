"""Additive, private candidate workflow records with immutable revisions.

The existing library, composition and research formats are not migrated. Small
current-record pointers are mutable; successful snapshots and request receipts
are append-only, with revision checks and receipt publication in one transaction.
"""
from __future__ import annotations

from contextlib import contextmanager
from copy import deepcopy
from datetime import datetime, timezone
import hashlib
import json
import re
import sqlite3
from typing import Any
import uuid

from .errors import WispError
from .storage import CacheStore

SCHEMA_VERSION = 1
MAX_JSON_BYTES = 4 * 1024 * 1024
MAX_LIST_ITEMS = 100
_ID = re.compile(r"^(draft|wordbank|event|backup|job|project)-[0-9a-f]{32}$")
_KEY = re.compile(r"^[A-Za-z0-9_.:-]{1,120}$")


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def encode(value: Any, *, limit: int = MAX_JSON_BYTES) -> tuple[str, str]:
    """Bound shape before JSON encoding, including pathological nested input."""
    pending, count = [(value, 0)], 0
    while pending:
        item, depth = pending.pop()
        count += 1
        if depth > 32 or count > 200_000:
            raise WispError("snapshot_too_complex", "This snapshot is too large or deeply nested to save.", status_code=413)
        if isinstance(item, dict):
            if any(not isinstance(key, str) for key in item):
                raise WispError("invalid_snapshot", "Snapshot fields must have text names.", status_code=422)
            pending.extend((child, depth + 1) for child in item.values())
        elif isinstance(item, list):
            pending.extend((child, depth + 1) for child in item)
        elif item is not None and type(item) not in (str, int, float, bool):
            raise WispError("invalid_snapshot", "Snapshots must contain JSON values.", status_code=422)
    try:
        text = json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        raw = text.encode("utf-8")
    except (ValueError, TypeError, UnicodeError) as exc:
        raise WispError("invalid_snapshot", "Snapshots must contain finite, valid JSON values.", status_code=422) from exc
    if len(raw) > limit:
        raise WispError("snapshot_too_large", "This snapshot exceeds the supported save size.", status_code=413)
    return text, hashlib.sha256(raw).hexdigest()


def name(value: Any) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > 200:
        raise WispError("invalid_name", "Enter a name between 1 and 200 characters.", status_code=422)
    return value.strip()


def identifier(value: Any, prefix: str) -> str:
    if not isinstance(value, str) or not _ID.fullmatch(value) or not value.startswith(prefix + "-"):
        raise WispError("invalid_record_id", "This saved record has an invalid ID.", status_code=422)
    return value


def revision(value: Any) -> int:
    if type(value) is not int or not 0 <= value <= 2_147_483_647:
        raise WispError("invalid_revision", "Use the current nonnegative saved revision.", status_code=422)
    return value


def request_key(value: Any) -> str:
    if not isinstance(value, str) or not _KEY.fullmatch(value):
        raise WispError("invalid_idempotency_key", "Send a unique request key of up to 120 letters, digits or basic punctuation.", status_code=422)
    return value


class CandidateStore:
    def __init__(self, root):
        self.root = CacheStore(root).root
        self.database_path = self.root / "candidate.sqlite3"

    @contextmanager
    def connection(self, *, write=False):
        self.root.mkdir(parents=True, exist_ok=True)
        if self.database_path.is_symlink():
            raise WispError("candidate_path_unsafe", "The workflow store is outside its storage boundary.", status_code=409)
        connection = sqlite3.connect(self.database_path, timeout=30)
        connection.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 2 * MAX_JSON_BYTES)
        connection.row_factory = sqlite3.Row
        try:
            current = connection.execute("PRAGMA user_version").fetchone()[0]
            if current not in (0, SCHEMA_VERSION):
                raise WispError("candidate_version", "This workflow store needs a compatible engine.", status_code=409)
            connection.execute("PRAGMA foreign_keys=ON")
            connection.execute("PRAGMA synchronous=FULL")
            connection.execute("PRAGMA journal_mode=WAL")
            connection.execute("BEGIN IMMEDIATE")
            connection.execute("""CREATE TABLE IF NOT EXISTS workflow_revisions (
                kind TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL,
                payload TEXT NOT NULL, sha256 TEXT NOT NULL,
                PRIMARY KEY(kind,id,revision))""")
            connection.execute("""CREATE TABLE IF NOT EXISTS workflow_current (
                kind TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL,
                state TEXT NOT NULL, summary TEXT NOT NULL, updated_at TEXT NOT NULL,
                PRIMARY KEY(kind,id), FOREIGN KEY(kind,id,revision)
                REFERENCES workflow_revisions(kind,id,revision))""")
            connection.execute("""CREATE TABLE IF NOT EXISTS workflow_requests (
                scope TEXT NOT NULL, key TEXT NOT NULL, request_sha256 TEXT NOT NULL,
                response TEXT NOT NULL, response_sha256 TEXT NOT NULL,
                PRIMARY KEY(scope,key))""")
            for table in ("workflow_revisions", "workflow_requests"):
                for action in ("UPDATE", "DELETE"):
                    connection.execute(f"CREATE TRIGGER IF NOT EXISTS {table}_no_{action.lower()} BEFORE {action} ON {table} BEGIN SELECT RAISE(ABORT,'Workflow history is immutable'); END")
            connection.execute(f"PRAGMA user_version={SCHEMA_VERSION}")
            if not write:
                connection.commit()
            yield connection
            connection.commit()
        except sqlite3.DataError as exc:
            connection.rollback()
            raise WispError("workflow_corrupt", "A saved workflow value exceeds its supported size.", status_code=409) from exc
        except BaseException:
            connection.rollback()
            raise
        finally:
            connection.close()

    @staticmethod
    def _decode(text, checksum):
        if not isinstance(text, str) or len(text.encode("utf-8")) > MAX_JSON_BYTES or hashlib.sha256(text.encode("utf-8")).hexdigest() != checksum:
            raise WispError("workflow_corrupt", "A saved workflow record failed its integrity check.", status_code=409)
        try:
            result = json.loads(text)
        except (ValueError, TypeError, RecursionError) as exc:
            raise WispError("workflow_corrupt", "A saved workflow record cannot be read.", status_code=409) from exc
        if not isinstance(result, dict):
            raise WispError("workflow_corrupt", "A saved workflow record has an invalid shape.", status_code=409)
        try:
            encode(result)
        except WispError as exc:
            raise WispError("workflow_corrupt", "A saved workflow record has invalid JSON values.", status_code=409) from exc
        return result

    def _get(self, connection, kind, record_id, version=None):
        if version is None:
            row = connection.execute("SELECT r.* FROM workflow_revisions r JOIN workflow_current c USING(kind,id,revision) WHERE r.kind=? AND r.id=?", (kind, record_id)).fetchone()
        else:
            row = connection.execute("SELECT * FROM workflow_revisions WHERE kind=? AND id=? AND revision=?", (kind, record_id, version)).fetchone()
        if row is None:
            raise WispError("workflow_not_found", "This saved record is unavailable.", status_code=404)
        result = self._decode(row["payload"], row["sha256"])
        if (result.get(kind + "_id") != record_id or type(result.get("revision")) is not int or result["revision"] != row["revision"]
                or type(result.get("schema_version")) is not int or result["schema_version"] != 1):
            raise WispError("workflow_corrupt", "A saved workflow record has an invalid identity.", status_code=409)
        return {**result, "snapshot_sha256": row["sha256"]}

    def get(self, kind, record_id, *, version=None):
        identifier(record_id, kind)
        if version is not None:
            revision(version)
        with self.connection() as connection:
            return self._get(connection, kind, record_id, version)

    @contextmanager
    def readonly_connection(self):
        """Polling must never create schemas or open a write transaction."""
        if not self.database_path.is_file():
            raise WispError("workflow_not_found", "This saved record is unavailable.", status_code=404)
        if self.database_path.is_symlink():
            raise WispError("candidate_path_unsafe", "The workflow store is outside its storage boundary.", status_code=409)
        connection = sqlite3.connect(self.database_path.as_uri() + "?mode=ro", uri=True, timeout=10)
        connection.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 2 * MAX_JSON_BYTES)
        connection.row_factory = sqlite3.Row
        try:
            connection.execute("PRAGMA query_only=ON")
            if connection.execute("PRAGMA user_version").fetchone()[0] != SCHEMA_VERSION:
                raise WispError("candidate_version", "This workflow store needs a compatible engine.", status_code=409)
            yield connection
        except sqlite3.DataError as exc:
            raise WispError("workflow_corrupt", "A saved workflow value exceeds its supported size.", status_code=409) from exc
        finally:
            connection.close()

    def get_readonly(self, kind, record_id):
        identifier(record_id, kind)
        with self.readonly_connection() as connection:
            return self._get(connection, kind, record_id)

    def list_readonly(self, kind, *, offset=0, limit=MAX_LIST_ITEMS):
        if type(offset) is not int or offset < 0 or type(limit) is not int or not 1 <= limit <= MAX_LIST_ITEMS:
            raise WispError("invalid_page", "Read up to 100 saved records per page.", status_code=422)
        if not self.database_path.exists():
            return []
        with self.readonly_connection() as connection:
            rows = connection.execute("SELECT summary FROM workflow_current WHERE kind=? ORDER BY updated_at DESC,id DESC LIMIT ? OFFSET ?", (kind, limit, offset)).fetchall()
        return self._summaries(rows)

    def list(self, kind, *, include_resolved=False, offset=0, limit=MAX_LIST_ITEMS):
        if type(offset) is not int or offset < 0 or type(limit) is not int or not 1 <= limit <= MAX_LIST_ITEMS:
            raise WispError("invalid_page", "Read up to 100 saved records per page.", status_code=422)
        with self.connection() as connection:
            rows = connection.execute("SELECT summary FROM workflow_current WHERE kind=? AND (? OR state='active') ORDER BY updated_at DESC,id DESC LIMIT ? OFFSET ?", (kind, include_resolved, limit, offset)).fetchall()
        return self._summaries(rows)

    def _summaries(self, rows):
        summaries = []
        for row in rows:
            try:
                envelope = json.loads(row[0])
                summaries.append(self._decode(envelope["payload"], envelope["sha256"]))
            except (ValueError, KeyError, TypeError) as exc:
                raise WispError("workflow_corrupt", "The saved workflow catalog failed its integrity check.", status_code=409) from exc
        return summaries

    def receipt(self, connection, scope, key, request):
        request_key(key)
        _, checksum = encode(request)
        row = connection.execute("SELECT * FROM workflow_requests WHERE scope=? AND key=?", (scope, key)).fetchone()
        if row:
            if row["request_sha256"] != checksum:
                raise WispError("request_conflict", "This request key was already used for different content. Use a new key.", status_code=409)
            return self._decode(row["response"], row["response_sha256"])
        return None

    def _receipt(self, connection, scope, key, request, response):
        _, request_sha = encode(request)
        text, checksum = encode(response)
        connection.execute("INSERT INTO workflow_requests VALUES(?,?,?,?,?)", (scope, key, request_sha, text, checksum))

    def _append(self, connection, kind, record_id, current, payload, state="active"):
        frozen = deepcopy(payload)
        frozen.pop("snapshot_sha256", None)
        frozen.update(schema_version=1, **{kind + "_id": record_id}, revision=current + 1, state=state, updated_at=now())
        if "created_at" not in frozen and current:
            frozen["created_at"] = self._get(connection, kind, record_id)["created_at"]
        frozen.setdefault("created_at", frozen["updated_at"])
        text, checksum = encode(frozen, limit=MAX_JSON_BYTES - 512)
        summary = {key: frozen[key] for key in (kind + "_id", "revision", "state", "updated_at", "created_at", "name") if key in frozen}
        for key in ("kind", "counts", "status", "archive_path", "manifest_sha256", "include_sources", "include_vectors", "omitted_counts", "file_count", "byte_count", "archived", "attempt", "progress", "request_id"):
            if key in frozen:
                summary[key] = frozen[key]
        summary["snapshot_sha256"] = checksum
        summary_text, summary_sha = encode(summary, limit=16_384)
        summary_text, _ = encode({"payload": summary_text, "sha256": summary_sha}, limit=20_480)
        connection.execute("INSERT INTO workflow_revisions VALUES(?,?,?,?,?)", (kind, record_id, current + 1, text, checksum))
        connection.execute("INSERT INTO workflow_current VALUES(?,?,?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET revision=excluded.revision,state=excluded.state,summary=excluded.summary,updated_at=excluded.updated_at", (kind, record_id, current + 1, state, summary_text, frozen["updated_at"]))
        return {**frozen, "snapshot_sha256": checksum}

    def put(self, kind, record_id, *, expected_revision, key, request, payload, state="active"):
        identifier(record_id, kind)
        expected_revision = revision(expected_revision)
        scope = kind + ":" + record_id
        with self.connection(write=True) as connection:
            prior = self.receipt(connection, scope, key, request)
            if prior is not None:
                return prior
            row = connection.execute("SELECT revision FROM workflow_current WHERE kind=? AND id=?", (kind, record_id)).fetchone()
            current = row[0] if row else 0
            if current != expected_revision:
                raise WispError("revision_conflict", "A newer version is already saved. Reload it before saving again.", status_code=409, context={"current_revision": current})
            response = self._append(connection, kind, record_id, current, payload, state)
            self._receipt(connection, scope, key, request, response)
            return response

    def save_draft(self, draft_id, payload):
        if not isinstance(payload, dict) or set(payload) != {"kind", "name", "payload", "expected_revision", "idempotency_key"}:
            raise WispError("invalid_draft", "A recovery save needs its kind, name, complete snapshot, revision and request key.", status_code=422)
        if payload["kind"] not in ("workspace", "zine") or not isinstance(payload["payload"], dict):
            raise WispError("invalid_draft", "Save a complete writing or zine draft snapshot.", status_code=422)
        encode(payload["payload"], limit=MAX_JSON_BYTES - 4096)
        return self.put("draft", draft_id, expected_revision=payload["expected_revision"], key=payload["idempotency_key"], request=payload,
                        payload={"kind": payload["kind"], "name": name(payload["name"]), "payload": payload["payload"]})

    def resolve_draft(self, draft_id, action, payload):
        if set(payload) != {"expected_revision", "idempotency_key"} or action not in ("recover", "discard"):
            raise WispError("invalid_draft_action", "Use the current draft revision and a new request key.", status_code=422)
        current = self.get("draft", draft_id)
        frozen = {key: current[key] for key in ("kind", "name", "payload", "created_at")}
        return self.put("draft", draft_id, expected_revision=payload["expected_revision"], key=payload["idempotency_key"], request={"action": action, **payload}, payload=frozen, state="recovered" if action == "recover" else "discarded")

    def save_wordbank(self, retrieval_history, payload, *, wordbank_id=None):
        creating = wordbank_id is None
        allowed = {"name", "retrieval_ids", "metadata", "idempotency_key"} | (set() if creating else {"expected_revision"})
        if not isinstance(payload, dict) or set(payload) - allowed or not {"name", "retrieval_ids", "idempotency_key"} <= set(payload):
            raise WispError("invalid_wordbank", "Name a wordbank and select its saved retrievals.", status_code=422)
        ids = payload["retrieval_ids"]
        if not isinstance(ids, list) or not 1 <= len(ids) <= 32 or any(not isinstance(item, str) for item in ids) or len(set(ids)) != len(ids):
            raise WispError("invalid_wordbank", "Choose 1–32 distinct saved retrievals.", status_code=422)
        metadata = payload.get("metadata", {})
        if not isinstance(metadata, dict):
            raise WispError("invalid_wordbank", "Wordbank metadata must be an object.", status_code=422)
        encode(metadata, limit=256 * 1024)
        clean_name = name(payload["name"])
        key = request_key(payload["idempotency_key"])
        expected = 0 if creating else revision(payload.get("expected_revision"))
        scope = "wordbank:create" if creating else "wordbank:" + identifier(wordbank_id, "wordbank")
        # Check replay before resolving authority: a completed request must still
        # replay when a source model or its original cache is offline.
        with self.connection() as connection:
            prior = self.receipt(connection, scope, key, payload)
        if prior is not None:
            return prior
        groups, evidence, seen = {}, [], set()
        total = 0
        for retrieval_id in ids:
            record = retrieval_history.get(retrieval_id)
            evidence.append({key: record.get(key) for key in ("retrieval_id", "snapshot_sha256", "model", "extraction_model", "indexes", "input_probe", "top_k", "retrieval_mode")})
            for pos, candidates in record.get("candidates_by_pos", {}).items():
                for candidate in candidates:
                    _, candidate_sha = encode(candidate)
                    if candidate_sha in seen:
                        continue
                    seen.add(candidate_sha)
                    groups.setdefault(pos, []).append(deepcopy(candidate))
                    total += 1
                    if total > 20_000:
                        raise WispError("wordbank_too_large", "A wordbank supports at most 20,000 observed candidates.", status_code=413)
        frozen = {"name": clean_name, "metadata": metadata, "retrieval_ids": ids, "retrievals": evidence,
                  "candidates_by_pos": groups, "counts": {pos: len(items) for pos, items in groups.items()}}
        encode(frozen, limit=MAX_JSON_BYTES - 4096)
        with self.connection(write=True) as connection:
            prior = self.receipt(connection, scope, key, payload)
            if prior is not None:
                return prior
            wordbank_id = wordbank_id or "wordbank-" + uuid.uuid4().hex
            row = connection.execute("SELECT revision FROM workflow_current WHERE kind='wordbank' AND id=?", (wordbank_id,)).fetchone()
            current = row[0] if row else 0
            if current != expected:
                raise WispError("revision_conflict", "A newer wordbank revision is saved. Reload before editing.", status_code=409, context={"current_revision": current})
            result = self._append(connection, "wordbank", wordbank_id, current, frozen)
            self._receipt(connection, scope, key, payload, result)
            return result
