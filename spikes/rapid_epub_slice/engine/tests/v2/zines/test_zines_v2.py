"""S2.3 freeform zine model: migration from v1 slots, validation, layouts, derivative assets."""
import copy
import hashlib
import io
import json
import sqlite3

import pytest
from PIL import Image

from wisp_slice.v2.migrations import migrate
from wisp_slice.v2.zines import layouts as lay

from .conftest import composition_page, insert_v1_zine, new_zine, png_bytes


def upload(client, zid, tmp_path, name="a.png", **kw):
    p = tmp_path / name
    p.write_bytes(png_bytes(**kw))
    return client.post(f"/v2/zines/{zid}/assets", json={"path": str(p)}).json()["asset"]


def v2_zine(client, fmt="mini8", **kw):
    body = {"title": "Free", "format": fmt, "page_size": "A6" if fmt == "reader" else "A4", "version": 2, **kw}
    r = client.post("/v2/zines", json=body)
    assert r.status_code == 201, r.text
    return r.json()["zine"]


def frame(**kw):
    return {"id": kw.pop("id", None) or "f1", "type": "text", "box": {"x": 0.1, "y": 0.1, "w": 0.5, "h": 0.2},
            "delta": {"text": "hello", "runs": []}, **kw}


def put_pages(client, zine, frames, **page):
    pages = copy.deepcopy(zine["pages"])
    pages[1]["frames"] = frames
    pages[1].update(page)
    return client.patch(f"/v2/zines/{zine['id']}", json={"expected_revision": zine["revision"], "pages": pages})


# ---------------------------------------------------------------------------------------------- migration
def old_content_box(W, H):
    """The retired renderer's content area as fractions of the page: margins 8 / 8 (sides), 9 (top), 10 (bottom) per
    cent of the page width, written out here independently of the conversion code."""
    u = W / 100.0
    return {"x": 8 * u / W, "y": 9 * u / H, "w": (W - 16 * u) / W, "h": (H - 19 * u) / H}


def same_box(a, b):
    return a == pytest.approx(b, abs=1e-12)


@pytest.fixture
def v1_zine(client, service, material, png_file):
    """A retired template zine row, as an old database holds it (the API cannot create one any more)."""
    asset = client.post(f"/v2/zines/{new_zine(client, 'mini8')['id']}/assets", json={"path": str(png_file)}).json()["asset"]
    v, g = material["variant"], material["group"]
    pages = [
        {"template": "cover", "frames": [{"type": "cover", "title": "My Zine", "subtitle": "a sub", "sha256": asset["sha256"], "fit": "cover"}]},
        composition_page(v),
        {"template": "context", "frames": [{"type": "group", "group_id": g["id"]}]},
        {"template": "spread_pair", "frames": [{"type": "variant", "variant_id": v["id"], "revision": v["revision"]}]},
        {"template": "context", "frames": [{"type": "group", "group_id": None}]},
        {"template": "text_image", "frames": [
            {"type": "text", "slot": "text_1", "delta": {"text": "Hello world", "runs": [{"start": 0, "end": 5, "bold": True, "size_step": 1}]}},
            {"type": "image", "sha256": asset["sha256"], "fit": "contain"},
            {"type": "text", "slot": "text_2", "delta": {"text": "Bye", "runs": []}}]},
        {"template": "text_image", "frames": [{"type": "text", "slot": "text_1", "delta": {"text": "only text", "runs": []}}]},
        {"template": "text_image", "frames": [{"type": "image", "sha256": asset["sha256"], "fit": "cover"}]},
    ]
    return {"id": insert_v1_zine(service, pages), "revision": 0, "pages": pages}, asset


