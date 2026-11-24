"""Prepared theme words in project archives (package 5F): the export option, the plan the dialog shows, the import that
restores them (or drops them when they do not fit), and archives that never had them."""
from __future__ import annotations

import hashlib
import json
import zipfile

import pytest

from wisp_slice.v2 import SpeculateService

from .conftest import FakeEmbedder
from .test_project_archive import do_import, export, make_client, rewrite, run_job
from .test_themes import SEA_THEME, build_vocab, few_books, lib  # noqa: F401  (fixtures)


def project_of(client, db_id, name="Words project"):
    pr = client.post("/v2/projects", json={"name": name}).json()["project"]
    assert client.post(f"/v2/projects/{pr['id']}/items", json={"item_kind": "db", "item_id": db_id}).status_code in (200, 201)
    return pr["id"]


def plan_of(client, project_id):
    r = client.get("/v2/project-archives/export-plan", params={"project_id": project_id})
    assert r.status_code == 200, r.text
    return r.json()


def export_with(client, project_id, path, words):
    job = run_job(client, client.post("/v2/project-archives/export", json={
        "project_id": project_id, "path": str(path), "include_theme_words": words}))
    assert job["status"] == "completed", job
    return job["result"]


def names(path):
    with zipfile.ZipFile(path) as z:
        return z.namelist()


def status(client, db_id):
    return client.get(f"/v2/databases/{db_id}/theme-vocabulary").json()


@pytest.fixture
def lib_b(tmp_path, extractor):
    svc = SpeculateService(tmp_path / "data-b", embedders={"fake-embed": FakeEmbedder()}, extractor=extractor)
    yield svc, make_client(tmp_path, svc)
    svc.close()


def themed(client, lib, vocab=True, theme=True):
    db_id, _ = lib
    if theme:
        assert client.post(f"/v2/databases/{db_id}/themes", json={"name": "Sea", "spec": SEA_THEME}).status_code in (200, 201)
    if vocab:
        build_vocab(client, db_id)
    return db_id


def test_plan_says_why_the_option_is_not_available(client, service, lib):
    db_id = themed(client, lib, vocab=False, theme=False)
    pid = project_of(client, db_id)
    p = plan_of(client, pid)
    assert p["theme_words"] is False and p["theme_words_bytes"] == 0 and "saved theme" in p["theme_words_reason"]
    client.post(f"/v2/databases/{db_id}/themes", json={"name": "Sea", "spec": SEA_THEME})
    p = plan_of(client, pid)
    assert p["theme_words"] is False and "not been prepared" in p["theme_words_reason"]
    build_vocab(client, db_id)
    p = plan_of(client, pid)
    assert p["theme_words"] is True and p["theme_words_databases"] == 1 and p["theme_words_reason"] is None
    assert p["theme_words_bytes"] >= status(client, db_id)["bytes"] > 0


def test_a_prepared_list_without_a_saved_theme_is_not_offered(client, service, lib, tmp_path):
    db_id = themed(client, lib, theme=False)
    pid = project_of(client, db_id)
    assert plan_of(client, pid)["theme_words"] is False
    out = tmp_path / "a.speculate"
    export(client, pid, out)
    assert not [n for n in names(out) if "theme-words" in n]


def test_a_stale_list_is_not_offered(client, service, lib):
    db_id = themed(client, lib)
    pid = project_of(client, db_id)
    service.db.run("UPDATE chunk SET char_start=char_start+1 WHERE id=(SELECT id FROM chunk WHERE db_id=? LIMIT 1)", (db_id,))
    assert status(client, db_id)["status"] == "stale"
    assert plan_of(client, pid)["theme_words"] is False


def test_export_carries_the_words_when_asked_and_by_default(client, service, lib, tmp_path):
    db_id = themed(client, lib)
    pid = project_of(client, db_id)
    on, off, default = tmp_path / "on.speculate", tmp_path / "off.speculate", tmp_path / "default.speculate"
    r_on = export_with(client, pid, on, True)
    r_off = export_with(client, pid, off, False)
    export(client, pid, default)
    assert r_on["theme_words"] == 1 and r_off["theme_words"] == 0
    assert sorted(n.split("/", 2)[-1] for n in names(on) if "theme-words" in n) == ["theme-words/vocab.json", "theme-words/vocab.npz"]
    assert not [n for n in names(off) if "theme-words" in n]
    assert [n for n in names(default) if "theme-words" in n]
    assert on.stat().st_size > off.stat().st_size
    with zipfile.ZipFile(on) as z:
        m = json.loads(z.read("manifest.json"))
        d = next(n for n in z.namelist() if n.endswith("database.json"))
        rec = json.loads(z.read(d))
    assert m["options"]["include_theme_words"] is True and rec["theme_words"]["dir"] == "theme-words"
    assert rec["theme_words"]["words"] == status(client, db_id)["words"]
    assert sum(1 for k in m["files"] if "theme-words" in k) == 2
    assert client.post("/v2/project-archives/export", json={"project_id": pid, "path": str(tmp_path / "x.speculate"),
                                                            "include_theme_words": "yes"}).status_code == 422


