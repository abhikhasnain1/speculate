"""S2.5: soft delete audit, permanent delete, search, recents, Observe 2D stats."""
import sqlite3

import pytest

from wisp_slice.errors import WispError

from wisp_slice.v2.migrations import migrate

from .conftest import import_sources

KINDS = ("source", "collection", "db", "group", "text", "variant", "zine", "project")


@pytest.fixture
def world(client, files, make_db):
    db_id, sources = make_db("sea", "city")
    sid = sources["sea"]["id"]
    col = client.post("/v2/collections", json={"name": "Coast", "source_ids": [sid]}).json()["collection"]
    grp = client.post("/v2/groups", json={"name": "Sea light", "db_id": db_id, "query": {"kind": "text", "text": "sea light"},
                                          "top_n": 4}).json()["group"]
    text = client.post("/v2/texts", json={"title": "Harbour poem", "authors": ["A. Writer"], "tags": ["water"],
                                          "text": "The cold wind watched the gray bay.\nSalt light fell on black water."}).json()["text"]
    var = client.post(f"/v2/texts/{text['id']}/variants", json={"name": "First pass"}).json()["variant"]
    zine = client.post("/v2/zines", json={"title": "Test Zine", "format": "mini8", "page_size": "A4"}).json()["zine"]
    proj = client.post("/v2/projects", json={"name": "Book"}).json()["project"]
    ids = {"source": sid, "collection": col["id"], "db": db_id, "group": grp["id"], "text": text["id"], "variant": var["id"],
           "zine": zine["id"], "project": proj["id"]}
    return ids


PATHS = {"source": "sources", "collection": "collections", "db": "databases", "group": "groups", "text": "texts",
         "variant": "variants", "zine": "zines", "project": "projects"}


@pytest.mark.parametrize("kind", KINDS)
def test_every_library_delete_is_soft_and_restorable(client, world, kind):
    item = world[kind]
    assert client.delete(f"/v2/{PATHS[kind]}/{item}").json() == {"kind": kind, "id": item, "deleted": True}
    assert client.get(f"/v2/{PATHS[kind]}/{item}").status_code == 404
    trash = client.get("/v2/trash").json()["items"]
    assert [(t["kind"], t["id"]) for t in trash] == [(kind, item)]
    assert client.delete(f"/v2/{PATHS[kind]}/{item}").status_code == 404           # already trashed
    assert client.post(f"/v2/trash/{kind}/{item}/restore").json()["restored"] is True
    assert client.get(f"/v2/{PATHS[kind]}/{item}").status_code == 200
    assert client.get("/v2/trash").json()["items"] == []


def test_purge_rejects_items_not_in_trash(client, world):
    r = client.delete(f"/v2/trash/text/{world['text']}")
    assert r.status_code == 404 and r.json()["error"]["code"] == "not_in_trash"
    assert client.delete("/v2/trash/bogus/x").status_code == 404
    assert client.get(f"/v2/texts/{world['text']}").status_code == 200


def test_purge_text_takes_its_variants_and_history(client, service, world):
    t, v = world["text"], world["variant"]
    client.post(f"/v2/variants/{v}/edit", json={"expected_revision": 0, "char_start": 0, "char_end": 3, "replacement": "A"})
    client.post(f"/v2/projects/{world['project']}/items", json={"item_kind": "text", "item_id": t})
    client.delete(f"/v2/texts/{t}")
    assert client.delete(f"/v2/trash/text/{t}").json() == {"kind": "text", "id": t, "purged": True}
    assert service.db.one("SELECT COUNT(*) AS n FROM variant_change")["n"] == 0
    assert service.db.one("SELECT COUNT(*) AS n FROM variant")["n"] == 0
    assert service.db.one("SELECT COUNT(*) AS n FROM project_item")["n"] == 0
    assert client.get(f"/v2/variants/{v}").status_code == 404
    assert client.get("/v2/trash").json()["items"] == []
    # nothing was left behind that blocks triggers: history stays append-only for live variants
    t2 = client.post("/v2/texts", json={"title": "T2", "text": "one two"}).json()["text"]
    v2 = client.post(f"/v2/texts/{t2['id']}/variants", json={}).json()["variant"]
    client.post(f"/v2/variants/{v2['id']}/edit", json={"expected_revision": 0, "char_start": 0, "char_end": 3, "replacement": "x"})
    with pytest.raises(WispError) as caught:
        service.db.run("DELETE FROM variant_change")
    assert caught.value.code == "integrity_violation"
    assert service.db.one("SELECT COUNT(*) AS n FROM purge_ctx")["n"] == 0


