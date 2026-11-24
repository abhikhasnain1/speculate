"""Read-only access to old zine export jobs (the `zine_job` table). Export jobs are retired: nothing creates them any
more, but existing rows stay readable through GET/DELETE /jobs/{zjob_...}."""
from __future__ import annotations

from ...errors import WispError
from ..db import Database
from ..util import dumps, loads, now


def job_dict(row) -> dict:
    return {"id": row["id"], "zine_id": row["zine_id"], "kind": row["kind"], "status": row["status"],
            "progress": loads(row["progress"], {}), "error": loads(row["error"]), "result": loads(row["result"]),
            "created_at": row["created_at"], "started_at": row["started_at"], "finished_at": row["finished_at"],
            "updated_at": row["updated_at"]}


class ZineJobs:
    def __init__(self, db: Database) -> None:
        self.db = db
        with db.tx():       # a job that was queued or running when the engine last stopped can never finish now
            db.run("UPDATE zine_job SET status='interrupted', updated_at=?, finished_at=?, error=? WHERE status IN ('queued','running')",
                   (now(), now(), dumps({"code": "job_interrupted", "message": "The engine stopped before this export finished."})))

    @staticmethod
    def owns(job_id: str) -> bool:
        return job_id.startswith("zjob_")

    def get(self, job_id: str) -> dict:
        row = self.db.one("SELECT * FROM zine_job WHERE id=?", (job_id,))
        if row is None:
            raise WispError("job_not_found", "No such job.", status_code=404)
        return job_dict(row)

    def cancel(self, job_id: str) -> dict:
        """Old jobs are all finished (or interrupted), so there is nothing to cancel: returns the job as it is."""
        return self.get(job_id)
