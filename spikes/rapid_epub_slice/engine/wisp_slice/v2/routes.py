"""FastAPI router for /v2. Errors use {"error": {code,message,details}} (plus the v1 "detail" key)."""
from __future__ import annotations

import threading
from typing import Any, Callable

from fastapi import APIRouter, Body, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from fastapi.routing import APIRoute

from ..errors import WispError
from . import schemas as m
from . import schemas_themes as th
from . import schemas_steering as m_steer
from . import bulk, language, notices, passages, steering
from . import source_stats
from .catalog_csv import import_catalog
from .data import DataManager
from .facets import build_facets
from .labels import labels_of
from .service import SpeculateService
from .util import err

_start_lock = threading.Lock()


def envelope(exc: WispError) -> JSONResponse:
    detail = exc.as_detail()
    body = {"error": {"code": exc.code, "message": exc.message, "details": exc.context},
            "detail": {"code": exc.code, "message": exc.message, **({"context": exc.context} if exc.context else {})}}
    return JSONResponse(status_code=exc.status_code, content=body)


class V2Route(APIRoute):
    def get_route_handler(self) -> Callable:
        original = super().get_route_handler()

        async def handler(request: Request):
            try:
                return await original(request)
            except WispError as exc:
                return envelope(exc)
            except RequestValidationError as exc:
                errors = [{"location": list(e.get("loc", ())), "message": e.get("msg"), "type": e.get("type")}
                          for e in exc.errors()]
                return envelope(WispError("invalid_request", "The request does not match the /v2 contract.",
                                          status_code=422, context={"errors": errors}))
        return handler


def service_of(request: Request) -> SpeculateService:
    app = request.app
    service = getattr(app.state, "speculate", None)
    if service is None:
        with _start_lock:
            service = getattr(app.state, "speculate", None)
            if service is None:
                service = SpeculateService()
                app.state.speculate = service
    return service


def body(default: Any = ...) -> Any:
    return Body(default)




def _job_source(s: SpeculateService, job_id: str):
    """Which job store holds this id: old zine exports, project export/import jobs, or the embedding jobs."""
    if s.zines.jobs.owns(job_id):
        return s.zines.jobs
    if s.archives.jobs.owns(job_id):
        return s.archives.jobs
    if s.themes.jobs.owns(job_id):
        return s.themes.jobs
    return s.embedding.runner


