"""2D language tools: forms, the language line, roles, keep-the-form, the candidate list, choosing, structure.

The point of the second half (R11 2.4): a form or list choice is an ordinary swap, so undo and
redo, word states (marks), the change count, a/an fixing and the zines that place the poem behave as for a click.
"""
import pytest

from wisp_slice.v2 import language as L
from tests.v2.test_compose import cycle, mk_group, mk_text, mk_variant, span_of

POEM = "The grey boat drifted past the cold towers.\nShe walked home and saw the lights."
ARTICLE = "She ate an apple and walked home."


def lang(client, vid, text, word, group_id=None, nth=0, **extra):
    s = span_of(text, word, nth)
    params = {"char_start": s[0], "char_end": s[1], **extra}
    if group_id:
        params["group_id"] = group_id
    return client.get(f"/v2/variants/{vid}/language", params=params)


def choose(client, vid, rev, span, group_id, form, via="forms"):
    return client.post(f"/v2/variants/{vid}/choose", json={"expected_revision": rev, "char_start": span[0], "char_end": span[1],
                                                          "group_id": group_id, "form": form, "via": via})


@pytest.fixture
def world(client, make_db):
    db_id, _ = make_db("sea", "city", "garden")
    g = mk_group(client, db_id, top_n=9)
    t = mk_text(client, POEM, detect_pages=False)
    v = mk_variant(client, t["id"])
    return {"g": g, "t": t, "v": v, "client": client}


def lexicon_forms(client, g, pos):
    return [f["form"] for f in client.get(f"/v2/groups/{g['id']}/lexicon").json()["lexicon"][pos]]


def snapshot(c, vid):
    return c.get(f"/v2/variants/{vid}").json()["variant"]


# ------------------------------------------------------------------------------------------- forms (the library)
def test_irregular_forms_come_from_the_dictionary_and_regular_ones_get_a_participle():
    see = {e["form"]: e for e in L.inflections("see", "VERB")}
    assert list(see) == ["see", "sees", "saw", "seen", "seeing"]
    assert {e["source"] for e in see.values()} == {"dictionary"}
    assert see["saw"]["tags"] == ["VBD"] and see["seen"]["tags"] == ["VBN"]
    drift = {e["form"]: e for e in L.inflections("drift", "VERB")}
    assert drift["drifted"]["tags"] == ["VBD", "VBN"] and drift["drifted"]["label"] == "past tense / past participle"
    assert [e["form"] for e in L.inflections("child", "NOUN")] == ["child", "children"]
    assert [e["form"] for e in L.inflections("big", "ADJ")] == ["big", "bigger", "biggest"]
    # the dictionary lists "sea" among its own plurals: the better form wins
    assert [(e["form"], e["tags"]) for e in L.inflections("sea", "NOUN")] == [("sea", ["NN"]), ("seas", ["NNS"])]
    be = {e["form"]: e["label"] for e in L.inflections("be", "AUX")}
    assert be["am"] == "present tense" and be["was"] == "past tense" and be["been"] == "past participle"


def test_invented_words_get_rule_made_forms_marked_as_rules():
    grok = L.inflections("grok", "VERB")
    assert {e["source"] for e in grok} == {"rules"}
    names = [e["form"] for e in grok]
    assert names[0] == "grok" and "groks" in names
    assert "groked" in names                 # a known limit (grokked): shown, never hidden
    assert [e["form"] for e in L.inflections("zorble", "NOUN")] == ["zorble", "zorbles"]
    assert L.inflections("the", "DET") == [] and L.inflections("", "VERB") == [] and L.inflections("anna", "PROPN") == []


def test_a_word_the_dictionary_knows_as_something_else_gets_no_rule_made_forms():
    # "dearer" (the comparative of dear) tagged as a verb: rules would make "dearered", and "sea" as a verb "seaed"
    assert L.inflections("dearer", "VERB") == []
    assert L.inflections("sea", "VERB") == []
    assert [e["form"] for e in L.inflections("drift", "VERB")][:1] == ["drift"]


