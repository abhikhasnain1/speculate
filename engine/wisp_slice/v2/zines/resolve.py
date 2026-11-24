"""Resolve page references at render time. A reference to something deleted (or removed outright) is refused
with the page and frame named; nothing is silently substituted. Variants resolve to their pinned revision."""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ...errors import WispError
from ..text_ops import Mark, pages_of, replay
from ..util import loads, sha256_file


def refused(code: str, message: str, status: int, page: int, frame: int | None, **context: Any) -> WispError:
    ctx = {"page_index": page, "page_number": page + 1, **context}
    if frame is not None:
        ctx["frame_index"] = frame
    return WispError(code, message, status_code=status, context=ctx)


@dataclass
class ResolvedVariant:
    variant_id: str
    revision: int
    name: str
    title: str
    authors: list[str]
    text: str
    pages: list[dict]
    marks: list[Mark]
    group_id: str | None


@dataclass
class ResolvedGroup:
    group_id: str
    name: str
    query_text: str
    model: str
    members: list[dict] = field(default_factory=list)       # non-excluded, rank order


class Resolver:
    def __init__(self, db, compose, observe, assets_dir: Path) -> None:
        self.db, self.compose, self.observe, self.assets_dir = db, compose, observe, Path(assets_dir)

    # ----- validation-time lookups (Refs protocol) ------------------------------
    def variant_info(self, variant_id: str) -> dict | None:
        row = self.db.one("SELECT v.*, t.deleted_at AS text_deleted FROM variant v JOIN editable_text t ON t.id=v.text_id "
                          "WHERE v.id=?", (variant_id,))
        if row is None:
            return None
        return {"revision": row["revision"], "group_id": row["group_id"],
                "deleted": bool(row["deleted_at"] or row["text_deleted"]),
                "pages_at": lambda rev, vid=variant_id: len(self._state(self.db.one("SELECT * FROM variant WHERE id=?", (vid,)), rev)[1])}

    def group_exists(self, group_id: str) -> bool:
        row = self.db.one("SELECT deleted_at FROM paragraph_group WHERE id=?", (group_id,))
        return row is not None and not row["deleted_at"]

    def asset_path(self, sha: str) -> Path | None:
        for candidate in sorted(self.assets_dir.glob(f"{sha}.*")):
            if candidate.is_file():
                return candidate
        return None

    def asset_exists(self, sha: str) -> bool:
        return self.asset_path(sha) is not None

    # ----- render-time resolution --------------------------------------------------
    def _state(self, row, revision: int):
        changes = [c for c in self.compose._changes(row["id"]) if c["revision"] <= revision]
        state = replay(row["base_text"], loads(row["base_page_breaks"], []), changes, loads(row["base_format"], None))
        return state, pages_of(state.breaks, len(state.text))

    def variant(self, variant_id: str, revision: int, page: int, frame: int) -> ResolvedVariant:
        row = self.db.one("SELECT * FROM variant WHERE id=?", (variant_id,))
        if row is None:
            raise refused("zine_reference_missing", "A composition used on this page no longer exists.", 409, page, frame,
                          kind="variant", id=variant_id)
        text = self.db.one("SELECT * FROM editable_text WHERE id=?", (row["text_id"],))
        if row["deleted_at"] or text["deleted_at"]:
            raise refused("zine_reference_deleted", "A composition used on this page is in the trash. Restore it or choose "
                          "another.", 409, page, frame, kind="variant", id=variant_id)
        if revision > row["revision"]:
            raise refused("zine_reference_missing", "The pinned revision of this composition does not exist.", 409, page, frame,
                          kind="variant", id=variant_id, revision=revision)
        state, pages = self._state(row, revision)
        return ResolvedVariant(variant_id, revision, row["name"], text["title"], loads(text["authors"], []), state.text, pages,
                               state.changed_marks(), row["group_id"])

    def group(self, group_id: str, page: int, frame: int) -> ResolvedGroup:
        row = self.db.one("SELECT * FROM paragraph_group WHERE id=?", (group_id,))
        if row is None:
            raise refused("zine_reference_missing", "A paragraph group used on this page no longer exists.", 409, page, frame,
                          kind="group", id=group_id)
        if row["deleted_at"]:
            raise refused("zine_reference_deleted", "A paragraph group used on this page is in the trash. Restore it or "
                          "choose another.", 409, page, frame, kind="group", id=group_id)
        return ResolvedGroup(group_id, row["name"], row["query_text"], row["model"],
                             self.observe.group_members(group_id, include_excluded=False))

    def asset(self, sha: str, page: int, frame: int) -> Path:
        path = self.asset_path(sha)
        if path is None:
            raise refused("zine_asset_missing", "An image used on this page is missing from the data folder.", 409, page, frame,
                          sha256=sha)
        if sha256_file(path) != sha:
            raise refused("zine_asset_corrupt", "An image used on this page no longer matches its checksum.", 409, page, frame,
                          sha256=sha)
        return path

    def page(self, pages: list[dict], index: int) -> dict:
        """One page with its references resolved: each frame gets `resolved` (variant, group, path)."""
        page = pages[index]
        frames = []
        for f_index, frame in enumerate(page["frames"]):
            frame = dict(frame)
            kind = frame["type"]
            if kind == "variant":
                frame["resolved"] = self.variant(frame["variant_id"], frame["revision"], index, f_index)
            elif kind == "group":
                gid, variant = frame["group_id"], None
                if frame["variant_id"]:
                    variant = self.variant(frame["variant_id"], frame["revision"], index, f_index)
                if gid is None:
                    previous = pages[index - 1]["frames"][0]
                    variant = self.variant(previous["variant_id"], previous["revision"], index - 1, 0)
                    if not variant.group_id:
                        raise refused("zine_reference_missing", "The composition facing this page has no paragraph group.", 409,
                                      index, f_index, kind="group", id=None)
                    gid = variant.group_id
                frame["resolved"] = self.group(gid, index, f_index)
                frame["styling_variant"] = variant
            elif kind in ("image", "cover") and frame.get("sha256"):
                frame["resolved"] = self.asset(frame["sha256"], index, f_index)
            frames.append(frame)
        return {"index": index, "template": page["template"], "frames": frames}
