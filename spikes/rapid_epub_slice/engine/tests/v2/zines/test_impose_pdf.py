"""S2.4: imposition from Chromium-produced page PDFs (pypdf), marks overlay, reader stamping."""
import io

import pypdfium2 as pdfium
import pytest
from pypdf import PdfReader

from wisp_slice.v2.zines.house import MM, paper_dimensions
from wisp_slice.v2.zines.impose import geometry, sheet_specs, simulate_booklet

from .pdfs import numbered_pdf, reading_order, sheet_panels


def v2zine(client, fmt="mini8", paper="A4", **kw):
    r = client.post("/v2/zines", json={"title": "My Zine", "format": fmt, "page_size": "A6" if fmt == "reader" else paper,
                                       "version": 2, **kw})
    assert r.status_code == 201, r.text
    return r.json()["zine"]


def panel_mm(zine):
    return zine["finished_size_mm"]["w_mm"], zine["finished_size_mm"]["h_mm"]


@pytest.fixture
def inbox(service):
    d = service.root / "inbox"
    d.mkdir(parents=True, exist_ok=True)
    return d


def impose(client, zid, **body):
    return client.post(f"/v2/zines/{zid}/impose", json=body)


@pytest.mark.parametrize("fmt,sheets,paper", [("mini8", 1, "A4"), ("mini8", 1, "Letter"), ("two_sheet16", 2, "A4"),
                                              ("two_sheet16", 2, "Tabloid")])
def test_fold_reading_order_after_imposition(client, inbox, fmt, sheets, paper):
    z = v2zine(client, fmt, paper)
    count = 8 if fmt == "mini8" else 16
    w, h = panel_mm(z)
    pdf = numbered_pdf(inbox / "pages.pdf", count, w, h)
    r = impose(client, z["id"], pages_pdf_path=str(pdf), format=fmt, paper=paper, finished={"w_mm": w, "h_mm": h}, marks=True)
    assert r.status_code == 201, r.text
    out = r.json()
    assert out["sheets"] == sheets and out["plates"] == 1 and out["output_pages"] == sheets and out["pages"] == count
    exported = out["export"]
    geo = geometry(*paper_dimensions(paper, None))
    got = sheet_panels(exported["path"], geo)
    assert len(got) == sheets
    # every finished page lands on exactly one panel, in the cell the spec assigns it...
    expected = {n: cell for spec in sheet_specs(fmt) for n, cell in spec.cells.items()}
    assert {n: cell for sheet in got for n, cell in sheet.items()} == expected
    # ...and folding the sheet(s) reads 1..N in order (proved by simulating the fold on what was extracted)
    assert reading_order(got, sheets) == list(range(1, count + 1))
    assert [n for n in sorted(got[0])] == sorted(sheet_specs(fmt)[0].cells)
    # the export is recorded
    listed = client.get(f"/v2/zines/{z['id']}/exports").json()["exports"]
    assert listed[0]["id"] == exported["id"] and listed[0]["kind"] == "imposed" and listed[0]["paper"] == paper
    assert exported["sha256"] and exported["path"].endswith(".pdf")


def test_output_stays_vector_with_marks(client, inbox):
    z = v2zine(client)
    w, h = panel_mm(z)
    pdf = numbered_pdf(inbox / "p.pdf", 8, w, h)
    out = impose(client, z["id"], pages_pdf_path=str(pdf)).json()
    data = open(out["export"]["path"], "rb").read()
    assert b"/Subtype /Image" not in data and b"/Subtype/Image" not in data      # nothing was rasterised
    reader = PdfReader(io.BytesIO(data))
    assert len(reader.pages) == 1
    text = reader.pages[0].extract_text()
    assert all(f"P0{n}" in text for n in range(1, 9))                       # the page text is still text
    assert "CUT the solid line" in text and "FOLD on the dashed lines" in text   # instruction strip from the reportlab overlay
    meta = reader.metadata
    assert meta.title == "My Zine" and meta.author == "Speculate" and "imposition" in meta.creator
    # marks off: no strip
    plain = impose(client, z["id"], pages_pdf_path=str(pdf), marks=False).json()
    text = PdfReader(plain["export"]["path"]).pages[0].extract_text()
    assert "CUT" not in text and "P01" in text and plain["marks"] is False
    assert plain["export"]["id"] != out["export"]["id"]


