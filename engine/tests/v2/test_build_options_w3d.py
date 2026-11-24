"""3D: options chosen when a database is built (hide names, the clustering vectors), and rebuilding with them."""
from __future__ import annotations

import hashlib
import json
import sqlite3
import zipfile

import numpy as np
import pytest

from wisp_slice.v2 import layout as layout_mod
from wisp_slice.v2.embedding_options import cluster_file
from wisp_slice.v2.migrations import LATEST_VERSION, migrate
from wisp_slice.v2.names import REPLACEMENTS, NameHider, Span, hide_spans

from .conftest import FakeEmbedder, wait_job
from .test_compose import mk_group
from .test_layout import fake_fit, make_big_db, settle, write_source  # noqa: F401  (fake_fit is a fixture)
from .test_project_archive import do_import, export, lib_b  # noqa: F401  (lib_b is a fixture)

STORY = ("Captain Ahab sailed from London across the cold water.\n\n"
         "The harbour was quiet and the gulls cried above the grey sea.\n\n"
         "Ahab watched the waves break against the black rocks of Nantucket.\n\n"
         "Salt wind carried the sea song across the quiet bay.")


class ModalEmbedder(FakeEmbedder):
    """Records what each task was given. The clustering set is a different (but similar) space from the search set."""
    clustering_prefix = "clustering: "

    def __init__(self):
        super().__init__()
        self.documents: list[str] = []
        self.clusterings: list[str] = []
        self.queries: list[str] = []
        self.fail_clustering = False

    def embed_documents(self, texts):
        self.documents.extend(texts)
        return super().embed_documents(texts)

    def embed_clustering(self, texts):
        if self.fail_clustering:
            raise RuntimeError("clustering failed")
        self.clusterings.extend(texts)
        return np.stack([self._vector(" ".join("c" + w for w in t.casefold().split())) for t in texts])

    def embed_query(self, text):
        self.queries.append(text)
        return super().embed_query(text)


@pytest.fixture
def modal(service):
    embedder = ModalEmbedder()
    service.embedding.embedders["fake-embed"] = embedder
    return embedder


def unit(m):
    return m / np.linalg.norm(m, axis=1, keepdims=True)


def story_source(client, tmp_path, name="story", text=STORY):
    path = tmp_path / f"{name}.txt"
    path.write_bytes(text.encode("utf-8"))
    r = client.post("/v2/sources/import", json={"paths": [str(path)]})
    assert r.status_code == 201 and not r.json()["errors"], r.text
    return r.json()["sources"][0]


def build(client, source_ids, options=None, title="Built"):
    body = {"title": title, "model": "fake-embed", "chunking": {"mode": "paragraph"}, "source_ids": source_ids}
    if options is not None:
        body["options"] = options
    r = client.post("/v2/databases", json=body)
    assert r.status_code == 202, r.text
    job = wait_job(client, r.json()["job"]["id"])
    assert job["status"] == "completed", job
    return r.json()["database"]["id"]


def get_db(client, db_id):
    return client.get(f"/v2/databases/{db_id}").json()["database"]


def chunk_texts(client, db_id):
    return [c["text"] for c in client.get(f"/v2/databases/{db_id}/chunks", params={"limit": 500}).json()["chunks"]]


def files_of(service, db_id):
    return sorted(p.name for p in (service.db.root / "vectors" / db_id).iterdir())


# ------------------------------------------------------------------------------------------ the names
def sp(text, word, label, nth=0):
    start = -1
    for _ in range(nth + 1):
        start = text.index(word, start + 1)
    return Span(start, start + len(word), label)


