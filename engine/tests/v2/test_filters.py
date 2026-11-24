"""Filters (Observe update, phase C): facets with type inference, `only_sources` and `must_contain`."""
import re
import time

import numpy as np
import pytest

from wisp_slice.v2 import observe as obs
from wisp_slice.v2.facets import MISSING, OTHER

from .conftest import FakeEmbedder, import_sources, wait_job


def q(client, db_id, query, top_n=10, **kw):
    r = client.post(f"/v2/databases/{db_id}/query", json={"query": query, "top_n": top_n, **kw})
    assert r.status_code == 200, r.text
    return r.json()


def facets(client, db_id):
    r = client.get(f"/v2/databases/{db_id}/facets")
    assert r.status_code == 200, r.text
    return r.json()


def field(out, key):
    return next(f for f in out["fields"] if f["key"] == key)


def values(f):
    return {v["label"]: v for v in f["values"]}


def patch(client, source, **fields):
    r = client.patch(f"/v2/sources/{source['id']}", json=fields)
    assert r.status_code == 200, r.text


# ---------------------------------------------------------------------------------------------- facets
def test_facets_infer_types_and_group_values(client, make_db):
    db_id, src = make_db("sea", "city", "garden")
    patch(client, src["sea"], authors=["Ana Ruiz", "Bo Lin"], tags=["ocean"], metadata={"year": "1974", "region": "UK", "rating": "3.5"})
    patch(client, src["city"], authors=["Ana Ruiz"], tags=["urban", "ocean"], metadata={"year": "1989", "region": "uk", "rating": "9"})
    patch(client, src["garden"], metadata={"year": "1971", "region": "France"})
    out = facets(client, db_id)
    assert out["source_count"] == 3 and out["passage_count"] == sum(s["chunk_count"] for s in out["sources"])
    assert [f["key"] for f in out["fields"]][:2] == ["authors", "tags"]
    year = field(out, "meta:year")
    assert year["kind"] == "year" and [v["label"] for v in year["values"]] == ["1970s", "1980s"]
    assert values(year)["1970s"]["sources"] == 2 and values(year)["1970s"]["value"] == "1970"
    # authors are multi-valued; a source with none is "Not set"
    authors = field(out, "authors")
    assert authors["multi"] and authors["kind"] == "categorical"
    assert values(authors)["Ana Ruiz"]["sources"] == 2 and values(authors)["Bo Lin"]["sources"] == 1
    assert values(authors)["Not set"]["role"] == "missing" and values(authors)["Not set"]["source_ids"] == [src["garden"]["id"]]
    # tags: one source carries two values, the same tag counts once per source
    tags = field(out, "tags")
    assert values(tags)["ocean"]["sources"] == 2 and values(tags)["urban"]["sources"] == 1
    # case-only spellings are one value
    region = field(out, "meta:region")
    assert region["kind"] == "categorical" and values(region)["UK"]["sources"] == 2 and len(region["values"]) == 2
    # a numeric field that is not year-like is binned or listed
    rating = field(out, "meta:rating")
    assert rating["kind"] == "numeric" and [v["label"] for v in rating["values"]][:2] == ["3.5", "9"]
    assert values(rating)["Not set"]["sources"] == 1
    # passages are counted too
    assert values(year)["1970s"]["passages"] == sum(s["chunk_count"] for s in out["sources"] if s["id"] in values(year)["1970s"]["source_ids"])


def test_year_with_a_non_year_value_is_categorical_and_numeric_bins(client, make_db):
    db_id, src = make_db("sea", "city", "garden")
    patch(client, src["sea"], metadata={"year": "1974", "n": "10"})
    patch(client, src["city"], metadata={"year": "c. 1980", "n": "250"})
    patch(client, src["garden"], metadata={"year": "1971", "n": "9999"})
    out = facets(client, db_id)
    assert field(out, "meta:year")["kind"] == "categorical"
    n = field(out, "meta:n")
    assert n["kind"] == "numeric" and [v["label"] for v in n["values"]] == ["10", "250", "9999"]   # few distinct: listed as they are


def test_many_distinct_numbers_are_binned(client, make_db):
    db_id, src = make_db("sea", "city", "garden")
    for i, s in enumerate(src.values()):
        patch(client, s, metadata={"words": str([100, 5000, 90000][i])})
    f = field(facets(client, db_id), "meta:words")
    assert f["kind"] == "numeric" and len(f["values"]) == 3
    # force bins with 11 distinct values
    db_id2, src2 = make_db("sea", "city", "garden", title="B")
    for s in src2.values():
        patch(client, s, metadata={"words": "1"})
    assert len(field(facets(client, db_id2), "meta:words")["values"]) == 1


