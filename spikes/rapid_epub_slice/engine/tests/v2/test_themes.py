"""Theme words (R11 package 3A): themes and scoring, the vocabulary cache, licence text left out, the three word lists,
book scope and the weak flag, click-through, leave-one-out, the same word in other books, words on an axis, saved themes,
project archives and the migration. Everything uses the fake embedder (a bag-of-words hash: shared words are close)."""
from __future__ import annotations

import random
import sqlite3

import numpy as np
import pytest

from wisp_slice.v2 import SpeculateService
from wisp_slice.v2 import theme_words as tw
from wisp_slice.v2 import themes as themes_mod
from wisp_slice.v2.migrations import LATEST_VERSION, migrate

from .conftest import FakeEmbedder, wait_job
from .test_project_archive import do_import, export, make_client

SEA = "sea wave harbour lighthouse gull salt tide ship sailor rock".split()
CITY = "neon city fog taxi tower street signal engine rain pavement".split()
GARDEN = "garden rose bee leaf flower orchard apple bread tea kitchen".split()
FILLER = "under over beside through toward above again always quiet slowly morning evening".split()
SEA_PHRASES = ["sea wave harbour", "lighthouse gull tide", "salt ship sailor", "rock wave sea", "harbour tide ship",
               "gull salt wave", "sailor lighthouse sea", "ship rock harbour"]


def book(name: str, words: list[str], paragraphs: int = 14, seed: int = 0, extra: str = "") -> str:
    rng = random.Random(f"{name}{seed}")
    out = []
    for i in range(paragraphs):
        picked = [rng.choice(words) for _ in range(6)] + [rng.choice(FILLER) for _ in range(5)]
        rng.shuffle(picked)
        out.append(" ".join(picked) + f" and the {rng.choice(words)} {rng.choice(FILLER)}.{extra if i % 4 == 0 else ''}")
    return "\n\n".join(out)


@pytest.fixture(autouse=True)
def few_books(monkeypatch):
    """The fixture library has three books: a "weak" reading needs only that many to compare with here."""
    monkeypatch.setattr(tw, "MIN_BOOKS_FOR_WEAK", 3)


@pytest.fixture
def lib(client, service, tmp_path):
    """Three books (sea, city, garden); the sea book names a captain and uses `plasma` once. Returns (db_id, {title: source})."""
    folder = tmp_path / "themed"
    folder.mkdir()
    texts = {"sea": book("sea", SEA, extra=" Then Captain Stark said Captain Stark would sail, and Stark laughed."),
             "city": book("city", CITY), "garden": book("garden", GARDEN)}
    texts["sea"] += "\n\nThe lonely sailor lit a plasma lamp above the quiet harbour wave again and again slowly."
    paths = []
    for name, body in texts.items():
        p = folder / f"{name}.txt"
        p.write_bytes(body.encode())
        paths.append(str(p))
    r = client.post("/v2/sources/import", json={"paths": paths})
    assert r.status_code == 201, r.text
    sources = {s["title"]: s for s in r.json()["sources"]}
    r = client.post("/v2/databases", json={"title": "Themed", "model": "fake-embed", "chunking": {"mode": "paragraph"},
                                           "source_ids": [s["id"] for s in sources.values()]})
    assert r.status_code == 202, r.text
    assert wait_job(client, r.json()["job"]["id"])["status"] == "completed"
    return r.json()["database"]["id"], sources


def build_vocab(client, db_id):
    r = client.post(f"/v2/databases/{db_id}/theme-vocabulary")
    assert r.status_code == 202, r.text
    job = wait_job(client, r.json()["job"]["id"])
    assert job["status"] == "completed", job
    return job


SEA_THEME = {"phrases": SEA_PHRASES}


def words(client, db_id, **body):
    body.setdefault("theme", SEA_THEME)
    r = client.post(f"/v2/databases/{db_id}/theme-words", json=body)
    assert r.status_code == 200, r.text
    return r.json()


def names_of(lst):
    return [w["word"] for w in lst["words"]]


# ----------------------------------------------------------------------------------------------- theme and scoring
def test_spec_is_normalised_and_needs_an_anchor():
    spec = themes_mod.parse_spec({"phrases": ["  sea   wave ", "Sea wave", ""], "contrast": {"mode": "phrases", "phrases": ["tea"]}})
    assert spec["phrases"] == ["sea wave"] and spec["contrast"] == {"mode": "phrases", "phrases": ["tea"]}
    assert themes_mod.parse_spec({"search": {"text": "sea"}})["search"]["top"] == themes_mod.DEFAULT_TOP_PASSAGES
    for bad in ({}, {"phrases": []}, {"phrases": "sea"}, {"phrases": ["a"] * 41}, {"search": {"text": " "}},
                {"phrases": ["a"], "contrast": {"mode": "phrases"}}, {"phrases": ["a"], "contrast": {"mode": "x"}},
                {"phrases": ["a"], "unknown": 1}, {"search": {"text": "a", "top": 5}}):
        with pytest.raises(Exception) as e:
            themes_mod.parse_spec(bad)
        assert getattr(e.value, "code", "") in ("invalid_theme", "theme_needs_anchor", "invalid_request"), bad


