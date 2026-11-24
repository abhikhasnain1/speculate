"""S2.4b riso mode: ink catalogue, colour rules and conversion, per-ink image separations, separated imposition."""

import copy

import io

import math

import re



import numpy as np

import pypdfium2 as pdfium

import pytest

from PIL import Image

from pypdf import PdfReader



from wisp_slice.v2 import riso

from wisp_slice.v2.zines import derivatives

from wisp_slice.v2.zines.house import MM, paper_dimensions

from wisp_slice.v2.zines.impose import geometry



from .conftest import png_bytes

from .pdfs import numbered_pdf





def v2(client, riso_settings=None, fmt="mini8", **kw):

    body = {"title": "Riso Zine", "format": fmt, "page_size": "A4" if fmt != "reader" else "A6", "version": 2, **kw}

    if riso_settings is not None:

        body["riso"] = riso_settings

    r = client.post("/v2/zines", json=body)

    assert r.status_code == 201, r.text

    return r.json()["zine"]





def text(fid, **kw):

    return {"id": fid, "type": "text", "box": {"x": 0.1, "y": 0.1, "w": 0.5, "h": 0.2}, "delta": {"text": "hello world", "runs": []}, **kw}





def patch(client, z, **body):

    return client.patch(f"/v2/zines/{z['id']}", json={"expected_revision": z["revision"], **body})





def with_frames(z, frames, page=1):

    pages = copy.deepcopy(z["pages"])

    pages[page]["frames"] = frames

    return pages





# ------------------------------------------------------------------------------------------------ catalogue

def test_ink_catalogue_endpoint(client):

    out = client.get("/v2/zines/riso-inks").json()

    assert out["max_inks"] == 3 and out["default_paper"] == "#F7F3EA"

    ids = [i["id"] for i in out["inks"]]

    assert len(ids) == len(set(ids)) >= 20 and {"fluorescent_pink", "blue", "black", "yellow"} <= set(ids)

    for ink in out["inks"]:

        assert set(ink) == {"id", "name", "hex", "approx"} and ink["approx"] is True

        assert len(ink["hex"]) == 7 and ink["hex"].startswith("#") and ink["name"]

    assert next(i for i in out["inks"] if i["id"] == "fluorescent_pink")["name"] == "Fluorescent Pink"





def test_nearest_ink_and_tints():

    inks = ["fluorescent_pink", "blue"]

    assert riso.nearest_ink("#FF48B0", inks) == {"ink": "fluorescent_pink", "tint": 100}

    assert riso.nearest_ink("#0078BF", inks) == {"ink": "blue", "tint": 100}

    paper = riso.nearest_ink(riso.DEFAULT_PAPER, inks)

    assert paper["tint"] == 0

    # half-way colours get half-way tints

    mid = riso.ink_rgb("blue", 50)

    got = riso.nearest_ink("#%02X%02X%02X" % mid, inks)

    assert got == {"ink": "blue", "tint": 50}

    for tint in range(0, 101, 5):

        again = riso.nearest_ink("#%02X%02X%02X" % riso.ink_rgb("fluorescent_pink", tint), inks)

        assert again["ink"] == "fluorescent_pink" and again["tint"] == tint or tint == 0

    assert riso.nearest_ink("#000000", ["black"]) == {"ink": "black", "tint": 100}

    assert riso.nearest_ink("#FFFFFF", ["black"])["tint"] == 0

    assert riso.clean_colour("#abc") == "#AABBCC"

    for bad in ({"ink": "nope", "tint": 5}, {"ink": "blue", "tint": 101}, {"ink": "blue"}, {"ink": "blue", "tint": "x"}, "blue", 5):

        with pytest.raises(Exception):

            riso.clean_colour(bad)





# ------------------------------------------------------------------------------------------------ settings

