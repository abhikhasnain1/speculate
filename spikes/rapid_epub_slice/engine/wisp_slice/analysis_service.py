"""A single bounded research worker and loopback routes, separate from writing."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager, nullcontext
from copy import deepcopy
import threading
import time
import uuid
from typing import Any

from fastapi import Body, Query

from .analysis import AnalysisEngine, validate_request, MAX_VECTOR_BYTES
from .errors import WispError
from .experiments import ExperimentStore, MAX_SNAPSHOT_BYTES, digest
from .durable_jobs import DurableJobs
from .candidate_store import encode
from .data_operations import read_only_route

MAX_QUEUED_JOBS = 4
MAX_RETAINED_JOBS = 32


class AnalysisService:
    """Cooperative cancellation at provider/batch boundaries, never forced kills.

    At most one numerical/model job runs and three wait. Requests, attempts and
    terminal results are durable; interrupted jobs require an explicit retry.
    """
    def __init__(self, engine: Any, cache_store: Any, library: Any = None, *, workspace: Any = None, retrieval_history: Any = None, operation_gate: Any = None) -> None:
        self.engine = engine
        self.workspace, self.retrieval_history = workspace, retrieval_history
        self.experiments = ExperimentStore(cache_store.root)
        self.analysis = AnalysisEngine(engine, cache_store, self.experiments, library)
        self.operation_gate = operation_gate
        self.durable = DurableJobs(cache_store.root)
        self._handlers: dict[str, Any] = {}
        self._fingerprinters: dict[str, Any] = {}
        self._maintenance_kinds: set[str] = set()
        self._executor: ThreadPoolExecutor | None = None
        self._lock = threading.RLock()
        self._jobs: dict[str, dict] = {}
        self._closed = False

    def submit(self, payload: dict) -> dict:
        request = validate_request(payload)
        return self._submit("analysis", request, lambda check, progress: self.analysis.run(request, check=check, progress=progress))

    def submit_model_index(self, payload: dict) -> dict:
        if set(payload) - {"book_ids", "model_key", "request_id"}:
            raise WispError("invalid_model_index_request", "The model-index request contains unsupported settings.", status_code=422)
        ids, key = payload.get("book_ids"), payload.get("model_key")
        if not isinstance(ids, list) or not 1 <= len(ids) <= 32 or any(not isinstance(x, str) or len(x) > 64 for x in ids) or len(set(ids)) != len(ids) or not isinstance(key, str) or not 1 <= len(key) <= 64:
            raise WispError("invalid_model_index_request", "Choose 1–32 distinct indexes and a configured model.", status_code=422)
        return self._submit("model_index", payload, lambda check, progress: self.engine.reindex_passages(
            ids, key, check_cancel=check, progress=lambda completed, total: progress("embedding exact source passages", completed, total)))

    def submit_context(self, experiment_id: str, passage_id: str, payload: dict) -> dict:
        if set(payload) - {"model_index", "query_index", "sentence_index", "reference_k", "request_id"}:
            raise WispError("invalid_context_settings", "The context request contains unsupported settings.", status_code=422)
        request = {"experiment_id": experiment_id, "passage_id": passage_id, "settings": deepcopy(payload), "request_id": payload.get("request_id", "")}
        return self._submit("context", request, lambda check, progress: self.analysis.context(experiment_id, passage_id, payload, check=check))

    def initialize(self) -> dict:
        """Called once after the production data-root lock has been acquired."""
        return self.durable.initialize()

    def register_job_handler(self, kind: str, handler: Any, *, fingerprint: Any = None, maintenance=False) -> None:
        self._handlers[kind] = handler
        if fingerprint is not None:
            self._fingerprinters[kind] = fingerprint
        if maintenance:
            self._maintenance_kinds.add(kind)

    def submit_operation(self, kind: str, payload: dict) -> dict:
        if kind not in self._handlers:
            raise WispError("job_kind_unavailable", "This kind of background work is unavailable.", status_code=409)
        # Both the worker closure and durable request must analyze the same
        # captured inputs, even if the caller edits its dictionary while queued.
        payload = deepcopy(payload)
        return self._submit(kind, payload, lambda check, progress: self._handlers[kind](payload, check, progress))

    def pending_count(self, *, exclude_kind: str | None = None) -> int:
        with self._lock:
            return sum(job["status"] in ("queued", "running") and job["kind"] != exclude_kind for job in self._jobs.values())

    def _fingerprint(self, kind: str, payload: dict) -> dict:
        if kind in self._fingerprinters:
            return self._fingerprinters[kind](payload)
        if kind == "context":
            snapshot = self.experiments.get(payload["experiment_id"], evidence=True)
            return {"experiment_id": snapshot["experiment_id"], "experiment_sha256": snapshot["experiment_sha256"]}
        if kind not in ("analysis", "model_index"):
            return {}
        # Validate real artifact sizes before hashing a potentially replaced
        # file on the request thread. Text evidence already has a 128 MiB cap.
        for group in (payload.get("book_ids", []), payload.get("comparison_book_ids", [])):
            vector_bytes, text_bytes = 0, 0
            for book_id in group:
                self.analysis.store.get_book_summary(book_id)  # Validates managed ID/path and bounded metadata.
                directory = self.analysis.store.root / "books" / book_id
                try:
                    vector_bytes += (directory / "vectors.npy").stat().st_size
                    text_bytes += (directory / "paragraphs.json").stat().st_size
                except OSError as exc:
                    raise WispError("job_input_unavailable", "An original source index is unavailable. Restore it or choose an available index.", status_code=409) from exc
            if vector_bytes > MAX_VECTOR_BYTES or text_bytes > MAX_SNAPSHOT_BYTES:
                raise WispError("analysis_limit", "Each model selection supports at most 256 MiB of vectors and 128 MiB of text evidence. Choose fewer indexes.", status_code=413)
        ids = list(dict.fromkeys(payload.get("book_ids", []) + payload.get("comparison_book_ids", [])))
        result = {"indexes": [{"book_id": item, "artifact_sha256": self.analysis.store.artifact_checksums(item)} for item in ids]}
        if kind == "analysis" and payload.get("source_experiment_id"):
            source, frozen = self.analysis.source_exploration(payload)
            current = {item["book_id"]: item["artifact_sha256"] for item in result["indexes"]}
            if any(current.get(item["book_id"]) != item["artifact_sha256"] for item in frozen["indexes"]):
                raise WispError("analysis_index_changed", "This saved map's original vectors are unavailable or changed. Its historical results remain readable.", status_code=409)
            result["source_exploration"] = {"experiment_id": source["experiment_id"], "experiment_sha256": digest(source),
                                              "corpus_id": source["corpus_id"], "map_id": source["map_id"]}
        if kind == "model_index":
            provider = self.engine.model_providers.get(payload["model_key"])
            if provider is None:
                raise WispError("model_not_configured", "Choose a configured local model.", status_code=422)
            result["model"] = {"name": provider.model_name, "dimension": provider.dimension,
                               "identity": str(provider.model_identity()), "configuration": self.engine.provider_configuration(provider)}
        return result

    def _work(self, kind: str, payload: dict):
        if kind == "analysis":
            request = validate_request(payload)
            return lambda check, progress: self.analysis.run(request, check=check, progress=progress)
        if kind == "model_index":
            return lambda check, progress: self.engine.reindex_passages(payload["book_ids"], payload["model_key"], check_cancel=check,
                progress=lambda completed, total: progress("embedding exact source passages", completed, total))
        if kind == "context":
            return lambda check, progress: self.analysis.context(payload["experiment_id"], payload["passage_id"], payload["settings"], check=check)
        if kind in self._handlers:
            return lambda check, progress: self._handlers[kind](payload, check, progress)
        raise WispError("job_retry_unavailable", "This older job cannot be retried. Start a new request.", status_code=409)

    def retry(self, identifier: str, payload: dict) -> dict:
        if set(payload) != {"idempotency_key"}:
            raise WispError("invalid_job_retry", "Retry needs a new request key.", status_code=422)
        prior = self.durable.lookup_retry(identifier, key=payload["idempotency_key"])
        if prior is not None:
            return self.get_job(identifier)
        saved = self.durable.get(identifier)
        work = self._work(saved["kind"], saved["request"])
        fingerprint = self._fingerprint(saved["kind"], saved["request"])
        with self._lock:
            self._capacity()
            job, fresh = self.durable.retry(identifier, fingerprint, key=payload["idempotency_key"])
            if fresh:
                self._enqueue(job, work)
            return self.get_job(identifier)

    def _capacity(self):
        if self._closed:
            raise WispError("analysis_service_closed", "The research worker is stopping. Reconnect to the local service.", status_code=503)
        if self.pending_count() >= MAX_QUEUED_JOBS:
            raise WispError("analysis_queue_full", "The research worker has four pending jobs. Cancel one or wait for completion.", status_code=429)

    def _enqueue(self, record, work):
        identifier = record["job_id"]
        self._jobs[identifier] = {**record, "_cancel": threading.Event()}
        if self._executor is None:
            self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="wisp-research")
        self._executor.submit(self._perform, identifier, work)

    def _submit(self, kind: str, payload: dict, work: Any) -> dict:
        request_id = payload.get("idempotency_key", payload.get("request_id", ""))
        if not isinstance(request_id, str) or len(request_id) > 120:
            raise WispError("invalid_request_id", "Research request IDs must be strings up to 120 characters.", status_code=422)
        with self._lock:
            prior = self.durable.lookup(kind, payload, key=request_id)
            if prior is not None:
                return self.get_job(prior["job_id"])
            self._capacity()
            while len(self._jobs) >= MAX_RETAINED_JOBS:
                expired = next((key for key, item in self._jobs.items() if item["status"] not in ("queued", "running")), None)
                if expired is None:
                    break
                del self._jobs[expired]
            job, fresh = self.durable.create(kind, payload, self._fingerprint(kind, payload), key=request_id)
            if fresh:
                self._enqueue(job, work)
            return self.get_job(job["job_id"])

    def _perform(self, identifier: str, work: Any) -> None:
        # Queue submission itself may still own the maintenance gate for a few
        # microseconds. Wait cooperatively before touching durable job state.
        kind = self._jobs[identifier]["kind"]
        while True:
            if self.operation_gate is not None:
                while self.operation_gate.status()["maintenance"]:
                    time.sleep(0.01)
            gate = self.operation_gate.operation() if self.operation_gate is not None and kind not in self._maintenance_kinds else nullcontext()
            try:
                with gate:
                    self._perform_guarded(identifier, work)
                return
            except WispError as exc:
                # A maintenance operation won the tiny acquisition race. Keep
                # the request queued until that snapshot has finished.
                if exc.code != "workspace_maintenance":
                    raise

    def _perform_guarded(self, identifier: str, work: Any) -> None:
        def check() -> None:
            if self._jobs[identifier]["_cancel"].is_set():
                raise WispError("analysis_cancelled", "Research cancelled; any completed immutable snapshots remain available.", status_code=409)

        def progress(stage: str, completed: int, total: int) -> None:
            with self._lock:
                self._jobs[identifier]["progress"] = {"stage": stage, "completed": completed, "total": total}

        try:
            check()
            with self._lock:
                self._jobs[identifier].update(self.durable.update(identifier, event="started", status="running"))
                job = self._jobs[identifier]
            if encode(job["fingerprint"])[1] != encode(self._fingerprint(job["kind"], job["request"]))[1]:
                raise WispError("job_inputs_changed", "The original job inputs changed while it waited. Start a new job.", status_code=409)
            result = work(check, progress)
            if job["kind"] in ("book_index", "group_index", "backup_import") and encode(job["fingerprint"])[1] != encode(self._fingerprint(job["kind"], job["request"]))[1]:
                raise WispError("job_inputs_changed", "The reviewed source, group or model changed during preparation. Start a new job with the current inputs.", status_code=409)
            # A cancellation racing the atomic save preserves the completed
            # snapshot without installing it as a new active UI result.
            with self._lock:
                check()
                job = self._jobs[identifier]
                job["status"] = "completed"
                job["progress"] = {"stage": "complete", "completed": 1, "total": 1}
                if job["kind"] == "analysis":
                    job["experiment_id"] = result["experiment_id"]
                    persisted = {"experiment_id": result["experiment_id"]}
                else:
                    job["result"] = result
                    persisted = {"result_ref": result["context_id"]} if job["kind"] == "context" else {"result": result}
                self.durable.update(identifier, event="completed", status="completed", progress=job["progress"], **persisted)
        except WispError as exc:
            with self._lock:
                job = self._jobs[identifier]
                job["status"] = "cancelled" if exc.code == "analysis_cancelled" else "failed"
                job["error"] = exc.as_detail()
                self.durable.update(identifier, event=job["status"], status=job["status"], error=job["error"], progress=job["progress"])
        except Exception:
            # Provider/OS exceptions may contain private texts or paths.
            with self._lock:
                self._jobs[identifier].update(status="failed", error={"code": "analysis_failed", "message": "Research could not finish. Existing experiments and composition are unchanged."})
                try:
                    self.durable.update(identifier, event="failed", status="failed", error=self._jobs[identifier]["error"])
                except Exception:
                    pass  # Last durable running state becomes interrupted on restart.

    def get_job(self, identifier: str) -> dict:
        with self._lock:
            if identifier not in self._jobs:
                saved = self.durable.get(identifier)
            else:
                saved = self._jobs[identifier]
            result = deepcopy({key: value for key, value in saved.items() if not key.startswith("_") and key not in ("request", "fingerprint", "name", "schema_version", "snapshot_sha256", "state")})
            if "result_ref" in result and "result" not in result:
                result["result"] = self.experiments.get_document(result["result_ref"])
            return result

    def cancel(self, identifier: str) -> dict:
        with self._lock:
            self.get_job(identifier)
            job = self._jobs.get(identifier)
            if job is None:
                return self.get_job(identifier)
            if job["status"] in ("queued", "running"):
                job["_cancel"].set()
                job["cancel_requested"] = True
                self.durable.update(identifier, event="cancel_requested", cancel_requested=True)
            return self.get_job(identifier)

    def pin_figure(self, experiment_id: str, options: dict) -> dict:
        from .research_figures import freeze_figure

        options = deepcopy(options)
        if any(key in options for key in ("telescope", "trail", "data", "provenance")):
            raise WispError("untrusted_figure_data", "Figures must use server-resolved experimental evidence.", status_code=422)
        kind = options.get("kind", options.get("view", "compass"))
        if kind in ("telescope", "context"):
            context = self.experiments.get_document(options.get("context_id", ""))
            if context.get("experiment_id") != experiment_id:
                raise WispError("figure_context_mismatch", "The context belongs to a different experiment.", status_code=409)
            options["telescope"] = context
            options["kind"] = "telescope"
            options["run_index"] = context["model_index"]
            options["query_indices"] = [context["settings"]["query_index"]]
        elif kind == "trail":
            if self.workspace is None or self.retrieval_history is None:
                raise WispError("trail_unavailable", "Saved composition history is unavailable.", status_code=409)
            revision, occurrence = options.get("poem_revision"), options.get("selected_occurrence")
            if type(revision) is not int or revision < 1:
                raise WispError("invalid_trail_poem", "Pin a positive saved poem revision.", status_code=422)
            poem = self.workspace.get_poem_revision(options.get("poem_id", ""), revision)
            words = poem["occurrences"]
            if occurrence is not None:
                if type(occurrence) is not int or occurrence < 0:
                    raise WispError("invalid_trail_occurrence", "Choose a saved composition occurrence.", status_code=422)
                words = [word for word in words if word.get("kind", "word") == "word" and word.get("occurrence") == occurrence]
                if not words:
                    raise WispError("invalid_trail_occurrence", "This occurrence is absent from the saved poem revision.", status_code=404)
            options["trail"] = {**self.retrieval_history.trail(words, limit=100), "poem_id": options["poem_id"],
                                "poem_revision": revision, "poem_snapshot_sha256": poem.get("snapshot_sha256"), "selected_occurrence": occurrence}
        experiment = self.experiments.get(experiment_id, evidence=True)
        figure = freeze_figure(experiment, options)
        if len(experiment["figures"]) >= 64 and figure["figure_id"] not in {item["figure_id"] for item in experiment["figures"]}:
            raise WispError("experiment_figure_limit", "An experiment supports at most 64 pinned figures.", status_code=422)
        self.experiments.put_figure(figure)
        return {"figure_id": figure["figure_id"], "figure": figure}

    def close(self) -> None:
        with self._lock:
            self._closed = True
            for job in self._jobs.values():
                if job["status"] in ("queued", "running"):
                    job["_cancel"].set()
            if self._executor:
                self._executor.shutdown(wait=False, cancel_futures=True)


def register_analysis_routes(app: Any) -> None:
    service = AnalysisService(app.state.engine, app.state.cache_store, getattr(app.state, "library_store", None),
                              workspace=getattr(app.state, "workspace_store", None), retrieval_history=getattr(app.state, "retrieval_history", None),
                              operation_gate=getattr(app.state, "data_operation_gate", None))
    app.state.analysis_service = service
    prior_lifespan = app.router.lifespan_context

    @asynccontextmanager
    async def research_lifespan(application):
        async with prior_lifespan(application):
            try:
                yield
            finally:
                service.close()

    app.router.lifespan_context = research_lifespan

    @app.post("/v1/analysis/jobs", status_code=202)
    def submit_analysis(payload: dict = Body(...)):
        return service.submit(payload)

    @app.get("/v1/analysis/jobs/{job_id}")
    @read_only_route
    def analysis_job(job_id: str):
        return service.get_job(job_id)

    @app.delete("/v1/analysis/jobs/{job_id}")
    def cancel_analysis_job(job_id: str):
        return service.cancel(job_id)

    @app.post("/v1/models/index", status_code=202)
    def model_index(payload: dict = Body(...)):
        return service.submit_model_index(payload)

    @app.get("/v1/experiments")
    def list_experiments():
        return {"experiments": service.experiments.list()}

    @app.get("/v1/experiments/{experiment_id}")
    def get_experiment(experiment_id: str):
        return service.experiments.get(experiment_id)

    @app.post("/v1/experiments/{experiment_id}/save")
    def save_experiment(experiment_id: str, payload: dict = Body(...)):
        if set(payload) - {"name", "selected_passage_ids", "view_settings"}:
            raise WispError("invalid_experiment_save", "The experiment save contains unsupported fields.", status_code=422)
        return service.experiments.save(experiment_id, payload.get("name", ""),
                                        selected_passage_ids=payload.get("selected_passage_ids"), view_settings=payload.get("view_settings"))

    @app.get("/v1/experiments/{experiment_id}/passages")
    def page_passages(experiment_id: str, offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=100), book_id: str | None = None):
        return service.analysis.passages(experiment_id, offset=offset, limit=limit, book_id=book_id)

    @app.get("/v1/experiments/{experiment_id}/passages/{passage_id}")
    def passage(experiment_id: str, passage_id: str):
        return service.analysis.passage(experiment_id, passage_id)

    @app.get("/v1/experiments/{experiment_id}/passages/{passage_id}/neighbors")
    def neighbors(experiment_id: str, passage_id: str, model: int = Query(0, ge=0, le=1), k: int = Query(10, ge=1, le=50), dimensions: int = Query(2, ge=2, le=3)):
        return service.analysis.neighbors(experiment_id, passage_id, model_index=model, k=k, dimensions=dimensions)

    @app.post("/v1/experiments/{experiment_id}/passages/{passage_id}/context", status_code=202)
    def context(experiment_id: str, passage_id: str, payload: dict = Body(default={})):
        return service.submit_context(experiment_id, passage_id, payload)

    @app.post("/v1/experiments/{experiment_id}/figures")
    def pin_figure(experiment_id: str, payload: dict = Body(...)):
        return service.pin_figure(experiment_id, payload)

    @app.get("/v1/research/figures/{figure_id}")
    def figure(figure_id: str):
        return service.experiments.get_figure(figure_id)
