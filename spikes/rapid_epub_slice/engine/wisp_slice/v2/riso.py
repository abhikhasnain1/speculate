"""Risograph ink catalogue and colour helpers (S2.4b). Shared with the frontend through GET /v2/zines/riso-inks.

Screen hexes are approximations of published ink swatches (every entry is `approx: true`): real ink on real paper
differs by drum, paper and ink batch. The catalogue is data, so adding an ink is one line.
"""
from __future__ import annotations

import math
import re
from typing import Any

from ..errors import WispError

# id, display name, screen hex
_INKS = (
    ("black", "Black", "#000000"),
    ("burgundy", "Burgundy", "#914E72"),
    ("blue", "Blue", "#0078BF"),
    ("green", "Green", "#00A95C"),
    ("medium_blue", "Medium Blue", "#3255A4"),
    ("bright_red", "Bright Red", "#F15060"),
    ("federal_blue", "Federal Blue", "#3D5588"),
    ("purple", "Purple", "#765BA7"),
    ("teal", "Teal", "#00838A"),
    ("flat_gold", "Flat Gold", "#BB8B41"),
    ("hunter_green", "Hunter Green", "#407060"),
    ("red", "Red", "#FF665E"),
    ("brown", "Brown", "#925F52"),
    ("yellow", "Yellow", "#FFE800"),
    ("marine_red", "Marine Red", "#D2515E"),
    ("orange", "Orange", "#FF6C2F"),
    ("fluorescent_pink", "Fluorescent Pink", "#FF48B0"),
    ("light_gray", "Light Gray", "#88898A"),
    ("sunflower", "Sunflower", "#FFB511"),
    ("aqua", "Aqua", "#5EC8E5"),
    ("fluorescent_orange", "Fluorescent Orange", "#FF7477"),
    ("mint", "Mint", "#82D8D5"),
)
RISO_INKS: list[dict] = [{"id": i, "name": n, "hex": h, "approx": True} for i, n, h in _INKS]
INK_IDS = {i["id"]: i for i in RISO_INKS}
DEFAULT_PAPER = "#F7F3EA"
MAX_INKS = 3
HEX = re.compile(r"^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})$")


def bad(message: str, **context: Any) -> WispError:
    return WispError("invalid_riso", message, status_code=422, context=context or None)


def norm_hex(value: str) -> str:
    v = value.strip()
    if len(v) == 4:
        v = "#" + "".join(c * 2 for c in v[1:])
    return v.upper()


def hex_rgb(value: str) -> tuple[int, int, int]:
    v = norm_hex(value)
    return int(v[1:3], 16), int(v[3:5], 16), int(v[5:7], 16)


def is_ink_colour(value: Any) -> bool:
    return isinstance(value, dict) and set(value) == {"ink", "tint"}


def clean_ink_colour(value: Any, field: str = "color") -> dict:
    if not is_ink_colour(value):
        raise bad(f"{field} must be {{ink, tint}}.", field=field)
    ink, tint = value["ink"], value["tint"]
    if not isinstance(ink, str) or ink not in INK_IDS:
        raise bad(f"{field}.ink must be one of the riso inks.", field=field, ink=ink if isinstance(ink, str) else None)
    if type(tint) not in (int, float) or isinstance(tint, bool) or not math.isfinite(tint) or not 0 <= tint <= 100:
        raise bad(f"{field}.tint must be a number from 0 to 100.", field=field)
    return {"ink": ink, "tint": tint if isinstance(tint, int) else round(float(tint), 3)}


def clean_colour(value: Any, field: str = "color") -> Any:
    """A hex string ('#RRGGBB' / '#RGB', returned upper-case 7 chars) or an {ink, tint} object."""
    if isinstance(value, str):
        if not HEX.match(value.strip()):
            raise WispError("invalid_request", f"{field} must be a #RRGGBB colour or {{ink, tint}}.", status_code=422,
                            context={"field": field})
        return norm_hex(value)
    if is_ink_colour(value):
        return clean_ink_colour(value, field)
    raise WispError("invalid_request", f"{field} must be a #RRGGBB colour or {{ink, tint}}.", status_code=422, context={"field": field})


def ink_rgb(ink: str, tint: float, paper: str = DEFAULT_PAPER) -> tuple[int, int, int]:
    """Screen colour of an ink at a tint on paper (linear blend, a preview approximation)."""
    r, g, b = hex_rgb(INK_IDS[ink]["hex"])
    pr, pg, pb = hex_rgb(paper)
    t = max(0.0, min(1.0, tint / 100.0))
    return (round(pr + (r - pr) * t), round(pg + (g - pg) * t), round(pb + (b - pb) * t))


def nearest_ink(colour: str, inks: list[str], paper: str = DEFAULT_PAPER) -> dict:
    """Nearest {ink, tint} for a hex colour among the zine's inks (tint 0-100, 5% steps; minimises RGB distance on paper)."""
    target = hex_rgb(colour)
    best: tuple[float, str, int] | None = None
    for ink in inks:
        for tint in range(0, 101, 5):
            r, g, b = ink_rgb(ink, tint, paper)
            d = (r - target[0]) ** 2 + (g - target[1]) ** 2 + (b - target[2]) ** 2
            # prefer lower tint on ties, then earlier ink: deterministic
            if best is None or d < best[0] - 1e-9:
                best = (d, ink, tint)
    assert best is not None
    return {"ink": best[1], "tint": best[2]}


def clean_riso(value: Any, current: dict | None = None) -> dict:
    """Validate a zine `riso` settings object: {enabled, inks (1-3 ids), paper}."""
    base = {"enabled": False, "inks": [], "paper": DEFAULT_PAPER}
    if current:
        base.update(current)
    if value is None:
        return base
    if not isinstance(value, dict) or set(value) - {"enabled", "inks", "paper"}:
        raise bad("riso may hold enabled, inks and paper only.")
    out = {**base, **value}
    if not isinstance(out["enabled"], bool):
        raise bad("riso.enabled must be true or false.")
    inks = out["inks"]
    if (not isinstance(inks, list) or len(inks) > MAX_INKS or any(not isinstance(i, str) for i in inks)
            or len(set(inks)) != len(inks) or any(i not in INK_IDS for i in inks)):
        raise bad(f"riso.inks is a list of 1-{MAX_INKS} distinct ink ids from the catalogue.")
    if out["enabled"] and not inks:
        raise bad(f"Riso mode needs 1-{MAX_INKS} inks.")
    if not isinstance(out["paper"], str) or not HEX.match(out["paper"].strip()):
        raise bad("riso.paper must be a #RRGGBB colour.")
    out["paper"] = norm_hex(out["paper"])
    return {"enabled": out["enabled"], "inks": list(inks), "paper": out["paper"]}