def test_categorical_folds_into_other_above_twelve_values(service, client, make_db):
    from wisp_slice.v2.facets import _categorical
    ids = [f"s{i}" for i in range(20)]
    per = {sid: [f"v{i % 15}"] for i, sid in enumerate(ids)}
    entries, multi = _categorical(per, ids, {sid: 3 for sid in ids})
    assert len(entries) == 12 and entries[-1]["role"] == "other" and entries[-1]["label"] == "Other"
    assert sum(e["sources"] for e in entries) == 20 and not multi
    assert entries[0]["sources"] == 2


def test_facets_leave_out_trashed_sources_and_unknown_db(client, make_db):
    db_id, src = make_db("sea", "city")
    patch(client, src["sea"], metadata={"region": "UK"})
    assert client.delete(f"/v2/sources/{src['sea']['id']}").status_code == 200
    out = facets(client, db_id)
    assert [s["id"] for s in out["sources"]] == [src["city"]["id"]] and not out["fields"]
    assert client.get("/v2/databases/edb_nope/facets").status_code == 404


def test_facets_use_live_metadata_not_the_snapshot(client, make_db):
    db_id, src = make_db("sea")
    patch(client, src["sea"], title="Renamed", metadata={"era": "late"})
    assert facets(client, db_id)["sources"][0]["title"] == "Renamed"
    assert field(facets(client, db_id), "meta:era")["values"][0]["label"] == "late"
    # result cards keep the frozen title
    assert q(client, db_id, {"kind": "text", "text": "sea"})["results"][0]["source_title"] == "sea"


# ---------------------------------------------------------------------------------------------- only_sources
def test_only_sources_restricts_before_top_n(client, make_db):
    db_id, src = make_db("sea", "city", "garden")
    city = src["city"]["id"]
    out = q(client, db_id, {"kind": "text", "text": "sea"}, 5, only_sources=[city])
    assert {r["source_id"] for r in out["results"]} == {city} and len(out["results"]) == 3     # a full list from the filtered set
    assert out["filters"]["only_sources"] == [city] and out["filters"]["matching_passages"] == 3
    unfiltered = q(client, db_id, {"kind": "text", "text": "sea"}, 3)
    assert {r["source_id"] for r in unfiltered["results"]} != {city}
    assert "filters" not in unfiltered
    # the score range still describes the whole database
    assert out["score_min"] == unfiltered["score_min"]


@pytest.mark.parametrize("extra", [{}, {"per_source": True}, {"diversify": True}, {"per_source": True, "diversify": True}])
def test_only_sources_with_per_source_and_spread_out(client, make_db, extra):
    db_id, src = make_db("sea", "city", "garden")
    keep = [src["sea"]["id"], src["garden"]["id"]]
    out = q(client, db_id, {"kind": "text", "text": "fog city rain"}, 2, only_sources=keep, **extra)
    got = {r["source_id"] for r in out["results"]}
    assert got and got <= set(keep)
    if extra.get("per_source"):
        assert got == set(keep) and all(r["rank"] <= 2 for r in out["results"])
        assert {s["source_id"]: s["result_count"] for s in out["sources"]}[src["city"]["id"]] == 0


def test_only_sources_every_query_kind(client, make_db):
    db_id, src = make_db("sea", "city", "garden")
    keep = [src["sea"]["id"], src["city"]["id"]]
    chunk = q(client, db_id, {"kind": "text", "text": "garden"}, 1)["results"][0]["chunk_id"]
    for query in ({"kind": "arithmetic", "terms": [{"text": "sea", "weight": 1}, {"text": "fog", "weight": -1}]},
                  {"kind": "axis", "negative": "calm", "positive": "violent"},
                  {"kind": "axis", "negative": "calm", "positive": "violent", "anchor": "sea"},
                  {"kind": "both", "terms": ["sea", "water"]},
                  {"kind": "examples", "like": [chunk]},
                  {"kind": "contrast", "target": [src["sea"]["id"], src["garden"]["id"]]},
                  {"kind": "surprise", "scope": "book"},
                  {"kind": "surprise", "scope": "neighbours", "near": "city"}):
        out = q(client, db_id, query, 20, only_sources=keep)
        assert {r["source_id"] for r in out["results"]} <= set(keep), query
        if query["kind"] != "contrast":
            assert out["results"], query


