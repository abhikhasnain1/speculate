import sqlite3

import pytest

from .conftest import import_sources, wait_job


def q(client, db_id, query, top_n=10, **kw):
    r = client.post(f"/v2/databases/{db_id}/query", json={"query": query, "top_n": top_n, **kw})
    assert r.status_code == 200, r.text
    return r.json()


def test_text_query_fields_and_exact_ranking(client, make_db):
    db_id, sources = make_db("sea", "city")
    out = q(client, db_id, {"kind": "text", "text": "fog city"}, 4)
    assert out["display"] == '"fog city"' and out["query_id"].startswith("qry_") and out["top_n"] == 4
    results = out["results"]
    assert len(results) == 4 and [r["rank"] for r in results] == [1, 2, 3, 4]
    assert [r["score"] for r in results] == sorted((r["score"] for r in results), reverse=True)
    top = results[0]
    assert top["source_title"] == "city" and "fog" in top["text"].casefold()
    assert set(top) >= {"rank", "score", "chunk_id", "source_id", "source_title", "authors", "page_start", "page_end",
                        "seq", "global_seq", "position", "text"}
    assert 0 <= min(r["position"] for r in results) and max(r["position"] for r in results) <= 1
    # exact cosine: independent recomputation over the stored vectors
    import numpy as np
    from .conftest import FakeEmbedder
    svc = client.app.state.speculate
    idx = svc.embedding.index(db_id)
    qv = FakeEmbedder._vector("fog city")
    qv = qv / np.linalg.norm(qv)
    expected = idx.matrix @ qv
    assert abs(results[0]["score"] - float(expected.max())) < 1e-6
    # position: first chunk of a source is 0, last is 1
    all_hits = q(client, db_id, {"kind": "text", "text": "sea"}, 100)["results"]
    by_src = {}
    for r in all_hits:
        by_src.setdefault(r["source_id"], []).append(r)
    for rows in by_src.values():
        rows.sort(key=lambda r: r["seq"])
        assert rows[0]["position"] == 0.0 and rows[-1]["position"] == 1.0


def test_top_n_bounds_and_validation(client, make_db):
    db_id, _ = make_db("sea")
    for bad in (0, 101, "5", 2.5):
        r = client.post(f"/v2/databases/{db_id}/query", json={"query": {"kind": "text", "text": "x"}, "top_n": bad})
        assert r.status_code == 422, bad
    assert len(q(client, db_id, {"kind": "text", "text": "sea"}, 100)["results"]) == 3
    assert client.post(f"/v2/databases/{db_id}/query", json={"query": {"kind": "weird"}}).status_code == 422
    assert client.post(f"/v2/databases/{db_id}/query", json={"query": {"kind": "text", "text": " "}}).status_code == 422
    assert client.post("/v2/databases/edb_nope/query", json={"query": {"kind": "text", "text": "x"}}).status_code == 404


def test_per_source_mode(client, make_db):
    db_id, sources = make_db("sea", "city", "garden")
    out = q(client, db_id, {"kind": "text", "text": "rain"}, 2, per_source=True)
    by = {}
    for r in out["results"]:
        by.setdefault(r["source_id"], []).append(r)
    assert set(by) == {s["id"] for s in sources.values()}
    for rows in by.values():
        assert len(rows) == 2 and [r["rank"] for r in rows] == [1, 2] and rows[0]["score"] >= rows[1]["score"]
    assert out["per_source"] is True