def test_a_lemma_cut_in_the_wrong_place_is_corrected():
    assert L.checked_lemma("unrecommended", "unrecommende", "VERB") == "unrecommend"
    assert L.checked_lemma("walked", "walk", "VERB") == "walk"
    assert L.checked_lemma("Zorped", "zorp", "VERB") == "zorp"
    assert L.checked_lemma("the", "the", "DET") == "the"


def test_ambiguous_words_list_every_candidate():
    assert {e["form"] for e in L.inflections("lie", "VERB")} >= {"lay", "lied", "lies", "lying"}


def test_tags_and_case_helpers():
    assert L.tags_of("drifted", "drift", "VERB") == {"VBD", "VBN"}
    assert L.tags_of("drift", "drift", "VERB") == {"VB", "VBP"}
    assert L.tags_of("nonsense", "drift", "VERB") == set()
    assert L.mirror_case("walks", "Walked") == "Walks" and L.mirror_case("walks", "WALKED") == "WALKS"
    assert L.mirror_case("walks", "walked") == "walks"


# ------------------------------------------------------------------------------------------- the language line
def test_language_line_role_and_forms_marked_by_the_passages(world):
    c, g, v = world["client"], world["g"], world["v"]
    r = lang(c, v["id"], POEM, "drifted", g["id"])
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["line"] == "verb · past tense · lemma drift"
    assert (body["pos"], body["tag"], body["lemma"], body["detail"]) == ("VERB", "VBD", "drift", "past tense")
    assert body["role"]["label"] == "main verb" and body["generated"] is False
    forms = {f["form"]: f for f in body["forms"]}
    assert list(forms) == ["drift", "drifts", "drifted", "drifting"]
    assert forms["drifted"]["in_sources"] is True and forms["drifted"]["passages"] >= 1 and forms["drifted"]["current"] is True
    assert forms["drift"]["in_sources"] is False and forms["drift"]["passages"] == 0
    assert [(f["form"], f["count"]) for f in body["lemma_forms"]] == [("drifted", 1)]
    assert body.get("cycle_forms") is None
    n = lang(c, v["id"], POEM, "towers", g["id"]).json()
    assert n["line"] == "noun · plural · lemma tower" and n["role"]["label"] == "object"
    assert [(f["form"], f["in_sources"]) for f in n["forms"]] == [("tower", False), ("towers", True)]


def test_role_in_plain_words(client):
    text = "The boat drifted. A quiet wind carried the old boat."
    t = mk_text(client, text, detect_pages=False)
    v = mk_variant(client, t["id"])
    roles = {w: lang(client, v["id"], text, w).json()["role"] for w in ("boat", "quiet", "carried", "old")}
    assert roles["boat"]["label"] == "subject" and roles["boat"]["text"] == "the subject of “drifted”"
    assert roles["quiet"]["label"] == "describing" and roles["old"]["label"] == "describing"
    assert roles["carried"]["label"] == "main verb"
    obj = lang(client, v["id"], text, "boat", nth=1).json()["role"]
    assert obj["label"] == "object" and obj["head"] == "carried"
    the = lang(client, v["id"], text, "The").json()          # a word with no lexical forms has no lemma in its line
    assert the["line"] == "determiner" and the["lemma"] is None and the["forms"] == []


def test_without_a_group_forms_are_not_marked(client):
    t = mk_text(client, "The boat drifted.", detect_pages=False)
    v = mk_variant(client, t["id"])
    body = lang(client, v["id"], "The boat drifted.", "drifted").json()
    assert body["group_id"] is None and {f["in_sources"] for f in body["forms"]} == {None}


