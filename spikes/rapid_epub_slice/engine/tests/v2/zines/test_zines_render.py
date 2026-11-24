"""Imposition geometry, fold-order and marks (the template-zine renderer these tests used to drive is retired).

The sheets are built from Chromium-printed page PDFs by POST /zines/{id}/impose; the numbered test PDFs stand in for
the printed pages."""
import math
import re
from pathlib import Path

import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_c
import pytest
from pypdf import PdfReader

from wisp_slice.v2.zines import fonts as zfonts
from wisp_slice.v2.zines import impose
from wisp_slice.v2.zines.house import MM

from .conftest import new_zine
from .pdfs import numbered_pdf, pdf_strokes


def test_font_is_inter_embedded():
    f = zfonts.get_fonts()
    assert f.family == "Inter" and f.bold != f.regular


def _page_chars(page):
    """(text, textpage) of one pdfium page; index i in the text is character i for get_charbox and the char angle."""
    tp = page.get_textpage()
    return tp.get_text_range(), tp


def read_cells(pdf_path, n, geo_pages=None):
    """Recover (row, col, rotation) of every numbered page from the PDF itself: text position and direction."""
    doc = pdfium.PdfDocument(str(pdf_path))
    sheets = []
    try:
        for page in doc:
            W, H = page.get_size()
            text, tp = _page_chars(page)
            cells = {}
            for m in re.finditer(r"(?<![A-Za-z])P(\d+)(?!\d)", text):
                number = int(m.group(1))
                boxes = [tp.get_charbox(i) for i in range(m.start(), m.end())]       # (left, bottom, right, top), y up
                x0, x1 = min(b[0] for b in boxes), max(b[2] for b in boxes)
                y0, y1 = min(b[1] for b in boxes), max(b[3] for b in boxes)
                angle = math.degrees(pdfium_c.FPDFText_GetCharAngle(tp.raw, m.start())) % 360
                rotation = 180 if 90 < angle < 270 else 0
                cells[number] = (0 if (y0 + y1) / 2 > H / 2 else 1, int(((x0 + x1) / 2) // (W / 4)), rotation)   # top row = upper half
            sheets.append(cells)
            page.close()
    finally:
        doc.close()
    return sheets


def imposed(client, service, fmt, n, paper, name="p.pdf", **body):
    custom = isinstance(paper, dict)
    z = new_zine(client, fmt, **({"page_size": "custom", "custom_mm": paper} if custom else {"page_size": paper}))
    inbox = service.root / "inbox"
    inbox.mkdir(parents=True, exist_ok=True)
    w, h = z["finished_size_mm"]["w_mm"], z["finished_size_mm"]["h_mm"]
    pdf = numbered_pdf(inbox / name, n, w, h)
    kw = {} if custom else {"paper": paper}
    r = client.post(f"/v2/zines/{z['id']}/impose", json={"pages_pdf_path": str(pdf), **kw, **body})
    assert r.status_code == 201, r.text
    return z, r.json()


PAPERS = [("A4", "A4"), ("Letter", "Letter"), ("custom", {"w_mm": 330.0, "h_mm": 200.0}), ("A3", "A3"), ("Tabloid", "Tabloid")]


@pytest.mark.parametrize("name,paper", PAPERS)
@pytest.mark.parametrize("fmt,n", [("mini8", 8), ("two_sheet16", 16)])
def test_imposed_order_proved_by_fold_simulation(client, service, fmt, n, name, paper):
    _, out = imposed(client, service, fmt, n, paper)
    sheets = read_cells(Path(out["export"]["path"]), n)
    specs = impose.sheet_specs(fmt)
    assert len(sheets) == len(specs)
    # what the PDF actually shows is what the plan says
    for spec, cells in zip(specs, sheets):
        assert cells == spec.cells
    # fold the sheets (positions + rotations only) and read the booklet back
    for cells in sheets:
        assert len(cells) == 8
    read = impose.simulate_booklet([impose.SheetSpec(i + 1, len(sheets), "", c) for i, c in enumerate(sheets)])
    assert read == list(range(1, n + 1))


def test_simulation_catches_a_wrong_layout():
    cells = dict(impose.MINI8_CELLS)
    cells[3], cells[4] = cells[4], cells[3]                       # swap two panels
    assert impose.simulate_sheet(cells) != list(range(1, 9))
    cells = dict(impose.MINI8_CELLS)
    r, c, _ = cells[2]
    cells[2] = (r, c, 0)                                          # forget to rotate one top-row panel
    with pytest.raises(ValueError, match="upside down"):
        impose.simulate_sheet(cells)


def test_two_sheet_assignment():
    s1, s2 = impose.sheet_specs("two_sheet16")
    assert sorted(s1.cells) == [1, 2, 3, 4, 13, 14, 15, 16] and sorted(s2.cells) == list(range(5, 13))
    assert s1.label == "Sheet 1 of 2 \u2014 outer" and s2.label == "Sheet 2 of 2 \u2014 inner"


@pytest.mark.parametrize("name,paper", [("A4", "A4"), ("custom", {"w_mm": 300.0, "h_mm": 250.0})])
def test_cut_fold_crop_marks_present(client, service, name, paper):
    _, out = imposed(client, service, "two_sheet16", 16, paper)
    pdf_path = str(out["export"]["path"])
    doc = pdfium.PdfDocument(pdf_path)
    reader = PdfReader(pdf_path)
    try:
        assert len(doc) == 2 and len(reader.pages) == 2
        for number, page in enumerate(doc, 1):
            strip = f"Sheet {number} of 2 \u2014 {'outer' if number == 1 else 'inner'}"
            text, tp = _page_chars(page)
            assert strip in text and "CUT" in text and "FOLD" in text
            W, H = page.get_size()
            strokes = pdf_strokes(reader.pages[number - 1])
            dashed = [d for d in strokes if d["dash"]]
            assert len(dashed) == 5                                # 3 vertical folds + 2 outer centre folds

            def width(d):
                return d["bbox"][2] - d["bbox"][0]

            def height(d):
                return d["bbox"][3] - d["bbox"][1]
            black = [d for d in strokes if not d["dash"] and d["colour"] == (0.0, 0.0, 0.0)]
            cut = [d for d in black if abs(d["bbox"][1] - H / 2) < 1 and abs(d["bbox"][3] - H / 2) < 1 and width(d) > W * 0.4]
            assert len(cut) == 1 and width(cut[0]) < W * 0.6       # solid cut only between the two middle panels
            crops = [d for d in strokes if d["colour"] == (0.0, 0.0, 0.0) and (width(d) < 1 or height(d) < 1)
                     and max(width(d), height(d)) < 0.07 * W and width(d) * height(d) == 0]
            assert len(crops) >= 8
            # nothing printed on the margin ring except marks and the strip: every character outside the strip is inside the trim
            start = text.index(strip)
            end = text.index("\n", start) if "\n" in text[start:] else len(text)
            margin = 9 * MM
            for i, ch in enumerate(text):
                if ch.isspace() or start <= i < end:
                    continue
                x0, y0, x1, y1 = tp.get_charbox(i)
                assert margin - 1 <= x0 and x1 <= W - margin + 1 and margin - 1 <= y0 and y1 <= H - margin + 1, (number, ch, i)
            page.close()
    finally:
        doc.close()


def test_scissors_glyph_on_the_cut():
    geo = impose.geometry(297, 210)
    ops = impose.sheet_marks(geo, impose.sheet_specs("mini8")[0], zfonts.get_fonts())
    r = [o.role for o in ops]
    assert r.count("scissors_handle") == 2 and r.count("scissors_blade") == 2 and r.count("cut") == 1 and r.count("crop") == 8
    cut = next(o for o in ops if o.role == "cut")
    assert (cut.x1, cut.x2) == (geo.margin + geo.panel_w, geo.margin + 3 * geo.panel_w)


def test_imposition_is_deterministic(client, service):
    z, a = imposed(client, service, "mini8", 8, "Letter")
    assert a["export"]["paper"] == "Letter"
    inbox = service.root / "inbox"
    pdf = inbox / "p.pdf"
    b = client.post(f"/v2/zines/{z['id']}/impose", json={"pages_pdf_path": str(pdf), "paper": "Letter"}).json()
    assert a["export"]["sha256"] == b["export"]["sha256"] and a["export"]["id"] != b["export"]["id"]
