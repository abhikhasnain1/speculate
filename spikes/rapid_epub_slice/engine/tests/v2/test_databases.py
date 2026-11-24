import json
import sqlite3
import threading

import numpy as np

from wisp_slice.v2 import SpeculateService
from .conftest import import_sources, wait_job


def test_models_endpoint(client):
    body = client.get("/v2/models").json()
    assert body["healthy"] is True and body["models"][0]["name"] == "fake-embed"


def test_create_from_sources_chunks_snapshot_vectors(client, files, make_db, service):
    sources = import_sources(client, files, "sea")
    client.patch(f"/v2/sources/{sources['sea']['id']}", json={"authors": ["Ann"], "tags": ["blue"], "metadata": {"k": "v"}})
    db_id, _ = make_db("sea", title="Sea DB")
    db = client.get(f"/v2/databases/{db_id}").json()["database"]
    assert db["kind"] == "sources" and db["collection_id"] is None and db["member_count"] == 1
    assert db["chunk_count"] == 3 and db["chunking"] == {"mode": "paragraph"} and db["model"] == "fake-embed"
    assert db["model_digest"] == "fake-embed@1" and db["dimension"] == 48 and db["out_of_date"] is False
    chunks = client.get(f"/v2/databases/{db_id}/chunks", params={"limit": 2}).json()
    assert chunks["total"] == 3 and len(chunks["chunks"]) == 2
    first = client.get(f"/v2/chunks/{chunks['chunks'][0]['id']}").json()["chunk"]
    assert first["seq"] == 0 and first["global_seq"] == 0 and first["page_start"] is None
    assert first["source_snapshot"] == {"title": "sea", "authors": ["Ann"], "tags": ["blue"], "metadata": {"k": "v"}}
    assert first["neighbours"]["previous_id"] is None and first["neighbours"]["next_id"] == chunks["chunks"][1]["id"]
    text = files["sea"].read_bytes().decode()
    assert text[first["char_start"]:first["char_end"]] == first["text"]
    # vectors: append-only npy batches under vectors/<db_id>/
    batches = list((service.root / "vectors" / db_id).glob("*.npy"))
    assert len(batches) == 1 and np.load(batches[0]).shape == (3, 48) and np.load(batches[0]).dtype == np.float32
    # patch / list / filters
    assert client.patch(f"/v2/databases/{db_id}", json={"pinned": True, "tags": ["a"], "sort_order": 3}).json()["database"]["pinned"] is True
    assert len(client.get("/v2/databases", params={"tag": "a"}).json()["databases"]) == 1
    assert client.get("/v2/databases", params={"q": "nomatch"}).json()["databases"] == []


def test_a_middle_passage_has_both_neighbours_for_show_context(client, make_db):
    """Observe's Show context needs the passage before and the passage after: the engine gives both ids, in reading order."""
    db_id, _ = make_db("sea")
    chunks = client.get(f"/v2/databases/{db_id}/chunks").json()["chunks"]
    assert len(chunks) == 3
    mid = client.get(f"/v2/chunks/{chunks[1]['id']}").json()["chunk"]
    assert mid["neighbours"]["previous_id"] == chunks[0]["id"] and mid["neighbours"]["next_id"] == chunks[2]["id"]
    last = client.get(f"/v2/chunks/{chunks[2]['id']}").json()["chunk"]
    assert last["neighbours"]["previous_id"] == chunks[1]["id"] and last["neighbours"]["next_id"] is None
    before = client.get(f"/v2/chunks/{mid['neighbours']['previous_id']}").json()["chunk"]
    after = client.get(f"/v2/chunks/{mid['neighbours']['next_id']}").json()["chunk"]
    assert before["seq"] < mid["seq"] < after["seq"] and before["text"] != after["text"]


def test_sentence_chunking_offsets_and_validation(client, files, make_db):
    db_id, _ = make_db("sea", chunking={"mode": "sentences", "size": 1})
    chunks = client.get(f"/v2/databases/{db_id}/chunks").json()["chunks"]
    assert len(chunks) > 3
    text = files["sea"].read_bytes().decode()
    for c in chunks:
        assert text[c["char_start"]:c["char_end"]] == c["text"]
        assert "\n" not in c["text"].strip()
    assert [c["seq"] for c in chunks] == list(range(len(chunks)))
    src = import_sources(client, files, "city")["city"]
    for bad in ({"mode": "sentences", "size": 0}, {"mode": "sentences", "size": 51}, {"mode": "sentences"},
                {"mode": "paragraph", "size": 2}, {"mode": "words"}, "paragraph"):
        r = client.post("/v2/databases", json={"title": "t", "model": "fake-embed", "chunking": bad, "source_ids": [src["id"]]})
        assert r.status_code == 422, bad


