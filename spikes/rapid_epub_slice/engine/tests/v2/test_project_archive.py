"""Project export and import (.speculate archives): round trip, merge into a library that has some of it, refusals."""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import zipfile
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

from wisp_slice.service import create_app
from wisp_slice.storage import CacheStore
from wisp_slice.v2 import SpeculateService
from wisp_slice.v2 import archive as archive_mod

from .conftest import FakeEmbedder, FakeV1Engine, wait_job
from .test_compose import TEXT, cycle, mk_group, mk_text, mk_variant
from .test_format_layer import FULL_MARKS, TEXT_FX
from .test_layout import fake_fit, make_big_db, settle  # noqa: F401  (fake_fit is a fixture)
from .zines.conftest import png_bytes
from .zines.test_zines_v2 import put_pages, v2_zine


# ----------------------------------------------------------------------------------------------- helpers
def make_client(tmp_path, service, name="b"):
    store = CacheStore(tmp_path / f"old-v1-root-{name}")
    app = create_app(FakeV1Engine(store), cache_store=store)
    app.state.speculate = service
    return TestClient(app)


@pytest.fixture
def lib_b(tmp_path, extractor):
    """A second, clean library: the other computer."""
    svc = SpeculateService(tmp_path / "data-b", embedders={"fake-embed": FakeEmbedder()}, extractor=extractor)
    yield svc, make_client(tmp_path, svc)
    svc.close()


def run_job(client, response, timeout=120):
    assert response.status_code == 202, response.text
    return wait_job(client, response.json()["job"]["id"], timeout)


def export(client, project_id, path, include_book_files=True):
    job = run_job(client, client.post("/v2/project-archives/export", json={
        "project_id": project_id, "path": str(path), "include_book_files": include_book_files}))
    assert job["status"] == "completed", job
    prog = job["progress"]
    assert prog["completed"] <= prog["total"], prog  # never "42 of 41"
    assert prog["completed"] == prog["total"], prog  # the total is the real number of steps
    return job["result"]


def do_import(client, path):
    return run_job(client, client.post("/v2/project-archives/import", json={"path": str(path)}))


def rows(service, sql, params=()):
    return [dict(r) for r in service.db.all(sql, params)]


def build_library(client, service, tmp_path):
    """A library with one of everything, gathered into a project."""
    big_id, _ = make_big_db(client, tmp_path, "atlas", paragraphs=64)
    settle(service, big_id)
    client.get(f"/v2/databases/{big_id}/regions")                       # the regions file is written
    folder = tmp_path / "library"
    folder.mkdir(exist_ok=True)
    (folder / "sea.txt").write_bytes(b"The grey sea rolled under the pale harbour light.\n\nGulls cried above the cold water.\n\n"
                                     b"A lonely lighthouse watched the violent waves break against black rocks.\n\n"
                                     b"Salt wind carried the sea song across the quiet bay.")
    (folder / "city.txt").write_bytes(b"Fog filled the neon city streets.\n\nTaxis hummed past silent towers.\n\n"
                                      b"Bright signs flickered above the wet pavement tonight.")
    r = client.post("/v2/sources/import", json={"paths": [str(folder / "sea.txt"), str(folder / "city.txt")]})
    srcs = r.json()["sources"]
    for s in srcs:
        client.patch(f"/v2/sources/{s['id']}", json={"authors": ["A. Poet"], "tags": ["Sea", "shared"],
                                                      "metadata": {"year": "1901", "place": "Lisbon"}})
    col = client.post("/v2/collections", json={"name": "Harbour books", "description": "two books", "tags": ["shared"],
                                               "source_ids": [s["id"] for s in srcs]}).json()["collection"]
    r = client.post("/v2/databases", json={"title": "Harbour", "model": "fake-embed", "chunking": {"mode": "paragraph"},
                                           "collection_id": col["id"], "tags": ["Sea"]})
    assert wait_job(client, r.json()["job"]["id"])["status"] == "completed"
    db_id = r.json()["database"]["id"]
    group = mk_group(client, db_id, "sea light", top_n=4, excluded=None, name="Sea group")
    # a text with a bound variant, swaps, a child variant, and every effect setting
    t = mk_text(client, TEXT, title="Harbour Poem", authors=["Me"], tags=["Poem", "shared"], metadata={"note": "draft"})
    v = mk_variant(client, t["id"], name="Swapped", group_id=group["id"])
    rev, text = 0, v["current_text"]
    for word in ("wind", "boat", "pier"):
        a = text.index(word)
        r = cycle(client, v["id"], rev, (a, a + len(word)), group["id"])
        assert r.status_code == 200, r.text
        rev, text = r.json()["revision"], r.json()["variant"]["current_text"]
    effects = {"preset": "riso", "marks": FULL_MARKS, "passages": {"theme": "outline", "color": "#0078bf"}, "text": TEXT_FX}
    r = client.post(f"/v2/variants/{v['id']}/format", json={"revision": rev, "block": {"effects": effects, "font": "sans", "align": "justify"}})
    assert r.status_code == 200, r.text
    rev = r.json()["revision"]
    r = client.post(f"/v2/variants/{v['id']}/format", json={"revision": rev, "runs_set": [{"start": 0, "end": 3, "bold": True}]})
    assert r.status_code == 200, r.text
    client.post(f"/v2/variants/{v['id']}/undo", json={})                      # an undo ends up in the log too
    client.patch(f"/v2/variants/{v['id']}", json={"mark_theme": "block", "passage_theme": "hover_all"})
    child = mk_variant(client, t["id"], name="Child", parent_variant_id=v["id"])
    # a zine with an image, a composition frame and a group frame
    z = v2_zine(client)
    p = tmp_path / "pic.png"
    p.write_bytes(png_bytes())
    asset = client.post(f"/v2/zines/{z['id']}/assets", json={"path": str(p)}).json()["asset"]
    z = client.get(f"/v2/zines/{z['id']}").json()["zine"]
    frames = [
        {"id": "img", "type": "image", "box": {"x": 0.1, "y": 0.1, "w": 0.4, "h": 0.4}, "asset_id": asset["sha256"], "fit": "cover"},
        {"id": "comp", "type": "composition", "box": {"x": 0.1, "y": 0.55, "w": 0.8, "h": 0.3}, "variant_id": v["id"],
         "show_marks": False, "effects": {"preset": "riso", "marks": {"fill": "#FFE800"}}},
        {"id": "ctx", "type": "context", "box": {"x": 0.1, "y": 0.9, "w": 0.8, "h": 0.08}, "group_id": group["id"], "limit": 2}]
    r = put_pages(client, z, frames)
    assert r.status_code == 200, r.text
    zine = r.json()["zine"]
    client.patch("/v2/tags/Sea", json={"color": "#336699"})
    pr = client.post("/v2/projects", json={"name": "Harbour project", "description": "all of it", "tags": ["shared", "Atlas"]}).json()["project"]
    items = [("db", big_id), ("db", db_id), ("collection", col["id"]), ("group", group["id"]), ("text", t["id"]), ("zine", zine["id"]),
             ("source", srcs[0]["id"])]
    for kind, item_id in items:
        assert client.post(f"/v2/projects/{pr['id']}/items", json={"item_kind": kind, "item_id": item_id}).status_code in (200, 201)
    return {"project": pr, "big": big_id, "db": db_id, "group": group, "text": t, "variant": v, "child": child, "zine": zine,
            "collection": col, "sources": srcs, "asset": asset}


