"""Fields the Godot client reads that go beyond the bare entity rows (see README 'Response shapes')."""
from .conftest import import_sources, wait_job

BASE = {"model": "fake-embed", "chunking": {"mode": "paragraph"}}


def test_models_health_block(client):
    body = client.get("/v2/models").json()
    assert body["healthy"] is True
    assert body["health"] == {"ok": True, "endpoint": "http://127.0.0.1:11434", "message": "Ollama is running."}
    assert set(body["models"][0]) >= {"name", "dimension", "digest", "available"}


def test_models_health_when_unavailable(client, service, embedder):
    from wisp_slice.errors import WispError

    def boom():
        raise WispError("ollama_unavailable", "Ollama is not reachable on the local loopback service.", status_code=503)
    embedder.model_identity = boom
    body = client.get("/v2/models").json()
    assert body["healthy"] is False and body["health"]["ok"] is False
    assert body["health"]["message"] == "Ollama is not reachable on the local loopback service."
    assert body["models"][0]["available"] is False


def test_sources_carry_collections_and_databases(client, files):
    ids = {k: v["id"] for k, v in import_sources(client, files, "sea", "city").items()}
    listed = {s["title"]: s for s in client.get("/v2/sources").json()["sources"]}
    assert listed["sea"]["collections"] == [] and listed["sea"]["databases"] == []
    col = client.post("/v2/collections", json={"name": "Coast", "source_ids": [ids["sea"]]}).json()["collection"]
    r = client.post("/v2/databases", json={"title": "Coast DB", **BASE, "collection_id": col["id"]})
    assert r.status_code == 202
    wait_job(client, r.json()["job"]["id"])
    expect_cols = [{"id": col["id"], "name": "Coast"}]
    expect_dbs = [{"id": r.json()["database"]["id"], "title": "Coast DB"}]
    listed = {s["title"]: s for s in client.get("/v2/sources").json()["sources"]}
    assert listed["sea"]["collections"] == expect_cols and listed["sea"]["databases"] == expect_dbs
    assert listed["city"]["collections"] == [] and listed["city"]["databases"] == []
    # every endpoint that returns a source carries the same decoration
    sid = ids["sea"]
    assert client.get(f"/v2/sources/{sid}").json()["source"]["collections"] == expect_cols
    assert client.patch(f"/v2/sources/{sid}", json={"tags": ["x"]}).json()["source"]["databases"] == expect_dbs
    assert client.post(f"/v2/sources/{sid}/verify").json()["source"]["collections"] == expect_cols
    again = client.post("/v2/sources/import", json={"paths": [str(files["sea"])]}).json()["sources"][0]
    assert again["already_imported"] is True and again["databases"] == expect_dbs
    members = client.get(f"/v2/collections/{col['id']}").json()["collection"]["sources"]
    assert members[0]["collections"] == expect_cols and members[0]["databases"] == expect_dbs
    # trashing the collection and the database drops them from the source view
    client.delete(f"/v2/collections/{col['id']}")
    client.delete(f"/v2/databases/{expect_dbs[0]['id']}")
    after = client.get(f"/v2/sources/{sid}").json()["source"]
    assert after["collections"] == [] and after["databases"] == []


def test_collection_list_includes_member_sources(client, files):
    ids = {k: v["id"] for k, v in import_sources(client, files, "sea", "city").items()}
    col = client.post("/v2/collections", json={"name": "Both", "source_ids": [ids["sea"], ids["city"]]}).json()["collection"]
    listed = client.get("/v2/collections").json()["collections"]
    assert [c["id"] for c in listed] == [col["id"]]
    assert listed[0]["member_count"] == 2
    assert [s["title"] for s in listed[0]["sources"]] == ["sea", "city"]
    assert listed[0]["sources"][0]["status"] == "ok" and "authors" in listed[0]["sources"][0]
    client.delete(f"/v2/collections/{col['id']}/members/{ids['city']}")
    listed = client.get("/v2/collections").json()["collections"]
    assert [s["title"] for s in listed[0]["sources"]] == ["sea"] and listed[0]["member_count"] == 1