def test_language_rejects_bad_spans(client):
    t = mk_text(client, "The boat drifted.", detect_pages=False)
    v = mk_variant(client, t["id"])
    url = f"/v2/variants/{v['id']}/language"
    assert client.get(url, params={"char_start": 3, "char_end": 3}).status_code == 422
    assert client.get(url, params={"char_start": 0, "char_end": 99}).status_code == 422
    assert client.get(url, params={"char_start": 0, "char_end": 8}).status_code == 422      # two words
    assert client.get(url, params={"char_start": 3, "char_end": 4}).status_code == 422      # a space
    assert client.get("/v2/variants/var_nope/language", params={"char_start": 0, "char_end": 3}).status_code == 404


def test_tokens_carry_lemmas_for_hover(client):
    t = mk_text(client, "She ran and he runs; we run.", detect_pages=False)
    v = mk_variant(client, t["id"])
    toks = client.post(f"/v2/variants/{v['id']}/tag").json()["tokens"]
    lemmas = {tk["text"]: tk.get("lemma") for tk in toks if tk["is_word"]}
    assert lemmas["ran"] == lemmas["runs"] == lemmas["run"] == "run"
    assert all("lemma" not in tk for tk in toks if not tk["is_word"])


# ------------------------------------------------------------------------------------------- keep the form
def test_plain_clicks_are_unchanged_by_the_keep_form_code(world):
    """Without keep_form the cycle is what it always was: every word of the part of speech, whatever its tense."""
    c, g, v = world["client"], world["g"], world["v"]
    s = span_of(POEM, "walked")
    source = [f for f in lexicon_forms(c, g, "VERB") if f != "walked"]
    seen, rev, cur = [], 0, s
    for _ in range(len(source)):
        r = c.post(f"/v2/variants/{v['id']}/cycle", json={"expected_revision": rev, "char_start": cur[0], "char_end": cur[1],
                                                          "group_id": g["id"], "direction": "next"})
        j = r.json()
        rev, after = j["revision"], j["change"]["after"]
        seen.append(after)
        assert j["change"]["chunk_id"] is not None and j["candidate"]["generated"] is False
        cur = (s[0], s[0] + len(after))
    assert sorted(seen) == sorted(source) and "break" in seen    # past or not, every verb the passages have
    # an explicit false is the same as leaving it out
    other = mk_variant(c, world["t"]["id"])
    a = c.post(f"/v2/variants/{other['id']}/cycle", json={"expected_revision": 0, "char_start": s[0], "char_end": s[1],
                                                          "group_id": g["id"], "direction": "next", "keep_form": False})
    assert a.status_code == 200 and a.json()["change"]["after"] in source


def test_keep_the_form_prefers_the_tense_and_marks_made_forms(world):
    c, g, v = world["client"], world["g"], world["v"]
    s = span_of(POEM, "walked")
    forms = lang(c, v["id"], POEM, "walked", g["id"], keep_form="true").json()["cycle_forms"]
    source = lexicon_forms(c, g, "VERB")
    assert "break" in source and "break" not in forms            # a base form is not offered for a past-tense slot
    assert "broke" in forms and "drifted" in forms               # made from a source lemma; and the source's own spelling
    assert all(f.endswith(("ed", "ept", "oke")) for f in forms), forms
    seen, rev, cur = [], 0, s
    for _ in range(len(forms)):
        r = c.post(f"/v2/variants/{v['id']}/cycle", json={"expected_revision": rev, "char_start": cur[0], "char_end": cur[1],
                                                          "group_id": g["id"], "direction": "next", "keep_form": True})
        assert r.status_code == 200, r.text
        j = r.json()
        rev, after = j["revision"], j["change"]["after"]
        seen.append((after, j["change"]["chunk_id"], j["candidate"]["generated"]))
        cur = (s[0], s[0] + len(after))
    assert {a for a, _, _ in seen} == set(forms)                 # a full lap visits every one of them, once
    made = [x for x in seen if x[2]]
    assert made and all(chunk is None for _, chunk, _ in made)    # a made form has no passage
    assert all(chunk is not None for _, chunk, gen in seen if not gen)