TABLE_DUMPS = {
    "source": "SELECT id,format,sha256,size_bytes,title,authors,tags,metadata,status FROM source_text ORDER BY id",
    "collection": "SELECT id,name,description,tags FROM collection ORDER BY id",
    "collection_member": "SELECT collection_id,source_id,removed_at FROM collection_member ORDER BY collection_id,source_id",
    "embedding_db": "SELECT id,title,description,tags,kind,collection_id,model,model_digest,chunking,dimension,pinned,sort_order FROM embedding_db ORDER BY id",
    "db_member": "SELECT * FROM db_member ORDER BY db_id,source_id",
    "chunk": "SELECT id,db_id,source_id,seq,global_seq,text,char_start,char_end,page_start,page_end,section_label,source_snapshot FROM chunk ORDER BY id",
    "group": "SELECT id,name,description,db_id,query,query_text,model,top_n,per_source FROM paragraph_group ORDER BY id",
    "group_member": "SELECT * FROM group_member ORDER BY group_id,chunk_id",
    "text": "SELECT id,title,authors,tags,metadata,original_text,sha256,page_breaks FROM editable_text ORDER BY id",
    "variant": "SELECT id,text_id,parent_variant_id,name,group_id,base_text,base_page_breaks,current_text,page_breaks,revision,mark_theme,"
               "passage_theme,created_at,updated_at,base_format,current_format FROM variant ORDER BY id",
    "change": "SELECT * FROM variant_change ORDER BY variant_id,revision",
    "zine": "SELECT id,title,description,format,page_size,custom_mm,theme,pages,revision,version,riso,pages_v1 FROM zine ORDER BY id",
    "tags": "SELECT name,color FROM tags ORDER BY name",
}


def dump(service):
    return {k: rows(service, sql) for k, sql in TABLE_DUMPS.items()}


def vectors_of(service, db_id):
    return service.embedding.index(db_id).matrix


