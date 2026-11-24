"""Observe phase D: distinctive words (keyness for any selection), PageRank, central passages and bridges."""
from __future__ import annotations

import json
import time

import numpy as np
import pytest

from wisp_slice.v2 import graph
from wisp_slice.v2 import keywords as keywords_mod
from wisp_slice.v2 import layout as layout_mod
from wisp_slice.v2 import regions as regions_mod
from wisp_slice.v2.vocab import fold as vocab_fold

from .conftest import wait_job
from .test_layout import THEMES, layout_jobs, settle

K = layout_mod.N_NEIGHBORS


# ---------------------------------------------------------------------------------------------- helpers
def knn(points: np.ndarray, k: int = K) -> np.ndarray:
    """Exact k nearest neighbours (nearest first, never the point itself) by Euclidean distance."""
    d = np.linalg.norm(points[:, None, :] - points[None, :, :], axis=2)
    np.fill_diagonal(d, np.inf)
    return np.argsort(d, axis=1, kind="stable")[:, :k].astype(np.int32)


def two_blobs(per_blob=40, planted=5, seed=3):
    """Two tight blobs far apart and a few passages halfway between them. Truth: 0 for blob A, 1 for blob B, and the
    planted passages sit in neither (-1)."""
    rng = np.random.default_rng(seed)
    a = rng.normal(0, 0.4, (per_blob, 2))
    b = rng.normal(0, 0.4, (per_blob, 2)) + [10.0, 0.0]
    mid = np.c_[np.full(planted, 5.0) + rng.normal(0, 0.05, planted), rng.normal(0, 0.05, planted)]
    points = np.vstack([a, b, mid])
    assign = np.r_[np.zeros(per_blob, int), np.ones(per_blob, int), np.full(planted, -1)]
    return points, assign


# ---------------------------------------------------------------------------------------------- PageRank
def test_pagerank_matches_the_closed_form_on_a_small_known_graph():
    # 0 -> 1, 1 -> 2, 2 -> 0, 3 -> 0 (k = 1): node 3 has no in-links, node 0 has two.
    idx = np.array([[1], [2], [0], [0]])
    n, d = 4, graph.DAMPING
    p = np.zeros((n, n))
    for i, row in enumerate(idx):
        p[i, row] = 1.0
    expected = np.linalg.solve(np.eye(n) - d * p.T, np.full(n, (1 - d) / n))
    got = graph.pagerank(idx)
    assert got == pytest.approx(expected / expected.sum(), abs=1e-8)
    assert got.sum() == pytest.approx(1.0) and got.argmax() == 0 and got.argmin() == 3


def test_pagerank_hub_ring_empty_and_deterministic():
    star = np.array([[0], [0], [0], [0], [0]])                        # everyone lists node 0 (and 0 lists itself)
    rank = graph.pagerank(star)
    assert rank.argmax() == 0 and rank[0] > 0.5 and rank[1:] == pytest.approx(np.full(4, rank[1]))
    ring = np.array([[1], [2], [3], [4], [0]])
    assert graph.pagerank(ring) == pytest.approx(np.full(5, 0.2))     # symmetric: everyone equal
    assert graph.pagerank(np.zeros((0, 3), int)).shape == (0,)
    points, _ = two_blobs()
    idx = knn(points)
    assert np.array_equal(graph.pagerank(idx), graph.pagerank(idx.copy()))
    weights = np.linspace(1, 2, idx.shape[1])[None, :].repeat(len(idx), 0)
    assert graph.pagerank(idx, weights=weights).sum() == pytest.approx(1.0)


def test_central_takes_the_highest_rank_and_the_lowest_index_on_a_tie():
    rank = np.array([0.1, 0.4, 0.2, 0.4, 0.5])
    assert graph.central(np.array([0, 1, 2, 3]), rank) == 1
    assert graph.central(np.array([3, 1]), rank) == 3                 # members in the order given: first of the equals
    assert graph.central(np.array([4]), rank) == 4


