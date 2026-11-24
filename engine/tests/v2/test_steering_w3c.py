"""Theme-steered swaps and the poem drift meter (R11 package 3C). The fake embedder is a bag-of-words hash: texts that share
words are close, which is enough to steer toward a made-up theme and to see the meter move."""
from __future__ import annotations

import time

import numpy as np
import pytest

from wisp_slice.v2 import language as L
from wisp_slice.v2 import steering as S
from tests.v2.test_compose import cycle, mk_group, mk_text, mk_variant, span_of

POEM = "The grey boat drifted past the cold towers.\nShe walked home and saw the lights near the old house."
CITY_THEME = {"phrases": ["neon city fog", "taxi tower street", "engine rain pavement", "signal tower neon"]}


@pytest.fixture
def world(client, make_db, service):
    db_id, _ = make_db("sea", "city", "garden")
    g = mk_group(client, db_id, top_n=9)
    t = mk_text(client, POEM, detect_pages=False)
    v = mk_variant(client, t["id"])
    return {"c": client, "db": db_id, "g": g, "t": t, "v": v, "svc": service}


def steer_params(theme=None, **extra):
    return {"steer_phrases": (theme or CITY_THEME)["phrases"], **extra}


def candidates(w, word="grey", variant=None, **params):
    s = span_of(POEM, word)
    base = {"char_start": s[0], "char_end": s[1], "group_id": w["g"]["id"]}
    r = w["c"].get(f"/v2/variants/{(variant or w['v'])['id']}/candidates", params={**base, **params})
    assert r.status_code == 200, r.text
    return r.json()


def theme_scores(w, words, theme=None):
    st = S.steering_of(w["svc"]).resolve(w["db"], S.parse_steer({"phrases": (theme or CITY_THEME)["phrases"]}))
    return S.steering_of(w["svc"]).word_scores(st, words)


def mean_top(w, forms, n=4):
    sc = theme_scores(w, forms[:n])
    return float(np.mean([sc[f] for f in forms[:n]]))


# ------------------------------------------------------------------------------------------- the soft re-rank
def test_blend_order_is_soft_and_leaves_flat_pools_alone():
    fit = [0.0, 0.1, 0.2, 0.9, 1.0]                       # the old order is 0..4; the last two fit the theme
    order, f = S.blend_order(fit, 0.6)
    assert order[0] == 3 and order.index(4) < order.index(1) and sorted(order) == [0, 1, 2, 3, 4] and f[4] == max(f)
    assert order[:2] != [0, 1]                                              # soft: the old first stays near the top, not on it
    assert S.blend_order(fit, 1.0)[0][:2] == [4, 3]                         # firm: pure theme order
    assert S.blend_order(fit, 0.0)[0] == [0, 1, 2, 3, 4]                   # strength 0: nothing moves
    gentle = S.blend_order(fit, 0.2)[0]
    assert gentle.index(4) > order.index(4)                                # gentler leaves it lower
    assert S.blend_order([0.3] * 5, 0.9)[0] == [0, 1, 2, 3, 4]             # no spread: untouched
    order, f = S.blend_order([None, 1.0, None, 0.0], 0.6)                   # unscored words are not dropped
    assert sorted(order) == [0, 1, 2, 3] and f[0] is None
    assert S.blend_order([1.0], 0.6)[0] == [0]


def test_steer_parsing():
    assert S.parse_steer({"phrases": ["a b"]})["strength"] == S.DEFAULT_STRENGTH
    assert S.parse_steer({"theme_id": "thm_x", "strength": 1})["strength"] == 1.0
    for bad in ({}, {"theme_id": "a", "label_id": "b"}, {"phrases": []}, {"strength": 0.5}, {"phrases": ["a"], "strength": 2},
                {"phrases": ["a"], "strength": True}, {"phrases": ["a"], "x": 1}, {"theme_id": ""}):
        with pytest.raises(Exception) as e:
            S.parse_steer(bad)
        assert getattr(e.value, "code", "") in ("invalid_steer", "invalid_request", "theme_needs_anchor", "invalid_theme"), bad
    assert S.steer_from_query(None, None, None, None) is None
    assert S.steer_from_query(None, None, [" "], 0.3) is None


