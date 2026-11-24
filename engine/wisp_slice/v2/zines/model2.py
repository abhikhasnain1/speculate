"""Validation of the freeform v2 page model, riso colour rules and riso conversion. Pure apart from `Refs` lookups.

Errors name the page and frame (`page_index`, `frame_index`, `frame_id`) like the v1 model did.
"""
from __future__ import annotations

import json
import math
import re
from copy import deepcopy
from typing import Any

from ...errors import WispError
from .. import formatting
from ..riso import INK_IDS, clean_colour, is_ink_colour, nearest_ink, norm_hex, ink_rgb, HEX
from .layouts import MODEL_VERSION, blank_background, blank_guides, stable_id
from .model import FORMAT_PAGES, READER_PAGES, check_page_count

SHA256 = re.compile(r"^[0-9a-f]{64}$")
FRAME_TYPES = ("text", "composition", "context", "comp_context", "image", "shape")
CONTEXT_VIEWS = ("replaced", "sentences", "passages")
CONTEXT_GROUPINGS = ("word", "sentence", "paragraph")
CONTEXT_PARTS = ("number", "original", "arrow", "replacement", "source", "label")
BORDER_STYLES = ("none", "solid", "dashed", "dotted", "double")
# what a part's style may set (sizes are in em of the frame's text): colour, background, weight and, for the number
# badge, the whole box (border, radius, padding, shadow) like a mark effect
PART_STYLE_KEYS = {"color", "bg", "size", "bold", "italic", "border_w", "border_style", "border_color", "radius", "padding", "shadow"}
MAX_FRAMES = 40
MIN_BOX = 0.03
BLEED = 0.05
FITS_IMAGE = ("cover", "contain", "crop")
FILTER = re.compile(r"^(none|mono|riso:[a-z_]+|duotone:[a-z_]+,[a-z_]+)$")
COLOUR_KEYS = ("color", "fill", "stroke", "highlight", "background", "bg")
COMMON = {"id", "type", "box", "rotation", "z", "locked", "hidden", "opacity", "name", "group"}
TEXT_OPTS = {"fit", "size", "min_size", "max_size", "valign", "padding", "columns", "fill", "stroke", "stroke_w", "radius", "block",
             "overflow", "effects"}
TYPE_KEYS = {
    "text": {"delta"} | TEXT_OPTS,
    "composition": {"variant_id", "revision", "page", "show_marks", "show_title", "show_author", "show_source",
                    "replaced_words", "shows", "context_view", "context_display"} | TEXT_OPTS,
    # A Context frame tells what happened in one composition frame (any page of the zine); "context" above is the
    # paragraph-group frame, whose name changed in the app but not in stored zines.
    "comp_context": {"composition_id", "view", "align", "grouping", "show_number", "show_original", "strike_original", "show_arrow",
                     "show_replacement", "show_source", "show_label", "show_meta", "part_styles"} | TEXT_OPTS,
    "context": {"group_id", "members", "limit", "show_scores", "show_pages", "show_source", "show_credits", "variant_id",
                "revision"} | TEXT_OPTS,
    "image": {"asset_id", "fit", "crop", "focal", "radius", "stroke", "stroke_w", "filter"},
    "shape": {"kind", "fill", "stroke", "stroke_w"},
}
# A text size is stored in u (1 % of the page width). 1 pt to 999 pt must fit on any page the studio makes: 999 pt is
# 880 u on a 40 mm page, and 1 pt is 0.07 u on a 400 mm one.
SIZE_U = (0.02, 1000)
MAX_TEXT = 20000


def bad(message: str, page: int | None = None, frame: int | None = None, code: str = "invalid_zine_page", **context: Any) -> WispError:
    ctx = dict(context)
    if page is not None:
        ctx["page_index"], ctx["page_number"] = page, page + 1
    if frame is not None:
        ctx["frame_index"] = frame
    return WispError(code, message, status_code=422, context=ctx or None)


class Where:
    """Carries page/frame position into every error."""

    def __init__(self, page: int, frame: int | None = None, frame_id: str | None = None) -> None:
        self.page, self.frame, self.frame_id = page, frame, frame_id

    def err(self, message: str, code: str = "invalid_zine_page", **ctx: Any) -> WispError:
        if self.frame_id:
            ctx["frame_id"] = self.frame_id
        return bad(message, self.page, self.frame, code, **ctx)