def test_riso_settings_validation(client, service):

    z = v2(client)

    assert z["riso"] == {"enabled": False, "inks": [], "paper": "#F7F3EA"}

    for bad in ({"enabled": True, "inks": []}, {"enabled": True, "inks": ["blue", "blue"]}, {"inks": ["nope"]},

                {"inks": ["blue", "red", "yellow", "black"]}, {"enabled": "yes"}, {"paper": "cream"}, {"bogus": 1}):

        r = client.post("/v2/zines", json={"title": "x", "format": "mini8", "page_size": "A4", "version": 2, "riso": bad})

        assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_riso", bad

    ok = v2(client, {"enabled": True, "inks": ["fluorescent_pink", "blue"], "paper": "#fff6e0"})

    assert ok["riso"] == {"enabled": True, "inks": ["fluorescent_pink", "blue"], "paper": "#FFF6E0"}

    # a leftover template (version 1) zine that cannot be converted is not editable
    from .conftest import insert_v1_zine
    old = {"id": insert_v1_zine(service, "not json"), "revision": 0}
    r = patch(client, old, riso={"enabled": True, "inks": ["blue"]})
    assert r.status_code == 409 and r.json()["error"]["code"] == "zine_model_v1"





def test_turning_riso_on_converts_colours_and_reports(client):

    z = v2(client)

    frames = [

        text("t", fill="#FF48B0", stroke="#0078BF", stroke_w=1,

             delta={"text": "hello world", "runs": [{"start": 0, "end": 5, "color": "#0078BF", "highlight": "#F7F3EA", "bold": True}]},

             block={"color": "#000000"}, effects={"preset": "riso", "marks": {"fill": "#FFE800", "radius": 2}}),

        {"id": "s", "type": "shape", "kind": "rect", "box": {"x": 0.5, "y": 0.5, "w": 0.3, "h": 0.3}, "fill": {"ink": "red", "tint": 40},

         "stroke": None},

        {"id": "i", "type": "image", "box": {"x": 0.1, "y": 0.6, "w": 0.3, "h": 0.3}, "filter": "duotone:red,yellow"},

        {"id": "keep", "type": "shape", "kind": "ellipse", "box": {"x": 0.5, "y": 0.1, "w": 0.2, "h": 0.2},

         "fill": {"ink": "blue", "tint": 30}},

    ]

    z = patch(client, z, pages=with_frames(z, frames)).json()["zine"]

    assert z["pages"][1]["frames"][0]["fill"] == "#FF48B0"                  # free colours are fine while riso is off

    r = patch(client, z, riso={"enabled": True, "inks": ["fluorescent_pink", "blue"], "paper": "#F7F3EA"})

    assert r.status_code == 200, r.text

    got = r.json()["zine"]

    report = got["riso_report"]

    assert got["riso"]["enabled"] is True

    by_path = {(c["frame_id"], c["path"]): c for c in report["changed"]}

    assert by_path[("t", "fill")]["from"] == "#FF48B0" and by_path[("t", "fill")]["to"] == {"ink": "fluorescent_pink", "tint": 100}

    assert by_path[("t", "stroke")]["to"] == {"ink": "blue", "tint": 100}

    assert by_path[("t", "delta.runs[0].color")]["to"] == {"ink": "blue", "tint": 100}

    assert by_path[("t", "delta.runs[0].highlight")]["to"]["tint"] == 0                    # the paper colour

    assert by_path[("t", "block.color")]["to"]["ink"] in ("blue", "fluorescent_pink")      # black has no ink: darkest one

    assert by_path[("t", "effects.marks.fill")]["from"] == "#FFE800"

    assert by_path[("s", "fill")]["from"] == {"ink": "red", "tint": 40}                    # red is outside the set

    assert by_path[("i", "filter")]["to"].count(",") == 1 and "red" not in by_path[("i", "filter")]["to"]

    assert ("keep", "fill") not in by_path                                                 # already inside the set: untouched

    assert report["changed_count"] == len(report["changed"]) and report["inks"] == ["fluorescent_pink", "blue"]

    # stored pages now contain only ink colours

    frames_now = {f["id"]: f for f in got["pages"][1]["frames"]}

    for key in ("fill", "stroke"):

        assert isinstance(frames_now["t"][key], dict) and set(frames_now["t"][key]) == {"ink", "tint"}

    assert frames_now["keep"]["fill"] == {"ink": "blue", "tint": 30}

    assert frames_now["t"]["effects"]["marks"]["radius"] == 2

    # a second patch without a settings change reports nothing and keeps everything valid

    again = patch(client, got, title="Renamed")

    assert again.status_code == 200 and "riso_report" not in again.json()["zine"]

    assert again.json()["zine"]["pages"] == got["pages"]





