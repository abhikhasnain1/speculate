"""Helpers for zine tests: a tiny research corpus, a bound group and a variant with real change marks."""
from __future__ import annotations

import struct
import zlib
from pathlib import Path

import pytest


POEM = "The cold wind watched the gray bay.\n\tA quiet boat slept\n\nbeside the old pier.\nSalt light fell on black water."


def png_bytes(width=64, height=48, rgb=(30, 90, 160)) -> bytes:
    raw = b"".join(b"\x00" + bytes(rgb) * width for _ in range(height))
    def chunk(tag, data):
        body = tag + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


@pytest.fixture
def png_file(tmp_path) -> Path:
    path = tmp_path / "pic.png"
    path.write_bytes(png_bytes())
    return path


@pytest.fixture
def material(client, make_db):
    """(group, text, variant) with the variant bound to the group and 3 swapped words."""
    db_id, _ = make_db("sea", "city")
    g = client.post("/v2/groups", json={"name": "Sea and city", "db_id": db_id, "query": {"kind": "text", "text": "sea light"},
                                        "top_n": 4}).json()["group"]
    t = client.post("/v2/texts", json={"title": "Harbour Poem", "authors": ["A. Writer"], "text": POEM, "detect_pages": False}).json()["text"]
    v = client.post(f"/v2/texts/{t['id']}/variants", json={"name": "v1"}).json()["variant"]
    rev, text = 0, POEM
    for word in ("wind", "boat", "pier"):
        start = text.index(word)
        r = client.post(f"/v2/variants/{v['id']}/cycle", json={"expected_revision": rev, "char_start": start, "char_end": start + len(word),
                                                               "group_id": g["id"], "direction": "next"})
        assert r.status_code == 200, r.text
        rev, text = r.json()["revision"], r.json()["variant"]["current_text"]
    variant = client.get(f"/v2/variants/{v['id']}").json()["variant"]
    assert len(variant["marks"]) == 3
    group = client.get(f"/v2/groups/{g['id']}").json()["group"]
    return {"group": group, "text": t, "variant": variant}


def composition_page(variant, **frame):
    return {"template": "composition", "frames": [{"type": "variant", "variant_id": variant["id"], "revision": variant["revision"], **frame}]}


def new_zine(client, fmt="mini8", pages=None, **kw):
    """A new (freeform, version 2) zine. `pages` are version 2 pages."""
    body = {"title": "Test Zine", "format": fmt, "page_size": "reader" == fmt and "A6" or "A4", **kw}
    if pages is not None:
        body["pages"] = pages
    r = client.post("/v2/zines", json=body)
    assert r.status_code == 201, r.text
    return r.json()["zine"]


def insert_v1_zine(service, pages, fmt="mini8", page_size="A4", title="Old Zine", custom_mm=None, zine_id=None) -> str:
    """A retired template (version 1) zine row, as a database from before the freeform model holds it. The API can no
    longer create these, so tests that need one write the row directly."""
    import json
    zine_id = zine_id or f"zine_v1_{abs(hash((title, fmt, page_size))) % 10**8}"
    with service.db.tx():
        service.db.run("INSERT INTO zine(id,title,description,format,page_size,custom_mm,theme,pages,revision,created_at,updated_at,version) "
                       "VALUES(?,?,'',?,?,?,?,?,0,'2020-01-01T00:00:00.000Z','2020-01-01T00:00:00.000Z',1)",
                       (zine_id, title, fmt, page_size, json.dumps(custom_mm) if custom_mm else None, "{}", pages if isinstance(pages, str) else json.dumps(pages)))
    return zine_id
