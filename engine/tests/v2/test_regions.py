"""Observe regions: marching squares, the shared vocabulary, regions and labels, the cache and the endpoint."""
from __future__ import annotations

import json
import threading
import time

import numpy as np
import pytest

from wisp_slice.v2 import layout as layout_mod
from wisp_slice.v2 import regions as regions_mod
from wisp_slice.v2 import vocab
from wisp_slice.v2.regions import is_closed, marching_squares

from .conftest import wait_job
from .test_layout import fake_fit, get_map, layout_jobs, make_big_db, settle  # noqa: F401  (fake_fit is a fixture)


def gaussian_bump(n=40, centre=(20, 20), sigma=5.0, height=1.0):
    yy, xx = np.mgrid[0:n, 0:n]
    return height * np.exp(-((xx - centre[0]) ** 2 + (yy - centre[1]) ** 2) / (2 * sigma ** 2))


# ---------------------------------------------------------------------------------------------- marching squares
def test_single_blob_is_one_closed_loop_on_the_level():
    grid = gaussian_bump()
    lines = marching_squares(grid, 0.5)
    assert len(lines) == 1 and is_closed(lines[0])
    radius = 5.0 * np.sqrt(2 * np.log(2))
    d = np.hypot(np.array([p[0] for p in lines[0]]) - 20, np.array([p[1] for p in lines[0]]) - 20)
    assert np.allclose(d, radius, atol=0.15)                 # interpolated vertices lie on the true circle


def test_a_ring_has_a_hole_two_loops():
    yy, xx = np.mgrid[0:40, 0:40]
    r = np.hypot(xx - 20, yy - 20)
    ring = np.exp(-((r - 10) ** 2) / 8.0)
    lines = marching_squares(ring, 0.5)
    assert len(lines) == 2 and all(is_closed(line) for line in lines)
    radii = sorted(float(np.mean(np.hypot(np.array([p[0] for p in line]) - 20, np.array([p[1] for p in line]) - 20)))
                   for line in lines)
    assert radii[0] < 10 < radii[1]                          # an inner and an outer edge


def test_a_contour_reaching_the_map_edge_stays_open_and_ends_on_it():
    grid = gaussian_bump(centre=(0, 20), sigma=6.0)
    lines = marching_squares(grid, 0.5)
    assert len(lines) == 1 and not is_closed(lines[0])
    ends = [lines[0][0], lines[0][-1]]
    assert all(abs(x) < 1e-9 for x, _ in ends)               # both ends sit on the left edge (column 0)


def test_empty_and_flat_grids_have_no_contour():
    assert marching_squares(np.zeros((30, 30)), 0.5) == []
    assert marching_squares(np.ones((30, 30)), 0.5) == []   # everything inside: nothing crosses
    assert marching_squares(np.zeros((1, 5)), 0.5) == []
    assert marching_squares(np.zeros((0, 0)), 0.5) == []


def test_two_separate_blobs_and_saddle_cells_are_deterministic():
    grid = gaussian_bump(centre=(10, 10), sigma=3) + gaussian_bump(centre=(30, 28), sigma=3)
    lines = marching_squares(grid, 0.5)
    assert len(lines) == 2 and all(is_closed(line) for line in lines)
    saddle = np.array([[1.0, 0.0], [0.0, 1.0]])               # a single saddle cell
    a = marching_squares(saddle, 0.5)
    assert a == marching_squares(saddle, 0.5) and len(a) == 2
    assert marching_squares(np.pad(saddle, 1), 0.5) == marching_squares(np.pad(saddle, 1), 0.5)


def test_simplify_keeps_a_closed_loop_closed_and_shrinks_it():
    line = marching_squares(gaussian_bump(n=80, centre=(40, 40), sigma=15), 0.3)[0]
    small = regions_mod.simplify(line, 0.45)
    assert is_closed(small) and len(small) < len(line)


# ---------------------------------------------------------------------------------------------- vocabulary
def test_vocab_drops_stop_words_and_folds_plurals():
    assert vocab.words("The machines and the BODIES were in a repair-shop, weren't they?") == [
        "machines", "bodies", "repair", "shop"]
    assert vocab.tokens("Machines, bodies, glass, glasses, boxes, cities, status, analysis") == [
        "machine", "body", "glass", "glass", "box", "city", "status", "analysis"]
    assert vocab.fold("was") == "was" and vocab.fold("bus") == "bus"
    assert vocab.tokens("42 of 7 ab") == []