def test_a_regions_example_is_its_central_passage_not_the_one_nearest_the_peak():
    rng = np.random.default_rng(2)
    c2 = rng.normal(0, 1, (80, 2)).astype(np.float32)
    texts = ["alpha beta gamma delta"] * 80
    ids = [f"c{i}" for i in range(80)]
    rank = np.full(80, 1 / 80)
    rank[7] = 0.5                                                      # a hub far from the density peak
    c3 = np.c_[c2, np.zeros(80)].astype(np.float32)
    plain = regions_mod.build(c2, c3, texts, ids, ["s"] * 80)
    central = regions_mod.build(c2, c3, texts, ids, ["s"] * 80, pagerank=rank)
    first = [r for r in central["regions"] if r["level"] == "fine"][0]
    assert first["example"]["chunk_id"] == "c7" and first["example"]["pagerank"] == pytest.approx(0.5)
    assert plain["regions"][0]["example"]["chunk_id"] != "c7" and "pagerank" not in plain["regions"][0]["example"]


# ---------------------------------------------------------------------------------------------- bridges
def test_bridge_scores_find_the_passages_halfway_between_two_blobs():
    points, assign = two_blobs()
    idx = knn(points)
    out = graph.bridge_scores(idx, assign)
    planted = np.arange(80, 85)
    assert set(np.argsort(-out["score"], kind="stable")[:5]) == set(planted.tolist())
    assert (out["score"][planted] >= graph.MIN_SECOND_SHARE).all()
    assert (out["score"][:80] == 0).all()                            # inside a blob: the second share is under 30 %
    assert set(zip(out["a"][planted].tolist(), out["b"][planted].tolist())) <= {(0, 1), (1, 0)}
    shares = out["share_a"][planted] + out["share_b"][planted]
    assert (shares > 0.5).all() and (out["share_b"][planted] <= out["share_a"][planted]).all()
    again = graph.bridge_scores(idx, assign)
    assert all(np.array_equal(out[key], again[key]) for key in out)


def test_the_bridge_score_is_the_smaller_share_and_needs_a_second_share_of_thirty_percent():
    idx = np.arange(10)[:, None] * 0 + np.array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])[None, :]   # every row lists nodes 0-9
    assign = np.array([0] * 6 + [1] * 3 + [2])                       # shares of every row: 0.6, 0.3, 0.1
    out = graph.bridge_scores(idx, assign)
    assert out["score"][0] == pytest.approx(0.3) and (out["a"][0], out["b"][0]) == (0, 1)
    assert out["share_a"][0] == pytest.approx(0.6) and out["share_b"][0] == pytest.approx(0.3)
    low = graph.bridge_scores(idx, np.array([0] * 8 + [1, 2]))       # 0.8 and 0.1: not a bridge
    assert (low["score"] == 0).all() and low["b"][0] == 1
    only = graph.bridge_scores(idx, np.zeros(10, int))               # a single region: nothing to bridge
    assert (only["score"] == 0).all() and (only["b"] == -1).all()
    none = graph.bridge_scores(idx, np.full(10, -1))                 # no regions at all
    assert (none["score"] == 0).all() and (none["a"] == -1).all()
    assert graph.bridge_scores(np.zeros((0, 3), int), np.zeros(0, int))["score"].shape == (0,)


def test_a_chosen_pair_scores_the_smaller_of_those_two_shares():
    points, assign = two_blobs(planted=4)
    idx = knn(points)
    out = graph.pair_scores(idx, assign, 0, 1)
    planted = np.arange(80, 84)
    assert (out["score"][planted] >= graph.MIN_SECOND_SHARE).all() and (out["score"][:80] == 0).all()
    assert (out["a"] == 0).all() and (out["b"] == 1).all()
    assert (graph.pair_scores(idx, assign, 0, 5)["score"] == 0).all()   # a region nobody neighbours


# ---------------------------------------------------------------------------------------------- keyness
FILLER = "river morning window letter garden stone paper winter table silver".split()
RARE = "zeppelin dirigible hangar ballast gondola".split()


def planted_corpus(selected=30, rest=170, seed=4):
    rng = np.random.default_rng(seed)
    texts = [" ".join(list(rng.choice(RARE, 5)) + list(rng.choice(FILLER, 20))) for _ in range(selected)]
    texts += [" ".join(rng.choice(FILLER, 25)) for _ in range(rest)]
    texts[selected + 3] += " zeppelin"                                # one stray use outside the selection
    rows = np.zeros(selected + rest, bool)
    rows[:selected] = True
    return texts, rows


def score(texts, rows, **kwargs):
    corpus = regions_mod.Corpus(texts)
    total = np.asarray(corpus.counts.sum(axis=0), dtype=np.float64).ravel()
    selected = np.asarray(corpus.counts.T @ rows.astype(np.float32), dtype=np.float64).ravel()
    z, over = keywords_mod.keyness(selected, total, **kwargs)
    return corpus, selected, total, z, over


