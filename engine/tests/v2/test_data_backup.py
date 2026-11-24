"""S9b: data folder path, backup to .zip, validated restore with an atomic swap."""
import json
import sqlite3
import zipfile
from pathlib import Path

import pytest

from wisp_slice.v2.migrations import LATEST_VERSION


@pytest.fixture(autouse=True)
def _close_swapped_service(client, service):
    yield
    current = client.app.state.speculate
    if current is not service:
        current.close()


def titles(client):
    return sorted(t["title"] for t in client.get("/v2/texts").json()["texts"])


def mk_text(client, title):
    r = client.post("/v2/texts", json={"title": title, "text": "A line of words for the archive."})
    assert r.status_code == 201, r.text


def rewrite_zip(src: Path, dst: Path, edit):
    with zipfile.ZipFile(src) as zin, zipfile.ZipFile(dst, "w") as zout:
        for info in zin.infolist():
            data = edit(info.filename, zin.read(info.filename))
            if data is not None:
                zout.writestr(info.filename, data)


def test_data_info(client, service):
    info = client.get("/v2/data").json()
    assert Path(info["path"]) == service.root.resolve()
    assert info["schema_version"] == LATEST_VERSION == info["latest_schema_version"]
    assert info["size_bytes"] > 0 and info["file_count"] >= 1


def test_backup_and_restore_round_trip(client, tmp_path, make_db):
    make_db("sea", "city")
    mk_text(client, "Before")
    out = tmp_path / "out" / "lib.zip"
    out.parent.mkdir()
    b = client.post("/v2/data/backup", json={"path": str(out)})
    assert b.status_code == 200, b.text
    assert out.exists() and b.json()["schema_version"] == LATEST_VERSION
    with zipfile.ZipFile(out) as z:
        manifest = json.loads(z.read("manifest.json"))
        names = z.namelist()
    assert manifest["format"] == "speculate-backup" and manifest["schema_version"] == LATEST_VERSION
    assert "data/speculate.sqlite" in names
    assert not any(n.endswith((".lock", "-wal", "-shm")) for n in names)
    assert any(n.startswith("data/vectors/") for n in names)

    mk_text(client, "After")
    dbs_before = client.get("/v2/databases").json()["databases"]
    assert titles(client) == ["After", "Before"]

    dry = client.post("/v2/data/restore", json={"path": str(out), "dry_run": True}).json()
    assert dry["restored"] is False and titles(client) == ["After", "Before"]
    refused = client.post("/v2/data/restore", json={"path": str(out)})
    assert refused.status_code == 400 and refused.json()["error"]["code"] == "restore_not_confirmed"

    r = client.post("/v2/data/restore", json={"path": str(out), "confirm": True})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["restored"] is True and Path(body["previous_path"]).exists()
    assert titles(client) == ["Before"]
    assert [d["id"] for d in client.get("/v2/databases").json()["databases"]] == [d["id"] for d in dbs_before]
    mk_text(client, "Works after")  # the new service is writable
    assert "Works after" in titles(client)


def test_backup_refuses_overwrite_and_inside_data(client, tmp_path, service):
    out = tmp_path / "a.zip"
    assert client.post("/v2/data/backup", json={"path": str(out)}).status_code == 200
    again = client.post("/v2/data/backup", json={"path": str(out)})
    assert again.status_code == 409 and again.json()["error"]["code"] == "backup_exists"
    assert client.post("/v2/data/backup", json={"path": str(out), "overwrite": True}).status_code == 200
    inside = client.post("/v2/data/backup", json={"path": str(service.root / "x.zip")})
    assert inside.json()["error"]["code"] == "backup_inside_data"
    for bad in ("relative.zip", str(tmp_path / "x.txt")):
        assert client.post("/v2/data/backup", json={"path": bad}).json()["error"]["code"] == "invalid_path"


def test_restore_refuses_newer_schema(client, tmp_path):
    good = tmp_path / "good.zip"
    client.post("/v2/data/backup", json={"path": str(good)})
    newer = tmp_path / "newer.zip"

    def edit(name, data):
        if name == "manifest.json":
            m = json.loads(data)
            m["schema_version"] = LATEST_VERSION + 1
            return json.dumps(m)
        return data
    rewrite_zip(good, newer, edit)
    mk_text(client, "Keep me")
    r = client.post("/v2/data/restore", json={"path": str(newer), "confirm": True})
    assert r.status_code == 409 and r.json()["error"]["code"] == "backup_newer_schema"
    assert titles(client) == ["Keep me"]


def test_restore_refuses_newer_database_inside(client, tmp_path):
    """A manifest that lies about the schema is still caught by the database itself."""
    good = tmp_path / "good.zip"
    client.post("/v2/data/backup", json={"path": str(good)})
    work = tmp_path / "w.sqlite"
    with zipfile.ZipFile(good) as z:
        work.write_bytes(z.read("data/speculate.sqlite"))
    c = sqlite3.connect(work)
    c.execute("INSERT INTO schema_version VALUES(?, 'x')", (LATEST_VERSION + 5,))
    c.commit()
    c.close()
    forged = tmp_path / "forged.zip"
    import hashlib
    blob = work.read_bytes()

    def edit(name, data):
        if name == "data/speculate.sqlite":
            return blob
        if name == "manifest.json":
            m = json.loads(data)
            for f in m["files"]:
                if f["path"] == "speculate.sqlite":
                    f["sha256"], f["size"] = hashlib.sha256(blob).hexdigest(), len(blob)
            return json.dumps(m)
        return data
    rewrite_zip(good, forged, edit)
    mk_text(client, "Keep me")
    r = client.post("/v2/data/restore", json={"path": str(forged), "confirm": True})
    assert r.status_code == 409 and r.json()["error"]["code"] == "backup_newer_schema"
    assert titles(client) == ["Keep me"]