def test_keep_the_form_for_number_makes_the_plural_of_a_source_noun(world):
    c, g, v = world["client"], world["g"], world["v"]
    forms = lang(c, v["id"], POEM, "towers", g["id"], keep_form="true").json()["cycle_forms"]
    sources = lexicon_forms(c, g, "NOUN")
    assert "gardens" in forms and "garden" in sources            # made from the source noun
    assert "seas" in forms and "sea" not in forms
    assert "waves" in forms                                       # a plural the passages already have stays as written


def test_keep_the_form_on_other_kinds_of_word_changes_nothing_bad(world):
    c, g, v = world["client"], world["g"], world["v"]
    body = lang(c, v["id"], POEM, "cold", g["id"], keep_form="true").json()
    plain = lang(c, v["id"], POEM, "cold", g["id"]).json()
    assert body["cycle_forms"] and "cold" not in body["cycle_forms"] and plain.get("cycle_forms") is None


# ------------------------------------------------------------------------------------------- the ranked list
def test_candidate_list_is_ranked_searchable_and_paged(world):
    c, g, v = world["client"], world["g"], world["v"]
    s = span_of(POEM, "walked")
    base = {"char_start": s[0], "char_end": s[1], "group_id": g["id"]}
    url = f"/v2/variants/{v['id']}/candidates"
    r = c.get(url, params=base)
    assert r.status_code == 200, r.text
    body = r.json()
    ranks = [i["rank"] for i in body["items"]]
    assert ranks == sorted(ranks) and body["ranking"] == "source" and body["total"] == len(body["items"])
    assert {i["form"] for i in body["items"]} == set(lexicon_forms(c, g, "VERB"))
    assert all(i["in_sources"] and not i["generated"] for i in body["items"])
    q = c.get(url, params={**base, "q": "WHISP"}).json()
    assert [i["form"] for i in q["items"]] == ["whispered"] and q["total"] == 1
    page = c.get(url, params={**base, "limit": 3, "offset": 2}).json()
    assert [i["form"] for i in page["items"]] == [i["form"] for i in body["items"]][2:5] and page["total"] == body["total"]
    assert c.get(url, params={**base, "ranking": "theme"}).status_code == 422
    assert c.get(url, params={"char_start": s[0], "char_end": s[1]}).status_code == 422


def test_candidate_list_with_keep_the_form_puts_fitting_words_first(world):
    c, g, v = world["client"], world["g"], world["v"]
    s = span_of(POEM, "walked")
    body = c.get(f"/v2/variants/{v['id']}/candidates", params={"char_start": s[0], "char_end": s[1], "group_id": g["id"],
                                                             "keep_form": "true"}).json()
    matches = [i["form_match"] for i in body["items"]]
    assert matches == sorted(matches, reverse=True) and True in matches and False in matches
    made = [i for i in body["items"] if i["generated"]]
    assert made and all(not i["in_sources"] and i["form_match"] and i["rank"] is None for i in made)
    assert body["items"][0]["form_match"] is True


def test_ranking_seam_takes_another_ranker(world):
    c, g, v = world["client"], world["g"], world["v"]
    s = span_of(POEM, "walked")
    L.LanguageTools.RANKERS["alphabetical"] = lambda items, ctx: sorted(items, key=lambda i: i["form"])
    try:
        r = c.get(f"/v2/variants/{v['id']}/candidates", params={"char_start": s[0], "char_end": s[1], "group_id": g["id"],
                                                               "ranking": "alphabetical"}).json()
        forms = [i["form"] for i in r["items"]]
        assert forms == sorted(forms) and r["ranking"] == "alphabetical"
    finally:
        del L.LanguageTools.RANKERS["alphabetical"]


