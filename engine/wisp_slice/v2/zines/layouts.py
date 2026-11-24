"""Freeform zine model v2 (`speculate-zine-v2`): frame defaults, layout expansion and the v1 -> v2 conversion.

Boxes are fractions of the page trim, origin top-left: {x, y, w, h}. Text sizes in frames are in "u" = 1% of the
page width (so a layout prints at any finished size); the frontend sets them as `size * 1cqw`.

The slot geometry of the old house layout lives here in fractional form. It is computed with exactly the same
arithmetic as `pages.Ctx` and `pages.layout_text_image`, and the tests compare every migrated box with what the
old layout engine reported, so the two cannot drift apart.
"""
from __future__ import annotations

import hashlib
from typing import Any, Callable

from ..riso import DEFAULT_PAPER
from .house import FINISHED_MM, HOUSE, PAPER_MM

MODEL_VERSION = 2
TEMPLATE_VERSION_V2 = "speculate-zine-v2"
SIZE_STEP_FACTOR = {-3: 0.6, -2: 0.7, -1: 0.85, 0: 1.0, 1: 1.25, 2: 1.6, 3: 2.0, 4: 2.5, 5: 3.2, 6: 4.0}
TEXT_COLOR = "#111111"
G700 = "#374151"

BODY = HOUSE["type"]["body"][0]
TITLE = HOUSE["type"]["cover_title"][0]
SUBTITLE = HOUSE["type"]["cover_subtitle"][0]


def stable_id(prefix: str, *parts: Any) -> str:
    digest = hashlib.sha256("|".join(str(p) for p in parts).encode()).hexdigest()[:12]
    return f"{prefix}_{digest}"


def blank_background() -> dict:
    return {"color": None, "asset_id": None, "fit": "cover"}


def blank_guides() -> dict:
    return {"x": [], "y": []}


# ----------------------------------------------------------------------------------------------- v1 slot geometry
class Slots:
    """The old house margins as fractions of a page of W x H (any unit): same arithmetic as pages.Ctx."""

    def __init__(self, width: float, height: float) -> None:
        self.W, self.H = width, height
        u = width / 100.0
        m = HOUSE["margins"]
        self.u = u
        self.left, self.right = m["left"] * u, width - m["right"] * u
        self.top, self.bottom = height - m["top"] * u, m["bottom"] * u

    @property
    def content_w(self) -> float:
        return self.right - self.left

    @property
    def content_h(self) -> float:
        return self.top - self.bottom

    def box(self, x: float, y_top: float, w: float, h: float) -> dict:
        """(x, y_top = distance of the box's top edge from the bottom of the page, w, h) -> fractional box, origin top-left."""
        return {"x": x / self.W, "y": (self.H - y_top) / self.H, "w": w / self.W, "h": h / self.H}

    def content(self) -> dict:
        return self.box(self.left, self.top, self.content_w, self.content_h)

    def text_image(self, n_text: int, has_image: bool, order: list[str]) -> list[dict]:
        """Boxes for a text_image page in `order` (a list of 'text'/'image'), as pages.layout_text_image stacks them."""
        content_h = self.content_h
        gap = 2.5 * self.u
        n_gaps = max(0, len(order) - 1)
        image_h = (content_h if not n_text else HOUSE["image_share"] * content_h) if has_image else 0
        text_h = (content_h - n_gaps * gap - image_h) / n_text if n_text else 0
        y, out = self.top, []
        for kind in order:
            h = image_h if kind == "image" else text_h
            out.append(self.box(self.left, y, self.content_w, h))
            y -= h + gap
        return out

    def cover(self, has_image: bool) -> dict:
        """Boxes of the cover: image (when present), title and subtitle regions."""
        content_h = self.content_h
        out: dict = {}
        y = self.top
        if has_image:
            h = 0.5 * content_h
            out["image"] = self.box(self.left, y, self.content_w, h)
            y -= h + 4 * self.u
        else:
            y -= 0.18 * content_h
        region = y - self.bottom
        out["title"] = self.box(self.left, y, self.content_w, 0.6 * region)
        out["subtitle"] = self.box(self.left, y - 0.6 * region, self.content_w, 0.4 * region)
        return out