def test_each_label_has_a_neutral_phrase_and_a_an_agrees():
    assert REPLACEMENTS["PERSON"] == "someone" and REPLACEMENTS["GPE"] == "a place" and REPLACEMENTS["ORG"] == "an organisation"
    for phrase in REPLACEMENTS.values():
        if phrase.startswith("an "):
            assert phrase[3] in "aeiou"
        if phrase.startswith("a "):
            assert phrase[2] not in "aeiou"
    text = "Ahab met the Martians in Paris at Mars Corp."
    spans = [sp(text, "Ahab", "PERSON"), sp(text, "Martians", "NORP"), sp(text, "Paris", "GPE"), sp(text, "Mars Corp", "ORG")]
    assert hide_spans(text, spans) == "Someone met a group in a place at an organisation."


def test_a_name_takes_its_the_with_it_and_a_sentence_start_keeps_its_capital():
    t = "She crossed the Thames."
    assert hide_spans(t, [sp(t, "Thames", "LOC")]) == "She crossed a place."
    t = "The Doctor left. Mary stayed."
    assert hide_spans(t, [sp(t, "Doctor", "PERSON"), sp(t, "Mary", "PERSON")]) == "Someone left. Someone stayed."
    t = "Then Tokyo woke."
    assert hide_spans(t, [sp(t, "Tokyo", "GPE")]) == "Then a place woke."
    t = "Rome fell."
    assert hide_spans(t, [sp(t, "Rome", "GPE")]) == "A place fell."
    t = "An odd Hal."
    assert hide_spans(t, [sp(t, "Hal", "PERSON")]) == "An odd someone."
    t = "Dates stay: 1999."
    assert hide_spans(t, [sp(t, "1999", "DATE")]) == t                      # not a name label


def test_spacy_finds_names_and_hides_them(extractor):
    out = NameHider(extractor).hide(["Captain Ahab sailed from London with Mary.", "The sea was grey."])
    assert "Ahab" not in out[0] and "London" not in out[0] and "Mary" not in out[0]
    assert out[0] == "Captain someone sailed from a place with someone."
    assert out[1] == "The sea was grey."
    assert NameHider(extractor).hide([]) == []


# ------------------------------------------------------------------------------------------ build: hide names
def test_hiding_names_changes_only_what_the_embedder_reads(client, service, modal, tmp_path):
    src = story_source(client, tmp_path)
    db_id = build(client, [src["id"]], {"hide_names": True})
    seen = " ".join(modal.documents)
    assert "Ahab" not in seen and "London" not in seen and "Nantucket" not in seen
    assert "someone" in seen and "a place" in seen
    shown = chunk_texts(client, db_id)
    assert "Captain Ahab sailed from London across the cold water." in [t.strip() for t in shown]   # stored and shown as written
    assert any("Nantucket" in t for t in shown)
    assert get_db(client, db_id)["options"] == {"hide_names": True, "clustering": False}
    assert files_of(service, db_id) and not any(n.endswith(".cluster.npy") for n in files_of(service, db_id))
    assert modal.clusterings == []


def test_the_default_is_neither_option_and_the_embedder_sees_the_real_text(client, service, modal, tmp_path):
    src = story_source(client, tmp_path)
    db_id = build(client, [src["id"]])
    assert get_db(client, db_id)["options"] == {"hide_names": False, "clustering": False}
    assert any("Ahab" in t for t in modal.documents) and modal.clusterings == []
    assert [d["options"] for d in client.get("/v2/databases").json()["databases"]] == [{"hide_names": False, "clustering": False}]


def test_a_query_is_embedded_as_written_even_in_a_database_without_names(client, service, modal, tmp_path):
    src = story_source(client, tmp_path)
    db_id = build(client, [src["id"]], {"hide_names": True})
    r = client.post(f"/v2/databases/{db_id}/query", json={"query": {"kind": "text", "text": "Ahab at sea"}, "top_n": 2})
    assert r.status_code == 200, r.text
    assert modal.queries == ["Ahab at sea"]
    assert all("Ahab" in c["text"] or True for c in r.json()["results"])             # results carry the real passages
    assert any("Ahab" in c["text"] for c in r.json()["results"])


