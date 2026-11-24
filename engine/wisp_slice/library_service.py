"""Versioned, local-only routes connecting the four management spaces.

No route writes arbitrary caller-selected paths. Sources are explicit copies;
publication paths resolve through verified engine-owned artifact identifiers.
"""

from typing import Annotated, Any, Literal

from fastapi import FastAPI
from pydantic import BaseModel, ConfigDict, Field

from .errors import WispError
from .library import LibraryStore
from .publishing import PublicationStore


class RequestModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ImportSource(RequestModel):
    path: Annotated[str, Field(min_length=1, max_length=32768)]


class SourceMetadata(RequestModel):
    title: Annotated[str, Field(min_length=1, max_length=200)]
    authors: list[str] = Field(default_factory=list)
    metadata: dict[str, Any] = Field(default_factory=dict)
    expected_revision: Annotated[int, Field(strict=True, ge=1)]


class IndexIds(RequestModel):
    book_ids: Annotated[list[str], Field(max_length=32)]


class SaveEmbedding(IndexIds):
    name: Annotated[str, Field(min_length=1, max_length=200)]
    group_id: str | None = None
    expected_group_revision: Annotated[int, Field(strict=True, ge=1)] | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class SaveDependencies(IndexIds):
    name: Annotated[str, Field(min_length=1, max_length=200)]


class GroupDefinition(RequestModel):
    name: Annotated[str, Field(min_length=1, max_length=200)]
    entity_type: Literal["book", "poem"]
    filters: Annotated[list[dict[str, Any]], Field(max_length=32)] = Field(default_factory=list)
    match: Literal["all", "any"] = "all"
    member_ids: Annotated[list[str], Field(max_length=500)] = Field(default_factory=list)
    metadata: dict[str, Any] = Field(default_factory=dict)


class GroupRevision(GroupDefinition):
    expected_revision: Annotated[int, Field(strict=True, ge=1)]


class ReviewedSource(RequestModel):
    source_id: str
    selected_section_ids: Annotated[list[str], Field(min_length=1, max_length=10000)]
    expected_inspection_id: str


class GroupIndexRequest(RequestModel):
    expected_revision: Annotated[int, Field(strict=True, ge=1)]
    sources: Annotated[list[ReviewedSource], Field(min_length=1, max_length=32)]
    sentences_per_chunk: Annotated[int, Field(strict=True, ge=0, le=50)] = 0
    model_key: str | None = None


class PoemPin(RequestModel):
    poem_id: str
    revision: Annotated[int, Field(strict=True, ge=1)]


class FigurePin(RequestModel):
    experiment_id: str
    figure_id: str


class ZineDefinition(RequestModel):
    title: Annotated[str, Field(min_length=1, max_length=200)]
    page_size: Literal["A5", "A6", "HALF_LETTER"] = "A5"
    poems: Annotated[list[PoemPin], Field(min_length=1, max_length=50)]
    figures: Annotated[list[FigurePin], Field(max_length=8)] = Field(default_factory=list)