def test_arithmetic_query(client, make_db):
    db_id, _ = make_db("sea", "city")
    spec = {"kind": "arithmetic", "terms": [{"text": "fog", "weight": 1}, {"text": "city", "weight": 1}, {"text": "sea", "weight": -1}]}
    out = q(client, db_id, spec, 3)
    assert out["display"] == "fog + city − sea"
    assert out["results"][0]["source_title"] == "city"
    inverted = q(client, db_id, {"kind": "arithmetic", "terms": [{"text": "fog", "weight": -1}]}, 1)
    assert inverted["display"] == "−fog" and inverted["results"][0]["score"] < out["results"][0]["score"]
    assert q(client, db_id, {"kind": "arithmetic", "terms": [{"text": "gorilla science", "weight": 0.5}]})["display"] == '0.5 × "gorilla science"'
    bad = client.post(f"/v2/databases/{db_id}/query", json={"query": {"kind": "arithmetic", "terms": [{"text": "a", "weight": 1}, {"text": "a", "weight": -1}]}})
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "undefined_query"
    too_many = {"kind": "arithmetic", "terms": [{"text": f"w{i}", "weight": 1} for i in range(13)]}
    assert client.post(f"/v2/databases/{db_id}/query", json={"query": too_many}).status_code == 422
    assert client.post(f"/v2/databases/{db_id}/query", json={"query": {"kind": "arithmetic", "terms": [{"text": "a", "weight": 0}]}}).status_code == 422


def test_axis_query_and_anchor(client, make_db):
    db_id, _ = make_db("sea", "city", "garden")
    out = q(client, db_id, {"kind": "axis", "negative": "quiet", "positive": "violent"}, 3)
    assert out["display"] == "quiet ↔ violent" and out["axis"] == {"negative": "quiet", "positive": "violent", "anchor": None}
    vals = [r["axis_value"] for r in out["results"]]
    assert vals == sorted(vals, reverse=True) and out["results"][0]["anchor_similarity"] is None
    assert out["results"][0]["score"] == vals[0]
    anchored = q(client, db_id, {"kind": "axis", "negative": "calm", "positive": "violent", "anchor": "sea"}, 5)
    assert anchored["display"] == 'calm ↔ violent, about "sea"'
    assert all(r["anchor_similarity"] is not None for r in anchored["results"])
    same = client.post(f"/v2/databases/{db_id}/query", json={"query": {"kind": "axis", "negative": "x", "positive": "x"}})
    assert same.status_code == 422 and same.json()["error"]["code"] == "undefined_query"


def test_compare_up_to_nine_with_overlap(client, make_db):
    db_id, _ = make_db("sea", "city")
    cells = [{"db_id": db_id, "query": {"kind": "text", "text": "sea"}, "top_n": 3},
             {"db_id": db_id, "query": {"kind": "text", "text": "sea"}, "top_n": 3},
             {"db_id": db_id, "query": {"kind": "text", "text": "fog"}, "top_n": 2}]
    out = client.post("/v2/compare", json={"cells": cells}).json()
    assert len(out["cells"]) == 3 and out["overlap"]["size"] == 3
    m = out["overlap"]["matrix"]
    assert m[0][1]["jaccard"] == 1.0 and m[0][1]["count"] == 3 and m[1][0]["shared"] == m[0][1]["shared"]
    ids = [{r["chunk_id"] for r in c["results"]} for c in out["cells"]]
    assert set(m[0][2]["shared"]) == ids[0] & ids[2]
    assert m[0][2]["jaccard"] == pytest.approx(len(ids[0] & ids[2]) / len(ids[0] | ids[2]))
    assert client.post("/v2/compare", json={"cells": cells * 4}).status_code == 422
    assert client.post("/v2/compare", json={"cells": []}).status_code == 422
    nine = client.post("/v2/compare", json={"cells": cells * 3})
    assert nine.status_code == 200 and len(nine.json()["cells"]) == 9