def test_keyness_ranks_the_planted_vocabulary_first_and_filler_not_at_all():
    texts, rows = planted_corpus()
    corpus, selected, total, z, over = score(texts, rows)
    order = [corpus.surface[t] for t in np.argsort(-np.where(over, z, -np.inf))[:5]]
    assert set(order) == set(RARE)
    zeppelin = corpus.terms.index("zeppelin")
    assert selected[zeppelin] > 0 and total[zeppelin] - selected[zeppelin] == 1       # the stray use counts as "the rest"
    assert not any(over[corpus.terms.index(w)] and z[corpus.terms.index(w)] > min(z[corpus.terms.index(r)] for r in corpus.terms if r in RARE)
                   for w in FILLER if w in corpus.terms)


def test_a_word_seen_once_does_not_beat_a_word_used_often():
    texts = ["ordinary text about nothing"] * 100 + ["onceonly " + "lantern " * 20 + "plain"] * 5
    texts[100] = texts[100].replace("lantern", "lantern", 1)
    rows = np.zeros(len(texts), bool)
    rows[100:] = True
    corpus, selected, total, z, over = score(texts, rows)
    assert z[corpus.terms.index("lantern")] > z[corpus.terms.index("onceonly")] > 0


# ---------------------------------------------------------------------------------------------- a real database
def write_topics(folder, name="atlas", paragraphs=90, planted=(10, 25, 40, 55, 70)):
    """Three topics (paragraph i is about topic i % 3), and a few paragraphs written half about topic 0 and half about
    topic 1, so a neighbour search from one of them finds both."""
    rng = np.random.default_rng(sum(map(ord, name)) + 11)
    paras = []
    for i in range(paragraphs):
        if i in planted:
            words = list(rng.choice(THEMES[0], 7)) + list(rng.choice(THEMES[1], 7))
            rng.shuffle(words)
        else:
            words = list(rng.choice(THEMES[i % 3], 14))
        paras.append(" ".join(words) + f" {name} {i}.")
    path = folder / f"{name}.txt"
    path.write_bytes("\n\n".join(paras).encode("utf-8"))
    return path


# Row numbers (map order: atlas first, then borealis) of the paragraphs written half about topic 0, half about topic 1.
PLANTED_ROWS = (10, 25, 40, 55, 70, 95, 110, 125, 140, 155)


def topic_fit(matrix, *, check=lambda: None, progress=lambda *a, **k: None):
    """Stands in for UMAP: the first principal components for positions, exact cosine neighbours for the graph. The
    planted rows get a neighbour list that splits 8 / 7 between the two topics they straddle, as a real layout of
    well-mixed passages would give them (a text this short does not embed that cleanly)."""
    progress("neighbours", 0, 100)
    m = matrix.astype(np.float64)
    centred = m - m.mean(axis=0)
    _, _, vt = np.linalg.svd(centred, full_matrices=False)
    coords = (centred @ vt[:3].T).astype(np.float32)
    unit = m / np.linalg.norm(m, axis=1, keepdims=True)
    sims = unit @ unit.T
    np.fill_diagonal(sims, -np.inf)
    idx = np.argsort(-sims, axis=1, kind="stable")[:, :K].astype(np.int32)
    pure = [r for r in range(len(m)) if r not in PLANTED_ROWS]
    for i in PLANTED_ROWS:
        near = [sorted((r for r in pure if (r % 90) % 3 == t), key=lambda r: -sims[i, r])[:cut] for t, cut in ((0, 8), (1, 7))]
        idx[i] = [x for pair in zip(near[0], near[1] + [near[0][-1]]) for x in pair][:K]
    dist = np.take_along_axis(1 - sims, idx, axis=1).astype(np.float32)
    return {"umap3": coords, "umap2": coords[:, :2].copy(), "nn_idx": idx, "nn_dist": dist}


@pytest.fixture
def topics(client, tmp_path, service, monkeypatch):
    monkeypatch.setattr(layout_mod, "fit", topic_fit)
    folder = tmp_path / "topics"
    folder.mkdir()
    paths = [str(write_topics(folder, "atlas")), str(write_topics(folder, "borealis", planted=(5, 20, 35, 50, 65)))]
    r = client.post("/v2/sources/import", json={"paths": paths})
    assert r.status_code == 201, r.text
    ids = [s["id"] for s in r.json()["sources"]]
    r = client.post("/v2/databases", json={"title": "Topics", "model": "fake-embed", "chunking": {"mode": "paragraph"},
                                           "source_ids": ids})
    assert wait_job(client, r.json()["job"]["id"])["status"] == "completed"
    db_id = r.json()["database"]["id"]
    settle(service, db_id)
    return db_id, ids