def test_conversion_boxes_equal_the_old_slot_rectangles(client, service, v1_zine):
    z, asset = v1_zine
    row = service.zines.get_row(z["id"], adopt=False)
    snap = service.zines._snapshot(row)
    W, H = service.zines._page_size_pt(snap, None)
    content = old_content_box(W, H)

    up = client.post(f"/v2/zines/{z['id']}/upgrade", json={"expected_revision": z["revision"]})
    assert up.status_code == 200, up.text
    new = up.json()["zine"]
    assert new["version"] == 2 and new["revision"] == z["revision"] + 1 and new["template_version"] == "speculate-zine-v2"
    pages = new["pages"]
    assert len(pages) == 8 and [p["origin"] for p in pages] == ["cover", "composition", "context", "spread_pair", "context",
                                                                   "text_image", "text_image", "text_image"]
    # composition / context pages: one frame filling exactly the old content area (the old margins)
    for i in (1, 2, 3, 4):
        (f,) = pages[i]["frames"]
        assert same_box(f["box"], content), i
        assert f["type"] == ("composition" if i in (1, 3) else "context")
    assert pages[1]["frames"][0]["variant_id"] == z["pages"][1]["frames"][0]["variant_id"]
    assert pages[4]["frames"][0]["group_id"] == z["pages"][2]["frames"][0]["group_id"]       # facing page's group resolved
    # text_image: boxes equal the slots the old engine laid out (heights match what it reported, to the point)
    full = pages[5]["frames"]
    assert [f["type"] for f in full] == ["text", "image", "text"]
    for f in full:
        assert f["box"]["x"] == pytest.approx(content["x"]) and f["box"]["w"] == pytest.approx(content["w"])
    assert full[0]["box"]["y"] == pytest.approx(content["y"])
    gap = 2.5 * (W / 100.0)
    assert full[1]["box"]["y"] * H == pytest.approx(full[0]["box"]["y"] * H + full[0]["box"]["h"] * H + gap, abs=1e-9)
    assert full[2]["box"]["y"] * H == pytest.approx(full[1]["box"]["y"] * H + full[1]["box"]["h"] * H + gap, abs=1e-9)
    assert full[1]["box"]["h"] == pytest.approx(0.46 * content["h"], abs=1e-12) and full[1]["asset_id"] == asset["sha256"]
    assert full[1]["fit"] == "contain" and full[0]["fit"] == "fixed" and full[0]["size"] == 3.4
    assert full[0]["delta"] == {"text": "Hello world", "runs": [{"start": 0, "end": 5, "bold": True, "size_step": 1}]}
    # one text frame: it takes the whole content height; image alone likewise
    (only,) = pages[6]["frames"]
    assert same_box(only["box"], content)
    (img,) = pages[7]["frames"]
    assert same_box(img["box"], content)
    # cover: image is half the content height at the top
    cover = pages[0]["frames"]
    assert [f["type"] for f in cover] == ["image", "text", "text"]
    assert cover[0]["box"]["x"] == pytest.approx(content["x"]) and cover[0]["box"]["y"] == pytest.approx(content["y"]) and cover[0]["box"]["w"] == pytest.approx(content["w"])
    assert cover[0]["box"]["h"] == pytest.approx(0.5 * content["h"], abs=1e-12)
    # every migrated frame passes the v2 validation again (the PATCH below would 422 otherwise)
    again = client.patch(f"/v2/zines/{z['id']}", json={"expected_revision": new["revision"], "pages": pages})
    assert again.status_code == 200, again.text
    assert again.json()["zine"]["pages"] == pages
    # the v1 pages survive in the row
    assert json.loads(service.db.one("SELECT pages_v1 FROM zine WHERE id=?", (z["id"],))["pages_v1"])[5]["template"] == "text_image"
    assert client.post(f"/v2/zines/{z['id']}/upgrade", json={"expected_revision": again.json()["zine"]["revision"]}).status_code == 409


@pytest.mark.parametrize("fmt,size", [("reader", "A5"), ("reader", "half_letter"), ("mini8", "Letter"), ("two_sheet16", "A3")])
def test_slot_geometry_for_other_page_shapes(client, service, fmt, size):
    zid = insert_v1_zine(service, [{"template": "cover", "frames": [{"type": "cover", "title": "T", "subtitle": "", "sha256": None, "fit": "cover"}]}]
                         + [{"template": "text_image", "frames": []}] * (7 if fmt == "mini8" else 15 if fmt == "two_sheet16" else 1),
                         fmt=fmt, page_size=size)
    row = service.zines.get_row(zid, adopt=False)
    W, H = service.zines._page_size_pt(service.zines._snapshot(row), None)
    new = client.post(f"/v2/zines/{zid}/upgrade", json={"expected_revision": 0}).json()["zine"]
    content = old_content_box(W, H)
    (title,) = new["pages"][0]["frames"]       # no image, no subtitle: the title region starts 18% down the content area
    assert title["box"]["x"] == pytest.approx(content["x"]) and title["box"]["w"] == pytest.approx(content["w"])
    assert title["box"]["y"] == pytest.approx(content["y"] + 0.18 * content["h"], abs=1e-12)


def test_database_migration_converts_existing_v1_rows(tmp_path):
    conn = sqlite3.connect(tmp_path / "m.sqlite", isolation_level=None)
    conn.row_factory = sqlite3.Row
    migrate(conn, upto=4)
    pages = [{"template": "cover", "frames": [{"type": "cover", "title": "T", "subtitle": "", "sha256": None, "fit": "cover"}]}] + \
            [{"template": "text_image", "frames": [{"type": "text", "slot": "text_1", "delta": {"text": "hi", "runs": []}}]}] * 7
    conn.execute("INSERT INTO zine(id,title,format,page_size,theme,pages,created_at,updated_at) VALUES('zin_1','T','mini8','A4','{}',?, 'x','x')",
                 (json.dumps(pages),))
    conn.execute("INSERT INTO zine(id,title,format,page_size,theme,pages,created_at,updated_at) VALUES('zin_bad','T','mini8','A4','{}','not json','x','x')")
    assert migrate(conn) >= 6
    row = conn.execute("SELECT * FROM zine WHERE id='zin_1'").fetchone()
    assert row["version"] == 2 and json.loads(row["pages_v1"]) == pages and json.loads(row["riso"])["enabled"] is False
    new = json.loads(row["pages"])
    assert len(new) == 8 and new[1]["frames"][0]["delta"]["text"] == "hi" and new[0]["frames"][0]["delta"]["runs"][0]["bold"]
    bad = conn.execute("SELECT version, pages FROM zine WHERE id='zin_bad'").fetchone()
    assert bad["version"] == 1 and bad["pages"] == "not json"          # unreadable rows are left alone, not lost


# ---------------------------------------------------------------------------------------------- creation and validation
def test_new_v2_zine_defaults(client):
    z = v2_zine(client)
    assert z["version"] == 2 and len(z["pages"]) == 8 and z["pages"][0]["origin"] == "cover"
    assert z["pages"][1] == {"id": z["pages"][1]["id"], "origin": "blank", "background": {"color": None, "asset_id": None, "fit": "cover"},
                             "frames": [], "guides": {"x": [], "y": []}}
    assert [f["name"] for f in z["pages"][0]["frames"]] == ["Title", "Subtitle"]
    assert z["riso"] == {"enabled": False, "inks": [], "paper": "#F7F3EA"} and z["references"] == []
    assert client.post("/v2/zines", json={"title": "x", "format": "mini8", "page_size": "A4", "version": 3}).status_code == 422
    assert client.post("/v2/zines", json={"title": "x", "format": "mini8", "page_size": "A4", "version": 1}).status_code == 422