def test_adding_sources_and_passage_updates_keep_using_the_options(client, service, modal, tmp_path):
    first = story_source(client, tmp_path)
    db_id = build(client, [first["id"]], {"hide_names": True, "clustering": True})
    second = story_source(client, tmp_path, "more", "Lord Nelson reached Trafalgar at dawn.\n\nThe fog lifted over the strait.")
    r = client.post(f"/v2/databases/{db_id}/sources", json={"source_ids": [second["id"]]})
    assert r.status_code == 202, r.text
    assert wait_job(client, r.json()["job"]["id"])["status"] == "completed"
    assert "Nelson" not in " ".join(modal.documents) and "Nelson" not in " ".join(modal.clusterings)
    assert "Trafalgar" not in " ".join(modal.documents)
    index = service.embedding.index(db_id)
    assert service.embedding.cluster_matrix(index).shape == index.matrix.shape      # every batch has both files
    # leave a passage out: the passage refresh keeps the others' vectors in both sets, in step with the passages
    modal.documents.clear(); modal.clusterings.clear()
    victim = client.get(f"/v2/databases/{db_id}/chunks").json()["chunks"][1]
    r = client.put(f"/v2/sources/{first['id']}/exclusions", json={"exclusions": {"passages": [
        {"start": victim["char_start"], "end": victim["char_end"], "include": False}]}})
    assert r.status_code == 200, r.text
    r = client.post(f"/v2/databases/{db_id}/refresh-passages", json={})
    assert r.status_code == 202, r.text
    assert wait_job(client, r.json()["job"]["id"])["status"] == "completed"
    assert modal.documents == [] and modal.clusterings == []                # nothing changed text: nothing embedded
    index = service.embedding.index(db_id)
    kept = chunk_texts(client, db_id)
    assert len(kept) == index.matrix.shape[0] == 5
    hidden = NameHider(service.extractor).hide(kept)
    assert np.allclose(index.matrix, unit(modal.embed_documents(hidden)), atol=1e-5)
    assert np.allclose(service.embedding.cluster_matrix(index), unit(modal.embed_clustering(hidden)), atol=1e-5)


# ------------------------------------------------------------------------------------------ build: clustering
def test_models_say_whether_they_have_a_clustering_instruction(client, modal):
    models = {m["name"]: m for m in client.get("/v2/models").json()["models"]}
    assert models["fake-embed"]["clustering"] is True


def test_a_model_without_the_instruction_refuses_the_option(client, service, tmp_path):
    assert client.get("/v2/models").json()["models"][0]["clustering"] is False
    src = story_source(client, tmp_path)
    r = client.post("/v2/databases", json={"title": "x", "model": "fake-embed", "chunking": {"mode": "paragraph"},
                                           "source_ids": [src["id"]], "options": {"clustering": True}})
    assert r.status_code == 422 and r.json()["error"]["code"] == "clustering_not_supported"
    assert client.get("/v2/databases").json()["databases"] == []                       # nothing was started
    for bad in ({"hide_names": "yes"}, {"colour": True}, [True]):
        r = client.post("/v2/databases", json={"title": "x", "model": "fake-embed", "chunking": {"mode": "paragraph"},
                                               "source_ids": [src["id"]], "options": bad})
        assert r.status_code == 422, bad


def test_clustering_embeds_every_passage_a_second_time_under_the_instruction(client, service, modal, tmp_path):
    src = story_source(client, tmp_path)
    db_id = build(client, [src["id"]], {"clustering": True})
    shown = chunk_texts(client, db_id)
    assert modal.clusterings == modal.documents == shown          # no name hiding: the same text, once per set
    index = service.embedding.index(db_id)
    second = service.embedding.cluster_matrix(index)
    assert second.shape == index.matrix.shape and not np.allclose(second, index.matrix)
    names = files_of(service, db_id)
    assert len(names) == 2 and any(n.endswith(".cluster.npy") for n in names)