# ---------------------------------------------------------------------------------------------- regions and labels
TOPICS = {
    "sea": "harbour lighthouse tide gull trawler anchor shore wave salt".split(),
    "city": "neon taxi tower pavement subway skyline traffic billboard alley".split(),
    "garden": "petal gardener seed trellis compost orchard blossom hedge soil".split(),
}
FILLER = "while people thought later morning little other still house years always along something".split()


def planted(per_topic=200, seed=3):
    rng = np.random.default_rng(seed)
    centres = {"sea": (-6.0, 0.0), "city": (6.0, 1.0), "garden": (0.0, 8.0)}
    c2, c3, texts, ids, src, truth = [], [], [], [], [], []
    for t, (name, words) in enumerate(TOPICS.items()):
        for i in range(per_topic):
            c2.append(np.array(centres[name]) + rng.normal(0, 0.9, 2))
            c3.append(np.r_[c2[-1], rng.normal(0, 0.5)])
            texts.append(" ".join(list(rng.choice(words, 7)) + list(rng.choice(FILLER, 25))) + ".")
            ids.append(f"c_{name}_{i}")
            src.append(f"src_{t}")
            truth.append(name)
    return (np.array(c2, np.float32), np.array(c3, np.float32), texts, ids, src, truth)


def test_planted_topics_get_their_own_words_as_labels():
    c2, c3, texts, ids, src, truth = planted()
    out = regions_mod.build(c2, c3, texts, ids, src, {"src_0": "Sea book"})
    coarse = [r for r in out["regions"] if r["level"] == "coarse"]
    assert len(coarse) == 3
    seen = set()
    for r in coarse:
        members = [truth[i] for i, g in enumerate(out["point_region_coarse"]) if g == r["id"]]
        topic = max(set(members), key=members.count)
        assert members.count(topic) == len(members) == r["size"]
        assert len(r["words"]) >= 3
        assert set(r["words"][:3]) <= set(TOPICS[topic]), (topic, r["words"])
        # a region of one titled book is named after it (see below); the others by their words
        assert r["label"] == "mostly Sea book" or set(r["label"].split(vocab_sep())) <= set(TOPICS[topic]), r["label"]
        assert r["sources"][0]["count"] == r["size"]
        seen.add(topic)
    assert seen == set(TOPICS)
    assert {r["sources"][0]["title"] for r in coarse} >= {"Sea book", ""}


def vocab_sep():
    return regions_mod.SEPARATOR


def test_region_fields_and_membership_agree():
    c2, c3, texts, ids, src, truth = planted()
    out = regions_mod.build(c2, c3, texts, ids, src)
    by_id = {r["id"]: r for r in out["regions"]}
    assert len(by_id) == len(out["regions"])                        # ids are unique across both levels
    for key, level in (("point_region", "fine"), ("point_region_coarse", "coarse")):
        assert len(out[key]) == len(texts)
        for r in out["regions"]:
            if r["level"] != level:
                continue
            members = np.nonzero(np.array(out[key]) == r["id"])[0]
            assert len(members) == r["size"] >= regions_mod.MIN_MEMBERS
            assert r["center2"] == pytest.approx(c2[members].mean(axis=0).tolist(), abs=1e-3)
            assert r["center3"] == pytest.approx(c3[members].mean(axis=0).tolist(), abs=1e-3)
            assert r["example"]["chunk_id"] in {ids[i] for i in members}
            assert r["example"]["text"] and len(r["example"]["text"]) <= regions_mod.EXAMPLE_CHARS
    for r in out["regions"]:
        if r["level"] == "fine":
            assert r["parent"] is None or by_id[r["parent"]]["level"] == "coarse"
    assert all(c["region"] in by_id for lv in out["levels"] for c in lv["contours"])
    assert {lv["level"] for lv in out["levels"]} == {"coarse", "fine"}
    assert all(1 <= len({c["density"] for c in lv["contours"]}) <= 3 for lv in out["levels"])