def test_frame_validation(client):
    z = v2_zine(client)
    ok = put_pages(client, z, [frame()])
    assert ok.status_code == 200, ok.text
    f = ok.json()["zine"]["pages"][1]["frames"][0]
    assert f["opacity"] == 1 and f["rotation"] == 0 and f["fit"] == "auto" and f["columns"] == 1 and f["group"] is None
    rev = ok.json()["zine"]["revision"]
    z2 = client.get(f"/v2/zines/{z['id']}").json()["zine"]

    def code(frames, **page):
        r = put_pages(client, z2, frames, **page)
        assert r.status_code == 422, r.text
        return r.json()["error"]

    e = code([frame(box={"x": 0.1, "y": 0.1, "w": 0.02, "h": 0.5})])
    assert e["code"] == "invalid_zine_page" and e["details"]["field"] == "box" and e["details"]["page_index"] == 1
    assert e["details"]["frame_index"] == 0 and e["details"]["frame_id"] == "f1"
    code([frame(box={"x": 0.1, "y": 0.1, "w": 0.5, "h": 0.029})])
    code([frame(box={"x": -0.06, "y": 0, "w": 0.5, "h": 0.5})])                      # 6% bleed
    code([frame(box={"x": 0.6, "y": 0, "w": 0.5, "h": 0.5})])                        # reaches 110%
    assert put_pages(client, z2, [frame(box={"x": -0.05, "y": -0.05, "w": 1.1, "h": 1.1})]).status_code == 200
    z2 = client.get(f"/v2/zines/{z['id']}").json()["zine"]
    code([frame(rotation=181)])
    code([frame(opacity=1.5)])
    code([frame(type="video")])
    code([frame(bogus=1)])
    code([frame(columns=3)])
    code([frame(fit="shrink")])
    code([frame(delta={"text": "ab", "runs": [{"start": 0, "end": 9, "bold": True}]})])
    code([frame(color="#fff")])
    code([frame(fill="red")])
    code([frame(id="a"), frame(id="a")])
    code([frame(id="a" * 65)])
    code([frame(id=f"f{i}") for i in range(41)])
    code([frame(size=0)])
    code([frame(min_size=9, max_size=4)])
    code([frame(block={"font": "comic"})])
    code([frame(), {"type": "shape", "kind": "star", "box": {"x": 0, "y": 0, "w": 0.2, "h": 0.2}}])
    code([{"type": "shape", "kind": "line", "box": {"x": 0, "y": 0, "w": 0.5, "h": 0}}])          # a line needs a stroke
    assert put_pages(client, z2, [frame(id=f"f{i}") for i in range(40)]).status_code == 200
    z2 = client.get(f"/v2/zines/{z['id']}").json()["zine"]
    assert put_pages(client, z2, [{"id": "ln", "type": "shape", "kind": "line", "stroke": "#112233", "stroke_w": 1,
                                   "box": {"x": 0.1, "y": 0.5, "w": 0.5, "h": 0}}]).status_code == 200


def test_z_is_renormalised_and_ids_assigned(client):
    z = v2_zine(client)
    frames = [frame(id="a", z=50), frame(id="b", z=-3), frame(id="c", z=50), {k: v for k, v in frame(id="d", z=7).items() if k != "id"}]
    r = put_pages(client, z, frames)
    assert r.status_code == 200, r.text
    got = r.json()["zine"]["pages"][1]["frames"]
    zs = sorted(f["z"] for f in got)
    assert zs == [0, 1, 2, 3] and len({f["id"] for f in got}) == 4
    by = {f["id"]: f["z"] for f in got}
    assert by["b"] == 0 and by["a"] < by["c"] and by[got[3]["id"]] == 1


def test_pages_count_and_page_fields(client):
    z = v2_zine(client)
    r = client.patch(f"/v2/zines/{z['id']}", json={"expected_revision": 0, "pages": z["pages"][:7]})
    assert r.json()["error"]["code"] == "invalid_zine_pages"
    pages = copy.deepcopy(z["pages"])
    pages[2]["guides"] = {"x": [0.5, 0.25, 0.5], "y": [0.3]}
    pages[2]["background"] = {"color": "#EEEEEE", "asset_id": None, "fit": "contain"}
    r = client.patch(f"/v2/zines/{z['id']}", json={"expected_revision": 0, "pages": pages})
    assert r.status_code == 200
    assert r.json()["zine"]["pages"][2]["guides"] == {"x": [0.25, 0.5], "y": [0.3]}
    pages[2]["guides"] = {"x": list(range(60)), "y": []}
    assert client.patch(f"/v2/zines/{z['id']}", json={"expected_revision": 1, "pages": pages}).status_code == 422
    pages[2]["guides"] = {}
    pages[2]["background"] = {"asset_id": "f" * 64}
    assert client.patch(f"/v2/zines/{z['id']}", json={"expected_revision": 1, "pages": pages}).json()["error"]["code"] == "asset_not_found"
    pages[3]["id"] = pages[2]["id"]
    assert client.patch(f"/v2/zines/{z['id']}", json={"expected_revision": 1, "pages": pages}).status_code == 422
    assert client.patch(f"/v2/zines/{z['id']}", json={"expected_revision": 1, "version": 1}).status_code == 422
    assert client.patch(f"/v2/zines/{z['id']}", json={"expected_revision": 1, "guides": {}}).status_code == 422