# ------------------------------------------------------------------------------------------- choosing
def test_choosing_from_the_list_is_the_same_swap_a_click_makes(client, make_db):
    db_id, _ = make_db("sea", "city")
    g = mk_group(client, db_id, top_n=6)
    t = mk_text(client, "The wind is here.", detect_pages=False)
    sp = span_of("The wind is here.", "wind")
    a, b = mk_variant(client, t["id"]), mk_variant(client, t["id"])
    clicked = cycle(client, a["id"], 0, sp, g["id"]).json()
    picked = choose(client, b["id"], 0, sp, g["id"], clicked["change"]["after"], via="list")
    assert picked.status_code == 200, picked.text
    p = picked.json()
    keys = ("kind", "char_start", "char_end", "before", "after", "pos", "group_id", "chunk_id", "chunk_char_start",
            "chunk_char_end", "rank", "score")
    assert {k: p["change"][k] for k in keys} == {k: clicked["change"][k] for k in keys}
    assert p["variant"]["current_text"] == clicked["variant"]["current_text"]
    assert p["variant"]["group_id"] == g["id"] and p["variant"]["change_count"] == 1
    drop = {"change_id", "index"}
    assert [{k: v for k, v in m.items() if k not in drop} for m in p["variant"]["marks"]] == \
        [{k: v for k, v in m.items() if k not in drop} for m in clicked["variant"]["marks"]]
    assert p["source_chunk"] == clicked["source_chunk"]
    u = client.post(f"/v2/variants/{b['id']}/undo").json()
    assert u["variant"]["current_text"] == "The wind is here." and u["variant"]["marks"] == [] and u["variant"]["group_id"] == g["id"]
    r = client.post(f"/v2/variants/{b['id']}/redo").json()
    assert r["variant"]["current_text"] == clicked["variant"]["current_text"] and len(r["variant"]["marks"]) == 1
    log = client.get(f"/v2/variants/{b['id']}/changes").json()["changes"]
    assert [x["kind"] for x in log] == ["swap", "undo", "redo"]


def test_choosing_a_form_makes_a_generated_swap_with_every_word_state_intact(world):
    c, g, v = world["client"], world["g"], world["v"]
    s = span_of(POEM, "walked")
    r = choose(c, v["id"], 0, s, g["id"], "walks")
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["change"]["kind"] == "swap" and j["change"]["after"] == "walks" and j["change"]["chunk_id"] is None
    assert j["candidate"]["generated"] is True and j["source_chunk"] is None and j["variant"]["group_id"] == g["id"]
    (mark,) = j["variant"]["marks"]
    assert (mark["original"], mark["current"], mark["pos"], mark["chunk_id"], mark["group_id"]) == ("walked", "walks", "VERB", None, g["id"])
    assert j["variant"]["change_count"] == 1 and j["variant"]["current_text"].count("walks") == 1
    # the language line now describes what is on the page, and says it is a made form
    body = lang(c, v["id"], j["variant"]["current_text"], "walks", g["id"]).json()
    assert body["generated"] is True and body["original"] == "walked" and body["line"].startswith("verb · present tense")
    # switching again is a cycle on the same mark: still one changed word
    j2 = choose(c, v["id"], 1, (s[0], s[0] + 5), g["id"], "walking").json()
    assert j2["change"]["kind"] == "cycle" and j2["variant"]["change_count"] == 1
    assert [m["index"] for m in j2["variant"]["marks"]] == [0] and j2["variant"]["marks"][0]["original"] == "walked"
    # choosing the original form puts the word back as a revert: no mark left
    j3 = choose(c, v["id"], 2, (s[0], s[0] + 7), g["id"], "walked").json()
    assert j3["change"]["kind"] == "revert" and j3["variant"]["marks"] == [] and j3["variant"]["change_count"] == 0
    assert j3["variant"]["current_text"] == POEM
    # the three choices were one run on one word, which came back to where it began: no step of history is left
    assert [h for h in c.get(f"/v2/variants/{v['id']}/changes").json()["changes"]] == []
    assert c.post(f"/v2/variants/{v['id']}/undo").json()["error"]["code"] == "nothing_to_undo"
    # a run that stops elsewhere is one step: one Undo takes the word back to what it was before the run began
    k1 = choose(c, v["id"], 3, s, g["id"], "walks").json()
    k2 = choose(c, v["id"], 4, (s[0], s[0] + 5), g["id"], "walking").json()
    assert k2["change"]["kind"] == "cycle" and k2["change"]["before"] == "walks" and k2["variant"]["current_text"].count("walking") == 1
    (step,) = c.get(f"/v2/variants/{v['id']}/changes").json()["changes"]
    assert (step["kind"], step["before"], step["after"]) == ("swap", "walked", "walking") and k1["change"]["after"] == "walks"
    assert c.post(f"/v2/variants/{v['id']}/undo").json()["variant"]["current_text"] == POEM
    assert c.post(f"/v2/variants/{v['id']}/redo").json()["variant"]["current_text"].count("walking") == 1


