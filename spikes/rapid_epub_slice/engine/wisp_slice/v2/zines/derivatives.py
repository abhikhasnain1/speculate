"""Image filters and riso ink separations (S2.3 / S2.4b), rendered with Pillow as cached derivative assets.

`GET /v2/zines/assets/{id}?filter=...` and `?separate=<ink>&mode=...` return PNGs. A derivative is a file in
`assets/derived/` named by the source sha256 and a hash of the (normalised) parameters, so screen, preview and print
read the same bitmap and a repeat request is a file read.

filter        none | mono | riso:<ink> | duotone:<ink>,<ink>
  mono        greyscale (L)
  riso:<ink>  RGBA, the ink's colour with alpha = ink density (1 - luminance): multiplies onto any paper
  duotone     RGB, shadows in the first ink, highlights in the second
separate      one ink's density layer as greyscale L, black = full ink
  mono        density = 1 - luminance (continuous tone, for tints)
  duotone     with inks=a,b : a carries the shadows (1 - luminance), b the highlights (luminance)
  halftone    binary dot screen of the density; the screen angle depends on the ink's position in `inks`
              (45, 15, 75 degrees) so overprinted inks do not moire
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import tempfile
from pathlib import Path
from typing import Any

import numpy as np

from ...errors import WispError
from ..riso import INK_IDS, hex_rgb

SCREEN_ANGLES = (45.0, 15.0, 75.0)
MODES = ("halftone", "duotone", "mono")
FILTER_RE_PREFIXES = ("riso:", "duotone:")
_RANK: np.ndarray | None = None


def bad(message: str, code: str = "invalid_request", **ctx: Any) -> WispError:
    return WispError(code, message, status_code=422, context=ctx or None)


def parse_spec(filter_: str | None, separate: str | None, mode: str | None, inks: str | None, cell: int | None,
               max_edge: int | None) -> dict:
    """Validate query parameters into a normalised, cacheable spec."""
    if filter_ and separate:
        raise bad("Use filter or separate, not both.")
    if max_edge is not None and not 64 <= max_edge <= 4000:
        raise bad("max_edge must be 64-4000.", field="max_edge")
    spec: dict = {"max_edge": max_edge or 3000}
    if separate:
        if separate not in INK_IDS:
            raise bad("separate must be a riso ink id.", code="invalid_riso", field="separate", ink=separate)
        mode = mode or "halftone"
        if mode not in MODES:
            raise bad("mode is halftone, duotone or mono.", field="mode")
        ink_list = [i for i in (inks or "").split(",") if i]
        if len(set(ink_list)) != len(ink_list) or len(ink_list) > 3 or any(i not in INK_IDS for i in ink_list):
            raise bad("inks is a comma list of up to 3 distinct riso inks.", code="invalid_riso", field="inks")
        if mode == "duotone":
            if len(ink_list) != 2 or separate not in ink_list:
                raise bad("duotone needs inks=<shadow ink>,<highlight ink> and separate must be one of them.", field="inks")
        elif ink_list and separate not in ink_list:
            raise bad("separate must be one of inks.", field="inks")
        if cell is not None and not 3 <= cell <= 64:
            raise bad("cell must be 3-64 pixels.", field="cell")
        spec.update(op="separate", ink=separate, mode=mode, inks=ink_list or [separate], cell=cell or 8)
        return spec
    value = filter_ or "none"
    if value == "none":
        return {"op": "none"}
    if value == "mono":
        spec.update(op="mono")
    elif value.startswith("riso:"):
        ink = value[5:]
        if ink not in INK_IDS:
            raise bad("Unknown riso ink.", code="invalid_riso", field="filter", ink=ink)
        spec.update(op="riso", ink=ink)
    elif value.startswith("duotone:"):
        pair = value[8:].split(",")
        if len(pair) != 2 or any(p not in INK_IDS for p in pair):
            raise bad("duotone needs two riso inks: duotone:<shadow>,<highlight>.", code="invalid_riso", field="filter")
        spec.update(op="duotone", inks=pair)
    else:
        raise bad('filter is "none", "mono", "riso:<ink>" or "duotone:<ink>,<ink>".', field="filter")
    return spec


def spec_key(spec: dict) -> str:
    return hashlib.sha256(json.dumps(spec, sort_keys=True, separators=(",", ":")).encode()).hexdigest()[:16]


def _luminance(path: Path, max_edge: int):
    from PIL import Image
    with Image.open(path) as im:
        im = im.convert("RGBA")
        if max(im.size) > max_edge:
            scale = max_edge / max(im.size)
            im = im.resize((max(1, round(im.width * scale)), max(1, round(im.height * scale))), Image.LANCZOS)
        flat = Image.new("RGBA", im.size, (255, 255, 255, 255))
        flat.alpha_composite(im)
        return flat.convert("L")


def _cell_rank() -> np.ndarray:
    """Sorted distances from the cell centre over a fine grid: rank(r) = share of the cell nearer than r."""
    global _RANK
    if _RANK is None:
        n = 160
        axis = (np.arange(n) + 0.5) / n - 0.5
        uu, vv = np.meshgrid(axis, axis)
        _RANK = np.sort(np.sqrt(uu * uu + vv * vv).ravel()).astype(np.float32)
    return _RANK


def halftone(density: np.ndarray, angle_deg: float, cell: float) -> np.ndarray:
    """Binary dot screen (uint8, 0 = ink). `density` is 0..1 per pixel; coverage tracks density."""
    h, w = density.shape
    theta = math.radians(angle_deg)
    cos, sin = math.cos(theta), math.sin(theta)
    xs = (np.arange(w, dtype=np.float32) + 0.5)[None, :]
    ys = (np.arange(h, dtype=np.float32) + 0.5)[:, None]
    # image rows run downwards, so this rotates the screen counter-clockwise by `angle` as seen on the page
    u = (xs * cos - ys * sin) / cell
    v = (xs * sin + ys * cos) / cell
    fu = u - np.floor(u) - 0.5
    fv = v - np.floor(v) - 0.5
    r = np.sqrt(fu * fu + fv * fv)
    ranks = _cell_rank()
    rank = np.searchsorted(ranks, r.ravel(), side="left").astype(np.float32) / len(ranks)
    ink = rank.reshape(h, w) < density
    ink |= density >= 0.999
    return np.where(ink, 0, 255).astype(np.uint8)


def render(path: Path, spec: dict):
    from PIL import Image
    op = spec["op"]
    lum = _luminance(path, spec["max_edge"])
    arr = np.asarray(lum, dtype=np.float32) / 255.0                 # 1 = white
    if op == "mono":
        return lum
    if op == "riso":
        r, g, b = hex_rgb(INK_IDS[spec["ink"]]["hex"])
        alpha = np.rint((1.0 - arr) * 255).astype(np.uint8)
        rgba = np.stack([np.full_like(alpha, r), np.full_like(alpha, g), np.full_like(alpha, b), alpha], axis=-1)
        return Image.fromarray(rgba, "RGBA")
    if op == "duotone":
        a, b = (np.array(hex_rgb(INK_IDS[i]["hex"]), dtype=np.float32) for i in spec["inks"])
        t = (1.0 - arr)[..., None]
        rgb = np.rint(b * (1 - t) + a * t).astype(np.uint8)
        return Image.fromarray(rgb, "RGB")
    # separation
    mode, ink = spec["mode"], spec["ink"]
    if mode == "mono":
        return lum
    if mode == "duotone":
        density = (1.0 - arr) if ink == spec["inks"][0] else arr
        return Image.fromarray(np.rint((1.0 - density) * 255).astype(np.uint8), "L")
    density = 1.0 - arr
    position = spec["inks"].index(ink) if ink in spec["inks"] else 0
    return Image.fromarray(halftone(density, SCREEN_ANGLES[position % 3], float(spec["cell"])), "L")


def derive(source: Path, sha: str, spec: dict, derived_dir: Path) -> tuple[Path, bool]:
    """Returns (file, created). `op == none` returns the source itself."""
    if spec["op"] == "none":
        return source, False
    target = derived_dir / f"{sha}-{spec_key(spec)}.png"
    if target.is_file():
        return target, False
    derived_dir.mkdir(parents=True, exist_ok=True)
    image = render(source, spec)
    fd, temp = tempfile.mkstemp(prefix=".derive-", suffix=".png", dir=derived_dir)
    try:
        with os.fdopen(fd, "wb") as out:
            image.save(out, format="PNG", optimize=False, compress_level=6)
        os.replace(temp, target)
    except BaseException:
        try:
            os.unlink(temp)
        except OSError:
            pass
        raise
    return target, True