def build_router() -> APIRouter:
    r = APIRouter(prefix="/v2", route_class=V2Route,
                  responses={422: {"model": m.ErrorEnvelope, "description": "Validation or domain error"},
                             "default": {"model": m.ErrorEnvelope, "description": "Error envelope"}})

    def S(request: Request) -> SpeculateService:
        return service_of(request)

    def op(verb: str, path: str, res: Any = None, status: int = 200, responses: dict | None = None):
        """Register a route: fully typed in the OpenAPI document, serialised exactly as the handler returns it."""
        def deco(fn):
            docs = dict(responses or {})
            if res is not None:
                docs[status] = {"model": res}
            getattr(r, verb)(path, status_code=status, response_model=None, responses=docs,
                             operation_id="v2_" + fn.__name__, tags=[path.strip("/").split("/")[0]])(fn)
            return fn
        return deco

    # ----- sources ---------------------------------------------------------
    @op("post", "/sources/import", m.ImportSourcesOut, 201)
    def import_sources(request: Request, payload: m.ImportSourcesIn):
        return S(request).library.import_paths(payload.raw().get("paths"))

    @op("post", "/collections/import-folder", m.ImportFolderOut, 201)
    def import_folder(request: Request, payload: m.ImportFolderIn):
        return S(request).library.import_folder(payload.raw())

    @op("post", "/collections/import-folder/preview", m.ImportFolderPreviewOut)
    def preview_folder(request: Request, payload: m.ImportFolderPreviewIn):
        return S(request).library.preview_folder(payload.raw())

    @op("post", "/sources/import-details", m.ImportCatalogOut)
    def import_details(request: Request, payload: m.ImportCatalogIn):
        return import_catalog(S(request).library, payload.raw())

    @op("post", "/sources/estimate", m.EstimateOut)
    def estimate_sources(request: Request, payload: m.EstimateIn):
        return source_stats.estimate(S(request).library, S(request).embedding, payload.raw())

    @op("get", "/sources/{source_id}/cleanup", m.CleanupOut)
    def source_cleanup(request: Request, source_id: str):
        return source_stats.cleanup_report(S(request).library, source_id)

    @op("get", "/sources", m.SourceList)
    def list_sources(request: Request, q: str | None = None, tag: str | None = None):
        return {"sources": S(request).library.list_sources(q, tag)}

    @op("get", "/sources/{source_id}", m.SourceOne)
    def get_source(request: Request, source_id: str):
        return {"source": S(request).library.source_view(source_id)}

    @op("patch", "/sources/{source_id}", m.SourceOne)
    def patch_source(request: Request, source_id: str, payload: m.PatchSourceIn):
        return {"source": S(request).library.patch_source(source_id, payload.raw())}

    @op("post", "/sources/{source_id}/relink", m.SourceOne)
    def relink_source(request: Request, source_id: str, payload: m.RelinkIn):
        return {"source": S(request).library.relink(source_id, payload.raw())}

    @op("post", "/sources/{source_id}/verify", m.SourceOne)
    def verify_source(request: Request, source_id: str):
        return {"source": S(request).library.verify(source_id)}

    @op("delete", "/sources/{source_id}", m.DeleteOut)
    def delete_source(request: Request, source_id: str):
        return S(request).library.trash_delete("source", source_id)

    @op("get", "/sources/{source_id}/text", m.SourceTextOut)
    def source_text(request: Request, source_id: str, offset: int = Query(0, ge=0), limit: int = Query(12000, ge=1, le=24000)):
        return S(request).library.source_text(source_id, offset, limit)

    # ----- collections -----------------------------------------------------
    @op("get", "/collections", m.CollectionList)
    def list_collections(request: Request):
        return {"collections": S(request).library.list_collections()}

    @op("post", "/collections", m.CollectionOne, 201)
    def create_collection(request: Request, payload: m.CreateCollectionIn):
        return {"collection": S(request).library.create_collection(payload.raw())}

    @op("get", "/collections/{collection_id}", m.CollectionOne)
    def get_collection(request: Request, collection_id: str):
        s = S(request)
        s.library.get_collection(collection_id)
        return {"collection": s.library.collection(collection_id, with_members=True)}

    @op("patch", "/collections/{collection_id}", m.CollectionOne)
    def patch_collection(request: Request, collection_id: str, payload: m.PatchCollectionIn):
        return {"collection": S(request).library.patch_collection(collection_id, payload.raw())}

    @op("delete", "/collections/{collection_id}", m.DeleteOut)
    def delete_collection(request: Request, collection_id: str):
        return S(request).library.trash_delete("collection", collection_id)

    @op("post", "/collections/{collection_id}/members", m.CollectionOne)
    def add_members(request: Request, collection_id: str, payload: m.SourceIdsIn):
        s = S(request)
        return {"collection": s.library.add_members(collection_id, payload.raw(), s.sync_collection)}

    @op("delete", "/collections/{collection_id}/members/{source_id}", m.CollectionOne)
    def remove_member(request: Request, collection_id: str, source_id: str):
        s = S(request)
        return {"collection": s.library.remove_member(collection_id, source_id, s.sync_collection)}

    # ----- models, databases, jobs ----------------------------------------------
    @op("get", "/models", m.ModelsOut)
    def models(request: Request):
        return S(request).embedding.models()

    @op("get", "/databases", m.DatabaseList)
    def list_databases(request: Request, q: str | None = None, tag: str | None = None):
        return {"databases": S(request).embedding.list_dbs(q, tag)}

    @op("post", "/databases", m.DatabaseJobOut, 202)
    def create_database(request: Request, payload: m.CreateDatabaseIn):
        return S(request).embedding.create(payload.raw())

    @op("get", "/databases/{db_id}", m.DatabaseOne)
    def get_database(request: Request, db_id: str):
        e = S(request).embedding
        return {"database": e.db_dict(e.get_db(db_id))}

    @op("post", "/databases/{db_id}/sources", m.DatabaseJobOut, 202)
    def add_to_database(request: Request, db_id: str, payload: m.SourceIdsIn):
        return S(request).embedding.add_sources(db_id, payload.raw())

    @op("post", "/databases/{db_id}/embed-changes", m.DatabaseJobOut, 202)
    def embed_changes(request: Request, db_id: str):
        return S(request).embedding.embed_changes(db_id)

    @op("patch", "/databases/{db_id}", m.DatabaseOne)
    def patch_database(request: Request, db_id: str, payload: m.PatchDatabaseIn):
        return {"database": S(request).embedding.patch(db_id, payload.raw())}

    @op("delete", "/databases/{db_id}", m.DeleteOut)
    def delete_database(request: Request, db_id: str):
        return S(request).library.trash_delete("db", db_id)

    @op("get", "/jobs/{job_id}", m.JobOne)
    def get_job(request: Request, job_id: str):
        s = S(request)
        return {"job": _job_source(s, job_id).get(job_id)}

    @op("delete", "/jobs/{job_id}", m.JobOne)
    def cancel_job(request: Request, job_id: str):
        s = S(request)
        return {"job": _job_source(s, job_id).cancel(job_id)}

    @op("get", "/databases/{db_id}/chunks", m.ChunkList)
    def list_chunks(request: Request, db_id: str, offset: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=500)):
        return S(request).embedding.list_chunks(db_id, offset, limit)

    @op("get", "/chunks/{chunk_id}", m.ChunkOne)
    def get_chunk(request: Request, chunk_id: str):
        return {"chunk": S(request).embedding.get_chunk(chunk_id)}

    @op("get", "/databases/{db_id}/map", m.MapOut)
    def database_map(request: Request, db_id: str, edges: bool = True, layout: str = "auto", grouping: str = "source"):
        return S(request).embedding.map(db_id, edges, layout, grouping)

    @op("get", "/databases/{db_id}/regions", m.RegionsOut)
    def database_regions(request: Request, db_id: str, grouping: str = "source"):
        return S(request).embedding.regions(db_id, grouping)

    # ----- observe -------------------------------------------------------------
    @op("get", "/databases/{db_id}/facets", m.FacetsOut)
    def database_facets(request: Request, db_id: str):
        s = S(request)
        s.embedding.get_db(db_id)
        return build_facets(s.db, db_id)

    @op("post", "/databases/{db_id}/query", m.QueryOut)
    def query_database(request: Request, db_id: str, payload: m.QueryIn):
        s = S(request)
        s.embedding.get_db(db_id)
        data = payload.raw()
        return s.observe.run_query(db_id, data.get("query"), data.get("top_n", 10), data.get("per_source", False),
                                    data.get("include_all_scores", False), data.get("diversify", False),
                                    data.get("only_sources"), data.get("must_contain"))

    @op("post", "/databases/{db_id}/keywords", m.KeywordsOut)
    def database_keywords(request: Request, db_id: str, payload: m.KeywordsIn):
        return S(request).keywords.run(db_id, payload.raw())

    @op("post", "/compare", m.CompareOut)
    def compare(request: Request, payload: m.CompareIn):
        return S(request).observe.compare(payload.raw())

    # ----- groups ----------------------------------------------------------------
    @op("post", "/groups", m.GroupOne, 201)
    def create_group(request: Request, payload: m.CreateGroupIn):
        return {"group": S(request).observe.create_group(payload.raw())}

    @op("get", "/groups", m.GroupList)
    def list_groups(request: Request, db_id: str | None = None):
        return {"groups": S(request).observe.list_groups(db_id)}

    @op("get", "/groups/{group_id}", m.GroupOne)
    def get_group(request: Request, group_id: str):
        o = S(request).observe
        return {"group": o.group_dict(o.get_group(group_id), members=True)}

    @op("patch", "/groups/{group_id}", m.GroupOne)
    def patch_group(request: Request, group_id: str, payload: m.PatchGroupIn):
        return {"group": S(request).observe.patch_group(group_id, payload.raw())}

    @op("delete", "/groups/{group_id}", m.DeleteOut)
    def delete_group(request: Request, group_id: str):
        return S(request).library.trash_delete("group", group_id)

    @op("get", "/groups/{group_id}/lexicon", m.LexiconOut)
    def group_lexicon(request: Request, group_id: str):
        o = S(request).observe
        o.get_group(group_id)
        return {"group_id": group_id, "lexicon": o.lexicon(group_id)}

    # ----- texts and variants -------------------------------------------------------
    @op("post", "/texts", m.TextOne, 201)
    def create_text(request: Request, payload: m.CreateTextIn):
        return {"text": S(request).compose.create_text(payload.raw())}

    @op("post", "/texts/import-folder", m.ImportTextsFolderOut)
    def import_texts_folder(request: Request, payload: m.ImportTextsFolderIn):
        return S(request).compose.import_folder(payload.raw())

    @op("get", "/texts", m.TextList)
    def list_texts(request: Request, q: str | None = None, tag: str | None = None):
        return {"texts": S(request).compose.list_texts(q, tag)}

    @op("get", "/texts/{text_id}", m.TextOne)
    def get_text(request: Request, text_id: str):
        return {"text": S(request).compose.text(text_id)}

    @op("patch", "/texts/{text_id}", m.TextOne)
    def patch_text(request: Request, text_id: str, payload: m.PatchTextIn):
        return {"text": S(request).compose.patch_text(text_id, payload.raw())}

    @op("delete", "/texts/{text_id}", m.DeleteOut)
    def delete_text(request: Request, text_id: str):
        return S(request).library.trash_delete("text", text_id)

    @op("post", "/texts/{text_id}/variants", m.VariantOne, 201)
    def create_variant(request: Request, text_id: str, payload: m.CreateVariantIn | None = None):
        return {"variant": S(request).compose.create_variant(text_id, payload.raw() if payload is not None else {})}

    @op("get", "/variants/{variant_id}", m.VariantOne)
    def get_variant(request: Request, variant_id: str, tokens: bool = True, revision: str | None = None):
        return {"variant": S(request).compose.variant(variant_id, tokens=tokens, revision=revision)}

    @op("patch", "/variants/{variant_id}", m.VariantOne)
    def patch_variant(request: Request, variant_id: str, payload: m.PatchVariantIn):
        return {"variant": S(request).compose.patch_variant(variant_id, payload.raw())}

    @op("delete", "/variants/{variant_id}", m.DeleteOut)
    def delete_variant(request: Request, variant_id: str):
        return S(request).library.trash_delete("variant", variant_id)

    @op("post", "/variants/{variant_id}/tag", m.TagOut)
    def tag_variant(request: Request, variant_id: str):
        return S(request).compose.tag(variant_id)

    @op("post", "/variants/{variant_id}/cycle", m.ChangeOut)
    def cycle_variant(request: Request, variant_id: str, payload: m.CycleIn):
        return S(request).compose.cycle(variant_id, payload.raw())

    @op("post", "/variants/{variant_id}/edit", m.ChangeOut)
    def edit_variant(request: Request, variant_id: str, payload: m.EditIn):
        return S(request).compose.edit(variant_id, payload.raw())

    @op("post", "/variants/{variant_id}/page-breaks", m.ChangeOut)
    def variant_page_breaks(request: Request, variant_id: str, payload: m.PageBreaksIn):
        return S(request).compose.set_page_breaks(variant_id, payload.raw())

    @op("get", "/variants/{variant_id}/changes", m.ChangesOut)
    def variant_changes(request: Request, variant_id: str):
        return S(request).compose.changes(variant_id)

    @op("post", "/variants/{variant_id}/undo", m.ChangeOut)
    def undo_variant(request: Request, variant_id: str, payload: m.UndoIn | None = None):
        return S(request).compose.undo(variant_id, payload.raw() if payload is not None else None)

    @op("post", "/variants/{variant_id}/redo", m.ChangeOut)
    def redo_variant(request: Request, variant_id: str, payload: m.UndoIn | None = None):
        return S(request).compose.redo(variant_id, payload.raw() if payload is not None else None)

    @op("post", "/variants/{variant_id}/format", m.ChangeOut)
    def format_variant(request: Request, variant_id: str, payload: m.FormatIn):
        return S(request).compose.format(variant_id, payload.raw())

    @op("post", "/variants/{variant_id}/revert", m.ChangeOut)
    def revert_variant(request: Request, variant_id: str, payload: m.RevertIn):
        return S(request).compose.revert(variant_id, payload.raw())

    @op("put", "/variants/{variant_id}/pos-overrides", m.ChangeOut)
    def variant_pos_override(request: Request, variant_id: str, payload: m.PosOverrideIn):
        return S(request).compose.pos_override(variant_id, payload.raw())

    # ----- projects --------------------------------------------------------------------
    @op("get", "/projects", m.ProjectList)
    def list_projects(request: Request):
        return {"projects": S(request).library.list_projects()}

    @op("post", "/projects", m.ProjectOne, 201)
    def create_project(request: Request, payload: m.CreateProjectIn):
        return {"project": S(request).library.create_project(payload.raw())}

    @op("get", "/projects/{project_id}", m.ProjectOne)
    def get_project(request: Request, project_id: str):
        lib = S(request).library
        lib.get_project(project_id)
        return {"project": lib.project(project_id)}

    @op("patch", "/projects/{project_id}", m.ProjectOne)
    def patch_project(request: Request, project_id: str, payload: m.CreateProjectIn):
        return {"project": S(request).library.patch_project(project_id, payload.raw())}

    @op("delete", "/projects/{project_id}", m.DeleteOut)
    def delete_project(request: Request, project_id: str):
        return S(request).library.trash_delete("project", project_id)

    @op("post", "/projects/{project_id}/items", m.ProjectOne)
    def add_project_item(request: Request, project_id: str, payload: m.ProjectItemIn):
        return {"project": S(request).library.add_item(project_id, payload.raw())}

    @op("delete", "/projects/{project_id}/items", m.ProjectOne)
    def remove_project_item(request: Request, project_id: str, item_kind: str | None = None, item_id: str | None = None,
                            payload: m.ProjectItemIn | None = None):
        item = payload.raw() if payload is not None else {"item_kind": item_kind, "item_id": item_id}
        return {"project": S(request).library.remove_item(project_id, item)}

    @op("post", "/projects/{project_id}/items/bulk", m.ProjectBulkOut)
    def add_project_items(request: Request, project_id: str, payload: m.ProjectBulkIn):
        return bulk.add_items_bulk(S(request).library, project_id, payload.raw())

    # ----- zines ---------------------------------------------------------------------------
    @op("get", "/zines/riso-inks", m.RisoInksOut)
    def riso_inks(request: Request):
        from .riso import DEFAULT_PAPER, MAX_INKS, RISO_INKS
        return {"inks": RISO_INKS, "max_inks": MAX_INKS, "default_paper": DEFAULT_PAPER}

    @op("get", "/zines/layouts", m.LayoutsOut)
    def zine_layouts(request: Request, width_mm: float = Query(105.0), height_mm: float = Query(148.0)):
        return S(request).zines.layouts(width_mm, height_mm)

    @op("get", "/zines/assets/{asset_id}",
        responses={200: {"description": "The image (original, filtered or one ink's separation)",
                         "content": {"image/png": {"schema": {"type": "string", "format": "binary"}},
                                     "image/jpeg": {"schema": {"type": "string", "format": "binary"}}}}})
    def zine_asset(request: Request, asset_id: str, filter: str | None = None, separate: str | None = None,
                   mode: str | None = None, inks: str | None = None, cell: int | None = None, max_edge: int | None = None):
        got = S(request).zines.asset_file(asset_id, filter, separate, mode, inks, cell, max_edge)
        return Response(content=got["path"].read_bytes(), media_type=got["media_type"],
                        headers={"X-Derivative": "none" if got["op"] == "none" else ("created" if got["created"] else "cached"),
                                 "Cache-Control": "private, max-age=3600"})

    @op("get", "/zines", m.ZineList)
    def list_zines(request: Request, q: str | None = None):
        return {"zines": S(request).zines.list(q)}

    @op("post", "/zines", m.ZineOne, 201)
    def create_zine(request: Request, payload: m.CreateZineIn):
        return {"zine": S(request).zines.create(payload.raw())}

    @op("get", "/zines/{zine_id}", m.ZineOne)
    def get_zine(request: Request, zine_id: str):
        return {"zine": S(request).zines.zine(zine_id)}

    @op("patch", "/zines/{zine_id}", m.ZineOne)
    def patch_zine(request: Request, zine_id: str, payload: m.PatchZineIn):
        return {"zine": S(request).zines.patch(zine_id, payload.raw())}

    @op("post", "/zines/{zine_id}/upgrade", m.ZineOne)
    def upgrade_zine(request: Request, zine_id: str, payload: m.UpgradeZineIn):
        return {"zine": S(request).zines.upgrade(zine_id, payload.raw())}

    @op("post", "/zines/{zine_id}/pages", m.ZineOne)
    def add_zine_page(request: Request, zine_id: str, payload: m.AddPageIn):
        return {"zine": S(request).zines.add_page(zine_id, payload.raw())}

    @op("delete", "/zines/{zine_id}", m.DeleteOut)
    def delete_zine(request: Request, zine_id: str):
        return S(request).library.trash_delete("zine", zine_id)

    @op("post", "/zines/{zine_id}/assets", m.ZineAssetOut, 201)
    def add_zine_asset(request: Request, zine_id: str, payload: m.ZineAssetIn):
        return S(request).zines.add_asset(zine_id, payload.raw())

    @op("post", "/zines/{zine_id}/impose", m.ImposeOut, 201)
    def impose_zine(request: Request, zine_id: str, payload: m.ImposeIn):
        return S(request).zines.impose(zine_id, payload.raw())

    @op("get", "/zines/{zine_id}/exports", m.ZineExportList)
    def list_zine_exports(request: Request, zine_id: str):
        return {"exports": S(request).zines.exports(zine_id)}

    # ----- tags -----------------------------------------------------------------------------
    @op("get", "/tags", m.TagList)
    def list_tags(request: Request):
        return {"tags": S(request).library.tag_registry.list()}

    @op("post", "/tags", m.TagOne, 201)
    def create_tag(request: Request, payload: m.CreateTagIn):
        return {"tag": S(request).library.tag_registry.create(payload.raw())}

    @op("post", "/tags/{name:path}/restore", m.TagRestoreOut)
    def restore_tag(request: Request, name: str):
        return S(request).library.tag_registry.restore(name)

    @op("patch", "/tags/{name:path}", m.TagPatchOut)
    def patch_tag(request: Request, name: str, payload: m.PatchTagIn):
        return S(request).library.tag_registry.patch(name, payload.raw())

    @op("delete", "/tags/{name:path}", m.TagDeleteOut)
    def delete_tag(request: Request, name: str):
        return S(request).library.tag_registry.delete(name)

    # ----- trash --------------------------------------------------------------------------
    @op("get", "/trash", m.TrashList)
    def list_trash(request: Request):
        return {"items": S(request).library.trash_list()}

    @op("post", "/trash/bulk", m.TrashBulkOut)
    def trash_bulk(request: Request, payload: m.TrashBulkIn):
        return bulk.trash_bulk(S(request).library, payload.raw())

    @op("post", "/trash/{kind}/{item_id}/restore", m.RestoreOut)
    def restore(request: Request, kind: str, item_id: str):
        return S(request).library.trash_restore(kind, item_id)

    @op("delete", "/trash/{kind}/{item_id}", m.PurgeOut)
    def purge_trash_item(request: Request, kind: str, item_id: str):
        return S(request).library.trash_purge(kind, item_id)

    @op("delete", "/trash", m.TrashEmptyOut)
    def empty_trash(request: Request):
        return S(request).library.trash_empty()

    # ----- data folder, backup, restore (S9b) ---------------------------------------------
    @op("get", "/data", m.DataInfo)
    def data_info(request: Request):
        return DataManager(S(request)).info()

    @op("post", "/data/backup", m.BackupOut)
    def data_backup(request: Request, payload: m.BackupIn):
        return DataManager(S(request)).backup(payload.raw())

    @op("post", "/data/restore", m.RestoreBackupOut)
    def data_restore(request: Request, payload: m.RestoreBackupIn):
        service = S(request)
        return DataManager(service).restore(payload.raw(), request.app, _start_lock)

    # ----- licence notices (S9b) ----------------------------------------------------------
    @op("get", "/notices", m.NoticesOut)
    def list_notices(request: Request):
        return notices.list_notices()

    @op("get", "/notices/{text_id}", m.NoticeTextOut)
    def notice_text(request: Request, text_id: str):
        return notices.notice_text(text_id)

    # ----- search and recents -------------------------------------------------------------
    @op("get", "/search", m.SearchOut)
    def search(request: Request, q: str = Query("", max_length=500), kinds: str | None = None,
               limit: int = Query(50, ge=1, le=200), semantic: bool = True):
        wanted = [k.strip() for k in kinds.split(",") if k.strip()] if kinds else None
        return S(request).search.search(q, wanted, limit, semantic)

    @op("get", "/recents", m.RecentList)
    def list_recents(request: Request, limit: int = Query(20, ge=1, le=100), kinds: str | None = None):
        wanted = [k.strip() for k in kinds.split(",") if k.strip()] if kinds else None
        return {"recents": S(request).recents.list(limit, wanted)}

    @op("post", "/recents", m.RecentOne)
    def record_recent(request: Request, payload: m.RecentIn):
        return {"recent": S(request).recents.record(payload.raw())}

    @op("delete", "/recents", m.RecentsCleared)
    def clear_recents(request: Request):
        return S(request).recents.clear()

    # ----- project export and import (.speculate archives) ---------------------------------
    @op("get", "/project-archives/export-plan", m.ArchiveExportPlanOut)
    def archive_export_plan(request: Request, project_id: str):
        return S(request).archives.export_plan(project_id)

    @op("post", "/project-archives/export", m.JobOne, 202)
    def archive_export(request: Request, payload: m.ArchiveExportIn):
        return {"job": S(request).archives.start_export(payload.raw())}

    @op("post", "/project-archives/inspect", m.ArchivePreviewOut)
    def archive_inspect(request: Request, payload: m.ArchiveInspectIn):
        return S(request).archives.inspect(payload.raw())

    @op("post", "/project-archives/import", m.JobOne, 202)
    def archive_import(request: Request, payload: m.ArchiveImportIn):
        return {"job": S(request).archives.start_import(payload.raw())}

    # ----- passage preview and what a source leaves out (2B) ---------------------------------------------------------
    @op("post", "/sources/{source_id}/passages/preview", m.PassagePreviewOut)
    def preview_passages(request: Request, source_id: str, payload: m.PassagePreviewIn):
        service = S(request)
        return passages.build_preview(service.library, service.embedding, source_id, payload.raw())

    @op("get", "/sources/{source_id}/exclusions", m.SaveExclusionsOut)
    def get_exclusions(request: Request, source_id: str):
        library = S(request).library
        return {"source_id": source_id, "exclusions": library.saved_exclusions(source_id), "stale": [],
                "has_exclusions": bool(library.get_source(source_id)["exclusions"]), "databases": []}

    @op("put", "/sources/{source_id}/exclusions", m.SaveExclusionsOut)
    def put_exclusions(request: Request, source_id: str, payload: m.SaveExclusionsIn):
        return passages.save_exclusions(S(request).library, source_id, payload.raw())

    @op("get", "/databases/{db_id}/passage-changes", m.PassageChangesOut)
    def passage_changes(request: Request, db_id: str):
        return S(request).embedding.passage_changes(db_id)

    @op("post", "/databases/{db_id}/refresh-passages", m.DatabaseJobOut, 202)
    def refresh_passages(request: Request, db_id: str, payload: m.RefreshPassagesIn):
        return S(request).embedding.refresh_passages(db_id, payload.raw())
    # ----- compose language tools (language.py) ----------------------------------------------
    def tools(request: Request):
        return language.tools(S(request).compose)

    @op("get", "/variants/{variant_id}/language", m.LanguageOut)
    def variant_language(request: Request, variant_id: str, char_start: int, char_end: int, group_id: str | None = None,
                         keep_form: bool = False):
        return tools(request).language(variant_id, {"char_start": char_start, "char_end": char_end, "group_id": group_id,
                                                    "keep_form": keep_form})

    @op("get", "/variants/{variant_id}/candidates", m.CandidateListOut)
    def variant_candidates(request: Request, variant_id: str, char_start: int, char_end: int, group_id: str | None = None,
                           q: str | None = None, keep_form: bool = False, ranking: str | None = None,
                           offset: int = Query(0, ge=0), limit: int = Query(200, ge=1, le=500),
                           steer_theme_id: str | None = None, steer_label_id: str | None = None,
                           steer_phrases: list[str] | None = Query(None), steer_strength: float | None = None):
        # ranking=theme (3C) takes the steer from steer_theme_id, steer_label_id or steer_phrases (repeat it for each phrase)
        return tools(request).candidate_list(variant_id, {"char_start": char_start, "char_end": char_end, "group_id": group_id,
                                                          "q": q, "keep_form": keep_form, "ranking": ranking,
                                                          "offset": offset, "limit": limit,
                                                          "steer": steering.steer_from_query(steer_theme_id, steer_label_id,
                                                                                             steer_phrases, steer_strength)})

    @op("post", "/variants/{variant_id}/choose", m.ChangeOut)
    def variant_choose(request: Request, variant_id: str, payload: m.ChooseIn):
        return tools(request).choose(variant_id, payload.raw())

    @op("post", "/variants/{variant_id}/structure", m.StructureOut)
    def variant_structure(request: Request, variant_id: str, payload: m.StructureIn):
        return tools(request).structure(variant_id, payload.raw())

    # ----- build options (3D): hide names, the clustering vectors --------------------------------
    @op("post", "/databases/{db_id}/rebuild", m.DatabaseJobOut, 202)
    def rebuild_database(request: Request, db_id: str, payload: m.RebuildDatabaseIn):
        return S(request).embedding.rebuild(db_id, payload.raw())

    # ----- saved labels (3B, labels.py) ----------------------------------------------------------------------------
    @op("get", "/databases/{db_id}/labels", m.LabelList)
    def list_labels(request: Request, db_id: str):
        return {"labels": labels_of(S(request)).list(db_id)}

    @op("post", "/databases/{db_id}/labels", m.LabelOne, 201)
    def create_label(request: Request, db_id: str, payload: m.CreateLabelIn):
        return {"label": labels_of(S(request)).create(db_id, payload.raw())}

    @op("get", "/labels/{label_id}", m.LabelOne)
    def get_label(request: Request, label_id: str):
        return {"label": labels_of(S(request)).get(label_id)}

    @op("patch", "/labels/{label_id}", m.LabelOne)
    def patch_label(request: Request, label_id: str, payload: m.PatchLabelIn):
        return {"label": labels_of(S(request)).patch(label_id, payload.raw())}

    @op("delete", "/labels/{label_id}", m.DeleteOut)
    def delete_label(request: Request, label_id: str):
        return labels_of(S(request)).delete(label_id)

    @op("get", "/labels/{label_id}/scores", m.LabelScoresOut)
    def label_scores(request: Request, label_id: str, top: int = Query(10, ge=1, le=50)):
        return labels_of(S(request)).scores(label_id, top)
    # ----- theme words (3A): themes, the word list, and what the Theme words panel asks --------------------------------
    @op("get", "/databases/{db_id}/theme-vocabulary", th.ThemeVocabularyOut)
    def theme_vocabulary(request: Request, db_id: str):
        return S(request).themes.vocabulary_status(db_id)

    @op("post", "/databases/{db_id}/theme-vocabulary", th.ThemeJobOut, 202)
    def theme_vocabulary_build(request: Request, db_id: str):
        return {"job": S(request).themes.start_vocabulary(db_id)}

    @op("get", "/databases/{db_id}/themes", th.ThemeList)
    def list_themes(request: Request, db_id: str):
        return {"themes": S(request).themes.list_themes(db_id)}

    @op("post", "/databases/{db_id}/themes", th.ThemeOne, 201)
    def create_theme(request: Request, db_id: str, payload: th.ThemeIn):
        return {"theme": S(request).themes.create_theme(db_id, payload.raw())}

    @op("patch", "/themes/{theme_id}", th.ThemeOne)
    def patch_theme(request: Request, theme_id: str, payload: th.ThemeIn):
        return {"theme": S(request).themes.patch_theme(theme_id, payload.raw())}

    @op("delete", "/themes/{theme_id}", th.ThemeDeleted)
    def delete_theme(request: Request, theme_id: str):
        return S(request).themes.delete_theme(theme_id)

    @op("post", "/databases/{db_id}/theme-words", th.ThemeWordsOut)
    def theme_words(request: Request, db_id: str, payload: th.ThemeWordsIn):
        return S(request).theme_words.words(db_id, payload.raw())

    @op("post", "/databases/{db_id}/theme-words/passages", th.ThemeWordPassagesOut)
    def theme_word_passages(request: Request, db_id: str, payload: th.ThemeWordPassagesIn):
        return S(request).theme_words.word_passages(db_id, payload.raw())

    @op("post", "/databases/{db_id}/theme-words/books", th.ThemeWordBooksOut)
    def theme_word_books(request: Request, db_id: str, payload: th.ThemeWordBooksIn):
        return S(request).theme_words.word_books(db_id, payload.raw())

    @op("post", "/databases/{db_id}/theme-words/leave-one-out", th.ThemeLeaveOneOutOut)
    def theme_leave_one_out(request: Request, db_id: str, payload: th.ThemeLeaveOneOutIn):
        return S(request).theme_words.leave_one_out(db_id, payload.raw())

    @op("post", "/databases/{db_id}/theme-words/axis", th.ThemeAxisWordsOut)
    def theme_axis_words(request: Request, db_id: str, payload: th.ThemeAxisWordsIn):
        return S(request).theme_words.axis_words(db_id, payload.raw())

    # ----- the poem drift meter (3C, steering.py) ---------------------------------------------------------------------
    @op("post", "/variants/{variant_id}/drift", m_steer.DriftOut)
    def variant_drift(request: Request, variant_id: str, payload: m_steer.DriftIn):
        return steering.steering_of(S(request)).drift(S(request).compose, variant_id, payload.raw())

    return r


def register_v2_routes(app) -> None:
    """Mounts /v2. Every route is in the schema. `app.openapi()` keeps returning the v1 contract (the committed
    contracts/openapi.json is checked against it); the /v2 document is `app.openapi_v2()`, `GET /v2/openapi.json`
    and `python -m wisp_slice.v2.dump_openapi`."""
    from .openapi import only_v2, without_v2
    app.include_router(build_router())
    full = app.openapi

    def openapi_full() -> dict:
        return full()

    def openapi_v1() -> dict:
        return without_v2(full())

    def openapi_v2() -> dict:
        return only_v2(full())

    app.openapi_full, app.openapi_v2, app.openapi = openapi_full, openapi_v2, openapi_v1

    @app.get("/v2/openapi.json", include_in_schema=False)
    def v2_openapi() -> dict:
        return app.openapi_v2()
