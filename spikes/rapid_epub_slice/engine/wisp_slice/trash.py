"""Shared recoverable-trash SQL helpers; callers own transactions and storage."""
from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from typing import Any

from .errors import WispError


def install_trash_schema(connection: sqlite3.Connection) -> None:
    connection.execute("""CREATE TABLE IF NOT EXISTS trash_items (
        kind TEXT NOT NULL, entity_id TEXT NOT NULL, name TEXT NOT NULL,
        entity_revision INTEGER NOT NULL, trash_revision INTEGER NOT NULL,
        state TEXT NOT NULL, trashed_at TEXT NOT NULL, files_json TEXT NOT NULL,
        error TEXT, PRIMARY KEY(kind,entity_id))""")


def trash_revision(connection: sqlite3.Connection, kind: str, entity_id: str) -> int:
    row = connection.execute("SELECT trash_revision FROM trash_items WHERE kind=? AND entity_id=?", (kind, entity_id)).fetchone()
    return int(row[0]) if row else 0


def get_trash_entry(connection: sqlite3.Connection, kind: str, entity_id: str,
                    *, include_restored: bool = False) -> dict[str, Any] | None:
    row = connection.execute("SELECT * FROM trash_items WHERE kind=? AND entity_id=?", (kind, entity_id)).fetchone()
    if row is None or (row["state"] == "restored" and not include_restored):
        return None
    return _entry(row)


def list_trash_entries(connection: sqlite3.Connection, kinds: tuple[str, ...]) -> list[dict[str, Any]]:
    if not kinds:
        return []
    placeholders = ",".join("?" for _ in kinds)
    return [_entry(row) for row in connection.execute(
        f"SELECT * FROM trash_items WHERE kind IN ({placeholders}) AND state!='restored' ORDER BY trashed_at DESC,entity_id", kinds)]


def assert_not_trashed(connection: sqlite3.Connection, kind: str, entity_id: str) -> None:
    entry = get_trash_entry(connection, kind, entity_id)
    if entry:
        raise WispError("entity_trashed", "This item is in Trash. Restore it before using it for new work.", status_code=409,
                        context={"kind": kind, "entity_id": entity_id, "trash_revision": entry["trash_revision"]})


def mark_trashed(connection: sqlite3.Connection, kind: str, entity_id: str, *, name: str,
                 entity_revision: int, expected_trash_revision: int,
                 files: list[dict[str, Any]] | None = None, state: str = "trashed") -> dict[str, Any]:
    _expected(connection, kind, entity_id, expected_trash_revision)
    assert_not_trashed(connection, kind, entity_id)
    connection.execute("""INSERT INTO trash_items VALUES(?,?,?,?,?,?,?,?,NULL)
        ON CONFLICT(kind,entity_id) DO UPDATE SET name=excluded.name,entity_revision=excluded.entity_revision,
        trash_revision=excluded.trash_revision,state=excluded.state,trashed_at=excluded.trashed_at,
        files_json=excluded.files_json,error=NULL""",
        (kind, entity_id, name, entity_revision, expected_trash_revision + 1, state, _now(), _files(files or [])))
    return get_trash_entry(connection, kind, entity_id, include_restored=True)


def mark_restored(connection: sqlite3.Connection, kind: str, entity_id: str,
                  *, expected_trash_revision: int) -> dict[str, Any]:
    _expected(connection, kind, entity_id, expected_trash_revision)
    if not get_trash_entry(connection, kind, entity_id):
        raise WispError("trash_item_not_found", "This item is not in Trash.", status_code=404)
    connection.execute("UPDATE trash_items SET state='restored',trash_revision=trash_revision+1,error=NULL WHERE kind=? AND entity_id=?", (kind, entity_id))
    return get_trash_entry(connection, kind, entity_id, include_restored=True)


def update_trash_state(connection: sqlite3.Connection, kind: str, entity_id: str, *, state: str,
                       files: list[dict[str, Any]] | None = None, error: str | None = None) -> dict[str, Any]:
    if state not in ("planned", "moving", "trashed", "restoring", "needs_attention"):
        raise WispError("invalid_trash_state", "The recovery state is invalid.")
    if not get_trash_entry(connection, kind, entity_id):
        raise WispError("trash_item_not_found", "This item is not in Trash.", status_code=404)
    if files is None:
        connection.execute("UPDATE trash_items SET state=?,error=? WHERE kind=? AND entity_id=?", (state, error, kind, entity_id))
    else:
        connection.execute("UPDATE trash_items SET state=?,files_json=?,error=? WHERE kind=? AND entity_id=?", (state, _files(files), error, kind, entity_id))
    return get_trash_entry(connection, kind, entity_id, include_restored=True)


def _expected(connection: sqlite3.Connection, kind: str, entity_id: str, expected: int) -> None:
    if type(expected) is not int or expected < 0:
        raise WispError("invalid_revision", "The expected trash revision must be a non-negative integer.", status_code=422)
    current = trash_revision(connection, kind, entity_id)
    if current != expected:
        raise WispError("trash_revision_conflict", "This item's Trash state changed. Refresh before continuing.", status_code=409,
                        context={"expected_revision": expected, "current_revision": current})


def _entry(row: sqlite3.Row) -> dict[str, Any]:
    try:
        files = json.loads(row["files_json"])
        if not isinstance(files, list):
            raise ValueError()
    except (ValueError, TypeError, RecursionError) as exc:
        raise WispError("trash_record_corrupt", "The recovery record is invalid and was left unchanged.", status_code=500) from exc
    return {"kind": row["kind"], "entity_id": row["entity_id"], "name": row["name"],
            "entity_revision": row["entity_revision"], "trash_revision": row["trash_revision"],
            "state": row["state"], "trashed_at": row["trashed_at"], "files": files,
            "needs_attention": row["state"] == "needs_attention", "can_restore": row["state"] != "restored",
            "error": row["error"]}


def _files(files: list[dict[str, Any]]) -> str:
    return json.dumps(files, ensure_ascii=False, allow_nan=False, sort_keys=True, separators=(",", ":"))


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")