def test_cut_mark_pixels_and_clipping(client, inbox):
    """Cut/fold marks are drawn over the pages, and a page's bleed never spills into the next panel."""
    z = v2zine(client)
    w, h = panel_mm(z)
    pdf = numbered_pdf(inbox / "p.pdf", 8, w, h, bleed_rect=True)
    out = impose(client, z["id"], pages_pdf_path=str(pdf)).json()
    geo = geometry(*paper_dimensions("A4", None))
    doc = pdfium.PdfDocument(out["export"]["path"])
    try:
        page = doc[0]
        scale = 2.0
        img = page.render(scale=scale).to_pil().convert("L")
        # page 1 is the bottom-right panel (row 1, col 3); its black bar starts 40 mm left of the page edge.
        # The panel to its left (page 8, row 1, col 2) must stay clean in that band.
        x, y = geo.panel_origin(1, 3)
        band_y = geo.H - (y + geo.panel_h * 0.625)         # pdf y -> image y (top-down)
        left_px = int((x - 12 * MM) * scale)
        assert img.getpixel((left_px, int(band_y * scale))) > 200, "page content spilled outside its panel"
        inside = int((x + 0.1 * geo.panel_w) * scale)
        assert img.getpixel((inside, int(band_y * scale))) < 80, "the page's own bar is missing"
        # the solid cut line between the two middle panels at the centre horizontal
        mid_y = int((geo.H / 2) * scale)
        cx = int((geo.margin + 1.5 * geo.panel_w) * scale)
        assert min(img.getpixel((cx, mid_y + d)) for d in (-2, -1, 0, 1, 2)) < 120
    finally:
        doc.close()


def test_scales_a_slightly_different_page_size_to_the_panel(client, inbox):
    z = v2zine(client)
    w, h = panel_mm(z)
    pdf = numbered_pdf(inbox / "p.pdf", 8, w * 1.02, h * 1.0)       # 2 % aspect error: scaled, not refused
    r = impose(client, z["id"], pages_pdf_path=str(pdf))
    assert r.status_code == 201
    far = numbered_pdf(inbox / "far.pdf", 8, w * 1.2, h)
    e = impose(client, z["id"], pages_pdf_path=str(far)).json()["error"]
    assert e["code"] == "pdf_page_size_mismatch" and e["details"]["page_number"] == 1
    assert e["details"]["expected_mm"] == [round(w, 2), round(h, 2)]