def test_free_colours_and_foreign_inks_are_rejected_in_riso_mode(client):

    z = v2(client, {"enabled": True, "inks": ["fluorescent_pink", "blue"]})

    ok = patch(client, z, pages=with_frames(z, [text("a", fill={"ink": "blue", "tint": 25})]))

    assert ok.status_code == 200, ok.text

    z = ok.json()["zine"]



    def reject(code, **frame):

        r = patch(client, z, pages=with_frames(z, [text("a", **frame)]))

        assert r.status_code == 422, (frame, r.text)

        e = r.json()["error"]

        assert e["code"] == code and e["details"]["page_index"] == 1 and e["details"]["frame_id"] == "a", e

        return e



    assert reject("riso_free_colour", fill="#FF0000")["details"]["field"] == "fill"

    assert reject("riso_free_colour", stroke="#112233")["details"]["color"] == "#112233"

    assert reject("riso_ink_not_in_set", fill={"ink": "red", "tint": 50})["details"]["inks"] == ["fluorescent_pink", "blue"]

    reject("riso_free_colour", block={"color": "#000000"})

    reject("riso_free_colour", delta={"text": "ab", "runs": [{"start": 0, "end": 1, "color": "#FF0000"}]})

    reject("riso_ink_not_in_set", delta={"text": "ab", "runs": [{"start": 0, "end": 1, "highlight": {"ink": "yellow", "tint": 10}}]})

    reject("riso_free_colour", effects={"marks": {"fill": "#FFE800"}})

    reject("invalid_riso", fill={"ink": "blue", "tint": 120})

    r = patch(client, z, pages=with_frames(z, [{"id": "i", "type": "image", "box": {"x": 0, "y": 0, "w": 0.5, "h": 0.5}, "filter": "riso:yellow"}]))

    assert r.json()["error"]["code"] == "riso_ink_not_in_set"

    r = patch(client, z, pages=with_frames(z, [{"id": "i", "type": "image", "box": {"x": 0, "y": 0, "w": 0.5, "h": 0.5}, "filter": "riso:blue"}]))

    assert r.status_code == 200

    z = r.json()["zine"]

    bg = copy.deepcopy(z["pages"])

    bg[2]["background"]["color"] = "#EEEEEE"

    assert patch(client, z, pages=bg).json()["error"]["code"] == "riso_free_colour"

    bg[2]["background"]["color"] = {"ink": "fluorescent_pink", "tint": 10}

    assert patch(client, z, pages=bg).status_code == 200





def test_changing_the_ink_set_converts_and_turning_off_keeps_ink_colours(client):

    z = v2(client, {"enabled": True, "inks": ["blue", "fluorescent_pink"]})

    z = patch(client, z, pages=with_frames(z, [text("a", fill={"ink": "fluorescent_pink", "tint": 60}),

                                                text("b", fill={"ink": "blue", "tint": 20}, id="b")])).json()["zine"]

    r = patch(client, z, riso={"inks": ["blue", "yellow"]})

    assert r.status_code == 200, r.text

    got = r.json()["zine"]

    frames = {f["id"]: f for f in got["pages"][1]["frames"]}

    assert frames["a"]["fill"]["ink"] in ("blue", "yellow") and frames["b"]["fill"] == {"ink": "blue", "tint": 20}

    assert [c["frame_id"] for c in got["riso_report"]["changed"]] == ["a"]

    off = patch(client, got, riso={"enabled": False})

    assert off.status_code == 200 and off.json()["zine"]["riso"]["enabled"] is False and "riso_report" not in off.json()["zine"]

    z2 = off.json()["zine"]

    assert {f["id"]: f["fill"] for f in z2["pages"][1]["frames"]}["b"] == {"ink": "blue", "tint": 20}

    # with riso off, hex colours work again

    again = patch(client, z2, pages=with_frames(z2, [text("a", fill="#FF0000")]))

    assert again.status_code == 200





def test_variant_formats_accept_ink_colours(client):

    t = client.post("/v2/texts", json={"title": "T", "text": "hello world", "detect_pages": False}).json()["text"]

    v = client.post(f"/v2/texts/{t['id']}/variants", json={}).json()["variant"]

    r = client.post(f"/v2/variants/{v['id']}/format", json={"revision": 0, "block": {"color": {"ink": "blue", "tint": 80}},

                                                             "runs_set": [{"start": 0, "end": 5, "color": {"ink": "fluorescent_pink", "tint": 50}}]})

    assert r.status_code == 200, r.text

    fmt = r.json()["variant"]["format"]

    assert fmt["block"]["color"] == {"ink": "blue", "tint": 80} and fmt["runs"][0]["color"] == {"ink": "fluorescent_pink", "tint": 50}

    bad = client.post(f"/v2/variants/{v['id']}/format", json={"revision": 1, "runs_set": [{"start": 0, "end": 5, "color": {"ink": "x", "tint": 5}}]})

    assert bad.status_code == 422