def _num(value: Any, where: Where, field: str, lo: float, hi: float) -> float | int:
    if type(value) not in (int, float) or isinstance(value, bool) or not math.isfinite(value) or not lo <= value <= hi:
        raise where.err(f"{field} must be a number from {lo:g} to {hi:g}.", field=field)
    return value


def _bool(value: Any, where: Where, field: str) -> bool:
    if type(value) is not bool:
        raise where.err(f"{field} must be true or false.", field=field)
    return value


def _opt_int(value: Any, where: Where, field: str, lo: int, hi: int) -> int | None:
    if value is None:
        return None
    if type(value) is not int or not lo <= value <= hi:
        raise where.err(f"{field} must be null or an integer from {lo} to {hi}.", field=field)
    return value


def zine_colour(value: Any, where: Where, field: str, riso: dict) -> Any:
    """A colour as hex or {ink, tint}. With riso on, only {ink, tint} with an ink in the zine's set."""
    if value is None:
        return None
    try:
        colour = clean_colour(value, field)
    except WispError as exc:
        raise where.err(exc.message, code=exc.code, field=field) from None
    if riso["enabled"]:
        if isinstance(colour, str):
            raise where.err("Riso mode uses ink colours: choose an ink and a tint, not a free colour.", code="riso_free_colour",
                            field=field, color=colour)
        if colour["ink"] not in riso["inks"]:
            raise where.err("That ink is not one of this zine's inks.", code="riso_ink_not_in_set", field=field, ink=colour["ink"],
                            inks=riso["inks"])
    return colour


def _scan_effects(value: Any, where: Where, riso: dict, path: str) -> Any:
    """Effects are free-form, but colours inside them follow the same rules."""
    if isinstance(value, dict):
        out = {}
        for k, v in value.items():
            if k in COLOUR_KEYS and (isinstance(v, str) and HEX.match(v.strip()) or is_ink_colour(v)):
                out[k] = zine_colour(v, where, f"{path}.{k}", riso)
            else:
                out[k] = _scan_effects(v, where, riso, f"{path}.{k}")
        return out
    if isinstance(value, list):
        return [_scan_effects(v, where, riso, path) for v in value]
    return value


def clean_box(box: Any, where: Where, kind: str, shape_kind: str | None) -> dict:
    if not isinstance(box, dict) or set(box) != {"x", "y", "w", "h"}:
        raise where.err("box is {x, y, w, h}, fractions of the page.", field="box")
    x, y, w, h = (_num(box[k], where, f"box.{k}", -1, 2) for k in ("x", "y", "w", "h"))
    thin = kind == "shape" and shape_kind == "line"
    if thin:
        if max(w, h) < MIN_BOX or min(w, h) < 0:
            raise where.err("A line is at least 3% of the page long.", field="box")
    elif w < MIN_BOX or h < MIN_BOX:
        raise where.err("A frame is at least 3% of the page in each direction.", field="box", min=MIN_BOX)
    if x < -BLEED or y < -BLEED or x + w > 1 + BLEED + 1e-9 or y + h > 1 + BLEED + 1e-9:
        raise where.err("A frame may bleed at most 5% past the page edge.", field="box", bleed=BLEED)
    return {"x": x, "y": y, "w": w, "h": h}


def _delta(delta: Any, where: Where) -> dict:
    if not isinstance(delta, dict) or set(delta) - {"text", "runs"} or not isinstance(delta.get("text"), str):
        raise where.err("A text frame needs delta {text, runs}.", field="delta")
    text = delta["text"]
    if len(text) > MAX_TEXT:
        raise where.err(f"Frame text is limited to {MAX_TEXT} characters.", field="delta.text")
    try:
        runs = formatting.clean_runs(delta.get("runs", []), len(text))
    except WispError as exc:
        raise where.err(exc.message, code=exc.code, field="delta.runs") from None
    return {"text": text, "runs": runs}


def _runs_colours(delta: dict, where: Where, riso: dict) -> dict:
    runs = []
    for n, run in enumerate(delta["runs"]):
        run = dict(run)
        for key in ("color", "highlight"):
            if key in run:
                run[key] = zine_colour(run[key], where, f"delta.runs[{n}].{key}", riso)
        runs.append(run)
    return {"text": delta["text"], "runs": runs}


def _choice(value: Any, allowed: tuple, where: "Where", field: str) -> str:
    if value not in allowed:
        raise where.err(f"{field} is one of " + ", ".join(allowed) + ".", field=field)
    return value


