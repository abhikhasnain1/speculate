"""Test PDFs: numbered pages like Chromium would print them, and per-panel readers for imposed sheets."""
from __future__ import annotations

import re
from pathlib import Path

from wisp_slice.v2.zines.house import MM
from wisp_slice.v2.zines.impose import SheetSpec, geometry, simulate_booklet, simulate_sheet


def numbered_pdf(path: Path, count: int, w_mm: float, h_mm: float, *, grey: float | None = None, label: str = "",
                 leak: bool = False, bleed_rect: bool = False) -> Path:
    """`count` pages of w x h mm. Each shows `P<nn>` large in the middle and TOP in the upper-left corner."""
    from reportlab.pdfgen.canvas import Canvas
    w, h = w_mm * MM, h_mm * MM
    path.parent.mkdir(parents=True, exist_ok=True)
    c = Canvas(str(path), pagesize=(w, h), pageCompression=0)
    for n in range(1, count + 1):
        c.setFillGray(0 if grey is None else grey)
        c.setStrokeGray(0 if grey is None else grey)
        c.setFont("Helvetica-Bold", 0.22 * min(w, h))
        c.drawCentredString(w / 2, h / 2 - 0.06 * min(w, h), f"P{n:02d}")
        c.setFont("Helvetica", 0.06 * min(w, h))
        c.drawString(0.06 * w, h - 0.12 * h, "TOP")
        if label:
            c.setFont("Helvetica", 0.05 * min(w, h))
            c.drawCentredString(w / 2, 0.08 * h, label)
        if bleed_rect and n == 1:      # a black bar that runs far off the left edge of the page
            c.rect(-40 * MM, h * 0.6, 40 * MM + 0.2 * w, h * 0.05, stroke=0, fill=1)
        c.showPage()
    c.save()
    return path


def sheet_panels(pdf_path: Path, geo, pages: int | None = None):
    """For each sheet page: {page_number: (row, col, rotation)} read back from the file by extracting each panel's text."""
    import pypdfium2 as pdfium
    doc = pdfium.PdfDocument(str(pdf_path))
    sheets = []
    try:
        for index in range(len(doc)):
            page = doc[index]
            tp = page.get_textpage()
            found = {}
            for row in range(2):
                for col in range(4):
                    x, y = geo.panel_origin(row, col)
                    text = tp.get_text_bounded(x, y, x + geo.panel_w, y + geo.panel_h)
                    m = re.search(r"P(\d\d)", text) or re.search(r"(\d\d)P", text)
                    if not m:
                        continue
                    n = int(m.group(1))
                    mx, my = x + geo.panel_w * 0.25, y + geo.panel_h * 0.75     # upper-left quadrant of an upright page
                    upright = "TOP" in tp.get_text_bounded(x, my, x + geo.panel_w * 0.5, y + geo.panel_h)
                    flipped = "TOP" in tp.get_text_bounded(x + geo.panel_w * 0.5, y, x + geo.panel_w, y + geo.panel_h * 0.5)
                    assert upright != flipped, f"panel {row},{col}: TOP is neither upright nor flipped"
                    found[n] = (row, col, 0 if upright else 180)
            sheets.append(found)
            page.close()
    finally:
        doc.close()
    return sheets


def reading_order(sheets: list[dict], total_sheets: int) -> list[int]:
    specs = [SheetSpec(i + 1, total_sheets, "", cells) for i, cells in enumerate(sheets)]
    return simulate_booklet(specs)


# ------------------------------------------------------------------------- reading a PDF back (pypdfium2 + pypdf only)
def _mul(a, b):
    """Affine product: apply a, then b (PDF row-vector convention)."""
    return (a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
            a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5])


def _colour(op: str, args: list) -> tuple:
    v = tuple(round(float(a), 4) for a in args)
    if op in ("g", "G"):
        return (v[0], v[0], v[0])
    if op in ("k", "K"):
        c, m, y, k = v
        return ((1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k))
    return v[:3]


def pdf_strokes(page) -> list[dict]:
    """Every stroked path on a pypdf page, with form XObjects followed: {"dash": bool, "colour": (r,g,b), "bbox": (x0,y0,x1,y1)}.
    Coordinates are page space, y up. `dash` is True when a non-empty dash array is active."""
    from pypdf.generic import ContentStream
    out: list[dict] = []

    def walk(stream, resources, ctm, depth):
        stack: list[tuple] = []
        stroke, dash = (0.0, 0.0, 0.0), False
        path: list[tuple[float, float]] = []
        cur = (0.0, 0.0)

        def pt(x, y):
            return (ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5])

        def paint(stroked):
            nonlocal path
            if stroked and path:
                xs, ys = [p[0] for p in path], [p[1] for p in path]
                out.append({"dash": dash, "colour": stroke, "bbox": (min(xs), min(ys), max(xs), max(ys))})
            path = []

        for args, op in stream.operations:
            op = op.decode() if isinstance(op, bytes) else op
            if op == "q":
                stack.append((ctm, stroke, dash))
            elif op == "Q":
                ctm, stroke, dash = stack.pop()
            elif op == "cm":
                ctm = _mul(tuple(float(a) for a in args), ctm)
            elif op in ("G", "RG", "K"):
                stroke = _colour(op, args)
            elif op == "d":
                dash = len(args[0]) > 0
            elif op == "m" or op == "l":
                cur = pt(float(args[0]), float(args[1]))
                path.append(cur)
            elif op == "c":
                path += [pt(float(args[i]), float(args[i + 1])) for i in (0, 2, 4)]
            elif op in ("v", "y"):
                path += [pt(float(args[i]), float(args[i + 1])) for i in (0, 2)]
            elif op == "re":
                x, y, w, h = (float(a) for a in args)
                path += [pt(x, y), pt(x + w, y), pt(x + w, y + h), pt(x, y + h)]
            elif op in ("S", "s", "B", "B*", "b", "b*"):
                paint(True)
            elif op in ("f", "F", "f*", "n"):
                paint(False)
            elif op == "Do" and depth < 4:
                xobj = (resources or {}).get("/XObject", {})
                form = xobj.get(args[0]) if hasattr(xobj, "get") else None
                form = form.get_object() if form is not None else None
                if form is not None and form.get("/Subtype") == "/Form":
                    matrix = tuple(float(v) for v in form.get("/Matrix", (1, 0, 0, 1, 0, 0)))
                    inner = ContentStream(form, page.pdf)
                    walk(inner, form.get("/Resources", resources), _mul(matrix, ctm), depth + 1)

    walk(ContentStream(page.get_contents(), page.pdf), page.get("/Resources"), (1.0, 0.0, 0.0, 1.0, 0.0, 0.0), 0)
    return out