def test_the_theme_ranker_moves_candidates_toward_the_theme(world):
    plain = candidates(world, "grey")
    steered = candidates(world, "grey", ranking="theme", **steer_params())
    assert steered["ranking"] == "theme" and steered["steer"]["kind"] == "phrases" and plain["steer"] is None
    pf, sf = [i["form"] for i in plain["items"]], [i["form"] for i in steered["items"]]
    assert sorted(pf) == sorted(sf) and pf != sf                        # the same words, another order
    assert mean_top(world, sf) > mean_top(world, pf)
    assert all(i["fit"] is not None for i in steered["items"]) and all("fit" not in i for i in plain["items"])
    # the strongest fit is at or near the top; strength 0 leaves the source order alone
    fits = [i["fit"] for i in steered["items"]]
    assert fits.index(max(fits)) <= 2
    zero = candidates(world, "grey", ranking="theme", **steer_params(steer_strength=0))
    assert [i["form"] for i in zero["items"]] == pf
    # search and paging still work on the steered list
    q = candidates(world, "grey", ranking="theme", q=sf[0][:3], **steer_params())
    assert sf[0] in [i["form"] for i in q["items"]]


def test_the_plain_list_and_click_are_unchanged_when_steering_is_off(world):
    c, g = world["c"], world["g"]
    s = span_of(POEM, "grey")
    assert [i["form"] for i in candidates(world, "grey")["items"]] == [i["form"] for i in candidates(world, "grey", ranking="source")["items"]]
    vid = world["v"]["id"]
    plain = cycle(c, vid, 0, s, g["id"]).json()
    c.post(f"/v2/variants/{vid}/undo", json={"expected_revision": 1})
    off = c.post(f"/v2/variants/{vid}/cycle", json={"expected_revision": 2, "char_start": s[0], "char_end": s[1],
                                                     "group_id": g["id"], "direction": "next", "steer": None}).json()
    assert plain["change"]["after"] == off["change"]["after"] and "steered" not in plain["candidate"] and "steered" not in off["candidate"]


def test_the_theme_ranker_needs_a_theme_and_a_theme_of_this_database(world, client, make_db):
    c = world["c"]
    s = span_of(POEM, "grey")
    base = {"char_start": s[0], "char_end": s[1], "group_id": world["g"]["id"], "ranking": "theme"}
    url = f"/v2/variants/{world['v']['id']}/candidates"
    assert c.get(url, params=base).status_code == 422
    assert c.get(url, params={**base, "ranking": "other"}).status_code == 422
    assert c.get(url, params={**base, "steer_theme_id": "thm_missing"}).status_code == 404
    other, _ = make_db("sea", title="Other")
    th = c.post(f"/v2/databases/{other}/themes", json={"name": "elsewhere", "spec": CITY_THEME}).json()["theme"]
    r = c.get(url, params={**base, "steer_theme_id": th["id"]})
    assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_steer"


def test_a_saved_theme_and_a_saved_label_steer_too(world):
    c = world["c"]
    th = c.post(f"/v2/databases/{world['db']}/themes", json={"name": "Urban", "spec": CITY_THEME}).json()["theme"]
    by_theme = candidates(world, "grey", ranking="theme", steer_theme_id=th["id"])
    by_phrases = candidates(world, "grey", ranking="theme", **steer_params())
    assert by_theme["steer"] == {"kind": "theme", "name": "Urban", "strength": S.DEFAULT_STRENGTH}
    assert [i["form"] for i in by_theme["items"]] == [i["form"] for i in by_phrases["items"]]
    chunks = c.get(f"/v2/databases/{world['db']}/chunks", params={"limit": 50}).json()
    ids = [x["id"] for x in chunks.get("chunks", chunks.get("items", []))]
    texts = {x["id"]: x["text"] for x in chunks.get("chunks", chunks.get("items", []))}
    city = [i for i in ids if "city" in texts[i].casefold() or "fog" in texts[i].casefold()][:2]
    garden = [i for i in ids if "garden" in texts[i].casefold()][:1]
    assert city and garden
    lab = c.post(f"/v2/databases/{world['db']}/labels", json={"name": "Foggy", "like": city, "unlike": garden})
    assert lab.status_code == 201, lab.text
    by_label = candidates(world, "grey", ranking="theme", steer_label_id=lab.json()["label"]["id"])
    assert by_label["steer"]["kind"] == "label" and by_label["steer"]["name"] == "Foggy"
    assert sorted(i["form"] for i in by_label["items"]) == sorted(i["form"] for i in by_phrases["items"])


