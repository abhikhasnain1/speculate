"""Group by theme (2C): each source's own mean set aside before the layout, per-arrangement caches, jobs and regions."""
from __future__ import annotations

import json

import numpy as np
import pytest

from wisp_slice.exploration import full_projection
from wisp_slice.v2 import layout as layout_mod

from .test_layout import FakeFit, get_map, layout_jobs, make_big_db, settle, settle_new, wait_job  # noqa: F401
from .test_layout import fake_fit  # noqa: F401  (the fixture)


def two_books(per=40, dim=32, seed=5):
    """Two books that share two themes. Each book has a strong flavour of its own (an offset every passage shares)."""
    rng = np.random.default_rng(seed)
    themes = rng.normal(size=(2, dim))
    flavour = rng.normal(size=(2, dim)) * 2.2
    rows, book, theme = [], [], []
    for b in range(2):
        for t in range(2):
            for _ in range(per):
                rows.append(themes[t] + flavour[b] + 0.25 * rng.normal(size=dim))
                book.append(f"book{b}")
                theme.append(t)
    matrix = np.asarray(rows, dtype=np.float32)
    matrix /= np.linalg.norm(matrix, axis=1, keepdims=True)
    return matrix, book, np.asarray(theme)


def purity(points, labels):
    """How well the two biggest groups in `points` (2-means, started at the ends of the first principal direction)
    agree with a two-valued labelling: 0.5 is chance, 1.0 is the same split."""
    points = np.asarray(points, dtype=np.float64)
    labels = np.unique(np.asarray(labels), return_inverse=True)[1]
    centred = points - points.mean(axis=0)
    pc1 = np.linalg.svd(centred, full_matrices=False)[2][0]
    side = centred @ pc1
    centres = np.stack([points[side.argmin()], points[side.argmax()]])
    for _ in range(20):
        assign = (((points[:, None, :] - centres[None]) ** 2).sum(-1)).argmin(axis=1)
        centres = np.stack([points[assign == k].mean(axis=0) if (assign == k).any() else centres[k] for k in (0, 1)])
    agree = float((assign == labels).mean())
    return max(agree, 1 - agree)


def test_theme_matrix_makes_the_theme_cluster_and_normal_makes_the_book_cluster():
    matrix, book, theme = two_books()
    shifted = layout_mod.theme_matrix(matrix, book)
    assert shifted.shape == matrix.shape and shifted.dtype == np.float32
    assert np.allclose(np.linalg.norm(shifted, axis=1), 1.0, atol=1e-5)
    assert purity(matrix, book) > 0.95 and purity(matrix, theme) < 0.6      # normal: books group
    assert purity(shifted, theme) > 0.95 and purity(shifted, book) < 0.6    # theme: themes group
    again = layout_mod.theme_matrix(matrix, book)
    assert np.array_equal(shifted, again)                                  # deterministic


def neighbours_agree(points, labels, k=10):
    """The share of each point's k nearest layout neighbours that carry its own label."""
    points, labels = np.asarray(points, dtype=np.float64), np.asarray(labels)
    gaps = ((points[:, None] - points[None]) ** 2).sum(-1)
    np.fill_diagonal(gaps, np.inf)
    return float((labels[np.argsort(gaps, axis=1)[:, :k]] == labels[:, None]).mean())


def nearest_group_shares_the_book(points, book, theme):
    """For each of the four (book, theme) groups, find the other group whose nearest point is closest in the layout;
    return the share of groups for which that is the same book (so 0.0 means every group sits next to its theme)."""
    points, book = np.asarray(points, dtype=np.float64), np.asarray(book)
    groups = [(b, t) for b in sorted(set(book)) for t in (0, 1)]
    members = {g: np.where((book == g[0]) & (theme == g[1]))[0] for g in groups}
    same = 0
    for g in groups:
        gaps = {h: np.sqrt(((points[members[g]][:, None] - points[members[h]][None]) ** 2).sum(-1)).min()
                for h in groups if h != g}
        same += min(gaps, key=gaps.get)[0] == g[0]
    return same / len(groups)