def test_import_restores_the_words_so_the_theme_opens_ready(client, service, lib, tmp_path, lib_b):
    db_id = themed(client, lib)
    pid = project_of(client, db_id)
    path = tmp_path / "words.speculate"
    export(client, pid, path)
    svc_b, client_b = lib_b
    pv = client_b.post("/v2/project-archives/inspect", json={"path": str(path)}).json()
    assert pv["theme_words"] == 1 and pv["theme_words_bytes"] > 0
    job = do_import(client_b, path)
    assert job["status"] == "completed" and job["result"]["theme_words"] == 1
    db_b = svc_b.db.one("SELECT id FROM embedding_db")["id"]
    st = status(client_b, db_b)
    assert st["status"] == "ready" and st["words"] == status(client, db_id)["words"]
    theme = client_b.get(f"/v2/databases/{db_b}/themes").json()["themes"][0]
    out = client_b.post(f"/v2/databases/{db_b}/theme-words", json={"theme_id": theme["id"]})
    assert out.status_code == 200 and out.json()["vocabulary"]["status"] == "ready"
    assert out.json()["lists"]["sounds_like"]["available"] is True


def test_import_into_the_same_library_as_a_copy_remaps_ids_and_the_words_still_fit(client, service, lib, tmp_path):
    db_id = themed(client, lib)
    pid = project_of(client, db_id)
    path = tmp_path / "copy.speculate"
    export(client, pid, path)
    # the library's database has changed since (so the archive's version is a copy with fresh ids)
    service.db.run("UPDATE embedding_db SET chunking=? WHERE id=?", (json.dumps({"mode": "paragraph", "edited": 1}), db_id))
    job = do_import(client, path)
    assert job["status"] == "completed" and job["result"]["theme_words"] == 1, job
    copies = [r["id"] for r in service.db.all("SELECT id FROM embedding_db") if r["id"] != db_id]
    assert len(copies) == 1
    assert {r["id"] for r in service.db.all("SELECT id FROM chunk WHERE db_id=?", (copies[0],))}.isdisjoint(
        {r["id"] for r in service.db.all("SELECT id FROM chunk WHERE db_id=?", (db_id,))})
    assert status(client, copies[0])["status"] == "ready"           # the fingerprint was recomputed for the new ids


def tamper(src, dst, change_vocab):
    with zipfile.ZipFile(src) as z:
        members = {n: z.read(n) for n in z.namelist()}
    for n in list(members):
        if n.endswith("theme-words/vocab.json"):
            meta = json.loads(members[n])
            change_vocab(meta)
            members[n] = json.dumps(meta).encode()
    manifest = json.loads(members["manifest.json"])
    for n, data in members.items():
        if n in manifest["files"]:
            manifest["files"][n] = {"sha256": hashlib.sha256(data).hexdigest(), "size": len(data)}
    members["manifest.json"] = json.dumps(manifest).encode()
    with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as out:
        for n, data in members.items():
            out.writestr(n, data)


@pytest.mark.parametrize("field,value", [("model_digest", "other-build"), ("fingerprint", "0" * 32), ("version", 99),
                                          ("template", "word {word}"), ("dimension", 7), ("words", 3)])
def test_words_that_do_not_fit_the_database_are_dropped_and_the_theme_prepares_on_first_use(client, service, lib, tmp_path, lib_b, field, value):
    db_id = themed(client, lib)
    path = tmp_path / "w.speculate"
    export(client, project_of(client, db_id), path)
    bad = tmp_path / "bad.speculate"
    tamper(path, bad, lambda meta: meta.__setitem__(field, value))
    svc_b, client_b = lib_b
    job = do_import(client_b, bad)
    assert job["status"] == "completed" and job["result"]["theme_words"] == 0, job
    db_b = svc_b.db.one("SELECT id FROM embedding_db")["id"]
    assert status(client_b, db_b)["status"] == "none"
    assert not (svc_b.themes.store.dir(db_b) / "vocab.npz").exists() and not (svc_b.themes.store.dir(db_b) / "vocab.json").exists()
    build_vocab(client_b, db_b)                                       # as before: prepared on first use
    assert status(client_b, db_b)["status"] == "ready"


def test_a_damaged_word_file_is_refused_like_any_other_member(client, service, lib, tmp_path, lib_b):
    db_id = themed(client, lib)
    path = tmp_path / "w.speculate"
    export(client, project_of(client, db_id), path)
    bad = tmp_path / "damaged.speculate"
    rewrite(path, bad, lambda n, d: (n, d[:-5] + b"xxxxx") if n.endswith("vocab.npz") else (n, d))
    svc_b, client_b = lib_b
    job = do_import(client_b, bad)
    assert job["status"] == "failed" and job["error"]["code"] in ("archive_corrupt", "archive_invalid")
    assert svc_b.db.one("SELECT COUNT(*) AS n FROM embedding_db")["n"] == 0


def test_an_archive_without_the_words_imports_as_before(client, service, lib, tmp_path, lib_b):
    db_id = themed(client, lib)
    path = tmp_path / "old.speculate"
    export_with(client, project_of(client, db_id), path, False)
    # make it look like an archive from before the option existed: no option, no field
    old = tmp_path / "older.speculate"

    def drop(name, data):
        if name == "manifest.json":
            m = json.loads(data)
            m["options"].pop("include_theme_words", None)
            return name, json.dumps(m)
        return name, data

    rewrite(path, old, drop)
    svc_b, client_b = lib_b
    pv = client_b.post("/v2/project-archives/inspect", json={"path": str(old)}).json()
    assert pv["theme_words"] == 0
    job = do_import(client_b, old)
    assert job["status"] == "completed" and job["result"]["theme_words"] == 0
    db_b = svc_b.db.one("SELECT id FROM embedding_db")["id"]
    assert status(client_b, db_b)["status"] == "none"
    assert len(client_b.get(f"/v2/databases/{db_b}/themes").json()["themes"]) == 1
