from pathlib import Path

from .conftest import import_sources


def test_import_in_place_hash_and_no_copy(client, files, service):
    before = {p: p.read_bytes() for p in files.values()}
    sources = import_sources(client, files, "sea")
    src = sources["sea"]
    assert src["path"] == str(files["sea"]) and src["format"] == "txt" and src["status"] == "ok"
    assert len(src["sha256"]) == 64 and src["id"].startswith("src_")
    assert {p: p.read_bytes() for p in files.values()} == before
    # nothing in the data root is a copy of the source file
    assert not [p for p in service.root.rglob("*") if p.is_file() and p.suffix in (".txt", ".epub", ".pdf")]
    again = client.post("/v2/sources/import", json={"paths": [str(files["sea"])]}).json()["sources"][0]
    assert again["id"] == src["id"] and again["already_imported"] is True


def test_import_reports_errors_not_fatal(client, files, tmp_path):
    bad = tmp_path / "x.rtf"
    bad.write_bytes(b"nope")
    r = client.post("/v2/sources/import", json={"paths": [str(bad), str(files["sea"]), str(tmp_path / "nothing.txt")]})
    assert r.status_code == 201
    body = r.json()
    assert len(body["sources"]) == 1 and len(body["errors"]) == 2
    assert {e["code"] for e in body["errors"]} == {"unsupported_source", "source_missing"}


def test_error_envelope(client):
    r = client.get("/v2/sources/src_nope")
    assert r.status_code == 404
    body = r.json()
    assert body["error"]["code"] == "source_not_found" and "message" in body["error"] and "details" in body["error"]
    assert client.post("/v2/sources/import", json={"paths": "x"}).json()["error"]["code"] == "invalid_request"


def test_patch_list_filter_and_delete_restore(client, files):
    src = import_sources(client, files, "sea", "city")["sea"]
    r = client.patch(f"/v2/sources/{src['id']}", json={"title": "Sea Poems", "authors": ["A. Writer"], "tags": ["water", "water", "calm"],
                                                         "metadata": {"year": "1999"}})
    assert r.status_code == 200
    s = r.json()["source"]
    assert s["title"] == "Sea Poems" and s["tags"] == ["water", "calm"] and s["metadata"] == {"year": "1999"}
    assert client.patch(f"/v2/sources/{src['id']}", json={"metadata": {"year": 1999}}).status_code == 422
    assert [x["id"] for x in client.get("/v2/sources", params={"tag": "water"}).json()["sources"]] == [src["id"]]
    assert len(client.get("/v2/sources", params={"q": "sea poems"}).json()["sources"]) == 1
    assert client.delete(f"/v2/sources/{src['id']}").status_code == 200
    assert len(client.get("/v2/sources").json()["sources"]) == 1
    assert files["sea"].exists()
    assert any(i["kind"] == "source" for i in client.get("/v2/trash").json()["items"])
    assert client.post(f"/v2/trash/source/{src['id']}/restore").status_code == 200
    assert len(client.get("/v2/sources").json()["sources"]) == 2


def test_verify_missing_changed_and_relink(client, files, tmp_path):
    src = import_sources(client, files, "sea")["sea"]
    original = files["sea"].read_bytes()
    moved = tmp_path / "moved.txt"
    files["sea"].rename(moved)
    assert client.post(f"/v2/sources/{src['id']}/verify").json()["source"]["status"] == "missing"
    assert client.get(f"/v2/sources/{src['id']}/text").status_code == 409
    r = client.post(f"/v2/sources/{src['id']}/relink", json={"path": str(moved)})
    assert r.status_code == 200 and r.json()["source"]["status"] == "ok" and r.json()["source"]["path"] == str(moved)
    moved.write_bytes(original + b" extra words.")
    assert client.post(f"/v2/sources/{src['id']}/verify").json()["source"]["status"] == "changed"
    other = tmp_path / "other.txt"
    other.write_bytes(original + b" different.")
    r = client.post(f"/v2/sources/{src['id']}/relink", json={"path": str(other)})
    assert r.status_code == 409 and r.json()["error"]["code"] == "source_changed"
    r = client.post(f"/v2/sources/{src['id']}/relink", json={"path": str(other), "accept_changed": True})
    assert r.status_code == 200 and r.json()["source"]["status"] == "ok"
    assert r.json()["source"]["sha256"] != src["sha256"]