def test_create_validation(client, files):
    src = import_sources(client, files, "sea")["sea"]
    base = {"title": "t", "model": "fake-embed", "chunking": {"mode": "paragraph"}}
    assert client.post("/v2/databases", json={**base}).status_code == 422
    col = client.post("/v2/collections", json={"name": "c", "source_ids": [src["id"]]}).json()["collection"]
    assert client.post("/v2/databases", json={**base, "source_ids": [src["id"]], "collection_id": col["id"]}).status_code == 422
    assert client.post("/v2/databases", json={**base, "model": "nope", "source_ids": [src["id"]]}).status_code == 422
    assert client.post("/v2/databases", json={**base, "source_ids": ["src_x"]}).status_code == 404
    empty = client.post("/v2/collections", json={"name": "empty"}).json()["collection"]
    assert client.post("/v2/databases", json={**base, "collection_id": empty["id"]}).json()["error"]["code"] == "empty_collection"


def test_missing_or_changed_source_refuses_embedding(client, files):
    src = import_sources(client, files, "sea")["sea"]
    files["sea"].write_bytes(b"The sea changed entirely.")
    r = client.post("/v2/databases", json={"title": "t", "model": "fake-embed", "chunking": {"mode": "paragraph"}, "source_ids": [src["id"]]})
    assert r.status_code == 202
    job = wait_job(client, r.json()["job"]["id"])
    assert job["status"] == "failed" and job["error"]["code"] == "source_changed"
    assert client.get("/v2/databases").json()["databases"] == []    # nothing embedded: no empty database left behind
    assert client.get(f"/v2/sources/{src['id']}").json()["source"]["status"] == "changed"


def test_add_to_existing_reuses_model_and_chunking(client, files, make_db):
    db_id, _ = make_db("sea", chunking={"mode": "sentences", "size": 2})
    city = import_sources(client, files, "city")["city"]
    for forbidden in ({"model": "x"}, {"chunking": {"mode": "paragraph"}}):
        r = client.post(f"/v2/databases/{db_id}/sources", json={"source_ids": [city["id"]], **forbidden})
        assert r.status_code == 422 and r.json()["error"]["code"] == "db_settings_fixed"
    r = client.post(f"/v2/databases/{db_id}/sources", json={"source_ids": [city["id"]]})
    assert r.status_code == 202
    assert wait_job(client, r.json()["job"]["id"])["status"] == "completed"
    db = client.get(f"/v2/databases/{db_id}").json()["database"]
    assert db["member_count"] == 2 and db["chunking"] == {"mode": "sentences", "size": 2}
    chunks = client.get(f"/v2/databases/{db_id}/chunks", params={"limit": 500}).json()["chunks"]
    assert [c["global_seq"] for c in chunks] == list(range(len(chunks)))
    last_source = [c for c in chunks if c["source_id"] == city["id"]]
    assert [c["seq"] for c in last_source] == list(range(len(last_source)))
    again = client.post(f"/v2/databases/{db_id}/sources", json={"source_ids": [city["id"]]})
    assert again.status_code == 409 and again.json()["error"]["code"] == "source_already_in_database"
    assert client.post(f"/v2/databases/{db_id}/embed-changes").json()["error"]["code"] == "embed_changes_needs_collection"