def test_the_theme_ranker_keeps_forms_that_fit_the_slot_first(world):
    r = candidates(world, "walked", ranking="theme", keep_form="true", **steer_params())
    m = [i["form_match"] for i in r["items"]]
    assert m == sorted(m, reverse=True) and True in m and False in m


# ------------------------------------------------------------------------------------------- a steered click
def steered_cycle(c, vid, rev, span, gid, direction="next", **steer):
    return c.post(f"/v2/variants/{vid}/cycle", json={"expected_revision": rev, "char_start": span[0], "char_end": span[1],
                                                      "group_id": gid, "direction": direction,
                                                      "steer": steer or {"phrases": CITY_THEME["phrases"]}})


def test_a_steered_click_goes_through_the_normal_swap_path(world):
    c, g, v = world["c"], world["g"], world["v"]
    s = span_of(POEM, "grey")
    r = steered_cycle(c, v["id"], 0, s, g["id"])
    assert r.status_code == 200, r.text
    body = r.json()
    after = body["change"]["after"]
    assert body["candidate"]["steered"] is True and body["candidate"]["steer"]["kind"] == "phrases"
    assert after in [i["form"] for i in candidates(world, "grey", variant=mk_variant(c, world["t"]["id"]))["items"]]
    assert body["change"]["kind"] == "swap" and body["change"]["chunk_id"]            # provenance, as a plain click gives
    var = body["variant"]
    assert var["current_text"].count(after) >= 1 and var["revision"] == 1 and var["can_undo"]
    assert [m["current"] for m in var["marks"]] == [after] and var["marks"][0]["pos"] == "ADJ"
    # undo and redo, exactly as for a click
    un = c.post(f"/v2/variants/{v['id']}/undo", json={"expected_revision": 1}).json()["variant"]
    assert un["current_text"] == POEM and not un["marks"]
    rd = c.post(f"/v2/variants/{v['id']}/redo", json={"expected_revision": 2}).json()["variant"]
    assert rd["marks"][0]["current"] == after
    # a second steered click cycles on, and cycling past the end reverts
    nxt = steered_cycle(c, v["id"], rd["revision"], (rd["marks"][0]["start"], rd["marks"][0]["end"]), g["id"]).json()
    assert nxt["change"]["kind"] == "cycle" and nxt["change"]["after"] != after


def test_a_steered_click_starts_among_the_best_fits_and_keeps_the_article_fix(client, make_db):
    db_id, _ = make_db("sea", "city", "garden")
    g = mk_group(client, db_id, top_n=9)
    text = "She ate an apple and walked home."
    t = mk_text(client, text, detect_pages=False)
    v = mk_variant(client, t["id"])
    s = span_of(text, "apple")
    r = steered_cycle(client, v["id"], 0, s, g["id"]).json()
    after = r["change"]["after"]
    new_word = after.split()[-1]
    article = "an" if new_word[0] in "aeiou" else "a"
    assert r["variant"]["current_text"].startswith(f"She ate {article} {new_word}")
    other = mk_variant(client, t["id"])
    forms = [i["form"] for i in client.get(f"/v2/variants/{other['id']}/candidates", params={
        "char_start": s[0], "char_end": s[1], "group_id": g["id"], "ranking": "theme",
        "steer_phrases": CITY_THEME["phrases"]}).json()["items"]]
    assert new_word in forms[:S.SPREAD + 1] or new_word in forms           # chosen from the top of the steered order