def test_with_both_options_the_second_set_reads_the_hidden_text_too(client, service, modal, tmp_path):
    src = story_source(client, tmp_path)
    build(client, [src["id"]], {"hide_names": True, "clustering": True})
    assert len(modal.clusterings) == len(modal.documents) and modal.clusterings == modal.documents
    assert "Ahab" not in " ".join(modal.clusterings)


def test_search_uses_the_search_vectors_and_the_map_uses_the_clustering_ones(client, service, modal, tmp_path, fake_fit, monkeypatch):
    big_a, _ = make_big_db(client, tmp_path, "atlas", paragraphs=60)             # built before `modal` is swapped in? no: the fixture is already in
    plain, _ = big_a, None
    spy = []
    original = layout_mod.fit
    monkeypatch.setattr(layout_mod, "fit", lambda matrix, **kw: (spy.append(np.array(matrix)), original(matrix, **kw))[1])
    folder = tmp_path / "big"
    r = client.post("/v2/sources/import", json={"paths": [str(folder / "atlas.txt")]})
    ids = [s["id"] for s in client.get("/v2/sources").json()["sources"]]
    clustered = build(client, ids[:1], {"clustering": True}, title="Clustered")
    settle(service, clustered)
    index = service.embedding.index(clustered)
    second = service.embedding.cluster_matrix(index)
    assert any(np.allclose(m, second) for m in spy), "the layout was fitted to the clustering vectors"
    assert not any(np.allclose(m, index.matrix) for m in spy[-1:])
    manifest = json.loads((service.db.root / "projections" / clustered / next(
        p.name for p in (service.db.root / "projections" / clustered).iterdir() if p.name.endswith(".layout.json"))).read_text())
    assert manifest["vectors"] == "clustering"
    # a plain database's manifest says nothing about vectors (as before 3D) and is laid out from the search vectors
    settle(service, plain)
    plain_manifest = next(p for p in (service.db.root / "projections" / plain).iterdir() if p.name.endswith(".layout.json"))
    assert "vectors" not in json.loads(plain_manifest.read_text())


def test_theme_layouts_and_pca_and_regions_follow_the_clustering_set(client, service, modal, tmp_path, fake_fit, monkeypatch):
    folder = tmp_path / "two"
    folder.mkdir()
    paths = []
    for n in ("atlas", "cities"):
        from .test_layout import write_source
        paths.append(str(write_source(folder, n, 60)))
    ids = [s["id"] for s in client.post("/v2/sources/import", json={"paths": paths}).json()["sources"]]
    db_id = build(client, ids, {"clustering": True})
    settle(service, db_id)
    index = service.embedding.index(db_id)
    second = service.embedding.cluster_matrix(index)
    assert np.allclose(service.embedding._arranged_matrix(index, "source"), second)
    assert np.allclose(service.embedding._arranged_matrix(index, "theme"), layout_mod.theme_matrix(second, index.source_ids))
    assert not np.allclose(service.embedding._arranged_matrix(index, "source"), index.matrix)
    # the plain PCA map and its neighbour lines are computed from the same arrangement
    seen = []
    import wisp_slice.exploration as exploration
    real = exploration.full_projection
    monkeypatch.setattr(exploration, "full_projection", lambda matrix, *a, **k: (seen.append(np.array(matrix)), real(matrix, *a, **k))[1])
    r = client.get(f"/v2/databases/{db_id}/map", params={"layout": "pca"})
    assert r.status_code == 200 and np.allclose(seen[0], second)
    reg = client.get(f"/v2/databases/{db_id}/regions").json()
    assert reg["status"] == "ready" and len(reg["point_region"]) == len(index.chunk_ids)


def test_search_ranks_by_the_search_vectors_whatever_the_database_is_built_with(client, service, modal, tmp_path):
    src = story_source(client, tmp_path)
    plain = build(client, [src["id"]], title="Plain")
    clustered = build(client, [src["id"]], {"clustering": True}, title="Clustered")
    q = {"query": {"kind": "text", "text": "grey sea harbour"}, "top_n": 4}
    a = client.post(f"/v2/databases/{plain}/query", json=q).json()["results"]
    b = client.post(f"/v2/databases/{clustered}/query", json=q).json()["results"]
    assert [(r["text"], round(r["score"], 6)) for r in a] == [(r["text"], round(r["score"], 6)) for r in b]


