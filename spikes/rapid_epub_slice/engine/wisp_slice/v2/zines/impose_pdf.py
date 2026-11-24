"""Imposition from Chromium-produced page PDFs (S2.4) and riso separations (S2.4b), vector all the way.

The desktop app prints every zine page to its own PDF page at the finished size (Chromium, the same layout engine
that drew the screen). This module places those pages on the sheet panels with `impose.py`'s geometry (rotations
for the folded panels included) using pypdf form XObjects, so text stays text and vector stays vector, then draws
the cut/fold/crop marks (and, for separations, registration crosses and a slug) as a reportlab overlay.
"""
from __future__ import annotations

import io
import os
import tempfile
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Sequence

from ...errors import WispError
from .fonts import Fonts
from .house import MM, TEMPLATE_VERSION
from .impose import Geometry, SheetSpec, geometry, sheet_marks
from .ops import CircleOp, LineOp, TextOp, draw_ops

MAX_PDF_BYTES = 400 * 1024 * 1024
ASPECT_TOLERANCE = 0.03
GREY = "#000000"

# pdfium and reportlab keep process-wide state and are not thread-safe: all PDF drawing runs one at a time under this
# re-entrant lock; database access and validation stay concurrent.
RENDER_LOCK = threading.RLock()


def _canvas(buffer: io.BytesIO, size: tuple[float, float], title: str):
    from reportlab.pdfgen.canvas import Canvas
    canvas = Canvas(buffer, pagesize=size, invariant=1, pageCompression=1)
    canvas.setTitle(title)
    canvas.setAuthor("Speculate")
    canvas.setCreator(f"Speculate {TEMPLATE_VERSION}")
    return canvas


def bad(code: str, message: str, status: int = 422, **ctx: Any) -> WispError:
    return WispError(code, message, status_code=status, context=ctx or None)


# --------------------------------------------------------------------------------------------- input files
def safe_input(path_value: Any, roots: Sequence[Path], field: str = "pages_pdf_path") -> Path:
    """The file must be an existing regular PDF inside one of the engine's private folders (the run directory)."""
    if not isinstance(path_value, str) or not path_value.strip() or len(path_value) > 4096:
        raise bad("invalid_request", f"{field} must be a file path.", field=field)
    try:
        path = Path(path_value).expanduser()
        if not path.is_absolute():
            raise bad("invalid_request", f"{field} must be an absolute path.", field=field)
        resolved = path.resolve(strict=True)
    except FileNotFoundError:
        raise bad("pdf_not_found", "That PDF does not exist.", 404, field=field) from None
    except OSError:
        raise bad("invalid_request", f"{field} is not a usable path.", field=field) from None
    inside = False
    for root in roots:
        try:
            resolved.relative_to(root.resolve())
            inside = True
            break
        except (ValueError, OSError):
            continue
    if not inside:
        raise bad("pdf_path_outside_run_dir", "The PDF must be inside the engine's run directory.", 403, field=field)
    if not resolved.is_file() or resolved.suffix.lower() != ".pdf":
        raise bad("invalid_request", f"{field} must be a .pdf file.", field=field)
    if resolved.stat().st_size == 0 or resolved.stat().st_size > MAX_PDF_BYTES:
        raise bad("pdf_unreadable", "The PDF is empty or too large.", field=field)
    with resolved.open("rb") as stream:
        if not stream.read(1024).lstrip().startswith(b"%PDF-"):
            raise bad("pdf_unreadable", "That file is not a PDF.", field=field)
    return resolved


def open_pdf(path: Path, expected_pages: int, label: str):
    from pypdf import PdfReader
    from pypdf.errors import PyPdfError
    try:
        reader = PdfReader(str(path), strict=False)
        if reader.is_encrypted:
            raise bad("pdf_encrypted", f"{label} is encrypted.")
        count = len(reader.pages)
    except WispError:
        raise
    except (PyPdfError, ValueError, OSError, KeyError, TypeError, AttributeError, RecursionError):
        raise bad("pdf_unreadable", f"{label} could not be read as a PDF.") from None
    if count != expected_pages:
        raise bad("pdf_page_count_mismatch", f"{label} has {count} pages; this zine has {expected_pages}.",
                  expected=expected_pages, got=count)
    return reader


def _box(page) -> tuple[float, float, float, float]:
    mb = page.mediabox
    return float(mb.left), float(mb.bottom), float(mb.right), float(mb.top)


