"""Tag registry: one row per tag (case-insensitively unique, display case kept), rename/merge/colour, soft delete + restore.

Items keep their tags as JSON arrays (unchanged wire format); the registry is the list of tags the user can manage.
Writers canonicalise through `canon()`, so a tag typed as "SEA" on one item and "sea" on another resolves to one display name.
"""
from __future__ import annotations

import re
from typing import Any

from .db import Database
from .util import dumps, err, loads, new_id, not_found, now, reject_unknown

TAG_MAX = 40
KINDS = {"source": "source_text", "collection": "collection", "db": "embedding_db", "text": "editable_text",
         "project": "project"}
COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")


def clean_tag_name(value: Any, field: str = "name") -> str:
    if not isinstance(value, str):
        raise err("invalid_request", f"{field} must be text of 1–{TAG_MAX} characters.", 422, field=field)
    name = " ".join(value.split())
    if not 1 <= len(name) <= TAG_MAX or "/" in name or any(ord(c) < 32 for c in name):
        raise err("invalid_tag_name", f"A tag name is 1–{TAG_MAX} characters with no slash or control characters.", 422, field=field)
    return name


def clean_color(value: Any) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str) or not COLOR.match(value):
        raise err("invalid_request", "color must be null or a #RRGGBB hex colour.", 422, field="color")
    return value.upper()