def test_direction_is_anchor_minus_contrast_and_scores_are_linear():
    a, c = np.array([1.0, 0, 0]), np.array([0, 1.0, 0])
    d = themes_mod.Direction.from_vectors(a, c)
    x = np.array([[1.0, 0, 0], [0, 1.0, 0], [0.6, 0.8, 0]])
    assert np.allclose(d.score(x), [1.0, -1.0, -0.2])
    assert np.allclose(themes_mod.Direction.from_vectors(a).score(x), [1.0, 0.0, 0.6])
    # a contrast cancels the "hub" that is close to both: a word equally near anchor and contrast scores zero
    assert abs(float(d.score(np.array([[0.7071, 0.7071, 0]]))[0])) < 1e-3


def test_anchor_parts_resample_and_combine():
    phr = np.eye(4)[:3]
    pas = np.eye(4)[3:]
    parts = themes_mod.AnchorParts(phr, pas)
    assert parts.items == 4
    full = parts.anchor()
    assert abs(np.linalg.norm(full) - 1) < 1e-9
    only = parts.anchor(phrase_idx=np.array([0]), passage_idx=np.array([0]))
    assert np.allclose(only, themes_mod.unit(np.array([1, 0, 0, 1.0])))


def test_licence_and_front_matter_detector():
    licence = ("This eBook is for the use of anyone anywhere under the terms of the Project Gutenberg License included "
               "with this eBook. You may copy it, give it away or re-use it. Redistribution is subject to the trademark license.")
    story = "The captain read the license aloud to the crew, and the sea was calm as the ship left the harbour."
    assert themes_mod.licence_like(licence)
    assert not themes_mod.licence_like(story)
    texts = ["Title: A Book Release Date: 2001 Project Gutenberg", story + " " + story, licence, story, story + " more"]
    mask, counts = themes_mod.excluded_rows(texts, ["s"] * 5, np.arange(5))
    assert mask[0] and mask[2] and not mask[1] and not mask[3]
    assert sum(counts.values()) == int(mask.sum())


# ----------------------------------------------------------------------------------------------- the vocabulary cache
def test_vocabulary_build_rebuild_and_cache_file(client, service, lib, tmp_path):
    db_id, sources = lib
    st = client.get(f"/v2/databases/{db_id}/theme-vocabulary").json()
    assert st["status"] == "none" and st["estimated_words"] > 0 and st["estimated_seconds"] >= 1
    job = build_vocab(client, db_id)
    assert job["result"]["words"] > 40 and job["result"]["embedded"] == job["result"]["words"] and job["result"]["reused"] == 0
    st = client.get(f"/v2/databases/{db_id}/theme-vocabulary").json()
    assert st["status"] == "ready" and st["words"] == job["result"]["words"] and st["bytes"] > 0
    stored = service.themes.store.load(db_id)
    assert stored is not None and stored[2].dtype == np.float16 and stored[2].shape == (st["words"], 48)
    assert "sea" in stored[1] and "wave" in stored[1]
    # the same build again reuses every vector
    again = build_vocab(client, db_id)
    assert again["result"]["embedded"] == 0 and again["result"]["reused"] == st["words"]
    # a changed database makes the cache stale; the rebuild embeds only the new words
    folder = tmp_path / "more"
    folder.mkdir()
    (folder / "moor.txt").write_bytes((book("moor", "heather moor gorse peat curlew".split(), paragraphs=6)).encode())
    new = client.post("/v2/sources/import", json={"paths": [str(folder / "moor.txt")]}).json()["sources"][0]
    r = client.post(f"/v2/databases/{db_id}/sources", json={"source_ids": [new["id"]]})
    assert wait_job(client, r.json()["job"]["id"])["status"] == "completed"
    assert client.get(f"/v2/databases/{db_id}/theme-vocabulary").json()["status"] == "stale"
    rebuilt = build_vocab(client, db_id)
    assert 0 < rebuilt["result"]["embedded"] < rebuilt["result"]["words"]
    assert rebuilt["result"]["reused"] > 0
    assert client.get(f"/v2/databases/{db_id}/theme-vocabulary").json()["status"] == "ready"


