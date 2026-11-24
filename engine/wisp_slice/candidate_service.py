"""Candidate workflow routes; Python remains the sole canonical writer."""
from __future__ import annotations

from copy import deepcopy
from pathlib import Path
import sqlite3
import uuid

from fastapi import Body, Query

from .candidate_store import CandidateStore, name, request_key
from .data_operations import maintenance_route, read_only_route
from .errors import WispError
from .workspace_backup import WorkspaceBackup, DATABASE_VERSIONS, _sha


def preflight_candidate(root) -> dict:
    """Read-only compatibility check, safe before authorized initialization."""
    path = Path(root) / "candidate.sqlite3"
    if not path.exists():
        return {"present": False, "schema_version": 0, "supported_schema_version": 1}
    if path.is_symlink():
        raise WispError("candidate_path_unsafe", "The workflow database cannot be a linked file.", status_code=409)
    connection = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
    try:
        version = connection.execute("PRAGMA user_version").fetchone()[0]
        if version not in (0, 1):
            raise WispError("candidate_version", "This workflow store needs a compatible engine.", status_code=409)
        if connection.execute("PRAGMA quick_check").fetchone()[0] != "ok":
            raise WispError("workflow_corrupt", "The workflow database failed its integrity check.", status_code=409)
        return {"present": True, "schema_version": version, "supported_schema_version": 1}
    finally:
        connection.close()


def initialize_candidate(app) -> dict:
    """Explicit startup hook after data-root ownership and user authorization."""
    preflight_candidate(app.state.cache_store.root)
    app.state.project_workflows.initialize()
    app.state.transformation_history.initialize()
    return app.state.analysis_service.initialize()


