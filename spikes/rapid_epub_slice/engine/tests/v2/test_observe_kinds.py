"""Query kinds beyond text/arithmetic/axis: both, examples, contrast, surprise, plus the diversify option."""
import numpy as np
import pytest

from .conftest import FakeEmbedder, import_sources, wait_job


def run(client, db_id, query, top_n=10, **kw):
    r = client.post(f"/v2/databases/{db_id}/query", json={"query": query, "top_n": top_n, **kw})
    assert r.status_code == 200, r.text
    return r.json()


def bad(client, db_id, query, code, **kw):
    r = client.post(f"/v2/databases/{db_id}/query", json={"query": query, **kw})
    assert r.status_code == 422, r.text
    assert r.json()["error"]["code"] == code, r.text


def unit(text):
    v = FakeEmbedder._vector(text).astype(np.float64)
    return v / np.linalg.norm(v)


def index_of(client, db_id):
    return client.app.state.speculate.embedding.index(db_id)


# ----------------------------------------------------------------------------------------------------------- both
def test_both_scores_are_the_minimum_of_the_per_term_scores(client, make_db):
    db_id, _ = make_db("sea", "city", "garden")
    out = run(client, db_id, {"kind": "both", "terms": ["sea", "quiet"]}, 8)
    assert out["display"] == "sea & quiet" and out["query"] == {"kind": "both", "terms": ["sea", "quiet"]}
    idx = index_of(client, db_id)
    by_chunk = {c: i for i, c in enumerate(idx.chunk_ids)}
    for r in out["results"]:
        expected = [float(idx.matrix[by_chunk[r["chunk_id"]]].astype(np.float64) @ unit(t)) for t in ("sea", "quiet")]
        assert r["term_scores"] == pytest.approx(expected, abs=1e-5)
        assert r["score"] == pytest.approx(min(expected), abs=1e-5)
    assert [r["score"] for r in out["results"]] == sorted((r["score"] for r in out["results"]), reverse=True)
    assert len(run(client, db_id, {"kind": "both", "terms": ["a", "b", "c", "d"]})["results"][0]["term_scores"]) == 4
    assert "term_scores" not in run(client, db_id, {"kind": "text", "text": "sea"})["results"][0]


def test_both_validation(client, make_db):
    db_id, _ = make_db("sea")
    for terms in (["only"], ["a", "b", "c", "d", "e"], "a & b", None):
        bad(client, db_id, {"kind": "both", "terms": terms}, "invalid_query")
    for terms in (["a", " "], ["a", 3]):
        bad(client, db_id, {"kind": "both", "terms": terms}, "invalid_request")
    bad(client, db_id, {"kind": "both", "terms": ["a", "b"], "extra": 1}, "invalid_request")


# ------------------------------------------------------------------------------------------------------ examples
def test_examples_query_vector_and_exclusion(client, make_db):
    db_id, _ = make_db("sea", "city", "garden")
    idx = index_of(client, db_id)
    like, unlike = idx.chunk_ids[0:2], [idx.chunk_ids[4]]
    out = run(client, db_id, {"kind": "examples", "like": like, "unlike": unlike}, 100)
    assert out["display"] == "like 2 passages, not 1"
    got = {r["chunk_id"]: r["score"] for r in out["results"]}
    assert not set(like) & set(got) and not set(unlike) & set(got)
    m = idx.matrix.astype(np.float64)
    q = m[0:2].mean(axis=0) - 0.5 * m[4]
    q /= np.linalg.norm(q)
    for i, cid in enumerate(idx.chunk_ids):
        if cid in got:
            assert got[cid] == pytest.approx(float(m[i] @ q), abs=1e-5)
    plain = run(client, db_id, {"kind": "examples", "like": like[:1]}, 3)
    assert plain["display"] == "like 1 passage" and plain["query"] == {"kind": "examples", "like": like[:1]}
    assert like[0] not in {r["chunk_id"] for r in plain["results"]}