def register_library_routes(app: FastAPI) -> None:
    library = LibraryStore(app.state.cache_store.root)
    publications = PublicationStore(app.state.workspace_store)
    app.state.library_store = library
    app.state.publication_store = publications

    @app.get("/v1/library")
    def library_snapshot():
        # Storage stays lazy: importing the service must never open the default
        # user library. Reconcile journalled moves only when the library is used.
        library.recover_source_trash()
        result = library.snapshot()
        result["poems"] = app.state.workspace_store.list_poems()
        result["zines"] = publications.list()
        return result

    @app.post("/v1/library/refresh")
    def refresh_library():
        return library_snapshot()

    @app.get("/v1/library/sources")
    def list_sources():
        return {"sources": library.list_sources(), "books_folder": str(library.books_folder)}

    @app.post("/v1/library/sources", status_code=201)
    @app.post("/v1/library/sources/import", status_code=201)
    def import_source(request: ImportSource):
        return {"source": library.import_source(request.path)}

    @app.get("/v1/library/sources/{source_id}")
    def get_source(source_id: str):
        return {"source": library.get_source(source_id)}

    @app.get("/v1/library/sources/{source_id}/source")
    def reveal_source(source_id: str):
        return {"path": str(library.source_path(source_id))}

    @app.get("/v1/library/sources/{source_id}/text")
    def read_source_text(source_id: str, extraction_id: str | None = None, offset: int = 0, limit: int = 12000):
        return library.read_source(source_id, extraction_id, offset=offset, limit=limit)

    @app.put("/v1/library/sources/{source_id}")
    def update_source(source_id: str, request: SourceMetadata):
        return {"source": library.update_source(source_id, **request.model_dump())}

    @app.post("/v1/library/sources/{source_id}/inspect")
    def inspect_source(source_id: str):
        return library.inspect_source(source_id)

    @app.get("/v1/library/embeddings")
    def list_embeddings():
        return {"embeddings": library.list_embeddings()}

    @app.post("/v1/library/embeddings/coverage")
    def embedding_coverage(request: IndexIds):
        return library.embedding_coverage(request.book_ids)

    @app.post("/v1/library/embeddings", status_code=201)
    def save_embedding(request: SaveEmbedding):
        return {"embedding": library.save_embedding(**request.model_dump(exclude_unset=True))}

    @app.post("/v1/library/embeddings/save-dependencies", status_code=201)
    def save_embedding_dependencies(request: SaveDependencies):
        return library.save_embedding_dependencies(**request.model_dump())

    @app.get("/v1/library/embeddings/{embedding_id}")
    def get_embedding(embedding_id: str):
        library.assert_active("embedding", embedding_id)
        return {"embedding": library.get_embedding(embedding_id, verify=True)}

    @app.get("/v1/library/groups")
    def list_groups():
        return {"groups": library.list_groups()}

    @app.post("/v1/library/groups", status_code=201)
    def create_group(request: GroupDefinition):
        return {"group": library.create_group(**request.model_dump())}

    @app.get("/v1/library/groups/{group_id}")
    def get_group(group_id: str):
        return {"group": library.get_group(group_id)}

    @app.put("/v1/library/groups/{group_id}")
    def update_group(group_id: str, request: GroupRevision):
        return {"group": library.update_group(group_id, **request.model_dump())}

    @app.get("/v1/library/groups/{group_id}/members")
    def get_group_members(group_id: str):
        return library.resolve_group(group_id, poem_rows=app.state.workspace_store.list_poems())

    @app.post("/v1/library/groups/{group_id}/index")
    def index_group(group_id: str, request: GroupIndexRequest):
        resolved = library.resolve_group(group_id)
        group = resolved["group"]
        if group["entity_type"] != "book":
            raise WispError("invalid_group_type", "Only book groups can be embedded.")
        source_ids = [source.source_id for source in request.sources]
        if (group["revision"] != request.expected_revision or resolved["missing_member_ids"]
                or set(resolved["member_ids"]) != set(source_ids) or len(source_ids) != len(set(source_ids))):
            raise WispError("group_changed", "Group membership changed. Review every current member before embedding.", status_code=409)
        result = app.state.engine.index_sources(
            library, [source.model_dump() for source in request.sources], request.sentences_per_chunk,
            **({"model_key": request.model_key} if request.model_key is not None else {}),
        )
        result["group"] = group
        return result

    @app.get("/v1/zines")
    def list_zines():
        return {"zines": publications.list()}

    @app.post("/v1/zines", status_code=201)
    def create_zine(request: ZineDefinition):
        payload = request.model_dump()
        figures = []
        for pin in request.figures:
            analysis = getattr(app.state, "analysis_service", None)
            if analysis is None:
                raise WispError("analysis_unavailable", "Research figure storage is unavailable.", status_code=503)
            figure = analysis.experiments.get_figure(pin.figure_id)
            if figure.get("experiment_id") != pin.experiment_id:
                raise WispError("invalid_zine_figures", "The figure does not belong to the selected experiment.")
            figures.append(figure)
        payload["figures"] = figures
        return {"zine": publications.create(**payload)}

    @app.get("/v1/zines/{zine_id}")
    def get_zine(zine_id: str):
        return {"zine": publications.get(zine_id)}

    @app.post("/v1/zines/{zine_id}/render")
    def render_zine(zine_id: str):
        exported = publications.render(zine_id)
        artifacts = {name: str(publications.artifact_path(zine_id, kind)) for name, kind in (
            ("reader_pdf", "reader"), ("imposed_pdf", "print"), ("manifest", "manifest"), ("font_license", "font_license"),
        )}
        return {"zine": publications.get(zine_id), "export": exported, "artifacts": artifacts}

    @app.get("/v1/zines/{zine_id}/artifacts/{kind}")
    def get_artifact(zine_id: str, kind: Literal["reader", "print", "manifest", "font_license"]):
        return {"path": str(publications.artifact_path(zine_id, kind))}

    from .trash_service import register_trash_routes
    register_trash_routes(app)