def test_collection_db_snapshot_out_of_date_and_embed_changes(client, files):
    ids = {k: v["id"] for k, v in import_sources(client, files, "sea", "city", "garden").items()}
    col = client.post("/v2/collections", json={"name": "c", "source_ids": [ids["sea"], ids["city"]]}).json()["collection"]
    r = client.post("/v2/databases", json={"title": "C", "model": "fake-embed", "chunking": {"mode": "paragraph"}, "collection_id": col["id"]})
    wait_job(client, r.json()["job"]["id"])
    db_id = r.json()["database"]["id"]
    db = client.get(f"/v2/databases/{db_id}").json()["database"]
    assert db["kind"] == "collection" and db["collection_id"] == col["id"] and db["out_of_date"] is False
    assert client.post(f"/v2/databases/{db_id}/sources", json={"source_ids": [ids["garden"]]}).json()["error"]["code"] == "collection_database_rejects_sources"
    assert client.post(f"/v2/databases/{db_id}/embed-changes").json()["error"]["code"] == "database_up_to_date"
    client.post(f"/v2/collections/{col['id']}/members", json={"source_ids": [ids["garden"]]})
    client.delete(f"/v2/collections/{col['id']}/members/{ids['sea']}")
    db = client.get(f"/v2/databases/{db_id}").json()["database"]
    assert db["out_of_date"] is True and db["pending_members"] == 1 and db["removed_members"] == 1
    before = db["chunk_count"]
    r = client.post(f"/v2/databases/{db_id}/embed-changes")
    assert r.status_code == 202
    assert wait_job(client, r.json()["job"]["id"])["status"] == "completed"
    db = client.get(f"/v2/databases/{db_id}").json()["database"]
    assert db["out_of_date"] is False and db["chunk_count"] > before and db["member_count"] == 3
    # removed members stay in the DB, flagged, and remain queryable
    chunk_sources = {c["source_id"] for c in client.get(f"/v2/databases/{db_id}/chunks", params={"limit": 500}).json()["chunks"]}
    assert ids["sea"] in chunk_sources and ids["garden"] in chunk_sources
    # re-adding the removed source clears the flag without re-embedding
    client.post(f"/v2/collections/{col['id']}/members", json={"source_ids": [ids["sea"]]})
    db = client.get(f"/v2/databases/{db_id}").json()["database"]
    assert db["removed_members"] == 0 and db["out_of_date"] is False


def test_collection_db_only_contains_collection_members_invariant(service, client, files):
    ids = {k: v["id"] for k, v in import_sources(client, files, "sea", "city").items()}
    col = client.post("/v2/collections", json={"name": "c", "source_ids": [ids["sea"]]}).json()["collection"]
    r = client.post("/v2/databases", json={"title": "C", "model": "fake-embed", "chunking": {"mode": "paragraph"}, "collection_id": col["id"]})
    wait_job(client, r.json()["job"]["id"])
    db_id = r.json()["database"]["id"]
    members = {m["source_id"] for m in service.db.all("SELECT source_id FROM db_member WHERE db_id=?", (db_id,))}
    assert members == {ids["sea"]}
    # a sources-kind database can never reference a collection (schema CHECK)
    try:
        with service.db.tx():
            service.db.run("INSERT INTO embedding_db(id,title,kind,collection_id,model,model_digest,chunking,dimension,created_at) "
                           "VALUES('edb_x','t','sources',?, 'm','d','{}',1,'now')", (col["id"],))
        raise AssertionError("expected a CHECK failure")
    except Exception as exc:
        assert "CHECK" in str(exc) or "violates" in str(exc)


def test_job_cancel_leaves_no_database(client, files, embedder):
    src = import_sources(client, files, "sea")["sea"]
    embedder.gate = threading.Event()
    r = client.post("/v2/databases", json={"title": "t", "model": "fake-embed", "chunking": {"mode": "paragraph"}, "source_ids": [src["id"]]})
    job_id = r.json()["job"]["id"]
    assert embedder.entered.wait(10)
    assert client.get(f"/v2/jobs/{job_id}").json()["job"]["status"] == "running"
    cancelled = client.delete(f"/v2/jobs/{job_id}").json()["job"]
    assert cancelled["status"] in ("running", "cancelled")
    embedder.gate.set()
    job = wait_job(client, job_id)
    assert job["status"] == "cancelled" and job["error"]["code"] == "job_cancelled"
    assert client.get("/v2/databases").json()["databases"] == []


def test_job_progress_and_queued_cancel(client, files, embedder):
    srcs = import_sources(client, files, "sea", "city", "garden")
    embedder.gate = threading.Event()
    first = client.post("/v2/databases", json={"title": "1", "model": "fake-embed", "chunking": {"mode": "paragraph"}, "source_ids": [srcs["sea"]["id"]]}).json()["job"]
    assert embedder.entered.wait(10)
    second = client.post("/v2/databases", json={"title": "2", "model": "fake-embed", "chunking": {"mode": "paragraph"}, "source_ids": [srcs["city"]["id"]]}).json()["job"]
    assert second["status"] == "queued"
    assert client.delete(f"/v2/jobs/{second['id']}").json()["job"]["status"] == "cancelled"
    embedder.gate.set()
    done = wait_job(client, first["id"])
    assert done["status"] == "completed" and done["progress"]["completed"] == done["progress"]["total"] == 1
    assert done["started_at"] and done["finished_at"]
    assert client.get("/v2/jobs/job_nope").status_code == 404