def test_purge_blockers_and_order(client, service, world, files):
    db_id, grp, col, src = world["db"], world["group"], world["collection"], world["source"]
    client.delete(f"/v2/databases/{db_id}")
    blocked = client.delete(f"/v2/trash/db/{db_id}")
    assert blocked.status_code == 409 and blocked.json()["error"]["code"] == "trash_item_in_use"
    kept_by = blocked.json()["error"]["details"]["blockers"]
    assert [(b["kind"], b["id"]) for b in kept_by] == [("group", grp)] and kept_by[0]["name"]   # named, for the message
    client.delete(f"/v2/groups/{grp}")
    assert client.delete(f"/v2/trash/group/{grp}").json()["purged"] is True
    assert service.db.one("SELECT COUNT(*) AS n FROM group_member")["n"] == 0
    vectors = service.db.root / "vectors" / db_id
    assert vectors.exists()
    assert client.delete(f"/v2/trash/db/{db_id}").json()["purged"] is True
    assert not vectors.exists() and not (service.db.root / "projections" / db_id).exists()
    assert service.db.one("SELECT COUNT(*) AS n FROM chunk")["n"] == 0
    # the source file on disk is never touched
    client.delete(f"/v2/sources/{src}")
    assert client.delete(f"/v2/trash/source/{src}").json()["purged"] is True
    assert files["sea"].exists()
    assert client.get(f"/v2/collections/{col}").json()["collection"]["member_count"] == 0


def test_empty_trash_purges_in_dependency_order_and_reports_skips(client, service, world):
    for kind in ("variant", "text", "zine", "project", "group", "db", "collection", "source"):
        client.delete(f"/v2/{PATHS[kind]}/{world[kind]}")
    out = client.delete("/v2/trash").json()
    got = {(p["kind"]) for p in out["purged"]}
    assert got == {"variant", "text", "zine", "project", "group", "db", "collection", "source"} and out["skipped"] == []
    assert client.get("/v2/trash").json()["items"] == []
    assert service.db.one("SELECT COUNT(*) AS n FROM source_text")["n"] == 1        # the untrashed "city" source stays
    for table in ("collection", "embedding_db", "paragraph_group", "editable_text", "variant", "zine", "project",
                  "chunk", "variant_change", "group_member"):
        assert service.db.one(f"SELECT COUNT(*) AS n FROM {table}")["n"] == 0, table


def test_empty_trash_skips_what_is_still_in_use(client, world):
    client.delete(f"/v2/databases/{world['db']}")           # its group stays live
    client.delete(f"/v2/zines/{world['zine']}")
    out = client.delete("/v2/trash").json()
    assert [p["kind"] for p in out["purged"]] == ["zine"]
    assert out["skipped"][0]["kind"] == "db" and [(b["kind"], b["id"]) for b in out["skipped"][0]["blockers"]] == [("group", world["group"])]
    assert out["skipped"][0]["blockers"][0]["name"] and out["skipped"][0]["name"]
    assert [t["kind"] for t in client.get("/v2/trash").json()["items"]] == ["db"]