def test_regions_are_deterministic_and_small_ones_dropped():
    c2, c3, texts, ids, src, _ = planted()
    a = regions_mod.build(c2, c3, texts, ids, src)
    b = regions_mod.build(c2.copy(), c3.copy(), list(texts), ids, src)
    assert json.dumps(a, sort_keys=True) == json.dumps(b, sort_keys=True)
    stray = np.vstack([c2, [[40.0, 40.0], [40.1, 40.0]]]).astype(np.float32)        # two stray passages, far away
    more = regions_mod.build(stray, np.vstack([c3, [[0, 0, 0]] * 2]).astype(np.float32), texts + ["lone one", "lone two"],
                             ids + ["x1", "x2"], src + ["s", "s"])
    assert more["point_region"][-2:] == [-1, -1]                                    # sparse: no region
    assert max(r["size"] for r in more["regions"]) >= 200
    assert all(r["size"] >= regions_mod.MIN_MEMBERS for r in more["regions"])


def test_one_blob_and_identical_points_do_not_break():
    rng = np.random.default_rng(1)
    c2 = rng.normal(size=(80, 2)).astype(np.float32)
    out = regions_mod.build(c2, np.c_[c2, np.zeros(80)].astype(np.float32), ["alpha beta gamma"] * 80,
                            [f"c{i}" for i in range(80)], ["s"] * 80)
    assert len([r for r in out["regions"] if r["level"] == "coarse"]) == 1
    same = regions_mod.build(np.zeros((60, 2), np.float32), np.zeros((60, 3), np.float32), ["word"] * 60,
                             [f"c{i}" for i in range(60)], ["s"] * 60)
    assert isinstance(same["regions"], list)


def test_payload_size_and_time_at_20k_passages():
    rng = np.random.default_rng(5)
    n, k = 20000, 12
    centres = rng.uniform(-8, 8, size=(k, 2))
    lab = rng.integers(0, k, n)
    c2 = (centres[lab] + rng.normal(0, 0.7, size=(n, 2))).astype(np.float32)
    words = [[chr(97 + t) + chr(97 + j) + chr(97 + t) + chr(97 + j) + "x" for j in range(26)] for t in range(k)]
    texts = [" ".join(list(rng.choice(words[t], 10)) + list(rng.choice(FILLER, 90))) for t in lab]
    started = time.perf_counter()
    out = regions_mod.build(c2, np.c_[c2, np.zeros(n)].astype(np.float32), texts, [f"c{i}" for i in range(n)],
                            [f"s{i % 9}" for i in range(n)])
    elapsed = time.perf_counter() - started
    size = len(json.dumps(out, separators=(",", ":")))
    print(f"\nregions at 20k: {elapsed:.2f} s, payload {size / 1024:.0f} KiB, "
          f"{len(out['regions'])} regions, {sum(len(c['points']) for lv in out['levels'] for c in lv['contours'])} vertices")
    assert size < 600_000 and elapsed < 30
    assert len(out["point_region"]) == n and len([r for r in out["regions"] if r["level"] == "coarse"]) >= 6


# ---------------------------------------------------------------------------------------------- the endpoint
def get_regions(client, db_id):
    r = client.get(f"/v2/databases/{db_id}/regions")
    assert r.status_code == 200, r.text
    return r.json()


def test_small_database_reports_unavailable(client, make_db, service):
    db_id, _ = make_db("sea", "city")
    out = get_regions(client, db_id)
    assert out["status"] == "unavailable" and out["job_id"] is None
    assert out["levels"] == [] and out["regions"] == [] and out["point_region"] == []
    assert layout_jobs(service, db_id) == []