def test_references_assets_and_composition_frames(client, material, tmp_path):
    z = v2_zine(client)
    asset = upload(client, z["id"], tmp_path)
    v, g = material["variant"], material["group"]
    frames = [
        {"id": "img", "type": "image", "box": {"x": 0.1, "y": 0.1, "w": 0.4, "h": 0.4}, "asset_id": asset["sha256"], "fit": "crop",
         "crop": {"x": 0.1, "y": 0.1, "w": 0.5, "h": 0.5}, "focal": {"x": 0.2, "y": 0.8}, "filter": "duotone:blue,fluorescent_pink",
         "radius": 4, "stroke": "#000000", "stroke_w": 1},
        {"id": "comp", "type": "composition", "box": {"x": 0.1, "y": 0.55, "w": 0.8, "h": 0.3}, "variant_id": v["id"], "show_marks": False,
         "effects": {"preset": "riso", "marks": {"fill": "#FFE800"}}},
        {"id": "ctx", "type": "context", "box": {"x": 0.1, "y": 0.9, "w": 0.8, "h": 0.08}, "group_id": g["id"], "limit": 2},
    ]
    z = client.get(f"/v2/zines/{z['id']}").json()["zine"]
    r = put_pages(client, z, frames)
    assert r.status_code == 200, r.text
    got = r.json()["zine"]
    comp = next(f for f in got["pages"][1]["frames"] if f["id"] == "comp")
    assert comp["revision"] == v["revision"] and comp["page"] == 0 and comp["show_marks"] is False
    kinds = {(x["kind"], x["id"]) for x in got["references"]}
    assert ("variant", v["id"]) in kinds and ("group", g["id"]) in kinds and ("asset", asset["sha256"]) in kinds
    # errors
    bad_crop = copy.deepcopy(frames)
    bad_crop[0]["crop"] = {"x": 0.8, "y": 0, "w": 0.5, "h": 0.5}
    z = client.get(f"/v2/zines/{z['id']}").json()["zine"]
    assert put_pages(client, z, bad_crop).status_code == 422
    no_crop = copy.deepcopy(frames)
    no_crop[0].pop("crop")
    assert put_pages(client, z, no_crop).status_code == 422
    for key, value in (("filter", "sepia"), ("filter", "riso:nope"), ("asset_id", "g" * 64), ("asset_id", "e" * 64)):
        broken = copy.deepcopy(frames)
        broken[0][key] = value
        assert put_pages(client, z, broken).status_code == 422, (key, value)
    broken = copy.deepcopy(frames)
    broken[1]["variant_id"] = "var_missing"
    assert put_pages(client, z, broken).json()["error"]["code"] == "variant_not_found"
    broken[1]["variant_id"], broken[1]["revision"] = v["id"], 99
    assert put_pages(client, z, broken).status_code == 422
    broken = copy.deepcopy(frames)
    broken[2]["group_id"] = "grp_missing"
    assert put_pages(client, z, broken).json()["error"]["code"] == "group_not_found"
    # placeholders (no content yet) are fine
    assert put_pages(client, z, [{"id": "c", "type": "composition", "box": {"x": 0, "y": 0, "w": 0.5, "h": 0.5}},
                                 {"id": "x", "type": "context", "box": {"x": 0, "y": 0.5, "w": 0.5, "h": 0.5}},
                                 {"id": "i", "type": "image", "box": {"x": 0.5, "y": 0.5, "w": 0.5, "h": 0.5}}]).status_code == 200


# ---------------------------------------------------------------------------------------------- layouts
def test_layouts_endpoint(client):
    out = client.get("/v2/zines/layouts", params={"width_mm": 105, "height_mm": 148}).json()
    assert out["model"] == "speculate-zine-v2" and out["page"] == {"w_mm": 105.0, "h_mm": 148.0}
    by = {l["id"]: l for l in out["layouts"]}
    assert set(by) == {"blank", "cover", "text", "text_image", "image_full", "composition", "paragraph_group", "context"}
    # R9: "context" is a composition with its linked Context frame beside it; the paragraph group is its own layout
    assert [f["type"] for f in by["context"]["frames"]] == ["composition", "comp_context"]
    comp, ctx = by["context"]["frames"]
    assert ctx["composition_id"] == comp["id"] and ctx["grouping"] == "sentence" and ctx["align"] is True
    assert comp["box"]["x"] + comp["box"]["w"] <= ctx["box"]["x"] + 1e-9 and comp["box"]["y"] == ctx["box"]["y"]
    assert ctx["size"] == comp["size"]          # a Context starts in its composition's text size
    assert [f["type"] for f in by["paragraph_group"]["frames"]] == ["context"]
    assert by["context"]["params"] == ["variant_id", "revision", "page"]
    assert by["blank"]["frames"] == [] and [f["type"] for f in by["text_image"]["frames"]] == ["text", "image", "text"]
    u = 105 / 100
    assert by["text"]["frames"][0]["box"]["x"] == pytest.approx(0.08) and by["text"]["frames"][0]["box"]["w"] == pytest.approx(0.84)
    assert by["text"]["frames"][0]["box"]["y"] == pytest.approx(9 * u / 148) and by["text"]["frames"][0]["box"]["h"] == pytest.approx((148 - 19 * u) / 148)
    assert by["cover"]["params"] == ["title", "subtitle", "asset_id"]
    assert client.get("/v2/zines/layouts", params={"width_mm": 5, "height_mm": 148}).status_code == 422
    wide = client.get("/v2/zines/layouts", params={"width_mm": 297, "height_mm": 210}).json()["layouts"]
    assert next(l for l in wide if l["id"] == "text")["frames"][0]["box"]["h"] < by["text"]["frames"][0]["box"]["h"]


