"""The house aesthetic as data, plus paper and page sizes. Shared by preview and export.

Every length inside a page is in "u" = 1/100 of the finished page width, so a page keeps its proportions on
any paper. A type size is `size_u * u * typography_scale`. Nothing in here is user-placeable: a page can only
pick a template and fill its slots.
"""
from __future__ import annotations

from typing import Any

from ...errors import WispError

TEMPLATE_VERSION = "speculate-zine-v1"
MM = 72.0 / 25.4

MARK_THEMES = ("underline", "block", "rounded", "cite_sup", "cite_sub", "strike_ghost")
PASSAGE_THEMES = ("hover_all", "trail", "outline", "margin_index")
TYPOGRAPHY = {"compact": 0.92, "standard": 1.0, "large": 1.12}
FORMATS = ("mini8", "two_sheet16", "reader")
FORMAT_PAGES = {"mini8": 8, "two_sheet16": 16}
READER_PAGES = (1, 64)

FINISHED_MM = {"A7": (74.0, 105.0), "A6": (105.0, 148.0), "A5": (148.0, 210.0), "half_letter": (139.7, 215.9)}
PAPER_MM = {"A4": (297.0, 210.0), "Letter": (279.4, 215.9), "A3": (420.0, 297.0), "Tabloid": (431.8, 279.4)}
READER_SIZES = tuple(FINISHED_MM) + ("custom",)
PAPER_SIZES = tuple(PAPER_MM) + ("custom",)
CUSTOM_MM_RANGE = (50.0, 1500.0)

# Colours: the ink/grey ramp used by the imposition marks.
COLORS = {
    "ink": "#000000", "text": "#111111", "g700": "#374151", "g500": "#6b7280", "white": "#ffffff",
}

HOUSE = {
    "margins": {"top": 9.0, "bottom": 10.0, "left": 8.0, "right": 8.0},
    # name: (size in u, line height factor, bold, italic)
    "type": {"cover_title": (8.6, 1.12, True, False), "cover_subtitle": (4.0, 1.35, False, False), "body": (3.4, 1.5, False, False),
             "passage": (2.95, 1.45, False, False)},
    "image_share": 0.46,         # share of the content height for the image slot of a text_image page (v1 conversion)
}


def paper_dimensions(zine_page_size: str, custom_mm: dict | None, override: Any = None) -> tuple[float, float]:
    """Landscape sheet (w_mm, h_mm) for an imposed export. `override` is a paper name or {w_mm,h_mm}."""
    value = override if override is not None else (custom_mm if zine_page_size == "custom" else zine_page_size)
    if isinstance(value, str):
        if value not in PAPER_MM:
            raise WispError("invalid_paper", "paper must be A4, Letter, A3, Tabloid or {w_mm, h_mm}.", status_code=422,
                            context={"paper": value})
        return PAPER_MM[value]
    if not isinstance(value, dict) or set(value) != {"w_mm", "h_mm"}:
        raise WispError("invalid_paper", "paper must be A4, Letter, A3, Tabloid or {w_mm, h_mm}.", status_code=422)
    w, h = value["w_mm"], value["h_mm"]
    lo, hi = CUSTOM_MM_RANGE
    for x in (w, h):
        if type(x) not in (int, float) or not lo <= float(x) <= hi:
            raise WispError("invalid_paper", f"Custom paper sides must be {lo:g}-{hi:g} mm.", status_code=422)
    w, h = float(w), float(h)
    return (max(w, h), min(w, h))      # the sheet is always laid out landscape


def reader_dimensions(zine_page_size: str, custom_mm: dict | None) -> tuple[float, float]:
    if zine_page_size == "custom":
        return float(custom_mm["w_mm"]), float(custom_mm["h_mm"])
    return FINISHED_MM[zine_page_size]