def test_groups_freeze_rank_and_score_server_side(client, make_db):
    db_id, _ = make_db("sea", "city")
    run = q(client, db_id, {"kind": "text", "text": "sea"}, 4)
    drop = run["results"][1]["chunk_id"]
    r = client.post("/v2/groups", json={"name": "Sea words", "description": "d", "db_id": db_id, "query": {"kind": "text", "text": "sea"},
                                        "top_n": 4, "excluded_chunk_ids": [drop],
                                        "members": [{"chunk_id": "forged", "rank": 1, "score": 9}]})
    assert r.status_code == 422                      # unknown fields (forged membership) are refused
    r = client.post("/v2/groups", json={"name": "Sea words", "description": "d", "db_id": db_id, "query": {"kind": "text", "text": "sea"},
                                        "top_n": 4, "excluded_chunk_ids": [drop]})
    assert r.status_code == 201, r.text
    group = r.json()["group"]
    assert group["id"].startswith("grp_") and group["query_text"] == '"sea"' and group["model"] == "fake-embed"
    assert group["member_count"] == 3 and group["excluded_count"] == 1
    members = {m["chunk_id"]: m for m in group["members"]}
    assert members[drop]["excluded"] is True
    for res in run["results"]:
        assert members[res["chunk_id"]]["rank"] == res["rank"] and members[res["chunk_id"]]["score"] == res["score"]
    assert client.post("/v2/groups", json={"name": "bad", "db_id": db_id, "query": {"kind": "text", "text": "sea"}, "top_n": 2,
                                           "excluded_chunk_ids": [run["results"][3]["chunk_id"]]}).json()["error"]["code"] == "excluded_not_in_results"
    assert client.get("/v2/groups", params={"db_id": db_id}).json()["groups"][0]["id"] == group["id"]
    got = client.get(f"/v2/groups/{group['id']}").json()["group"]
    assert len(got["members"]) == 4 and got["members"][0]["text"]
    p = client.patch(f"/v2/groups/{group['id']}", json={"name": "Renamed", "description": "new"}).json()["group"]
    assert p["name"] == "Renamed" and p["members"] == got["members"] and p["query"] == got["query"]
    assert client.patch(f"/v2/groups/{group['id']}", json={"top_n": 1}).status_code == 422
    assert client.patch(f"/v2/groups/{group['id']}", json={"members": []}).status_code == 422
    cmp = client.post("/v2/compare", json={"cells": [{"group_id": group["id"]}, {"db_id": db_id, "query": {"kind": "text", "text": "sea"}, "top_n": 4}]}).json()
    assert len(cmp["cells"][0]["results"]) == 3 and cmp["overlap"]["matrix"][0][1]["count"] == 3
    assert client.delete(f"/v2/groups/{group['id']}").status_code == 200
    assert client.get("/v2/groups").json()["groups"] == []
    assert client.post(f"/v2/trash/group/{group['id']}/restore").status_code == 200


def test_saved_groups_are_immutable_in_the_store(client, make_db, service):
    db_id, _ = make_db("sea")
    g = client.post("/v2/groups", json={"name": "g", "db_id": db_id, "query": {"kind": "text", "text": "sea"}, "top_n": 2}).json()["group"]
    for sql in ("UPDATE group_member SET rank=9", "DELETE FROM group_member", "UPDATE paragraph_group SET top_n=99",
                "UPDATE paragraph_group SET query_text='x'"):
        with pytest.raises(Exception) as exc:
            with service.db.tx():
                service.db.conn.execute(sql)
        assert "immutable" in str(exc.value)


def test_lexicon_pos_grouped_with_offsets(client, make_db):
    db_id, _ = make_db("sea")
    g = client.post("/v2/groups", json={"name": "g", "db_id": db_id, "query": {"kind": "text", "text": "sea"}, "top_n": 3}).json()["group"]
    body = client.get(f"/v2/groups/{g['id']}/lexicon").json()
    lex = body["lexicon"]
    assert "NOUN" in lex and "VERB" in lex
    forms = {f["form"]: f for f in lex["NOUN"]}
    assert "sea" in forms and forms["sea"]["lemma"] == "sea"
    chunks = {m["chunk_id"]: m["text"] for m in g["members"]}
    for pos, entries in lex.items():
        for entry in entries:
            for occ in entry["occurrences"]:
                assert chunks[occ["chunk_id"]][occ["char_start"]:occ["char_end"]] == entry["form"]
    assert body == client.get(f"/v2/groups/{g['id']}/lexicon").json()      # deterministic
    # excluded members contribute nothing
    drop = g["members"][0]["chunk_id"]
    g2 = client.post("/v2/groups", json={"name": "g2", "db_id": db_id, "query": {"kind": "text", "text": "sea"}, "top_n": 3, "excluded_chunk_ids": [drop]}).json()["group"]
    used = {o["chunk_id"] for entries in client.get(f"/v2/groups/{g2['id']}/lexicon").json()["lexicon"].values() for e in entries for o in e["occurrences"]}
    assert drop not in used and used