# ----------------------------------------------------------------------------------------------- round trip
def test_round_trip_into_a_clean_library(client, service, tmp_path, lib_b, fake_fit):
    built = build_library(client, service, tmp_path)
    target = tmp_path / "out" / "harbour.speculate"
    target.parent.mkdir()
    result = export(client, built["project"]["id"], target)
    assert target.is_file() and result["counts"]["databases"] == 2 and result["counts"]["texts"] == 1
    if os.environ.get("SPECULATE_SAMPLE_OUT"):               # keep the archive of this test's invented library to look at
        shutil.copy(target, os.environ["SPECULATE_SAMPLE_OUT"])
    assert result["counts"]["images"] == 1 and result["book_files"] == 3

    # the archive on its own: manifest, checksums, documented members
    with zipfile.ZipFile(target) as zf:
        names = set(zf.namelist())
        manifest = json.loads(zf.read("manifest.json"))
        assert manifest["format"] == "speculate-project" and manifest["format_version"] == 1
        assert manifest["written_by"]["app_version"] and manifest["options"]["include_book_files"] is True
        assert set(manifest["files"]) == names - {"manifest.json"}
        for member, entry in manifest["files"].items():
            data = zf.read(member)
            assert hashlib.sha256(data).hexdigest() == entry["sha256"] and len(data) == entry["size"]
        assert {"project.json", "tags.json", "collections.json", "sources/catalog.csv", "sources/index.json"} <= names
        assert any(n.startswith("sources/files/") and n.endswith(".txt") for n in names)
        assert any(n.endswith("/passages.jsonl") for n in names) and any(n.endswith("/vectors.npy") for n in names)
        assert any("/layouts/" in n and n.endswith(".layout.json") for n in names)
        assert any("/layouts/" in n and n.endswith(".regions.json") for n in names)
        assert any(n.startswith("texts/") and n.endswith("/text.md") for n in names)
        assert any(n.startswith("zines/images/") for n in names)
        assert {d["embedding_model"] for d in manifest["contents"]["databases"]} == {"fake-embed"}
        csv_text = zf.read("sources/catalog.csv").decode("utf-8-sig")
        assert "Lisbon" in csv_text and "A. Poet" in csv_text

    svc_b, client_b = lib_b
    pv = client_b.post("/v2/project-archives/inspect", json={"path": str(target)}).json()
    assert pv["project"]["final_name"] == "Harbour project" and pv["project"]["already_imported"] is False
    assert pv["counts"]["source"]["add"] == 3 and pv["counts"]["source"]["reuse"] == 0
    assert pv["counts"]["database"]["add"] == 2 and pv["counts"]["text"]["add"] == 1 and pv["counts"]["zine"]["add"] == 1
    assert pv["models"][0]["model"] == "fake-embed" and pv["models"][0]["status"] == "ready"
    assert svc_b.library.list_projects() == []                           # nothing written by a preview

    job = do_import(client_b, target)
    assert job["status"] == "completed", job
    done = job["result"]
    assert done["created"]["texts"] == 1 and done["reused"]["sources"] == 0 and done["renamed"] == []

    a, b = dump(service), dump(svc_b)
    # the library had nothing else, so every table matches row for row (including each variant's formatting, every
    # change in the log, group members and each passage)
    for key in TABLE_DUMPS:
        assert len(b[key]) > 0 or key == "db_member", key
        assert len(b[key]) == len(a[key]), key
        for x, y in zip(b[key], a[key]):
            assert {k: v for k, v in x.items() if v != y[k]} == {}, (key, {k: (v, y[k]) for k, v in x.items() if v != y[k]})
    for row in b["variant"]:
        mine = next(x for x in a["variant"] if x["id"] == row["id"])
        assert json.loads(row["current_format"]) == json.loads(mine["current_format"])
    vb = client_b.get(f"/v2/variants/{built['variant']['id']}").json()["variant"]
    va = client.get(f"/v2/variants/{built['variant']['id']}").json()["variant"]
    assert vb == va and vb["format"]["block"]["effects"]["marks"] == FULL_MARKS and len(vb["marks"]) == 3
    # vectors, layout, regions
    for dbid in (built["big"], built["db"]):
        assert np.array_equal(vectors_of(svc_b, dbid), vectors_of(service, dbid))
    assert client_b.get(f"/v2/databases/{built['big']}/regions").json() == client.get(f"/v2/databases/{built['big']}/regions").json()
    mb = client_b.get(f"/v2/databases/{built['big']}/map", params={"edges": "false"}).json()
    assert mb["layout"] == "umap" and mb["layout_status"] == "ready"
    # sources: the book files travelled and open
    for s in svc_b.library.list_sources(None, None):
        assert s["status"] == "ok" and Path(s["path"]).is_file()
        assert client_b.get(f"/v2/sources/{s['id']}/text").status_code == 200
    # tags merged with their colours, details, project
    assert {t["name"]: t["color"] for t in client_b.get("/v2/tags").json()["tags"]}["Sea"] == "#336699"
    pb = svc_b.library.project(done["project_id"])
    assert pb["name"] == "Harbour project" and pb["description"] == "all of it" and sorted(pb["tags"]) == ["Atlas", "shared"]
    assert {(i["item_kind"], i["item_id"]) for i in pb["items"]} == {(i["item_kind"], i["item_id"]) for i in client.get(
        f"/v2/projects/{built['project']['id']}").json()["project"]["items"]}
    # the zine image, and a zine that still resolves its references
    asset = built["asset"]
    assert client_b.get(f"/v2/zines/assets/{asset['sha256']}").status_code == 200
    zb = client_b.get(f"/v2/zines/{built['zine']['id']}").json()["zine"]
    assert {(r["kind"], r["id"]) for r in zb["references"]} >= {("variant", built["variant"]["id"]), ("group", built["group"]["id"]),
                                                                  ("asset", asset["sha256"])}
    # importing the same archive again adds nothing, and says so
    again = client_b.post("/v2/project-archives/inspect", json={"path": str(target)}).json()
    assert again["project"]["already_imported"] is True
    snapshot = dump(svc_b)
    job2 = do_import(client_b, target)
    assert job2["status"] == "completed" and job2["result"]["already_imported"] is True
    assert job2["result"]["project_id"] == done["project_id"] and len(svc_b.library.list_projects()) == 1
    assert dump(svc_b) == snapshot
    # the imported project works: a swap on an imported variant, a new search in an imported database
    rv = client_b.get(f"/v2/variants/{built['child']['id']}").json()["variant"]
    first = rv["current_text"].index("gray")
    assert cycle(client_b, rv["id"], rv["revision"], (first, first + 4), built["group"]["id"]).status_code not in (404, 500)
    q = client_b.post(f"/v2/databases/{built['db']}/query", json={"query": {"kind": "text", "text": "sea"}, "top_n": 3})
    assert q.status_code == 200 and q.json()["results"]


def test_leaving_out_book_files(client, service, tmp_path, lib_b, fake_fit):
    built = build_library(client, service, tmp_path)
    full = tmp_path / "full.speculate"
    slim = tmp_path / "slim.speculate"
    export(client, built["project"]["id"], full)
    result = export(client, built["project"]["id"], slim, include_book_files=False)
    assert result["book_files"] == 0 and slim.stat().st_size < full.stat().st_size
    with zipfile.ZipFile(slim) as zf:
        assert not any(n.startswith("sources/files/") for n in zf.namelist())
        assert any(n.endswith("/passages.jsonl") for n in zf.namelist())      # passage text still travels
    svc_b, client_b = lib_b
    job = do_import(client_b, slim)
    assert job["status"] == "completed" and job["result"]["missing_book_files"] == 3
    assert {s["status"] for s in svc_b.library.list_sources(None, None)} == {"missing"}
    # the databases keep working without the book files
    assert client_b.get(f"/v2/databases/{built['db']}/chunks").json()["total"] > 0
    assert client_b.post(f"/v2/databases/{built['db']}/query", json={"query": {"kind": "text", "text": "sea"}, "top_n": 2}).status_code == 200


def test_export_plan_and_bad_targets(client, service, tmp_path, fake_fit):
    built = build_library(client, service, tmp_path)
    plan = client.get("/v2/project-archives/export-plan", params={"project_id": built["project"]["id"]}).json()
    assert plan["counts"]["texts"] == 1 and plan["book_files"] == 3 and plan["book_file_bytes"] > 0 and plan["passages"] > 64
    assert client.get("/v2/project-archives/export-plan", params={"project_id": "prj_nope"}).status_code == 404
    pid = built["project"]["id"]
    for path in ("relative.speculate", str(tmp_path / "x.zip"), str(service.root / "inside.speculate"), str(tmp_path / "nope" / "x.speculate")):
        assert client.post("/v2/project-archives/export", json={"project_id": pid, "path": path}).status_code == 400, path
    assert client.post("/v2/project-archives/export", json={"project_id": "prj_nope", "path": str(tmp_path / "x.speculate")}).status_code == 404
    r = client.post("/v2/project-archives/export", json={"project_id": pid, "path": str(tmp_path / "c.speculate")})
    client.delete(f"/v2/jobs/{r.json()['job']['id']}")
    job = wait_job(client, r.json()["job"]["id"])
    assert job["status"] in ("cancelled", "completed")
    assert not list(tmp_path.glob("*.part"))