def test_a_form_taken_from_the_passages_keeps_its_source(world):
    c, g, v = world["client"], world["g"], world["v"]
    s = span_of(POEM, "walked")
    j = choose(c, v["id"], 0, s, g["id"], "drifted").json()
    assert j["change"]["chunk_id"] is not None and j["candidate"]["generated"] is False and j["source_chunk"]["rank"] >= 1
    members = {m["chunk_id"]: m["text"] for m in c.get(f"/v2/groups/{g['id']}").json()["group"]["members"]}
    ch = j["change"]
    assert members[ch["chunk_id"]][ch["chunk_char_start"]:ch["chunk_char_end"]] == "drifted"


def test_forms_take_the_capital_of_the_word(client, make_db):
    db_id, _ = make_db("sea")
    g = mk_group(client, db_id)
    text = "Walked slowly home."
    t = mk_text(client, text, detect_pages=False)
    v = mk_variant(client, t["id"])
    j = choose(client, v["id"], 0, span_of(text, "Walked"), g["id"], "walks").json()
    assert j["change"]["after"] == "Walks" and j["variant"]["current_text"] == "Walks slowly home."


def test_choosing_keeps_a_an_fixed_in_the_same_change(client, make_db):
    db_id, _ = make_db("sea", "city", "garden")
    g = mk_group(client, db_id, top_n=9)
    t = mk_text(client, ARTICLE, detect_pages=False)
    v = mk_variant(client, t["id"])
    j = choose(client, v["id"], 0, span_of(ARTICLE, "apple"), g["id"], "garden", via="list")
    assert j.status_code == 200, j.text
    body = j.json()
    assert body["variant"]["current_text"] == "She ate a garden and walked home."
    assert body["change"]["before"] == "an apple" and body["change"]["after"] == "a garden"
    (mark,) = body["variant"]["marks"]
    assert (mark["original"], mark["current"]) == ("apple", "garden")
    assert client.post(f"/v2/variants/{v['id']}/undo").json()["variant"]["current_text"] == ARTICLE


def test_choosing_a_vowel_word_turns_a_into_an_and_back(client, make_db):
    db_id, _ = make_db("sea", "city", "garden")
    g = mk_group(client, db_id, top_n=9)
    text = "She saw a boat."
    t = mk_text(client, text, detect_pages=False)
    v = mk_variant(client, t["id"])
    nouns = [f["form"] for f in client.get(f"/v2/groups/{g['id']}/lexicon").json()["lexicon"]["NOUN"]]
    vowel = next(f for f in nouns if f[0] in "aeiou")
    consonant = next(f for f in nouns if f[0].islower() and f[0] not in "aeiou")
    j = choose(client, v["id"], 0, span_of(text, "boat"), g["id"], vowel, via="list").json()
    assert j["variant"]["current_text"] == f"She saw an {vowel}."
    back = choose(client, v["id"], 1, (11, 11 + len(vowel)), g["id"], consonant, via="list").json()
    assert back["variant"]["current_text"] == f"She saw a {consonant}."
    assert back["variant"]["change_count"] == 1