def test_add_page_layouts(client, service, tmp_path, material):
    r = client.post("/v2/zines", json={"title": "R", "format": "reader", "page_size": "A6", "version": 2})
    z = r.json()["zine"]
    assert len(z["pages"]) == 2
    add = lambda rev, **b: client.post(f"/v2/zines/{z['id']}/pages", json={"expected_revision": rev, **b})
    r = add(0, layout="text_image")
    assert r.status_code == 200, r.text
    got = r.json()["zine"]
    assert len(got["pages"]) == 3 and got["pages"][2]["origin"] == "text_image" and got["revision"] == 1
    assert [f["type"] for f in got["pages"][2]["frames"]] == ["text", "image", "text"] and [f["z"] for f in got["pages"][2]["frames"]] == [0, 1, 2]
    r = add(1, layout="composition", index=0, params={"variant_id": material["variant"]["id"]})
    assert r.json()["zine"]["pages"][0]["origin"] == "composition" and r.json()["zine"]["pages"][0]["frames"][0]["revision"] == material["variant"]["revision"]
    r = add(2, layout="cover", params={"title": "Hello", "subtitle": "There"})
    cover = r.json()["zine"]["pages"][-1]["frames"]
    assert [f["delta"]["text"] for f in cover] == ["Hello", "There"]
    assert add(3, layout="nope").status_code == 422
    assert add(3, layout="blank", index=99).status_code == 422
    assert add(0, layout="blank").json()["error"]["code"] == "stale_revision"
    # fixed-size formats replace instead of insert
    m = v2_zine(client)
    r = client.post(f"/v2/zines/{m['id']}/pages", json={"expected_revision": 0, "layout": "text"})
    assert r.status_code == 422
    r = client.post(f"/v2/zines/{m['id']}/pages", json={"expected_revision": 0, "layout": "text", "index": 3})
    got = r.json()["zine"]
    assert len(got["pages"]) == 8 and got["pages"][3]["origin"] == "text"
    assert client.post(f"/v2/zines/{m['id']}/pages", json={"expected_revision": 1, "layout": "text", "index": 3, "replace": False}).status_code == 422
    old = insert_v1_zine(service, "not json")            # an unconvertible leftover template zine
    assert client.post(f"/v2/zines/{old}/pages", json={"expected_revision": 0, "layout": "text", "index": 1}).json()["error"]["code"] == "zine_model_v1"


# ---------------------------------------------------------------------------------------------- derivative assets
def gradient_png(path, size=(120, 80)):
    im = Image.new("RGB", size)
    px = im.load()
    for x in range(size[0]):
        for y in range(size[1]):
            v = round(255 * x / (size[0] - 1))
            px[x, y] = (v, v, v)
    im.save(path)


@pytest.fixture
def gradient(client, tmp_path):
    z = v2_zine(client)
    p = tmp_path / "grad.png"
    gradient_png(p)
    return z, client.post(f"/v2/zines/{z['id']}/assets", json={"path": str(p)}).json()["asset"]


def fetch(client, sha, **params):
    r = client.get(f"/v2/zines/assets/{sha}", params=params)
    assert r.status_code == 200, r.text
    return r, Image.open(io.BytesIO(r.content))


def test_filters_are_cached_derivative_assets(client, service, gradient):
    z, a = gradient
    sha = a["sha256"]
    r, im = fetch(client, sha)
    assert r.headers["x-derivative"] == "none" and r.content == open(a["path"], "rb").read()
    r, im = fetch(client, sha, filter="mono")
    assert r.headers["x-derivative"] == "created" and im.mode == "L" and im.size == (120, 80)
    assert im.getpixel((0, 0)) == 0 and im.getpixel((119, 0)) == 255
    r2, _ = fetch(client, sha, filter="mono")
    assert r2.headers["x-derivative"] == "cached" and r2.content == r.content
    derived = list((service.root / "assets" / "derived").glob(f"{sha}-*.png"))
    assert len(derived) == 1
    # riso: alpha is the ink density, colour is the ink's
    r, im = fetch(client, sha, filter="riso:blue")
    assert im.mode == "RGBA"
    dark, light = im.getpixel((0, 0)), im.getpixel((119, 0))
    assert dark[:3] == (0x00, 0x78, 0xBF) and dark[3] == 255 and light[3] == 0
    mid = im.getpixel((60, 0))
    assert 100 < mid[3] < 155
    # duotone: shadows are the first ink, highlights the second
    r, im = fetch(client, sha, filter="duotone:blue,fluorescent_pink")
    assert im.mode == "RGB" and im.getpixel((0, 0)) == (0x00, 0x78, 0xBF) and im.getpixel((119, 0)) == (0xFF, 0x48, 0xB0)
    # deterministic: same bytes after the cache is wiped
    before = r.content
    for f in (service.root / "assets" / "derived").glob("*.png"):
        f.unlink()
    r, _ = fetch(client, sha, filter="duotone:blue,fluorescent_pink")
    assert r.headers["x-derivative"] == "created" and r.content == before