# ----------------------------------------------------------------------------------------------- merge into a library that has some
def test_import_merges_shared_sources_tags_and_renames_clashes(client, service, tmp_path, lib_b, fake_fit):
    built = build_library(client, service, tmp_path)
    target = tmp_path / "p.speculate"
    export(client, built["project"]["id"], target)
    svc_b, client_b = lib_b
    other = tmp_path / "elsewhere"
    other.mkdir()
    (other / "my-copy-of-sea.txt").write_bytes((tmp_path / "library" / "sea.txt").read_bytes())
    mine = client_b.post("/v2/sources/import", json={"paths": [str(other / "my-copy-of-sea.txt")]}).json()["sources"][0]
    client_b.patch(f"/v2/sources/{mine['id']}", json={"tags": ["SEA"], "authors": ["Someone Else"]})
    client_b.patch("/v2/tags/SEA", json={"color": "#112233"})
    client_b.post("/v2/projects", json={"name": "Harbour project"})
    client_b.post("/v2/collections", json={"name": "Harbour books", "source_ids": [mine["id"]]})
    mk_text(client_b, "My own poem.", title="Harbour Poem")
    before_sources = len(svc_b.library.list_sources(None, None))

    pv = client_b.post("/v2/project-archives/inspect", json={"path": str(target)}).json()
    assert pv["counts"]["source"] == {"add": 2, "reuse": 1, "rename": 0, "missing_file": 0}
    assert pv["project"]["final_name"] == "Harbour project (2)" and pv["project"]["renamed"] is True
    assert pv["counts"]["collection"]["rename"] == 1 and pv["counts"]["text"]["rename"] == 1
    assert "shared" in pv["tags"]["add"] and pv["tags"]["existing"] >= 1
    assert any(i["kind"] == "source" and i["action"] == "reuse" for i in pv["items"])

    job = do_import(client_b, target)
    assert job["status"] == "completed", job
    res = job["result"]
    assert res["project_name"] == "Harbour project (2)" and res["reused"]["sources"] == 1
    assert {(r["kind"], r["to"]) for r in res["renamed"]} >= {("project", "Harbour project (2)"), ("collection", "Harbour books (2)"),
                                                               ("text", "Harbour Poem (2)")}
    assert len(svc_b.library.list_sources(None, None)) == before_sources + 2         # the shared book was reused, not copied
    sea_rows = [s for s in svc_b.library.list_sources(None, None) if s["sha256"] == mine["sha256"]]
    assert len(sea_rows) == 1 and sea_rows[0]["id"] == mine["id"] and sea_rows[0]["authors"] == ["Someone Else"]   # my details win
    chunks = rows(svc_b, "SELECT DISTINCT source_id FROM chunk WHERE db_id=?", (built["db"],))
    assert mine["id"] in {c["source_id"] for c in chunks}                           # passages point at MY row for that book
    tags = {t["name"]: t["color"] for t in client_b.get("/v2/tags").json()["tags"]}
    assert "SEA" in tags and "Sea" not in tags and tags["SEA"] == "#112233"          # merged by name: my case, my colour
    texts = {t["title"]: t for t in svc_b.compose.list_texts(None, None)}
    assert set(texts) == {"Harbour Poem", "Harbour Poem (2)"}
    assert svc_b.compose.get_text(texts["Harbour Poem"]["id"])["original_text"] == "My own poem."
    assert sorted(p["name"] for p in svc_b.library.list_projects()) == ["Harbour project", "Harbour project (2)"]


def test_same_id_different_content_is_imported_as_a_copy(client, service, tmp_path, lib_b, fake_fit):
    built = build_library(client, service, tmp_path)
    target = tmp_path / "p.speculate"
    export(client, built["project"]["id"], target)
    svc_b, client_b = lib_b
    assert do_import(client_b, target)["status"] == "completed"
    child = built["child"]["id"]                     # the person edits a text here; then the same archive arrives again
    rv = client_b.get(f"/v2/variants/{child}").json()["variant"]
    r = client_b.post(f"/v2/variants/{child}/edit", json={"expected_revision": rv["revision"], "char_start": 0, "char_end": 3,
                                                          "replacement": "XYZ"})
    assert r.status_code == 200, r.text
    pv = client_b.post("/v2/project-archives/inspect", json={"path": str(target)}).json()
    assert pv["project"]["already_imported"] is False and pv["counts"]["text"]["add"] == 1 and pv["counts"]["text"]["rename"] == 1
    assert pv["counts"]["database"]["reuse"] == 2 and pv["counts"]["source"]["reuse"] == 3
    job = do_import(client_b, target)
    assert job["status"] == "completed" and job["result"]["project_name"] == "Harbour project (2)"
    texts = svc_b.compose.list_texts(None, None)
    assert sorted(t["title"] for t in texts) == ["Harbour Poem", "Harbour Poem (2)"]
    mine = client_b.get(f"/v2/variants/{child}").json()["variant"]
    assert mine["current_text"].startswith("XYZ")                                    # my edit is where I left it
    copy_text = next(t for t in texts if t["title"] == "Harbour Poem (2)")
    copy_variants = client_b.get(f"/v2/texts/{copy_text['id']}").json()["text"]["variants"]
    assert len(copy_variants) == 2 and {v["id"] for v in copy_variants}.isdisjoint({child, built["variant"]["id"]})
    swapped = next(v for v in copy_variants if v["name"] == "Swapped")
    assert client_b.get(f"/v2/variants/{swapped['id']}").json()["variant"]["format"]["block"]["effects"]["marks"] == FULL_MARKS
    assert len(svc_b.library.list_sources(None, None)) == 3                          # still no duplicate books
    assert len(rows(svc_b, "SELECT id FROM embedding_db")) == 2                      # the databases were identical: reused