def test_choose_refusals(world):
    c, g, v = world["client"], world["g"], world["v"]
    s = span_of(POEM, "walked")
    for form, via, code in (("zzz", "list", "not_a_candidate"), ("qqqq", "forms", "not_a_form"),
                            ("walked", "forms", "no_change"), ("two words", "list", "invalid_request"),
                            ("walks", "other", "invalid_request")):
        r = choose(c, v["id"], 0, s, g["id"], form, via=via)
        assert (r.status_code, r.json()["error"]["code"]) == (422, code), (form, r.text)
    assert choose(c, v["id"], 5, s, g["id"], "walks").json()["error"]["code"] == "stale_revision"
    assert snapshot(c, v["id"])["revision"] == 0                   # no refusal wrote anything
    assert c.post(f"/v2/variants/{v['id']}/choose", json={"expected_revision": 0, "char_start": s[0], "char_end": s[1],
                                                          "form": "walks", "extra": 1}).status_code == 422
    assert choose(c, v["id"], 0, s, g["id"], "walks").status_code == 200
    other = mk_group(c, g["db_id"], text="fog", name="other")      # binding is permanent here too
    r = choose(c, v["id"], 1, (s[0], s[0] + 5), other["id"], "walking")
    assert r.status_code == 409 and r.json()["error"]["code"] == "variant_bound_to_other_group"
    assert choose(c, v["id"], 1, (0, 9), g["id"], "walking").status_code == 422      # not exactly one word


def test_the_text_edit_flow_still_works_after_choosing(world):
    c, g, v = world["client"], world["g"], world["v"]
    s = span_of(POEM, "walked")
    choose(c, v["id"], 0, s, g["id"], "walking")
    edit = c.post(f"/v2/variants/{v['id']}/edit", json={"expected_revision": 1, "char_start": 0, "char_end": 3, "replacement": "A"})
    assert edit.status_code == 200
    full = snapshot(c, v["id"])
    assert full["current_text"][full["marks"][0]["start"]:full["marks"][0]["end"]] == "walking"
    assert c.post(f"/v2/variants/{v['id']}/tag").status_code == 200


def test_a_poem_with_form_changes_still_goes_into_a_zine(world):
    c, g, v = world["client"], world["g"], world["v"]
    choose(c, v["id"], 0, span_of(POEM, "walked"), g["id"], "walks")
    choose(c, v["id"], 1, span_of(POEM, "towers"), g["id"], "waves", via="list")
    latest = snapshot(c, v["id"])
    z = c.post("/v2/zines", json={"title": "Z", "format": "reader", "page_size": "A6", "version": 2}).json()["zine"]
    rev = z["revision"]
    for layout in ("composition", "context"):
        r = c.post(f"/v2/zines/{z['id']}/pages", json={"expected_revision": rev, "layout": layout, "params": {"variant_id": v["id"]}})
        assert r.status_code == 200, r.text
        rev = r.json()["zine"]["revision"]
        comp = next(f for f in r.json()["zine"]["pages"][-1]["frames"] if f["type"] == "composition")
        assert comp["variant_id"] == v["id"] and comp["revision"] == latest["revision"]


# ------------------------------------------------------------------------------------------- structure
def test_structure_finds_matching_patterns_and_changes_nothing(world):
    c, g, v = world["client"], world["g"], world["v"]
    before = snapshot(c, v["id"])
    r = c.post(f"/v2/variants/{v['id']}/structure", json={"char_start": 0, "char_end": 21, "group_id": g["id"]})
    assert r.status_code == 200, r.text
    body = r.json()
    assert [p["pos"] for p in body["pattern"]] == ["DET", "ADJ", "NOUN", "VERB"]
    assert (body["char_start"], body["char_end"]) == (0, 21) and body["needs_group"] is False and body["checked"] >= 5
    assert body["matches"] and body["matches"][0]["exact"] is True and body["matches"][0]["score"] == 1.0
    members = {m["chunk_id"]: m["text"] for m in c.get(f"/v2/groups/{g['id']}").json()["group"]["members"]}
    for m in body["matches"]:
        assert len(m["pattern"]) == 4 and m["exact"] == (m["score"] == 1.0)
        assert members[m["chunk_id"]][m["char_start"]:m["char_end"]].strip()
    scores = [m["score"] for m in body["matches"]]
    assert scores == sorted(scores, reverse=True)
    after = snapshot(c, v["id"])
    assert after == before and after["revision"] == 0 and c.get(f"/v2/variants/{v['id']}/changes").json()["changes"] == []