def check_sizes(reader, expected_w: float, expected_h: float, label: str, *, exact: bool) -> None:
    """Pages must be the finished size (reader: within 1.5 mm); on a sheet a small aspect error is scaled to fit."""
    for i, page in enumerate(reader.pages):
        x0, y0, x1, y1 = _box(page)
        w, h = x1 - x0, y1 - y0
        if w <= 0 or h <= 0:
            raise bad("pdf_unreadable", f"{label} page {i + 1} has no size.", page_index=i)
        if exact:
            ok = abs(w - expected_w) <= 1.5 * MM and abs(h - expected_h) <= 1.5 * MM
        else:
            ok = abs((w / h) / (expected_w / expected_h) - 1) <= ASPECT_TOLERANCE
        if not ok:
            raise bad("pdf_page_size_mismatch",
                      f"{label} page {i + 1} is {w / MM:.1f} x {h / MM:.1f} mm; the finished page is "
                      f"{expected_w / MM:.1f} x {expected_h / MM:.1f} mm.", page_index=i, page_number=i + 1,
                      got_mm=[round(w / MM, 2), round(h / MM, 2)], expected_mm=[round(expected_w / MM, 2), round(expected_h / MM, 2)])


# --------------------------------------------------------------------------------------------- placing pages
def _form(writer, page):
    """A source page as a form XObject owned by `writer`; its BBox clips to the page, so bleed never spills sideways."""
    from pypdf.generic import ArrayObject, DecodedStreamObject, FloatObject, NameObject
    cloned = page.clone(writer)
    x0, y0, x1, y1 = _box(page)
    contents = page.get_contents()
    form = DecodedStreamObject()
    form.set_data(contents.get_data() if contents is not None else b"")
    form[NameObject("/Type")] = NameObject("/XObject")
    form[NameObject("/Subtype")] = NameObject("/Form")
    form[NameObject("/BBox")] = ArrayObject([FloatObject(x0), FloatObject(y0), FloatObject(x1), FloatObject(y1)])
    if "/Resources" in cloned:
        form[NameObject("/Resources")] = cloned["/Resources"]
    return writer._add_object(form), (x0, y0, x1, y1)


def _fmt(v: float) -> str:
    return f"{v:.5f}".rstrip("0").rstrip(".") or "0"


def place(geo: Geometry, row: int, col: int, rotation: int, src_box: tuple[float, float, float, float]) -> tuple[float, ...]:
    """The cm matrix that fits a source page into one panel (uniformly scaled, centred, rotated 180 about the panel centre)."""
    x0, y0, x1, y1 = src_box
    sw, sh = x1 - x0, y1 - y0
    px, py = geo.panel_origin(row, col)
    s = min(geo.panel_w / sw, geo.panel_h / sh)
    tx = px + (geo.panel_w - sw * s) / 2 - x0 * s
    ty = py + (geo.panel_h - sh * s) / 2 - y0 * s
    if rotation == 180:
        cx, cy = px + geo.panel_w / 2, py + geo.panel_h / 2
        return (-s, 0.0, 0.0, -s, 2 * cx - tx, 2 * cy - ty)
    return (s, 0.0, 0.0, s, tx, ty)


def build_sheet(writer, geo: Geometry, spec: SheetSpec, pages: dict[int, Any]):
    """One blank sheet page with every finished page placed on its panel (no marks yet)."""
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
    sheet = writer.add_blank_page(width=geo.W, height=geo.H)
    xobjects = DictionaryObject()
    ops = []
    for n, (page_number, (row, col, rotation)) in enumerate(sorted(spec.cells.items())):
        ref, box = _form(writer, pages[page_number])
        name = f"Pg{page_number}"
        xobjects[NameObject("/" + name)] = ref
        ops.append("q " + " ".join(_fmt(v) for v in place(geo, row, col, rotation, box)) + f" cm /{name} Do Q")
    stream = DecodedStreamObject()
    stream.set_data(("\n".join(ops) + "\n").encode("ascii"))
    sheet[NameObject("/Resources")] = DictionaryObject({NameObject("/XObject"): xobjects})
    sheet[NameObject("/Contents")] = writer._add_object(stream)
    return sheet


# --------------------------------------------------------------------------------------------- marks overlays
def _grey(value: str) -> str:
    v = value.lstrip("#")
    r, g, b = int(v[0:2], 16), int(v[2:4], 16), int(v[4:6], 16)
    y = round(0.299 * r + 0.587 * g + 0.114 * b)
    return "#%02X%02X%02X" % (y, y, y)


