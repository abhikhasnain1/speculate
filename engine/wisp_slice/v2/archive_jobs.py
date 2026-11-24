"""Background jobs for project export and import.

They behave like the embedding jobs (queued, running, completed, failed, cancelled; progress; plain-words errors)
and are served through the same `GET /v2/jobs/{id}` and `DELETE /v2/jobs/{id}` routes, so the Jobs panel shows them.
They are kept in memory only: the `embed_job` table's CHECK constraint lists the embedding job kinds, and changing
it needs a schema migration that this feature deliberately does not add. A job that was running when the engine
stopped is simply gone; nothing it did is half-done, because an import writes the library in one transaction and an
export writes to a temporary file that is renamed when it is complete.
"""
from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable

from ..errors import WispError
from .util import new_id, now

TERMINAL = {"completed", "failed", "cancelled", "interrupted"}
PREFIX = "ajob_"
KEEP = 50   # finished jobs remembered


class ArchiveJobs:
    PREFIX = PREFIX            # subclasses with their own jobs (theme vocabularies) use their own prefix and name
    NAME = "ajob"

    def __init__(self) -> None:
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="speculate-archive")
        self._jobs: dict[str, dict] = {}
        self._cancel: dict[str, threading.Event] = {}
        self._lock = threading.RLock()

    @classmethod
    def owns(cls, job_id: str) -> bool:
        return job_id.startswith(cls.PREFIX)

    def submit(self, kind: str, subject: str, run: Callable[[Callable[[], None], Callable[..., None]], dict]) -> dict:
        """`run(check, progress)` does the work and returns the result dict. `subject` names what it works on."""
        job_id = new_id(self.NAME)
        stamp = now()
        job = {"id": job_id, "db_id": "", "zine_id": None, "kind": kind, "status": "queued",
               "progress": {"stage": "queued", "completed": 0, "total": 0, "subject": subject},
               "error": None, "result": None, "created_at": stamp, "started_at": None, "finished_at": None,
               "updated_at": stamp}
        with self._lock:
            self._jobs[job_id] = job
            self._cancel[job_id] = threading.Event()
            finished = [j for j in self._jobs.values() if j["status"] in TERMINAL]
            for old in sorted(finished, key=lambda j: j["created_at"])[:-KEEP]:
                self._jobs.pop(old["id"], None)
        self._executor.submit(self._perform, job_id, subject, run)
        return self.get(job_id)

    def get(self, job_id: str) -> dict:
        with self._lock:
            job = self._jobs.get(job_id)
            if job is None:
                raise WispError("job_not_found", "No such job.", status_code=404)
            return {**job, "progress": dict(job["progress"]), "error": dict(job["error"]) if job["error"] else None}

    def cancel(self, job_id: str) -> dict:
        job = self.get(job_id)
        if job["status"] in TERMINAL:
            return job
        with self._lock:
            event = self._cancel.get(job_id)
            if event is not None:
                event.set()
            live = self._jobs[job_id]
            if live["status"] == "queued":
                live.update(status="cancelled", finished_at=now(), updated_at=now(),
                            error={"code": "job_cancelled", "message": "Cancelled before it started."})
        return self.get(job_id)

    def _update(self, job_id: str, **fields: Any) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if job is not None:
                job.update(fields, updated_at=now())

    def _perform(self, job_id: str, subject: str, run: Callable) -> None:
        event = self._cancel[job_id]
        try:
            with self._lock:
                if self._jobs[job_id]["status"] != "queued":
                    return
            self._update(job_id, status="running", started_at=now())

            def check() -> None:
                if event.is_set():
                    raise WispError("job_cancelled", "The job was cancelled.", status_code=409)

            def progress(stage: str, completed: int, total: int, **extra: Any) -> None:
                self._update(job_id, progress={"stage": stage, "completed": completed, "total": total,
                                               "subject": subject, **extra})

            check()
            result = run(check, progress)
            with self._lock:
                done = dict(self._jobs[job_id]["progress"], stage="complete")
            self._update(job_id, status="completed", finished_at=now(), result=result, progress=done)
        except WispError as exc:
            status = "cancelled" if exc.code == "job_cancelled" else "failed"
            self._update(job_id, status=status, finished_at=now(), error=exc.as_detail())
        except Exception:
            self._update(job_id, status="failed", finished_at=now(),
                         error={"code": "job_failed", "message": "The job failed without exposing details. "
                                                                  "Nothing in your library was changed."})
        finally:
            with self._lock:
                self._cancel.pop(job_id, None)

    def wait_idle(self, timeout: float = 30.0) -> bool:
        done = threading.Event()
        self._executor.submit(done.set)
        return done.wait(timeout)

    def close(self) -> None:
        with self._lock:
            for event in self._cancel.values():
                event.set()
        self._executor.shutdown(wait=True, cancel_futures=True)