def _text_options(f: dict, where: Where, riso: dict) -> dict:
    out: dict = {}
    fit = f.get("fit", "auto")
    if fit not in ("auto", "fixed"):
        raise where.err("fit is auto or fixed.", field="fit")
    out["fit"] = fit
    out["size"] = _num(f.get("size", 3.4), where, "size", SIZE_U[0], SIZE_U[1])
    for key in ("min_size", "max_size"):
        v = f.get(key)
        out[key] = None if v is None else _num(v, where, key, SIZE_U[0], SIZE_U[1])
    if out["min_size"] is not None and out["max_size"] is not None and out["min_size"] > out["max_size"]:
        raise where.err("min_size cannot exceed max_size.", field="min_size")
    valign = f.get("valign", "top")
    if valign not in ("top", "middle", "bottom"):
        raise where.err("valign is top, middle or bottom.", field="valign")
    out["valign"] = valign
    out["padding"] = _num(f.get("padding", 0), where, "padding", 0, 30)
    cols = f.get("columns", 1)
    if cols not in (1, 2) or type(cols) is not int:
        raise where.err("columns is 1 or 2.", field="columns")
    out["columns"] = cols
    out["fill"] = zine_colour(f.get("fill"), where, "fill", riso)
    out["stroke"] = zine_colour(f.get("stroke"), where, "stroke", riso)
    out["stroke_w"] = _num(f.get("stroke_w", 0), where, "stroke_w", 0, 20)
    out["radius"] = _num(f.get("radius", 0), where, "radius", 0, 50)
    try:
        block = {k: v for k, v in formatting.clean_block_patch(f.get("block", {})).items() if v is not None}
    except WispError as exc:
        raise where.err(exc.message, code=exc.code, field="block") from None
    if "color" in block:
        block["color"] = zine_colour(block["color"], where, "block.color", riso)
    out["block"] = _scan_effects(block, where, riso, "block")
    out["overflow"] = _bool(f.get("overflow", False), where, "overflow")
    try:
        effects = formatting._effects(f.get("effects", {}))
    except WispError as exc:
        raise where.err(exc.message, code=exc.code, field="effects") from None
    out["effects"] = _scan_effects(effects, where, riso, "effects")
    return out


# The part switches of a Context row. A Context frame has them as fields; a composition frame that shows its Context keeps
# the ones it sets in `context_display`. One function checks a value for both.
PART_FLAGS = ("show_number", "show_original", "strike_original", "show_arrow", "show_replacement", "show_source", "show_label",
              "show_meta")


def _part_flag(name: str, value: Any, where: Where, field: str) -> Any:
    if name == "show_number":
        if value != "auto" and not isinstance(value, bool):
            raise where.err('show_number is true, false or "auto".', field=field)
        return value
    return _bool(value, where, field)


def _context_display(value: Any, where: Where) -> dict:
    if not isinstance(value, dict):
        raise where.err("context_display is an object of part switches.", field="context_display")
    extra = sorted(set(value) - set(PART_FLAGS))
    if extra:
        raise where.err(f"context_display keys are {', '.join(PART_FLAGS)}.", field="context_display", fields=extra)
    return {k: _part_flag(k, v, where, f"context_display.{k}") for k, v in value.items()}


def _part_styles(value: Any, where: Where, riso: dict) -> dict:
    if not isinstance(value, dict):
        raise where.err("part_styles is an object of part styles.", field="part_styles")
    out: dict = {}
    for part, style in value.items():
        if part not in CONTEXT_PARTS or not isinstance(style, dict):
            raise where.err(f"part_styles keys are {', '.join(CONTEXT_PARTS)}.", field="part_styles")
        clean: dict = {}
        for k, v in style.items():
            if k not in PART_STYLE_KEYS:
                raise where.err(f"{k} is not a part style.", field=f"part_styles.{part}")
            field = f"part_styles.{part}.{k}"
            if k in ("color", "bg", "border_color"):
                clean[k] = zine_colour(v, where, field, riso)
            elif k in ("bold", "italic", "shadow"):
                clean[k] = _bool(v, where, field)
            elif k == "border_style":
                clean[k] = _choice(v, BORDER_STYLES, where, field)
            else:
                clean[k] = _num(v, where, field, 0.3 if k == "size" else 0, 3 if k == "size" else 4)
        out[part] = clean
    return out


