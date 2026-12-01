"""F53 (a/an and singular/plural around a swap) and F54 (the change count counts changed words, not clicks).

The cases in A_AN and PLURAL are the same table as desktop/tests/unit/compose/grammar.test.ts: the renderer and the
mock engine carry the same rules, so change them together.
"""
import pytest

from wisp_slice.v2.grammar import article_fix, article_for, is_plural, is_swappable_form, same_number, takes_an
from wisp_slice.v2.text_ops import changed_word_count, replay
from tests.v2.test_compose import cycle, mk_group, mk_text, mk_variant, span_of

A_AN = [
    ("apple", True), ("craft", False), ("earth", True), ("year", False), ("hour", True), ("honest", True),
    ("house", False), ("university", False), ("unicorn", False), ("uninformed", True), ("umbrella", True),
    ("one", False), ("onerous", True), ("once", False), ("European", False), ("FBI", True), ("UN", False),
    ("MP", True), ("owl", True), ("Ocean", True), ("\u201cstorm\u201d", False), ("x-ray", True), ("user", False),
]
PLURAL = [
    ("notes", True), ("note", False), ("housewives", True), ("housewife", False), ("glass", False), ("grass", False),
    ("bus", False), ("gas", False), ("news", False), ("series", False), ("men", True), ("children", True),
    ("child", False), ("ideas", True), ("photos", True), ("chaos", False), ("is", False), ("us", False),
    ("Years", True), ("year", False), ("virus", False), ("analysis", False), ("rocks", True),
]


@pytest.mark.parametrize("word,expected", A_AN)
def test_takes_an(word, expected):
    assert takes_an(word) is expected


@pytest.mark.parametrize("word,expected", PLURAL)
def test_is_plural(word, expected):
    assert is_plural(word) is expected


def test_article_keeps_the_capitals_of_the_one_it_replaces():
    assert article_for("apple", "a") == "an"
    assert article_for("craft", "an") == "a"
    assert article_for("craft", "An") == "A"
    assert article_for("apple", "A") == "An"
    assert article_for("apple", "AN") == "AN" and article_for("craft", "AN") == "A"


def test_article_fix_looks_only_at_the_word_right_before():
    text = "She ate an apple, a pear and  an  owl."
    assert article_fix(text, text.index("apple"), "craft") == (8, 10, "a")
    assert article_fix(text, text.index("apple"), "orange") is None
    assert article_fix(text, text.index("pear"), "olive") == (text.index("a pear"), text.index("a pear") + 1, "an")
    assert article_fix(text, text.index("owl"), "bird") == (text.index("an  owl"), text.index("an  owl") + 2, "a")
    assert article_fix("banana split", 7, "apple") is None          # "a" inside a word is not an article
    assert article_fix("an apple", 0, "x") is None                   # nothing before


def test_same_number_prefers_the_number_of_the_original_but_never_leaves_nothing():
    forms = [{"form": f} for f in ("dome", "domes", "ship", "ships")]
    assert [f["form"] for f in same_number(forms, "notes", "NOUN")] == ["domes", "ships"]
    assert [f["form"] for f in same_number(forms, "note", "NOUN")] == ["dome", "ship"]
    only_singular = [{"form": "dome"}, {"form": "ship"}]
    assert same_number(only_singular, "notes", "NOUN") == only_singular
    assert same_number(forms, "notes", "VERB") == forms


def test_changed_word_count_counts_words_not_steps():
    assert changed_word_count("the grey sea rolled", "the grey sea rolled") == 0
    assert changed_word_count("the grey sea rolled", "the blue sea rolled") == 1
    assert changed_word_count("the grey sea rolled", "a blue sea rolled") == 2
    assert changed_word_count("the grey sea", "the grey and blue sea") == 2
    assert changed_word_count("the grey sea", "the sea") == 1
    # only punctuation changed: not a word, so the engine reports it as 1 elsewhere (see test below)
    assert changed_word_count("the sea.", "the sea!") == 0