def test_regions_are_reported_while_the_layout_computes_then_ready(client, tmp_path, service, fake_fit):  # noqa: F811
    fake_fit.gate = threading.Event()
    db_id, _ = make_big_db(client, tmp_path)
    assert fake_fit.entered.wait(10)
    out = get_regions(client, db_id)
    assert out["status"] == "computing" and out["job_id"] and out["regions"] == [] and out["point_region"] == []
    fake_fit.gate.set()
    wait_job(client, out["job_id"])
    ready = get_regions(client, db_id)
    assert ready["status"] == "ready" and ready["job_id"] is None
    assert len(ready["point_region"]) == len(ready["point_region_coarse"]) == ready["chunk_count"] == 64
    assert {lv["level"] for lv in ready["levels"]} == {"coarse", "fine"} and ready["regions"]
    assert set(ready["regions"][0]) >= {"id", "level", "size", "label", "words", "center2", "center3", "example", "sources"}
    assert len(layout_jobs(service, db_id)) == 1
    files = sorted(p.name.split(".", 1)[1] for p in (service.root / "projections" / db_id).glob("*.regions.json"))
    assert files == ["regions.json"]
    assert get_regions(client, db_id) == ready                                           # cached, identical


def test_regions_are_computed_for_a_layout_that_predates_them(client, tmp_path, service, fake_fit):  # noqa: F811
    db_id, _ = make_big_db(client, tmp_path)
    settle(service, db_id)
    folder = service.root / "projections" / db_id
    first = get_regions(client, db_id)
    next(folder.glob("*.regions.json")).unlink()
    again = get_regions(client, db_id)                                                   # computed on request
    assert again["status"] == "ready" and again == first
    assert next(folder.glob("*.regions.json")).is_file() and len(layout_jobs(service, db_id)) == 1


def test_regions_follow_the_layout_manifest(client, tmp_path, service, fake_fit):  # noqa: F811
    db_id, _ = make_big_db(client, tmp_path)
    settle(service, db_id)
    get_regions(client, db_id)
    cache = service.embedding._layout_cache(service.embedding.get_db(db_id), service.embedding.index(db_id))
    assert cache.load_regions() is not None
    data = json.loads(cache.path("regions.json").read_text())
    for key, value in (("regions_version", 99), ("layout", {**cache.expected(), "seed": 1})):
        bad = {**data, key: value}
        cache.path("regions.json").write_text(json.dumps(bad))
        assert cache.load_regions() is None, key
    cache.path("regions.json").write_text(json.dumps(data))
    assert cache.load_regions() is not None
    cache.save(cache.load(3), cache.load(2), *cache.load_graph())                        # a new layout drops its regions
    assert not cache.path("regions.json").exists()


def test_layout_job_reports_a_regions_stage(client, tmp_path, service, fake_fit):  # noqa: F811
    stages = []
    original = layout_mod.build

    def spy(matrix, cache, *, check=lambda: None, progress=lambda *a, **k: None, regions=None):
        return original(matrix, cache, check=check, regions=regions,
                        progress=lambda stage, done, total, **k: (stages.append(stage), progress(stage, done, total, **k)))
    layout_mod.build = spy
    try:
        db_id, _ = make_big_db(client, tmp_path)
        settle(service, db_id)
    finally:
        layout_mod.build = original
    assert "regions" in stages and stages[-1] == "complete" and stages.index("regions") < stages.index("complete")


# ---------------------------------------------------------------------------------------------- the region query
def test_regions_endpoint_carries_the_2d_positions(client, tmp_path, service, fake_fit):  # noqa: F811
    db_id, _ = make_big_db(client, tmp_path)
    settle(service, db_id)
    out = get_regions(client, db_id)
    cached = np.load(next((service.root / "projections" / db_id).glob("*.umap2.npy")))
    assert len(out["points2d"]) == 2 * out["chunk_count"]
    assert out["points2d"] == pytest.approx(cached.ravel().tolist(), abs=1e-3)


def run_region(client, db_id, spec, top_n=10, **extra):
    return client.post(f"/v2/databases/{db_id}/query", json={"query": spec, "top_n": top_n, **extra})