def test_the_estimate_is_the_count_the_preparation_then_finds(client, service, lib):
    """The panel's "about N words" counts words with the preparation's own rule, so it is the number that is then prepared."""
    db_id, _ = lib
    st = client.get(f"/v2/databases/{db_id}/theme-vocabulary").json()
    job = build_vocab(client, db_id)
    assert st["estimated_words"] == job["result"]["words"] > 40
    assert st["estimated_seconds"] == int(st["estimated_words"] * themes_mod.SECONDS_PER_WORD) + 1
    done = client.get(f"/v2/databases/{db_id}/theme-vocabulary").json()
    assert done["status"] == "ready" and done["estimated_words"] == done["words"]


def test_a_database_too_big_to_count_is_estimated_from_its_passages_and_the_time_is_a_real_measure(monkeypatch, client, service, lib):
    db_id, _ = lib
    monkeypatch.setattr(themes_mod, "EXACT_COUNT_MAX_PASSAGES", 1)
    st = client.get(f"/v2/databases/{db_id}/theme-vocabulary").json()
    assert st["estimated_words"] == themes_mod.estimated_words_from_passages(st["passages"]) > 0
    # the two real libraries the fit was made from
    assert abs(themes_mod.estimated_words_from_passages(17_944) - 26_761) < 400
    assert abs(themes_mod.estimated_words_from_passages(89_925) - 48_059) < 800
    assert themes_mod.estimated_words_from_passages(0) == 0
    # 26,761 words took 174 s with nomic-embed-text on Ollama
    assert 160 <= 26_761 * themes_mod.SECONDS_PER_WORD <= 190


def test_vocabulary_job_is_served_with_progress_and_can_run_once(client, service, lib):
    db_id, _ = lib
    r = client.post(f"/v2/databases/{db_id}/theme-vocabulary")
    job = r.json()["job"]
    assert job["id"].startswith("tjob_") and job["kind"] == "theme_vocabulary"
    final = wait_job(client, job["id"])
    assert final["status"] == "completed" and final["progress"]["stage"] == "complete"
    assert client.post("/v2/databases/nope/theme-vocabulary").status_code == 404


def test_model_change_is_refused_before_building(client, service, lib, embedder):
    db_id, _ = lib
    embedder.identity = "fake-embed@2"
    r = client.post(f"/v2/databases/{db_id}/theme-vocabulary")
    job = wait_job(client, r.json()["job"]["id"])
    assert job["status"] == "failed" and job["error"]["code"] == "model_identity_changed"
    assert client.get(f"/v2/databases/{db_id}/theme-vocabulary").json()["status"] in ("none", "failed")


# ----------------------------------------------------------------------------------------------- the three lists
def test_three_lists_find_the_theme_words(client, service, lib):
    db_id, _ = lib
    build_vocab(client, db_id)
    out = words(client, db_id)
    assert set(out["lists"]) == {"sounds_like", "used_where", "stands_out"}
    for key in out["lists"]:
        lst = out["lists"][key]
        assert lst["available"] and 0 < len(lst["words"]) <= tw.DEFAULT_LIMIT
        top = names_of(lst)[:8]
        assert len(set(top) & set(SEA)) >= 4, (key, top)
        w = lst["words"][0]
        assert {"word", "uses", "passages", "percentile", "score", "name", "once", "steady"} <= set(w)
        assert 0 <= w["percentile"] <= 100 and w["uses"] >= w["passages"] >= 1
    assert out["theme"]["contrast"]["mode"] == "default" and out["scope"]["kind"] == "library"
    assert out["top_passages"] and out["top_passages"][0]["rank"] == 1
    assert "stability" in out and out["vocabulary"]["status"] == "ready"
    r = client.post(f"/v2/databases/{db_id}/theme-words", json={"theme": SEA_THEME, "limit": 5})
    assert all(len(v["words"]) <= 5 for v in r.json()["lists"].values())


def test_sounds_like_needs_the_vocabulary_but_the_others_do_not(client, service, lib):
    db_id, _ = lib
    out = words(client, db_id)
    assert out["lists"]["sounds_like"]["available"] is False and "not been prepared" in out["lists"]["sounds_like"]["reason"]
    assert out["lists"]["used_where"]["words"] and out["lists"]["stands_out"]["words"]


def test_names_are_flagged_not_dropped_and_one_offs_sit_behind_a_switch(client, service, lib):
    db_id, _ = lib
    build_vocab(client, db_id)
    big = words(client, db_id, limit=100, hide_names=False)
    names = {w["word"]: w for lst in big["lists"].values() for w in lst["words"] if w["name"]}
    assert not names or all(w["name"] for w in names.values())
    allw = words(client, db_id, limit=100, include_once=True)["lists"]["sounds_like"]["words"]
    default = words(client, db_id, limit=100)["lists"]["sounds_like"]["words"]
    assert not any(w["once"] for w in default)
    assert any(w["once"] for w in allw) and "plasma" in [w["word"] for w in allw]
    hidden = words(client, db_id, limit=100, hide_names=True)
    assert not any(w["name"] for lst in hidden["lists"].values() for w in lst["words"])
    # the name itself is in the library as a flagged word, not removed from the corpus
    prep = service.themes.prepared(db_id)
    t = prep.term_pos["stark"]
    assert prep.proper[t] and prep.total[t] >= 2


