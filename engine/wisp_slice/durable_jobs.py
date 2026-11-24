"""Durable bounded worker receipts, attempts and append-only state events."""
from __future__ import annotations

from copy import deepcopy
import json
import uuid

from .candidate_store import CandidateStore, encode, now, request_key
from .errors import WispError

PENDING = {"queued", "running"}
RETRYABLE = {"failed", "cancelled", "interrupted"}


class DurableJobs:
    def __init__(self, root):
        self.store = CandidateStore(root)

    @staticmethod
    def _schema(connection):
        connection.execute("""CREATE TABLE IF NOT EXISTS workflow_job_events (
            sequence INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL,
            attempt INTEGER NOT NULL, event_type TEXT NOT NULL, created_at TEXT NOT NULL,
            payload TEXT NOT NULL, sha256 TEXT NOT NULL)""")
        for action in ("UPDATE", "DELETE"):
            connection.execute(f"CREATE TRIGGER IF NOT EXISTS workflow_job_events_no_{action.lower()} BEFORE {action} ON workflow_job_events BEGIN SELECT RAISE(ABORT,'Job events are immutable'); END")

    def initialize(self):
        with self.store.connection(write=True) as connection:
            self._schema(connection)
            rows = connection.execute("SELECT id FROM workflow_current WHERE kind='job' AND state IN ('queued','running')").fetchall()
            for row in rows:
                job = self.store._get(connection, "job", row["id"])
                job.update(status="interrupted", error={"code": "job_interrupted", "message": "The engine stopped before this job finished. Retry starts a new verified attempt."})
                self._write(connection, job, "interrupted")
        return {"interrupted_jobs": len(rows)}

    def create(self, kind, request, fingerprint, *, key=""):
        key = request_key(key) if key else "automatic-" + uuid.uuid4().hex
        scope = "job:create:" + kind
        with self.store.connection(write=True) as connection:
            self._schema(connection)
            receipt = self.store.receipt(connection, scope, key, request)
            if receipt is not None:
                return self.store._get(connection, "job", receipt["job_id"]), False
            job_id = "job-" + uuid.uuid4().hex
            payload = {"kind": kind, "name": kind, "request": deepcopy(request), "fingerprint": fingerprint,
                       "request_id": key, "status": "queued", "attempt": 0,
                       "progress": {"stage": "queued", "completed": 0, "total": 1}}
            result = self.store._append(connection, "job", job_id, 0, payload, "queued")
            self._event(connection, result, "queued")
            self.store._receipt(connection, scope, key, request, {"job_id": job_id})
            return result, True

    def lookup(self, kind, request, *, key):
        if not key:
            return None
        with self.store.connection() as connection:
            prior = self.store.receipt(connection, "job:create:" + kind, key, request)
            return self.store._get(connection, "job", prior["job_id"]) if prior is not None else None

    def lookup_retry(self, job_id, *, key):
        with self.store.connection() as connection:
            prior = self.store.receipt(connection, "job:retry", key, {"job_id": job_id})
            return self.store._get(connection, "job", job_id) if prior is not None else None

    def get(self, job_id):
        return self.store.get_readonly("job", job_id)

    def _event(self, connection, job, kind):
        detail = {key: job[key] for key in ("status", "progress", "error", "result_ref", "experiment_id") if key in job}
        text, checksum = encode(detail, limit=64 * 1024)
        connection.execute("INSERT INTO workflow_job_events(job_id,attempt,event_type,created_at,payload,sha256) VALUES(?,?,?,?,?,?)", (job["job_id"], job.get("attempt", 0), kind, now(), text, checksum))

    def _write(self, connection, job, event):
        result = self.store._append(connection, "job", job["job_id"], job["revision"], job, job["status"])
        self._event(connection, result, event)
        return result

    def update(self, job_id, *, event, **changes):
        with self.store.connection(write=True) as connection:
            self._schema(connection)
            job = self.store._get(connection, "job", job_id)
            job.update(deepcopy(changes))
            if event == "started":
                job["attempt"] += 1
            return self._write(connection, job, event)

    def retry(self, job_id, fingerprint, *, key):
        request_key(key)
        with self.store.connection(write=True) as connection:
            self._schema(connection)
            request = {"job_id": job_id}
            prior = self.store.receipt(connection, "job:retry", key, request)
            if prior is not None:
                return self.store._get(connection, "job", job_id), False
            job = self.store._get(connection, "job", job_id)
            if job["status"] not in RETRYABLE:
                raise WispError("job_not_retryable", "Only interrupted, failed or cancelled jobs can be retried.", status_code=409)
            if encode(job["fingerprint"])[1] != encode(fingerprint)[1]:
                raise WispError("job_inputs_changed", "The original source, index or model settings changed. Start a new job with the current inputs.", status_code=409)
            if job["attempt"] >= 64:
                raise WispError("job_attempt_limit", "This job has reached 64 attempts. Start a new job.", status_code=409)
            job.update(status="queued", progress={"stage": "queued for a new attempt", "completed": 0, "total": 1})
            for field in ("error", "cancel_requested", "result", "result_ref", "experiment_id"):
                job.pop(field, None)
            result = self._write(connection, job, "retry_queued")
            self.store._receipt(connection, "job:retry", key, request, {"job_id": job_id})
            return result, True

    def events(self, job_id, *, offset=0, limit=100):
        self.get(job_id)
        if type(offset) is not int or offset < 0 or type(limit) is not int or not 1 <= limit <= 100:
            raise WispError("invalid_job_page", "Read up to 100 job events per page.", status_code=422)
        with self.store.connection() as connection:
            self._schema(connection)
            rows = connection.execute("SELECT * FROM workflow_job_events WHERE job_id=? ORDER BY sequence LIMIT ? OFFSET ?", (job_id, limit, offset)).fetchall()
        return {"events": [{key: row[key] for key in ("sequence", "attempt", "event_type", "created_at")} | {"detail": self.store._decode(row["payload"], row["sha256"])} for row in rows], "next_offset": offset + len(rows)}

    def list(self, *, offset=0, limit=100):
        return self.store.list_readonly("job", offset=offset, limit=limit)