def test_examples_validation(client, make_db):
    db_id, _ = make_db("sea", "garden")
    ids = index_of(client, db_id).chunk_ids
    bad(client, db_id, {"kind": "examples", "like": ["chk_nope"]}, "unknown_passage")
    bad(client, db_id, {"kind": "examples", "like": [ids[0]], "unlike": ["chk_nope"]}, "unknown_passage")
    bad(client, db_id, {"kind": "examples", "like": []}, "invalid_query")
    bad(client, db_id, {"kind": "examples"}, "invalid_query")
    bad(client, db_id, {"kind": "examples", "like": [ids[0]] * 1 + [f"x{i}" for i in range(20)]}, "invalid_query")
    bad(client, db_id, {"kind": "examples", "like": [ids[0]], "unlike": [f"x{i}" for i in range(21)]}, "invalid_query")


# ------------------------------------------------------------------------------------------------------- contrast
def test_contrast_ranks_only_target_passages_by_cosine_with_the_difference_direction(client, make_db):
    db_id, sources = make_db("sea", "city", "garden")
    sea, city, garden = (sources[k]["id"] for k in ("sea", "city", "garden"))
    out = run(client, db_id, {"kind": "contrast", "target": [sea]}, 100)
    assert out["display"] == f"distinctive passages: {sources['sea']['title']} vs the rest"
    assert {r["source_id"] for r in out["results"]} == {sea} and len(out["results"]) == 3
    idx = index_of(client, db_id)
    m = idx.matrix.astype(np.float64)
    src = np.array(idx.source_ids)
    d = m[src == sea].mean(axis=0) - m[src != sea].mean(axis=0)
    d /= np.linalg.norm(d)
    by_chunk = {c: i for i, c in enumerate(idx.chunk_ids)}
    for r in out["results"]:
        row = m[by_chunk[r["chunk_id"]]]
        assert r["score"] == pytest.approx(float(row @ d / np.linalg.norm(row)), abs=1e-5)
    both = run(client, db_id, {"kind": "contrast", "target": [sea], "against": [city]}, 100)
    assert both["display"] == f"distinctive passages: {sources['sea']['title']} vs {sources['city']['title']}"
    assert {r["source_id"] for r in both["results"]} == {sea}
    multi = run(client, db_id, {"kind": "contrast", "target": [sea, city], "against": [garden]})
    assert {r["source_id"] for r in multi["results"]} == {sea, city}


def test_contrast_validation(client, make_db):
    db_id, sources = make_db("sea", "city")
    sea, city = sources["sea"]["id"], sources["city"]["id"]
    bad(client, db_id, {"kind": "contrast", "target": []}, "invalid_contrast")
    bad(client, db_id, {"kind": "contrast", "target": [sea], "against": []}, "invalid_contrast")
    bad(client, db_id, {"kind": "contrast", "target": [sea], "against": [sea, city]}, "invalid_contrast")
    bad(client, db_id, {"kind": "contrast", "target": [sea, city]}, "invalid_contrast")          # nothing left as "the rest"
    bad(client, db_id, {"kind": "contrast", "target": ["src_nope"]}, "invalid_contrast")


# ------------------------------------------------------------------------------------------------------- surprise
def test_surprise_against_neighbours(client, make_db):
    db_id, _ = make_db("sea", "city", "garden")
    out = run(client, db_id, {"kind": "surprise", "scope": "neighbours"}, 100)
    assert out["display"] == "outliers (compared with nearby passages)" and len(out["results"]) == 8
    idx = index_of(client, db_id)
    m = idx.matrix.astype(np.float64)
    by_chunk = {c: i for i, c in enumerate(idx.chunk_ids)}
    for r in out["results"]:
        i = by_chunk[r["chunk_id"]]
        same = sorted((j for j in range(len(m)) if idx.source_ids[j] == idx.source_ids[i] and j != i), key=lambda j: idx.seq[j])
        before = [j for j in same if idx.seq[j] < idx.seq[i]][-3:]
        after = [j for j in same if idx.seq[j] > idx.seq[i]][:3]
        centre = m[before + after].mean(axis=0)
        cos = float(m[i] @ centre / np.linalg.norm(m[i]) / np.linalg.norm(centre))
        assert r["score"] == pytest.approx(1 - cos, abs=1e-5)
    assert [r["score"] for r in out["results"]] == sorted((r["score"] for r in out["results"]), reverse=True)