def test_licence_passages_are_left_out_of_every_list(client, service, lib):
    db_id, sources = lib
    licence = ("This eBook is for the use of anyone anywhere under the terms of the Project Gutenberg License. etext copyright "
               "royalty redistribution trademark donations volunteers electronic work.")
    sid = sources["garden"]["id"]
    row = service.db.one("SELECT id FROM chunk WHERE db_id=? AND source_id=? ORDER BY seq LIMIT 1 OFFSET 5", (db_id, sid))
    service.db.run("UPDATE chunk SET text=? WHERE id=?", (licence, row["id"]))
    build_vocab(client, db_id)
    prep = service.themes.prepared(db_id)
    assert prep.excluded.sum() >= 1 and "etext" not in prep.term_pos and "royalty" not in prep.term_pos
    out = words(client, db_id, theme={"phrases": ["etext copyright royalty", "project gutenberg license", "redistribution trademark"]})
    assert out["licence"]["passages_left_out"] >= 1
    for lst in out["lists"].values():
        assert "etext" not in names_of(lst) and "royalty" not in names_of(lst)
    assert row["id"] not in {p["chunk_id"] for p in out["top_passages"]}
    vocab = service.themes.store.load(db_id)
    assert "etext" not in vocab[1]


def test_anchor_from_search_and_from_passages(client, service, lib):
    db_id, sources = lib
    build_vocab(client, db_id)
    out = words(client, db_id, theme={"search": {"text": "sea wave harbour", "top": 20}})
    assert out["theme"]["search"]["passages"] == 20 and out["theme"]["phrases"] == []
    assert len(set(names_of(out["lists"]["sounds_like"])[:15]) & set(SEA)) >= 3
    ids = [p["chunk_id"] for p in words(client, db_id)["top_passages"][:5]]
    out2 = words(client, db_id, theme={"passage_ids": ids})
    assert out2["theme"]["passages"] == 5
    both = words(client, db_id, theme={"phrases": SEA_PHRASES, "search": {"text": "sea", "top": 30}})
    assert both["theme"]["anchor_items"] == len(SEA_PHRASES) + 30
    r = client.post(f"/v2/databases/{db_id}/theme-words", json={"theme": {"passage_ids": ["nope"]}})
    assert r.status_code == 422 and r.json()["error"]["code"] == "unknown_passage"
    assert client.post(f"/v2/databases/{db_id}/theme-words", json={"theme": {}}).status_code == 422
    assert client.post(f"/v2/databases/{db_id}/theme-words", json={}).status_code == 422


def test_contrast_choices(client, service, lib):
    db_id, _ = lib
    base = SEA_THEME
    for contrast in ({"mode": "none"}, {"mode": "library"}, {"mode": "phrases", "phrases": ["neon city fog taxi"]}):
        out = words(client, db_id, theme={**base, "contrast": contrast})
        assert out["theme"]["contrast"]["mode"] == contrast["mode"]
        assert out["lists"]["used_where"]["words"]
    rt_none = service.themes.resolve(db_id, {**base, "contrast": {"mode": "none"}})
    rt_def = service.themes.resolve(db_id, base)
    assert rt_none.contrast is None and rt_def.contrast is not None
    assert not np.allclose(rt_none.direction.vector, rt_def.direction.vector)
    # the contrast removes closeness to plain writing: the city book scores lower under a city contrast
    rt_city = service.themes.resolve(db_id, {**base, "contrast": {"mode": "phrases", "phrases": ["neon city fog taxi tower"]}})
    P = service.embedding.index(db_id).matrix
    assert float((P @ rt_city.direction.vector).min()) < float((P @ rt_none.direction.vector).min())


def test_stability_marks(client, service, lib):
    db_id, _ = lib
    build_vocab(client, db_id)
    single = words(client, db_id, theme={"phrases": ["sea"]})
    assert single["stability"]["label"] == "wobbly" and "single phrase" in single["stability"]["note"]
    many = words(client, db_id)
    st = many["stability"]
    assert st["label"] in ("steady", "fairly steady", "wobbly") and 0 <= st["agreement"] <= 1 and st["draws"] > 0
    marks = [w["steady"] for w in many["lists"]["sounds_like"]["words"]]
    assert all(isinstance(m, bool) for m in marks)
    assert any(marks), "the strongest sea words stay in the top 50 whichever phrases are used"
    off = words(client, db_id, stability=False)
    assert off["stability"] is None and all(w["steady"] is None for w in off["lists"]["sounds_like"]["words"])