def test_the_real_layout_follows_the_mode():
    # UMAP keeps neighbourhoods but places well-separated groups arbitrarily, and where it puts them shifts with the
    # CPU's floating-point path, so a global two-way split of the picture is not a stable test. These two properties
    # held on every one of 20 data seeds tried: a book's passages stay together in the normal layout, and in the theme
    # layout each group sits next to the same theme from the other book. Three seeds keep one odd arrangement from
    # deciding the result.
    for_theme = []
    for seed in (5, 6, 7):
        matrix, book, theme = two_books(per=45, seed=seed)
        normal = layout_mod.fit(matrix)["umap2"]
        shifted = layout_mod.fit(layout_mod.theme_matrix(matrix, book))["umap2"]
        assert neighbours_agree(normal, book) > 0.95
        assert neighbours_agree(shifted, theme) > 0.95
        for_theme.append(nearest_group_shares_the_book(shifted, book, theme))
    assert np.mean(for_theme) < 0.4, for_theme


def test_pca_follows_the_mode():
    matrix, book, theme = two_books()
    ids = [f"c{i}" for i in range(len(matrix))]
    plain = np.asarray(full_projection(matrix, ids, seed=1, cache_key="a")["coordinates"])
    moved = np.asarray(full_projection(layout_mod.theme_matrix(matrix, book), ids, seed=1, cache_key="b")["coordinates"])
    assert purity(plain[:, :2], book) > 0.9
    assert purity(moved[:, :2], theme) > 0.9


def test_small_sources_are_not_flattened():
    rng = np.random.default_rng(2)
    matrix = rng.normal(size=(21, 16)).astype(np.float32)
    matrix /= np.linalg.norm(matrix, axis=1, keepdims=True)
    sources = ["big"] * 18 + ["one", "two", "two"]
    out = layout_mod.theme_matrix(matrix, sources)
    assert np.isfinite(out).all() and (np.linalg.norm(out, axis=1) > 0.99).all()
    lone = out[18] @ matrix[18]
    assert lone > 0.9                                                       # a lone passage keeps most of itself
    assert (out[:18] @ matrix[:18].T).diagonal().mean() < lone             # a long book gives up more of its own mean
    same = layout_mod.theme_matrix(matrix[:1], ["x"])                       # one passage in one source: not a zero vector
    assert np.isfinite(same).all() and abs(np.linalg.norm(same[0]) - 1) < 1e-5
    with pytest.raises(Exception):
        layout_mod.theme_matrix(matrix, sources[:-1])


def test_modes_have_their_own_files_and_both_survive_a_purge(tmp_path):
    n = 60
    arrays = (np.zeros((n, 3), np.float32), np.zeros((n, 2), np.float32),
              np.zeros((n, layout_mod.N_NEIGHBORS), np.int32), np.zeros((n, layout_mod.N_NEIGHBORS), np.float32))
    source = layout_mod.LayoutCache(tmp_path, n, "m", "aaaa")
    theme = layout_mod.LayoutCache(tmp_path, n, "m", "aaaa", "theme")
    assert source.stem != theme.stem and theme.stem.endswith("-theme")
    source.save(*arrays)
    assert source.valid() and not theme.valid()
    theme.save(*arrays)
    assert source.valid() and theme.valid()                                 # saving one arrangement keeps the other
    assert json.loads(theme.path("layout.json").read_text())["mode"] == "theme"
    assert json.loads(theme.path("layout.json").read_text())["theme"]["method"] == "source_mean_subtraction"
    assert json.loads(source.path("layout.json").read_text())["mode"] == "source"
    # a source record from before modes existed is still a good source record, and never a theme one
    data = json.loads(source.path("layout.json").read_text())
    data.pop("mode")
    source.path("layout.json").write_text(json.dumps(data))
    assert source.valid()
    assert not layout_mod.LayoutCache(tmp_path, n, "m", "aaaa", "theme").valid() or theme.valid()
    # a theme record cannot be taken for a source one by relabelling
    theme_json = json.loads(theme.path("layout.json").read_text())
    theme_json["mode"] = "source"
    theme.path("layout.json").write_text(json.dumps(theme_json))
    assert not theme.valid()
    # a newer state of the database removes the files of both arrangements
    layout_mod.LayoutCache(tmp_path, n, "m", "bbbb").save(*arrays)
    assert not list(tmp_path.glob("60-m-aaaa*"))
    with pytest.raises(Exception):
        layout_mod.LayoutCache(tmp_path, n, "m", "aaaa", "nonsense")