def _filter(value: Any, where: Where, riso: dict) -> str:
    if value is None:
        return "none"
    if not isinstance(value, str) or not FILTER.match(value):
        raise where.err('filter is "none", "mono", "riso:<ink>" or "duotone:<ink>,<ink>".', field="filter")
    if value.startswith(("riso:", "duotone:")):
        inks = value.split(":", 1)[1].split(",")
        for ink in inks:
            if ink not in INK_IDS:
                raise where.err("Unknown riso ink in filter.", code="invalid_riso", field="filter", ink=ink)
            if riso["enabled"] and ink not in riso["inks"]:
                raise where.err("That ink is not one of this zine's inks.", code="riso_ink_not_in_set", field="filter", ink=ink,
                                inks=riso["inks"])
    return value


def clean_frame(f: Any, page: int, index: int, riso: dict, refs: Any) -> dict:
    if not isinstance(f, dict):
        raise bad("A frame is an object.", page, index)
    where = Where(page, index, f.get("id") if isinstance(f.get("id"), str) else None)
    kind = f.get("type")
    if kind not in FRAME_TYPES:
        raise where.err("type must be one of " + ", ".join(FRAME_TYPES) + ".", field="type", type=kind if isinstance(kind, str) else None)
    extra = sorted(set(f) - COMMON - TYPE_KEYS[kind])
    if extra:
        raise where.err("This frame has unsupported fields.", fields=extra)
    fid = f.get("id") or stable_id("f", page, index, json.dumps(f, sort_keys=True, default=str))
    if not isinstance(fid, str) or not 1 <= len(fid) <= 64:
        raise where.err("id must be a string of 1-64 characters.", field="id")
    where.frame_id = fid
    out: dict = {"id": fid, "type": kind, "box": clean_box(f.get("box"), where, kind, f.get("kind")),
                 "rotation": _num(f.get("rotation", 0), where, "rotation", -180, 180),
                 "z": _num(f.get("z", 0), where, "z", -1e6, 1e6), "locked": _bool(f.get("locked", False), where, "locked"),
                 "hidden": _bool(f.get("hidden", False), where, "hidden"),
                 "opacity": _num(f.get("opacity", 1), where, "opacity", 0, 1)}
    name = f.get("name", "")
    if not isinstance(name, str) or len(name) > 100:
        raise where.err("name is text of up to 100 characters.", field="name")
    out["name"] = name
    group = f.get("group")
    if group is not None and (not isinstance(group, str) or not 1 <= len(group) <= 64):
        raise where.err("group is null or a string of 1-64 characters.", field="group")
    out["group"] = group
    if kind == "text":
        out["delta"] = _runs_colours(_delta(f.get("delta", {"text": "", "runs": []}), where), where, riso)
        out.update(_text_options(f, where, riso))
    elif kind == "composition":
        vid = f.get("variant_id")
        rev = f.get("revision")
        if vid is not None:
            if not isinstance(vid, str):
                raise where.err("variant_id is null or a variant id.", field="variant_id")
            info = refs.variant_info(vid)
            if info is None or info["deleted"]:
                raise where.err("That composition no longer exists.", code="zine_reference_deleted" if info else "variant_not_found",
                                variant_id=vid)
            if rev is None:
                rev = info["revision"]
            if type(rev) is not int or not 0 <= rev <= info["revision"]:
                raise where.err(f"revision pins an existing revision of the composition (0-{info['revision']}).", field="revision",
                                current_revision=info["revision"])
            text_page = f.get("page", 0)
            if type(text_page) is not int or not 0 <= text_page < max(1, info["pages_at"](rev)):
                raise where.err("page must pick one of the text's pages.", field="page")
        else:
            if rev is not None:
                raise where.err("revision needs a variant_id.", field="revision")
            text_page = f.get("page", 0)
            if type(text_page) is not int or text_page < 0:
                raise where.err("page must be a non-negative integer.", field="page")
        out.update(variant_id=vid, revision=rev, page=text_page,
                   show_marks=_bool(f.get("show_marks", True), where, "show_marks"),
                   show_title=_bool(f.get("show_title", True), where, "show_title"),
                   show_author=_bool(f.get("show_author", False), where, "show_author"),
                   show_source=_bool(f.get("show_source", False), where, "show_source"),
                   replaced_words=_bool(f.get("replaced_words", False), where, "replaced_words"),
                   shows=_choice(f.get("shows", "composition"), ("composition", "context"), where, "shows"),
                   context_view=_choice(f.get("context_view", "replaced"), CONTEXT_VIEWS, where, "context_view"))
        if "context_display" in f:
            out["context_display"] = _context_display(f["context_display"], where)
        out.update(_text_options({"fit": "fixed", **f}, where, riso))
    elif kind == "comp_context":
        cid = f.get("composition_id")
        if cid is not None and (not isinstance(cid, str) or not 1 <= len(cid) <= 64):
            raise where.err("composition_id is null or the id of a composition frame.", field="composition_id")
        number = _part_flag("show_number", f.get("show_number", "auto"), where, "show_number")
        out.update(composition_id=cid, view=_choice(f.get("view", "replaced"), CONTEXT_VIEWS, where, "view"),
                   align=_bool(f.get("align", True), where, "align"),
                   grouping=_choice(f.get("grouping", "sentence"), CONTEXT_GROUPINGS, where, "grouping"), show_number=number,
                   show_original=_bool(f.get("show_original", True), where, "show_original"),
                   strike_original=_bool(f.get("strike_original", False), where, "strike_original"),
                   show_arrow=_bool(f.get("show_arrow", False), where, "show_arrow"),
                   show_replacement=_bool(f.get("show_replacement", False), where, "show_replacement"),
                   show_source=_bool(f.get("show_source", False), where, "show_source"),
                   show_label=_bool(f.get("show_label", False), where, "show_label"),
                   show_meta=_bool(f.get("show_meta", True), where, "show_meta"),
                   part_styles=_part_styles(f.get("part_styles", {}), where, riso))
        out.update(_text_options({"fit": "fixed", "size": 2.9, **f}, where, riso))
    elif kind == "context":
        gid = f.get("group_id")
        if gid is not None:
            if not isinstance(gid, str):
                raise where.err("group_id must be an id or null.", field="group_id")
            if not refs.group_exists(gid):
                raise where.err("That paragraph group does not exist or is in the trash.", code="group_not_found", group_id=gid)
        members = f.get("members", "all")
        if members != "all" and (not isinstance(members, list) or not members or len(members) > 200
                                 or any(not isinstance(m, str) for m in members)):
            raise where.err('members is "all" or a list of chunk ids.', field="members")
        limit = _opt_int(f.get("limit"), where, "limit", 1, 200)
        vid, rev = f.get("variant_id"), f.get("revision")
        if vid is not None:
            info = refs.variant_info(vid) if isinstance(vid, str) else None
            if info is None or info["deleted"]:
                raise where.err("That composition no longer exists.", code="zine_reference_deleted", variant_id=vid)
            if rev is None:
                rev = info["revision"]
            if type(rev) is not int or not 0 <= rev <= info["revision"]:
                raise where.err("revision pins an existing revision of the composition.", field="revision")
        elif rev is not None:
            raise where.err("revision needs a variant_id.", field="revision")
        out.update(group_id=gid, members=members, limit=limit,
                   show_scores=_bool(f.get("show_scores", True), where, "show_scores"),
                   show_pages=_bool(f.get("show_pages", True), where, "show_pages"),
                   show_source=_bool(f.get("show_source", True), where, "show_source"),
                   show_credits=_bool(f.get("show_credits", True), where, "show_credits"), variant_id=vid, revision=rev)
        out.update(_text_options({"fit": "fixed", **f}, where, riso))
    elif kind == "image":
        out.update(_image(f, where, riso, refs))
    else:
        shape = f.get("kind", "rect")
        if shape not in ("rect", "ellipse", "line"):
            raise where.err("kind is rect, ellipse or line.", field="kind")
        out.update(kind=shape, fill=zine_colour(f.get("fill"), where, "fill", riso),
                   stroke=zine_colour(f.get("stroke"), where, "stroke", riso),
                   stroke_w=_num(f.get("stroke_w", 0), where, "stroke_w", 0, 20))
        if shape == "line" and out["stroke"] is None:
            raise where.err("A line needs a stroke colour.", field="stroke")
    return out


