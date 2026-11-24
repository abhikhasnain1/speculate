"""Zine field validation shared by the freeform model: size, theme and page-count rules (page content is model2)."""
from __future__ import annotations

from typing import Any

from ..util import err
from .house import (CUSTOM_MM_RANGE, FORMAT_PAGES, MARK_THEMES, PASSAGE_THEMES, PAPER_SIZES, READER_PAGES, READER_SIZES,
                    TYPOGRAPHY)

DEFAULT_THEME = {"mark_theme": "underline", "passage_theme": "hover_all", "typography": "standard", "page_numbers": True}


def bad(message: str, page: int | None = None, frame: int | None = None, **context: Any):
    ctx = dict(context)
    if page is not None:
        ctx["page_index"], ctx["page_number"] = page, page + 1
    if frame is not None:
        ctx["frame_index"] = frame
    return err("invalid_zine_page" if page is not None else "invalid_request", message, 422, **ctx)


def normalise_size(fmt: str, page_size: Any, custom_mm: Any) -> tuple[str, dict | None]:
    allowed = READER_SIZES if fmt == "reader" else PAPER_SIZES
    if isinstance(page_size, str) and fmt == "reader" and page_size.lower() == "half_letter":
        page_size = "half_letter"
    if not isinstance(page_size, str) or page_size not in allowed:
        raise err("invalid_request", f"page_size must be one of {', '.join(allowed)} for {fmt}.", 422, field="page_size")
    if page_size != "custom":
        if custom_mm not in (None, {}):
            raise err("invalid_request", "custom_mm is only allowed with page_size custom.", 422, field="custom_mm")
        return page_size, None
    lo, hi = CUSTOM_MM_RANGE
    if (not isinstance(custom_mm, dict) or set(custom_mm) != {"w_mm", "h_mm"}
            or any(type(v) not in (int, float) or not lo <= float(v) <= hi for v in custom_mm.values())):
        raise err("invalid_request", f"custom_mm must be {{w_mm, h_mm}} with sides of {lo:g}-{hi:g} mm.", 422, field="custom_mm")
    return page_size, {"w_mm": float(custom_mm["w_mm"]), "h_mm": float(custom_mm["h_mm"])}


def normalise_theme(value: Any, base: dict | None = None) -> dict:
    theme = {**DEFAULT_THEME, **(base or {})}
    if value is None:
        return theme
    if not isinstance(value, dict) or set(value) - set(DEFAULT_THEME):
        raise err("invalid_request", "theme may only hold " + ", ".join(DEFAULT_THEME) + ".", 422, field="theme")
    theme.update(value)
    for key, allowed in (("mark_theme", MARK_THEMES), ("passage_theme", PASSAGE_THEMES), ("typography", tuple(TYPOGRAPHY))):
        if theme[key] not in allowed:
            raise err("invalid_request", f"theme.{key} must be one of {', '.join(allowed)}.", 422, field=f"theme.{key}")
    if type(theme["page_numbers"]) is not bool:
        raise err("invalid_request", "theme.page_numbers must be true or false.", 422, field="theme.page_numbers")
    return theme


def check_page_count(fmt: str, count: int) -> None:
    if fmt in FORMAT_PAGES:
        if count != FORMAT_PAGES[fmt]:
            raise err("invalid_zine_pages", f"{fmt} needs exactly {FORMAT_PAGES[fmt]} pages; got {count}.", 422,
                      expected=FORMAT_PAGES[fmt], got=count)
    elif not READER_PAGES[0] <= count <= READER_PAGES[1]:
        raise err("invalid_zine_pages", f"A reader zine has {READER_PAGES[0]}-{READER_PAGES[1]} pages; got {count}.", 422,
                  got=count)