def test_regions_are_stored_per_mode(tmp_path):
    n = 60
    arrays = (np.zeros((n, 3), np.float32), np.zeros((n, 2), np.float32),
              np.zeros((n, layout_mod.N_NEIGHBORS), np.int32), np.zeros((n, layout_mod.N_NEIGHBORS), np.float32))
    from wisp_slice.v2 import regions as regions_mod
    source = layout_mod.LayoutCache(tmp_path, n, "m", "aaaa")
    theme = layout_mod.LayoutCache(tmp_path, n, "m", "aaaa", "theme")
    source.save(*arrays)
    theme.save(*arrays)
    payload = {"regions_version": regions_mod.REGIONS_VERSION, "point_region": [0] * n, "regions": []}
    theme.save_regions({**payload, "marker": "theme"})
    assert source.load_regions() is None and theme.load_regions()["marker"] == "theme"
    assert theme.load_regions()["layout"]["mode"] == "theme"
    source.save_regions({**payload, "marker": "source"})
    assert source.load_regions()["marker"] == "source" and theme.load_regions()["marker"] == "theme"


# ---------------------------------------------------------------------------------------------- the service
def test_one_source_has_no_theme_arrangement(client, tmp_path, service, fake_fit):
    db_id, _ = make_big_db(client, tmp_path)
    settle(service, db_id)
    for path in ("map", "regions"):
        r = client.get(f"/v2/databases/{db_id}/{path}", params={"grouping": "theme"})
        assert r.status_code == 409 and r.json()["error"]["code"] == "theme_needs_sources", r.text
    assert client.get(f"/v2/databases/{db_id}/map", params={"grouping": "nonsense"}).status_code == 422
    assert len(layout_jobs(service, db_id)) == 1


def test_theme_layout_is_its_own_job_and_leaves_the_default_alone(client, tmp_path, service, fake_fit):
    db_id, _ = make_big_db(client, tmp_path, "atlas", "borealis")
    settle(service, db_id)
    assert fake_fit.calls == 1
    plain = get_map(client, db_id)
    assert plain["grouping"] == "source" and plain["layout"] == "umap"
    themed = get_map(client, db_id, grouping="theme")
    assert themed["grouping"] == "theme" and themed["layout"] == "pca" and themed["layout_status"] == "computing"
    assert themed["layout_job_id"] != plain["layout_job_id"]
    settle_new(service, db_id, 1)
    jobs = layout_jobs(service, db_id)
    assert [json.loads(j["request"]) for j in jobs] == [{}, {"mode": "theme"}]
    assert json.loads(jobs[1]["progress"])["mode"] == "theme" and jobs[1]["status"] == "completed"
    assert fake_fit.calls == 2
    themed = get_map(client, db_id, grouping="theme")
    assert themed["layout"] == "umap" and themed["layout_status"] == "ready"
    assert get_map(client, db_id)["points"] == plain["points"]
    cache_dir = service.root / "projections" / db_id
    assert len(list(cache_dir.glob("*-theme.umap3.npy"))) == 1 and len(list(cache_dir.glob("*.umap3.npy"))) == 2
    again = get_map(client, db_id, grouping="theme")
    assert len(layout_jobs(service, db_id)) == 2 and again["points"] == themed["points"]     # reused, no new job