def test_input_validation(client, service, inbox, tmp_path):
    z = v2zine(client)
    w, h = panel_mm(z)
    good = numbered_pdf(inbox / "good.pdf", 8, w, h)
    code = lambda body, status=None: (lambda r: (status is None or r.status_code == status, r.json()["error"]["code"])[1])(impose(client, z["id"], **body))
    assert code({"pages_pdf_path": str(numbered_pdf(inbox / "seven.pdf", 7, w, h))}, 422) == "pdf_page_count_mismatch"
    outside = numbered_pdf(tmp_path / "elsewhere.pdf", 8, w, h)
    assert code({"pages_pdf_path": str(outside)}, 403) == "pdf_path_outside_run_dir"
    assert code({"pages_pdf_path": str(inbox / ".." / ".." / "elsewhere.pdf")}) in ("pdf_path_outside_run_dir", "pdf_not_found")
    assert code({"pages_pdf_path": str(inbox / "missing.pdf")}, 404) == "pdf_not_found"
    assert code({"pages_pdf_path": "relative.pdf"}, 422) == "invalid_request"
    assert code({}, 422) == "invalid_request"
    (inbox / "text.pdf").write_text("hello")
    assert code({"pages_pdf_path": str(inbox / "text.pdf")}, 422) == "pdf_unreadable"
    (inbox / "x.txt").write_bytes(b"%PDF-1.4")
    assert code({"pages_pdf_path": str(inbox / "x.txt")}, 422) == "invalid_request"
    (inbox / "broken.pdf").write_bytes(b"%PDF-1.4\nnot really\n")
    assert code({"pages_pdf_path": str(inbox / "broken.pdf")}, 422) == "pdf_unreadable"
    assert code({"pages_pdf_path": str(good), "format": "two_sheet16"}, 422) == "zine_format_mismatch"
    assert code({"pages_pdf_path": str(good), "paper": "A9"}, 422) == "invalid_paper"
    assert code({"pages_pdf_path": str(good), "marks": "yes"}, 422) == "invalid_request"
    assert code({"pages_pdf_path": str(good), "bogus": 1}, 422) == "invalid_request"
    assert code({"pages_pdf_path": str(good), "paper": {"w_mm": 100, "h_mm": 60}}, 422) == "paper_too_small"
    assert code({"pages_pdf_path": str(good), "separations": []}, 422) == "invalid_request"
    assert code({"separations": [{"ink": "blue", "pages_pdf_path": str(good)}]}, 422) == "riso_not_enabled"
    from pypdf import PdfReader, PdfWriter
    enc = PdfWriter(clone_from=PdfReader(str(good)))
    enc.encrypt("secret")
    with open(inbox / "enc.pdf", "wb") as f:
        enc.write(f)
    assert code({"pages_pdf_path": str(inbox / "enc.pdf")}, 422) == "pdf_encrypted"
    # symlinks that point out of the folder are followed to their real place and refused
    link = inbox / "link.pdf"
    try:
        link.symlink_to(outside)
    except OSError:
        pytest.skip("symlinks unavailable")
    assert code({"pages_pdf_path": str(link)}, 403) == "pdf_path_outside_run_dir"


def test_run_dir_from_environment(client, service, monkeypatch, tmp_path):
    run = tmp_path / "wisp-launch-abc"
    run.mkdir()
    monkeypatch.setenv("SPECULATE_RUN_DIR", str(run))
    from wisp_slice.v2.zines import Zines
    z = Zines(service.db, service.compose, service.observe, service.root)
    assert z.input_roots[0] == run and z.input_roots[1] == service.root / "inbox"


def test_output_path_and_overwrite(client, inbox, tmp_path):
    z = v2zine(client)
    w, h = panel_mm(z)
    pdf = numbered_pdf(inbox / "p.pdf", 8, w, h)
    target = tmp_path / "out" / "mine.pdf"
    target.parent.mkdir()
    r = impose(client, z["id"], pages_pdf_path=str(pdf), output_path=str(target))
    assert r.status_code == 201 and r.json()["export"]["path"] == str(target) and target.exists()
    again = impose(client, z["id"], pages_pdf_path=str(pdf), output_path=str(target))
    assert again.status_code == 409 and again.json()["error"]["code"] == "output_exists"
    assert impose(client, z["id"], pages_pdf_path=str(pdf), output_path=str(target), overwrite=True).status_code == 201
    assert impose(client, z["id"], pages_pdf_path=str(pdf), output_path=str(tmp_path / "x.txt")).status_code == 422
    assert impose(client, z["id"], pages_pdf_path=str(pdf), output_path=str(tmp_path / "nodir" / "x.pdf")).status_code == 422