def register_candidate_routes(app) -> None:
    store = CandidateStore(app.state.cache_store.root)
    app.state.candidate_store = store
    from .project_workflows import ProjectWorkflows
    from .transformation_history import TransformationHistory
    projects = ProjectWorkflows(app.state.workspace_store)
    transformations = TransformationHistory(store.root, app.state.retrieval_history, app.state.workspace_store)
    app.state.project_workflows = projects
    app.state.transformation_history = transformations
    jobs = app.state.analysis_service
    from .indexing_jobs import register_indexing_jobs
    register_indexing_jobs(app)
    gate = getattr(app.state, "data_operation_gate", None)
    if gate is None:
        from .data_operations import DataOperationGate
        gate = DataOperationGate()
    backups = WorkspaceBackup(store.root, gate, pending_jobs=lambda: jobs.pending_count(exclude_kind="backup"))
    app.state.workspace_backup = backups
    from .backup_import import register_backup_import
    register_backup_import(app)

    def create_backup(payload, check, progress):
        result = backups.create(backup_id=payload["backup_id"], name=payload["name"], include_sources=payload["include_sources"],
                                include_vectors=payload["include_vectors"], destination=payload.get("destination"), check=check, progress=progress)
        saved = store.put("backup", result["backup_id"], expected_revision=0, key=payload["idempotency_key"], request=payload, payload=result)
        return {"backup": saved}

    def restore_backup(payload, check, progress):
        saved = store.get("backup", payload["backup_id"])
        if _sha(Path(saved["archive_path"])) != saved["archive_sha256"]:
            raise WispError("backup_changed", "This archive no longer matches the verified saved backup.", status_code=409)
        result = backups.restore(saved["archive_path"], destination=payload["destination"], expected_manifest_sha256=saved["manifest_sha256"], check=check, progress=progress)
        return {"restore": result}

    def restore_fingerprint(payload):
        saved = store.get("backup", payload["backup_id"])
        return {"backup_id": saved["backup_id"], "archive_sha256": saved["archive_sha256"], "manifest_sha256": saved["manifest_sha256"]}

    jobs.register_job_handler("backup", create_backup, maintenance=True)
    jobs.register_job_handler("restore", restore_backup, fingerprint=restore_fingerprint)

    @app.get("/v1/project-catalog")
    def project_catalog(include_archived: bool = False):
        return {"projects": projects.list(include_archived=include_archived)}

    @app.post("/v1/projects/{project_id}/rename")
    def rename_project(project_id: str, payload: dict = Body(...)):
        return {"project": projects.action(project_id, "rename", payload)}

    @app.post("/v1/projects/{project_id}/archive")
    def archive_project(project_id: str, payload: dict = Body(...)):
        return {"project": projects.action(project_id, "archive", payload)}

    @app.post("/v1/projects/{project_id}/duplicate", status_code=201)
    def duplicate_project(project_id: str, payload: dict = Body(...)):
        return {"project": projects.action(project_id, "duplicate", payload)}

    @app.get("/v1/sessions/{session_id}/history")
    def session_history(session_id: str, offset: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=100)):
        return projects.session_history(session_id, offset=offset, limit=limit)

    @app.get("/v1/sessions/{session_id}/revisions/{revision}")
    def session_revision(session_id: str, revision: int):
        return {"session": projects.session_revision(session_id, revision)}

    @app.post("/v1/transformation-events", status_code=201)
    def transformation_event(payload: dict = Body(...)):
        return {"event": transformations.record(payload)}

    @app.get("/v1/transformation-events")
    def transformation_events(stream_id: str | None = None, poem_id: str | None = None, session_id: str | None = None, offset: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=100)):
        return transformations.list(stream_id, poem_id=poem_id, session_id=session_id, offset=offset, limit=limit)

    @app.get("/v1/transformation-events/{event_id}")
    def get_transformation_event(event_id: str):
        return {"event": transformations.get(event_id)}

    @app.get("/v1/recovery/drafts")
    def drafts(include_resolved: bool = False, offset: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=100)):
        return {"drafts": store.list("draft", include_resolved=include_resolved, offset=offset, limit=limit)}

    @app.put("/v1/recovery/drafts/{draft_id}")
    def save_draft(draft_id: str, payload: dict = Body(...)):
        return {"draft": store.save_draft(draft_id, payload)}

    @app.get("/v1/recovery/drafts/{draft_id}")
    def get_draft(draft_id: str, revision: int | None = Query(None, ge=1)):
        return {"draft": store.get("draft", draft_id, version=revision)}

    @app.post("/v1/recovery/drafts/{draft_id}/recover")
    def recover_draft(draft_id: str, payload: dict = Body(...)):
        return {"draft": store.resolve_draft(draft_id, "recover", payload)}

    @app.post("/v1/recovery/drafts/{draft_id}/discard")
    def discard_draft(draft_id: str, payload: dict = Body(...)):
        return {"draft": store.resolve_draft(draft_id, "discard", payload)}

    @app.get("/v1/wordbanks")
    def wordbanks(offset: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=100)):
        return {"wordbanks": store.list("wordbank", offset=offset, limit=limit)}

    @app.post("/v1/wordbanks", status_code=201)
    def create_wordbank(payload: dict = Body(...)):
        return {"wordbank": store.save_wordbank(app.state.retrieval_history, payload)}

    @app.get("/v1/wordbanks/{wordbank_id}")
    def get_wordbank(wordbank_id: str, revision: int | None = Query(None, ge=1)):
        return {"wordbank": store.get("wordbank", wordbank_id, version=revision)}

    @app.post("/v1/wordbanks/{wordbank_id}/revisions")
    def revise_wordbank(wordbank_id: str, payload: dict = Body(...)):
        return {"wordbank": store.save_wordbank(app.state.retrieval_history, payload, wordbank_id=wordbank_id)}

    @app.get("/v1/jobs")
    @read_only_route
    def list_jobs(offset: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=100)):
        rows = jobs.durable.list(offset=offset, limit=limit)
        return {"jobs": rows, "next_offset": offset + len(rows) if len(rows) == limit else -1}

    @app.get("/v1/jobs/{job_id}")
    @read_only_route
    def get_job(job_id: str):
        return jobs.get_job(job_id)

    @app.delete("/v1/jobs/{job_id}")
    def cancel_job(job_id: str):
        return jobs.cancel(job_id)

    @app.post("/v1/jobs/{job_id}/retry", status_code=202)
    def retry_job(job_id: str, payload: dict = Body(...)):
        return jobs.retry(job_id, payload)

    @app.get("/v1/jobs/{job_id}/events")
    def job_events(job_id: str, offset: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=100)):
        return jobs.durable.events(job_id, offset=offset, limit=limit)

    @app.post("/v1/backups", status_code=202)
    @maintenance_route
    def backup(payload: dict = Body(...)):
        if set(payload) - {"name", "include_sources", "include_vectors", "destination", "idempotency_key"} or not {"name", "include_sources", "include_vectors", "idempotency_key"} <= set(payload):
            raise WispError("invalid_backup_request", "Name the backup and choose whether source books and vectors are included.", status_code=422)
        if type(payload["include_sources"]) is not bool or type(payload["include_vectors"]) is not bool:
            raise WispError("invalid_backup_request", "Source and vector inclusion must be on or off.", status_code=422)
        clean = {**deepcopy(payload), "name": name(payload["name"])}
        request_key(clean["idempotency_key"])
        # Derive a stable ID from the request receipt key so retries retain the
        # same archive destination rather than silently producing duplicates.
        import hashlib
        clean["backup_id"] = "backup-" + hashlib.sha256(clean["idempotency_key"].encode()).hexdigest()[:32]
        with gate.maintenance():
            prior = jobs.durable.lookup("backup", clean, key=clean["idempotency_key"])
            if prior is not None:
                return jobs.get_job(prior["job_id"])
            if clean.get("destination") is not None:
                backups._new_destination(clean["destination"], directory=False)
            if jobs.pending_count():
                raise WispError("backup_jobs_pending", "Wait for current jobs to finish or cancel them before backing up.", status_code=409)
            return jobs.submit_operation("backup", clean)

    @app.get("/v1/backups")
    def list_backups(offset: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=100)):
        return {"backups": store.list("backup", include_resolved=True, offset=offset, limit=limit)}

    @app.post("/v1/backups/{backup_id}/verify")
    def verify_backup(backup_id: str):
        saved = store.get("backup", backup_id)
        if _sha(Path(saved["archive_path"])) != saved["archive_sha256"]:
            raise WispError("backup_changed", "The saved backup archive changed.", status_code=409)
        result = backups.verify(saved["archive_path"], expected_manifest_sha256=saved["manifest_sha256"])
        return {"backup": saved, "verification": {key: result[key] for key in ("status", "manifest_sha256")}}

    @app.post("/v1/backups/{backup_id}/restore", status_code=202)
    def restore(backup_id: str, payload: dict = Body(...)):
        if set(payload) != {"destination", "idempotency_key"}:
            raise WispError("invalid_restore_request", "Choose a new destination folder and send a request key.", status_code=422)
        store.get("backup", backup_id)
        request = {"backup_id": backup_id, **payload}
        prior = jobs.durable.lookup("restore", request, key=payload["idempotency_key"])
        if prior is not None:
            return jobs.get_job(prior["job_id"])
        backups._new_destination(payload["destination"], directory=True)
        return jobs.submit_operation("restore", request)