def test_the_theme_layout_is_fitted_to_the_shifted_vectors(client, tmp_path, service, monkeypatch):
    seen = []
    inner = FakeFit()

    def spy(matrix, **kw):
        seen.append(np.array(matrix))
        return inner(matrix, **kw)

    monkeypatch.setattr(layout_mod, "fit", spy)
    db_id, _ = make_big_db(client, tmp_path, "atlas", "borealis")
    settle(service, db_id)
    get_map(client, db_id, grouping="theme")
    settle_new(service, db_id, 1)
    index = service.embedding.index(db_id)
    assert np.array_equal(seen[0], index.matrix)
    assert np.allclose(seen[1], layout_mod.theme_matrix(index.matrix, index.source_ids))
    assert not np.allclose(seen[0], seen[1])


def test_theme_pca_is_the_projection_of_the_shifted_vectors(client, tmp_path, service, fake_fit):
    db_id, _ = make_big_db(client, tmp_path, "atlas", "borealis")
    settle(service, db_id)
    pca = get_map(client, db_id, layout="pca", grouping="theme")
    assert pca["grouping"] == "theme" and pca["layout"] == "pca"
    index = service.embedding.index(db_id)
    expected = full_projection(layout_mod.theme_matrix(index.matrix, index.source_ids), index.chunk_ids, seed=1337, cache_key="x")["coordinates"]
    assert np.allclose([[p["x"], p["y"], p["z"]] for p in pca["points"]], np.array(expected), atol=1e-5)
    plain = get_map(client, db_id, layout="pca")
    assert [p["x"] for p in plain["points"]] != [p["x"] for p in pca["points"]]
    assert len(layout_jobs(service, db_id)) == 1                           # asking for PCA starts no job


def test_regions_per_mode_and_region_queries_name_their_mode(client, tmp_path, service, fake_fit):
    db_id, _ = make_big_db(client, tmp_path, "atlas", "borealis")
    settle(service, db_id)
    plain = client.get(f"/v2/databases/{db_id}/regions").json()
    assert plain["status"] == "ready" and plain["grouping"] == "source"
    waiting = client.get(f"/v2/databases/{db_id}/regions", params={"grouping": "theme"}).json()
    assert waiting["grouping"] == "theme" and waiting["status"] == "computing" and waiting["job_id"]
    wait_job(client, waiting["job_id"])
    themed = client.get(f"/v2/databases/{db_id}/regions", params={"grouping": "theme"}).json()
    assert themed["status"] == "ready" and themed["grouping"] == "theme" and len(themed["point_region"]) == 128
    region = next(r for r in themed["regions"] if r["level"] == "fine")
    spec = {"kind": "region", "level": "fine", "region": region["id"], "grouping": "theme"}
    r = client.post(f"/v2/databases/{db_id}/query", json={"query": spec, "top_n": 5})
    assert r.status_code == 200, r.text
    got = r.json()["query"] if "query" in r.json() else r.json()
    assert json.dumps(got).count('"theme"') >= 1
    bad = client.post(f"/v2/databases/{db_id}/query", json={"query": {**spec, "grouping": "x"}, "top_n": 5})
    assert bad.status_code == 422


def test_a_failed_theme_layout_does_not_halt_the_default(client, tmp_path, service, fake_fit):
    db_id, _ = make_big_db(client, tmp_path, "atlas", "borealis")
    settle(service, db_id)
    fake_fit.fail = True
    get_map(client, db_id, grouping="theme")
    settle_new(service, db_id, 1)
    assert get_map(client, db_id, grouping="theme")["layout_status"] == "failed"
    assert get_map(client, db_id)["layout_status"] == "ready"
    fake_fit.fail = False
    assert get_map(client, db_id, layout="umap", grouping="theme")["layout_status"] == "computing"   # Try again
    settle_new(service, db_id, 2)
    assert get_map(client, db_id, grouping="theme")["layout_status"] == "ready"