def test_filter_and_separation_parameter_errors(client, gradient):
    z, a = gradient
    sha = a["sha256"]
    get = lambda **p: client.get(f"/v2/zines/assets/{sha}", params=p)
    assert get(filter="sepia").status_code == 422
    assert get(filter="riso:nope").json()["error"]["code"] == "invalid_riso"
    assert get(filter="duotone:blue").status_code == 422
    assert get(filter="mono", separate="blue").status_code == 422
    assert get(separate="nope").status_code == 422
    assert get(separate="blue", mode="stipple").status_code == 422
    assert get(separate="blue", mode="duotone").status_code == 422                         # needs inks=a,b
    assert get(separate="blue", mode="duotone", inks="red,yellow").status_code == 422     # separate must be in inks
    assert get(separate="blue", cell=2).status_code == 422
    assert get(filter="mono", max_edge=10).status_code == 422
    assert client.get("/v2/zines/assets/" + "0" * 64).status_code == 404
    assert client.get("/v2/zines/assets/short").status_code == 422
    r = get(filter="mono", max_edge=64)
    assert Image.open(io.BytesIO(r.content)).size == (64, 43)


def test_alpha_images_are_flattened_on_white(client, tmp_path):
    z = v2_zine(client)
    p = tmp_path / "alpha.png"
    Image.new("RGBA", (20, 20), (0, 0, 0, 0)).save(p)
    a = client.post(f"/v2/zines/{z['id']}/assets", json={"path": str(p)}).json()["asset"]
    _, im = fetch(client, a["sha256"], filter="mono")
    assert im.getpixel((5, 5)) == 255


def test_leftover_v1_rows_are_converted_on_read_and_never_crash(client, service):
    pages = [{"template": "cover", "frames": [{"type": "cover", "title": "T", "subtitle": "", "sha256": None, "fit": "cover"}]}] + \
            [{"template": "text_image", "frames": [{"type": "text", "slot": "text_1", "delta": {"text": "hi", "runs": []}}]}] * 7
    readable = insert_v1_zine(service, pages, title="Readable")
    broken = insert_v1_zine(service, "not json", title="Broken")
    listed = {z["id"]: z for z in client.get("/v2/zines").json()["zines"]}
    assert listed[readable]["version"] == 2 and listed[readable]["page_count"] == 8
    assert listed[broken]["version"] == 1 and listed[broken]["page_count"] == 0
    got = client.get(f"/v2/zines/{readable}").json()["zine"]
    assert got["version"] == 2 and got["revision"] == 0 and got["pages"][1]["frames"][0]["delta"]["text"] == "hi"
    assert json.loads(service.db.one("SELECT pages_v1 FROM zine WHERE id=?", (readable,))["pages_v1"]) == pages
    again = client.get(f"/v2/zines/{broken}")
    assert again.status_code == 200 and again.json()["zine"]["pages"] == [] and again.json()["zine"]["references"] == []
    # an unconvertible one is read-only: edits, layouts and imposition say why instead of crashing
    for call in (lambda: client.patch(f"/v2/zines/{broken}", json={"expected_revision": 0, "title": "x"}),
                 lambda: client.post(f"/v2/zines/{broken}/pages", json={"expected_revision": 0, "layout": "text", "index": 1}),
                 lambda: client.post(f"/v2/zines/{broken}/impose", json={"pages_pdf_path": str(service.root / "inbox" / "x.pdf")})):
        r = call()
        assert r.status_code == 409 and r.json()["error"]["code"] == "zine_model_v1"
    assert client.delete(f"/v2/zines/{broken}").status_code == 200
    # the converted one can be edited and printed
    assert client.patch(f"/v2/zines/{readable}", json={"expected_revision": 0, "title": "Edited"}).status_code == 200


# ------------------------------------------------------------------------------------ release polish R7: free sizes
def test_any_text_size_from_one_to_999_pt_is_stored_exactly(client):
    z = v2_zine(client, "reader")
    pt = lambda p: p * 2540 / (72 * 105)            # A6 is 105 mm wide: u per point
    sizes = [pt(1), pt(2.5), pt(7.35), pt(999)]
    frames = [frame(id=f"f{i}", size=s, fit="fixed") for i, s in enumerate(sizes)]
    r = put_pages(client, z, frames)
    assert r.status_code == 200, r.text
    got = [f["size"] for f in r.json()["zine"]["pages"][1]["frames"]]
    assert got == sizes
    z = r.json()["zine"]
    assert put_pages(client, z, [frame(size=0)]).status_code == 422
    assert put_pages(client, z, [frame(size=5000)]).status_code == 422


def test_a_word_size_is_an_exact_multiple_and_survives_a_round_trip(client):
    z = v2_zine(client, "reader")
    runs = [{"start": 0, "end": 3, "size_mult": 1.1667}, {"start": 3, "end": 5, "size_mult": 0.0833}]
    r = put_pages(client, z, [frame(delta={"text": "hello", "runs": runs})])
    assert r.status_code == 200, r.text
    assert r.json()["zine"]["pages"][1]["frames"][0]["delta"]["runs"] == runs
    z = r.json()["zine"]
    for bad in (0, -1, 500, "big", True):
        r = put_pages(client, z, [frame(delta={"text": "hello", "runs": [{"start": 0, "end": 2, "size_mult": bad}]})])
        assert r.status_code == 422, bad


