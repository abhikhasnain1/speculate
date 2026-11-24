"""Observe similarity layout: the layout job (schema v8), its cache, the map fields and the PCA fallback."""
from __future__ import annotations

import json
import sqlite3
import subprocess
import sys
import threading
import time

import numpy as np
import pytest

from wisp_slice.v2 import layout as layout_mod
from wisp_slice.v2.migrations import LATEST_VERSION, migrate
from wisp_slice.v2.service import SpeculateService

from .conftest import wait_job

TERMINAL = ("completed", "failed", "cancelled", "interrupted")
THEMES = [
    "sea harbour gull wave salt rock lighthouse tide foam shore boat wind".split(),
    "city neon fog taxi tower rain signal engine pavement street light glass".split(),
    "garden leaf bee flower rose soil green petal root morning gardener seed".split(),
]


def write_source(folder, name, paragraphs=64):
    rng = np.random.default_rng(sum(map(ord, name)) + 7)
    paras = []
    for i in range(paragraphs):
        words = THEMES[i % 3]
        paras.append(" ".join(rng.choice(words, size=14)) + f" {name} {i}.")
    path = folder / f"{name}.txt"
    path.write_bytes("\n\n".join(paras).encode("utf-8"))
    return path


def make_big_db(client, tmp_path, *names, paragraphs=64):
    folder = tmp_path / "big"
    folder.mkdir(exist_ok=True)
    paths = [str(write_source(folder, n, paragraphs)) for n in (names or ("atlas",))]
    r = client.post("/v2/sources/import", json={"paths": paths})
    assert r.status_code == 201, r.text
    ids = [s["id"] for s in r.json()["sources"]]
    r = client.post("/v2/databases", json={"title": "Big", "model": "fake-embed", "chunking": {"mode": "paragraph"},
                                           "source_ids": ids})
    assert r.status_code == 202, r.text
    assert wait_job(client, r.json()["job"]["id"])["status"] == "completed"
    return r.json()["database"]["id"], ids


def layout_jobs(service, db_id):
    return [dict(r) for r in service.db.all(
        "SELECT * FROM embed_job WHERE db_id=? AND kind='layout' ORDER BY created_at, rowid", (db_id,))]