def test_include_all_scores_is_opt_in_and_aligned_to_the_map(client, make_db):
    db_id, _ = make_db("sea", "city")
    plain = q(client, db_id, {"kind": "text", "text": "fog city"}, 3)
    assert "all_scores" not in plain
    points = client.get(f"/v2/databases/{db_id}/map").json()["points"]
    for query in ({"kind": "text", "text": "fog city"},
                  {"kind": "arithmetic", "terms": [{"text": "fog", "weight": 1}, {"text": "sea", "weight": -0.5}]},
                  {"kind": "axis", "negative": "sea", "positive": "city"}):
        out = q(client, db_id, query, 3, include_all_scores=True)
        scores = out["all_scores"]
        assert len(scores) == len(points) and all(isinstance(s, float) for s in scores)
        by_chunk = {p["chunk_id"]: scores[i] for i, p in enumerate(points)}
        for hit in out["results"]:     # aligned with the map order and consistent with the hits
            expect = hit["axis_value"] if query["kind"] == "axis" else hit["score"]
            assert abs(by_chunk[hit["chunk_id"]] - expect) < 1e-3
        if query["kind"] != "axis":
            assert max(scores) <= out["results"][0]["score"] + 1e-3
    r = client.post(f"/v2/databases/{db_id}/query", json={"query": {"kind": "text", "text": "x"}, "include_all_scores": "yes"})
    assert r.status_code == 422


def test_hits_carry_where_they_sit_in_the_book_and_sources_list_their_sections(client, make_db, service):
    db_id, _ = make_db("sea", "city")
    rows = service.db.all("SELECT id, source_id, seq FROM chunk WHERE db_id=? ORDER BY source_id, seq", (db_id,))
    with service.db.tx():   # label every second chunk of each source as a chapter
        for r in rows:
            service.db.run("UPDATE chunk SET section_label=? WHERE id=?", (f"Chapter {r['seq'] // 2 + 1}", r["id"]))
    out = q(client, db_id, {"kind": "text", "text": "fog city"}, 100)
    for hit in out["results"]:
        assert hit["section_label"] == f"Chapter {hit['seq'] // 2 + 1}"
        assert 0.0 <= hit["position"] <= 1.0
    for src in out["sources"]:
        marks = src["sections"]
        assert marks and marks[0] == {"label": "Chapter 1", "position": 0.0}
        assert [m["position"] for m in marks] == sorted(m["position"] for m in marks)
        assert len({m["label"] for m in marks}) == len(marks)
    group = client.post("/v2/groups", json={"name": "g", "db_id": db_id, "query": {"kind": "text", "text": "sea"}, "top_n": 3}).json()["group"]
    assert all(m["section_label"].startswith("Chapter") for m in group["members"])


def test_hits_without_chapters_have_no_section_label_and_sources_no_sections(client, make_db, service):
    db_id, _ = make_db("sea")
    with service.db.tx():
        service.db.run("UPDATE chunk SET section_label=NULL WHERE db_id=?", (db_id,))
    out = q(client, db_id, {"kind": "text", "text": "sea"}, 3)
    assert all(h["section_label"] is None for h in out["results"])
    assert all(s["sections"] == [] for s in out["sources"])
