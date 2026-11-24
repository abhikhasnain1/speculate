import hashlib
import time

import pytest

from .conftest import new_zine, png_bytes


def test_create_defaults_and_get(client):
    z = new_zine(client, "mini8")
    assert z["revision"] == 0 and z["page_count"] == 8 and z["version"] == 2 and z["pages"][0]["origin"] == "cover"
    assert z["theme"]["mark_theme"] == "underline" and z["finished_size_mm"]["w_mm"] > 60
    assert client.get(f"/v2/zines/{z['id']}").json()["zine"]["id"] == z["id"]
    assert new_zine(client, "two_sheet16")["page_count"] == 16
    assert new_zine(client, "reader")["page_count"] == 2


def test_create_validation(client):
    ok = {"title": "T", "format": "mini8", "page_size": "A4"}
    assert client.post("/v2/zines", json={**ok, "format": "poster"}).status_code == 422
    assert client.post("/v2/zines", json={**ok, "page_size": "A5"}).status_code == 422          # A5 is a reader size
    assert client.post("/v2/zines", json={**ok, "page_size": "custom"}).status_code == 422
    assert client.post("/v2/zines", json={**ok, "page_size": "custom", "custom_mm": {"w_mm": 5, "h_mm": 99}}).status_code == 422
    assert client.post("/v2/zines", json={**ok, "title": " "}).status_code == 422
    assert client.post("/v2/zines", json={**ok, "bogus": 1}).status_code == 422
    assert client.post("/v2/zines", json={**ok, "theme": {"mark_theme": "neon"}}).status_code == 422
    r = client.post("/v2/zines", json={**ok, "pages": []})
    assert r.json()["error"]["code"] == "invalid_zine_pages"
    assert client.post("/v2/zines", json={"title": "R", "format": "reader", "page_size": "HALF_LETTER"}).status_code == 201
    r = client.post("/v2/zines", json={"title": "C", "format": "reader", "page_size": "custom", "custom_mm": {"w_mm": 100, "h_mm": 160}})
    assert r.status_code == 201 and r.json()["zine"]["finished_size_mm"] == {"w_mm": 100.0, "h_mm": 160.0}
    many = new_zine(client, "reader")["pages"][:1] * 65
    assert client.post("/v2/zines", json={"title": "R", "format": "reader", "page_size": "A6", "pages": many}).status_code == 422


def test_revision_conflicts_and_patch(client):
    z = new_zine(client, "mini8")
    r = client.patch(f"/v2/zines/{z['id']}", json={"expected_revision": 0, "title": "New", "description": "d"})
    assert r.status_code == 200 and r.json()["zine"]["revision"] == 1 and r.json()["zine"]["title"] == "New"
    stale = client.patch(f"/v2/zines/{z['id']}", json={"expected_revision": 0, "title": "Other"})
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "stale_revision"
    assert stale.json()["error"]["details"]["current_revision"] == 1
    assert client.patch(f"/v2/zines/{z['id']}", json={"title": "x"}).status_code == 422
    r = client.patch(f"/v2/zines/{z['id']}", json={"expected_revision": 1, "theme": {"mark_theme": "block"}})
    assert r.json()["zine"]["theme"]["mark_theme"] == "block" and r.json()["zine"]["theme"]["passage_theme"] == "hover_all"
    # changing format needs a matching page count
    bad = client.patch(f"/v2/zines/{z['id']}", json={"expected_revision": 2, "format": "two_sheet16", "page_size": "A4"})
    assert bad.json()["error"]["code"] == "invalid_zine_pages"
    assert client.get(f"/v2/zines/{z['id']}").json()["zine"]["revision"] == 2


def test_list_search_trash_restore(client):
    a, b = new_zine(client, "mini8", title="Alpha"), new_zine(client, "mini8", title="Beta")
    time.sleep(0.01)  # updated_at has millisecond resolution: without a gap the edit can tie with Beta's creation
    client.patch(f"/v2/zines/{a['id']}", json={"expected_revision": 0, "description": "harbour notes"})
    listed = client.get("/v2/zines").json()["zines"]
    assert [z["id"] for z in listed] == [a["id"], b["id"]] and "pages" not in listed[0]       # most recently edited first
    assert [z["id"] for z in client.get("/v2/zines", params={"q": "harbour"}).json()["zines"]] == [a["id"]]
    assert client.delete(f"/v2/zines/{a['id']}").status_code == 200
    assert client.get(f"/v2/zines/{a['id']}").status_code == 404
    assert any(i["kind"] == "zine" and i["id"] == a["id"] for i in client.get("/v2/trash").json()["items"])
    assert client.patch(f"/v2/zines/{a['id']}", json={"expected_revision": 1, "title": "x"}).status_code == 404
    assert client.post(f"/v2/trash/zine/{a['id']}/restore").json()["restored"] is True
    assert client.get(f"/v2/zines/{a['id']}").json()["zine"]["title"] == "Alpha"