def regions_of(client, db_id):
    out = client.get(f"/v2/databases/{db_id}/regions").json()
    assert out["status"] == "ready", out["status"]
    return out


def topic_regions(client, service, db_id, level="fine"):
    """{topic number: region} for the regions that hold one topic's passages (paragraph i is topic i % 3)."""
    out = regions_of(client, db_id)
    index = service.embedding.index(db_id)
    topic = {}
    for i, cid in enumerate(index.chunk_ids):
        seq = int(index.seq[i])
        topic[i] = seq % 3
    found = {}
    key = "point_region" if level == "fine" else "point_region"
    for r in out["regions"]:
        if r["level"] != level:
            continue
        members = [topic[i] for i, g in enumerate(out[key]) if g == r["id"]]
        found.setdefault(max(set(members), key=members.count), r)
    return found, out


def keywords(client, db_id, body):
    return client.post(f"/v2/databases/{db_id}/keywords", json=body)


def test_every_region_gets_its_own_topic_words(client, service, topics):
    db_id, _ = topics
    found, _ = topic_regions(client, service, db_id)
    assert set(found) == {0, 1, 2}
    for t, region in found.items():
        r = keywords(client, db_id, {"region": {"level": "fine", "region": region["id"]}, "limit": 12})
        assert r.status_code == 200, r.text
        out = r.json()
        words = [w["word"] for w in out["words"]]
        assert len(words) >= 6 and out["selection"]["kind"] == "region" and out["method"] == "weighted_log_odds"
        assert out["selection"]["passages"] == region["size"] and out["rest"]["passages"] == 180 - region["size"]
        own = sum(w in THEMES[t] for w in words)
        assert own >= 0.75 * len(words), (t, words)                    # its own topic's vocabulary, not the others'
        scores = [w["score"] for w in out["words"]]
        assert scores == sorted(scores, reverse=True) and all(s > 0 for s in scores)
        top = out["words"][0]
        assert top["count"] > top["rest_count"] / 2 and 1 <= top["passages"] <= region["size"]


def test_the_words_agree_with_the_region_labels(client, service, topics):
    db_id, _ = topics
    found, _ = topic_regions(client, service, db_id)
    for region in found.values():
        out = keywords(client, db_id, {"region": {"level": "fine", "region": region["id"]}}).json()
        assert set(region["label"].split(regions_mod.SEPARATOR)) <= {w["word"] for w in out["words"]}


def test_filters_groups_and_chunk_ids_are_selections_too(client, service, topics):
    db_id, ids = topics
    index = service.embedding.index(db_id)
    # filters: one source (both sources use the same topics, so its distinctive words are its own title word)
    r = keywords(client, db_id, {"only_sources": [ids[0]]})
    assert r.status_code == 200 and r.json()["selection"] == {"kind": "filters", "passages": 90, "words": r.json()["selection"]["words"]}
    assert "atlas" in [w["word"] for w in r.json()["words"]][:3]
    must = keywords(client, db_id, {"must_contain": {"text": "lighthouse", "mode": "word"}}).json()
    assert 0 < must["selection"]["passages"] < 180 and "lighthouse" in [w["word"] for w in must["words"]]
    both = keywords(client, db_id, {"only_sources": [ids[1]], "must_contain": {"text": "lighthouse"}}).json()
    assert both["selection"]["passages"] < must["selection"]["passages"]
    # chunk ids: the first topic's passages of one source
    chosen = [index.chunk_ids[i] for i in range(len(index.chunk_ids)) if index.source_ids[i] == ids[0] and int(index.seq[i]) % 3 == 1][:20]
    r = keywords(client, db_id, {"chunk_ids": chosen}).json()
    assert r["selection"]["kind"] == "chunks" and r["selection"]["passages"] == len(chosen)
    assert sum(w["word"] in THEMES[1] for w in r["words"]) >= 0.75 * len(r["words"])
    # a saved group
    run = client.post(f"/v2/databases/{db_id}/query", json={"query": {"kind": "text", "text": "garden rose bee"}, "top_n": 25}).json()
    group = client.post("/v2/groups", json={"name": "Gardens", "db_id": db_id, "query": run["query"], "top_n": 25}).json()["group"]
    r = keywords(client, db_id, {"group_id": group["id"]}).json()
    assert r["selection"] == {"kind": "group", "passages": 25, "words": r["selection"]["words"]}
    assert sum(w["word"] in THEMES[2] for w in r["words"]) >= 0.75 * len(r["words"])
    # a region narrowed by a filter
    found, _ = topic_regions(client, service, db_id)
    narrowed = keywords(client, db_id, {"region": {"level": "fine", "region": found[0]["id"]}, "only_sources": [ids[1]]}).json()
    assert 0 < narrowed["selection"]["passages"] < found[0]["size"] and narrowed["selection"]["kind"] == "region"