def test_region_query_returns_the_region_members_most_central_first(client, tmp_path, service, fake_fit):  # noqa: F811
    db_id, _ = make_big_db(client, tmp_path)
    settle(service, db_id)
    out = get_regions(client, db_id)
    coarse = [r for r in out["regions"] if r["level"] == "coarse"][0]
    members = {cid for cid, g in zip(service.embedding.index(db_id).chunk_ids, out["point_region_coarse"]) if g == coarse["id"]}
    r = run_region(client, db_id, {"kind": "region", "level": "coarse", "region": coarse["id"], "label": coarse["label"]}, 100)
    assert r.status_code == 200, r.text
    run = r.json()
    assert {x["chunk_id"] for x in run["results"]} == members == {x["chunk_id"] for x in run["results"]}
    assert [x["rank"] for x in run["results"]] == list(range(1, len(members) + 1))
    scores = [x["score"] for x in run["results"]]
    assert scores == sorted(scores, reverse=True)
    assert run["display"].startswith("region") and run["query"]["region"] == coarse["id"]
    small = run_region(client, db_id, {"kind": "region", "level": "coarse", "region": coarse["id"]}, 3).json()
    assert len(small["results"]) == min(3, len(members)) and small["display"] == f"region {coarse['id']}"
    # a region can be saved as a group, and the group keeps the frozen members
    g = client.post("/v2/groups", json={"name": "A region", "db_id": db_id, "query": run["query"], "top_n": 100})
    assert g.status_code == 201, g.text
    assert g.json()["group"]["member_count"] == len(members)


def test_region_query_validation_and_unavailable(client, tmp_path, service, fake_fit, make_db):  # noqa: F811
    db_id, _ = make_big_db(client, tmp_path)
    settle(service, db_id)
    for bad, code in (({"kind": "region", "level": "huge", "region": 0}, "invalid_query"),
                      ({"kind": "region", "level": "fine", "region": -1}, "invalid_query"),
                      ({"kind": "region", "level": "fine", "region": True}, "invalid_query"),
                      ({"kind": "region", "level": "fine", "region": 0, "extra": 1}, "invalid_request"),
                      ({"kind": "region", "level": "fine", "region": 9999}, "unknown_region")):
        r = run_region(client, db_id, bad)
        assert r.status_code == 422 and r.json()["error"]["code"] == code, (bad, r.text)
    small, _ = make_db("sea", "city")
    r = run_region(client, small, {"kind": "region", "level": "fine", "region": 0})
    assert r.status_code == 409 and r.json()["error"]["code"] == "regions_unavailable"


def test_filters_apply_to_a_region_query(client, tmp_path, service, fake_fit):  # noqa: F811
    """Only sources and Must contain are source-level, so they narrow a region's passages before the best N."""
    db_id, ids = make_big_db(client, tmp_path, "atlas", "borealis")
    settle(service, db_id)
    out = get_regions(client, db_id)
    index = service.embedding.index(db_id)
    region = max((r for r in out["regions"] if r["level"] == "fine"), key=lambda r: r["size"])
    spec = {"kind": "region", "level": "fine", "region": region["id"]}
    members = [i for i, g in enumerate(out["point_region"]) if g == region["id"]]
    mine = {sid: {index.chunk_ids[i] for i in members if index.source_ids[i] == sid} for sid in ids}
    assert all(mine.values())                                           # the region spans both sources

    everyone = run_region(client, db_id, spec, 100).json()
    assert len(everyone["results"]) == min(100, len(members)) and "filters" not in everyone

    only = run_region(client, db_id, spec, 100, only_sources=[ids[0]]).json()
    assert {x["chunk_id"] for x in only["results"]} == mine[ids[0]]
    assert only["filters"]["only_sources"] == [ids[0]]

    must = run_region(client, db_id, spec, 100, must_contain={"text": "borealis", "mode": "word"}).json()
    assert {x["chunk_id"] for x in must["results"]} == mine[ids[1]]
    assert must["filters"]["must_contain"]["text"] == "borealis"

    none = run_region(client, db_id, spec, 100, only_sources=[]).json()          # an empty selection leaves nothing
    assert none["results"] == []


# ---------------------------------------------------------------------------------------------- F37: no proper nouns, "mostly Title"
NOVEL_TOPIC = "harbour lantern tide gull trawler anchor shore wave salt".split()
NOVEL_FILLER = "while people thought later morning little other still house years always along something".split()


def novel_texts(n=240, seed=9):
    """Passages of two novels in the same place: each one's character name is capitalised in the middle of sentences."""
    rng = np.random.default_rng(seed)
    out = []
    for i in range(n):
        name = ("Stark", "Cruach")[i % 2]
        body = list(rng.choice(NOVEL_TOPIC, 4)) + list(rng.choice(NOVEL_FILLER, 14))
        out.append(f"{name} said that the {body[0]} was near. Then {name} saw the {body[1]} and {body[2]} {body[3]}. "
                   f"{name}'s {body[4]} grew while {' '.join(body[5:])}.")
    return out