def test_reader_format_is_stamped_not_imposed(client, inbox):
    z = v2zine(client, "reader")
    assert z["finished_size_mm"] == {"w_mm": 105.0, "h_mm": 148.0}
    pdf = numbered_pdf(inbox / "r.pdf", 2, 105, 148)
    r = impose(client, z["id"], pages_pdf_path=str(pdf))
    assert r.status_code == 201, r.text
    out = r.json()
    assert out["sheets"] == 0 and out["output_pages"] == 2 and out["marks"] is False and out["export"]["kind"] == "reader"
    reader = PdfReader(out["export"]["path"])
    assert len(reader.pages) == 2 and "P01" in reader.pages[0].extract_text() and "P02" in reader.pages[1].extract_text()
    assert reader.metadata.title == "My Zine" and reader.metadata.author == "Speculate" and "Speculate" in reader.metadata.creator
    assert abs(float(reader.pages[0].mediabox.width) - 105 * MM) < 0.01
    # the original is untouched and sized wrongly pages are refused
    assert PdfReader(str(pdf)).metadata is None or PdfReader(str(pdf)).metadata.title != "My Zine"
    wrong = numbered_pdf(inbox / "wrong.pdf", 2, 100, 148)
    assert impose(client, z["id"], pages_pdf_path=str(wrong)).json()["error"]["code"] == "pdf_page_size_mismatch"
    assert impose(client, z["id"], pages_pdf_path=str(pdf), paper="A4").status_code == 422
    # a reader zine also works on other page sizes
    big = client.post("/v2/zines", json={"title": "Big", "format": "reader", "page_size": "custom",
                                         "custom_mm": {"w_mm": 120, "h_mm": 200}, "version": 2}).json()["zine"]
    ok = impose(client, big["id"], pages_pdf_path=str(numbered_pdf(inbox / "b.pdf", 2, 120, 200)))
    assert ok.status_code == 201


@pytest.mark.parametrize("fmt,count", [("mini8", 8), ("two_sheet16", 16)])
def test_reader_pdf_of_a_booklet_zine_is_one_page_per_zine_page_in_reading_order(client, inbox, fmt, count):
    """F71: Reader PDF on a booklet zine exports the pages as they are, never the folded sheet."""
    z = v2zine(client, fmt)
    w, h = panel_mm(z)
    pdf = numbered_pdf(inbox / "pages.pdf", count, w, h)
    r = impose(client, z["id"], pages_pdf_path=str(pdf), format="reader")
    assert r.status_code == 201, r.text
    out = r.json()
    assert out["sheets"] == 0 and out["output_pages"] == count and out["pages"] == count and out["marks"] is False
    assert out["export"]["kind"] == "reader"
    reader = PdfReader(out["export"]["path"])
    assert len(reader.pages) == count
    for i, page in enumerate(reader.pages, start=1):
        assert f"P{i:02d}" in page.extract_text()
        assert abs(float(page.mediabox.width) - w * MM) < 0.01 and abs(float(page.mediabox.height) - h * MM) < 0.01
    assert reader.metadata.title == "My Zine"
    # the same zine still imposes when asked to
    sheets = impose(client, z["id"], pages_pdf_path=str(pdf)).json()
    assert sheets["export"]["kind"] == "imposed" and sheets["sheets"] == (1 if fmt == "mini8" else 2)
    # a reader has no paper, and the page size is still checked
    assert impose(client, z["id"], pages_pdf_path=str(pdf), format="reader", paper="A4").status_code == 422
    wrong = numbered_pdf(inbox / "wrong.pdf", count, w + 10, h)
    assert impose(client, z["id"], pages_pdf_path=str(wrong), format="reader").json()["error"]["code"] == "pdf_page_size_mismatch"
    # a wrong format is still refused
    assert impose(client, z["id"], pages_pdf_path=str(pdf), format="mini8" if fmt != "mini8" else "two_sheet16").status_code == 422


def test_simulate_booklet_still_proves_the_spec():
    assert simulate_booklet(sheet_specs("mini8")) == list(range(1, 9))
    assert simulate_booklet(sheet_specs("two_sheet16")) == list(range(1, 17))
