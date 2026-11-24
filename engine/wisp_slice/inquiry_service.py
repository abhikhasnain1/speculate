"""Authenticated existing-server routes for the connected reading workflow."""
from fastapi import Body, Query
from fastapi.responses import FileResponse

from .experiments import digest
from .inquiry_store import InquiryStore
from .inquiry_workflows import InquiryWorkflows


def register_inquiry_routes(app):
    worker = app.state.analysis_service
    state = InquiryStore(app.state.workspace_store, worker.analysis, app.state.candidate_store,
                         app.state.transformation_history, getattr(app.state, "inquiry_analysis", None))
    workflows = InquiryWorkflows(state, app.state.retrieval_history, app.state.engine)
    app.state.inquiry_store, app.state.inquiry_workflows = state, workflows
    worker.register_job_handler("inquiry_wordbank", workflows.prepare, fingerprint=lambda p: {"captured_request_sha256": digest(p)})
    worker.register_job_handler("inquiry_export", workflows.export, fingerprint=lambda p: {"captured_request_sha256": digest(p)})

    @app.get("/v1/projects/{project_id}/inquiry")
    def inquiry(project_id: str):
        return {"inquiry": state.get(project_id)}

    @app.get("/v1/projects/{project_id}/inquiry/revisions/{revision}")
    def inquiry_revision(project_id: str, revision: int):
        return {"inquiry": state.get(project_id, revision)}

    @app.post("/v1/projects/{project_id}/inquiry/pair")
    def pair(project_id: str, payload: dict = Body(...)):
        return {"inquiry": state.change(project_id, "pair", payload)}

    @app.post("/v1/projects/{project_id}/inquiry/notes")
    def note(project_id: str, payload: dict = Body(...)):
        return {"inquiry": state.change(project_id, "note", payload)}

    @app.delete("/v1/projects/{project_id}/inquiry/notes/{note_id}")
    def remove_note(project_id: str, note_id: str, payload: dict = Body(...)):
        return {"inquiry": state.change(project_id, "remove_note", payload, note_id)}

    @app.post("/v1/projects/{project_id}/inquiry/wordbank/jobs", status_code=202)
    def prepare_wordbank(project_id: str, payload: dict = Body(...)):
        frozen = state.freeze_job(project_id, "wordbank", payload, workflows.preparation_request)
        return worker.submit_operation("inquiry_wordbank", frozen)

    @app.post("/v1/projects/{project_id}/inquiry/adoptions")
    def adopt(project_id: str, payload: dict = Body(...)):
        result = state.change(project_id, "adopt", payload)
        preview = state.preview(payload["preview_id"])
        return {"inquiry": result, "wordbank": preview["wordbank"]}

    @app.post("/v1/projects/{project_id}/inquiry/captures")
    def capture(project_id: str, payload: dict = Body(...)):
        return {"inquiry": state.change(project_id, "capture", payload)}

    @app.get("/v1/projects/{project_id}/inquiry/report")
    def report(project_id: str, revision: int | None = Query(None, ge=0)):
        return {"report": workflows.report(state.get(project_id, revision))}

    @app.post("/v1/projects/{project_id}/inquiry/export/jobs", status_code=202)
    def export(project_id: str, payload: dict = Body(...)):
        frozen = state.freeze_job(project_id, "export", payload, workflows.export_request)
        return worker.submit_operation("inquiry_export", frozen)

    @app.get("/v1/inquiry/exports/{export_id}/artifact")
    def artifact(export_id: str):
        path = workflows.export_artifact(export_id)
        return FileResponse(path, media_type="application/zip", filename=path.name)