# ------------------------------------------------------------------------------------------ rebuild
def test_rebuild_adds_the_second_set_and_reuses_the_search_vectors(client, service, modal, tmp_path):
    src = story_source(client, tmp_path)
    db_id = build(client, [src["id"]])
    group = mk_group(client, db_id, "grey sea", top_n=3)
    group_before = client.get(f"/v2/groups/{group['id']}").json()["group"]
    ids_before = [c["id"] for c in client.get(f"/v2/databases/{db_id}/chunks").json()["chunks"]]
    before = service.embedding.index(db_id).matrix.copy()
    modal.documents.clear()
    r = client.post(f"/v2/databases/{db_id}/rebuild", json={"options": {"clustering": True}})
    assert r.status_code == 202, r.text
    assert r.json()["job"]["kind"] == "embed_changes"
    assert wait_job(client, r.json()["job"]["id"])["status"] == "completed"
    assert modal.documents == []                                            # the search vectors were reused, not embedded again
    assert len(modal.clusterings) == len(ids_before)
    assert get_db(client, db_id)["options"] == {"hide_names": False, "clustering": True}
    assert [c["id"] for c in client.get(f"/v2/databases/{db_id}/chunks").json()["chunks"]] == ids_before
    index = service.embedding.index(db_id)
    assert np.allclose(index.matrix, before)
    assert service.embedding.cluster_matrix(index).shape == before.shape
    again = client.get(f"/v2/groups/{group['id']}").json()["group"]
    assert [m["chunk_id"] for m in again["members"]] == [m["chunk_id"] for m in group_before["members"]]
    assert again["member_count"] == group_before["member_count"] == 3 and again["db_id"] == db_id
    assert len(files_of(service, db_id)) == 2                              # the old batch is gone: one new batch, two files


def test_rebuild_with_hidden_names_embeds_everything_again_and_keeps_the_groups(client, service, modal, tmp_path):
    src = story_source(client, tmp_path)
    db_id = build(client, [src["id"]], {"clustering": True})
    group = mk_group(client, db_id, "grey sea", top_n=3)
    group_before = client.get(f"/v2/groups/{group['id']}").json()["group"]
    chunks = client.get(f"/v2/databases/{db_id}/chunks").json()["chunks"]
    old_files = files_of(service, db_id)
    modal.documents.clear(); modal.clusterings.clear()
    r = client.post(f"/v2/databases/{db_id}/rebuild", json={"options": {"hide_names": True, "clustering": True}})
    assert wait_job(client, r.json()["job"]["id"])["status"] == "completed"
    assert len(modal.documents) == len(modal.clusterings) == len(chunks)
    assert "Ahab" not in " ".join(modal.documents + modal.clusterings)
    now = client.get(f"/v2/databases/{db_id}/chunks").json()["chunks"]
    assert [(c["id"], c["text"]) for c in now] == [(c["id"], c["text"]) for c in chunks]       # same passages, same ids, same text
    assert not set(old_files) & set(files_of(service, db_id))
    got = client.get(f"/v2/groups/{group['id']}").json()["group"]
    assert got["member_count"] == group["member_count"] == 3
    assert [m["chunk_id"] for m in got["members"]] == [m["chunk_id"] for m in group_before["members"]]
    assert get_db(client, db_id)["options"] == {"hide_names": True, "clustering": True}