# ----------------------------------------------------------------------------------------------- refusals
def small_archive(tmp_path, client):
    folder = tmp_path / "s"
    folder.mkdir()
    (folder / "a.txt").write_bytes(b"One paragraph here.\n\nAnother paragraph there.")
    s = client.post("/v2/sources/import", json={"paths": [str(folder / "a.txt")]}).json()["sources"][0]
    pr = client.post("/v2/projects", json={"name": "Tiny"}).json()["project"]
    client.post(f"/v2/projects/{pr['id']}/items", json={"item_kind": "source", "item_id": s["id"]})
    path = tmp_path / "tiny.speculate"
    export(client, pr["id"], path)
    return path


def rewrite(src: Path, dst: Path, change):
    """Copies a zip member by member, letting `change(name, data) -> (name, data) | None` alter or drop each one."""
    with zipfile.ZipFile(src) as zin, zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as zout:
        for info in zin.infolist():
            out = change(info.filename, zin.read(info))
            if out is not None:
                zout.writestr(out[0], out[1])


def test_valid_checksums_but_the_wrong_shape_is_refused_not_crashed(client, service, tmp_path, lib_b):
    path = small_archive(tmp_path, client)
    with zipfile.ZipFile(path) as z:
        members = {n: z.read(n) for n in z.namelist()}
    members["collections.json"] = json.dumps({"collections": [{"name": "no id here", "members": []}]}).encode()
    manifest = json.loads(members["manifest.json"])
    manifest["files"]["collections.json"] = {"sha256": hashlib.sha256(members["collections.json"]).hexdigest(),
                                             "size": len(members["collections.json"])}
    members["manifest.json"] = json.dumps(manifest).encode()
    odd = tmp_path / "odd.speculate"
    with zipfile.ZipFile(odd, "w") as z:
        for n, d in members.items():
            z.writestr(n, d)
    svc_b, client_b = lib_b
    r = client_b.post("/v2/project-archives/inspect", json={"path": str(odd)})
    assert r.status_code == 422 and r.json()["error"]["code"] == "archive_corrupt"
    job = do_import(client_b, odd)
    assert job["status"] == "failed" and job["error"]["code"] == "archive_corrupt"
    assert svc_b.library.list_projects() == [] and svc_b.library.list_sources(None, None) == []


def test_newer_format_is_refused_politely(client, service, tmp_path, lib_b):
    path = small_archive(tmp_path, client)
    newer = tmp_path / "newer.speculate"

    def bump(name, data):
        if name == "manifest.json":
            m = json.loads(data)
            m["format_version"] = 2
            m["written_by"]["app_version"] = "9.0.0"
            return name, json.dumps(m)
        return name, data

    rewrite(path, newer, bump)
    svc_b, client_b = lib_b
    r = client_b.post("/v2/project-archives/inspect", json={"path": str(newer)})
    assert r.status_code == 409 and r.json()["error"]["code"] == "archive_newer_format"
    assert "newer version of Speculate" in r.json()["error"]["message"] and "Update" in r.json()["error"]["message"]
    assert client_b.post("/v2/project-archives/import", json={"path": str(newer)}).status_code == 409
    assert svc_b.library.list_projects() == []


def test_damaged_archive_is_refused_before_anything_is_written(client, service, tmp_path, lib_b):
    path = small_archive(tmp_path, client)
    svc_b, client_b = lib_b
    grown = tmp_path / "grown.speculate"
    rewrite(path, grown, lambda n, d: (n, d + b"!") if n.startswith("sources/files/") else (n, d))
    r = client_b.post("/v2/project-archives/inspect", json={"path": str(grown)})
    assert r.status_code == 422 and r.json()["error"]["code"] == "archive_corrupt"
    same_size = tmp_path / "same-size.speculate"          # same size, different bytes: only the checksum catches it
    rewrite(path, same_size, lambda n, d: (n, bytes([d[0] ^ 1]) + d[1:]) if n.startswith("sources/files/") else (n, d))
    job = do_import(client_b, same_size)
    assert job["status"] == "failed" and job["error"]["code"] == "archive_corrupt" and "checksum" in job["error"]["message"]
    missing = tmp_path / "missing.speculate"
    rewrite(path, missing, lambda n, d: None if n == "tags.json" else (n, d))
    assert client_b.post("/v2/project-archives/inspect", json={"path": str(missing)}).json()["error"]["code"] == "archive_corrupt"
    assert svc_b.library.list_projects() == [] and svc_b.library.list_sources(None, None) == []
    assert not (svc_b.root / "imported").exists() or not any((svc_b.root / "imported").iterdir())


@pytest.mark.parametrize("evil", ["../evil.txt", "/abs/evil.txt", "sources/../../evil.txt", "a\\..\\evil.txt", "C:/evil.txt"])
def test_path_traversal_member_is_refused(client, service, tmp_path, lib_b, evil):
    path = small_archive(tmp_path, client)
    bad = tmp_path / "bad.speculate"
    with zipfile.ZipFile(path) as zin, zipfile.ZipFile(bad, "w") as zout:
        for info in zin.infolist():
            zout.writestr(info, zin.read(info))
        zout.writestr(zipfile.ZipInfo(evil), b"gotcha")
    svc_b, client_b = lib_b
    r = client_b.post("/v2/project-archives/inspect", json={"path": str(bad)})
    assert r.status_code == 422 and r.json()["error"]["code"] == "archive_unsafe", r.text
    assert client_b.post("/v2/project-archives/import", json={"path": str(bad)}).status_code == 422
    assert not (tmp_path / "evil.txt").exists()
    assert svc_b.library.list_projects() == []


def test_a_traversal_name_listed_in_the_manifest_is_refused_too(client, service, tmp_path, lib_b):
    path = small_archive(tmp_path, client)
    bad = tmp_path / "bad2.speculate"

    def sneak(name, data):
        if name == "manifest.json":
            m = json.loads(data)
            m["files"]["../escape.bin"] = {"sha256": "0" * 64, "size": 1}
            return name, json.dumps(m)
        return name, data

    rewrite(path, bad, sneak)
    r = lib_b[1].post("/v2/project-archives/inspect", json={"path": str(bad)})
    assert r.status_code == 422 and r.json()["error"]["code"] == "archive_unsafe"