def settle(service, db_id, timeout=120):
    """Waits until a layout job exists for the database and has finished."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        jobs = layout_jobs(service, db_id)
        if jobs and jobs[-1]["status"] in TERMINAL:
            return jobs[-1]
        time.sleep(0.02)
    raise AssertionError("no finished layout job")


def get_map(client, db_id, **params):
    r = client.get(f"/v2/databases/{db_id}/map", params={"edges": "false", **params})
    assert r.status_code == 200, r.text
    return r.json()


class FakeFit:
    """Stands in for the UMAP fit: instant, deterministic, optionally gated or failing."""

    def __init__(self):
        self.calls = 0
        self.fail = False
        self.gate: threading.Event | None = None
        self.entered = threading.Event()

    def __call__(self, matrix, *, check=lambda: None, progress=lambda *a, **k: None):
        self.calls += 1
        self.entered.set()
        progress("neighbours", 0, 100)
        if self.gate is not None:
            self.gate.wait(10)
        check()
        if self.fail:
            raise RuntimeError("boom")
        n = len(matrix)
        rng = np.random.default_rng(3)
        return {"umap3": rng.normal(size=(n, 3)).astype(np.float32), "umap2": rng.normal(size=(n, 2)).astype(np.float32),
                "nn_idx": np.zeros((n, layout_mod.N_NEIGHBORS), np.int32), "nn_dist": np.ones((n, layout_mod.N_NEIGHBORS), np.float32)}


@pytest.fixture
def fake_fit(monkeypatch):
    fit = FakeFit()
    monkeypatch.setattr(layout_mod, "fit", fit)
    return fit


# ---------------------------------------------------------------------------------------------- migration v8
def test_migration_v8_keeps_existing_jobs_and_allows_layout(tmp_path):
    assert LATEST_VERSION >= 8
    conn = sqlite3.connect(tmp_path / "m.sqlite", isolation_level=None)
    conn.row_factory = sqlite3.Row
    assert migrate(conn, upto=7) == 7
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("INSERT INTO embed_job(id,db_id,kind,status,created_at,updated_at) VALUES('x','d','layout','queued','t','t')")
    rows = [("job_a", "edb_1", "create", "completed", '{"stage":"complete","completed":3,"total":3}', None, '{"source_ids":["s"]}', "2026-01-01", "2026-01-01", "2026-01-02", "2026-01-02"),
            ("job_b", "edb_1", "add", "failed", "{}", '{"code":"x"}', "{}", "2026-02-01", None, "2026-02-02", "2026-02-02"),
            ("job_c", "edb_2", "embed_changes", "interrupted", "{}", None, "{}", "2026-03-01", None, None, "2026-03-01")]
    conn.executemany("INSERT INTO embed_job(id,db_id,kind,status,progress,error,request,created_at,started_at,finished_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)", rows)
    before = [tuple(r) for r in conn.execute("SELECT * FROM embed_job ORDER BY id")]
    assert migrate(conn, upto=8) == 8
    assert [tuple(r) for r in conn.execute("SELECT * FROM embed_job ORDER BY id")] == before
    conn.execute("INSERT INTO embed_job(id,db_id,kind,status,created_at,updated_at) VALUES('job_l','edb_1','layout','queued','t','t')")
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("INSERT INTO embed_job(id,db_id,kind,status,created_at,updated_at) VALUES('job_z','edb_1','nonsense','queued','t','t')")
    assert conn.execute("SELECT MAX(version) FROM schema_version").fetchone()[0] == 8
    assert migrate(conn, upto=8) == 8                                  # idempotent


# ---------------------------------------------------------------------------------------------- the fit itself
def test_umap_is_deterministic_and_saves_a_graph(tmp_path):
    rng = np.random.default_rng(1)
    centres = rng.normal(size=(4, 24))
    matrix = np.vstack([c + 0.2 * rng.normal(size=(30, 24)) for c in centres]).astype(np.float32)
    matrix /= np.linalg.norm(matrix, axis=1, keepdims=True)
    stages = []
    a = layout_mod.fit(matrix, progress=lambda stage, done, total, **_: stages.append((stage, done, total)))
    b = layout_mod.fit(matrix)
    assert [s[0] for s in stages] == ["neighbours", "layout_3d", "layout_2d"] and stages[-1][1] < stages[-1][2]
    assert a["umap3"].shape == (120, 3) and a["umap2"].shape == (120, 2)
    assert a["nn_idx"].shape == a["nn_dist"].shape == (120, layout_mod.N_NEIGHBORS)
    for key in a:
        assert np.array_equal(a[key], b[key]), key                      # same seed, same bytes
    assert np.isfinite(a["umap3"]).all()
    cache = layout_mod.LayoutCache(tmp_path, 120, "m", "h")
    assert not cache.valid()
    cache.save(a["umap3"], a["umap2"], a["nn_idx"], a["nn_dist"])
    assert cache.valid() and np.array_equal(cache.load(3), a["umap3"]) and np.array_equal(cache.load(2), a["umap2"])
    idx, dist = cache.load_graph()
    assert np.array_equal(idx, a["nn_idx"]) and np.array_equal(dist, a["nn_dist"])
    manifest = json.loads(cache.path("layout.json").read_text())
    assert manifest["algorithm"] == "umap" and manifest["seed"] == 1337 and manifest["passage_count"] == 120
    assert manifest["parameters"]["n_neighbors"] == 15 and manifest["umap_learn"] == layout_mod.umap_version()


def test_cache_invalidation_by_manifest_and_key(tmp_path):
    n = 60
    arrays = (np.zeros((n, 3), np.float32), np.zeros((n, 2), np.float32),
              np.zeros((n, layout_mod.N_NEIGHBORS), np.int32), np.zeros((n, layout_mod.N_NEIGHBORS), np.float32))
    cache = layout_mod.LayoutCache(tmp_path, n, "m", "aaaa")
    cache.save(*arrays)
    assert cache.valid()
    assert not layout_mod.LayoutCache(tmp_path, n + 1, "m", "aaaa").valid()      # count
    assert not layout_mod.LayoutCache(tmp_path, n, "other", "aaaa").valid()      # model
    assert not layout_mod.LayoutCache(tmp_path, n, "m", "bbbb").valid()          # chunk ids
    original = cache.path("layout.json").read_text()
    for key, value in (("algorithm_version", 99), ("umap_learn", "0.0.0"), ("seed", 1), ("parameters", {"metric": "euclidean"})):
        data = json.loads(original)
        data[key] = value
        cache.path("layout.json").write_text(json.dumps(data))
        assert not cache.valid(), key
    cache.path("layout.json").write_text(original)
    assert cache.valid()
    cache.path("umap2.npy").unlink()
    assert not cache.valid()                                                      # a missing file
    cache.save(*arrays)
    other = layout_mod.LayoutCache(tmp_path, n, "m", "bbbb")
    other.save(*arrays)
    assert other.valid() and not cache.valid()                                    # a newer state replaces the older files
    assert not list(tmp_path.glob("60-m-aaaa.*"))


def test_hash_follows_the_ids_and_their_order():
    assert layout_mod.chunk_hash(["a", "b"]) == layout_mod.chunk_hash(["a", "b"])
    assert layout_mod.chunk_hash(["a", "b"]) != layout_mod.chunk_hash(["b", "a"])
    assert layout_mod.chunk_hash(["ab"]) != layout_mod.chunk_hash(["a", "b"])


def test_umap_is_not_imported_at_engine_start():
    code = ("import sys, wisp_slice.v2.service, wisp_slice.v2.embedding, wisp_slice.v2.layout\n"
            "assert 'umap' not in sys.modules and 'numba' not in sys.modules, 'imported at start'\n")
    result = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr


# ---------------------------------------------------------------------------------------------- the map and the job
def test_small_database_keeps_pca_and_never_queues_a_layout(client, make_db, service):
    db_id, _ = make_db("sea", "city")
    m = get_map(client, db_id)
    assert m["layout"] == "pca" and m["layout_status"] == "unavailable" and m["layout_job_id"] is None
    assert layout_jobs(service, db_id) == []
    assert get_map(client, db_id, layout="umap")["layout"] == "pca"
    assert layout_jobs(service, db_id) == []


def test_layout_is_queued_after_embedding_and_the_map_switches(client, tmp_path, service, fake_fit):
    db_id, _ = make_big_db(client, tmp_path)
    job = settle(service, db_id)
    assert job["status"] == "completed" and fake_fit.calls == 1
    progress = json.loads(job["progress"])
    assert progress["stage"] == "complete" and progress["completed"] == 100
    m = get_map(client, db_id)
    assert m["layout"] == "umap" and m["layout_status"] == "ready" and m["layout_job_id"] is None
    assert len(m["points"]) == 64 and m["cached"] is True
    cached = np.load(next((service.root / "projections" / db_id).glob("*.umap3.npy")))
    assert [p["x"] for p in m["points"]] == pytest.approx(cached[:, 0].tolist())
    assert get_map(client, db_id)["points"] == m["points"]
    # the database list does not show the layout as the database's latest job
    assert client.get(f"/v2/databases/{db_id}").json()["database"]["latest_job"]["kind"] == "create"
    assert len(layout_jobs(service, db_id)) == 1


def test_pca_request_is_the_original_payload(client, tmp_path, service, fake_fit):
    from wisp_slice.exploration import full_projection
    db_id, _ = make_big_db(client, tmp_path)
    settle(service, db_id)
    pca = get_map(client, db_id, layout="pca")
    assert pca["layout"] == "pca" and pca["layout_status"] == "ready"
    index = service.embedding.index(db_id)
    expected = full_projection(index.matrix, index.chunk_ids, seed=1337, cache_key="x")["coordinates"]
    assert np.allclose([[p["x"], p["y"], p["z"]] for p in pca["points"]], np.array(expected), atol=1e-5)
    assert set(pca["points"][0]) == {"chunk_id", "x", "y", "z", "source_id", "seq"}
    umap = get_map(client, db_id)
    assert [p["chunk_id"] for p in umap["points"]] == [p["chunk_id"] for p in pca["points"]]
    assert [p["x"] for p in umap["points"]] != [p["x"] for p in pca["points"]]
    assert get_map(client, db_id, layout="pca")["points"] == pca["points"]
    bad = client.get(f"/v2/databases/{db_id}/map", params={"layout": "tsne"})
    assert bad.status_code == 422


def test_pca_while_computing_then_umap(client, tmp_path, service, fake_fit):
    fake_fit.gate = threading.Event()
    db_id, _ = make_big_db(client, tmp_path)
    assert fake_fit.entered.wait(10)
    m = get_map(client, db_id)
    assert m["layout"] == "pca" and m["layout_status"] == "computing" and m["layout_job_id"]
    job = client.get(f"/v2/jobs/{m['layout_job_id']}").json()["job"]
    assert job["kind"] == "layout" and job["status"] == "running" and job["progress"]["stage"] == "neighbours"
    assert get_map(client, db_id, layout="pca")["layout_job_id"] == m["layout_job_id"]
    assert len(layout_jobs(service, db_id)) == 1                          # asking again does not queue a second one
    fake_fit.gate.set()
    wait_job(client, m["layout_job_id"])
    assert get_map(client, db_id)["layout"] == "umap"


def test_cache_reuse_across_restarts_and_invalidation_when_passages_change(client, tmp_path, service, embedder, extractor, fake_fit):
    db_id, ids = make_big_db(client, tmp_path)
    settle(service, db_id)
    assert fake_fit.calls == 1
    root = service.root
    service.close()
    svc = SpeculateService(root, embedders={embedder.model_name: embedder}, extractor=extractor)
    try:
        from fastapi.testclient import TestClient
        from wisp_slice.service import create_app
        from wisp_slice.storage import CacheStore
        from .conftest import FakeV1Engine
        store = CacheStore(tmp_path / "v1b")
        app = create_app(FakeV1Engine(store), cache_store=store)
        app.state.speculate = svc
        c2 = TestClient(app)
        m = get_map(c2, db_id)
        assert m["layout"] == "umap" and m["layout_status"] == "ready"
        assert fake_fit.calls == 1 and len(layout_jobs(svc, db_id)) == 1             # reused: no new job
        # more passages: the cache no longer matches, so a new layout job runs after the embed job
        more = write_source(tmp_path / "big", "second", 60)
        added = c2.post("/v2/sources/import", json={"paths": [str(more)]}).json()["sources"][0]["id"]
        r = c2.post(f"/v2/databases/{db_id}/sources", json={"source_ids": [added]})
        assert r.status_code == 202, r.text
        wait_job(c2, r.json()["job"]["id"])
        job = settle_new(svc, db_id, 1)
        assert job["status"] == "completed" and fake_fit.calls == 2
        m = get_map(c2, db_id)
        assert m["layout"] == "umap" and len(m["points"]) == 124
        assert len(list((svc.root / "projections" / db_id).glob("*.umap3.npy"))) == 1   # the old state's files are gone
    finally:
        svc.close()


def settle_new(service, db_id, already, timeout=120):
    deadline = time.time() + timeout
    while time.time() < deadline:
        jobs = layout_jobs(service, db_id)
        if len(jobs) > already and jobs[-1]["status"] in TERMINAL:
            return jobs[-1]
        time.sleep(0.02)
    raise AssertionError("no new finished layout job")


def test_same_count_different_passages_does_not_reuse_a_layout(client, tmp_path, service, fake_fit):
    db_id, _ = make_big_db(client, tmp_path)
    settle(service, db_id)
    row = service.embedding.get_db(db_id)
    index = service.embedding.index(db_id)
    safe = "fake-embed"
    same_count = layout_mod.LayoutCache(service.root / "projections" / db_id, len(index.chunk_ids), safe,
                                        layout_mod.chunk_hash(["other"] * len(index.chunk_ids)))
    assert not same_count.valid()
    assert service.embedding._layout_cache(row, index).valid()


def test_failed_layout_is_reported_not_retried_and_can_be_retried(client, tmp_path, service, fake_fit):
    fake_fit.fail = True
    db_id, _ = make_big_db(client, tmp_path)
    job = settle(service, db_id)
    assert job["status"] == "failed" and json.loads(job["error"])["code"] == "job_failed"
    m = get_map(client, db_id)
    assert m["layout"] == "pca" and m["layout_status"] == "failed" and m["layout_job_id"] is None
    get_map(client, db_id)
    assert len(layout_jobs(service, db_id)) == 1 and fake_fit.calls == 1          # a failing fit does not loop
    fake_fit.fail = False
    m = get_map(client, db_id, layout="umap")                                    # an explicit request tries again
    assert m["layout_status"] == "computing"
    settle_new(service, db_id, 1)
    assert get_map(client, db_id)["layout"] == "umap"


def test_cancelled_layout_leaves_pca_and_is_not_requeued(client, tmp_path, service, fake_fit):
    fake_fit.gate = threading.Event()
    db_id, _ = make_big_db(client, tmp_path)
    assert fake_fit.entered.wait(10)
    job_id = layout_jobs(service, db_id)[0]["id"]
    client.delete(f"/v2/jobs/{job_id}")
    fake_fit.gate.set()
    job = wait_job(client, job_id)
    assert job["status"] == "cancelled" and job["error"]["code"] == "job_cancelled"
    m = get_map(client, db_id)
    assert m["layout"] == "pca" and m["layout_status"] == "unavailable"
    assert len(layout_jobs(service, db_id)) == 1
    assert not list((service.root / "projections" / db_id).glob("*.umap3.npy"))


def test_interrupted_layout_is_queued_again_when_the_map_is_asked_for(client, tmp_path, service, embedder, extractor, fake_fit):
    fake_fit.gate = threading.Event()
    db_id, _ = make_big_db(client, tmp_path)
    assert fake_fit.entered.wait(10)
    root = service.root
    fake_fit.gate.set()
    service.close()
    with sqlite3.connect(root / "speculate.sqlite") as c:           # as if the engine had stopped mid-fit
        c.execute("DELETE FROM embed_job WHERE kind='layout'")
        c.execute("INSERT INTO embed_job(id,db_id,kind,status,created_at,updated_at) VALUES('job_old',?,'layout','running','2026-01-01','2026-01-01')", (db_id,))
    import shutil
    shutil.rmtree(root / "projections" / db_id, ignore_errors=True)
    svc = SpeculateService(root, embedders={embedder.model_name: embedder}, extractor=extractor)
    try:
        assert svc.db.one("SELECT status FROM embed_job WHERE id='job_old'")["status"] == "interrupted"
        m = svc.embedding.map(db_id, False)
        assert m["layout_status"] == "computing"
        job = settle_new(svc, db_id, 1)
        assert job["status"] == "completed"
        assert svc.embedding.map(db_id, False)["layout"] == "umap"
    finally:
        svc.close()


def test_missing_umap_fails_the_job_with_a_clear_code(client, tmp_path, service, monkeypatch):
    real_fit = layout_mod.fit

    def no_umap(matrix, **kw):
        import builtins
        original = builtins.__import__

        def blocked(name, *a, **k):
            if name == "umap" or name.startswith("umap."):
                raise ImportError("no umap")
            return original(name, *a, **k)
        monkeypatch.setattr(builtins, "__import__", blocked)
        try:
            return real_fit(matrix, **kw)
        finally:
            monkeypatch.setattr(builtins, "__import__", original)

    monkeypatch.setattr(layout_mod, "fit", no_umap)
    db_id, _ = make_big_db(client, tmp_path)
    job = settle(service, db_id)
    assert job["status"] == "failed" and json.loads(job["error"])["code"] == "layout_unavailable"
    assert get_map(client, db_id)["layout_status"] == "failed"


def test_real_umap_end_to_end(client, tmp_path, service):
    """No stand-in: the real fit on the fake embedder's passages (also warms nothing the others rely on)."""
    db_id, _ = make_big_db(client, tmp_path)
    job = settle(service, db_id)
    assert job["status"] == "completed", job
    m = get_map(client, db_id)
    assert m["layout"] == "umap" and len(m["points"]) == 64
    assert np.isfinite([[p["x"], p["y"], p["z"]] for p in m["points"]]).all()
    directory = service.root / "projections" / db_id
    names = sorted(p.name.split(".", 1)[1] for p in directory.iterdir() if "umap" in p.name or "nn_" in p.name or "layout" in p.name)
    assert names == ["layout.json", "nn_dist.npy", "nn_idx.npy", "umap2.npy", "umap3.npy"]
    pca = get_map(client, db_id, layout="pca")
    assert pca["layout"] == "pca" and pca["points"] != m["points"]