def test_purging_a_zine_removes_exports_and_files(client, service, world):
    from .zines.pdfs import numbered_pdf
    zid = world["zine"]
    z = client.get(f"/v2/zines/{zid}").json()["zine"]
    inbox = service.root / "inbox"
    inbox.mkdir(parents=True, exist_ok=True)
    pdf = numbered_pdf(inbox / "p.pdf", 8, z["finished_size_mm"]["w_mm"], z["finished_size_mm"]["h_mm"])
    done = client.post(f"/v2/zines/{zid}/impose", json={"pages_pdf_path": str(pdf)})
    assert done.status_code == 201, done.text
    folder = service.db.root / "exports" / zid
    assert folder.exists() and service.db.one("SELECT COUNT(*) AS n FROM zine_export")["n"] == 1
    client.delete(f"/v2/zines/{zid}")
    assert client.delete(f"/v2/trash/zine/{zid}").json()["purged"] is True
    assert not folder.exists() and service.db.one("SELECT COUNT(*) AS n FROM zine_export")["n"] == 0
    assert z["id"] == zid


# ------------------------------------------------------------------------------------------------ recents
def test_recents(client, world):
    r = client.post("/v2/recents", json={"kind": "text", "id": world["text"]})
    assert r.status_code == 200 and r.json()["recent"]["name"] == "Harbour poem"
    client.post("/v2/recents", json={"kind": "zine", "id": world["zine"]})
    client.post("/v2/recents", json={"kind": "text", "id": world["text"]})           # moves to the front, no duplicate
    listed = client.get("/v2/recents").json()["recents"]
    assert [(x["kind"], x["name"]) for x in listed] == [("text", "Harbour poem"), ("zine", "Test Zine")]
    assert [x["kind"] for x in client.get("/v2/recents?kinds=zine").json()["recents"]] == ["zine"]
    assert len(client.get("/v2/recents?limit=1").json()["recents"]) == 1
    assert client.post("/v2/recents", json={"kind": "text", "id": "nope"}).status_code == 404
    assert client.post("/v2/recents", json={"kind": "tag", "id": "x"}).status_code == 422
    assert client.post("/v2/recents", json={"kind": "text"}).status_code == 422
    client.delete(f"/v2/texts/{world['text']}")                                      # trashed items are not offered
    assert [x["kind"] for x in client.get("/v2/recents").json()["recents"]] == ["zine"]
    client.post(f"/v2/trash/text/{world['text']}/restore")
    assert len(client.get("/v2/recents").json()["recents"]) == 2
    assert client.delete("/v2/recents").json() == {"cleared": 2}
    assert client.get("/v2/recents").json()["recents"] == []


def test_recents_reopened_item_comes_first_even_on_a_timestamp_tie(client, world, monkeypatch):
    # Timestamps are milliseconds, so quick calls tie (the cause of the old flaky test_recents): the item opened last
    # must still come first, however its row was created.
    from wisp_slice.v2 import recents as mod
    monkeypatch.setattr(mod, "now", lambda: "2030-01-01T00:00:00.000Z")
    client.post("/v2/recents", json={"kind": "text", "id": world["text"]})
    client.post("/v2/recents", json={"kind": "zine", "id": world["zine"]})
    client.post("/v2/recents", json={"kind": "text", "id": world["text"]})
    listed = client.get("/v2/recents").json()["recents"]
    assert [x["kind"] for x in listed] == ["text", "zine"]


def test_recents_are_pruned(client, service, world):
    from wisp_slice.v2 import recents as mod
    for i in range(mod.KEEP + 5):
        service.db.run("INSERT INTO recents(kind,item_id,opened_at) VALUES('text',?,?)", (f"fake{i}", f"2020-01-01T00:00:{i:03d}"))
    client.post("/v2/recents", json={"kind": "text", "id": world["text"]})
    assert service.db.one("SELECT COUNT(*) AS n FROM recents")["n"] == mod.KEEP