# ------------------------------------------------------------------------------------------------ separations (images)

def gradient(path, size=(160, 160)):

    arr = np.tile(np.linspace(0, 255, size[0]).astype(np.uint8), (size[1], 1))

    Image.fromarray(arr, "L").convert("RGB").save(path)





def flat(path, grey, size=(256, 256)):

    Image.fromarray(np.full((size[1], size[0]), grey, np.uint8), "L").convert("RGB").save(path)





@pytest.fixture

def assets(client, tmp_path):

    z = v2(client)

    out = {}

    for name, fn in (("grad", lambda p: gradient(p)), ("g20", lambda p: flat(p, 204)), ("g50", lambda p: flat(p, 128)),

                     ("g80", lambda p: flat(p, 51))):

        p = tmp_path / f"{name}.png"

        fn(p)

        out[name] = client.post(f"/v2/zines/{z['id']}/assets", json={"path": str(p)}).json()["asset"]["sha256"]

    return out





def sep(client, sha, **params):

    r = client.get(f"/v2/zines/assets/{sha}", params={"separate": params.pop("ink"), **params})

    assert r.status_code == 200, r.text

    return Image.open(io.BytesIO(r.content))





def screen_angle(binary: np.ndarray) -> float:

    """Dominant lattice direction of a halftone (degrees, 0-90), from the strongest non-DC peak of its spectrum."""

    a = (binary < 128).astype(np.float64)

    a -= a.mean()

    spec = np.abs(np.fft.fftshift(np.fft.fft2(a * np.outer(np.hanning(a.shape[0]), np.hanning(a.shape[1])))))

    cy, cx = np.array(spec.shape) // 2

    spec[cy - 3:cy + 4, cx - 3:cx + 4] = 0

    # lattice peaks of a rotated square screen at angle t sit at t and t+90 degrees

    ys, xs = np.unravel_index(np.argsort(spec.ravel())[-6:], spec.shape)

    angles = [math.degrees(math.atan2(-(y - cy), x - cx)) % 90 for y, x in zip(ys, xs)]

    top = np.argmax(spec[ys, xs])

    return angles[top]





def test_halftone_coverage_tracks_density_and_is_binary(client, assets):

    for name, density in (("g20", 0.2), ("g50", 0.5), ("g80", 0.8)):

        im = sep(client, assets[name], ink="blue", mode="halftone", cell=8)

        arr = np.asarray(im)

        assert im.mode == "L" and set(np.unique(arr)) <= {0, 255}

        assert (arr == 0).mean() == pytest.approx(density, abs=0.03), name

    white = np.asarray(sep(client, assets["g20"], ink="blue", mode="mono"))

    assert white.min() == white.max() == 204                   # mono keeps the continuous tone: black = full ink





def test_each_ink_has_its_own_screen_angle(client, assets):

    inks = "fluorescent_pink,blue,yellow"

    angles = {}

    for ink, expected in (("fluorescent_pink", 45), ("blue", 15), ("yellow", 75)):

        im = sep(client, assets["g50"], ink=ink, mode="halftone", inks=inks, cell=10)

        angles[ink] = screen_angle(np.asarray(im)[32:224, 32:224])

        diff = abs((angles[ink] - expected % 90 + 45) % 90 - 45)

        assert diff < 4, (ink, angles[ink])

    a = np.asarray(sep(client, assets["g50"], ink="blue", mode="halftone", inks=inks))

    b = np.asarray(sep(client, assets["g50"], ink="yellow", mode="halftone", inks=inks))

    assert not np.array_equal(a, b)                          # different screens, so overprinted dots never line up (no moire)

    assert len({round(v) for v in angles.values()}) == 3