# ----------------------------------------------------------------------------------------------- book scope
def test_book_scope_lists_the_books_words_and_flags_a_weak_match(client, service, lib):
    db_id, sources = lib
    build_vocab(client, db_id)
    sea = words(client, db_id, source_id=sources["sea"]["id"], include_once=True, limit=60)
    assert sea["scope"]["kind"] == "book" and sea["scope"]["title"] == "sea"
    best = sea["best_in_book"]["words"]
    assert best and all(w["passages"] >= 1 for w in best)
    assert {w["word"] for w in best} <= set(prep_words(service, db_id, sources["sea"]["id"]))
    assert len(set(names_of(sea["best_in_book"])[:10]) & set(SEA)) >= 3
    assert sea["weak"] is not None and sea["weak"]["weak"] is False
    garden = words(client, db_id, source_id=sources["garden"]["id"])
    assert garden["weak"]["weak"] is True and garden["weak"]["relative"] < tw.WEAK_RELATIVE and "little of the theme" in garden["weak"]["reason"]
    assert garden["weak"]["rank"] > sea["weak"]["rank"]
    bad = client.post(f"/v2/databases/{db_id}/theme-words", json={"theme": SEA_THEME, "source_id": "src_nope"})
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "unknown_source"


def prep_words(service, db_id, source_id):
    prep = service.themes.prepared(db_id)
    b = prep.books.index(source_id)
    rows = np.flatnonzero(prep.src_idx == b)
    cols = np.asarray(prep.corpus.binary[rows].sum(axis=0)).ravel()
    return [prep.corpus.surface[t] for t in np.flatnonzero(cols > 0)]


def test_context_scores_set_the_books_own_average_aside():
    # two books; the second is closer to the theme overall, but within each book passage 0 is the on-theme one
    from scipy import sparse
    binary = sparse.csr_matrix(np.array([[1, 0], [0, 1], [1, 0], [0, 1]], dtype=np.float32))
    c = np.array([0.9, 0.5, 0.3, 0.1])
    src = np.array([0, 0, 1, 1])
    ok = np.ones(4, dtype=bool)
    lift = c - tw.book_means(c, src, ok, 2)[src]
    assert np.allclose(lift, [0.2, -0.2, 0.1, -0.1])
    s = tw.context_scores(binary, lift, np.array([2.0, 2.0]), 0.0, k=0.0)
    assert s[0] > 0 > s[1]


# ----------------------------------------------------------------------------------------------- click-through, books, leave-one-out
def test_a_words_passages_best_first(client, service, lib):
    db_id, sources = lib
    r = client.post(f"/v2/databases/{db_id}/theme-words/passages", json={"theme": SEA_THEME, "word": "Waves", "limit": 3})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["word"] == "wave" and out["total"] >= 3 and len(out["passages"]) == 3
    lifts = [p["lift"] for p in out["passages"]]
    assert lifts == sorted(lifts, reverse=True)
    assert all("wave" in p["text"].lower() for p in out["passages"])
    scoped = client.post(f"/v2/databases/{db_id}/theme-words/passages",
                         json={"theme": SEA_THEME, "word": "wave", "source_id": sources["sea"]["id"]}).json()
    assert {p["source_id"] for p in scoped["passages"]} == {sources["sea"]["id"]}
    miss = client.post(f"/v2/databases/{db_id}/theme-words/passages", json={"theme": SEA_THEME, "word": "zebra"})
    assert miss.status_code == 404 and miss.json()["error"]["code"] == "word_not_found"
    assert client.post(f"/v2/databases/{db_id}/theme-words/passages", json={"theme": SEA_THEME}).status_code == 422


def test_leave_one_out_ranks_the_words_that_hold_a_passage_to_the_theme(client, service, lib, embedder):
    db_id, _ = lib
    top = words(client, db_id)["top_passages"][0]
    before = embedder.document_calls
    r = client.post(f"/v2/databases/{db_id}/theme-words/leave-one-out", json={"theme": SEA_THEME, "chunk_id": top["chunk_id"]})
    assert r.status_code == 200, r.text
    out = r.json()
    assert embedder.document_calls - before >= 1
    ws = out["words"]
    assert ws and ws == sorted(ws, key=lambda e: (-e["drop"], e["word"]))
    assert {"word", "drop", "count", "spans", "name", "clear"} <= set(ws[0])
    assert len({w["word"] for w in ws[:5]} & set(SEA)) >= 3, ws[:5]
    assert all(out["text"][a:b].lower().startswith(w["word"][:3]) for w in ws[:3] for a, b in w["spans"][:1])
    assert out["noise"]["words"] >= 3 and out["noise"]["sd"] >= 0 and 0 <= out["percentile"] <= 100
    assert any(w["clear"] for w in ws), "a sea passage has words clearly above the noise floor"
    assert client.post(f"/v2/databases/{db_id}/theme-words/leave-one-out", json={"theme": SEA_THEME, "chunk_id": "x"}).status_code == 422


