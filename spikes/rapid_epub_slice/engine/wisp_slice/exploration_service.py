"""Additive browse/search routes on the existing authenticated research worker."""
from __future__ import annotations

from copy import deepcopy
from fastapi import Body, Query
from fastapi.responses import FileResponse

from .embeddings import validate_and_normalize
from .errors import WispError
from .exploration_store import ExplorationStore


def model_readiness(engine, payload, check=lambda: None, progress=lambda *_: None):
    if set(payload) - {"model_key", "request_id"}:
        raise WispError("invalid_readiness_request", "Choose one supported model to check.", status_code=422)
    key = payload.get("model_key", "nomic")
    if not isinstance(key, str):
        raise WispError("model_not_configured", "Choose one of the supported model profiles.", status_code=422)
    provider = engine.model_providers.get(key)
    if provider is None:
        raise WispError("model_not_configured", "Choose one of the supported model profiles.", status_code=422)
    check()
    progress("checking local model", 0, 1)
    identity = str(provider.model_identity())
    configuration = engine.provider_configuration(provider)
    vector = provider.embed_query("A short passage for checking the local embedding model.")
    validate_and_normalize([vector], expected_rows=1, expected_dimension=provider.dimension)
    check()
    if str(provider.model_identity()) != identity or engine.provider_configuration(provider) != configuration:
        raise WispError("model_identity_changed", "The model changed during the check. Check it again before preparing sources.", status_code=409)
    return {"status": "ready", "model_key": key, "name": provider.model_name,
            "dimension": provider.dimension, "identity": identity, "configuration": configuration,
            "message": "The installed model returned a valid embedding. Source preparation is available."}


def register_exploration_routes(app):
    worker = app.state.analysis_service
    analysis = worker.analysis
    state = ExplorationStore(app.state.workspace_store, analysis)
    app.state.exploration_store = state

    def corpus_fingerprint(payload):
        ids = payload.get("book_ids")
        if not isinstance(ids, list) or not 1 <= len(ids) <= 32 or any(not isinstance(item, str) for item in ids) or len(set(ids)) != len(ids):
            raise WispError("invalid_map_sources", "Choose 1–32 distinct prepared source indexes.", status_code=422)
        return worker._fingerprint("analysis", payload)

    def frozen_fingerprint(payload):
        saved = worker.experiments.get(payload.get("experiment_id", ""))
        return {"experiment_id": saved["experiment_id"], "experiment_sha256": saved["experiment_sha256"]}

    worker.register_job_handler("exploration_map", lambda payload, check, progress: analysis.prepare_map(payload, check=check, progress=progress), fingerprint=corpus_fingerprint)
    worker.register_job_handler("exploration_query", lambda payload, check, progress: analysis.preview_query(payload["experiment_id"], payload["query"], check=check, progress=progress), fingerprint=frozen_fingerprint)
    worker.register_job_handler("model_readiness", lambda payload, check, progress: model_readiness(app.state.engine, payload, check, progress))
    def export_work(payload, check, progress):
        result = analysis.export_exploration(payload["experiment_id"], shortlist=payload.get("shortlist"), check=check, progress=progress)
        result["artifact"]["path"] = str(analysis.export_artifact(result["export_id"]))
        return result

    worker.register_job_handler("exploration_export", export_work, fingerprint=frozen_fingerprint)

    @app.get("/v1/workspace/recent")
    def recent():
        with app.state.workspace_store._read_connection() as connection:
            row = connection.execute("""SELECT s.id,s.project_id,s.name,s.current_revision,ss.created_at
                FROM sessions s JOIN session_snapshots ss ON ss.session_id=s.id AND ss.revision=s.current_revision
                ORDER BY ss.created_at DESC,s.id DESC LIMIT 1""").fetchone()
        return {"session": {"session_id": row["id"], "project_id": row["project_id"], "name": row["name"],
                            "revision": row["current_revision"], "updated_at": row["created_at"]} if row else None}

    @app.post("/v1/models/readiness/jobs", status_code=202)
    def readiness(payload: dict = Body(...)):
        return worker.submit_operation("model_readiness", payload)

    @app.post("/v1/explorations/jobs", status_code=202)
    def prepare(payload: dict = Body(...)):
        if set(payload) - {"book_ids", "embedding_id", "seed", "request_id"}:
            raise WispError("invalid_map_request", "Map preparation accepts source indexes, the saved collection and a request key.", status_code=422)
        return worker.submit_operation("exploration_map", payload)

    @app.get("/v1/explorations/{experiment_id}/points")
    def points(experiment_id: str, offset: int = Query(0, ge=0), limit: int = Query(1000, ge=1, le=1000)):
        return analysis.map_points(experiment_id, offset=offset, limit=limit)

    @app.post("/v1/explorations/{experiment_id}/query/jobs", status_code=202)
    def query(experiment_id: str, payload: dict = Body(...)):
        request = {"experiment_id": experiment_id, "query": deepcopy(payload), "request_id": payload.get("request_id", "")}
        return worker.submit_operation("exploration_query", request)

    @app.post("/v1/explorations/{experiment_id}/queries/{preview_id}/save")
    def save_query(experiment_id: str, preview_id: str):
        return analysis.save_preview(experiment_id, preview_id)

    @app.get("/v1/explorations/{experiment_id}/passages/{passage_id}/surrounding")
    def surrounding(experiment_id: str, passage_id: str, before: int = Query(1, ge=0, le=5), after: int = Query(1, ge=0, le=5)):
        return analysis.read_surrounding(experiment_id, passage_id, before=before, after=after)

    @app.post("/v1/explorations/{experiment_id}/export/jobs", status_code=202)
    def export(experiment_id: str, payload: dict = Body(default={})):
        if set(payload) - {"project_id", "expected_revision", "request_id"}:
            raise WispError("invalid_research_export", "Choose a completed exploration and optional project shortlist.", status_code=422)
        shortlist = None
        if payload.get("project_id"):
            saved_state = state.get(payload["project_id"])
            if type(payload.get("expected_revision")) is not int or saved_state["revision"] != payload["expected_revision"]:
                raise WispError("revision_conflict", "Refresh the saved project before exporting its shortlist.", status_code=409)
            shortlist = {"project_id": payload["project_id"], "revision": saved_state["revision"], "bookmarks": deepcopy(saved_state["bookmarks"])}
        return worker.submit_operation("exploration_export", {"experiment_id": experiment_id,
            "shortlist": shortlist, "request_id": payload.get("request_id", "")})

    @app.get("/v1/research/exports/{export_id}/artifact")
    def export_artifact(export_id: str):
        path = analysis.export_artifact(export_id)
        return FileResponse(path, media_type="application/zip", filename=path.name)

    @app.get("/v1/projects/{project_id}/exploration")
    def get_state(project_id: str):
        return state.get(project_id)

    @app.post("/v1/projects/{project_id}/exploration")
    def save_state(project_id: str, payload: dict = Body(...)):
        return state.change(project_id, "save", payload)

    @app.post("/v1/projects/{project_id}/exploration/bookmarks")
    def bookmark(project_id: str, payload: dict = Body(...)):
        return state.change(project_id, "bookmark", payload)

    @app.delete("/v1/projects/{project_id}/exploration/bookmarks/{bookmark_id}")
    def unbookmark(project_id: str, bookmark_id: str, payload: dict = Body(...)):
        return state.change(project_id, "unbookmark", payload, bookmark_id)