@pytest.mark.parametrize("case", ["not_zip", "no_manifest", "tampered", "traversal", "missing_member"])
def test_restore_rejects_bad_archives(client, tmp_path, case):
    good = tmp_path / "good.zip"
    mk_text(client, "Keep me")
    client.post("/v2/data/backup", json={"path": str(good)})
    bad = tmp_path / "bad.zip"
    if case == "not_zip":
        bad.write_bytes(b"nope")
    elif case == "no_manifest":
        rewrite_zip(good, bad, lambda n, d: None if n == "manifest.json" else d)
    elif case == "tampered":
        rewrite_zip(good, bad, lambda n, d: d + b"x" if n == "data/speculate.sqlite" else d)
    elif case == "missing_member":
        rewrite_zip(good, bad, lambda n, d: None if n == "data/speculate.sqlite" else d)
    else:
        def edit(n, d):
            if n == "manifest.json":
                m = json.loads(d)
                m["files"].append({"path": "../evil.txt", "size": 1, "sha256": "0"})
                return json.dumps(m)
            return d
        rewrite_zip(good, bad, edit)
    r = client.post("/v2/data/restore", json={"path": str(bad), "confirm": True})
    assert r.status_code in (404, 422) or r.json()["error"]["code"].startswith("backup_"), r.text
    assert r.status_code != 200
    assert titles(client) == ["Keep me"]
    assert not (tmp_path / "evil.txt").exists()


def test_restore_missing_file(client, tmp_path):
    r = client.post("/v2/data/restore", json={"path": str(tmp_path / "none.zip"), "confirm": True})
    assert r.status_code == 404 and r.json()["error"]["code"] == "backup_not_found"


def test_notices_are_served_when_a_file_exists(client, tmp_path, monkeypatch):
    assert client.get("/v2/notices").json() == {"available": False, "components": []}
    f = tmp_path / "notices.json"
    f.write_text(json.dumps({"format_version": 1, "product": "Speculate", "build_id": "b1", "generated_at": "now",
                             "components": [{"name": "Inter", "version": "", "license": "OFL-1.1", "ecosystem": "bundled",
                                             "url": "https://x", "text_id": "t1"},
                                            {"name": "NoText", "license": "MIT", "ecosystem": "npm", "text_id": "gone"}],
                             "texts": {"t1": "Licence text"}}), encoding="utf-8")
    monkeypatch.setenv("SPECULATE_NOTICES_FILE", str(f))
    body = client.get("/v2/notices").json()
    assert body["available"] and body["build_id"] == "b1"
    assert [c["text_id"] for c in body["components"]] == ["t1", None]
    assert client.get("/v2/notices/t1").json() == {"id": "t1", "text": "Licence text"}
    assert client.get("/v2/notices/missing").status_code == 404


def test_restoring_an_old_backup_converts_its_template_zines(client, tmp_path):
    """A backup from before the freeform model holds version 1 zines; restoring it runs the normal migration."""
    import hashlib
    good = tmp_path / "good.zip"
    client.post("/v2/data/backup", json={"path": str(good)})
    work = tmp_path / "old.sqlite"
    with zipfile.ZipFile(good) as z:
        work.write_bytes(z.read("data/speculate.sqlite"))
    pages = [{"template": "cover", "frames": [{"type": "cover", "title": "Old", "subtitle": "", "sha256": None, "fit": "cover"}]}] + \
            [{"template": "text_image", "frames": [{"type": "text", "slot": "text_1", "delta": {"text": "hi", "runs": []}}]}] * 7
    c = sqlite3.connect(work)
    c.execute("INSERT INTO zine(id,title,format,page_size,theme,pages,created_at,updated_at,version) "
              "VALUES('zine_old','Old','mini8','A4','{}',?, 'x','x',1)", (json.dumps(pages),))
    c.execute("DELETE FROM schema_version WHERE version=6")
    c.commit()
    c.close()
    blob = work.read_bytes()

    def edit(name, data):
        if name == "data/speculate.sqlite":
            return blob
        if name == "manifest.json":
            m = json.loads(data)
            m["schema_version"] = LATEST_VERSION - 1
            for f in m["files"]:
                if f["path"] == "speculate.sqlite":
                    f["sha256"], f["size"] = hashlib.sha256(blob).hexdigest(), len(blob)
            return json.dumps(m)
        return data
    old = tmp_path / "old.zip"
    rewrite_zip(good, old, edit)
    dry = client.post("/v2/data/restore", json={"path": str(old), "dry_run": True}).json()
    assert dry["needs_migration"] is True
    r = client.post("/v2/data/restore", json={"path": str(old), "confirm": True})
    assert r.status_code == 200, r.text
    zine = client.get("/v2/zines/zine_old").json()["zine"]
    assert zine["version"] == 2 and len(zine["pages"]) == 8 and zine["pages"][1]["frames"][0]["delta"]["text"] == "hi"
    assert [z["id"] for z in client.get("/v2/zines").json()["zines"]] == ["zine_old"]
    service = client.app.state.speculate
    assert json.loads(service.db.one("SELECT pages_v1 FROM zine WHERE id='zine_old'")["pages_v1"]) == pages