def test_duotone_separations_are_complements(client, assets):

    shadows = np.asarray(sep(client, assets["grad"], ink="blue", mode="duotone", inks="blue,fluorescent_pink")).astype(int)

    highlights = np.asarray(sep(client, assets["grad"], ink="fluorescent_pink", mode="duotone", inks="blue,fluorescent_pink")).astype(int)

    assert (shadows + highlights == 255).all()

    assert shadows[0, 0] == 0 and shadows[0, -1] == 255        # left (dark) prints in the first ink at full density

    mono = np.asarray(sep(client, assets["grad"], ink="blue", mode="mono")).astype(int)

    assert np.array_equal(mono, shadows)





def test_separation_is_cached_and_deterministic(client, service, assets):

    r1 = client.get(f"/v2/zines/assets/{assets['grad']}", params={"separate": "blue", "mode": "halftone"})

    r2 = client.get(f"/v2/zines/assets/{assets['grad']}", params={"separate": "blue", "mode": "halftone"})

    assert r1.headers["x-derivative"] == "created" and r2.headers["x-derivative"] == "cached" and r1.content == r2.content

    other = client.get(f"/v2/zines/assets/{assets['grad']}", params={"separate": "blue", "mode": "halftone", "cell": 12})

    assert other.headers["x-derivative"] == "created" and other.content != r1.content





def test_parse_spec_normalises():

    assert derivatives.parse_spec(None, "blue", None, None, None, None)["inks"] == ["blue"]

    assert derivatives.spec_key(derivatives.parse_spec("mono", None, None, None, None, None)) == derivatives.spec_key(

        derivatives.parse_spec("mono", None, None, None, None, 3000))





# ------------------------------------------------------------------------------------------------ separated imposition

@pytest.fixture

def inbox(service):

    d = service.root / "inbox"

    d.mkdir(parents=True, exist_ok=True)

    return d





def riso_zine(client, fmt="mini8", paper="A4", inks=("fluorescent_pink", "blue")):

    return v2(client, {"enabled": True, "inks": list(inks)}, fmt=fmt, page_size=paper) if fmt != "reader" else v2(

        client, {"enabled": True, "inks": list(inks)}, fmt=fmt)





def plates(inbox, z, inks, count, prefix="", **kw):

    w, h = z["finished_size_mm"]["w_mm"], z["finished_size_mm"]["h_mm"]

    return [{"ink": ink, "pages_pdf_path": str(numbered_pdf(inbox / f"{prefix}{ink}.pdf", count, w, h, label=ink, **kw))} for ink in inks]





def render(path, index, scale=1.5):

    doc = pdfium.PdfDocument(str(path))

    try:

        page = doc[index]

        img = page.render(scale=scale).to_pil().convert("RGB")

        page.close()

        return img

    finally:

        doc.close()





@pytest.mark.parametrize("fmt,sheets,count", [("mini8", 1, 8), ("two_sheet16", 2, 16)])

def test_separations_produce_sheet_major_ink_minor_pages(client, inbox, fmt, sheets, count):

    inks = ["fluorescent_pink", "blue"]

    z = riso_zine(client, fmt)

    r = client.post(f"/v2/zines/{z['id']}/impose", json={"separations": plates(inbox, z, inks, count, grey=0.0), "marks": True})

    assert r.status_code == 201, r.text

    out = r.json()

    assert out["plates"] == 2 and out["sheets"] == sheets and out["output_pages"] == 2 * sheets      # exactly 2 x sheet count

    assert len(out["exports"]) == 1 and out["export"]["paper"] == "A4 \u00b7 separations"

    reader = PdfReader(out["export"]["path"])

    assert len(reader.pages) == 2 * sheets

    # order: sheet 1 pink, sheet 1 blue, sheet 2 pink, sheet 2 blue; the slug names ink, plate, sheet and page count

    labels = []

    for page in reader.pages:

        text = page.extract_text()

        assert f"{count} pages" in text and "Riso Zine" in text

        m = re.search(r"plate (\d) of 2\s*\W{1,3}\s*sheet (\d) of (\d)", text)

        labels.append(("Fluorescent Pink" if "Fluorescent Pink" in text else "Blue", m.group(1) == "1", f"sheet {m.group(2)} of {m.group(3)}"))

    expect = []

    for s in range(1, sheets + 1):

        expect += [("Fluorescent Pink", True, f"sheet {s} of {sheets}"), ("Blue", False, f"sheet {s} of {sheets}")]

    assert labels == expect

    assert "CUT the solid line" in reader.pages[0].extract_text()          # cut and fold marks on every plate

    assert "CUT the solid line" in reader.pages[1].extract_text()





