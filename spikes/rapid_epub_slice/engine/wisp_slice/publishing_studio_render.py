"""Versioned studio layout. Poems retain explicit lines; only editorial prose wraps."""
from __future__ import annotations

import io
import math
import platform
import re
import textwrap
from copy import deepcopy

from .errors import WispError
from .publishing import (
    PAGE_SIZES, MAX_ZINE_PAGES, STUDIO_TEMPLATE_VERSION, HIGHLIGHT_COLORS,
    _font, _font_paths, _FONT_NAME, _validate_display, _poem_highlights,
    _draw_highlighted_line, _draw_signal_marks, _sha, impose_pairs,
)
from .research_figures import draw_figure, figure_pages

DEFAULT_SETTINGS = {"theme": "signal", "text_mode": "transformed", "orientation": "portrait",
                    "columns": 1, "body_points": 10, "leading_points": 14,
                    "margin_points": 32, "page_numbers": True, "show_highlights": True}
DEFAULT_EDITORIAL = {"subtitle": "", "creator": "", "date": "", "edition": "",
                     "introduction": "", "colophon": "", "include_provenance": False}


def normalize_layout(value):
    if not isinstance(value, dict) or set(value) - {"page_size", "settings", "editorial"}:
        raise WispError("invalid_publication_layout", "Choose a supported page size, design and editorial settings.")
    size = value.get("page_size", "A5")
    if not isinstance(size, str) or size not in PAGE_SIZES:
        raise WispError("invalid_zine_size", "Choose A5, A6 or HALF_LETTER.")
    settings = value.get("settings", {})
    editorial = value.get("editorial", {})
    if not isinstance(settings, dict) or set(settings) - set(DEFAULT_SETTINGS):
        raise WispError("invalid_publication_layout", "This design contains an unsupported setting.")
    if not isinstance(editorial, dict) or set(editorial) - set(DEFAULT_EDITORIAL):
        raise WispError("invalid_publication_editorial", "This edition contains an unsupported editorial field.")
    settings, editorial = {**DEFAULT_SETTINGS, **settings}, {**DEFAULT_EDITORIAL, **editorial}
    for field, allowed in (("theme", ("signal", "print")), ("text_mode", ("original", "transformed", "comparison")),
                           ("orientation", ("portrait", "landscape"))):
        if settings[field] not in allowed:
            raise WispError("invalid_publication_layout", f"Choose a supported {field.replace('_', ' ')}.")
    for field, minimum, maximum in (("body_points", 8, 16), ("leading_points", 10, 26), ("margin_points", 24, 54), ("columns", 1, 2)):
        if type(settings[field]) is not int or not minimum <= settings[field] <= maximum:
            raise WispError("invalid_publication_layout", f"{field.replace('_', ' ')} must be a whole number from {minimum} to {maximum}.")
    if settings["leading_points"] < settings["body_points"] + 2:
        raise WispError("invalid_publication_layout", "Line spacing must be at least two points larger than the text size.")
    for field in ("page_numbers", "show_highlights"):
        if type(settings[field]) is not bool:
            raise WispError("invalid_publication_layout", "Page numbers and saved highlights must be on or off.")
    for field, entry in editorial.items():
        if field == "include_provenance":
            if type(entry) is not bool:
                raise WispError("invalid_publication_editorial", "Choose whether to include provenance pages.")
        elif not isinstance(entry, str) or len(entry) > (12000 if field in ("introduction", "colophon") else 200):
            raise WispError("invalid_publication_editorial", f"The {field} text exceeds its supported length.")
    return {"page_size": size, "settings": settings, "editorial": editorial}