def test_unlisted_members_symlinks_and_bombs_are_refused(client, service, tmp_path, lib_b):
    path = small_archive(tmp_path, client)
    _, client_b = lib_b

    def with_extra(name, add):
        out = tmp_path / name
        with zipfile.ZipFile(path) as zin, zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zout:
            for info in zin.infolist():
                zout.writestr(info, zin.read(info))
            add(zout)
        return out

    extra = with_extra("extra.speculate", lambda z: z.writestr("notes/unlisted.txt", b"hello"))
    assert client_b.post("/v2/project-archives/inspect", json={"path": str(extra)}).json()["error"]["code"] == "archive_unsafe"

    def add_link(z):
        info = zipfile.ZipInfo("sources/files/link")
        info.external_attr = 0o120777 << 16
        z.writestr(info, b"/etc/passwd")

    link = with_extra("link.speculate", add_link)
    assert client_b.post("/v2/project-archives/inspect", json={"path": str(link)}).json()["error"]["code"] == "archive_unsafe"
    bomb = with_extra("bomb.speculate", lambda z: z.writestr("sources/files/zeros.txt", b"\0" * (64 * 1024 * 1024)))
    assert client_b.post("/v2/project-archives/inspect", json={"path": str(bomb)}).json()["error"]["code"] == "archive_unsafe"


def test_not_an_archive_and_bad_paths(client, service, tmp_path, lib_b):
    _, client_b = lib_b
    junk = tmp_path / "junk.speculate"
    junk.write_bytes(b"this is not a zip")
    assert client_b.post("/v2/project-archives/inspect", json={"path": str(junk)}).json()["error"]["code"] == "archive_invalid"
    plain = tmp_path / "plain.speculate"
    with zipfile.ZipFile(plain, "w") as z:
        z.writestr("hello.txt", "hi")
    assert client_b.post("/v2/project-archives/inspect", json={"path": str(plain)}).json()["error"]["code"] == "archive_invalid"
    assert client_b.post("/v2/project-archives/inspect", json={"path": str(tmp_path / "none.speculate")}).status_code == 404
    assert client_b.post("/v2/project-archives/inspect", json={"path": "rel.speculate"}).status_code == 400
    assert client_b.post("/v2/project-archives/inspect", json={"path": str(tmp_path / "a.zip")}).status_code == 400


def test_a_failed_import_changes_nothing(client, service, tmp_path, lib_b, monkeypatch):
    path = small_archive(tmp_path, client)
    svc_b, client_b = lib_b
    real_run = svc_b.db.run

    def failing_run(sql, params=()):
        if sql.startswith("INSERT INTO project("):          # after the sources are written, before the transaction ends
            raise RuntimeError("late failure")
        return real_run(sql, params)

    monkeypatch.setattr(svc_b.db, "run", failing_run)
    job = do_import(client_b, path)
    assert job["status"] == "failed" and "Nothing in your library was changed" in job["error"]["message"]
    assert svc_b.library.list_projects() == [] and svc_b.library.list_sources(None, None) == []
    assert not list((svc_b.root / "imported").glob("*"))


def test_other_machine_without_the_model_still_imports(client, service, tmp_path, extractor, fake_fit):
    built = build_library(client, service, tmp_path)
    target = tmp_path / "p.speculate"
    export(client, built["project"]["id"], target)
    svc = SpeculateService(tmp_path / "data-c", embedders={"other-model": FakeEmbedder()}, extractor=extractor)
    try:
        c = make_client(tmp_path, svc, "c")
        pv = c.post("/v2/project-archives/inspect", json={"path": str(target)}).json()
        assert pv["models"][0]["status"] == "not_configured" and "fake-embed" in pv["models"][0]["message"]
        job = do_import(c, target)
        assert job["status"] == "completed" and job["result"]["models"][0]["status"] == "not_configured"
        assert c.get(f"/v2/databases/{built['big']}/map", params={"edges": "false"}).status_code == 200
        assert c.get(f"/v2/groups/{built['group']['id']}").status_code == 200
        assert c.post(f"/v2/databases/{built['db']}/query", json={"query": {"kind": "text", "text": "sea"}}).status_code == 422
    finally:
        svc.close()


def test_source_settings_hooks_carry_per_source_settings(client, service, tmp_path, lib_b, monkeypatch):
    """Package 2B wires per-source passage exclusions through these hooks."""
    path_src = tmp_path / "h.txt"
    path_src.write_bytes(b"Hooked paragraph.\n\nSecond one.")
    s = client.post("/v2/sources/import", json={"paths": [str(path_src)]}).json()["sources"][0]
    pr = client.post("/v2/projects", json={"name": "Hooked"}).json()["project"]
    client.post(f"/v2/projects/{pr['id']}/items", json={"item_kind": "source", "item_id": s["id"]})
    monkeypatch.setattr(archive_mod, "source_settings_exporters", [lambda db, sid: {"excluded_passages": [3, 5]}])
    target = tmp_path / "h.speculate"
    export(client, pr["id"], target)
    with zipfile.ZipFile(target) as zf:
        entry = json.loads(zf.read("sources/index.json"))["sources"][0]
    assert entry["settings"] == {"excluded_passages": [3, 5]}
    seen = []
    from wisp_slice.v2 import archive_import
    monkeypatch.setattr(archive_import, "source_settings_importers", [lambda db, sid, settings: seen.append((sid, settings))])
    do_import(lib_b[1], target)
    assert seen == [(s["id"], {"excluded_passages": [3, 5]})]


def test_passage_exclusions_travel_with_their_source(client, service, tmp_path, lib_b):
    """2B's exclusions (saved with the source) go out in the source's settings and come back unchanged."""
    path_src = tmp_path / "ex.txt"
    first = "The title page of a book that is not the story at all, not one bit of it."
    path_src.write_text(first + "\n\nThe story begins here, on a grey shore, with the sea coming in slowly over the sand.\n\n"
                        "And it goes on, sentence after sentence, until the tide turns and the night comes down.", encoding="utf-8")
    s = client.post("/v2/sources/import", json={"paths": [str(path_src)]}).json()["sources"][0]
    r = client.put(f"/v2/sources/{s['id']}/exclusions", json={"exclusions": {"passages": [{"start": 0, "end": len(first)}]}})
    assert r.status_code == 200, r.text
    stored = rows(service, "SELECT exclusions FROM source_text WHERE id=?", (s["id"],))[0]["exclusions"]
    assert stored
    pr = client.post("/v2/projects", json={"name": "Left out"}).json()["project"]
    client.post(f"/v2/projects/{pr['id']}/items", json={"item_kind": "source", "item_id": s["id"]})
    target = tmp_path / "ex.speculate"
    export(client, pr["id"], target)
    svc_b, client_b = lib_b
    assert do_import(client_b, target)["status"] == "completed"
    assert rows(svc_b, "SELECT exclusions FROM source_text WHERE id=?", (s["id"],))[0]["exclusions"] == stored
    assert client_b.get(f"/v2/sources/{s['id']}/exclusions").json()["has_exclusions"] is True