def test_surprise_against_the_book_and_near(client, make_db):
    db_id, _ = make_db("sea", "city", "garden")
    out = run(client, db_id, {"kind": "surprise", "scope": "book"}, 100)
    assert out["display"] == "outliers (compared with the whole source)"
    idx = index_of(client, db_id)
    m = idx.matrix.astype(np.float64)
    src = np.array(idx.source_ids)
    by_chunk = {c: i for i, c in enumerate(idx.chunk_ids)}
    for r in out["results"]:
        i = by_chunk[r["chunk_id"]]
        centre = m[src == src[i]].mean(axis=0)
        assert r["score"] == pytest.approx(1 - float(m[i] @ centre / np.linalg.norm(m[i]) / np.linalg.norm(centre)), abs=1e-5)
    near = run(client, db_id, {"kind": "surprise", "scope": "book", "near": "sea"}, 100)
    assert near["display"] == 'outliers (compared with the whole source) about "sea"' and len(near["results"]) == 8   # fewer than 200 passages exist


def test_surprise_skips_passages_with_no_neighbours_and_validates(client, make_db, files, tmp_path):
    lone = tmp_path / "library" / "lone.txt"
    lone.write_text("Just one paragraph here.", encoding="utf-8")
    files["lone"] = lone
    db_id, sources = make_db("sea", "lone")
    out = run(client, db_id, {"kind": "surprise", "scope": "neighbours"}, 100)
    assert {r["source_id"] for r in out["results"]} == {sources["sea"]["id"]}
    assert len(run(client, db_id, {"kind": "surprise", "scope": "book"}, 100)["results"]) == 4
    bad(client, db_id, {"kind": "surprise", "scope": "galaxy"}, "invalid_query")
    bad(client, db_id, {"kind": "surprise"}, "invalid_query")
    bad(client, db_id, {"kind": "surprise", "scope": "book", "near": " "}, "invalid_request")


# ------------------------------------------------------------------------------------------------------ diversify
@pytest.fixture
def dup_db(client, files, tmp_path):
    body = "\n\n".join(["The grey sea rolled under the pale harbour light."] * 4
                       + ["Fog filled the neon city streets.", "Green leaves opened in the warm garden.",
                          "Salt wind carried the sea song across the quiet bay."])
    path = tmp_path / "library" / "dups.txt"
    path.write_text(body, encoding="utf-8")
    files["dups"] = path
    other = tmp_path / "library" / "other.txt"
    other.write_text("\n\n".join(["Taxis hummed past silent towers."] * 3 + ["The sea sighed once."]), encoding="utf-8")
    files["other"] = other
    sources = import_sources(client, files, "dups", "other")
    r = client.post("/v2/databases", json={"title": "D", "model": "fake-embed", "chunking": {"mode": "paragraph"},
                                           "source_ids": [s["id"] for s in sources.values()]})
    wait_job(client, r.json()["job"]["id"])
    return r.json()["database"]["id"], sources


def test_diversify_pushes_duplicates_down_and_echoes_the_flag(client, dup_db):
    db_id, _ = dup_db
    q = {"kind": "text", "text": "sea"}
    plain = run(client, db_id, q, 4)
    assert plain["diversify"] is False
    div = run(client, db_id, q, 4, diversify=True)
    assert div["diversify"] is True and [r["rank"] for r in div["results"]] == [1, 2, 3, 4]
    assert div["results"][0]["chunk_id"] == plain["results"][0]["chunk_id"]          # the best passage still leads
    assert len({r["text"] for r in plain["results"]}) == 2                             # the plain top four is one text four times plus one
    assert len({r["text"] for r in div["results"]}) == 3                               # exact repeats are penalised: one more distinct text
    assert {r["text"] for r in div["results"]} == {r["text"] for r in run(client, db_id, q, 4, diversify=True)["results"]}  # deterministic
    bad(client, db_id, q, "invalid_request", diversify="yes")