# ----------------------------------------------------------------------------------------------- frame builders
def frame(kind: str, box: dict, fid: str, **fields: Any) -> dict:
    out = {"id": fid, "type": kind, "box": dict(box), "rotation": 0, "z": 0, "locked": False, "hidden": False, "opacity": 1,
           "name": "", "group": None}
    out.update(fields)
    return out


def text_frame(box: dict, fid: str, text: str = "", runs: list | None = None, *, size: float = BODY, fit: str = "auto", **extra: Any) -> dict:
    return frame("text", box, fid, delta={"text": text, "runs": runs or []}, fit=fit, size=size, min_size=None, max_size=None,
                 valign="top", padding=0, columns=1, fill=None, stroke=None, stroke_w=0, radius=0, block={}, overflow=False,
                 effects={}, **extra)


def image_frame(box: dict, fid: str, asset_id: str | None = None, fit: str = "cover", **extra: Any) -> dict:
    return frame("image", box, fid, asset_id=asset_id, fit=fit, crop=None, focal={"x": 0.5, "y": 0.5}, radius=0, stroke=None,
                 stroke_w=0, filter="none", **extra)


def composition_frame(box: dict, fid: str, **fields: Any) -> dict:
    base = {"variant_id": None, "revision": None, "page": 0, "show_marks": True, "show_title": True, "show_author": True,
            "show_source": False, "replaced_words": False}
    return frame("composition", box, fid, **{**base, **fields}, fit="fixed", size=BODY, min_size=None, max_size=None,
                 valign="top", padding=0, columns=1, fill=None, stroke=None, stroke_w=0, radius=0, block={}, overflow=False,
                 effects={})


def context_frame(box: dict, fid: str, **fields: Any) -> dict:
    base = {"group_id": None, "members": "all", "limit": None, "show_scores": True, "show_pages": True, "show_source": True,
            "show_credits": True, "variant_id": None, "revision": None}
    return frame("context", box, fid, **{**base, **fields}, fit="fixed", size=HOUSE["type"]["passage"][0], min_size=None,
                 max_size=None, valign="top", padding=0, columns=1, fill=None, stroke=None, stroke_w=0, radius=0, block={},
                 overflow=False, effects={})


CONTEXT_DEFAULTS = {"composition_id": None, "view": "replaced", "align": True, "grouping": "sentence", "show_number": "auto",
                    "show_original": True, "strike_original": False, "show_arrow": False, "show_replacement": False,
                    "show_source": False, "show_label": False, "show_meta": True}


def comp_context_frame(box: dict, fid: str, **fields: Any) -> dict:
    """A Context frame: tells what happened in one composition frame. `part_styles` holds per-part style overrides."""
    base = {**CONTEXT_DEFAULTS, "part_styles": {}}
    fields = {"size": 2.9, **fields}
    return frame("comp_context", box, fid, **{**base, **fields}, fit="fixed", min_size=None, max_size=None,
                 valign="top", padding=0, columns=1, fill=None, stroke=None, stroke_w=0, radius=0, block={}, overflow=False,
                 effects={})


def make_page(origin: str, frames: list[dict], pid: str) -> dict:
    return {"id": pid, "origin": origin, "background": blank_background(), "frames": frames, "guides": blank_guides()}


# ----------------------------------------------------------------------------------------------- layouts
LAYOUTS = {
    "blank": "An empty page.",
    "cover": "Title, subtitle and an optional picture in the house cover layout.",
    "text": "One text frame filling the content area.",
    "text_image": "Two text frames around a picture (the classic house page).",
    "image_full": "A picture bleeding off all four edges.",
    "composition": "A composition (your edited text) in the content area.",
    "paragraph_group": "A paragraph group's passages in the content area.",
    "context": "A composition with its Context beside it, each sentence level with its replaced words.",
}