def test_empty_tiny_and_total_selections_do_not_break(client, service, topics):
    db_id, ids = topics
    index = service.embedding.index(db_id)
    empty = keywords(client, db_id, {"only_sources": []})
    assert empty.status_code == 200 and empty.json()["words"] == [] and empty.json()["selection"]["passages"] == 0
    nothing = keywords(client, db_id, {"must_contain": {"text": "nonexistentword"}}).json()
    assert nothing["words"] == [] and nothing["selection"]["passages"] == 0
    one = keywords(client, db_id, {"chunk_ids": [index.chunk_ids[0]]}).json()           # a single passage
    assert one["selection"]["passages"] == 1 and 1 <= len(one["words"]) <= 14 and all(w["count"] >= 1 for w in one["words"])
    two = keywords(client, db_id, {"chunk_ids": index.chunk_ids[:2]}).json()
    assert two["selection"]["passages"] == 2 and all(w["count"] >= 1 for w in two["words"])
    everything = keywords(client, db_id, {"only_sources": ids}).json()                  # no "rest" to compare with
    assert everything["words"] == [] and everything["rest"]["passages"] == 0
    capped = keywords(client, db_id, {"only_sources": [ids[0]], "limit": 3}).json()
    assert len(capped["words"]) <= 3
    strict = keywords(client, db_id, {"only_sources": [ids[0]], "min_count": 1000}).json()
    assert strict["words"] == []


def test_keyword_requests_are_validated(client, service, topics):
    db_id, ids = topics
    index = service.embedding.index(db_id)
    cases = [
        ({}, 422, "invalid_selection"),
        ({"group_id": "grp_nope"}, 404, "group_not_found"),
        ({"chunk_ids": ["nope"]}, 422, "unknown_passage"),
        ({"chunk_ids": "x"}, 422, "invalid_selection"),
        ({"chunk_ids": [index.chunk_ids[0]], "only_sources": ids}, 422, "invalid_selection"),
        ({"region": {"level": "huge", "region": 0}}, 422, "invalid_selection"),
        ({"region": {"level": "fine", "region": -1}}, 422, "invalid_selection"),
        ({"region": {"level": "fine", "region": 9999}}, 422, "unknown_region"),
        ({"only_sources": ["src_nope"]}, 422, "unknown_source"),
        ({"only_sources": ids, "limit": 0}, 422, "invalid_request"),
        ({"only_sources": ids, "limit": 101}, 422, "invalid_request"),
        ({"only_sources": ids, "min_count": 0}, 422, "invalid_request"),
        ({"only_sources": ids, "surprise": 1}, 422, "invalid_request"),
        ({"must_contain": {"text": "  "}}, 422, "invalid_must_contain"),
    ]
    for body, status, code in cases:
        r = keywords(client, db_id, body)
        assert r.status_code == status and r.json()["error"]["code"] == code, (body, r.text)
    assert client.post("/v2/databases/edb_nope/keywords", json={"only_sources": ids}).status_code == 404


def test_keywords_need_regions_for_a_region_selection(client, make_db):
    db_id, sources = make_db("sea", "city")                                              # too small for a layout
    r = keywords(client, db_id, {"region": {"level": "fine", "region": 0}})
    assert r.status_code == 409 and r.json()["error"]["code"] == "regions_unavailable"
    ok = keywords(client, db_id, {"only_sources": [next(iter(sources.values()))["id"]]})
    assert ok.status_code == 200 and ok.json()["words"]                                  # filters need no layout