def test_diversify_mmr_follows_the_formula(client, dup_db):
    db_id, _ = dup_db
    idx = index_of(client, db_id)
    m = idx.matrix.astype(np.float64)
    out = run(client, db_id, {"kind": "text", "text": "sea"}, 3, diversify=True)
    pool = run(client, db_id, {"kind": "text", "text": "sea"}, 100)["results"]            # plain ranking is the candidate order
    by_chunk = {c: i for i, c in enumerate(idx.chunk_ids)}
    rows = [by_chunk[r["chunk_id"]] for r in pool]
    sc = np.array([r["score"] for r in pool])
    norm = (sc - sc.min()) / (sc.max() - sc.min())
    picked = []
    for _ in range(3):
        def mmr(k):
            pen = max((float(m[rows[k]] @ m[rows[p]] / np.linalg.norm(m[rows[k]]) / np.linalg.norm(m[rows[p]])) for p in picked), default=0.0)
            return 0.7 * norm[k] - 0.3 * pen
        picked.append(max((k for k in range(len(rows)) if k not in picked), key=mmr))
    assert [r["chunk_id"] for r in out["results"]] == [pool[k]["chunk_id"] for k in picked]


def test_diversify_with_per_source_and_other_kinds(client, dup_db):
    db_id, sources = dup_db
    out = run(client, db_id, {"kind": "text", "text": "sea"}, 3, per_source=True, diversify=True)
    by = {}
    for r in out["results"]:
        by.setdefault(r["source_id"], []).append(r)
    assert set(by) == {s["id"] for s in sources.values()}
    assert all([r["rank"] for r in rows] == [1, 2, 3] for rows in by.values())
    plain = run(client, db_id, {"kind": "text", "text": "sea"}, 3, per_source=True)
    texts = lambda res, sid: {r["text"] for r in res["results"] if r["source_id"] == sid}   # noqa: E731
    for name in ("dups", "other"):
        assert len(texts(out, sources[name]["id"])) >= len(texts(plain, sources[name]["id"]))
    assert len(texts(out, sources["other"]["id"])) == 2                                    # the 3 identical taxis lines collapse to one
    for query in ({"kind": "both", "terms": ["sea", "light"]}, {"kind": "surprise", "scope": "book"},
                  {"kind": "contrast", "target": [sources["dups"]["id"]]}):
        res = run(client, db_id, query, 3, diversify=True)
        assert res["diversify"] is True and len(res["results"]) == 3


# --------------------------------------------------------------------------------------------- groups & compare
def test_groups_round_trip_for_every_new_kind(client, make_db):
    db_id, sources = make_db("sea", "city", "garden")
    ids = index_of(client, db_id).chunk_ids
    specs = [({"kind": "both", "terms": ["sea", "rain"]}, "sea & rain"),
             ({"kind": "examples", "like": ids[:2], "unlike": ids[5:6]}, "like 2 passages, not 1"),
             ({"kind": "contrast", "target": [sources["sea"]["id"]]}, f"distinctive passages: {sources['sea']['title']} vs the rest"),
             ({"kind": "surprise", "scope": "neighbours", "near": "fog"}, 'outliers (compared with nearby passages) about "fog"')]
    for spec, text in specs:
        r = client.post("/v2/groups", json={"name": text, "db_id": db_id, "query": spec, "top_n": 3, "diversify": True})
        assert r.status_code == 201, r.text
        g = r.json()["group"]
        assert g["query"] == spec and g["query_text"] == text and len(g["members"]) == 3
        listed = [x for x in client.get("/v2/groups", params={"db_id": db_id}).json()["groups"] if x["id"] == g["id"]][0]
        assert listed["query"] == spec and listed["query_text"] == text
        opened = client.get(f"/v2/groups/{g['id']}").json()["group"]
        assert opened["query"] == spec and opened["members"] == g["members"]
        cmp = client.post("/v2/compare", json={"cells": [{"group_id": g["id"]},
                                                         {"db_id": db_id, "query": spec, "top_n": 3, "diversify": True}]})
        assert cmp.status_code == 200 and cmp.json()["cells"][1]["display"] == text
    r = client.post("/v2/groups", json={"name": "x", "db_id": db_id, "query": {"kind": "examples", "like": ["nope"]}})
    assert r.status_code == 422 and r.json()["error"]["code"] == "unknown_passage"
