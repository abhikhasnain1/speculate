"""FastAPI loopback service consumed by the Speculate desktop app."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from fastapi import FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .constants import MAX_SENTENCES_PER_CHUNK, MAX_TOP_K
from .engine import WispEngine
from .errors import WispError
from .pos import MAX_POEM_CHARACTERS, MAX_POEM_OCCURRENCES
from .storage import CacheStore
from .workspace import MAX_NAME_CHARACTERS, WorkspaceStore


class InspectRequest(BaseModel):
    path: Annotated[str, Field(min_length=1, max_length=32_768)]


class IndexRequest(BaseModel):
    model_key: str | None = None
    path: Annotated[str, Field(min_length=1, max_length=32_768)]
    selected_section_ids: Annotated[list[str], Field(min_length=1, max_length=10_000)]
    expected_inspection_id: Annotated[
        str,
        Field(pattern=r"^inspection-[0-9a-f]{20}$"),
    ]
    sentences_per_chunk: Annotated[
        int,
        Field(strict=True, ge=0, le=MAX_SENTENCES_PER_CHUNK),
    ] = 0


class ProbeRequest(BaseModel):
    book_ids: Annotated[list[str], Field(min_length=1, max_length=32)]
    probe: Annotated[str, Field(min_length=1, max_length=500)]
    top_k: Annotated[int, Field(strict=True, ge=1, le=MAX_TOP_K)] = 5
    retrieval_mode: Literal["per_book", "combined"] = "per_book"
    embedding_id: str | None = None


class PoemOccurrence(BaseModel):
    occurrence: Annotated[int, Field(strict=True, ge=0)]
    start: Annotated[int, Field(strict=True, ge=0)]
    end: Annotated[int, Field(strict=True, gt=0)]


class TagPoemRequest(BaseModel):
    text: Annotated[str, Field(strict=True, max_length=MAX_POEM_CHARACTERS)]
    occurrences: Annotated[list[PoemOccurrence], Field(max_length=MAX_POEM_OCCURRENCES)]


class TrailRequest(BaseModel):
    occurrences: Annotated[list[dict[str, Any]], Field(max_length=MAX_POEM_OCCURRENCES)]
    offset: Annotated[int, Field(strict=True, ge=0)] = 0
    limit: Annotated[int, Field(strict=True, ge=1, le=100)] = 100


class WorkspaceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CreateProjectRequest(WorkspaceRequest):
    name: Annotated[str, Field(strict=True, min_length=1, max_length=MAX_NAME_CHARACTERS)]


class CreateSessionRequest(WorkspaceRequest):
    name: Annotated[str, Field(strict=True, min_length=1, max_length=MAX_NAME_CHARACTERS)]


class SaveSessionSnapshotRequest(WorkspaceRequest):
    expected_revision: Annotated[int, Field(strict=True, ge=0)]
    payload: dict[str, Any] = Field(default_factory=dict)


class PoemSnapshotRequest(WorkspaceRequest):
    name: Annotated[str, Field(strict=True, min_length=1, max_length=MAX_NAME_CHARACTERS)]
    original_text: Annotated[str, Field(strict=True, max_length=MAX_POEM_CHARACTERS)]
    transformed_text: Annotated[str, Field(strict=True, max_length=MAX_POEM_CHARACTERS)]
    occurrences: Annotated[
        list[dict[str, Any]],
        Field(max_length=MAX_POEM_OCCURRENCES),
    ] = Field(default_factory=list)
    provenance: dict[str, Any] = Field(default_factory=dict)
    session_payload: dict[str, Any] = Field(default_factory=dict)
    authors: list[str] | None = None
    metadata: dict[str, Any] | None = None
    embedding_snapshot: dict[str, Any] | None = None


class VariantParent(WorkspaceRequest):
    poem_id: str
    revision: Annotated[int, Field(strict=True, ge=1)]


class CreatePoemRequest(PoemSnapshotRequest):
    variant_of: VariantParent | None = None


class StandalonePoemRequest(CreatePoemRequest):
    session_id: str | None = None


class PoemMetadataRequest(WorkspaceRequest):
    title: Annotated[str, Field(min_length=1, max_length=MAX_NAME_CHARACTERS)]
    authors: list[str] = Field(default_factory=list)
    metadata: dict[str, Any] = Field(default_factory=dict)
    expected_revision: Annotated[int, Field(strict=True, ge=1)]


class SavePoemRevisionRequest(PoemSnapshotRequest):
    expected_revision: Annotated[int, Field(strict=True, ge=1)]


def create_app(
    engine: WispEngine | None = None,
    *,
    workspace_store: WorkspaceStore | None = None,
    cache_store: CacheStore | None = None,
    runtime=None,
) -> FastAPI:
    resolved_engine = engine or WispEngine()
    if cache_store is None:
        engine_store = getattr(resolved_engine, "store", None)
        cache_store = engine_store if isinstance(engine_store, CacheStore) else CacheStore()
    if workspace_store is None:
        workspace_store = WorkspaceStore(cache_store.root)
    app = FastAPI(
        title="Wisp Rapid EPUB Engine",
        version="0.1.0",
        docs_url=None,
        redoc_url=None,
    )
    app.state.engine = resolved_engine
    app.state.cache_store = cache_store
    app.state.workspace_store = workspace_store
    from .data_operations import DataOperationGate
    app.state.data_operation_gate = DataOperationGate()
    from .retrieval_history import RetrievalHistory
    app.state.retrieval_history = RetrievalHistory(cache_store.root)
    app.add_middleware(
        TrustedHostMiddleware,
        allowed_hosts=["127.0.0.1", "localhost", "testserver"],
    )

    @app.middleware("http")
    async def guard_local_request(request: Request, call_next):
        if request.headers.get("origin") is not None:
            return JSONResponse(
                status_code=403,
                content={
                    "detail": {
                        "code": "browser_origin_rejected",
                        "message": "Browser-origin requests are not accepted by the local development service.",
                    }
                },
            )
        try:
            return await call_next(request)
        except Exception:
            # Catch outside Starlette's error middleware so exception messages that
            # may contain local paths never reach Uvicorn's traceback logger.
            return JSONResponse(
                status_code=500,
                content={
                    "detail": {
                        "code": "internal_error",
                        "message": "The local service failed without exposing source details.",
                    }
                },
            )

    @app.exception_handler(WispError)
    async def handle_wisp_error(_request: Request, exc: WispError) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.as_detail()})

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(_request: Request, exc: RequestValidationError) -> JSONResponse:
        # Deliberately omit Pydantic's `input` field, which could contain a local path.
        errors = [
            {"location": list(error.get("loc", ())), "message": error.get("msg"), "type": error.get("type")}
            for error in exc.errors()
        ]
        return JSONResponse(
            status_code=422,
            content={
                "detail": {
                    "code": "invalid_request",
                    "message": "The request does not match the local API contract.",
                    "errors": errors,
                }
            },
        )

    @app.get("/health")
    def health() -> dict[str, object]:
        if runtime is not None and runtime.state != "READY":
            return runtime.health()
        from .runtime import workspace_identity
        return {**app.state.engine.health(), "workspace_identity": workspace_identity(app.state.cache_store.root)}

    @app.post("/v1/books/inspect")
    def inspect_book(request: InspectRequest) -> dict[str, object]:
        return app.state.engine.inspect_book(request.path)

    @app.post("/v1/books/index")
    def index_book(request: IndexRequest) -> dict[str, object]:
        options = {"model_key": request.model_key} if request.model_key is not None else {}
        return app.state.engine.index_book(
            request.path,
            request.selected_section_ids,
            request.expected_inspection_id,
            sentences_per_chunk=request.sentences_per_chunk,
            **options,
        )

    @app.get("/v1/books")
    def list_books() -> dict[str, object]:
        return {"books": app.state.cache_store.list_books()}

    @app.get("/v1/books/{book_id}")
    def get_book(book_id: str) -> dict[str, object]:
        return {"book": app.state.cache_store.get_book_summary(book_id)}

    @app.post("/v1/probes/run")
    def run_probe(request: ProbeRequest) -> dict[str, object]:
        indexes = []
        if request.embedding_id is not None:
            app.state.library_store.assert_active("embedding", request.embedding_id)
            saved = app.state.library_store.get_embedding(request.embedding_id, verify=True)
            if set(saved["book_ids"]) != set(request.book_ids):
                raise WispError("embedding_selection_changed", "The selected books do not match this saved embedding.", status_code=409)
        if isinstance(app.state.engine, WispEngine):
            for book_id in request.book_ids:
                checksums = app.state.cache_store.artifact_checksums(book_id)
                indexes.append({"book_id": book_id, "metadata": app.state.cache_store.get_book_summary(book_id),
                                "checksums": checksums})
        if request.retrieval_mode == "per_book":
            result = app.state.engine.run_probe(request.book_ids, request.probe, request.top_k)
        else:
            result = app.state.engine.run_probe(request.book_ids, request.probe, request.top_k, retrieval_mode=request.retrieval_mode)
        result["retrieval_mode"] = request.retrieval_mode
        if request.embedding_id is not None:
            result["embedding_snapshot"] = saved
        if isinstance(app.state.engine, WispEngine):
            if any(app.state.cache_store.artifact_checksums(index["book_id"]) != index["checksums"] for index in indexes):
                raise WispError("cache_changed", "An index changed during retrieval. Run the probe again to preserve exact evidence.", status_code=409)
            result = app.state.retrieval_history.record(result, input_probe=request.probe, indexes=indexes,
                extraction_model=str(getattr(app.state.engine.pos_extractor, "model_name", "unavailable")))
        return result

    @app.get("/v1/models")
    def list_models():
        return app.state.engine.model_catalog()

    @app.get("/v1/retrievals/{retrieval_id}")
    def get_retrieval(retrieval_id: str):
        return {"retrieval": app.state.retrieval_history.get(retrieval_id)}

    @app.post("/v1/composition/trail")
    def composition_trail(request: TrailRequest):
        return app.state.retrieval_history.trail(**request.model_dump())

    @app.get("/v1/poems/{poem_id}/trail")
    def poem_trail(poem_id: str, snapshot_revision: int | None = Query(default=None, ge=1),
                   offset: int = Query(default=0, ge=0), limit: int = Query(default=100, ge=1, le=100)):
        poem = (app.state.workspace_store.get_poem_revision(poem_id, snapshot_revision) if snapshot_revision is not None
                else app.state.workspace_store.get_poem(poem_id))
        return app.state.retrieval_history.trail(poem["occurrences"], offset=offset, limit=limit)

    @app.post("/v1/poems/tag")
    def tag_poem(request: TagPoemRequest) -> dict[str, object]:
        return app.state.engine.tag_poem(
            request.text,
            [occurrence.model_dump() for occurrence in request.occurrences],
        )

    @app.get("/v1/workspace")
    def get_workspace() -> dict[str, object]:
        result = app.state.workspace_store.snapshot()
        result["books"] = app.state.cache_store.list_books()
        return result

    @app.get("/v1/projects")
    def list_projects() -> dict[str, object]:
        return {"projects": app.state.workspace_store.list_projects()}

    @app.post("/v1/projects", status_code=201)
    def create_project(request: CreateProjectRequest) -> dict[str, object]:
        return {"project": app.state.workspace_store.create_project(request.name)}

    @app.get("/v1/projects/{project_id}")
    def get_project(project_id: str) -> dict[str, object]:
        return {"project": app.state.workspace_store.get_project(project_id)}

    @app.post("/v1/projects/{project_id}/sessions", status_code=201)
    def create_session(project_id: str, request: CreateSessionRequest) -> dict[str, object]:
        return {
            "session": app.state.workspace_store.create_session(project_id, request.name),
        }

    @app.get("/v1/sessions")
    def list_sessions() -> dict[str, object]:
        return {"sessions": app.state.workspace_store.list_sessions()}

    @app.get("/v1/sessions/{session_id}")
    def get_session(session_id: str) -> dict[str, object]:
        return {"session": app.state.workspace_store.get_session(session_id)}

    @app.post("/v1/sessions/{session_id}/snapshots", status_code=201)
    def save_session_snapshot(
        session_id: str,
        request: SaveSessionSnapshotRequest,
    ) -> dict[str, object]:
        snapshot = app.state.workspace_store.save_session_snapshot(
            session_id,
            expected_revision=request.expected_revision,
            payload=request.payload,
        )
        session = app.state.workspace_store.get_session(session_id)
        # A second client may append after our transaction but before this
        # response is assembled.  Report the exact revision committed by this
        # request so the next write conflicts instead of skipping unseen work.
        session["revision"] = snapshot["revision"]
        session["latest_snapshot"] = snapshot
        return {
            "session": session,
            "snapshot": snapshot,
        }

    @app.get("/v1/sessions/{session_id}/snapshots/{revision}")
    def get_session_snapshot(session_id: str, revision: int) -> dict[str, object]:
        return {
            "snapshot": app.state.workspace_store.get_session_snapshot(session_id, revision),
        }

    @app.get("/v1/poems")
    def list_poems() -> dict[str, object]:
        return {"poems": app.state.workspace_store.list_poems()}

    @app.post("/v1/sessions/{session_id}/poems", status_code=201)
    def create_poem(session_id: str, request: CreatePoemRequest) -> dict[str, object]:
        return {
            "poem": app.state.workspace_store.create_poem(
                session_id,
                name=request.name,
                original_text=request.original_text,
                transformed_text=request.transformed_text,
                occurrences=request.occurrences,
                provenance=request.provenance,
                session_payload=request.session_payload,
                authors=request.authors,
                metadata=request.metadata,
                embedding_snapshot=request.embedding_snapshot,
                variant_of=request.variant_of.model_dump() if request.variant_of else None,
            )
        }

    @app.post("/v1/poems", status_code=201)
    def create_standalone_poem(request: StandalonePoemRequest) -> dict[str, object]:
        return {"poem": app.state.workspace_store.create_poem(**request.model_dump())}

    @app.post("/v1/poems/{poem_id}/metadata", status_code=201)
    def update_poem_metadata(poem_id: str, request: PoemMetadataRequest) -> dict[str, object]:
        return {"poem": app.state.workspace_store.update_poem_metadata(poem_id, **request.model_dump())}

    @app.get("/v1/poems/{poem_id}")
    def get_poem(poem_id: str) -> dict[str, object]:
        return {"poem": app.state.workspace_store.get_poem(poem_id)}

    @app.post("/v1/poems/{poem_id}/revisions", status_code=201)
    def save_poem_revision(
        poem_id: str,
        request: SavePoemRevisionRequest,
    ) -> dict[str, object]:
        return {
            "poem": app.state.workspace_store.save_poem_revision(
                poem_id,
                expected_revision=request.expected_revision,
                name=request.name,
                original_text=request.original_text,
                transformed_text=request.transformed_text,
                occurrences=request.occurrences,
                provenance=request.provenance,
                session_payload=request.session_payload,
                authors=request.authors,
                metadata=request.metadata,
                embedding_snapshot=request.embedding_snapshot,
            )
        }

    @app.get("/v1/poems/{poem_id}/revisions/{revision}")
    def get_poem_revision(poem_id: str, revision: int) -> dict[str, object]:
        return {
            "poem": app.state.workspace_store.get_poem_revision(poem_id, revision),
        }

    from .library_service import register_library_routes

    register_library_routes(app)
    from .analysis_service import register_analysis_routes
    register_analysis_routes(app)
    from .candidate_service import register_candidate_routes
    register_candidate_routes(app)
    from .exploration_service import register_exploration_routes
    register_exploration_routes(app)
    from .inquiry_analysis_service import register_inquiry_analysis_routes
    register_inquiry_analysis_routes(app)
    from .inquiry_service import register_inquiry_routes
    register_inquiry_routes(app)
    from .publishing_studio_service import register_publishing_studio_routes
    register_publishing_studio_routes(app)
    from .v2 import register_v2_routes
    register_v2_routes(app)
    from .data_operations import guard_domain_routes
    guard_domain_routes(app)
    if runtime is not None:
        from .runtime import register_runtime
        register_runtime(app, runtime)
    return app


app = create_app()