def test_assets(client, tmp_path, png_file):
    z = new_zine(client, "mini8")
    r = client.post(f"/v2/zines/{z['id']}/assets", json={"path": str(png_file)})
    a = r.json()["asset"]
    assert r.status_code == 201 and a["sha256"] == hashlib.sha256(png_file.read_bytes()).hexdigest() and (a["width"], a["height"]) == (64, 48)
    from pathlib import Path
    assert Path(a["path"]).name == a["sha256"] + ".png" and Path(a["path"]).parent.name == "assets"
    assert client.post(f"/v2/zines/{z['id']}/assets", json={"path": str(png_file)}).json()["asset"]["sha256"] == a["sha256"]
    txt = tmp_path / "x.png"
    txt.write_text("not an image")
    assert client.post(f"/v2/zines/{z['id']}/assets", json={"path": str(txt)}).json()["error"]["code"] == "asset_unsupported_type"
    fake = tmp_path / "y.png"
    fake.write_bytes(png_bytes()[:40])
    assert client.post(f"/v2/zines/{z['id']}/assets", json={"path": str(fake)}).json()["error"]["code"] == "asset_corrupt"
    assert client.post(f"/v2/zines/{z['id']}/assets", json={"path": str(tmp_path / "none.png")}).status_code == 422
    assert client.post(f"/v2/zines/{z['id']}/assets", json={"path": "rel.png"}).status_code == 422
    assert client.post("/v2/zines/zine_nope/assets", json={"path": str(png_file)}).status_code == 404
    from PIL import Image
    jpg = tmp_path / "p.jpg"
    Image.new("RGB", (30, 20), (200, 10, 10)).save(jpg)
    ja = client.post(f"/v2/zines/{z['id']}/assets", json={"path": str(jpg)}).json()["asset"]
    assert ja["ext"] == "jpg"


def test_assets_webp_converted_to_png(client, tmp_path):
    from pathlib import Path
    from PIL import Image
    z = new_zine(client, "mini8")
    webp = tmp_path / "w.webp"
    Image.new("RGBA", (40, 30), (10, 200, 10, 128)).save(webp, format="WEBP")
    r = client.post(f"/v2/zines/{z['id']}/assets", json={"path": str(webp)})
    a = r.json()["asset"]
    assert r.status_code == 201 and a["ext"] == "png" and (a["width"], a["height"]) == (40, 30)
    stored = Path(a["path"])
    assert stored.name == a["sha256"] + ".png" and stored.read_bytes().startswith(b"\x89PNG")
    assert hashlib.sha256(stored.read_bytes()).hexdigest() == a["sha256"] and a["bytes"] == stored.stat().st_size
    with Image.open(stored) as img:
        assert img.format == "PNG" and img.mode == "RGBA" and img.size == (40, 30)
    again = client.post(f"/v2/zines/{z['id']}/assets", json={"path": str(webp)}).json()["asset"]
    assert again["sha256"] == a["sha256"]
    # a file named .png whose bytes are WebP is still accepted: the content decides
    sneaky = tmp_path / "s.png"
    sneaky.write_bytes(webp.read_bytes())
    assert client.post(f"/v2/zines/{z['id']}/assets", json={"path": str(sneaky)}).json()["asset"]["ext"] == "png"
    broken = tmp_path / "b.webp"
    broken.write_bytes(webp.read_bytes()[:30])
    assert client.post(f"/v2/zines/{z['id']}/assets", json={"path": str(broken)}).json()["error"]["code"] == "asset_corrupt"


def test_assets_gif_first_frame_converted_to_png(client, tmp_path):
    from pathlib import Path
    from PIL import Image
    z = new_zine(client, "mini8")
    gif = tmp_path / "g.gif"
    first = Image.new("RGB", (32, 24), (220, 0, 0))
    second = Image.new("RGB", (32, 24), (0, 0, 220))
    first.save(gif, format="GIF", save_all=True, append_images=[second], duration=100, loop=0)
    r = client.post(f"/v2/zines/{z['id']}/assets", json={"path": str(gif)})
    a = r.json()["asset"]
    assert r.status_code == 201 and a["ext"] == "png" and (a["width"], a["height"]) == (32, 24)
    with Image.open(Path(a["path"])) as img:
        assert img.format == "PNG" and not getattr(img, "is_animated", False)
        red, _green, blue = img.convert("RGB").getpixel((5, 5))
        assert red > 150 and blue < 80          # the first (red) frame, not the second


def test_template_version_1_zines_are_retired(client):
    ok = {"title": "T", "format": "mini8", "page_size": "A4"}
    r = client.post("/v2/zines", json={**ok, "version": 1})
    assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_request"
    assert r.json()["error"]["details"]["field"] == "version" and "retired" in r.json()["error"]["message"]
    assert client.post("/v2/zines", json={**ok, "version": 2}).json()["zine"]["version"] == 2
    assert client.post("/v2/zines", json=ok).json()["zine"]["version"] == 2            # version 2 is the default
    for bad in (3, "1", True, None):
        assert client.post("/v2/zines", json={**ok, "version": bad}).status_code == 422, bad
    # the template renderer's endpoints are gone
    z = new_zine(client, "mini8")
    assert client.post(f"/v2/zines/{z['id']}/preview", json={"page_index": 0}).status_code in (404, 405)
    assert client.post(f"/v2/zines/{z['id']}/export", json={"kind": "reader"}).status_code in (404, 405)
