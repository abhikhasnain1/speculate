"""Durable, cancellable background jobs stored in the embed_job table.

One worker thread runs jobs in order. On startup, jobs left queued/running by a
previous process are marked interrupted. Handlers get check() and progress().
"""
from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable

from ..errors import WispError
from .db import Database
from .util import dumps, loads, new_id, now

TERMINAL = {"completed", "failed", "cancelled", "interrupted"}


def job_dict(row) -> dict:
    return {"id": row["id"], "db_id": row["db_id"], "kind": row["kind"], "status": row["status"],
            "progress": loads(row["progress"], {}), "error": loads(row["error"]),
            "created_at": row["created_at"], "started_at": row["started_at"],
            "finished_at": row["finished_at"], "updated_at": row["updated_at"]}


class JobRunner:
    def __init__(self, db: Database, handler: Callable[[dict, Callable, Callable], Any],
                 on_finish: Callable[[dict], None] | None = None) -> None:
        self.db = db
        self.handler = handler
        self.on_finish = on_finish
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="speculate-embed")
        self._cancel: dict[str, threading.Event] = {}
        self._lock = threading.Lock()
        with db.tx():
            db.run("UPDATE embed_job SET status='interrupted', updated_at=?, finished_at=?, error=? "
                   "WHERE status IN ('queued','running')",
                   (now(), now(), dumps({"code": "job_interrupted",
                                         "message": "The engine stopped before this job finished."})))

    def submit(self, kind: str, db_id: str, request: dict) -> dict:
        job_id = new_id("job")
        stamp = now()
        with self.db.tx():
            self.db.run("INSERT INTO embed_job(id,db_id,kind,status,progress,request,created_at,updated_at) "
                        "VALUES(?,?,?,?,?,?,?,?)",
                        (job_id, db_id, kind, "queued", dumps({"stage": "queued", "completed": 0, "total": 0}),
                         dumps(request), stamp, stamp))
        with self._lock:
            self._cancel[job_id] = threading.Event()
        self._executor.submit(self._perform, job_id)
        return self.get(job_id)

    def get(self, job_id: str) -> dict:
        row = self.db.one("SELECT * FROM embed_job WHERE id=?", (job_id,))
        if row is None:
            raise WispError("job_not_found", "No such job.", status_code=404)
        return job_dict(row)

    def latest_for(self, db_id: str, *, kind: str | None = None, not_kind: str | None = None,
                   active_only: bool = False, mode: str | None = None) -> dict | None:
        """The newest job of a database; `kind` / `not_kind` narrow it, `active_only` keeps queued and running ones.
        `mode` keeps the layout jobs of one arrangement ("source" when the request names none, or "theme")."""
        where, params = "db_id=?", [db_id]
        if kind:
            where += " AND kind=?"; params.append(kind)
        if not_kind:
            where += " AND kind<>?"; params.append(not_kind)
        if active_only:
            where += " AND status IN ('queued','running')"
        if mode:
            where += " AND COALESCE(json_extract(request,'$.mode'),'source')=?"; params.append(mode)
        row = self.db.one(f"SELECT * FROM embed_job WHERE {where} ORDER BY created_at DESC, rowid DESC LIMIT 1", tuple(params))
        return job_dict(row) if row else None

    def cancel(self, job_id: str) -> dict:
        job = self.get(job_id)
        if job["status"] in TERMINAL:
            return job
        with self._lock:
            event = self._cancel.get(job_id)
        if event is not None:
            event.set()
        if job["status"] == "queued":
            self._set(job_id, status="cancelled", finished=True,
                      error={"code": "job_cancelled", "message": "Cancelled before it started."})
        return self.get(job_id)

    def _set(self, job_id: str, *, status: str | None = None, progress: dict | None = None,
             error: dict | None = None, started: bool = False, finished: bool = False) -> None:
        with self.db.tx():
            stamp = now()
            if status:
                self.db.run("UPDATE embed_job SET status=?, updated_at=? WHERE id=?", (status, stamp, job_id))
            if progress is not None:
                self.db.run("UPDATE embed_job SET progress=?, updated_at=? WHERE id=?", (dumps(progress), stamp, job_id))
            if error is not None:
                self.db.run("UPDATE embed_job SET error=?, updated_at=? WHERE id=?", (dumps(error), stamp, job_id))
            if started:
                self.db.run("UPDATE embed_job SET started_at=? WHERE id=?", (stamp, job_id))
            if finished:
                self.db.run("UPDATE embed_job SET finished_at=? WHERE id=?", (stamp, job_id))

    def _perform(self, job_id: str) -> None:
        event = self._cancel[job_id]
        try:
            row = self.db.one("SELECT * FROM embed_job WHERE id=?", (job_id,))
            if row is None or row["status"] != "queued":
                return
            self._set(job_id, status="running", started=True)

            def check() -> None:
                if event.is_set():
                    raise WispError("job_cancelled", "The job was cancelled.", status_code=409)

            def progress(stage: str, completed: int, total: int, **extra: Any) -> None:
                self._set(job_id, progress={"stage": stage, "completed": completed, "total": total, **extra})

            check()
            job = job_dict(self.db.one("SELECT * FROM embed_job WHERE id=?", (job_id,)))
            job["request"] = loads(row["request"], {})
            self.handler(job, check, progress)
            self._set(job_id, status="completed", finished=True,
                      progress={**loads(self.db.one("SELECT progress FROM embed_job WHERE id=?", (job_id,))["progress"], {}),
                                "stage": "complete"})
        except WispError as exc:
            status = "cancelled" if exc.code == "job_cancelled" else "failed"
            self._set(job_id, status=status, finished=True, error=exc.as_detail())
        except Exception:
            self._set(job_id, status="failed", finished=True,
                      error={"code": "job_failed", "message": "The job failed without exposing source details."})
        finally:
            if self.on_finish is not None:
                try:
                    self.on_finish(self.get(job_id))
                except Exception:
                    pass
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