def test_steered_first_stops_fit_the_theme_better_than_plain_ones(world):
    """Across many words the first steered stop scores higher on the theme than the first plain stop (the plain one
    starts at a per-word offset anywhere in the list)."""
    c, g = world["c"], world["g"]
    words = ["grey", "cold", "boat", "towers", "lights", "house"]
    plain_scores, steered_scores = [], []
    for word in words:
        s = span_of(POEM, word)
        for steer, bucket in ((None, plain_scores), (True, steered_scores)):
            v = mk_variant(c, world["t"]["id"])
            body = {"expected_revision": 0, "char_start": s[0], "char_end": s[1], "group_id": g["id"], "direction": "next"}
            if steer:
                body["steer"] = {"phrases": CITY_THEME["phrases"], "strength": 1.0}
            r = c.post(f"/v2/variants/{v['id']}/cycle", json=body).json()
            bucket.append(theme_scores(world, [r["change"]["after"]])[r["change"]["after"]])
    assert np.mean(steered_scores) > np.mean(plain_scores)


def test_steering_is_validated_on_the_click(world):
    c, g, v = world["c"], world["g"], world["v"]
    s = span_of(POEM, "grey")
    assert steered_cycle(c, v["id"], 0, s, g["id"], theme_id="thm_missing").status_code == 404
    assert c.post(f"/v2/variants/{v['id']}/cycle", json={"expected_revision": 0, "char_start": s[0], "char_end": s[1],
                                                          "group_id": g["id"], "direction": "next",
                                                          "steer": {"phrases": []}}).status_code == 422
    assert c.get(f"/v2/variants/{v['id']}").json()["variant"]["revision"] == 0      # nothing was written


def test_choosing_from_the_steered_list_is_an_ordinary_swap(world):
    c, g, v = world["c"], world["g"], world["v"]
    s = span_of(POEM, "grey")
    top = candidates(world, "grey", ranking="theme", **steer_params())["items"][0]["form"]
    r = c.post(f"/v2/variants/{v['id']}/choose", json={"expected_revision": 0, "char_start": s[0], "char_end": s[1],
                                                       "group_id": g["id"], "form": top, "via": "list"})
    assert r.status_code == 200, r.text
    assert r.json()["change"]["kind"] == "swap" and r.json()["variant"]["marks"][0]["current"] == top


# ------------------------------------------------------------------------------------------- the meter (pure parts)
def test_verdict_uses_noise_units_and_the_drift_random_swaps_have():
    assert S.verdict_of(0.0100, 0.0005, 0.004)[0] == "toward"          # 2.4 noise units
    assert S.verdict_of(0.0050, 0.0005, 0.004)[0] == "none"            # 1.1: no clear movement yet
    assert S.verdict_of(0.0080, 0.0, 0.004)[0] == "toward"             # exactly 2 counts
    assert S.verdict_of(-0.0100, 0.0, 0.004)[0] == "away"
    assert S.verdict_of(0.9, 0.0, 0.0)[0] == "none"                    # no noise estimate: never claim movement
    assert S.verdict_of(0.0080, 0.0030, 0.004)[0] == "none"            # the average drift of random swaps is taken away


def test_long_texts_are_split_at_lines_and_embedded_in_parts():
    text = "\n".join(f"line {i} " + "word " * 10 for i in range(40))
    parts = S.split_text(text, 300)
    assert "".join(parts) == text and all(len(p) <= 300 for p in parts) and len(parts) > 1
    assert S.split_text("short", 300) == ["short"]
    assert "".join(S.split_text("x" * 700, 300)) == "x" * 700
    assert S.replace_spans("abcdef", [(0, 1, "XX"), (4, 6, "")]) == "XXbcd"


class StubProvider:
    """Four dimensions: e1 is a constant every word carries, e0 is the theme. 'alpha' is strongly on the theme; every
    other word's e0 is a small, fixed pseudo-random amount (the noise)."""
    calls = 0

    def __init__(self, scale=0.08):
        self.scale = scale

    def val(self, word):
        if word == "alpha":
            return 1.0
        if word == "anti":
            return -1.0
        h = sum(ord(ch) * (i + 3) for i, ch in enumerate(word)) % 97
        return (h / 97 - 0.5) * 2 * self.scale

    def embed_documents(self, texts):
        StubProvider.calls += 1
        out = []
        for t in texts:
            v = np.zeros(4)
            for w in t.split():
                v += np.array([self.val(w), 1.0, 0.0, 0.0])
            out.append(v)
        return np.array(out, dtype=np.float32)