def test_source_text_paging(client, files):
    src = import_sources(client, files, "sea")["sea"]
    page = client.get(f"/v2/sources/{src['id']}/text", params={"offset": 0, "limit": 20}).json()
    assert page["text"] == files["sea"].read_bytes().decode("utf-8")[:20] and page["next_offset"] == 20
    last = client.get(f"/v2/sources/{src['id']}/text", params={"offset": 20, "limit": 24000}).json()
    assert last["next_offset"] is None and page["text"] + last["text"] == files["sea"].read_bytes().decode("utf-8")


def test_folder_import_is_recursive_and_decoupled(client, files, tmp_path):
    folder = tmp_path / "shelf"
    (folder / "deep" / "deeper").mkdir(parents=True)
    (folder / "a.txt").write_text("Alpha sea words here.\n\nMore words.", encoding="utf-8")
    (folder / "deep" / "b.txt").write_text("Beta city words here.", encoding="utf-8")
    (folder / "deep" / "deeper" / "c.txt").write_text("Gamma words here.", encoding="utf-8")
    (folder / "notes.rtf").write_bytes(b"x")
    (folder / "deep" / "broken.epub").write_bytes(b"not an epub")
    r = client.post("/v2/collections/import-folder", json={"path": str(folder)})
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["collection"]["name"] == "shelf" and body["collection"]["member_count"] == 3
    assert len(body["sources"]) == 3
    assert [Path(p).name for p in body["unsupported"]] == ["notes.rtf"]
    assert [Path(e["path"]).name for e in body["errors"]] == ["broken.epub"]
    (folder / "d.txt").write_text("Delta words.", encoding="utf-8")   # decoupled: no effect
    assert client.get(f"/v2/collections/{body['collection']['id']}").json()["collection"]["member_count"] == 3


def test_collection_crud_and_members(client, files):
    ids = [s["id"] for s in import_sources(client, files, "sea", "city", "garden").values()]
    c = client.post("/v2/collections", json={"name": "Poems", "source_ids": ids[:2], "tags": ["x"]})
    assert c.status_code == 201
    cid = c.json()["collection"]["id"]
    assert c.json()["collection"]["member_count"] == 2
    r = client.post(f"/v2/collections/{cid}/members", json={"source_ids": [ids[2]]})
    assert r.json()["collection"]["member_count"] == 3
    r = client.delete(f"/v2/collections/{cid}/members/{ids[0]}")
    assert r.json()["collection"]["member_count"] == 2
    assert client.delete(f"/v2/collections/{cid}/members/{ids[0]}").status_code == 404
    client.post(f"/v2/collections/{cid}/members", json={"source_ids": [ids[0]]})   # re-add
    assert client.get(f"/v2/collections/{cid}").json()["collection"]["member_count"] == 3
    assert client.patch(f"/v2/collections/{cid}", json={"name": "Renamed"}).json()["collection"]["name"] == "Renamed"
    assert client.delete(f"/v2/collections/{cid}").status_code == 200
    assert client.get("/v2/collections").json()["collections"] == []
    assert client.post(f"/v2/trash/collection/{cid}/restore").status_code == 200
    assert len(client.get("/v2/collections").json()["collections"]) == 1


def test_projects_reference_only_and_trash(client, files):
    src = import_sources(client, files, "sea")["sea"]
    p = client.post("/v2/projects", json={"name": "Zine one"}).json()["project"]
    r = client.post(f"/v2/projects/{p['id']}/items", json={"item_kind": "source", "item_id": src["id"]})
    assert r.status_code == 200 and r.json()["project"]["items"][0]["name"] == src["title"]
    client.post(f"/v2/projects/{p['id']}/items", json={"item_kind": "source", "item_id": src["id"]})
    assert len(client.get(f"/v2/projects/{p['id']}").json()["project"]["items"]) == 1
    assert client.post(f"/v2/projects/{p['id']}/items", json={"item_kind": "banana", "item_id": "x"}).status_code == 422
    assert client.post(f"/v2/projects/{p['id']}/items", json={"item_kind": "source", "item_id": "src_missing"}).status_code == 404
    client.delete(f"/v2/sources/{src['id']}")      # the project owns nothing
    assert client.get(f"/v2/projects/{p['id']}").json()["project"]["items"][0]["trashed"] is True
    r = client.request("DELETE", f"/v2/projects/{p['id']}/items", json={"item_kind": "source", "item_id": src["id"]})
    assert r.status_code == 200 and r.json()["project"]["items"] == []
    assert client.patch(f"/v2/projects/{p['id']}", json={"name": "Renamed"}).json()["project"]["name"] == "Renamed"
    client.delete(f"/v2/projects/{p['id']}")
    assert client.get("/v2/projects").json()["projects"] == []
    assert client.post(f"/v2/trash/project/{p['id']}/restore").status_code == 200
