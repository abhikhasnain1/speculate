"""Authenticated, durable analysis routes for captured text and concept lenses."""
from copy import deepcopy

from fastapi import Body, Query

from .inquiry_analysis import InquiryAnalysis, validate_lens_request, validate_probe_request


def register_inquiry_analysis_routes(app):
    worker = app.state.analysis_service
    inquiry = InquiryAnalysis(worker.analysis)
    app.state.inquiry_analysis = inquiry

    def fingerprint(payload):
        return inquiry.fingerprint(payload["experiment_id"])

    worker.register_job_handler("inquiry_probe", lambda payload, check, progress: inquiry.create_probe(
        payload["experiment_id"], payload["request"], check=check, progress=progress), fingerprint=fingerprint)
    worker.register_job_handler("inquiry_lens", lambda payload, check, progress: inquiry.create_lens(
        payload["experiment_id"], payload["request"], check=check, progress=progress), fingerprint=fingerprint)

    @app.post("/v1/explorations/{experiment_id}/probes/jobs", status_code=202)
    def probe_job(experiment_id: str, payload: dict = Body(...)):
        validate_probe_request(payload)
        return worker.submit_operation("inquiry_probe", {"experiment_id": experiment_id,
            "request": deepcopy(payload), "request_id": payload.get("request_id", "")})

    @app.post("/v1/explorations/{experiment_id}/lenses/jobs", status_code=202)
    def lens_job(experiment_id: str, payload: dict = Body(...)):
        validate_lens_request(payload)
        return worker.submit_operation("inquiry_lens", {"experiment_id": experiment_id,
            "request": deepcopy(payload), "request_id": payload.get("request_id", "")})

    @app.get("/v1/explorations/{experiment_id}/probes")
    def probes(experiment_id: str, offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=100)):
        return inquiry.list_records(experiment_id, "probe", offset=offset, limit=limit)

    @app.get("/v1/explorations/{experiment_id}/lenses")
    def lenses(experiment_id: str, offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=100)):
        return inquiry.list_records(experiment_id, "lens", offset=offset, limit=limit)

    @app.get("/v1/explorations/{experiment_id}/comparisons")
    def comparisons(experiment_id: str, offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=100)):
        return inquiry.list_records(experiment_id, "comparison", offset=offset, limit=limit)

    @app.get("/v1/explorations/{experiment_id}/probes/{probe_id}")
    def probe(experiment_id: str, probe_id: str):
        return inquiry.validate_record_for_experiment("probe", probe_id, experiment_id)

    @app.get("/v1/explorations/{experiment_id}/lenses/{lens_id}")
    def lens(experiment_id: str, lens_id: str):
        return inquiry.validate_record_for_experiment("lens", lens_id, experiment_id)

    @app.get("/v1/explorations/{experiment_id}/comparisons/{comparison_id}")
    def comparison(experiment_id: str, comparison_id: str):
        return inquiry.validate_record_for_experiment("comparison", comparison_id, experiment_id)

    @app.post("/v1/explorations/{experiment_id}/probes/compare")
    def compare(experiment_id: str, payload: dict = Body(...)):
        return inquiry.compare(experiment_id, payload)

    @app.get("/v1/explorations/{experiment_id}/lenses/{lens_id}/points")
    def lens_points(experiment_id: str, lens_id: str, offset: int = Query(0, ge=0), limit: int = Query(1000, ge=1, le=1000)):
        return inquiry.lens_points(experiment_id, lens_id, offset=offset, limit=limit)

    @app.post("/v1/explorations/{experiment_id}/lenses/{lens_id}/markers")
    def markers(experiment_id: str, lens_id: str, payload: dict = Body(...)):
        return inquiry.markers(experiment_id, lens_id, payload)

    return inquiry
