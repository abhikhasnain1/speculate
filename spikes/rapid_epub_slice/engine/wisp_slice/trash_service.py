"""Recoverable catalog deletion; no request supplies a filesystem destination."""

import json
from typing import Annotated, Literal

from fastapi import FastAPI
from pydantic import BaseModel, ConfigDict, Field

from .errors import WispError

TrashKind = Literal["source", "embedding", "group", "poem", "zine"]


class TrashRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: Annotated[int, Field(strict=True, ge=1)]
    expected_trash_revision: Annotated[int, Field(strict=True, ge=0)]


class RestoreRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_trash_revision: Annotated[int, Field(strict=True, ge=1)]


def register_trash_routes(app: FastAPI) -> None:
    library = app.state.library_store
    workspace = app.state.workspace_store
    publications = app.state.publication_store

    def owner(kind):
        return library if kind in ("source", "embedding", "group") else workspace

    def target(kind, identifier):
        if kind == "source":
            return library.get_source(identifier)
        if kind == "embedding":
            return library.get_embedding(identifier)
        if kind == "group":
            return library.get_group(identifier)
        if kind == "poem":
            return workspace.get_poem(identifier)
        return publications.get(identifier)

    @app.get("/v1/trash")
    def list_trash():
        library.recover_source_trash()
        items = library.list_trash() + workspace.list_trash()
        return {"items": sorted(items, key=lambda entry: (entry.get("trashed_at", ""), entry["entity_id"]), reverse=True)}

    @app.post("/v1/trash/{kind}/{entity_id}/preview")
    def preview(kind: TrashKind, entity_id: str):
        record = target(kind, entity_id)
        if owner(kind).is_trashed(kind, entity_id):
            raise WispError("item_trashed", "This item is already in Trash. Restore it there.", status_code=409)
        counts = dependency_counts(app, kind, entity_id, record)
        if kind == "source":
            counts["managed_copies"] = len(library.source_trash_files(entity_id))
        explanations = {
            "source": ["Only this book's matching copies inside Wisp's managed Books folder move to private Trash. Your original import file is untouched.",
                       "Existing embeddings, saved poem words and zine snapshots remain intact. Restore the source before new source processing."],
            "embedding": ["The named embedding collection leaves active lists. Shared working vectors and historical poem evidence are retained.",
                          "Other saved collections and poems are not deleted; this does not reclaim their disk space."],
            "poem": ["The poem leaves active galleries and groups. Every saved revision, variant reference and existing zine snapshot is retained.",
                     "If this poem is open, its current words remain as an independent unsaved draft."],
            "zine": ["The saved zine leaves the active publication list. Its definition and PDF files remain recoverable in Trash.",
                     "Its source poems and any copies you exported outside Wisp are untouched."],
            "group": ["Only the group definition leaves active lists. Its books and poems are not deleted.",
                      "Previously saved group embeddings, poem snapshots and zines keep their frozen membership."],
        }
        return {"kind": kind, "entity_id": entity_id,
                "name": record.get("title", record.get("name", "Untitled")),
                "expected_revision": int(record.get("revision", 1)),
                "expected_trash_revision": owner(kind).trash_revision(kind, entity_id),
                "dependent_counts": counts,
                "explanation": explanations[kind] + [
                    "Related-record counts are estimates, not a complete dependency graph. All dependent saved work is retained regardless of those counts.",
                    "This is recoverable deletion, not permanent erasure. Use Trash → Restore to undo it."]}

    @app.post("/v1/trash/{kind}/{entity_id}")
    def move_to_trash(kind: TrashKind, entity_id: str, request: TrashRequest):
        store = publications if kind == "zine" else owner(kind)
        return {"item": getattr(store, f"trash_{kind}")(entity_id, **request.model_dump())}

    @app.post("/v1/trash/{kind}/{entity_id}/restore")
    def restore(kind: TrashKind, entity_id: str, request: RestoreRequest):
        store = publications if kind == "zine" else owner(kind)
        return {"item": getattr(store, f"restore_{kind}")(entity_id, **request.model_dump())}


def dependency_counts(app: FastAPI, kind: str, identifier: str, record: dict) -> dict[str, int]:
    """Inspect all saved revisions without loading or disclosing private prose.

    Identifiers are validated by the domain get above. Searching their exact JSON
    string encoding also finds older revisions beyond the bounded active gallery.
    Counts are advisory: no dependent data is removed by the subsequent action.
    """
    library = app.state.library_store
    workspace = app.state.workspace_store
    identifiers = {identifier}
    if kind == "source":
        digest = record.get("content_sha256")
        for book in library.cache.list_books():
            if book.get("content_sha256") == digest:
                identifiers.add(book["book_id"])
        # Retained manifests still identify a source's indexes even when a
        # working cache is unavailable or outside the bounded gallery.
        for saved in library._list("embedding", include_trashed=True):
            for member in saved.get("members", []):
                if member.get("content_sha256") == digest and member.get("book_id"):
                    identifiers.add(member["book_id"])
    elif kind == "embedding":
        identifiers.update(record.get("book_ids", []))
    needles = [json.dumps(value) for value in sorted(identifiers)]

    def count(connection, table, identity, columns, *, exclude=None):
        predicates = [f"instr({column}, ?) > 0" for column in columns for _ in needles]
        arguments = needles * len(columns)
        where = "(" + " OR ".join(predicates) + ")"
        if exclude is not None:
            where += f" AND {identity} != ?"
            arguments.append(exclude)
        return connection.execute(f"SELECT COUNT(DISTINCT {identity}) FROM {table} WHERE {where}", arguments).fetchone()[0]

    # Initialize publication tables even before the first zine exists.
    app.state.publication_store._ensure_schema()
    with workspace._read_connection() as connection:
        # Union IDs across base and catalog rows to count a poem only once.
        base = " OR ".join(f"instr({column}, ?) > 0" for column in ("occurrences_json", "provenance_json", "session_payload_json") for _ in needles)
        catalog = " OR ".join("instr(payload_json, ?) > 0" for _ in needles)
        poem_ids = {row[0] for row in connection.execute(
            f"SELECT poem_id FROM poem_snapshots WHERE {base} UNION SELECT poem_id FROM poem_catalog_snapshots WHERE {catalog}",
            needles * 4)}
        if kind == "poem":
            poem_ids.discard(identifier)
        counts = {"saved_poems": len(poem_ids),
                  "saved_sessions": count(connection, "session_snapshots", "session_id", ["payload_json"]),
                  "saved_zines": count(connection, "zine_definitions", "id", ["definition_json"], exclude=identifier if kind == "zine" else None)}
        if connection.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='publishing_revisions'").fetchone():
            counts["publishing_drafts_and_collections"] = count(
                connection, "publishing_revisions", "id", ["payload"])
    with library._connection() as connection:
        # Restrict to named embedding manifests rather than matching source/group cards.
        predicates = " OR ".join("instr(payload, ?) > 0" for _ in needles)
        counts["saved_embeddings"] = connection.execute(
            f"SELECT COUNT(*) FROM library_documents WHERE kind='embedding' AND id != ? AND ({predicates})", [identifier] + needles).fetchone()[0]
    counts["groups"] = 0
    if kind in ("source", "poem"):
        poem_rows = workspace.list_poems() if kind == "poem" else []
        for group in library.list_groups():
            if group["entity_type"] == ("book" if kind == "source" else "poem"):
                if identifier in library.resolve_group(group["group_id"], poem_rows=poem_rows)["member_ids"]:
                    counts["groups"] += 1
    return counts