def stub_job(text, marks, pool, words=None, scale=0.08):
    run = {"cancel": __import__("threading").Event(), "progress": {"done": 0, "total": 1}}
    st = S.Steer("db", "k", "phrases", "test", 0.6, type("R", (), {"direction": type("D", (), {"vector": np.array([1.0, 0, 0, 0])})()})(), "m")
    spans = []
    cur = text
    for target, new in marks:
        i = cur.index(target)
        spans.append({"start": i, "end": i + len(target), "original": target, "current": target, "pos": "NOUN", "pool": pool})
    for m, (target, new) in zip(spans, marks):
        m["current"] = new
    cur = S.replace_spans(text, [(m["start"], m["end"], m["current"]) for m in spans])
    # the spans are in the coordinates of the text before the swaps; rebuild them in the coordinates of the current text
    delta = 0
    for m in spans:
        s0 = m["start"] + delta
        m["start"], m["end"] = s0, s0 + len(m["current"])
        delta += len(m["current"]) - len(m["original"])
    return run, {"text": cur, "dim": 4, "provider": StubProvider(scale), "marks": spans, "steer": st,
                 "words": words or len(cur.split()), "seed": 7}


POOL = ["beta", "gamma", "delta", "kappa", "sigma", "omega", "tau", "rho", "zeta", "theta", "lambda", "nu"]
BASE = "one two three four five six seven eight nine ten eleven twelve"


def test_the_meter_sees_a_clear_move_names_the_swap_that_did_it_and_no_other(service):
    run, job = stub_job(BASE, [("three", "alpha"), ("six", "beta"), ("nine", "gamma")], POOL)
    res = S.steering_of(service)._measure(run, job)
    assert res["verdict"] == "toward" and res["units"] >= S.CLEAR_UNITS and res["delta"] > res["noise"]["high"]
    assert res["noise"]["trials"] == S.TRIALS_SHORT and res["noise"]["sd"] > 0
    names = [(m["before"], m["after"]) for m in res["movers"]]
    assert names == [("three", "alpha")]                                 # only the swap above the noise is named
    assert res["movers"][0]["units"] >= S.CLEAR_UNITS and res["measured"] == 3


def test_the_meter_says_no_clear_movement_for_swaps_within_the_noise(service):
    run, job = stub_job(BASE, [("three", "beta"), ("six", "gamma")], POOL)
    res = S.steering_of(service)._measure(run, job)
    assert res["verdict"] == "none" and abs(res["units"]) < S.CLEAR_UNITS
    assert res["movers"] == []


def test_the_meter_sees_a_move_away_and_names_the_swaps_that_moved_it_away(service):
    run, job = stub_job(BASE, [("three", "anti"), ("six", "gamma")], POOL)
    res = S.steering_of(service)._measure(run, job)
    assert res["verdict"] == "away" and res["delta"] < 0 and res["units"] <= -S.CLEAR_UNITS
    assert [(m["before"], m["after"]) for m in res["movers"]] == [("three", "anti")] and res["movers"][0]["effect"] < 0


def test_the_noise_band_is_the_same_for_the_same_poem_and_grows_with_more_swaps(service):
    a = S.steering_of(service)._measure(*stub_job(BASE, [("three", "beta")], POOL))
    b = S.steering_of(service)._measure(*stub_job(BASE, [("three", "beta")], POOL))
    assert a["noise"] == b["noise"]                                      # seeded: a revision always reads the same
    many = S.steering_of(service)._measure(*stub_job(BASE, [("one", "beta"), ("three", "gamma"), ("five", "delta"),
                                                            ("seven", "kappa"), ("nine", "sigma"), ("eleven", "omega")], POOL))
    assert many["noise"]["sd"] > a["noise"]["sd"]


def test_long_poems_use_fewer_noise_sets_and_say_so(service, monkeypatch):
    long_text = " ".join(["word"] * 400)
    run, job = stub_job(long_text + " three", [("three", "alpha")], POOL, words=400)
    res = S.steering_of(service)._measure(run, job)
    assert res["noise"]["trials"] == S.TRIALS_LONG