def test_structure_single_words_must_match_exactly_and_partial_words_are_whole(world):
    c, g, v = world["client"], world["g"], world["v"]
    one = c.post(f"/v2/variants/{v['id']}/structure", json={"char_start": 14, "char_end": 21, "group_id": g["id"]}).json()
    assert [p["pos"] for p in one["pattern"]] == ["VERB"] and one["matches"] and all(m["exact"] for m in one["matches"])
    part = c.post(f"/v2/variants/{v['id']}/structure", json={"char_start": 16, "char_end": 19, "group_id": g["id"]}).json()
    assert part["pattern"][0]["text"] == "drifted" and (part["char_start"], part["char_end"]) == (14, 21)


def test_structure_limits_and_refusals(client):
    text = " ".join(["word"] * 80)
    t = mk_text(client, text, detect_pages=False)
    v = mk_variant(client, t["id"])
    big = client.post(f"/v2/variants/{v['id']}/structure", json={"char_start": 0, "char_end": len(text)})
    assert big.status_code == 422 and big.json()["error"]["code"] == "selection_too_long"
    t2 = mk_text(client, "One, two.  ", detect_pages=False)
    v2 = mk_variant(client, t2["id"])
    assert client.post(f"/v2/variants/{v2['id']}/structure", json={"char_start": 3, "char_end": 5}).status_code == 422
    none = client.post(f"/v2/variants/{v2['id']}/structure", json={"char_start": 0, "char_end": 3}).json()
    assert none["needs_group"] is True and none["matches"] == [] and none["pattern"][0]["text"] == "One"
    assert client.post(f"/v2/variants/{v2['id']}/structure", json={"char_start": 0, "char_end": 3, "bogus": 1}).status_code == 422


def test_best_window_scores_and_acceptance():
    words = [{"pos": p} for p in ("DET", "ADJ", "NOUN", "VERB", "ADP", "NOUN")]
    assert L.LanguageTools.best_window(["ADJ", "NOUN", "VERB"], words) == (1, 1.0)
    assert L.LanguageTools.best_window(["ADJ", "PROPN", "VERB"], words) == (1, pytest.approx(2.5 / 3))
    assert L.LanguageTools.best_window(["ADV"] * 9, words) is None
    assert L.LanguageTools.accepted(1.0, 1) and not L.LanguageTools.accepted(0.5, 2)
    assert L.LanguageTools.accepted(0.75, 4) and not L.LanguageTools.accepted(0.5, 4)


# ------------------------------------------------------------------------------------------- the Original (no variant yet)
def test_the_tools_read_an_untouched_text_by_its_id_and_never_create_a_variant(world):
    c, g, t = world["client"], world["g"], world["t"]
    body = lang(c, t["id"], POEM, "drifted", g["id"]).json()
    assert body["line"] == "verb \u00b7 past tense \u00b7 lemma drift" and body["revision"] == 0
    s = span_of(POEM, "walked")
    lst = c.get(f"/v2/variants/{t['id']}/candidates", params={"char_start": s[0], "char_end": s[1], "group_id": g["id"]})
    assert lst.status_code == 200 and lst.json()["total"] > 5
    st = c.post(f"/v2/variants/{t['id']}/structure", json={"char_start": 0, "char_end": 21, "group_id": g["id"]})
    assert st.status_code == 200 and st.json()["matches"]
    assert [x["id"] for x in c.get(f"/v2/texts/{t['id']}").json()["text"]["variants"]] == [world["v"]["id"]]
    assert lang(c, "txt_nope", POEM, "drifted").status_code == 404