# ---------------------------------------------------------------------------------------------------- through the engine
def test_swap_fixes_the_article_in_one_change_and_undo_restores_it(client, make_db):
    db_id, _ = make_db("sea", "city")
    g = mk_group(client, db_id, top_n=6)
    text = "There was an owl here, an old one."
    t = mk_text(client, text, detect_pages=False)
    v = mk_variant(client, t["id"])
    sp = span_of(text, "owl")
    r = cycle(client, v["id"], 0, sp, g["id"])
    assert r.status_code == 200, r.text
    body = r.json()
    after_word = body["candidate"]["form"]
    assert not takes_an(after_word) or body["change"]["after"] == "an " + after_word
    new_text = body["variant"]["current_text"]
    expected_article = "an" if takes_an(after_word) else "a"
    assert new_text == f"There was {expected_article} {after_word} here, an old one."
    if expected_article == "a":
        # one change for the article and the word together, the mark on the word alone
        assert body["change"]["before"] == "an owl" and body["change"]["after"] == f"a {after_word}"
        assert body["change"]["char_start"] == text.index("an owl")
        marks = body["variant"]["marks"]
        assert [(m["original"], m["current"]) for m in marks] == [("owl", after_word)]
        assert new_text[marks[0]["start"]:marks[0]["end"]] == after_word
    # the engine's own replay of the log gives the same text (it checks this on every read)
    again = client.get(f"/v2/variants/{v['id']}").json()["variant"]
    assert again["current_text"] == new_text
    # Undo takes both back in one step
    u = client.post(f"/v2/variants/{v['id']}/undo", json={"expected_revision": body["revision"]})
    assert u.status_code == 200, u.text
    assert u.json()["variant"]["current_text"] == text
    assert u.json()["variant"]["marks"] == []
    # and Redo puts both back
    rd = client.post(f"/v2/variants/{v['id']}/redo", json={"expected_revision": u.json()["revision"]})
    assert rd.status_code == 200, rd.text
    assert rd.json()["variant"]["current_text"] == new_text


def test_cycling_back_to_the_original_restores_the_original_article(client, make_db):
    db_id, _ = make_db("sea", "city")
    g = mk_group(client, db_id, top_n=6)
    text = "There was an owl here."
    t = mk_text(client, text, detect_pages=False)
    v = mk_variant(client, t["id"])
    sp = span_of(text, "owl")
    rev, texts = 0, []
    for _ in range(40):
        r = cycle(client, v["id"], rev, sp, g["id"])
        assert r.status_code == 200, r.text
        body = r.json()
        rev = body["revision"]
        cur = body["variant"]["current_text"]
        texts.append(cur)
        mark = body["variant"]["marks"]
        word = mark[0]["current"] if mark else "owl"
        start = mark[0]["start"] if mark else text.index("owl")
        sp = (start, start + len(word))
        # whatever word is in place, the article agrees with it
        assert cur == f"There was {'an' if takes_an(word) else 'a'} {word} here."
        if body["change"]["kind"] == "revert":
            break
    assert texts[-1] == text


def test_an_article_the_person_swapped_stays(client, make_db):
    db_id, _ = make_db("sea", "city")
    g = mk_group(client, db_id, top_n=6)
    state = replay("There was an owl here.", [], [])
    # mark the article as a word the person swapped: the fix must leave it alone
    from wisp_slice.v2.text_ops import Mark
    state.marks.append(Mark(10, 12, "the", "an", "DET", 0))
    assert state.mark_at(*article_fix(state.text, state.text.index("owl"), "craft")[:2]) is not None