def _image(f: dict, where: Where, riso: dict, refs: Any) -> dict:
    asset = f.get("asset_id")
    if asset is not None:
        if not isinstance(asset, str) or not SHA256.match(asset):
            raise where.err("asset_id must be null or the 64-character hex id of an uploaded asset.", field="asset_id")
        if not refs.asset_exists(asset):
            raise where.err("That image has not been uploaded.", code="asset_not_found", asset_id=asset)
    fit = f.get("fit", "cover")
    if fit not in FITS_IMAGE:
        raise where.err("fit is cover, contain or crop.", field="fit")
    crop = f.get("crop")
    if crop is not None:
        if not isinstance(crop, dict) or set(crop) != {"x", "y", "w", "h"}:
            raise where.err("crop is null or {x, y, w, h} as fractions of the picture.", field="crop")
        c = {k: _num(crop[k], where, f"crop.{k}", 0, 1) for k in ("x", "y", "w", "h")}
        if c["w"] <= 0 or c["h"] <= 0 or c["x"] + c["w"] > 1 + 1e-9 or c["y"] + c["h"] > 1 + 1e-9:
            raise where.err("crop must lie inside the picture.", field="crop")
        crop = c
    elif fit == "crop":
        raise where.err('fit "crop" needs a crop rectangle.', field="crop")
    focal = f.get("focal", {"x": 0.5, "y": 0.5})
    if not isinstance(focal, dict) or set(focal) != {"x", "y"}:
        raise where.err("focal is {x, y} from 0 to 1.", field="focal")
    focal = {k: _num(focal[k], where, f"focal.{k}", 0, 1) for k in ("x", "y")}
    return {"asset_id": asset, "fit": fit, "crop": crop, "focal": focal, "radius": _num(f.get("radius", 0), where, "radius", 0, 50),
            "stroke": zine_colour(f.get("stroke"), where, "stroke", riso),
            "stroke_w": _num(f.get("stroke_w", 0), where, "stroke_w", 0, 20), "filter": _filter(f.get("filter"), where, riso)}