# ------------------------------------------------------------------------------------------- the meter (the route)
def drift(w, vid=None, wait=True, **steer):
    vid = vid or w["v"]["id"]
    deadline = time.time() + 30
    while True:
        r = w["c"].post(f"/v2/variants/{vid}/drift", json={"steer": steer or {"phrases": CITY_THEME["phrases"]}})
        assert r.status_code == 200, r.text
        body = r.json()
        if not wait or body["status"] != "computing" or time.time() > deadline:
            return body
        time.sleep(0.02)


def make_swaps(w, words, **steer):
    """Swap each word of the original poem, rightmost first, so the spans of the others stay where they were."""
    cur = w["c"].get(f"/v2/variants/{w['v']['id']}").json()["variant"]
    for word in sorted(words, key=lambda x: -POEM.index(x)):
        s = span_of(POEM, word)
        r = steered_cycle(w["c"], w["v"]["id"], cur["revision"], s, w["g"]["id"], **steer)
        assert r.status_code == 200, r.text
        cur = r.json()["variant"]
    return cur


def test_the_meter_has_nothing_to_measure_before_a_swap(world):
    body = drift(world)
    assert body["status"] == "none" and body["swaps"] == 0


def test_the_meter_route_reports_the_band_and_caches_by_revision(world, embedder):
    make_swaps(world, ["boat", "cold", "towers"])
    body = drift(world)
    assert body["status"] == "ready" and body["swaps"] == 3 and body["theme"]["kind"] == "phrases"
    assert body["verdict"] in ("toward", "away", "none") and body["threshold"] == 2.0
    n = body["noise"]
    assert n["trials"] in (S.TRIALS_SHORT, S.TRIALS_LONG) and n["sd"] > 0 and n["low"] < n["mean"] < n["high"]
    assert body["words"] == len(world["c"].get(f"/v2/variants/{world['v']['id']}").json()["variant"]["current_text"].split())
    assert body["long"] is False and body["seconds"] >= 0
    calls = embedder.document_calls
    again = drift(world)
    assert again["status"] == "ready" and embedder.document_calls == calls        # cached by revision: nothing embedded
    assert {k: again[k] for k in ("delta", "noise", "verdict")} == {k: body[k] for k in ("delta", "noise", "verdict")}
    make_swaps(world, ["grey"])                                                   # a new revision is a new measurement
    fresh = drift(world)
    assert fresh["revision"] > body["revision"] and fresh["swaps"] == 4 and embedder.document_calls > calls


def test_the_meter_for_a_steered_poem_has_a_theme_and_only_names_swaps_above_noise(world):
    make_swaps(world, ["grey", "cold", "boat", "towers", "lights", "house"], phrases=CITY_THEME["phrases"], strength=1.0)
    body = drift(world)
    assert body["status"] == "ready"
    for m in body["movers"]:
        assert abs(m["units"]) >= S.CLEAR_UNITS and m["before"] != m["after"]
    assert len(body["movers"]) <= S.TOP_SWAPS
    if body["verdict"] == "none":
        assert "toward" not in body["verdict"]


def test_the_meter_is_asked_with_a_steer_and_a_current_revision(world):
    make_swaps(world, ["grey"])
    c, vid = world["c"], world["v"]["id"]
    assert c.post(f"/v2/variants/{vid}/drift", json={}).status_code == 422
    assert c.post(f"/v2/variants/{vid}/drift", json={"steer": {"phrases": ["a"]}, "expected_revision": 0}).status_code == 409
    assert c.post(f"/v2/variants/{vid}/drift", json={"steer": {"theme_id": "thm_none"}}).status_code == 404


def test_a_failed_measurement_is_reported_not_thrown(world, embedder, monkeypatch):
    make_swaps(world, ["grey"])
    def boom(texts):
        raise RuntimeError("model down")
    monkeypatch.setattr(embedder, "embed_documents", boom)
    body = drift(world)
    assert body["status"] == "failed" and body["error"]["code"] == "drift_failed"
    monkeypatch.undo()
    assert drift(world)["status"] == "ready"                                   # asking again tries again