def test_leave_one_out_flags_names_and_refuses_very_long_passages(client, service, lib):
    db_id, sources = lib
    prep = service.themes.prepared(db_id)
    i = next(i for i, t in enumerate(prep.texts) if "Stark" in t)
    out = client.post(f"/v2/databases/{db_id}/theme-words/leave-one-out", json={"theme": SEA_THEME, "chunk_id": prep.index.chunk_ids[i]}).json()
    stark = [w for w in out["words"] if w["word"] == "stark"]
    assert stark and stark[0]["name"] is True and stark[0]["clear"] is False
    service.db.run("UPDATE chunk SET text=? WHERE id=?", (" ".join(["wave"] * 400), prep.index.chunk_ids[0]))
    r = client.post(f"/v2/databases/{db_id}/theme-words/leave-one-out", json={"theme": SEA_THEME, "chunk_id": prep.index.chunk_ids[0]})
    assert r.status_code == 422 and r.json()["error"]["code"] == "passage_too_long"


def test_same_word_in_different_books(client, service, lib):
    db_id, sources = lib
    # `again` is in the sea book and the garden book; make it appear in a sea passage and in garden ones
    r = client.post(f"/v2/databases/{db_id}/theme-words/books", json={"theme": SEA_THEME, "word": "quiet", "min_passages": 2})
    assert r.status_code == 200, r.text
    out = r.json()
    assert {b["source_title"] for b in out["books"]} >= {"sea", "city", "garden"} or len(out["books"]) >= 2
    lifts = [b["lift"] for b in out["books"]]
    assert lifts == sorted(lifts, reverse=True)
    sea_lift = next(b for b in out["books"] if b["source_title"] == "sea")
    garden_lift = next(b for b in out["books"] if b["source_title"] == "garden")
    assert sea_lift["lift"] > garden_lift["lift"]
    assert sea_lift["passages"] >= 2 and "text" in sea_lift["best"] and out["noise"] == tw.LIFT_NOISE
    few = client.post(f"/v2/databases/{db_id}/theme-words/books", json={"theme": SEA_THEME, "word": "quiet", "min_passages": 50}).json()
    assert few["books"] == [] and few["skipped_books"] >= 2
    assert client.post(f"/v2/databases/{db_id}/theme-words/books", json={"theme": SEA_THEME, "word": "zebra"}).status_code == 404