def test_keywords_are_deterministic_and_the_contract_holds(client, service, topics):
    db_id, ids = topics
    body = {"only_sources": [ids[0]], "must_contain": {"text": "garden"}}
    a, b = keywords(client, db_id, body), keywords(client, db_id, body)
    assert a.status_code == 200 and a.text == b.text
    out = a.json()
    assert set(out) == {"db_id", "method", "selection", "rest", "words"}
    assert set(out["selection"]) == {"kind", "passages", "words"} and set(out["rest"]) == {"passages", "words"}
    assert out["words"] and set(out["words"][0]) == {"word", "count", "rest_count", "passages", "score"}
    assert all(w["count"] + w["rest_count"] >= w["count"] > 0 and w["passages"] <= out["selection"]["passages"] for w in out["words"])
    assert out["selection"]["words"] > 0 and out["rest"]["words"] > 0


# ---------------------------------------------------------------------------------------------- central passages
def test_each_regions_example_is_the_member_with_the_highest_pagerank(client, service, topics):
    db_id, _ = topics
    out = regions_of(client, db_id)
    index = service.embedding.index(db_id)
    cache = service.embedding._layout_cache(service.embedding.get_db(db_id), index)
    rank = cache.pagerank()
    assert rank.shape == (180,) and rank.sum() == pytest.approx(1.0) and cache.path("pagerank.npy").is_file()
    for level, key in (("fine", "point_region"), ("coarse", "point_region_coarse")):
        for r in (x for x in out["regions"] if x["level"] == level):
            members = np.flatnonzero(np.asarray(out[key]) == r["id"])
            best = members[int(np.argmax(rank[members]))]
            assert r["example"]["chunk_id"] == index.chunk_ids[best]
            assert r["example"]["pagerank"] == pytest.approx(float(rank[best]), abs=1e-7)


def test_the_layout_job_saves_pagerank_and_a_new_layout_replaces_it_and_the_example(client, service, topics):
    db_id, _ = topics
    row, index = service.embedding.get_db(db_id), service.embedding.index(db_id)
    cache = service.embedding._layout_cache(row, index)
    before = regions_of(client, db_id)
    assert cache.path("pagerank.npy").is_file() and len(layout_jobs(service, db_id)) == 1
    coarse = [r for r in before["regions"] if r["level"] == "fine"][0]
    members = np.flatnonzero(np.asarray(before["point_region"]) == coarse["id"])
    # a different graph in which another member is the hub
    other = int(members[0] if index.chunk_ids[members[0]] != coarse["example"]["chunk_id"] else members[1])
    idx, dist = cache.load_graph()
    hub_graph = np.tile(np.array([other] + [m for m in members[:K] if m != other][:K - 1], dtype=np.int32), (len(idx), 1))
    hub_graph = hub_graph[:, :K] if hub_graph.shape[1] >= K else np.pad(hub_graph, ((0, 0), (0, K - hub_graph.shape[1])), mode="edge")
    cache.save(cache.load(3), cache.load(2), hub_graph.astype(np.int32), dist)
    assert not cache.path("pagerank.npy").exists() and not cache.path("regions.json").exists()
    after = regions_of(client, db_id)                                                    # recomputed from the new graph
    assert cache.path("pagerank.npy").is_file()
    again = [r for r in after["regions"] if r["id"] == coarse["id"]][0]
    assert again["example"]["chunk_id"] == index.chunk_ids[other]
    assert again["example"]["chunk_id"] != coarse["example"]["chunk_id"]


def test_a_layout_saved_before_pagerank_existed_computes_it_on_request(client, service, topics):
    db_id, _ = topics
    cache = service.embedding._layout_cache(service.embedding.get_db(db_id), service.embedding.index(db_id))
    first = cache.pagerank()
    cache.path("pagerank.npy").unlink()
    cache.path("regions.json").unlink()
    again = regions_of(client, db_id)
    assert cache.path("pagerank.npy").is_file() and np.array_equal(cache.pagerank(), first)
    assert all("pagerank" in r["example"] for r in again["regions"])


# ---------------------------------------------------------------------------------------------- Bridges queries
def run_bridges(client, db_id, spec=None, top_n=10, **extra):
    return client.post(f"/v2/databases/{db_id}/query", json={"query": {"kind": "bridge", **(spec or {})}, "top_n": top_n, **extra})