def clean_background(value: Any, page: int, riso: dict, refs: Any) -> dict:
    where = Where(page)
    if value is None:
        return blank_background()
    if not isinstance(value, dict) or set(value) - {"color", "asset_id", "fit"}:
        raise where.err("background is {color, asset_id, fit}.", field="background")
    asset = value.get("asset_id")
    if asset is not None:
        if not isinstance(asset, str) or not SHA256.match(asset):
            raise where.err("background.asset_id must be null or an uploaded asset's id.", field="background.asset_id")
        if not refs.asset_exists(asset):
            raise where.err("That image has not been uploaded.", code="asset_not_found", asset_id=asset)
    fit = value.get("fit", "cover")
    if fit not in ("cover", "contain"):
        raise where.err("background.fit is cover or contain.", field="background.fit")
    return {"color": zine_colour(value.get("color"), where, "background.color", riso), "asset_id": asset, "fit": fit}


def clean_guides(value: Any, page: int) -> dict:
    where = Where(page)
    if value is None:
        return blank_guides()
    if not isinstance(value, dict) or set(value) - {"x", "y"}:
        raise where.err("guides is {x: [...], y: [...]}.", field="guides")
    out = {}
    for axis in ("x", "y"):
        items = value.get(axis, [])
        if not isinstance(items, list) or len(items) > 50:
            raise where.err(f"guides.{axis} is a list of up to 50 positions.", field=f"guides.{axis}")
        out[axis] = sorted({_num(v, where, f"guides.{axis}", -0.5, 1.5) for v in items})
    return out


def normalise_z(frames: list[dict]) -> list[dict]:
    """z is renormalised by the server: 0..n-1 in ascending (z, original order)."""
    order = sorted(range(len(frames)), key=lambda i: (frames[i]["z"], i))
    for z, i in enumerate(order):
        frames[i]["z"] = z
    return frames


def clean_pages(pages: Any, fmt: str, riso: dict, refs: Any, zine_key: str = "zine") -> list[dict]:
    if not isinstance(pages, list):
        raise WispError("invalid_request", "pages must be a list.", status_code=422, context={"field": "pages"})
    check_page_count(fmt, len(pages))
    out, ids = [], set()
    for i, page in enumerate(pages):
        if not isinstance(page, dict) or set(page) - {"id", "origin", "background", "frames", "guides"}:
            raise bad("A page is {id, origin, background, frames, guides}.", i)
        pid = page.get("id") or stable_id("pg", zine_key, i)
        if not isinstance(pid, str) or not 1 <= len(pid) <= 64 or pid in ids:
            raise bad("Page ids are unique strings of 1-64 characters.", i, field="id")
        ids.add(pid)
        origin = page.get("origin")
        if origin is not None and (not isinstance(origin, str) or len(origin) > 40):
            raise bad("origin is null or the layout name.", i, field="origin")
        frames = page.get("frames", [])
        if not isinstance(frames, list) or len(frames) > MAX_FRAMES:
            raise bad(f"A page holds up to {MAX_FRAMES} frames.", i, field="frames", limit=MAX_FRAMES)
        clean = [clean_frame(f, i, n, riso, refs) for n, f in enumerate(frames)]
        seen = set()
        for n, f in enumerate(clean):
            if f["id"] in seen:
                raise bad("Frame ids must be unique on a page.", i, n, field="id", frame_id=f["id"])
            seen.add(f["id"])
        out.append({"id": pid, "origin": origin, "background": clean_background(page.get("background"), i, riso, refs),
                    "frames": normalise_z(clean), "guides": clean_guides(page.get("guides"), i)})
    return out