def _greyscale(ops: list) -> list:
    for op in ops:
        for attr in ("color", "fill", "stroke"):
            value = getattr(op, attr, None)
            if isinstance(value, str) and value.startswith("#"):
                setattr(op, attr, _grey(value))
    return ops


def registration_marks(geo: Geometry) -> list:
    """Registration crosses in the four corners of the sheet: the same place on every plate, always full black."""
    m = geo.margin
    r, arm = 0.11 * m, 0.2 * m
    ops: list = []
    for cx, cy in ((0.27 * m, 0.27 * m), (geo.W - 0.27 * m, 0.27 * m), (0.27 * m, geo.H - 0.27 * m), (geo.W - 0.27 * m, geo.H - 0.27 * m)):
        ops.append(CircleOp(cx, cy, r, stroke=GREY, lw=0.5, role="registration"))
        ops.append(LineOp(cx - arm, cy, cx + arm, cy, 0.5, GREY, role="registration"))
        ops.append(LineOp(cx, cy - arm, cx, cy + arm, 0.5, GREY, role="registration"))
    return ops


def slug_ops(geo: Geometry, fonts: Fonts, text: str) -> list:
    """An ink label and page count above the top trim, outside the trim and clear of the fold ticks."""
    size = 7.0
    avail = geo.W - 3.8 * geo.margin
    face = fonts.regular
    while fonts.width(text, face, size) > avail and size > 4.5:
        size -= 0.25
    bad_glyph = fonts.unsupported(text)
    if bad_glyph is not None or fonts.width(text, face, size) > avail:
        raise bad("zine_strip_overflow", "The paper is too small for the plate label.")
    return [TextOp(geo.W / 2, geo.H - 0.62 * geo.margin, text, face, size, GREY, "c", role="slug")]


def overlay_pdf(geo: Geometry, ops: list) -> bytes:
    with RENDER_LOCK:
        buffer = io.BytesIO()
        canvas = _canvas(buffer, (geo.W, geo.H), "marks")
        draw_ops(canvas, ops)
        canvas.showPage()
        canvas.save()
        return buffer.getvalue()


# --------------------------------------------------------------------------------------------- the imposition
@dataclass
class Plate:
    label: str                      # "" for an ordinary (full colour) imposition
    ink: str | None
    reader: Any


def impose(plates: list[Plate], geo: Geometry, specs: list[SheetSpec], fonts: Fonts, *, marks: bool, title: str,
           page_count: int, per_plate: bool = False) -> list[tuple[Plate | None, Any]]:
    """Sheets, sheet-major and plate-minor, in one writer; or with `per_plate` one writer per plate (still sheet order)."""
    from pypdf import PdfReader, PdfWriter
    separations = plates[0].ink is not None
    writers = {i: PdfWriter() for i in (range(len(plates)) if per_plate else (0,))}
    cache: dict[tuple, bytes] = {}
    for spec in specs:
        for index, plate in enumerate(plates):
            writer = writers[index if per_plate else 0]
            pages = {n: plate.reader.pages[n - 1] for n in spec.cells}
            sheet = build_sheet(writer, geo, spec, pages)
            ops: list = []
            if marks:
                ops += sheet_marks(geo, spec, fonts)
            if separations:
                ops += registration_marks(geo)
                ops += slug_ops(geo, fonts, f"{title}  ·  {plate.label}  ·  plate {index + 1} of {len(plates)}  ·  "
                                f"sheet {spec.number} of {spec.total}  ·  {page_count} pages")
                ops = _greyscale(ops)
            if ops:
                key = (spec.number, index) if separations else (spec.number,)
                if key not in cache:
                    cache[key] = overlay_pdf(geo, ops)
                sheet.merge_page(PdfReader(io.BytesIO(cache[key])).pages[0])
    return [(plates[i] if per_plate else None, w) for i, w in writers.items()]


def finish(writer, title: str, subject: str) -> bytes:
    writer.add_metadata({"/Title": title, "/Author": "Speculate", "/Creator": f"Speculate {TEMPLATE_VERSION} imposition",
                         "/Producer": "Speculate (pypdf)", "/Subject": subject})
    buffer = io.BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


def stamp_reader(reader, title: str) -> bytes:
    """Reader format: Chromium's pages are the deliverable; only the metadata is stamped."""
    from pypdf import PdfWriter
    writer = PdfWriter(clone_from=reader)
    return finish(writer, title, "Speculate reader zine")


def write_atomic(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(prefix=".impose-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, path)
    except BaseException:
        try:
            os.unlink(temp)
        except OSError:
            pass
        raise