def test_change_count_is_changed_words(client, make_db):
    db_id, _ = make_db("sea", "city")
    g = mk_group(client, db_id, top_n=6)
    text = "The wind is here."
    t = mk_text(client, text, detect_pages=False)
    v = mk_variant(client, t["id"])
    sp = span_of(text, "wind")
    assert v["change_count"] == 0
    rev = 0
    for clicks in range(1, 6):
        r = cycle(client, v["id"], rev, sp, g["id"])
        assert r.status_code == 200, r.text
        body = r.json()
        rev = body["revision"]
        word = body["candidate"]["form"] if body["candidate"]["position"] >= 0 else "wind"
        sp = (sp[0], sp[0] + len(word))
        # five clicks, still one word
        assert body["variant"]["change_count"] == (0 if body["change"]["kind"] == "revert" else 1), clicks
    listed = client.get(f"/v2/texts/{t['id']}").json()["text"]["variants"][0]
    assert listed["change_count"] == body["variant"]["change_count"]
    # a manual edit counts its words too, and Undo/Redo steps are not changes
    e = client.post(f"/v2/variants/{v['id']}/edit", json={"expected_revision": rev, "char_start": 0, "char_end": 3, "replacement": "A"})
    assert e.status_code == 200, e.text
    n = e.json()["variant"]["change_count"]
    u = client.post(f"/v2/variants/{v['id']}/undo", json={"expected_revision": e.json()["revision"]}).json()
    assert u["variant"]["change_count"] == n - 1


def test_only_punctuation_or_formatting_changed_still_counts_as_one(client, make_db):
    text = "The sea."
    t = mk_text(client, text, detect_pages=False)
    v = mk_variant(client, t["id"])
    e = client.post(f"/v2/variants/{v['id']}/edit", json={"expected_revision": 0, "char_start": 7, "char_end": 8, "replacement": "!"})
    assert e.status_code == 200, e.text
    assert e.json()["variant"]["change_count"] == 1


@pytest.mark.parametrize("form", ["p.", "pp.", "St.", "etc.", "x", "B", "20", "1820", "xiv", "XII", "IV", "iii", "--", "3rd"])
def test_page_references_and_odd_tokens_are_not_swap_candidates(form):
    assert not is_swappable_form(form, "NOUN")


@pytest.mark.parametrize("form,pos", [("street", "NOUN"), ("mix", "NOUN"), ("lid", "NOUN"), ("engine", "NOUN"), ("a", "DET"),
                                      ("I", "PRON"), ("mid-air", "NOUN"), ("O'Hara", "PROPN"), ("did", "VERB")])
def test_real_words_stay_swap_candidates(form, pos):
    assert is_swappable_form(form, pos)


def test_lexicon_and_cycle_never_offer_a_page_reference(client, make_db, service, monkeypatch):
    db_id, _ = make_db("sea", "city")
    g = mk_group(client, db_id, top_n=6)
    real = service.observe.extractor.candidates

    def with_junk(matches, **kwargs):
        out = real(matches, **kwargs)
        for form in ("p.", "xiv", "20"):
            for cand in list(out.get("NOUN", []))[:1]:
                out["NOUN"].append({**cand, "text": form, "lemma": form})
        return out
    monkeypatch.setattr(service.observe.extractor, "candidates", with_junk)
    service.observe._lexicons.clear()
    forms = [f["form"] for f in client.get(f"/v2/groups/{g['id']}/lexicon").json()["lexicon"]["NOUN"]]
    assert forms and not {"p.", "xiv", "20"} & set(forms)
    t = mk_text(client, "The wind is here.", detect_pages=False)
    v = mk_variant(client, t["id"])
    sp = span_of("The wind is here.", "wind")
    rev, seen = 0, set()
    for _ in range(len(forms) + 1):
        r = cycle(client, v["id"], rev, sp, g["id"])
        assert r.status_code == 200, r.text
        rev, word = r.json()["revision"], r.json()["change"]["after"]
        seen.add(word)
        sp = (sp[0], sp[0] + len(word))
    assert not {"p.", "xiv", "20"} & seen