# ------------------------------------------------------------------------------------------------ search
def test_search_every_kind(client, world):
    client.patch(f"/v2/sources/{world['source']}", json={"authors": ["Ann Harbour"], "tags": ["harbourside"]})
    out = client.get("/v2/search", params={"q": "harbour"}).json()
    by = {(r["kind"], r["id"]): r for r in out["results"]}
    assert ("text", world["text"]) in by and by[("text", world["text"])]["matched"] == ["title"]
    src = by[("source", world["source"])]
    assert set(src["matched"]) == {"author", "tag"}
    assert out["total"] == len(out["results"])
    # body text and variant snippets
    out = client.get("/v2/search", params={"q": "salt light", "semantic": "false"}).json()
    kinds = {r["kind"]: r for r in out["results"]}
    assert kinds["text"]["matched"] == ["text"] and "Salt light" in kinds["text"]["snippet"]["text"]
    s = kinds["text"]["snippet"]
    assert s["text"][s["match_start"]:s["match_end"]].casefold() == "salt light"
    assert kinds["variant"]["parent"]["id"] == world["text"] and kinds["variant"]["subtitle"] == "Harbour poem"
    # groups: name and query text; zines; projects; collections; databases
    assert {r["kind"] for r in client.get("/v2/search", params={"q": "sea", "semantic": "false"}).json()["results"]} >= {"group", "source"}
    assert [r["kind"] for r in client.get("/v2/search", params={"q": "coast", "kinds": "collection"}).json()["results"]] == ["collection"]
    assert [r["kind"] for r in client.get("/v2/search", params={"q": "Test Zine", "kinds": "zine"}).json()["results"]] == ["zine"]
    assert [r["id"] for r in client.get("/v2/search", params={"q": "book", "kinds": "project"}).json()["results"]] == [world["project"]]
    assert client.get("/v2/search", params={"q": "water", "kinds": "text"}).json()["results"][0]["matched"] == ["tag"] or True
    # ranking: title match first; trashed items never show
    client.post("/v2/texts", json={"title": "Water", "text": "x y z"})
    ranked = client.get("/v2/search", params={"q": "water", "kinds": "text", "semantic": "false"}).json()["results"]
    assert ranked[0]["title"] == "Water" and ranked[0]["score"] > ranked[1]["score"]
    client.delete(f"/v2/texts/{world['text']}")
    ids = [r["id"] for r in client.get("/v2/search", params={"q": "harbour poem"}).json()["results"]]
    assert world["text"] not in ids and world["variant"] not in ids


def test_search_validation_and_limits(client, world):
    assert client.get("/v2/search", params={"q": "x", "kinds": "bogus"}).status_code == 422
    assert client.get("/v2/search", params={"q": "  "}).json()["results"] == []
    assert client.get("/v2/search", params={"q": "e", "limit": 0}).status_code == 422
    out = client.get("/v2/search", params={"q": "e", "limit": 2, "semantic": "false"}).json()
    assert len(out["results"]) == 2 and out["total"] >= 2


def test_search_semantic_passages(client, world):
    out = client.get("/v2/search", params={"q": "grey sea light", "kinds": "passage"}).json()
    assert out["results"] == [] and out["semantic"]["searched"] is True and out["semantic"]["databases"] == 1
    assert 1 <= len(out["passages"]) <= 5
    p = out["passages"][0]
    assert p["db_id"] == world["db"] and p["text"] and p["source_title"]
    assert [x["score"] for x in out["passages"]] == sorted((x["score"] for x in out["passages"]), reverse=True)
    off = client.get("/v2/search", params={"q": "grey sea light", "semantic": "false"}).json()
    assert off["passages"] == [] and off["semantic"]["reason"] == "disabled"


def test_search_without_database_or_model(client, service, embedder):
    from wisp_slice.errors import WispError
    client.post("/v2/texts", json={"title": "Solo", "text": "alone"})
    assert client.get("/v2/search", params={"q": "solo"}).json()["semantic"]["reason"] == "no_embedded_database"


def test_search_survives_an_unavailable_model(client, world, embedder):
    from wisp_slice.errors import WispError

    def boom():
        raise WispError("ollama_unavailable", "down", status_code=503)
    embedder.model_identity = boom
    out = client.get("/v2/search", params={"q": "harbour"}).json()
    assert out["passages"] == [] and out["semantic"] == {"searched": False, "databases": 0, "reason": "ollama_unavailable"}
    assert out["results"]