def test_composition_metadata_flags_default_off_and_are_saved(client):
    z = v2_zine(client, "reader")
    comp = {"id": "c1", "type": "composition", "box": {"x": 0.1, "y": 0.1, "w": 0.5, "h": 0.4}, "variant_id": None}
    r = put_pages(client, z, [comp])
    assert r.status_code == 200, r.text
    f = r.json()["zine"]["pages"][1]["frames"][0]
    assert f["show_author"] is False and f["show_source"] is False and f["show_title"] is True
    z = r.json()["zine"]
    r = put_pages(client, z, [{**comp, "show_author": True, "show_source": True, "show_title": False}])
    f = r.json()["zine"]["pages"][1]["frames"][0]
    assert (f["show_author"], f["show_source"], f["show_title"]) == (True, True, False)
    z = r.json()["zine"]
    assert put_pages(client, z, [{**comp, "show_author": "yes"}]).status_code == 422


def test_context_frame_linked_to_a_composition(client):
    """R7: a Context frame names the composition frame it describes; a composition can show its context."""
    z = v2_zine(client)
    box = {"x": 0.1, "y": 0.1, "w": 0.4, "h": 0.5}
    comp = {"id": "c1", "type": "composition", "box": box, "shows": "context", "context_view": "passages"}
    ctx = {"id": "x1", "type": "comp_context", "box": {"x": 0.55, "y": 0.1, "w": 0.35, "h": 0.5},
           "composition_id": "c1", "view": "sentences", "align": False}
    ok = put_pages(client, z, [comp, ctx])
    assert ok.status_code == 200, ok.text
    frames = ok.json()["zine"]["pages"][1]["frames"]
    c = next(f for f in frames if f["id"] == "c1")
    x = next(f for f in frames if f["id"] == "x1")
    assert c["shows"] == "context" and c["context_view"] == "passages"
    assert x["composition_id"] == "c1" and x["view"] == "sentences" and x["align"] is False
    assert x["fit"] == "fixed" and x["size"] == 2.9          # a Context frame fills its own text options

    # zines saved before the switch keep working: the defaults are filled in
    z2 = client.get(f"/v2/zines/{z['id']}").json()["zine"]
    old = put_pages(client, z2, [{"id": "c0", "type": "composition", "box": box},
                                 {"id": "x0", "type": "comp_context", "box": {"x": 0.55, "y": 0.1, "w": 0.35, "h": 0.5}}])
    assert old.status_code == 200, old.text
    got = old.json()["zine"]["pages"][1]["frames"]
    assert got[0]["shows"] == "composition" and got[0]["context_view"] == "replaced"
    assert got[1]["composition_id"] is None and got[1]["view"] == "replaced" and got[1]["align"] is True

    z3 = client.get(f"/v2/zines/{z['id']}").json()["zine"]
    for bad in ({"id": "b", "type": "comp_context", "box": box, "view": "map"},
                {"id": "b", "type": "comp_context", "box": box, "composition_id": 7},
                {"id": "b", "type": "comp_context", "box": box, "align": "yes"},
                {"id": "b", "type": "comp_context", "box": box, "group_id": "g"},      # that is the paragraph-group frame
                {"id": "b", "type": "composition", "box": box, "shows": "both"}):
        r = put_pages(client, z3, [bad])
        assert r.status_code == 422, bad


def test_a_composition_keeps_its_metadata_switches_and_its_context_switch_together(client):
    """Both R7 additions live on one frame: show_author/show_source and shows/context_view round-trip side by side."""
    z = v2_zine(client, "reader")
    comp = {"id": "c1", "type": "composition", "box": {"x": 0.1, "y": 0.1, "w": 0.5, "h": 0.4}, "variant_id": None,
            "show_author": True, "show_source": True, "show_title": False, "replaced_words": True,
            "shows": "context", "context_view": "passages"}
    r = put_pages(client, z, [comp])
    assert r.status_code == 200, r.text
    f = r.json()["zine"]["pages"][1]["frames"][0]
    assert (f["show_author"], f["show_source"], f["show_title"], f["replaced_words"]) == (True, True, False, True)
    assert (f["shows"], f["context_view"]) == ("context", "passages")
    # a frame saved before either existed reads back with both sets of defaults
    z = client.get(f"/v2/zines/{z['id']}").json()["zine"]
    old = {"id": "c2", "type": "composition", "box": comp["box"], "variant_id": None}
    f = put_pages(client, z, [old]).json()["zine"]["pages"][1]["frames"][0]
    assert (f["show_author"], f["show_source"], f["show_title"]) == (False, False, True)
    assert (f["shows"], f["context_view"]) == ("composition", "replaced")