def test_separation_pages_hold_only_grey_and_identical_marks(client, inbox):

    z = riso_zine(client)

    r = client.post(f"/v2/zines/{z['id']}/impose", json={"separations": plates(inbox, z, ["fluorescent_pink", "blue"], 8, grey=0.35)})

    assert r.status_code == 201, r.text

    path = r.json()["export"]["path"]

    imgs = [render(path, i) for i in (0, 1)]

    for img in imgs:

        arr = np.asarray(img).astype(int)

        assert (arr[..., 0] == arr[..., 1]).all() and (arr[..., 1] == arr[..., 2]).all(), "a separation holds colour"

        assert arr.min() < 120                                  # real ink and marks are there

    # identical registration marks: the four corner regions are pixel-identical on every plate

    geo = geometry(*paper_dimensions("A4", None))

    s = 1.5

    m = int(geo.margin * s)

    for x0, y0 in ((0, 0), (imgs[0].width - m, 0), (0, imgs[0].height - m), (imgs[0].width - m, imgs[0].height - m)):

        a = np.asarray(imgs[0].crop((x0, y0, x0 + m, y0 + m)))

        b = np.asarray(imgs[1].crop((x0, y0, x0 + m, y0 + m)))

        assert a.min() < 100, "no registration cross in this corner"

        assert np.array_equal(a, b)

    # identical sheet geometry: every page is placed with the same matrices on every plate
    reader = PdfReader(path)
    placements = [re.findall(r"q ([-\d. ]+) cm /Pg(\d+) Do Q", p.get_contents().get_data().decode("latin-1")) for p in reader.pages]
    assert len(placements[0]) == 8 and placements[0] == placements[1]


def test_registration_marks_sit_at_identical_positions(client, inbox):

    z = riso_zine(client)

    out = client.post(f"/v2/zines/{z['id']}/impose", json={"separations": plates(inbox, z, ["fluorescent_pink", "blue"], 8, grey=1.0)}).json()

    path = out["export"]["path"]

    reader = PdfReader(path)

    # same drawing instructions for the registration crosses on both plates

    def cross_ops(page):

        data = page.get_contents().get_data().decode("latin-1")

        return sorted(set(line for line in data.splitlines() if line.strip().endswith(" l") or line.strip().endswith(" m") or line.strip().endswith(" c")))

    assert len(reader.pages) == 2

    a, b = (render(path, i, 3.0) for i in (0, 1))

    geo = geometry(*paper_dimensions("A4", None))

    half = int(0.5 * geo.margin * 3.0)

    for cx, cy in ((0.27, 0.27), (1 - 0.27 * geo.margin / geo.W, 0.27), (0.27, 1 - 0.27 * geo.margin / geo.H), (1 - 0.27 * geo.margin / geo.W, 1 - 0.27 * geo.margin / geo.H)):

        px = int((0.27 * geo.margin * 3.0) if cx == 0.27 else a.width - 0.27 * geo.margin * 3.0)

        py = int((0.27 * geo.margin * 3.0) if cy == 0.27 else a.height - 0.27 * geo.margin * 3.0)

        pa = np.asarray(a.crop((px - half, py - half, px + half, py + half)))

        pb = np.asarray(b.crop((px - half, py - half, px + half, py + half)))

        assert pa.min() < 60 and np.array_equal(pa, pb)

        # a cross: ink on the centre row and column

        centre = pa[half, :, 0]

        assert (centre < 128).sum() >= 3





def test_per_ink_files(client, inbox, tmp_path):

    z = riso_zine(client, "two_sheet16")

    folder = tmp_path / "plates"

    body = {"separations": plates(inbox, z, ["fluorescent_pink", "blue"], 16, grey=0.0), "per_ink_files": True, "output_dir": str(folder)}

    r = client.post(f"/v2/zines/{z['id']}/impose", json=body)

    assert r.status_code == 201, r.text

    out = r.json()

    assert len(out["exports"]) == 2 and out["output_pages"] == 4

    names = sorted(p.name for p in folder.glob("*.pdf"))

    assert len(names) == 2 and any("fluorescent_pink" in n for n in names) and any("blue" in n for n in names)

    for e in out["exports"]:

        reader = PdfReader(e["path"])

        assert len(reader.pages) == 2                            # one page per sheet

        ink = "Fluorescent Pink" if "fluorescent_pink" in e["path"] else "Blue"

        assert all(ink in p.extract_text() for p in reader.pages)

        assert "plate" in reader.pages[0].extract_text()

    assert client.post(f"/v2/zines/{z['id']}/impose", json=body).json()["error"]["code"] == "output_exists"

    assert client.post(f"/v2/zines/{z['id']}/impose", json={**body, "overwrite": True}).status_code == 201

    one = {"separations": plates(inbox, z, ["fluorescent_pink", "blue"], 16, grey=0.0), "per_ink_files": True,

           "output_path": str(tmp_path / "x.pdf")}

    assert client.post(f"/v2/zines/{z['id']}/impose", json=one).status_code == 422