# ----------------------------------------------------------------------------------------------- words on the axis
def test_axis_words_are_placed_by_score_with_a_few_per_part_of_the_line(client, service, lib):
    db_id, sources = lib
    r = client.post(f"/v2/databases/{db_id}/theme-words/axis", json={"negative": "garden rose flower", "positive": "sea wave harbour"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "vocabulary_missing"
    build_vocab(client, db_id)
    out = client.post(f"/v2/databases/{db_id}/theme-words/axis",
                      json={"negative": "garden rose flower bee", "positive": "sea wave harbour gull", "bins": 6, "per_bin": 2}).json()
    ws = out["words"]
    assert ws and [w["value"] for w in ws] == sorted(w["value"] for w in ws)
    assert out["lo"] < out["hi"]
    per_bin: dict[int, int] = {}
    for w in ws:
        per_bin[w["bin"]] = per_bin.get(w["bin"], 0) + 1
    assert max(per_bin.values()) <= 2 and len(ws) <= 12
    value = {w["word"]: w["value"] for w in ws}
    low = [v for k, v in value.items() if k in GARDEN]
    high = [v for k, v in value.items() if k in SEA]
    assert low and high and max(low) < min(high), value
    book = client.post(f"/v2/databases/{db_id}/theme-words/axis",
                       json={"negative": "garden rose", "positive": "sea wave", "source_id": sources["city"]["id"]}).json()
    assert book["scope"]["kind"] == "book" and {w["word"] for w in book["words"]} <= set(prep_words(service, db_id, sources["city"]["id"]))
    bad = client.post(f"/v2/databases/{db_id}/theme-words/axis", json={"negative": "same", "positive": "same"})
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "undefined_query"


# ----------------------------------------------------------------------------------------------- helpers for 3B and 3C
def test_word_scores_for_any_words(client, service, lib):
    db_id, _ = lib
    build_vocab(client, db_id)
    rt = service.themes.resolve(db_id, SEA_THEME)
    scores = service.themes.word_scores(db_id, rt, ["wave", "garden", "zeppelin"])
    assert set(scores) == {"wave", "garden", "zeppelin"}          # an unknown word is embedded now, not dropped
    assert scores["wave"] > scores["garden"]


# ----------------------------------------------------------------------------------------------- saved themes
def test_saved_themes_are_per_database_and_reusable(client, service, lib):
    db_id, sources = lib
    r = client.post(f"/v2/databases/{db_id}/themes", json={"name": "Sea", "spec": SEA_THEME})
    assert r.status_code == 201, r.text
    theme = r.json()["theme"]
    assert theme["id"].startswith("thm_") and theme["spec"]["contrast"] == {"mode": "default", "phrases": []}
    assert client.get(f"/v2/databases/{db_id}/themes").json()["themes"][0]["id"] == theme["id"]
    dupe = client.post(f"/v2/databases/{db_id}/themes", json={"name": "sea", "spec": SEA_THEME})
    assert dupe.status_code == 409 and dupe.json()["error"]["code"] == "theme_name_taken"
    assert client.post(f"/v2/databases/{db_id}/themes", json={"name": "Bad", "spec": {}}).status_code == 422
    via_id = client.post(f"/v2/databases/{db_id}/theme-words", json={"theme_id": theme["id"]}).json()
    assert via_id["theme_id"] == theme["id"] and via_id["lists"]["used_where"]["words"] == words(client, db_id)["lists"]["used_where"]["words"]
    p = client.patch(f"/v2/themes/{theme['id']}", json={"name": "Salt water", "spec": {"phrases": ["sea", "ship"]}}).json()["theme"]
    assert p["name"] == "Salt water" and p["spec"]["phrases"] == ["sea", "ship"] and p["updated_at"] >= theme["updated_at"]
    assert client.patch("/v2/themes/thm_nope", json={"name": "x"}).status_code == 404
    # a theme of one database is not usable in another
    other = tmp_other_db(client, service, sources)
    wrong = client.post(f"/v2/databases/{other}/theme-words", json={"theme_id": theme["id"]})
    assert wrong.status_code == 422 and wrong.json()["error"]["code"] == "invalid_theme"
    assert client.delete(f"/v2/themes/{theme['id']}").json() == {"id": theme["id"], "deleted": True}
    assert client.get(f"/v2/databases/{db_id}/themes").json()["themes"] == []
    assert client.delete(f"/v2/themes/{theme['id']}").status_code == 404


def tmp_other_db(client, service, sources):
    r = client.post("/v2/databases", json={"title": "Other", "model": "fake-embed", "chunking": {"mode": "paragraph"},
                                           "source_ids": [sources["city"]["id"]]})
    assert wait_job(client, r.json()["job"]["id"])["status"] == "completed"
    return r.json()["database"]["id"]


def test_deleting_a_database_for_good_removes_its_themes(client, service, lib):
    db_id, _ = lib
    client.post(f"/v2/databases/{db_id}/themes", json={"name": "Sea", "spec": SEA_THEME})
    assert service.db.one("SELECT COUNT(*) AS n FROM theme")["n"] == 1
    assert client.delete(f"/v2/databases/{db_id}").status_code == 200           # to the Trash: the themes wait with it
    assert service.db.one("SELECT COUNT(*) AS n FROM theme")["n"] == 1
    assert client.delete(f"/v2/trash/db/{db_id}").status_code == 200            # emptied: gone for good
    assert service.db.one("SELECT COUNT(*) AS n FROM theme")["n"] == 0


# ----------------------------------------------------------------------------------------------- archives
def test_saved_themes_travel_in_a_project_archive(client, service, lib, tmp_path, extractor):
    db_id, sources = lib
    ids = [p["chunk_id"] for p in words(client, db_id)["top_passages"][:3]]
    client.post(f"/v2/databases/{db_id}/themes", json={"name": "Sea", "spec": SEA_THEME})
    client.post(f"/v2/databases/{db_id}/themes", json={"name": "By example", "spec": {"passage_ids": ids, "contrast": {"mode": "none"}}})
    project = client.post("/v2/projects", json={"name": "Themed project"}).json()["project"]
    assert client.post(f"/v2/projects/{project['id']}/items", json={"item_kind": "db", "item_id": db_id}).status_code in (200, 201)
    target = tmp_path / "out" / "themed.speculate"
    target.parent.mkdir()
    export(client, project["id"], target)
    svc_b = SpeculateService(tmp_path / "data-b", embedders={"fake-embed": FakeEmbedder()}, extractor=extractor)
    try:
        client_b = make_client(tmp_path, svc_b)
        job = do_import(client_b, target)
        assert job["status"] == "completed", job
        db_b = svc_b.db.one("SELECT id FROM embedding_db").__getitem__("id")
        themes = client_b.get(f"/v2/databases/{db_b}/themes").json()["themes"]
        assert sorted(t["name"] for t in themes) == ["By example", "Sea"]
        sea = next(t for t in themes if t["name"] == "Sea")
        assert sea["spec"]["phrases"] == SEA_PHRASES and sea["id"] != next(t["id"] for t in client.get(f"/v2/databases/{db_id}/themes").json()["themes"] if t["name"] == "Sea")
        ex = next(t for t in themes if t["name"] == "By example")
        assert ex["spec"]["passage_ids"] and set(ex["spec"]["passage_ids"]) <= {r["id"] for r in svc_b.db.all("SELECT id FROM chunk")}
        # and a theme imported again is not duplicated
        job2 = do_import(client_b, target)
        assert job2["status"] == "completed"
        assert len(client_b.get(f"/v2/databases/{db_b}/themes").json()["themes"]) == 2
        # the imported theme works on the imported database (the word list is a cache and is rebuilt there)
        out = client_b.post(f"/v2/databases/{db_b}/theme-words", json={"theme_id": sea["id"]})
        assert out.status_code == 200 and out.json()["lists"]["used_where"]["words"]
    finally:
        svc_b.close()


# ----------------------------------------------------------------------------------------------- migration
def test_migration_12_adds_the_theme_table_and_keeps_old_data(tmp_path):
    assert LATEST_VERSION >= 12
    conn = sqlite3.connect(tmp_path / "m.sqlite", isolation_level=None)
    conn.row_factory = sqlite3.Row
    assert migrate(conn, upto=11) == 11
    assert conn.execute("SELECT 1 FROM sqlite_master WHERE name='theme'").fetchone() is None
    conn.execute("INSERT INTO embedding_db(id,title,description,tags,kind,model,model_digest,chunking,dimension,pinned,sort_order,created_at)"
                 " VALUES('edb_1','Old','','[]','sources','fake-embed','d','{}',48,0,0,'2020-01-01')")
    assert migrate(conn) == LATEST_VERSION
    cols = [r["name"] for r in conn.execute("PRAGMA table_info(theme)")]
    assert cols == ["id", "db_id", "name", "spec", "created_at", "updated_at"]
    assert conn.execute("SELECT title FROM embedding_db").fetchone()["title"] == "Old"
    conn.execute("INSERT INTO theme VALUES('thm_1','edb_1','Sea','{}','a','a')")
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("INSERT INTO theme VALUES('thm_2','edb_1','SEA','{}','a','a')")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("DELETE FROM embedding_db WHERE id='edb_1'")
    assert conn.execute("SELECT COUNT(*) AS n FROM theme").fetchone()["n"] == 0
    conn.close()


def test_small_databases_ask_for_fewer_passages_per_word():
    assert tw.min_passages(90_000) == tw.LIBRARY_MIN_PASSAGES == 3
    assert tw.min_passages(500) == 3 and tw.min_passages(200) == 2 and tw.min_passages(59) == 1


def test_a_book_is_only_called_weak_when_there_are_enough_books_to_compare_with(client, service, lib, monkeypatch):
    db_id, sources = lib
    build_vocab(client, db_id)
    assert words(client, db_id, source_id=sources["garden"]["id"])["weak"]["weak"] is True
    monkeypatch.setattr(tw, "MIN_BOOKS_FOR_WEAK", 4)               # the fixture has three books
    out = words(client, db_id, source_id=sources["garden"]["id"])
    assert out["weak"]["weak"] is False and out["weak"]["reason"] == "" and out["weak"]["relative"] < tw.WEAK_RELATIVE


def test_calibration_helpers_rescale_without_reordering_and_a_contrast_removes_hubs():
    raw = np.array([0.2, 0.9, 0.5, 0.7])
    mask = np.ones(4, dtype=bool)
    z = tw.zscores(raw, mask)
    assert list(np.argsort(-z)) == list(np.argsort(-raw))               # a z-score or a percentile does not change the order
    ref = np.sort(raw)
    pct = [tw.percentile_in(ref, v) for v in raw]
    assert list(np.argsort(-np.array(pct))) == list(np.argsort(-raw)) and pct[1] == 100.0 and pct[0] == 25.0
    # a "hub" word close to the anchor and just as close to the contrast: raw closeness ranks it first, the contrast does not
    anchor, contrast = np.array([1.0, 0, 0]), np.array([0, 1.0, 0])
    words_ = np.array([[0.8, 0.0, 0.6], [0.7, 0.7, 0.1], [0.5, 0.0, 0.8]])      # on-theme, hub, unrelated
    assert int(np.argmax(words_ @ anchor)) == 0
    assert int(np.argmax(words_ @ (anchor - contrast))) == 0
    assert (words_ @ anchor)[1] > (words_ @ anchor)[2] and (words_ @ (anchor - contrast))[1] < (words_ @ (anchor - contrast))[2]
    assert list(tw.top_indices(np.array([3.0, 5.0, 4.0, 5.0]), np.array([True, True, True, False]), 2)) == [1, 2]
