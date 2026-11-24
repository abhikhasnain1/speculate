"""Authenticated publishing routes over frozen revisions and durable jobs."""
from fastapi import Body
from fastapi.responses import Response

from .candidate_store import request_key
from .errors import WispError
from .publishing_studio import PublishingStudio


def register_publishing_studio_routes(app):
    jobs = app.state.analysis_service
    studio = PublishingStudio(app.state.workspace_store, jobs.experiments.get_figure)
    app.state.publishing_studio = studio

    def preview_handler(payload, check, progress):
        return {"preview": studio.preview(payload["zine_id"], payload["definition_sha256"], check, progress)}

    def export_handler(payload, check, progress):
        exported = studio.export(payload["zine_id"], payload["preview_sha256"], check, progress)
        publications = studio.publications
        artifacts = {label: str(publications.artifact_path(payload["zine_id"], kind)) for label, kind in (
            ("reader_pdf", "reader"), ("imposed_pdf", "print"), ("manifest", "manifest"), ("font_license", "font_license"))}
        return {"zine": publications.get(payload["zine_id"]), "export": exported, "artifacts": artifacts}

    jobs.register_job_handler("publication_preview", preview_handler,
                              fingerprint=lambda p: {"zine_id": p["zine_id"], "definition_sha256": p["definition_sha256"]})
    jobs.register_job_handler("publication_export", export_handler,
                              fingerprint=lambda p: {"zine_id": p["zine_id"], "preview_sha256": p["preview_sha256"]})

    @app.get("/v1/publishing/drafts")
    def drafts():
        return {"drafts": studio.list("draft")}

    @app.post("/v1/publishing/drafts")
    def save_draft(payload: dict = Body(...)):
        return {"draft": studio.save("draft", payload)}

    @app.get("/v1/publishing/drafts/{draft_id}")
    def draft(draft_id: str):
        return {"draft": studio.get("draft", draft_id)}

    @app.get("/v1/publishing/drafts/{draft_id}/revisions/{revision}")
    def draft_revision(draft_id: str, revision: int):
        return {"draft": studio.get("draft", draft_id, revision)}

    @app.post("/v1/publishing/drafts/{draft_id}/archive")
    def archive_draft(draft_id: str, payload: dict = Body(...)):
        return {"draft": studio.archive("draft", draft_id, payload)}

    @app.get("/v1/publishing/collections")
    def collections():
        return {"collections": studio.list("collection")}

    @app.post("/v1/publishing/collections")
    def save_collection(payload: dict = Body(...)):
        return {"collection": studio.save("collection", payload)}

    @app.get("/v1/publishing/collections/{collection_id}")
    def collection(collection_id: str):
        return {"collection": studio.get("collection", collection_id)}

    @app.get("/v1/publishing/collections/{collection_id}/revisions/{revision}")
    def collection_revision(collection_id: str, revision: int):
        return {"collection": studio.get("collection", collection_id, revision)}

    @app.post("/v1/publishing/collections/{collection_id}/archive")
    def archive_collection(collection_id: str, payload: dict = Body(...)):
        return {"collection": studio.archive("collection", collection_id, payload)}

    @app.get("/v1/publishing/templates")
    def templates():
        return {"templates": studio.list("template")}

    @app.post("/v1/publishing/templates")
    def save_template(payload: dict = Body(...)):
        return {"template": studio.save("template", payload)}

    @app.get("/v1/publishing/templates/{template_id}")
    def template(template_id: str):
        return {"template": studio.get("template", template_id)}

    @app.get("/v1/publishing/templates/{template_id}/revisions/{revision}")
    def template_revision(template_id: str, revision: int):
        return {"template": studio.get("template", template_id, revision)}

    @app.post("/v1/publishing/templates/{template_id}/archive")
    def archive_template(template_id: str, payload: dict = Body(...)):
        return {"template": studio.archive("template", template_id, payload)}

    @app.post("/v1/publishing/drafts/{draft_id}/preview/jobs", status_code=202)
    def preview_draft(draft_id: str, payload: dict = Body(...)):
        frozen = studio.freeze(draft_id, payload)
        return jobs.submit_operation("publication_preview", {"zine_id": frozen["zine_id"], "definition_sha256": frozen["definition_sha256"],
                                                              "idempotency_key": payload["idempotency_key"]})

    @app.post("/v1/zines/{zine_id}/preview/jobs", status_code=202)
    def preview_edition(zine_id: str, payload: dict = Body(...)):
        if set(payload) != {"definition_sha256", "idempotency_key"}:
            raise WispError("invalid_publication_request", "Choose an exact saved edition and a request key.")
        request_key(payload["idempotency_key"])
        saved = studio.publications.get(zine_id)
        if saved["definition_sha256"] != payload["definition_sha256"]:
            raise WispError("publication_changed", "The selected edition does not match this preview request.", status_code=409)
        return jobs.submit_operation("publication_preview", {"zine_id": zine_id, **payload})

    @app.get("/v1/zines/{zine_id}/preview")
    def preview(zine_id: str):
        return {"preview": studio.get_preview(zine_id)}

    @app.get("/v1/zines/{zine_id}/preview/pages/{page_number}", response_class=Response,
             responses={200: {"content": {"image/png": {}}, "description": "Checksum-verified preview page"}})
    def preview_page(zine_id: str, page_number: int):
        return Response(studio.page_bytes(zine_id, page_number), media_type="image/png",
                        headers={"Cache-Control": "private, no-store"})

    @app.post("/v1/zines/{zine_id}/export/jobs", status_code=202)
    def export_edition(zine_id: str, payload: dict = Body(...)):
        if set(payload) != {"preview_sha256", "idempotency_key"}:
            raise WispError("invalid_publication_request", "Export the exact reviewed preview with a request key.")
        request_key(payload["idempotency_key"])
        preview = studio.get_preview(zine_id)
        if preview["preview_sha256"] != payload["preview_sha256"]:
            raise WispError("publication_changed", "The selected preview does not match this export request.", status_code=409)
        return jobs.submit_operation("publication_export", {"zine_id": zine_id, **payload})