def test_tint_40_percent_renders_as_40_percent_grey(client, inbox):

    """A separation page prints a 40 % tint as 40 % grey; imposition must not alter it."""

    from reportlab.pdfgen.canvas import Canvas

    z = riso_zine(client, inks=("blue",))

    w, h = z["finished_size_mm"]["w_mm"] * MM, z["finished_size_mm"]["h_mm"] * MM

    path = inbox / "blue.pdf"

    c = Canvas(str(path), pagesize=(w, h))

    for _ in range(8):

        c.setFillGray(1 - 0.40)                                   # 40 % ink = 60 % grey level

        c.rect(0, 0, w, h, stroke=0, fill=1)

        c.showPage()

    c.save()

    out = client.post(f"/v2/zines/{z['id']}/impose", json={"separations": [{"ink": "blue", "pages_pdf_path": str(path)}], "marks": False}).json()

    img = render(out["export"]["path"], 0, 1.0)

    geo = geometry(*paper_dimensions("A4", None))

    x, y = geo.panel_origin(0, 1)

    px, py = int(x + geo.panel_w / 2), int(geo.H - (y + geo.panel_h / 2))

    value = np.asarray(img)[py, px]

    assert value[0] == value[1] == value[2]

    assert abs(value[0] / 255 - 0.60) < 0.02                      # 40 % ink coverage on paper = 60 % reflectance

    assert abs((1 - value[0] / 255) - 0.40) < 0.02





def test_separation_request_validation(client, inbox):

    z = riso_zine(client)

    sp = plates(inbox, z, ["fluorescent_pink", "blue"], 8)

    post = lambda body: client.post(f"/v2/zines/{z['id']}/impose", json=body)

    assert post({"separations": sp[:1]}).json()["error"]["code"] == "riso_separations_mismatch"

    assert post({"separations": [sp[0], {**sp[1], "ink": "yellow"}]}).json()["error"]["code"] == "riso_separations_mismatch"

    assert post({"separations": [sp[0], sp[0]]}).json()["error"]["code"] == "riso_separations_mismatch"

    assert post({"separations": sp, "pages_pdf_path": sp[0]["pages_pdf_path"]}).status_code == 422

    assert post({"separations": [{"ink": "blue"}]}).status_code == 422

    assert post({"separations": "x"}).status_code == 422

    short = plates(inbox, z, ["blue"], 7, prefix="short-")

    assert post({"separations": [sp[0], short[0]]}).json()["error"]["code"] == "pdf_page_count_mismatch"

    # plate order follows the zine's ink order even when sent reversed

    out = post({"separations": [sp[1], sp[0]]}).json()

    assert "Fluorescent Pink" in PdfReader(out["export"]["path"]).pages[0].extract_text()

    plain = client.post("/v2/zines", json={"title": "x", "format": "mini8", "page_size": "A4", "version": 2}).json()["zine"]

    assert client.post(f"/v2/zines/{plain['id']}/impose", json={"separations": sp}).json()["error"]["code"] == "riso_not_enabled"





def test_reader_separations_are_stamped_per_ink(client, inbox, tmp_path):

    z = riso_zine(client, "reader", inks=("blue", "fluorescent_pink"))

    sp = plates(inbox, z, ["blue", "fluorescent_pink"], 2)

    r = client.post(f"/v2/zines/{z['id']}/impose", json={"separations": sp, "output_dir": str(tmp_path / "rd")})

    assert r.status_code == 201, r.text

    out = r.json()

    assert out["sheets"] == 0 and len(out["exports"]) == 2 and all(e["kind"] == "reader" for e in out["exports"])

    assert [PdfReader(e["path"]).metadata.title for e in out["exports"]] == ["Riso Zine", "Riso Zine"]