def test_malformed_exclusions_in_an_archive_are_ignored(service, tmp_path, lib_b):
    from wisp_slice.v2.archive import _import_exclusions
    svc_b, _ = lib_b
    _import_exclusions(svc_b.db, "src_nope", {"exclusions": ["not", "an", "object"]})
    _import_exclusions(svc_b.db, "src_nope", {"exclusions": {"sections": "nope"}})


def test_every_format_the_importer_reads_can_be_exported_and_imported_again():
    """The list the archive accepts is the importer's own list, so a new source format cannot be exported but refused."""
    from wisp_slice.v2.extract import SUPPORTED_SUFFIXES
    assert set(SUPPORTED_SUFFIXES.values()) <= set(archive_mod.SOURCE_FORMATS)
    assert {"md", "docx", "txt", "epub", "pdf"} <= set(archive_mod.SOURCE_FORMATS)


def test_markdown_and_word_sources_survive_an_export_and_import(client, service, tmp_path, lib_b):
    from .test_passages_w2b import cards, import_file, make_docx, paragraph, preview, put
    md = tmp_path / "essay.md"
    md.write_text("---\ntitle: The Harbour Essay\nauthor: Example Writer\n---\n\n"
                  f"## Morning\n\n{paragraph('m1', 3)}\n\n{paragraph('m2', 3)}\n\n## Evening\n\n{paragraph('e1', 3)}\n", encoding="utf-8")

    def build(d):
        d.core_properties.title = "A Harbour Book"
        d.core_properties.author = "Example Writer"
        d.add_heading("First Tide", 1)
        d.add_paragraph(paragraph("w1", 3))
        d.add_paragraph(paragraph("w2", 3))
    docx_path = make_docx(tmp_path / "harbour.docx", build)
    a, b = import_file(client, md), import_file(client, docx_path)
    assert (a["format"], b["format"]) == ("md", "docx")
    first = cards(preview(client, a["id"]))[0]
    put(client, a["id"], {"passages": [{"start": first["start"], "end": first["end"], "include": False}]})
    project = client.post("/v2/projects", json={"name": "Mixed sources"}).json()["project"]
    for s in (a, b):
        assert client.post(f"/v2/projects/{project['id']}/items", json={"item_kind": "source", "item_id": s["id"]}).status_code in (200, 201)
    target = tmp_path / "mixed.speculate"
    export(client, project["id"], target)

    svc_b, client_b = lib_b
    pv = client_b.post("/v2/project-archives/inspect", json={"path": str(target)})
    assert pv.status_code == 200, pv.text
    assert pv.json()["counts"]["source"]["add"] == 2
    assert do_import(client_b, target)["status"] == "completed"
    got = {r["id"]: r for r in rows(svc_b, "SELECT id, format, title, authors, exclusions FROM source_text")}
    assert {got[a["id"]]["format"], got[b["id"]]["format"]} == {"md", "docx"}
    assert got[a["id"]]["title"] == "The Harbour Essay" and got[b["id"]]["title"] == "A Harbour Book"
    assert got[a["id"]]["exclusions"] and not got[b["id"]]["exclusions"]
    for s in (a, b):                                                      # the passages read from the copied files are the same
        before, after = cards(preview(client, s["id"])), cards(preview(client_b, s["id"]))
        assert after and [c["text"] for c in after] == [c["text"] for c in before]
    assert len(cards(preview(client_b, a["id"]))) == len(cards(preview(client, a["id"])))


def test_the_manifest_carries_the_running_apps_version(client, service, tmp_path, monkeypatch):
    monkeypatch.setenv("SPECULATE_APP_VERSION", "7.8.9")
    assert archive_mod.app_version() == "7.8.9"
    monkeypatch.delenv("SPECULATE_APP_VERSION")
    assert archive_mod.app_version() == "dev"          # never a stale number
    monkeypatch.setenv("SPECULATE_APP_VERSION", "7.8.9")
    folder = tmp_path / "v"
    folder.mkdir()
    (folder / "a.txt").write_text("The grey sea rolled under the pale harbour light.\n\nGulls cried above the cold water.", encoding="utf-8")
    s = client.post("/v2/sources/import", json={"paths": [str(folder / "a.txt")]}).json()["sources"][0]
    project = client.post("/v2/projects", json={"name": "Versioned"}).json()["project"]
    client.post(f"/v2/projects/{project['id']}/items", json={"item_kind": "source", "item_id": s["id"]})
    target = tmp_path / "versioned.speculate"
    result = export(client, project["id"], target)
    assert result["app_version"] == "7.8.9"
    with zipfile.ZipFile(target) as zf:
        assert json.loads(zf.read("manifest.json"))["written_by"]["app_version"] == "7.8.9"


def test_names_inside_the_archive_drop_apostrophes():
    assert archive_mod.slug("What's in a Sci-Fi Poem") == "whats-in-a-sci-fi-poem"
    assert archive_mod.slug("Poe\u2019s Raven") == "poes-raven"