def planted_chunks(service, db_id, source_id):
    """The chunk ids written half about topic 0 and half about topic 1 (paragraph indexes of write_topics)."""
    index = service.embedding.index(db_id)
    seqs = {"atlas": (10, 25, 40, 55, 70), "borealis": (5, 20, 35, 50, 65)}
    title = {r["id"]: r["title"] for r in service.db.all("SELECT id, title FROM source_text")}[source_id]
    return {cid for cid, sid, seq in zip(index.chunk_ids, index.source_ids, index.seq) if sid == source_id and int(seq) in seqs[title]}


def test_a_bridges_search_returns_the_passages_planted_between_two_topics(client, service, topics):
    db_id, ids = topics
    r = run_bridges(client, db_id, {"level": "fine"}, 10)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["display"] == "bridges between regions" and out["query"] == {"kind": "bridge", "level": "fine"}
    planted = planted_chunks(service, db_id, ids[0]) | planted_chunks(service, db_id, ids[1])
    found = [x["chunk_id"] for x in out["results"]]
    assert set(found) == planted and len(found) == 10                           # exactly the planted ones, best first
    assert [x["rank"] for x in out["results"]] == list(range(1, len(found) + 1))
    scores = [x["score"] for x in out["results"]]
    assert scores == sorted(scores, reverse=True) and scores[-1] >= graph.MIN_SECOND_SHARE - 1e-6
    top = out["results"][0]["bridge"]
    assert len(top["regions"]) == 2 and top["regions"][0] != top["regions"][1] and min(top["shares"]) == pytest.approx(out["results"][0]["score"], abs=1e-4)
    assert all(x["score"] >= graph.MIN_SECOND_SHARE - 1e-6 for x in out["results"])   # nothing under the 30 % rule


def test_bridges_between_two_chosen_regions_and_the_other_pair_has_none(client, service, topics):
    db_id, ids = topics
    found, out = topic_regions(client, service, db_id)
    a, b, c = found[0]["id"], found[1]["id"], found[2]["id"]
    both = run_bridges(client, db_id, {"level": "fine", "between": [a, b], "labels": ["sea", "city"]}, 20).json()
    assert both["display"] == "bridges between sea and city"
    planted = planted_chunks(service, db_id, ids[0]) | planted_chunks(service, db_id, ids[1])
    assert {x["chunk_id"] for x in both["results"]} == planted
    assert all(sorted(x["bridge"]["regions"]) == sorted([a, b]) for x in both["results"])
    reverse = run_bridges(client, db_id, {"level": "fine", "between": [b, a]}, 20).json()
    assert [x["chunk_id"] for x in reverse["results"]] == [x["chunk_id"] for x in both["results"]]
    assert run_bridges(client, db_id, {"level": "fine", "between": [b, c]}).json()["results"] == []
    assert run_bridges(client, db_id, {"level": "fine", "between": [a, b]}).json()["display"] == f"bridges between region {a} and region {b}"


def test_bridges_respect_only_sources_and_must_contain(client, service, topics):
    db_id, ids = topics
    everyone = run_bridges(client, db_id, {"level": "fine"}, 100).json()
    only = run_bridges(client, db_id, {"level": "fine"}, 100, only_sources=[ids[0]]).json()
    assert only["results"] and {x["source_id"] for x in only["results"]} == {ids[0]}
    assert {x["chunk_id"] for x in only["results"]} == {x["chunk_id"] for x in everyone["results"] if x["source_id"] == ids[0]}
    assert only["filters"]["only_sources"] == [ids[0]] and only["filters"]["matching_passages"] == 90
    must = run_bridges(client, db_id, {"level": "fine"}, 100, must_contain={"text": "borealis", "mode": "word"}).json()
    assert must["results"] and all("borealis" in x["text"].lower() for x in must["results"])
    assert {x["chunk_id"] for x in must["results"]} == {x["chunk_id"] for x in everyone["results"] if "borealis" in x["text"].lower()}
    assert run_bridges(client, db_id, {"level": "fine"}, 10, only_sources=[]).json()["results"] == []
    per = run_bridges(client, db_id, {"level": "fine"}, 2, per_source=True).json()
    assert {x["source_id"] for x in per["results"]} == set(ids) and len(per["results"]) <= 4
    again = run_bridges(client, db_id, {"level": "fine"}, 100).json()
    assert [x["chunk_id"] for x in again["results"]] == [x["chunk_id"] for x in everyone["results"]]   # deterministic