def render_studio(record):
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfgen.canvas import Canvas
    from pypdf import PdfReader, PdfWriter, Transformation
    import pypdf
    import reportlab

    normalized = normalize_layout({key: record.get(key, {}) for key in ("page_size", "settings", "editorial")})
    settings, editorial = normalized["settings"], normalized["editorial"]
    width, height = PAGE_SIZES[normalized["page_size"]]
    if settings["orientation"] == "landscape":
        width, height = height, width
    margin, size, leading = settings["margin_points"], settings["body_points"], settings["leading_points"]
    content_width = width - 2 * margin
    gap = 18
    column_width = (content_width - gap * (settings["columns"] - 1)) / settings["columns"]
    font = _font()
    pages = [{"kind": "cover"}]

    def checked(text, points, available, *, poem_number=0, line_number=0, field="text"):
        identity = ({"poem_id": record["poems"][poem_number - 1]["poem_id"], "poem_revision": record["poems"][poem_number - 1]["revision"]}
                    if poem_number else {})
        try:
            shown = _validate_display(text, font, poem_number=poem_number, line_number=line_number)
        except WispError as exc:
            exc.context.update(identity, field=field)
            raise
        used = pdfmetrics.stringWidth(shown, _FONT_NAME, points)
        if used > available:
            location = f"Poem {poem_number}, line {line_number}" if poem_number and line_number else field.replace('_', ' ').capitalize()
            raise WispError("publication_line_overflow" if line_number else "publication_heading_overflow",
                            f"{location} is too wide. Choose a larger page, fewer columns, smaller text or edit deliberately. Wisp will not wrap or truncate a poem.",
                            context={"poem_number": poem_number, "line_number": line_number, "field": field,
                                     "required_width_points": round(used, 2), "available_width_points": round(available, 2), **identity})
        return shown

    def bounded():
        if len(pages) > MAX_ZINE_PAGES - 3:
            raise WispError("publication_too_large", "This studio supports at most 400 reader pages. Split the collection into editions.")

    def prose_pages(title, text, kind="editorial"):
        # Editorial prose is intentionally reflowable; poem text never enters here.
        lines = []
        for paragraph in re.split(r"\r\n|\r|\n", text):
            paragraph = _validate_display(paragraph, font, poem_number=0, line_number=0)
            if not paragraph:
                lines.append("")
                continue
            columns = max(1, math.floor(content_width / pdfmetrics.stringWidth("M", _FONT_NAME, size)))
            lines.extend(textwrap.wrap(paragraph, width=columns, expand_tabs=False, replace_whitespace=False,
                                       break_long_words=True, break_on_hyphens=False) or [""])
        capacity = max(1, math.floor((height - 2 * margin - 48) / leading))
        for start in range(0, len(lines), capacity):
            pages.append({"kind": kind, "title": title, "lines": lines[start:start + capacity], "continued": start > 0})
            bounded()

    cover_title = checked(record["title"], 17, content_width, field="zine_title")
    cover_fields = {key: checked(editorial[key], 9 if key != "subtitle" else 11, content_width, field=key)
                    for key in ("subtitle", "creator", "date", "edition")}
    if editorial["introduction"]:
        prose_pages("Introduction", editorial["introduction"])
    for number, poem in enumerate(record["poems"], 1):
        title = checked(poem["name"], 13, content_width, poem_number=number, field="poem_title")
        authors = checked(", ".join(poem.get("authors", [])), 9, content_width, poem_number=number, field="poem_authors")
        variants = ("original", "transformed") if settings["text_mode"] == "comparison" else (settings["text_mode"],)
        for variant in variants:
            raw_lines = re.split(r"\r\n|\r|\n", poem[variant + "_text"])
            lines = [checked(line, size, column_width, poem_number=number, line_number=index, field=variant)
                     for index, line in enumerate(raw_lines, 1)]
            highlights = _poem_highlights(poem, number) if variant == "transformed" and settings["show_highlights"] else [[] for _ in lines]
            offset = 0
            while offset < len(lines):
                first = offset == 0
                y = height - margin - (88 if first else 40)
                bottom = max(margin, 32 if settings["page_numbers"] else margin)
                capacity = max(1, math.floor((y - bottom) / leading) + 1)
                chunks = []
                for column in range(settings["columns"]):
                    if offset >= len(lines):
                        break
                    take = min(capacity, len(lines) - offset)
                    chunks.append({"column": column, "first_line": offset + 1, "lines": lines[offset:offset + take],
                                   "highlights": highlights[offset:offset + take]})
                    offset += take
                pages.append({"kind": "poem", "poem_number": number, "poem_id": poem["poem_id"],
                              "revision": poem["revision"], "variant": variant, "title": title, "authors": authors,
                              "continued": not first, "columns": chunks})
                bounded()
    for figure in record.get("figures", []):
        pages.extend(figure_pages(figure, font=font, font_name=_FONT_NAME, width=width, height=height,
                                  margin=margin, validate_display=_validate_display))
        bounded()
    if editorial["include_provenance"]:
        for number, poem in enumerate(record["poems"], 1):
            prose_pages(f"Source record {number}", provenance_text(poem), "provenance")
    if editorial["colophon"]:
        prose_pages("Closing note", editorial["colophon"])
    while len(pages) % 4:
        pages.append({"kind": "blank"})
    stream = io.BytesIO()
    canvas = Canvas(stream, pagesize=(width, height), invariant=1, pageCompression=1)
    canvas.setTitle(record["title"])
    canvas.setAuthor(editorial["creator"] or "Wisp")
    canvas.setCreator(STUDIO_TEMPLATE_VERSION)
    for page_number, page in enumerate(pages, 1):
        canvas.setFillColorRGB(.02, .02, .02)
        if settings["theme"] == "signal" and page["kind"] != "blank":
            _draw_signal_marks(canvas, width, height, margin, page["kind"], page_number, cover_label="")
        if page["kind"] == "cover":
            canvas.setFont(_FONT_NAME, 9)
            canvas.drawString(margin, height - margin - 10, "WISP / EDITIONS")
            canvas.setFont(_FONT_NAME, 17)
            y = height * .62
            canvas.drawString(margin, y, cover_title)
            for field in ("subtitle", "creator", "date", "edition"):
                if cover_fields[field]:
                    y -= 25
                    canvas.setFont(_FONT_NAME, 11 if field == "subtitle" else 9)
                    canvas.drawString(margin, y, cover_fields[field])
        elif page["kind"] == "poem":
            canvas.setFont(_FONT_NAME, 8)
            label = f"{page['poem_number']:02d} / {page['variant'].upper()}" + (" / CONTINUED" if page["continued"] else "")
            canvas.drawString(margin, height - margin, label)
            if not page["continued"]:
                canvas.setFont(_FONT_NAME, 13)
                canvas.drawString(margin, height - margin - 30, page["title"])
                canvas.setFont(_FONT_NAME, 9)
                canvas.drawString(margin, height - margin - 48, page["authors"])
            for column in page["columns"]:
                x = margin + column["column"] * (column_width + gap)
                y = height - margin - (40 if page["continued"] else 88)
                canvas.setFont(_FONT_NAME, size)
                for line, marks in zip(column["lines"], column["highlights"]):
                    _draw_highlighted_line(canvas, x, y, line, marks, size)
                    y -= leading
        elif page["kind"] in ("editorial", "provenance"):
            canvas.setFont(_FONT_NAME, 11)
            canvas.drawString(margin, height - margin, page["title"] + (" / continued" if page["continued"] else ""))
            canvas.setFont(_FONT_NAME, size)
            for line_number, line in enumerate(page["lines"]):
                canvas.drawString(margin, height - margin - 34 - line_number * leading, line)
        elif page["kind"] == "research_figure":
            number, figure = next((index, value) for index, value in enumerate(record["figures"], 1) if value["figure_id"] == page["figure_id"])
            draw_figure(canvas, figure, page, width=width, height=height, margin=margin, font_name=_FONT_NAME, number=number)
        if page["kind"] != "blank" and settings["page_numbers"]:
            canvas.setFont(_FONT_NAME, 8)
            canvas.drawRightString(width - margin, 16, str(page_number))
        canvas.showPage()
    canvas.save()
    reader_bytes = stream.getvalue()
    reader = PdfReader(io.BytesIO(reader_bytes))
    reader_width, reader_height = float(reader.pages[0].mediabox.width), float(reader.pages[0].mediabox.height)
    writer = PdfWriter()
    pairs = impose_pairs(len(pages))
    for left, right in pairs:
        sheet = writer.add_blank_page(width=2 * reader_width, height=reader_height)
        sheet.merge_transformed_page(reader.pages[left - 1], Transformation())
        sheet.merge_transformed_page(reader.pages[right - 1], Transformation().translate(reader_width, 0))
    writer.add_metadata({"/Title": record["title"], "/Creator": STUDIO_TEMPLATE_VERSION})
    imposed = io.BytesIO()
    writer.write(imposed)
    manifest = {"version": 3, "template": STUDIO_TEMPLATE_VERSION, "title": record["title"],
                "definition_sha256": record["definition_sha256"], "page_size": record["page_size"],
                "page_size_points": [width, height], "reader_pages": len(pages), "sheets": len(pages) // 4,
                "renderer": {"reportlab": reportlab.Version, "pypdf": pypdf.__version__, "python": platform.python_version()},
                "layout": {**deepcopy(settings), "font": "DejaVu Sans Mono", "font_sha256": _sha(_font_paths()[0].read_bytes()),
                           "wrap": False, "shrink": False, "tab_columns": 4, "editorial_wrap": True,
                           "highlights": deepcopy(HIGHLIGHT_COLORS), "comparison": "original pages followed by transformed pages for each poem"},
                "editorial": deepcopy(editorial), "print": {"mode": "saddle-stitch", "pairs": pairs, "duplex": "short-edge", "scale": "100% / actual size"},
                "pages": pages, "poems": deepcopy(record["poems"]), "figures": deepcopy(record.get("figures", [])),
                "draft_reference": deepcopy(record.get("draft_reference", {}))}
    return reader_bytes, imposed.getvalue(), manifest