class Tags:
    def __init__(self, db: Database) -> None:
        self.db = db

    # ----- canonical names ------------------------------------------------------
    def canon(self, names: list[str]) -> list[str]:
        """Registers unseen tags and returns the list with registry display case, deduplicated case-insensitively."""
        out: list[str] = []
        for raw in names:
            name = clean_tag_name(raw, "tags")
            row = self.db.one("SELECT name FROM tags WHERE name=?", (name,))
            if row is None:
                with self.db.tx():
                    self.db.run("INSERT OR IGNORE INTO tags(name,color,created_at) VALUES(?,?,?)", (name, None, now()))
                row = self.db.one("SELECT name FROM tags WHERE name=?", (name,))
            display = row["name"]
            if display.casefold() not in {x.casefold() for x in out}:
                out.append(display)
        return out

    # ----- views ----------------------------------------------------------------------
    def _usage(self) -> dict[str, dict[str, list[str]]]:
        usage: dict[str, dict[str, list[str]]] = {}
        for kind, table in KINDS.items():
            for row in self.db.all(f"SELECT id, tags FROM {table} WHERE deleted_at IS NULL"):
                for tag in loads(row["tags"], []):
                    usage.setdefault(tag.casefold(), {}).setdefault(kind, []).append(row["id"])
        return usage

    def _tag_dict(self, row, usage: dict) -> dict:
        used = usage.get(row["name"].casefold(), {})
        counts = {kind: len(used.get(kind, [])) for kind in KINDS}
        return {"name": row["name"], "color": row["color"], "created_at": row["created_at"], "counts": counts,
                "total": sum(counts.values())}

    def list(self) -> list[dict]:
        usage = self._usage()
        return [self._tag_dict(r, usage) for r in self.db.all("SELECT * FROM tags ORDER BY name COLLATE NOCASE")]

    def get_row(self, name: Any):
        row = self.db.one("SELECT * FROM tags WHERE name=?", (name,)) if isinstance(name, str) else None
        if row is None:
            raise not_found("tag", str(name))
        return row

    def get(self, name: str) -> dict:
        return self._tag_dict(self.get_row(name), self._usage())

    # ----- writes ------------------------------------------------------------------------
    def create(self, payload: dict) -> dict:
        reject_unknown(payload, {"name", "color"})
        name = clean_tag_name(payload.get("name"))
        color = clean_color(payload.get("color"))
        if self.db.one("SELECT 1 FROM tags WHERE name=?", (name,)):
            raise err("tag_exists", "A tag with that name already exists.", 409, name=name)
        with self.db.tx():
            self.db.run("INSERT INTO tags(name,color,created_at) VALUES(?,?,?)", (name, color, now()))
        return self.get(name)

    def _rewrite(self, old: str, new: str | None) -> list[dict]:
        """Replace (or with new=None remove) tag `old` on every item, case-insensitively. Returns [{kind,id}] affected."""
        affected = []
        for kind, table in KINDS.items():
            for row in self.db.all(f"SELECT id, tags FROM {table}"):
                tags = loads(row["tags"], [])
                if not any(t.casefold() == old.casefold() for t in tags):
                    continue
                out: list[str] = []
                for t in tags:
                    t = new if t.casefold() == old.casefold() else t
                    if t is not None and t.casefold() not in {x.casefold() for x in out}:
                        out.append(t)
                self.db.run(f"UPDATE {table} SET tags=? WHERE id=?", (dumps(out), row["id"]))
                affected.append({"kind": kind, "id": row["id"]})
        return affected

    def patch(self, name: str, payload: dict) -> dict:
        reject_unknown(payload, {"name", "color"})
        row = self.get_row(name)
        merged, affected = False, []
        with self.db.tx():
            if "color" in payload:
                self.db.run("UPDATE tags SET color=? WHERE name=?", (clean_color(payload["color"]), row["name"]))
            current = row["name"]
            if "name" in payload:
                new = clean_tag_name(payload["name"])
                if new != current:
                    other = self.db.one("SELECT * FROM tags WHERE name=?", (new,))
                    if other is not None and other["name"].casefold() != current.casefold():
                        merged = True           # onto another existing tag: the two become one, the target keeps its name/colour
                        new = other["name"]
                        affected = self._rewrite(current, new)
                        self.db.run("DELETE FROM tags WHERE name=?", (current,))
                        if other["color"] is None and row["color"] is not None and "color" not in payload:
                            self.db.run("UPDATE tags SET color=? WHERE name=?", (row["color"], new))
                    else:
                        affected = self._rewrite(current, new)
                        self.db.run("UPDATE tags SET name=? WHERE name=?", (new, current))
                    current = new
        return {"tag": self.get(current), "merged": merged, "affected": affected}

    def delete(self, name: str) -> dict:
        row = self.get_row(name)
        with self.db.tx():
            affected = self._rewrite(row["name"], None)
            trash_id = new_id("tgd")
            self.db.run("INSERT INTO tag_trash(id,name,color,items,deleted_at) VALUES(?,?,?,?,?)",
                        (trash_id, row["name"], row["color"], dumps(affected), now()))
            self.db.run("DELETE FROM tags WHERE name=?", (row["name"],))
        return {"name": row["name"], "color": row["color"], "deleted": True, "affected": affected,
                "affected_ids": [a["id"] for a in affected]}

    def restore(self, name: str) -> dict:
        if not isinstance(name, str):
            raise not_found("tag", str(name))
        trashed = self.db.one("SELECT * FROM tag_trash WHERE name=? AND restored_at IS NULL ORDER BY deleted_at DESC, rowid DESC", (name,))
        if trashed is None:
            raise err("tag_not_in_trash", "That tag was not deleted (or was already restored).", 404, name=name)
        with self.db.tx():
            existing = self.db.one("SELECT name FROM tags WHERE name=?", (name,))
            display = existing["name"] if existing else trashed["name"]
            if existing is None:
                self.db.run("INSERT INTO tags(name,color,created_at) VALUES(?,?,?)", (trashed["name"], trashed["color"], now()))
            restored = []
            for item in loads(trashed["items"], []):
                table = KINDS[item["kind"]]
                target = self.db.one(f"SELECT tags FROM {table} WHERE id=?", (item["id"],))
                if target is None:
                    continue
                tags = loads(target["tags"], [])
                if display.casefold() not in {t.casefold() for t in tags}:
                    tags.append(display)
                    self.db.run(f"UPDATE {table} SET tags=? WHERE id=?", (dumps(tags), item["id"]))
                restored.append(item)
            self.db.run("UPDATE tag_trash SET restored_at=? WHERE id=?", (now(), trashed["id"]))
        return {"tag": self.get(display), "restored": restored, "restored_ids": [r["id"] for r in restored],
                "merged": existing is not None}