def test_bridge_specs_are_validated_and_need_regions(client, service, topics, make_db):
    db_id, _ = topics
    for bad, code in (({"level": "huge"}, "invalid_query"), ({"between": [1]}, "invalid_query"),
                      ({"between": [1, 1]}, "invalid_query"), ({"between": [1, -2]}, "invalid_query"),
                      ({"between": [True, 2]}, "invalid_query"), ({"between": [1, 2], "labels": ["a"]}, "invalid_query"),
                      ({"extra": 1}, "invalid_request")):
        r = run_bridges(client, db_id, bad)
        assert r.status_code == 422 and r.json()["error"]["code"] == code, (bad, r.text)
    r = run_bridges(client, db_id, {"level": "fine", "between": [9998, 9999]})
    assert r.status_code == 422 and r.json()["error"]["code"] == "unknown_region"
    small, _ = make_db("sea", "city")
    r = run_bridges(client, small)
    assert r.status_code == 409 and r.json()["error"]["code"] == "regions_unavailable"


def test_a_bridge_group_can_be_saved_and_carries_its_query(client, service, topics):
    db_id, _ = topics
    run = run_bridges(client, db_id, {"level": "fine"}, 5).json()
    g = client.post("/v2/groups", json={"name": "Bridges", "db_id": db_id, "query": run["query"], "top_n": 5})
    assert g.status_code == 201, g.text
    group = g.json()["group"]
    assert group["member_count"] == len(run["results"]) and group["query"]["kind"] == "bridge"
    assert group["query_text"] == "bridges between regions"


def test_bridges_and_keywords_are_documented_in_the_openapi_document():
    from wisp_slice.v2.openapi import dump
    schema = dump()
    assert "/v2/databases/{db_id}/keywords" in schema["paths"]
    names = schema["components"]["schemas"]
    assert {"KeywordsIn", "KeywordsOut", "KeywordItem"} <= set(names)
    assert "pagerank" in names["RegionExample"]["properties"] and "bridge" in names["QueryResult"]["properties"]


# ---------------------------------------------------------------------------------------------- speed
def test_pagerank_bridges_and_keywords_at_20k_passages():
    rng = np.random.default_rng(9)
    n, blobs = 20000, 25
    centres = rng.uniform(-30, 30, (blobs, 2))
    lab = rng.integers(0, blobs, n)
    points = centres[lab] + rng.normal(0, 1.2, (n, 2))
    from scipy.spatial import cKDTree
    _, nb = cKDTree(points).query(points, k=K + 1)
    idx = nb[:, 1:].astype(np.int32)
    started = time.perf_counter()
    rank = graph.pagerank(idx)
    t_rank = time.perf_counter() - started
    started = time.perf_counter()
    bridges = graph.bridge_scores(idx, lab)
    t_bridge = time.perf_counter() - started
    name = lambda t, j: "".join(chr(97 + (t * 7 + j * 3 + q) % 26) for q in range(6)) + chr(97 + t) * 3 + chr(97 + j % 26)  # noqa: E731
    words = [[name(t, j) for j in range(30)] for t in range(blobs)]
    filler = ["common" + "".join(chr(97 + (j // 26 ** q) % 26) for q in range(3)) for j in range(200)]
    texts = [" ".join(list(rng.choice(words[t], 8)) + list(rng.choice(filler, 40))) for t in lab]
    rows = lab == 3
    started = time.perf_counter()
    corpus = regions_mod.Corpus(texts)
    t_corpus = time.perf_counter() - started
    total = np.asarray(corpus.counts.sum(axis=0), dtype=np.float64).ravel()
    started = time.perf_counter()
    selected = np.asarray(corpus.counts.T @ rows.astype(np.float32), dtype=np.float64).ravel()
    z, over = keywords_mod.keyness(selected, total)
    top = np.argsort(-np.where(over, z, -np.inf))[:10]
    t_keys = time.perf_counter() - started
    print(f"\n20k passages: pagerank {t_rank * 1000:.0f} ms, bridge scores {t_bridge * 1000:.0f} ms, "
          f"word counts (once per database) {t_corpus:.1f} s, keyness per selection {t_keys * 1000:.0f} ms")
    assert rank.sum() == pytest.approx(1.0) and bridges["score"].shape == (n,)
    assert {corpus.terms[t] for t in top} <= {vocab_fold(w) for w in words[3]}
    assert t_rank < 5 and t_bridge < 2 and t_keys < 2