def provenance_text(poem):
    """Readable recorded evidence only; do not invent a source or causality."""
    lines = [poem["name"], f"Saved poem revision: {poem['revision']}", "Authors: " + (", ".join(poem.get("authors", [])) or "Not recorded"), ""]
    for segment in poem.get("occurrences", []):
        if segment.get("kind") != "word" or segment.get("text") == segment.get("original"):
            continue
        lines.append(f"{segment.get('original', '')} -> {segment.get('text', '')}")
        candidate = segment.get("candidate", {})
        sources = candidate.get("provenance", []) if isinstance(candidate, dict) else []
        if "candidate" not in segment:  # Explicit compatibility for older flat records only.
            sources = segment.get("provenance", [])
        if isinstance(sources, dict):
            sources = [sources]
        if not isinstance(sources, list) or not sources:
            lines.append("Source evidence was not recorded for this occurrence.")
        seen = set()
        for source in sources:
            if not isinstance(source, dict):
                continue
            location = source.get("source", {})
            location = location if isinstance(location, dict) else {}
            page = location.get("page_label") or source.get("page_label")
            if page:
                page = "Page " + str(page)
            elif type(location.get("page_index")) is int and location["page_index"] >= 0:
                page = "PDF page " + str(location["page_index"] + 1)
            label = " | ".join(str(value) for value in (source.get("book_title") or source.get("book_id"), source.get("section_label"),
                                 page, source.get("passage_id") or source.get("chunk_id") or source.get("paragraph_id")) if value)
            if source.get("probe_id"):
                origin = "Selected from captured writing: " + str(source["probe_id"])
            elif source.get("query_experiment_id"):
                origin = "Selected from a completed search: " + str(source["query_experiment_id"])
            elif source.get("origin") == "browse":
                origin = "Selected while browsing; no search."
            else:
                origin = "Selection origin was not recorded."
            if source.get("probe_id") or source.get("query_experiment_id"):
                if "query_rank" in source:
                    origin += "; recorded rank " + str(source["query_rank"])
                if "query_score" in source:
                    origin += "; recorded similarity " + str(source["query_score"])
            if (label, origin) not in seen:
                lines.extend([label or "Source label was not recorded.", origin])
                seen.add((label, origin))
    if len(lines) == 4:
        lines.append("No sourced replacement is recorded in this saved text.")
    lines.extend(["", "Complete recorded processing and source references remain in the private edition manifest."])
    return "\n".join(lines)