def expand_layout(layout: str, width: float, height: float, params: dict | None, make_id: Callable[[str], str]) -> list[dict]:
    """Frames of a layout for a page of `width` x `height` (any unit). `params` fills content slots."""
    params = params or {}
    s = Slots(width, height)
    if layout == "blank":
        return []
    if layout == "text":
        return [text_frame(s.content(), make_id("text"), name="Text")]
    if layout == "image_full":
        return [image_frame({"x": 0.0, "y": 0.0, "w": 1.0, "h": 1.0}, make_id("image"), params.get("asset_id"), name="Image")]
    if layout == "composition":
        return [composition_frame(s.content(), make_id("comp"), name="Composition",
                                  **{k: params[k] for k in ("variant_id", "revision", "page") if k in params})]
    if layout == "context":
        c = s.content()
        gap = 0.03
        comp_w = round((c["w"] - gap) * 0.6, 6)
        comp_id = make_id("comp")
        comp = composition_frame({**c, "w": comp_w}, comp_id, name="Composition",
                                 **{k: params[k] for k in ("variant_id", "revision", "page") if k in params})
        # the Context starts in its composition's text size (and, unset, its font, leading and colour)
        ctx = comp_context_frame({**c, "x": round(c["x"] + comp_w + gap, 6), "w": round(c["w"] - comp_w - gap, 6)}, make_id("ctx"),
                                 name="Context", composition_id=comp_id, size=comp["size"])
        return [comp, ctx]
    if layout == "paragraph_group":
        return [context_frame(s.content(), make_id("ctx"), name="Paragraph group",
                              **{k: params[k] for k in ("group_id", "variant_id", "revision") if k in params})]
    if layout == "text_image":
        order = ["text", "image", "text"]
        boxes = s.text_image(2, True, order)
        return [text_frame(boxes[0], make_id("text"), name="Text 1"),
                image_frame(boxes[1], make_id("image"), params.get("asset_id"), name="Image"),
                text_frame(boxes[2], make_id("text"), name="Text 2")]
    if layout == "cover":
        boxes = s.cover(bool(params.get("asset_id")))
        out = []
        if params.get("asset_id"):
            out.append(image_frame(boxes["image"], make_id("image"), params["asset_id"], name="Cover image"))
        title = str(params.get("title") or "")
        out.append(text_frame(boxes["title"], make_id("title"), title, [{"start": 0, "end": len(title), "bold": True}] if title else [],
                              size=TITLE, name="Title"))
        sub = str(params.get("subtitle") or "")
        out.append(text_frame(boxes["subtitle"], make_id("sub"), sub, [{"start": 0, "end": len(sub), "color": G700}] if sub else [],
                              size=SUBTITLE, name="Subtitle"))
        return out
    raise KeyError(layout)


def describe_layouts(width: float, height: float) -> list[dict]:
    out = []
    for layout, description in LAYOUTS.items():
        counter = iter(range(1000))
        frames = expand_layout(layout, width, height, {}, lambda p: f"{p}_{next(counter)}")
        out.append({"id": layout, "description": description, "frames": frames,
                    "params": {"cover": ["title", "subtitle", "asset_id"], "text_image": ["asset_id"], "image_full": ["asset_id"],
                               "composition": ["variant_id", "revision", "page"], "context": ["variant_id", "revision", "page"],
                               "paragraph_group": ["group_id", "variant_id", "revision"]}.get(layout, [])})
    return out


# ----------------------------------------------------------------------------------------------- v1 -> v2
def finished_page_size(fmt: str, page_size: str, custom_mm: dict | None) -> tuple[float, float]:
    """Finished page (w, h) in points: the reader size, or the imposition panel for the sheet formats. These are the very
    numbers the old renderer laid pages out at, so migrated boxes match its slot rectangles bit for bit."""
    from .house import MM, paper_dimensions, reader_dimensions
    from .impose import geometry
    try:
        if fmt == "reader":
            w, h = reader_dimensions(page_size, custom_mm)
            return w * MM, h * MM
        geo = geometry(*paper_dimensions(page_size, custom_mm))
        return geo.panel_w, geo.panel_h
    except Exception:
        return FINISHED_MM["A6"][0] * 72.0 / 25.4, FINISHED_MM["A6"][1] * 72.0 / 25.4


