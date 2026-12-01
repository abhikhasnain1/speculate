"""Compose's vocabulary: every word of every passage of a group (no cap), best passage first, then most distinctive.

The group here has two long passages ranked first that hold well over 100 nouns between them, and a short later
passage with "earth" and "sun". Before, the lexicon kept the first 100 nouns, so the later words never reached a click,
the candidate list or the hover highlighting.
"""
from __future__ import annotations

from tests.v2.conftest import wait_job
from tests.v2.test_compose import cycle, mk_text, mk_variant, span_of

NOUNS_A = """table chair lamp window door carpet bottle basket bucket candle mirror pillow blanket kettle spoon
fork plate bowl cup saucer jar barrel ladder rope hammer nail shovel rake wheel wagon cart saddle bridle harness
anchor sail mast oar rudder compass chart map ledger pencil quill letter envelope parcel trunk drawer cabinet shelf
cupboard stove chimney roof wall floor ceiling staircase railing balcony porch fence gate garden hedge orchard
meadow""".split()
NOUNS_B = """river stream pond lake marsh valley hill mountain cliff cave forest grove thicket field pasture barn
stable mill bridge road path lane village market square tower castle church chapel abbey cottage hut tent camp
harbour dock pier wharf ship boat raft canoe kayak ferry engine boiler piston lever gear spring clock watch
bell whistle drum fiddle flute trumpet harp banner flag shield sword spear helmet glove boot coat cloak hat scarf""".split()


def nouns_paragraph(nouns: list[str]) -> str:
    # "lantern" ties these passages to the query; "obelisk" is only found in the group, "house" all over the rest
    listed = ", ".join(f"the {n}" for n in nouns)
    lanterns = " ".join(["Lantern."] * 40)
    return (f"The lantern keeper counted {listed}. The lantern lit the obelisk and the house, "
            f"the obelisk and the house, and the house again. {lanterns}")


LONG = "\n\n".join([nouns_paragraph(NOUNS_A), nouns_paragraph(NOUNS_B)])
LATE = "The earth turned slowly under the sun. A lantern, a lantern, a lantern glowed."
REST = "\n\n".join(["The house stood beside another house near the house of a neighbour."] * 3
                   + ["A grey house and a white house faced the street where every house was quiet."] * 3)


def make_world(client, tmp_path):
    folder = tmp_path / "vocab"
    folder.mkdir()
    paths = []
    for name, body in (("keeper", LONG + "\n\n" + LATE), ("street", REST)):
        path = folder / f"{name}.txt"
        path.write_bytes(body.encode("utf-8"))
        paths.append(str(path))
    r = client.post("/v2/sources/import", json={"paths": paths})
    assert r.status_code == 201 and not r.json()["errors"], r.text
    r = client.post("/v2/databases", json={"title": "Vocab", "model": "fake-embed", "chunking": {"mode": "paragraph"},
                                           "source_ids": [s["id"] for s in r.json()["sources"]]})
    assert r.status_code == 202, r.text
    assert wait_job(client, r.json()["job"]["id"])["status"] == "completed"
    db_id = r.json()["database"]["id"]
    r = client.post("/v2/groups", json={"name": "keeper", "db_id": db_id, "top_n": 3,
                                        "query": {"kind": "text", "text": "lantern lantern lantern"}})
    assert r.status_code == 201, r.text
    group = r.json()["group"]
    texts = {m["text"].strip(): m for m in group["members"]}
    assert LATE in texts, "the late passage must be in the group"
    assert texts[LATE]["rank"] == 3, [(m["rank"], m["text"][:30]) for m in group["members"]]
    return db_id, group


def lexicon(client, group):
    return client.get(f"/v2/groups/{group['id']}/lexicon").json()["lexicon"]


def best_rank(entry):
    return min(o["rank"] for o in entry["occurrences"])