def test_trustworthiness_tool_reads_a_database_read_only(client, tmp_path, service):
    """The dev tool lists databases, loads the stored vectors, and reports PCA against UMAP on the real fit."""
    import importlib.util
    from pathlib import Path
    db_id, _ = make_big_db(client, tmp_path)
    settle(service, db_id)
    path = Path(__file__).resolve().parents[2] / "tools" / "layout_trustworthiness.py"
    spec = importlib.util.spec_from_file_location("layout_trustworthiness", path)
    tool = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tool)
    root = service.root
    assert tool.main(["--data-root", str(root)]) == 0
    matrix, ids = tool.load(root, db_id)
    index = service.embedding.index(db_id)
    assert ids == index.chunk_ids and np.array_equal(matrix, index.matrix)
    result = tool.measure(matrix, ids)
    assert result["passages"] == 64 and result["k"] == 15
    assert all(0.5 < result[key] <= 1.0 for key in ("pca_3d", "umap_3d", "umap_2d")), result


def test_a_layout_job_never_blocks_purging_a_database(client, make_db, service):
    """A background layout job is not an embedding: it must not hold a database's permanent delete back."""
    db_id, _ = make_db()
    now = "2026-11-19T00:00:00Z"
    service.db.run("INSERT INTO embed_job(id,db_id,kind,status,progress,request,created_at,updated_at) "
                   "VALUES('job_layout_x',?,'layout','queued','{}','{}',?,?)", (db_id, now, now))
    assert service.library._blockers("db", db_id) == []
    service.db.run("INSERT INTO embed_job(id,db_id,kind,status,progress,request,created_at,updated_at) "
                   "VALUES('job_add_x',?,'add','queued','{}','{}',?,?)", (db_id, now, now))
    assert {"kind": "job", "id": "job_add_x"} in service.library._blockers("db", db_id)