def convert_page_v1(page: dict, index: int, width: float, height: float, zine_id: str,
                    variant_group: Callable[[str], str | None] | None = None, previous_variant: dict | None = None) -> dict:
    """One v1 page ({template, frames}) as a v2 page. Boxes come from the old slot geometry."""
    s = Slots(width, height)
    template, v1 = page["template"], page.get("frames", [])
    fid = lambda kind, n=0: stable_id("f", zine_id, index, kind, n)
    frames: list[dict] = []
    if template in ("composition", "spread_pair") and v1:
        f = v1[0]
        frames = [composition_frame(s.content(), fid("comp"), name="Composition", variant_id=f["variant_id"], revision=f["revision"],
                                    page=f.get("page", 0), show_marks=f.get("show_marks", True), show_title=f.get("show_title", True),
                                    replaced_words=f.get("replaced_words", False))]
    elif template == "context" and v1:
        f = v1[0]
        group_id = f.get("group_id")
        if group_id is None and variant_group and previous_variant:
            group_id = variant_group(previous_variant["variant_id"])          # "the facing composition's group", resolved now
        frames = [context_frame(s.content(), fid("ctx"), name="Paragraph group", group_id=group_id, members=f.get("members", "all"),
                                limit=f.get("limit"), show_scores=f.get("show_scores", True), show_pages=f.get("show_pages", True),
                                show_source=f.get("show_source", True), show_credits=f.get("show_credits", True),
                                variant_id=f.get("variant_id"), revision=f.get("revision"))]
    elif template == "text_image":
        order = [("image" if f["type"] == "image" else "text") for f in v1]
        boxes = s.text_image(sum(1 for o in order if o == "text"), "image" in order, order)
        for n, (f, box) in enumerate(zip(v1, boxes)):
            if f["type"] == "image":
                frames.append(image_frame(box, fid("image", n), f["sha256"], f.get("fit", "cover"), name="Image"))
            else:
                delta = f["delta"]
                runs = [{"start": r["start"], "end": r["end"],
                         **{k: True for k in ("bold", "italic", "underline") if r.get(k)},
                         **({"size_step": r["size_step"]} if r.get("size_step") else {})} for r in delta["runs"]]
                runs = [r for r in runs if len(r) > 2]
                frames.append(text_frame(box, fid("text", n), delta["text"], runs, fit="fixed", name=f.get("slot", "text").replace("_", " ").title()))
    elif template == "cover" and v1:
        f = v1[0]
        boxes = s.cover(bool(f.get("sha256")))
        if f.get("sha256"):
            frames.append(image_frame(boxes["image"], fid("image"), f["sha256"], f.get("fit", "cover"), name="Cover image"))
        title = f["title"]
        frames.append(text_frame(boxes["title"], fid("title"), title, [{"start": 0, "end": len(title), "bold": True}],
                                 size=TITLE, fit="fixed", name="Title"))
        if f.get("subtitle"):
            sub = f["subtitle"]
            frames.append(text_frame(boxes["subtitle"], fid("sub"), sub, [{"start": 0, "end": len(sub), "color": G700}],
                                     size=SUBTITLE, fit="fixed", name="Subtitle"))
    for z, fr in enumerate(frames):
        fr["z"] = z
    return make_page(template, frames, stable_id("pg", zine_id, index))


def convert_pages_v1(pages: list[dict], fmt: str, page_size: str, custom_mm: dict | None, zine_id: str,
                     variant_group: Callable[[str], str | None] | None = None) -> list[dict]:
    w, h = finished_page_size(fmt, page_size, custom_mm)
    out, previous = [], None
    for i, page in enumerate(pages):
        out.append(convert_page_v1(page, i, w, h, zine_id, variant_group, previous))
        previous = page["frames"][0] if page["template"] in ("composition", "spread_pair") and page["frames"] else None
    return out


def migrate_rows(conn) -> int:
    """Data migration: every existing v1 zine becomes a v2 zine. The v1 pages are kept in `pages_v1`."""
    import json
    count = 0

    def variant_group(variant_id: str) -> str | None:
        row = conn.execute("SELECT group_id FROM variant WHERE id=?", (variant_id,)).fetchone()
        return row[0] if row else None

    rows = conn.execute("SELECT id, format, page_size, custom_mm, pages FROM zine WHERE version=1").fetchall()
    for row in rows:
        zine_id, fmt, page_size, custom, pages_json = row[0], row[1], row[2], row[3], row[4]
        try:
            pages = json.loads(pages_json)
            new = convert_pages_v1(pages, fmt, page_size, json.loads(custom) if custom else None, zine_id, variant_group)
        except Exception:
            continue                      # leave an unreadable row as it was rather than lose it
        conn.execute("UPDATE zine SET pages_v1=?, pages=?, version=2 WHERE id=?",
                     (pages_json, json.dumps(new, ensure_ascii=False, separators=(",", ":")), zine_id))
        count += 1
    return count