def test_proper_nouns_are_found_by_how_they_are_written_in_the_middle_of_sentences():
    cases = vocab.word_cases('"Run," said Stark. Stark ran. The stark light fell. Then Stark and the lantern. Tide.')
    assert [w for w, kind in cases if kind == "cap"] == ["stark", "stark"]   # "said Stark" and "Then Stark"; not "Stark ran"
    assert ("tide", "init") in cases and ("light", "low") in cases and ("stark", "low") in cases
    assert vocab.word_cases("SPACE SERVICE sent the ship") == [("space", "caps"), ("service", "caps"), ("sent", "low"),
                                                                 ("ship", "low")]
    assert ("stark", "cap") in vocab.word_cases("Then Mr. Stark left.")      # a title is not the end of a sentence


def test_region_labels_leave_out_character_names():
    texts = novel_texts()
    labels = regions_mod.Corpus(texts).label(np.zeros(len(texts), dtype=int), 1)[0]
    assert labels, "some word must still describe the region"
    assert not {"stark", "cruach"} & {w.lower() for w in labels}
    # a word that is mostly written in lower case stays even when it is also a name
    mixed = ["The hunter waited. Then a hunter came and the hunter left while Hunter said nothing."] * 60
    assert "hunter" in regions_mod.Corpus(mixed).label(np.zeros(60, dtype=int), 1)[0]


def test_regions_version_was_bumped_so_old_labels_are_recomputed():
    assert regions_mod.REGIONS_VERSION >= 4


def test_a_region_of_one_book_is_named_mostly_that_book_and_two_of_them_are_told_apart():
    c2, c3, texts, ids, src, truth = planted()
    one_book = ["src_0"] * len(src)                        # everything from one source: that is not "mostly" anything
    out = regions_mod.build(c2, c3, texts, ids, one_book, {"src_0": "Only book"})
    assert not any(r["label"].startswith("mostly") for r in out["regions"])
    two = ["src_0" if t == "sea" else "src_1" for t in truth]
    out = regions_mod.build(c2, c3, texts, ids, two, {"src_0": "Sea book", "src_1": "Other book"})
    coarse = [r for r in out["regions"] if r["level"] == "coarse"]
    labels = [r["label"] for r in coarse]
    assert "mostly Sea book" in labels
    assert len(set(labels)) == len(labels)                 # the city and garden regions are both "mostly Other book"
    assert sum(label == "mostly Other book" for label in labels) == 1      # one keeps it, the other is named by its words
    assert all(len(label) < 40 and label.count(vocab_sep()) <= 2 for label in labels)     # no chain of suffixes


# ---------------------------------------------------------------------------------------------- one-blob maps are refined
def blob_map(n, seed=1):
    rng = np.random.default_rng(seed)
    c2 = rng.normal(size=(n, 2)).astype(np.float32)
    words = [[chr(97 + t) + chr(97 + j) + chr(97 + t) + "x" for j in range(10)] for t in range(8)]
    quadrant = (c2[:, 0] > 0).astype(int) * 2 + (c2[:, 1] > 0).astype(int)
    texts = [" ".join(list(rng.choice(words[q], 6)) + list(rng.choice(FILLER, 20))) for q in quadrant]
    return c2, np.c_[c2, np.zeros(n)].astype(np.float32), texts, [f"c{i}" for i in range(n)], [f"s{i % 3}" for i in range(n)]


def level_regions(out, level):
    return [r for r in out["regions"] if r["level"] == level]