def test_database_source_titles_and_collection_name(client, files, make_db):
    db_id, sources = make_db("sea", "city", title="Pair")
    db = client.get(f"/v2/databases/{db_id}").json()["database"]
    assert db["source_titles"] == ["sea", "city"] and db["collection_name"] is None
    ids = [s["id"] for s in sources.values()]
    col = client.post("/v2/collections", json={"name": "Named collection", "source_ids": ids[:1]}).json()["collection"]
    r = client.post("/v2/databases", json={"title": "FromCol", **BASE, "collection_id": col["id"]})
    wait_job(client, r.json()["job"]["id"])
    listed = {d["title"]: d for d in client.get("/v2/databases").json()["databases"]}
    assert listed["FromCol"]["collection_name"] == "Named collection" and listed["FromCol"]["source_titles"] == ["sea"]
    client.patch(f"/v2/collections/{col['id']}", json={"name": "Renamed"})
    assert client.get(f"/v2/databases/{r.json()['database']['id']}").json()["database"]["collection_name"] == "Renamed"


def test_variant_change_count_and_group_name(client, files, make_db):
    text = client.post("/v2/texts", json={"title": "T", "text": "the grey sea rolled"}).json()["text"]
    v = client.post(f"/v2/texts/{text['id']}/variants", json={}).json()["variant"]
    assert v["change_count"] == 0 and v["group_name"] is None
    r = client.post(f"/v2/variants/{v['id']}/edit", json={"expected_revision": 0, "char_start": 0, "char_end": 3, "replacement": "a"})
    assert r.json()["variant"]["change_count"] == 1
    summaries = client.get(f"/v2/texts/{text['id']}").json()["text"]["variants"]
    assert summaries[0]["change_count"] == 1 and summaries[0]["group_name"] is None
    db_id, _ = make_db("sea")
    g = client.post("/v2/groups", json={"name": "Waves", "db_id": db_id, "query": {"kind": "text", "text": "sea"}}).json()["group"]
    bound = client.post(f"/v2/texts/{text['id']}/variants", json={"group_id": g["id"]}).json()["variant"]
    assert bound["group_name"] == "Waves"


def test_every_delete_and_error_body_is_a_non_empty_object(client, files):
    """api_client.gd treats an empty body as a failure, so no /v2 response may be empty."""
    ids = {k: v["id"] for k, v in import_sources(client, files, "sea").items()}
    sid = ids["sea"]
    col = client.post("/v2/collections", json={"name": "c"}).json()["collection"]
    prj = client.post("/v2/projects", json={"name": "p"}).json()["project"]
    txt = client.post("/v2/texts", json={"title": "t", "text": "one two"}).json()["text"]
    for url in (f"/v2/sources/{sid}", f"/v2/collections/{col['id']}", f"/v2/projects/{prj['id']}", f"/v2/texts/{txt['id']}"):
        r = client.delete(url)
        assert r.status_code == 200 and r.json() == {"kind": r.json()["kind"], "id": r.json()["id"], "deleted": True}, url
    miss = client.delete("/v2/sources/nope")
    body = miss.json()
    assert miss.status_code == 404 and body["error"]["code"] == "source_not_found"
    assert body["detail"]["code"] == "source_not_found" and body["detail"]["message"] == body["error"]["message"]


def test_import_folder_collection_carries_member_sources(client, files):
    r = client.post("/v2/collections/import-folder", json={"path": str(files["sea"].parent), "name": "Folder"})
    assert r.status_code == 201
    body = r.json()
    assert set(body) == {"collection", "sources", "unsupported", "errors", "left_out", "mobi"}
    assert body["collection"]["member_count"] == 3 and len(body["collection"]["sources"]) == 3
    assert all(s["already_imported"] is False and s["collections"][0]["name"] == "Folder" for s in body["sources"])
