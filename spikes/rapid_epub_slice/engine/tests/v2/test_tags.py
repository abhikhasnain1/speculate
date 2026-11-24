"""S2.1 tag registry."""
import sqlite3

import pytest

from wisp_slice.v2.migrations import MIGRATIONS, migrate

from .conftest import import_sources


def tag_map(client):
    return {t["name"]: t for t in client.get("/v2/tags").json()["tags"]}


def make_items(client, files):
    ids = {k: v["id"] for k, v in import_sources(client, files, "sea", "city").items()}
    client.patch(f"/v2/sources/{ids['sea']}", json={"tags": ["Water", "calm"]})
    client.patch(f"/v2/sources/{ids['city']}", json={"tags": ["urban", "water"]})     # same tag, other case
    col = client.post("/v2/collections", json={"name": "C", "source_ids": [ids["sea"]], "tags": ["WATER"]}).json()["collection"]
    text = client.post("/v2/texts", json={"title": "T", "text": "hello world", "tags": ["calm"]}).json()["text"]
    return ids, col, text


def test_registry_canonicalises_case_and_counts_per_kind(client, files):
    ids, col, text = make_items(client, files)
    tags = tag_map(client)
    assert set(tags) == {"Water", "calm", "urban"}
    assert tags["Water"]["counts"] == {"source": 2, "collection": 1, "db": 0, "text": 0, "project": 0}
    assert tags["Water"]["total"] == 3 and tags["calm"]["counts"]["text"] == 1
    # item tags use the registry display case
    assert client.get(f"/v2/sources/{ids['city']}").json()["source"]["tags"] == ["urban", "Water"]
    assert client.get(f"/v2/collections/{col['id']}").json()["collection"]["tags"] == ["Water"]
    # case-insensitive tag filter
    assert [s["id"] for s in client.get("/v2/sources?tag=water").json()["sources"]] == [ids["sea"], ids["city"]]


def test_name_validation(client):
    for bad in ("", "   ", "x" * 41, "a/b"):
        r = client.post("/v2/tags", json={"name": bad})
        assert r.status_code == 422, bad
    assert client.post("/v2/tags", json={"name": "x" * 40}).status_code == 201
    r = client.post("/v2/tags", json={"name": "Café ünï"})
    assert r.status_code == 201 and r.json()["tag"]["name"] == "Café ünï"
    assert client.post("/v2/tags", json={"name": "café ÜNÏ".lower()}).status_code in (201, 409)
    assert client.post("/v2/tags", json={"name": "ABC"}).status_code == 201
    dup = client.post("/v2/tags", json={"name": "abc"})
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "tag_exists"
    assert client.post("/v2/tags", json={"name": "ok", "color": "red"}).status_code == 422
    assert client.post("/v2/tags", json={"name": "ok", "color": "#00aaFF"}).json()["tag"]["color"] == "#00AAFF"
    over = client.patch("/v2/sources/nope", json={"tags": ["a" * 41]})
    assert over.status_code == 404 or over.status_code == 422
    assert client.get("/v2/tags/missing/x").status_code in (404, 405)


def test_rename_applies_to_every_item_atomically(client, files):
    ids, col, text = make_items(client, files)
    r = client.patch("/v2/tags/calm", json={"name": "Quiet", "color": "#112233"})
    assert r.status_code == 200
    body = r.json()
    assert body["merged"] is False and body["tag"]["name"] == "Quiet" and body["tag"]["color"] == "#112233"
    assert {a["kind"] for a in body["affected"]} == {"source", "text"}
    assert client.get(f"/v2/sources/{ids['sea']}").json()["source"]["tags"] == ["Water", "Quiet"]
    assert client.get(f"/v2/texts/{text['id']}").json()["text"]["tags"] == ["Quiet"]
    assert "calm" not in tag_map(client)
    # case-only rename keeps the tag and is not a merge
    r = client.patch("/v2/tags/quiet", json={"name": "QUIET"})
    assert r.json()["merged"] is False and r.json()["tag"]["name"] == "QUIET"
    assert client.get(f"/v2/texts/{text['id']}").json()["text"]["tags"] == ["QUIET"]
    assert client.patch("/v2/tags/nothing", json={"name": "z"}).status_code == 404
    assert client.patch("/v2/tags/QUIET", json={"name": ""}).status_code == 422