def test_later_passage_nouns_reach_the_lexicon_cycle_and_candidate_list(client, tmp_path):
    _, group = make_world(client, tmp_path)
    nouns = lexicon(client, group)["NOUN"]
    forms = [e["form"] for e in nouns]
    assert sum(1 for e in nouns if best_rank(e) <= 2) > 100       # the first passages alone fill the old cap
    assert "earth" in forms and "sun" in forms
    assert forms.index("earth") >= 100 and forms.index("sun") >= 100
    assert [best_rank(e) for e in nouns] == sorted(best_rank(e) for e in nouns)     # best passage first

    poem = "The table waits."
    v = mk_variant(client, mk_text(client, poem, detect_pages=False)["id"])
    sp = span_of(poem, "table")
    url = f"/v2/variants/{v['id']}/candidates"
    base = {"char_start": sp[0], "char_end": sp[1], "group_id": group["id"]}
    body = client.get(url, params={**base, "limit": 500}).json()
    listed = [i["form"] for i in body["items"]]
    assert body["total"] == len(forms) - 1 and "earth" in listed and "sun" in listed
    assert listed == [f for f in forms if f != "table"]      # the list's default order is the click order
    assert [i["form"] for i in client.get(url, params={**base, "q": "eart"}).json()["items"]] == ["earth"]

    rev, seen = 0, set()
    for _ in range(body["total"]):
        r = cycle(client, v["id"], rev, sp, group["id"])
        assert r.status_code == 200, r.text
        after = r.json()["change"]["after"]
        seen.add(after.split()[-1])
        rev = r.json()["revision"]
        sp = (sp[0], sp[0] + len(r.json()["change"]["after"]))
    assert {"earth", "sun"} <= seen


def test_within_a_passage_the_most_distinctive_word_comes_first(client, tmp_path, service):
    db_id, group = make_world(client, tmp_path)
    nouns = lexicon(client, group)["NOUN"]
    forms = [e["form"] for e in nouns]
    ob, house = nouns[forms.index("obelisk")], nouns[forms.index("house")]
    assert best_rank(ob) == best_rank(house) == 1
    assert len(house["occurrences"]) > len(ob["occurrences"])      # the old order (commoner first) put "house" first
    assert forms.index("obelisk") < forms.index("house")
    scores = service.keywords.word_scores(db_id, {"group_id": group["id"]})
    assert scores["obelisk"] > 0 and "house" not in scores
    # every scored word of the best passage comes before every unscored one, best score first
    first = [e["form"] for e in nouns if best_rank(e) == 1]
    z = [scores.get(f.casefold(), 0.0) for f in first]
    assert z == sorted(z, reverse=True)
    # the keyword panel agrees: the same score, from the same code
    panel = client.post(f"/v2/databases/{db_id}/keywords", json={"group_id": group["id"], "limit": 100}).json()
    assert {w["word"]: w["score"] for w in panel["words"]}["obelisk"] == round(scores["obelisk"], 4)


def test_the_order_is_deterministic(client, tmp_path, service):
    _, group = make_world(client, tmp_path)
    first = lexicon(client, group)
    assert lexicon(client, group) == first
    service.observe._lexicons.clear()
    service.keywords._corpora.clear()
    assert lexicon(client, group) == first


def test_the_cached_lexicon_follows_the_group_passages(client, tmp_path, service):
    _, group = make_world(client, tmp_path)
    assert "earth" in [e["form"] for e in lexicon(client, group)["NOUN"]]
    late = next(m["chunk_id"] for m in group["members"] if m["text"].strip() == LATE)
    # A saved group's passages cannot change today (the database refuses it), so the cache could not go stale that way.
    # The cache is keyed by the passages all the same; lifting the guard here shows that an exclusion, or any later
    # way of changing a group, is never answered from the old list.
    service.db.run("DROP TRIGGER group_member_no_update")
    service.db.run("UPDATE group_member SET excluded=1 WHERE group_id=? AND chunk_id=?", (group["id"], late))
    forms = [e["form"] for e in lexicon(client, group)["NOUN"]]
    assert "earth" not in forms and "sun" not in forms
    service.db.run("UPDATE group_member SET excluded=0 WHERE group_id=? AND chunk_id=?", (group["id"], late))
    assert "earth" in [e["form"] for e in lexicon(client, group)["NOUN"]]
