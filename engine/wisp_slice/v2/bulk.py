"""Bulk trash, restore and add-to-project: one request for many items, with a result for every item.

An item that cannot be changed (it does not exist, it is blocked) is reported in its own result and does not stop the
others. All the changes of one request are committed together. An item that is already in the wanted state (already in
the Trash, already restored, already in the project) is a success with `already: true`.
"""
from __future__ import annotations

from typing import Any

from ..errors import WispError
from .library import ITEM_TABLES, TRASH_KINDS, Library
from .util import err, not_found, now, reject_unknown

MAX_ITEMS = 5000


def _failure(exc: WispError) -> dict:
    return {"code": exc.code, "message": exc.message}


def _pairs(payload: Any, key: str, kind_field: str, id_field: str) -> list[tuple[str, str]]:
    if not isinstance(payload, dict):
        raise err("invalid_request", "Send a list of items.", 422)
    items = payload.get(key)
    if not isinstance(items, list) or len(items) > MAX_ITEMS:
        raise err("invalid_request", f"{key} must be a list of at most {MAX_ITEMS} items.", 422, field=key)
    out: list[tuple[str, str]] = []
    for item in items:
        if not isinstance(item, dict):
            raise err("invalid_request", f"Every entry in {key} needs {kind_field} and {id_field}.", 422, field=key)
        out.append((str(item.get(kind_field)), item.get(id_field) if isinstance(item.get(id_field), str) else ""))
    return list(dict.fromkeys(out))


def _tally(results: list[dict]) -> dict:
    done = sum(1 for r in results if r["ok"])
    return {"results": results, "done": done, "already": sum(1 for r in results if r["ok"] and r["already"]),
            "failed": len(results) - done}


def _result(kind: str, item_id: str, *, ok: bool = True, already: bool = False, error: dict | None = None) -> dict:
    return {"kind": kind, "id": item_id, "ok": ok, "already": already, "error": error}


def trash_bulk(lib: Library, payload: Any) -> dict:
    """POST /trash/bulk {action: "delete" | "restore", items: [{kind, id}]}."""
    if not isinstance(payload, dict):
        raise err("invalid_request", "Send an action and a list of items.", 422)
    reject_unknown(payload, {"action", "items"})
    action = payload.get("action")
    if action not in ("delete", "restore"):
        raise err("invalid_request", "action must be delete or restore.", 422, field="action")
    pairs = _pairs(payload, "items", "kind", "id")
    results: list[dict] = []
    with lib.db.tx():
        for kind, item_id in pairs:
            try:
                results.append(_trash_one(lib, action, kind, item_id))
            except WispError as exc:
                results.append(_result(kind, item_id, ok=False, error=_failure(exc)))
    return {"action": action, **_tally(results)}


def _trash_one(lib: Library, action: str, kind: str, item_id: str) -> dict:
    if kind not in TRASH_KINDS:
        raise err("invalid_trash_kind", "Unknown kind of item.", 404, kind=kind)
    table = TRASH_KINDS[kind][0]
    row = lib.db.one(f"SELECT deleted_at FROM {table} WHERE id=?", (item_id,))
    if row is None:
        raise not_found(kind, item_id)
    if action == "delete":
        if row["deleted_at"]:
            return _result(kind, item_id, already=True)
        lib.trash_delete(kind, item_id)
        return _result(kind, item_id)
    if not row["deleted_at"]:
        return _result(kind, item_id, already=True)
    lib.trash_restore(kind, item_id)
    return _result(kind, item_id)


def add_items_bulk(lib: Library, project_id: str, payload: Any) -> dict:
    """POST /projects/{id}/items/bulk {items: [{item_kind, item_id}]}."""
    if not isinstance(payload, dict):
        raise err("invalid_request", "Send a list of items.", 422)
    reject_unknown(payload, {"items"})
    lib.get_project(project_id)
    pairs = _pairs(payload, "items", "item_kind", "item_id")
    results: list[dict] = []
    stamp = now()
    with lib.db.tx():
        for kind, item_id in pairs:
            if kind not in ITEM_TABLES or not item_id:
                results.append(_result(kind, item_id, ok=False, error={
                    "code": "invalid_request", "message": "item_kind must be one of " + ", ".join(sorted(ITEM_TABLES)) + "."}))
                continue
            target = lib.db.one(f"SELECT deleted_at FROM {ITEM_TABLES[kind]} WHERE id=?", (item_id,))
            if target is None or target["deleted_at"]:
                results.append(_result(kind, item_id, ok=False, error={
                    "code": f"{kind}_not_found", "message": f"No such {kind}."}))
                continue
            cur = lib.db.run("INSERT OR IGNORE INTO project_item(project_id,item_kind,item_id,added_at) VALUES(?,?,?,?)",
                             (project_id, kind, item_id, stamp))
            results.append(_result(kind, item_id, already=cur.rowcount == 0))
    return {"project_id": project_id, **_tally(results)}