def test_rename_onto_existing_tag_merges(client, files):
    ids, col, text = make_items(client, files)
    client.patch(f"/v2/sources/{ids['sea']}", json={"tags": ["Water", "calm", "urban"]})
    r = client.patch("/v2/tags/urban", json={"name": "water"})
    body = r.json()
    assert body["merged"] is True and body["tag"]["name"] == "Water"
    assert "urban" not in tag_map(client)
    # an item that had both ends up with one
    assert client.get(f"/v2/sources/{ids['sea']}").json()["source"]["tags"] == ["Water", "calm"]
    assert client.get(f"/v2/sources/{ids['city']}").json()["source"]["tags"] == ["Water"]
    assert tag_map(client)["Water"]["counts"]["source"] == 2


def test_delete_returns_affected_ids_and_restore_reverses(client, files):
    ids, col, text = make_items(client, files)
    r = client.delete("/v2/tags/Water")
    assert r.status_code == 200
    body = r.json()
    assert body["deleted"] is True and set(body["affected_ids"]) == {ids["sea"], ids["city"], col["id"]}
    assert "Water" not in tag_map(client)
    assert client.get(f"/v2/sources/{ids['sea']}").json()["source"]["tags"] == ["calm"]
    assert client.delete("/v2/tags/Water").status_code == 404
    r = client.post("/v2/tags/Water/restore")
    assert r.status_code == 200 and set(r.json()["restored_ids"]) == set(body["affected_ids"])
    assert client.get(f"/v2/sources/{ids['sea']}").json()["source"]["tags"] == ["calm", "Water"]
    assert tag_map(client)["Water"]["total"] == 3
    again = client.post("/v2/tags/Water/restore")
    assert again.status_code == 404 and again.json()["error"]["code"] == "tag_not_in_trash"


def test_restore_skips_vanished_items_and_merges_into_recreated_tag(client, files):
    ids, col, text = make_items(client, files)
    client.delete("/v2/tags/calm")
    client.post("/v2/tags", json={"name": "Calm"})
    r = client.post("/v2/tags/calm/restore")
    assert r.status_code == 200 and r.json()["merged"] is True and r.json()["tag"]["name"] == "Calm"
    assert client.get(f"/v2/texts/{text['id']}").json()["text"]["tags"] == ["Calm"]


def test_color_only_patch_and_slash_names_route(client):
    client.post("/v2/tags", json={"name": "plain"})
    r = client.patch("/v2/tags/plain", json={"color": "#ABCDEF"})
    assert r.json()["tag"]["color"] == "#ABCDEF" and r.json()["merged"] is False
    assert client.patch("/v2/tags/plain", json={"color": None}).json()["tag"]["color"] is None
    assert client.patch("/v2/tags/plain", json={"bogus": 1}).status_code == 422


def test_migration_backfills_from_existing_items(tmp_path):
    conn = sqlite3.connect(tmp_path / "old.sqlite", isolation_level=None)
    conn.row_factory = sqlite3.Row
    assert migrate(conn, upto=2) == 2
    conn.execute("INSERT INTO source_text(id,path,format,sha256,size_bytes,title,tags,imported_at) VALUES('s1','p','txt','h',1,'t',?,'x')",
                 ('["Sea","  fog "]',))
    conn.execute("INSERT INTO collection(id,name,tags,created_at) VALUES('c1','c',?,'x')", ('["sea","Mist"]',))
    conn.execute("INSERT INTO project(id,name,tags,created_at,deleted_at) VALUES('p1','p',?,'x','y')", ('["Trashed"]',))
    assert migrate(conn) == MIGRATIONS[-1][0]
    names = [r["name"] for r in conn.execute("SELECT name FROM tags ORDER BY name COLLATE NOCASE")]
    assert names == ["fog", "Mist", "Sea", "Trashed"]
    assert conn.execute("SELECT COUNT(*) FROM tag_trash").fetchone()[0] == 0
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("INSERT INTO tags(name,created_at) VALUES('SEA','x')")
