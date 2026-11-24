"""Recently opened items (S2.5): the shell's "Recent" list and command palette."""
from __future__ import annotations

from typing import Any

from .db import Database
from .library import TRASH_KINDS
from .util import err, not_found, now, reject_unknown

KEEP = 100


class Recents:
    def __init__(self, db: Database) -> None:
        self.db = db

    def _parent(self, kind: str, item_id: str) -> dict | None:
        """Where a variant or a group lives, so the app can open it (a variant opens in its text, a group in its database)."""
        if kind == "variant":
            row = self.db.one("SELECT text_id FROM variant WHERE id=?", (item_id,))
            return {"kind": "text", "id": row["text_id"], "text_id": row["text_id"]} if row else None
        if kind == "group":
            row = self.db.one("SELECT db_id FROM paragraph_group WHERE id=?", (item_id,))
            return {"kind": "db", "id": row["db_id"], "db_id": row["db_id"]} if row else None
        return None

    def record(self, payload: dict) -> dict:
        reject_unknown(payload, {"kind", "id"})
        kind, item_id = payload.get("kind"), payload.get("id")
        if kind not in TRASH_KINDS or not isinstance(item_id, str):
            raise err("invalid_request", "kind must be one of " + ", ".join(TRASH_KINDS) + " and id a string.", 422)
        table, column = TRASH_KINDS[kind]
        target = self.db.one(f"SELECT {column} AS label, deleted_at FROM {table} WHERE id=?", (item_id,))
        if target is None or target["deleted_at"]:
            raise not_found(kind, item_id)
        stamp = now()
        with self.db.tx():
            # Replace, not update: the row gets a new rowid, so when two opens share a millisecond the later one still
            # sorts first (the list orders by opened_at, then rowid).
            self.db.run("INSERT OR REPLACE INTO recents(kind,item_id,opened_at) VALUES(?,?,?)", (kind, item_id, stamp))
            self.db.run("DELETE FROM recents WHERE rowid IN (SELECT rowid FROM recents ORDER BY opened_at DESC, rowid DESC "
                        "LIMIT -1 OFFSET ?)", (KEEP,))
        return {"kind": kind, "id": item_id, "name": target["label"], "opened_at": stamp,
                "parent": self._parent(kind, item_id)}

    def list(self, limit: int = 20, kinds: list[str] | None = None) -> list[dict]:
        out: list[dict] = []
        for row in self.db.all("SELECT * FROM recents ORDER BY opened_at DESC, rowid DESC"):
            kind = row["kind"]
            if kinds and kind not in kinds:
                continue
            table, column = TRASH_KINDS[kind]
            target = self.db.one(f"SELECT {column} AS label, deleted_at FROM {table} WHERE id=?", (row["item_id"],))
            if target is None or target["deleted_at"]:
                continue                      # gone or in the trash: not offered
            out.append({"kind": kind, "id": row["item_id"], "name": target["label"], "opened_at": row["opened_at"],
                        "parent": self._parent(kind, row["item_id"])})
            if len(out) >= limit:
                break
        return out

    def clear(self) -> dict:
        with self.db.tx():
            n = self.db.run("DELETE FROM recents").rowcount
        return {"cleared": n}