def test_a_one_blob_map_that_density_cannot_split_still_gets_several_regions():
    c2, c3, texts, ids, src = blob_map(2000)
    # the normal pass sees one region at the coarse level: this is the bug
    grid = regions_mod.Grid(c2.astype(np.float64))
    plain = regions_mod._density_found(grid.counts(), grid, 2000, 2.4 * regions_mod.sigma_for(2000), 0.08, (0.08,))
    assert plain.found == 1
    out = regions_mod.build(c2, c3, texts, ids, src)
    coarse, fine = level_regions(out, "coarse"), level_regions(out, "fine")
    assert 3 <= len(coarse) <= 6 and 4 <= len(fine) <= 12
    for level, key in (("coarse", "point_region_coarse"), ("fine", "point_region")):
        rs = level_regions(out, level)
        assigned = np.array(out[key])
        assert max(r["size"] for r in rs) < 0.7 * 2000                    # no region swallows the map
        assert {c["region"] for c in next(lv for lv in out["levels"] if lv["level"] == level)["contours"]} == {r["id"] for r in rs}
        assert (assigned >= 0).mean() > 0.9
        labels = [r["label"] for r in rs]
        assert len(set(labels)) == len(labels) and all(len(label) < 40 for label in labels)
    assert out["regions_version"] == regions_mod.REGIONS_VERSION


def test_density_is_tried_with_less_smoothing_before_the_layout_is_split():
    rng = np.random.default_rng(2)
    # a big diffuse cloud with three tight cores: one region at the normal blur, three with a tighter one
    cores = np.array([(-3.0, 0.0), (3.0, 0.0), (0.0, 4.0)])
    c2 = np.vstack([rng.normal(0, 3.0, (1500, 2))] + [c + rng.normal(0, 0.35, (700, 2)) for c in cores]).astype(np.float32)
    grid = regions_mod.Grid(c2.astype(np.float64))
    found = regions_mod._find_level(c2, grid, grid.counts(), len(c2), "coarse", regions_mod.sigma_for(len(c2)), 2.4, 0.08,
                                    (0.08, 0.35), lambda: None)
    assert found.good(len(c2)) and found.found >= 3
    assert found.sigma < 2.4 * regions_mod.sigma_for(len(c2))              # a tighter blur found them, not k-means


def test_clustered_layout_is_unchanged_by_the_refinement():
    c2, c3, texts, ids, src, _ = planted()
    out = regions_mod.build(c2, c3, texts, ids, src)
    grid = regions_mod.Grid(c2.astype(np.float64))
    for name, factor, threshold, fractions in regions_mod.LEVELS:
        plain = regions_mod._density_found(grid.counts(), grid, len(c2), regions_mod.sigma_for(len(c2)) * factor, threshold, fractions)
        assert plain.good(len(c2))
        assert len(level_regions(out, name)) == plain.found == 3
        assert next(lv for lv in out["levels"] if lv["level"] == name)["sigma"] == round(regions_mod.sigma_for(len(c2)) * factor, 3)


def test_a_tiny_map_is_left_with_one_or_two_regions():
    for n in (60, 150, 299):
        c2, c3, texts, ids, src = blob_map(n, seed=n)
        out = regions_mod.build(c2, c3, texts, ids, src)
        assert 1 <= len(level_regions(out, "coarse")) <= 2, n


def test_refined_regions_are_deterministic_and_fast_at_18k_and_60k():
    for n in (18000, 60000):
        c2, c3, texts, ids, src = blob_map(n, seed=7)
        started = time.perf_counter()
        a = regions_mod.build(c2, c3, texts, ids, src)
        elapsed = time.perf_counter() - started
        print(f"refined regions at {n}: {elapsed:.2f} s, {[len(level_regions(a, lv)) for lv in ('coarse', 'fine')]} regions")
        assert elapsed < 6
        assert len(level_regions(a, "coarse")) >= 3 and len(level_regions(a, "fine")) >= 4
        b = regions_mod.build(c2.copy(), c3.copy(), list(texts), ids, src)
        assert json.dumps(a, sort_keys=True) == json.dumps(b, sort_keys=True)


def test_sibling_names_are_short_and_distinct():
    regions = [{"label": "mostly A book", "words": ["sea", "tide", "gull", "shore"]} for _ in range(3)]
    regions.append({"label": "sea" + vocab_sep() + "tide", "words": ["sea", "tide"]})
    regions_mod._tell_apart(regions)
    labels = [r["label"] for r in regions]
    assert len(set(labels)) == 4 and labels[0] == "mostly A book" and all(len(label) < 40 for label in labels)