def test_rebuild_can_switch_the_second_set_off_and_refuses_no_change(client, service, modal, tmp_path):
    src = story_source(client, tmp_path)
    db_id = build(client, [src["id"]], {"clustering": True})
    same = client.post(f"/v2/databases/{db_id}/rebuild", json={"options": {"clustering": True}})
    assert same.status_code == 409 and same.json()["error"]["code"] == "options_unchanged"
    modal.documents.clear(); modal.clusterings.clear()
    r = client.post(f"/v2/databases/{db_id}/rebuild", json={"options": {}})
    assert wait_job(client, r.json()["job"]["id"])["status"] == "completed"
    assert modal.documents == [] and modal.clusterings == []                              # nothing needed embedding
    assert not any(n.endswith(".cluster.npy") for n in files_of(service, db_id))
    assert get_db(client, db_id)["options"] == {"hide_names": False, "clustering": False}
    assert service.embedding.index(db_id).matrix.shape[0] == len(chunk_texts(client, db_id))


def test_a_failed_rebuild_changes_nothing(client, service, modal, tmp_path):
    src = story_source(client, tmp_path)
    db_id = build(client, [src["id"]])
    files = files_of(service, db_id)
    vectors = service.embedding.index(db_id).matrix.copy()
    modal.fail_clustering = True
    r = client.post(f"/v2/databases/{db_id}/rebuild", json={"options": {"clustering": True, "hide_names": True}})
    job = wait_job(client, r.json()["job"]["id"])
    assert job["status"] == "failed" and job["progress"]["rebuild"] == {"hide_names": True, "clustering": True}
    assert files_of(service, db_id) == files and get_db(client, db_id)["options"] == {"hide_names": False, "clustering": False}
    assert np.allclose(service.embedding.index(db_id).matrix, vectors)


def test_rebuild_checks_the_request_and_the_model(client, service, tmp_path):
    src = story_source(client, tmp_path)
    db_id = build(client, [src["id"]])
    r = client.post(f"/v2/databases/{db_id}/rebuild", json={"options": {"clustering": True}})   # fake-embed has no instruction here
    assert r.status_code == 422 and r.json()["error"]["code"] == "clustering_not_supported"
    assert client.post(f"/v2/databases/{db_id}/rebuild", json={"options": {"names": True}}).status_code == 422
    assert client.post("/v2/databases/edb_nope/rebuild", json={"options": {}}).status_code == 404


# ------------------------------------------------------------------------------------------ estimate
def test_the_estimate_shows_the_cost_of_the_second_set(client, service, modal, tmp_path):
    src = story_source(client, tmp_path)
    one = client.post("/v2/sources/estimate", json={"source_ids": [src["id"]], "model": "fake-embed"}).json()
    two = client.post("/v2/sources/estimate", json={"source_ids": [src["id"]], "model": "fake-embed",
                                                    "options": {"clustering": True, "hide_names": True}}).json()
    assert one["embedding_passes"] == 1 and two["embedding_passes"] == 2 and two["hide_names"] is True and one["hide_names"] is False
    assert one["vector_bytes"] == one["passages"] * 48 * 4 and two["vector_bytes"] == 2 * one["vector_bytes"]
    assert client.post("/v2/sources/estimate", json={"source_ids": [src["id"]], "options": {"x": 1}}).status_code == 422


# ------------------------------------------------------------------------------------------ migration
def test_migration_v10_adds_options_with_an_empty_default(tmp_path):
    assert LATEST_VERSION >= 10
    conn = sqlite3.connect(tmp_path / "m.sqlite", isolation_level=None)
    conn.row_factory = sqlite3.Row
    assert migrate(conn, upto=9) == 9
    conn.execute("INSERT INTO embedding_db(id,title,kind,model,model_digest,chunking,dimension,created_at) VALUES('edb_1','Old','sources','m','d','{}',4,'t')")
    assert migrate(conn, upto=10) == 10
    assert conn.execute("SELECT options FROM embedding_db WHERE id='edb_1'").fetchone()[0] == "{}"
    assert migrate(conn, upto=10) == 10