# ----------------------------------------------------------------------------------------------- riso conversion
def _convert_colour(value: Any, inks: list[str], paper: str) -> tuple[Any, bool]:
    """-> (new value, changed)."""
    if value is None:
        return None, False
    if isinstance(value, str):
        return nearest_ink(value, inks, paper), True
    if is_ink_colour(value):
        if value["ink"] in inks:
            return value, False
        hexa = "#%02X%02X%02X" % ink_rgb(value["ink"], value["tint"], paper)
        return nearest_ink(hexa, inks, paper), True
    return value, False


def _convert_effects(value: Any, inks, paper, path, report, where) -> Any:
    if isinstance(value, dict):
        out = {}
        for k, v in value.items():
            if k in COLOUR_KEYS and (isinstance(v, str) and HEX.match(v.strip()) or is_ink_colour(v)):
                new, changed = _convert_colour(v, inks, paper)
                if changed:
                    report.append({**where, "path": f"{path}.{k}", "from": v, "to": new})
                out[k] = new
            else:
                out[k] = _convert_effects(v, inks, paper, f"{path}.{k}", report, where)
        return out
    if isinstance(value, list):
        return [_convert_effects(v, inks, paper, path, report, where) for v in value]
    return value


def to_riso(pages: list[dict], inks: list[str], paper: str) -> tuple[list[dict], dict]:
    """Every colour of a v2 zine as an {ink, tint} within `inks`. Returns (pages, report of what changed)."""
    pages = deepcopy(pages)
    report: list[dict] = []
    total = 0

    def conv(holder: dict, key: str, path: str, where: dict) -> None:
        nonlocal total
        if holder.get(key) is None:
            return
        total += 1
        new, changed = _convert_colour(holder[key], inks, paper)
        if changed:
            report.append({**where, "path": path, "from": holder[key], "to": new})
            holder[key] = new

    for pi, page in enumerate(pages):
        w = {"page_index": pi}
        conv(page["background"], "color", "background.color", w)
        for fi, f in enumerate(page["frames"]):
            fw = {**w, "frame_index": fi, "frame_id": f["id"]}
            for key in ("fill", "stroke"):
                if key in f:
                    conv(f, key, key, fw)
            if f["type"] in ("text", "composition", "context", "comp_context"):
                if "color" in f.get("block", {}):
                    conv(f["block"], "color", "block.color", fw)
                f["block"] = _convert_effects(f.get("block", {}), inks, paper, "block", report, fw)
                f["effects"] = _convert_effects(f.get("effects", {}), inks, paper, "effects", report, fw)
            if f["type"] == "text":
                for ri, run in enumerate(f["delta"]["runs"]):
                    for key in ("color", "highlight"):
                        if key in run:
                            conv(run, key, f"delta.runs[{ri}].{key}", fw)
            if f["type"] == "image":
                filt = f.get("filter", "none")
                if filt.startswith(("riso:", "duotone:")):
                    names = filt.split(":", 1)[1].split(",")
                    fixed = []
                    for ink in names:
                        if ink in inks:
                            fixed.append(ink)
                        else:
                            fixed.append(nearest_ink(INK_IDS[ink]["hex"], inks, paper)["ink"])
                    new_filter = filt.split(":", 1)[0] + ":" + ",".join(fixed)
                    if new_filter != filt:
                        report.append({**fw, "path": "filter", "from": filt, "to": new_filter})
                        f["filter"] = new_filter
    return pages, {"changed": report, "changed_count": len(report), "colour_count": total, "inks": inks, "paper": paper}