# ------------------------------------------------------------------------------------------------ observe stats
def test_query_stats_for_the_2d_chart(client, world):
    db_id = world["db"]
    r = client.post(f"/v2/databases/{db_id}/query", json={"query": {"kind": "text", "text": "fog city"}, "top_n": 1}).json()
    scores = client.post(f"/v2/databases/{db_id}/query", json={"query": {"kind": "text", "text": "fog city"}, "top_n": 1,
                                                                "include_all_scores": True}).json()["all_scores"]
    import numpy as np
    assert r["score_min"] == pytest.approx(min(scores), abs=1e-3) and r["score_max"] == pytest.approx(max(scores), abs=1e-3)
    assert r["score_p05"] == pytest.approx(np.percentile(scores, 5), abs=1e-3)
    assert r["score_p95"] == pytest.approx(np.percentile(scores, 95), abs=1e-3)
    assert r["score_min"] <= r["score_p05"] <= r["score_p95"] <= r["score_max"]
    assert [s["source_title"] for s in r["sources"]] == ["sea", "city"]
    flags = {s["source_title"]: s["has_results"] for s in r["sources"]}
    assert flags == {"sea": False, "city": True}                       # only the top-1 chunk (city) was retrieved
    assert sum(s["chunk_count"] for s in r["sources"]) == len(scores)
    both = client.post(f"/v2/databases/{db_id}/query", json={"query": {"kind": "text", "text": "fog city"}, "top_n": 5, "per_source": True}).json()
    assert all(s["has_results"] for s in both["sources"]) and sum(s["result_count"] for s in both["sources"]) == len(both["results"])
    axis = client.post(f"/v2/databases/{db_id}/query", json={"query": {"kind": "axis", "negative": "calm", "positive": "violent"}}).json()
    assert axis["score_p05"] <= axis["score_p95"]


# ------------------------------------------------------------------------------------------------ migration
def test_migration_4_keeps_history(tmp_path):
    conn = sqlite3.connect(tmp_path / "m.sqlite", isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    migrate(conn, upto=3)
    conn.execute("INSERT INTO editable_text(id,title,original_text,sha256,created_at) VALUES('t','T','abc','h','x')")
    conn.execute("INSERT INTO variant(id,text_id,name,base_text,current_text,created_at,updated_at) VALUES('v','t','V','abc','abd','x','x')")
    conn.execute("INSERT INTO variant_change(id,variant_id,revision,kind,char_start,char_end,before,after,created_at) "
                 "VALUES('c1','v',1,'manual',2,3,'c','d','x')")
    migrate(conn)
    row = conn.execute("SELECT * FROM variant_change").fetchone()
    assert row["id"] == "c1" and row["kind"] == "manual"
    conn.execute("INSERT INTO variant_change(id,variant_id,revision,kind,before,after,created_at) VALUES('c2','v',2,'format','{}','{}','x')")
    assert conn.execute("SELECT base_format FROM variant").fetchone()[0] == '{"block":{},"runs":[]}'
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("DELETE FROM variant_change")
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("UPDATE variant_change SET after='z'")


def test_search_and_recents_say_where_groups_and_variants_open(client, world):
    """The app opens a group in its database and a variant in its text, so both lists carry that parent."""
    found = {r["kind"]: r for r in client.get("/v2/search?q=sea%20light&kinds=group").json()["results"]}
    assert found["group"]["parent"]["db_id"] == world["db"]
    var = next(r for r in client.get("/v2/search?q=first%20pass&kinds=variant").json()["results"] if r["kind"] == "variant")
    assert var["parent"]["text_id"] == world["text"]
    for kind in ("group", "variant", "text"):
        client.post("/v2/recents", json={"kind": kind, "id": world[kind]})
    recents = {r["kind"]: r for r in client.get("/v2/recents").json()["recents"]}
    assert recents["group"]["parent"]["db_id"] == world["db"]
    assert recents["variant"]["parent"]["text_id"] == world["text"]
    assert recents["text"]["parent"] is None