# ----------------------------------------------------------------------------------------------- import dates
def test_imported_sources_show_when_they_were_imported_and_gain_no_metadata(client, service, tmp_path, lib_b):
    path = small_archive(tmp_path, client)
    long_ago = "2026-01-02T03:04:05.000Z"
    with zipfile.ZipFile(path) as zf:
        index_name = "sources/index.json"
        assert index_name in zf.namelist()

    def stamp_old(name, data):
        if name == index_name:
            doc = json.loads(data)
            for rec in (doc["sources"] if isinstance(doc, dict) else doc):
                rec["imported_at"] = long_ago
            data = json.dumps(doc).encode()
        return name, data
    # the archive is rewritten with a fresh manifest so its checksums stay valid
    old = tmp_path / "old.speculate"
    with zipfile.ZipFile(path) as zin:
        manifest = json.loads(zin.read("manifest.json"))
        members = {n: zin.read(n) for n in zin.namelist() if n != "manifest.json"}
    members[index_name] = stamp_old(index_name, members[index_name])[1]
    manifest["files"][index_name] = {"sha256": hashlib.sha256(members[index_name]).hexdigest(), "size": len(members[index_name])}
    with zipfile.ZipFile(old, "w", zipfile.ZIP_DEFLATED) as zout:
        zout.writestr("manifest.json", json.dumps(manifest))
        for n, d in members.items():
            zout.writestr(n, d)

    svc_b, client_b = lib_b
    job = do_import(client_b, old)
    assert job["status"] == "completed", job
    (src,) = svc_b.library.list_sources(None, None)
    assert src["imported_at"] > long_ago and src["imported_at"][:10] >= "2026-11-01"      # this import, not the archive's date
    assert "originally_added" not in src["metadata"] and src["metadata"] == {}


# ----------------------------------------------------------------------------------------------- effects of every variant
BLOCK_FX = {"marks": {"style": "block", "color": "#ff48b0", "intensity": 0.85, "padX": 0.2, "padY": 0.04, "marginX": 0.04,
                      "citations": "margin", "blend": "auto", "tidy": True},
            "passages": {"theme": "hover_all", "color": "#0078bf", "trail": 5},
            "text": {"weight": 0, "wordSpacing": 0.14, "indent": 0, "paragraphSpacing": 0}}
CITE_FX = {"marks": {"style": "cite_sup", "color": "#00838a", "citations": "margin", "padX": 0.06, "marginX": 0.02},
           "passages": {"theme": "margin_index", "color": "#8b5e3c"}}
BIG_FX = {"preset": "riso", "marks": FULL_MARKS, "passages": {"theme": "outline", "color": "#0078bf", "bleed": 0.6, "skew": 3},
          "text": TEXT_FX}


def test_every_variants_own_effects_survive_export_and_import_field_by_field(client, service, tmp_path, lib_b):
    """Different full effect configs on several variants (and runs, base format, themes) come back exactly, none swapped."""
    configs = [("Eldorado", BLOCK_FX, "block", "hover_all", [{"start": 0, "end": 4, "bold": True, "color": "#0078BF"}]),
               ("Hymn", CITE_FX, "cite_sup", "margin_index", []),
               ("Weavers", BIG_FX, "block", "outline", [{"start": 2, "end": 9, "italic": True}]),
               ("Plain", None, "underline", "hover_all", [])]
    pr = client.post("/v2/projects", json={"name": "Effects"}).json()["project"]
    for title, fx, mark_theme, passage_theme, runs in configs:
        t = mk_text(client, TEXT, title=title)
        v = mk_variant(client, t["id"], name=f"{title} one")
        rev = 0
        if fx is not None or runs:
            body = {"revision": rev, **({"block": {"effects": fx, "font": "sans"}} if fx is not None else {}),
                    **({"runs_set": runs} if runs else {})}
            r = client.post(f"/v2/variants/{v['id']}/format", json=body)
            assert r.status_code == 200, r.text
        assert client.patch(f"/v2/variants/{v['id']}", json={"mark_theme": mark_theme, "passage_theme": passage_theme}).status_code == 200
        assert client.post(f"/v2/projects/{pr['id']}/items", json={"item_kind": "text", "item_id": t["id"]}).status_code in (200, 201)
    before = rows(service, "SELECT t.title,v.name,v.mark_theme,v.passage_theme,v.base_format,v.current_format FROM variant v "
                           "JOIN editable_text t ON t.id=v.text_id ORDER BY t.title")
    assert len(before) == 4 and len({r["current_format"] for r in before}) == 4
    target = tmp_path / "fx.speculate"
    export(client, pr["id"], target, include_book_files=False)
    svc_b, client_b = lib_b
    assert do_import(client_b, target)["status"] == "completed"
    after = rows(svc_b, "SELECT t.title,v.name,v.mark_theme,v.passage_theme,v.base_format,v.current_format FROM variant v "
                        "JOIN editable_text t ON t.id=v.text_id ORDER BY t.title")
    assert [r["title"] for r in after] == [r["title"] for r in before]
    for b, a in zip(before, after):
        assert (a["mark_theme"], a["passage_theme"]) == (b["mark_theme"], b["passage_theme"]), b["title"]
        assert json.loads(a["current_format"]) == json.loads(b["current_format"]), b["title"]
        assert json.loads(a["base_format"]) == json.loads(b["base_format"]), b["title"]
        assert a["current_format"] == b["current_format"]


def test_the_export_plan_names_a_variant_in_the_trash_and_removing_it_clears_the_note(client):
    t = mk_text(client, TEXT, title="Eldorado")
    v = mk_variant(client, t["id"], name="Pink blocks")
    pr = client.post("/v2/projects", json={"name": "Gone"}).json()["project"]
    assert client.post(f"/v2/projects/{pr['id']}/items", json={"item_kind": "variant", "item_id": v["id"]}).status_code in (200, 201)
    plan = lambda: client.get("/v2/project-archives/export-plan", params={"project_id": pr["id"]}).json()  # noqa: E731
    assert plan()["warnings"] == [] and plan()["stale_items"] == []
    assert client.delete(f"/v2/variants/{v['id']}").status_code == 200
    p = plan()
    assert p["stale_items"] == [{"kind": "variant", "id": v["id"], "name": "“Pink blocks” of “Eldorado”"}]
    assert "“Pink blocks” of “Eldorado”" in p["warnings"][0] and "Trash" in p["warnings"][0]
    r = client.request("DELETE", f"/v2/projects/{pr['id']}/items", json={"item_kind": "variant", "item_id": v["id"]})
    assert r.status_code == 200, r.text
    assert plan()["warnings"] == [] and plan()["stale_items"] == []