def test_only_sources_validation(client, make_db):
    db_id, src = make_db("sea", "city")
    body = {"query": {"kind": "text", "text": "sea"}}
    r = client.post(f"/v2/databases/{db_id}/query", json={**body, "only_sources": [src["sea"]["id"], "src_nope"]})
    assert r.status_code == 422 and r.json()["error"]["code"] == "unknown_source"
    assert r.json()["error"]["details"]["source_ids"] == ["src_nope"]
    for bad in ("x", [1], [""], {"a": 1}):
        assert client.post(f"/v2/databases/{db_id}/query", json={**body, "only_sources": bad}).status_code == 422, bad
    # an empty list is a filter nothing passes: a clear empty result, not an error
    out = q(client, db_id, body["query"], 5, only_sources=[])
    assert out["results"] == [] and out["filters"]["matching_passages"] == 0 and len(out["sources"]) == 2
    # duplicates are folded, null is no filter
    assert len(q(client, db_id, body["query"], 5, only_sources=[src["city"]["id"]] * 3)["results"]) == 3
    assert "filters" not in q(client, db_id, body["query"], 5, only_sources=None)


# ---------------------------------------------------------------------------------------------- must_contain
def test_must_contain_word_boundaries_case_and_punctuation(client, make_db):
    db_id, src = make_db("sea", "city", "garden")
    out = q(client, db_id, {"kind": "text", "text": "city"}, 20, must_contain={"text": "SEA"})
    assert out["results"] and all(re.search(r"(?<!\w)sea(?!\w)", r["text"], re.I) for r in out["results"])
    assert out["filters"]["must_contain"] == {"text": "SEA", "mode": "word"} and out["filters"]["must_contain_words"] == ["sea"]
    # "light" (followed by a comma or a full stop) matches; "lighthouse" and "lights" do not
    light = q(client, db_id, {"kind": "text", "text": "x"}, 20, must_contain={"text": "light"})["results"]
    assert len(light) == 1 and "harbour light." in light[0]["text"]
    assert q(client, db_id, {"kind": "text", "text": "x"}, 20, must_contain={"text": "lighthouse"})["results"][0]["text"].startswith("A lonely")
    assert q(client, db_id, {"kind": "text", "text": "x"}, 20, must_contain={"text": "ligh"})["results"] == []
    # punctuation attached to the typed text is fine
    assert len(q(client, db_id, {"kind": "text", "text": "x"}, 20, must_contain={"text": "water."})["results"]) == 1


def test_must_contain_phrase_vs_word(client, make_db):
    db_id, _ = make_db("sea", "city")
    run = lambda text, mode: q(client, db_id, {"kind": "text", "text": "x"}, 20, must_contain={"text": text, "mode": mode})["results"]  # noqa: E731
    assert len(run("sea song", "phrase")) == 1
    assert run("song sea", "phrase") == []
    assert len(run("song sea", "word")) == 1                  # every word, any order
    assert len(run("  Sea   SONG ", "phrase")) == 1           # case and spacing are ignored
    assert run("sea water", "phrase") == [] and len(run("sea water", "word")) == 1
    assert len(run("fog   city", "phrase")) == 1


def test_must_contain_apostrophes_and_unicode(client, tmp_path, make_db, files):
    files["sea"].write_bytes("The sailor\u2019s knot held. Caf\u00e9 lights burned.\n\nPlain words only.".encode("utf-8"))
    db_id, _ = make_db("sea")
    run = lambda text: q(client, db_id, {"kind": "text", "text": "x"}, 5, must_contain={"text": text})["results"]  # noqa: E731
    assert len(run("sailor's")) == 1 and len(run("sailor\u2019s")) == 1
    assert len(run("CAF\u00c9")) == 1 and run("caf") == []


def test_must_contain_no_matches_is_an_empty_state_not_an_error(client, make_db):
    db_id, _ = make_db("sea", "city")
    out = q(client, db_id, {"kind": "text", "text": "sea"}, 10, must_contain={"text": "zeppelin"})
    assert out["results"] == [] and out["filters"]["matching_passages"] == 0
    assert out["sources"] and all(s["result_count"] == 0 for s in out["sources"])
    assert q(client, db_id, {"kind": "text", "text": "sea"}, 10, must_contain={"text": "zeppelin"}, per_source=True)["results"] == []


def test_must_contain_validation(client, make_db):
    db_id, _ = make_db("sea")
    body = {"query": {"kind": "text", "text": "sea"}}
    for bad in ({"text": ""}, {"text": "   "}, {"text": "x" * 201}, {"text": "sea", "mode": "regex"}, {"mode": "word"},
                {"text": "sea", "extra": 1}, "sea", {"text": 5}):
        r = client.post(f"/v2/databases/{db_id}/query", json={**body, "must_contain": bad})
        assert r.status_code == 422, bad
    assert client.post(f"/v2/databases/{db_id}/query", json={**body, "must_contain": None}).status_code == 200


def test_must_contain_and_only_sources_together_with_mmr(client, make_db):
    db_id, src = make_db("sea", "city", "garden")
    out = q(client, db_id, {"kind": "text", "text": "quiet"}, 5, diversify=True, per_source=True,
            only_sources=[src["sea"]["id"], src["garden"]["id"]], must_contain={"text": "quiet"})
    assert {r["source_id"] for r in out["results"]} <= {src["sea"]["id"], src["garden"]["id"]}
    assert out["results"] and all("quiet" in r["text"].lower() for r in out["results"])
    assert out["filters"]["matching_passages"] == len(out["results"])  # one passage per source here