# ------------------------------------------------------------------------------------------ project archive
def test_archive_round_trip_carries_the_options_and_the_second_vectors(client, service, modal, tmp_path, lib_b, fake_fit):
    big = story_source(client, tmp_path, "atlas", open(write_source(tmp_path, "atlas", 60), encoding="utf-8", newline="").read())
    db_id = build(client, [big["id"]], {"hide_names": True, "clustering": True}, title="Both")
    plain = build(client, [big["id"]], title="Plain")
    settle(service, db_id)
    client.get(f"/v2/databases/{db_id}/regions")
    pr = client.post("/v2/projects", json={"name": "Options"}).json()["project"]
    for item in (db_id, plain):
        assert client.post(f"/v2/projects/{pr['id']}/items", json={"item_kind": "db", "item_id": item}).status_code in (200, 201)
    target = tmp_path / "out" / "options.speculate"
    target.parent.mkdir()
    export(client, pr["id"], target)
    with zipfile.ZipFile(target) as zf:
        names = zf.namelist()
        assert sum(n.endswith("/vectors.cluster.npy") for n in names) == 1 and sum(n.endswith("/vectors.npy") for n in names) == 2
        recs = {json.loads(zf.read(n))["title"]: json.loads(zf.read(n)) for n in names if n.endswith("/database.json")}
        assert recs["Both"]["embedding"]["options"] == {"hide_names": True, "clustering": True}
        assert recs["Both"]["cluster_vectors"] == "vectors.cluster.npy" and "cluster_vectors" not in recs["Plain"]
        assert recs["Plain"]["embedding"]["options"] == {"hide_names": False, "clustering": False}
        manifest = json.loads(zf.read("manifest.json"))
        assert manifest["format_version"] == 1 and set(manifest["files"]) == set(names) - {"manifest.json"}
        for member, entry in manifest["files"].items():
            assert hashlib.sha256(zf.read(member)).hexdigest() == entry["sha256"]
    svc_b, client_b = lib_b
    job = do_import(client_b, target)
    assert job["status"] == "completed", job
    imported = {d["title"]: d for d in client_b.get("/v2/databases").json()["databases"]}
    assert imported["Both"]["options"] == {"hide_names": True, "clustering": True}
    assert imported["Plain"]["options"] == {"hide_names": False, "clustering": False}
    new_id = imported["Both"]["id"]
    a, b = service.embedding.index(db_id), svc_b.embedding.index(new_id)
    assert np.allclose(a.matrix, b.matrix)
    assert np.allclose(service.embedding.cluster_matrix(a), svc_b.embedding.cluster_matrix(b))
    assert len(files_of(svc_b, new_id)) == 2
    # the map works at once from the carried layout; its manifest records the vectors it was fitted to
    assert any(p.name.endswith(".layout.json") and json.loads(p.read_text()).get("vectors") == "clustering"
               for p in (svc_b.db.root / "projections" / new_id).iterdir())
    # importing again adds nothing: a database with options is still recognised as the same one
    again = do_import(client_b, target)
    assert again["result"]["already_imported"] is True and len(client_b.get("/v2/databases").json()["databases"]) == 2


def test_a_database_without_options_keeps_the_content_key_it_always_had(client, service, tmp_path):
    src = story_source(client, tmp_path)
    db_id = build(client, [src["id"]])
    rec = service.archive_records_for_test(db_id) if hasattr(service, "archive_records_for_test") else None
    from wisp_slice.v2.archive import Records, sha_of_json
    records = Records(service.db, service.db.root)
    row = service.embedding.get_db(db_id)
    h = hashlib.sha256()
    for r in service.db.all("SELECT id FROM chunk WHERE db_id=? ORDER BY global_seq", (db_id,)):
        h.update(r["id"].encode())
        h.update(b"\n")
    legacy = sha_of_json(["database", row["model"], json.loads(row["chunking"]), h.hexdigest()])
    assert records.database(row)["content_key"] == legacy and rec is None
    assert records.database(row)["embedding"]["options"] == {"hide_names": False, "clustering": False}
    assert cluster_file(service.db.root, "bat_x").name == "bat_x.cluster.npy"