def test_context_frame_display_options(client):
    """R9: grouping, part switches and part styles of a Context frame round-trip; old frames get the defaults."""
    z = v2_zine(client)
    box = {"x": 0.55, "y": 0.1, "w": 0.35, "h": 0.5}
    old = put_pages(client, z, [{"id": "x0", "type": "comp_context", "box": box}])
    assert old.status_code == 200, old.text
    f = old.json()["zine"]["pages"][1]["frames"][0]
    assert f["grouping"] == "sentence" and f["show_number"] == "auto"
    assert (f["show_original"], f["strike_original"], f["show_arrow"], f["show_replacement"]) == (True, False, False, False)
    assert (f["show_source"], f["show_label"], f["show_meta"]) == (False, False, True)
    assert f["part_styles"] == {}
    z = client.get(f"/v2/zines/{z['id']}").json()["zine"]
    new = {"id": "x1", "type": "comp_context", "box": box, "grouping": "paragraph", "show_number": True, "show_original": False,
           "strike_original": True, "show_arrow": True, "show_replacement": True, "show_source": True, "show_label": True,
           "show_meta": False, "part_styles": {"number": {"border_w": 0.1, "border_style": "dashed", "radius": 0.2, "padding": 0.3,
                                                          "color": "#ff0000", "bg": "#ffffff", "shadow": True}}}
    r = put_pages(client, z, [new])
    assert r.status_code == 200, r.text
    g = r.json()["zine"]["pages"][1]["frames"][0]
    assert g["grouping"] == "paragraph" and g["show_number"] is True and g["part_styles"]["number"]["border_style"] == "dashed"
    z = client.get(f"/v2/zines/{z['id']}").json()["zine"]
    for bad in ({"grouping": "page"}, {"show_number": "yes"}, {"show_arrow": 1}, {"part_styles": {"bogus": {}}},
                {"part_styles": {"number": {"border_style": "wavy"}}}, {"part_styles": {"number": {"nope": 1}}},
                {"part_styles": {"number": {"radius": -1}}}, {"part_styles": []}):
        assert put_pages(client, z, [{"id": "b", "type": "comp_context", "box": box, **bad}]).status_code == 422, bad


def test_a_composition_showing_its_context_keeps_its_part_switches(client):
    """R9 polish: `context_display` on a composition frame round-trips; bad values and unknown keys are refused."""
    z = v2_zine(client)
    box = {"x": 0.1, "y": 0.1, "w": 0.4, "h": 0.5}
    shown = {"show_arrow": True, "show_replacement": True, "show_number": "auto", "strike_original": False}
    ok = put_pages(client, z, [{"id": "c1", "type": "composition", "box": box, "shows": "context", "context_display": shown},
                               {"id": "c2", "type": "composition", "box": box}])
    assert ok.status_code == 200, ok.text
    z2 = client.get(f"/v2/zines/{z['id']}").json()["zine"]
    frames = z2["pages"][1]["frames"]
    assert next(f for f in frames if f["id"] == "c1")["context_display"] == shown
    assert "context_display" not in next(f for f in frames if f["id"] == "c2")   # older frames round-trip unchanged
    for bad in ({"show_arrow": "yes"}, {"show_number": "maybe"}, {"colour": True}, {"part_styles": {}}, ["show_arrow"]):
        r = put_pages(client, z2, [{"id": "b", "type": "composition", "box": box, "context_display": bad}])
        assert r.status_code == 422, bad
    # a Context frame still refuses the same bad show_number
    assert put_pages(client, z2, [{"id": "b", "type": "comp_context", "box": box, "show_number": "maybe"}]).status_code == 422


def test_placed_compositions_match_compose(client, service, material):
    """R10: a composition enters a zine at the latest revision with no look of its own (no effects, no engine colour)."""
    z = client.post("/v2/zines", json={"title": "R", "format": "reader", "page_size": "A6", "version": 2}).json()["zine"]
    vid, latest = material["variant"]["id"], client.get(f"/v2/variants/{material['variant']['id']}").json()["variant"]["revision"]
    rev = z["revision"]
    for layout, params in (("composition", {"variant_id": vid}), ("context", {"variant_id": vid}),
                           ("paragraph_group", {"variant_id": vid})):
        r = client.post(f"/v2/zines/{z['id']}/pages", json={"expected_revision": rev, "layout": layout, "params": params})
        assert r.status_code == 200, r.text
        zine = r.json()["zine"]
        rev = zine["revision"]
        frames = zine["pages"][-1]["frames"]
        assert frames
        for f in frames:
            assert f["block"] == {} and f["effects"] == {}, (layout, f["type"])
            if f["type"] == "composition":
                assert f["revision"] == latest and f["variant_id"] == vid
    # "Composition and context": the Context frame follows the composition frame on its page
    comp, ctx = zine_context = [f for f in client.get(f"/v2/zines/{z['id']}").json()["zine"]["pages"][-2]["frames"]]
    assert ctx["type"] == "comp_context" and ctx["composition_id"] == comp["id"]


def test_context_frame_passage_limit_is_kept_changed_and_cleared(client, material):
    """"Show the first N passages" (Fit text's way out of a group that cannot fit) is the frame's `limit`."""
    g = material["group"]
    z = v2_zine(client)
    box = {"x": 0.1, "y": 0.1, "w": 0.8, "h": 0.8}
    ctx = {"id": "ctx", "type": "context", "box": box, "group_id": g["id"], "limit": 3, "size": 2.1, "fit": "fixed"}
    z = client.get(f"/v2/zines/{z['id']}").json()["zine"]
    r = put_pages(client, z, [ctx])
    assert r.status_code == 200, r.text
    kept = next(f for f in r.json()["zine"]["pages"][1]["frames"] if f["id"] == "ctx")
    assert kept["limit"] == 3 and kept["size"] == 2.1
    z = r.json()["zine"]
    assert put_pages(client, z, [{**ctx, "limit": 1}]).json()["zine"]["pages"][1]["frames"][0]["limit"] == 1
    z = client.get(f"/v2/zines/{z['id']}").json()["zine"]
    cleared = put_pages(client, z, [{**ctx, "limit": None}])
    assert cleared.json()["zine"]["pages"][1]["frames"][0]["limit"] is None
    z = client.get(f"/v2/zines/{z['id']}").json()["zine"]
    for bad in (0, -1, 201, 2.5, "3"):
        assert put_pages(client, z, [{**ctx, "limit": bad}]).status_code == 422, bad