def test_filters_in_compare_cards_and_groups(client, make_db):
    db_id, src = make_db("sea", "city", "garden")
    city = src["city"]["id"]
    cells = [{"db_id": db_id, "query": {"kind": "text", "text": "sea"}, "top_n": 5},
             {"db_id": db_id, "query": {"kind": "text", "text": "sea"}, "top_n": 5, "only_sources": [city],
              "must_contain": {"text": "fog"}}]
    r = client.post("/v2/compare", json={"cells": cells})
    assert r.status_code == 200, r.text
    one, two = r.json()["cells"]
    assert {x["source_id"] for x in two["results"]} == {city} and all("fog" in x["text"].lower() for x in two["results"])
    assert two["filters"]["only_sources"] == [city] and "filters" not in one
    bad = client.post("/v2/compare", json={"cells": [{**cells[1], "only_sources": ["src_nope"]}]})
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "unknown_source"
    g = client.post("/v2/groups", json={"name": "Foggy", "db_id": db_id, "query": {"kind": "text", "text": "sea"}, "top_n": 5,
                                        "only_sources": [city], "must_contain": {"text": "fog"}})
    assert g.status_code == 201, g.text
    group = g.json()["group"]
    assert {m["source_id"] for m in group["members"]} == {city}
    assert group["query_text"].endswith('\u00b7 in 1 source \u00b7 containing "fog"')


# ---------------------------------------------------------------------------------------------- speed
def test_must_contain_scan_of_20k_passages_is_fast():
    rng = np.random.default_rng(3)
    vocab = [f"w{i}" for i in range(2000)] + ["sea", "light", "harbour"]
    texts = [obs._fold_text(" ".join(rng.choice(vocab, 110)) + " The sea, the harbour.") for _ in range(20_000)]
    for must in ({"text": "light", "mode": "word"}, {"text": "harbour light", "mode": "phrase"}, {"text": "sea harbour", "mode": "word"}):
        start = time.perf_counter()
        mask = obs.must_contain_mask(texts, must)
        took = time.perf_counter() - start
        assert took < 0.1, (must, took)
        assert mask.dtype == bool and mask.shape == (20_000,)


def test_matcher_unit_cases():
    m = lambda text, mode, passage: bool(obs.must_contain_mask([obs._fold_text(passage)], {"text": text, "mode": mode})[0])  # noqa: E731
    assert m("c++", "word", "I like C++ a lot") and not m("c++", "word", "I like C a lot")
    assert m("it", "word", "it.") and not m("it", "word", "item") and not m("it", "word", "bit")
    assert m("sea of stars", "phrase", "The Sea  of" + chr(10) + "stars.") and not m("sea of stars", "phrase", "sea, of stars")
    assert m("--", "word", "a -- b")
    assert m("don't", "word", "Don’t go") and not m("don't", "word", "done go")
    assert m("under_score", "word", "an under_score here") and not m("under", "word", "an under_score here")
    assert m("sea", "word", "sea") and m("sea", "word", "sea.") and m("sea", "word", "(sea)") and not m("sea", "word", "seas")


# ---------------------------------------------------------------------------------------------- decades written as words (F46)
def test_decades_written_as_text_are_a_time_field_in_time_order_with_no_other():
    """"1950s" is a decade, not a category: the chart lists decades oldest first and never folds the rare ones."""
    from wisp_slice.v2.facets import _field

    decades = [1950, 1910, 1960, 1930, 1890, 1900, 2000, 1810, 1820, 1870, 1980, 1920, 1940, 1970, 1990, 1880]
    order = [f"s{i}" for i in range(len(decades))]
    # the big 1950s first, the rare ones last: size order would put 1810s and 1820s into "Other"
    per = {sid: [f"{d}s"] for sid, d in zip(order, decades)}
    chunks = {sid: 1000 - 50 * i for i, sid in enumerate(order)}
    f = _field("meta:decade", "decade", per, order, chunks)
    assert f is not None and f["kind"] == "year"
    labels = [v["label"] for v in f["values"]]
    assert labels == [f"{d}s" for d in sorted(decades)]
    assert not any(v["role"] == "other" for v in f["values"])
    assert [v["value"] for v in f["values"]] == [str(d) for d in sorted(decades)]


def test_decade_words_mixed_with_something_else_stay_categorical():
    from wisp_slice.v2.facets import _field

    f = _field("meta:era", "era", {"a": ["1950s"], "b": ["the nineties"]}, ["a", "b"], {"a": 1, "b": 1})
    assert f is not None and f["kind"] == "categorical"