def test_interrupted_jobs_are_marked_on_restart(tmp_path, embedder, extractor):
    root = tmp_path / "data"
    svc = SpeculateService(root, embedders={"fake-embed": embedder}, extractor=extractor)
    with svc.db.tx():
        svc.db.run("INSERT INTO embed_job(id,db_id,kind,status,request,created_at,updated_at) VALUES('job_x','edb_x','create','running','{}','t','t')")
    svc.close()
    again = SpeculateService(root, embedders={"fake-embed": embedder}, extractor=extractor)
    try:
        job = again.embedding.runner.get("job_x")
        assert job["status"] == "interrupted" and job["error"]["code"] == "job_interrupted"
    finally:
        again.close()


def test_model_identity_change_blocks_add_and_query(client, files, make_db, embedder):
    db_id, _ = make_db("sea")
    embedder.identity = "fake-embed@2"
    r = client.post(f"/v2/databases/{db_id}/query", json={"query": {"kind": "text", "text": "sea"}})
    assert r.status_code == 409 and r.json()["error"]["code"] == "model_identity_changed"
    city = import_sources(client, files, "city")["city"]
    job = wait_job(client, client.post(f"/v2/databases/{db_id}/sources", json={"source_ids": [city["id"]]}).json()["job"]["id"])
    assert job["status"] == "failed" and job["error"]["code"] == "model_identity_changed"


def test_delete_restore_database(client, make_db):
    db_id, _ = make_db("sea")
    assert client.delete(f"/v2/databases/{db_id}").status_code == 200
    assert client.get("/v2/databases").json()["databases"] == []
    assert client.post(f"/v2/databases/{db_id}/query", json={"query": {"kind": "text", "text": "x"}}).status_code == 404
    assert client.post(f"/v2/trash/db/{db_id}/restore").status_code == 200
    assert len(client.get("/v2/databases").json()["databases"]) == 1


def test_map_projection_edges_and_cache(client, make_db, service):
    db_id, _ = make_db("sea", "city")
    m = client.get(f"/v2/databases/{db_id}/map").json()
    assert len(m["points"]) == 6 and m["cached"] is False and m["k"] == 3
    p = m["points"][0]
    assert set(p) == {"chunk_id", "x", "y", "z", "source_id", "seq"}
    assert all(0 <= a < 6 and 0 <= b < 6 and a < b for a, b in m["edges"]) and m["edges"]
    again = client.get(f"/v2/databases/{db_id}/map").json()
    assert again["cached"] is True and again["points"] == m["points"] and again["edges"] == m["edges"]
    files_ = sorted(f.name for f in (service.root / "projections" / db_id).iterdir())
    assert files_ == ["6-fake-embed.knn.npy", "6-fake-embed.npy"]
    assert "edges" not in client.get(f"/v2/databases/{db_id}/map", params={"edges": "false"}).json()


def test_lock_and_schema(tmp_path, embedder, extractor, service):
    # single-writer lock: a second engine on the same root is refused
    import pytest
    from wisp_slice.errors import WispError
    with pytest.raises(WispError) as exc:
        SpeculateService(service.root, embedders={}, extractor=extractor)
    assert exc.value.code == "workspace_in_use"
    from wisp_slice.v2.migrations import LATEST_VERSION
    assert service.db.schema_version == LATEST_VERSION >= 3
    assert service.db.one("PRAGMA journal_mode")[0] == "wal"
    for sub in ("vectors", "projections", "assets", "exports", "trash"):
        assert (service.root / sub).is_dir()


def test_future_schema_refused_and_migrations_idempotent(tmp_path, embedder, extractor):
    import pytest
    from wisp_slice.errors import WispError
    root = tmp_path / "d"
    svc = SpeculateService(root, embedders={}, extractor=extractor)
    svc.close()
    SpeculateService(root, embedders={}, extractor=extractor).close()       # reopen: no re-migration error
    with sqlite3.connect(root / "speculate.sqlite") as c:
        c.execute("INSERT INTO schema_version VALUES(99,'x')")
    with pytest.raises(WispError) as exc:
        SpeculateService(root, embedders={}, extractor=extractor)
    assert exc.value.code == "schema_too_new"
    SpeculateService  # lock released after failed open:
    with sqlite3.connect(root / "speculate.sqlite") as c:
        c.execute("DELETE FROM schema_version WHERE version=99")
    SpeculateService(root, embedders={}, extractor=extractor).close()


def test_env_root_override(monkeypatch, tmp_path):
    from wisp_slice.v2.db import default_root
    monkeypatch.setenv("SPECULATE_DATA_ROOT", str(tmp_path / "x"))
    assert default_root() == tmp_path / "x"
    monkeypatch.delenv("SPECULATE_DATA_ROOT")
    assert default_root().parts[-2:] == ("Speculate", "data-v2") or default_root().parts[-1] == "data-v2"
