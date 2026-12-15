import hashlib

import pytest
from wisp_slice.v2.grammar import same_number

TEXT = "The cold wind watched the gray bay.\r\n\tA quiet boat slept\n\n\nbeside the old pier."


def mk_group(client, db_id, text="sea", top_n=3, excluded=None, name="g"):
    r = client.post("/v2/groups", json={"name": name, "db_id": db_id, "query": {"kind": "text", "text": text},
                                        "top_n": top_n, "excluded_chunk_ids": excluded or []})
    assert r.status_code == 201, r.text
    return r.json()["group"]


def mk_text(client, text=TEXT, title="Poem", **kw):
    r = client.post("/v2/texts", json={"title": title, "text": text, **kw})
    assert r.status_code == 201, r.text
    return r.json()["text"]


def mk_variant(client, text_id, **kw):
    r = client.post(f"/v2/texts/{text_id}/variants", json=kw)
    assert r.status_code == 201, r.text
    return r.json()["variant"]


def span_of(text, word, nth=0):
    start = -1
    for _ in range(nth + 1):
        start = text.index(word, start + 1)
    return start, start + len(word)


def cycle(client, vid, rev, span, group_id, direction="next"):
    return client.post(f"/v2/variants/{vid}/cycle", json={"expected_revision": rev, "char_start": span[0], "char_end": span[1],
                                                           "group_id": group_id, "direction": direction})


# ---------------------------------------------------------------- editable texts
def test_text_exact_preservation_and_hash(client):
    text = "caf\u00e9 cafe\u0301\r\n\ttab\u2003em\r\r\n\n\n\nemoji \U0001F600 end  \n"
    t = mk_text(client, text, detect_pages=False)
    assert t["original_text"] == text and t["sha256"] == hashlib.sha256(text.encode()).hexdigest()
    again = client.get(f"/v2/texts/{t['id']}").json()["text"]
    assert again["original_text"] == text and again["page_breaks"] == []
    assert client.get("/v2/texts").json()["texts"][0]["length"] == len(text)


def test_text_original_is_immutable(client, service):
    t = mk_text(client, "Alpha beta.")
    assert client.patch(f"/v2/texts/{t['id']}", json={"original_text": "x"}).status_code == 422
    r = client.patch(f"/v2/texts/{t['id']}", json={"title": "New", "authors": ["Me"], "tags": ["t"]}).json()["text"]
    assert r["title"] == "New" and r["original_text"] == "Alpha beta." and r["sha256"] == t["sha256"]
    with pytest.raises(Exception) as exc:
        with service.db.tx():
            service.db.conn.execute("UPDATE editable_text SET original_text='z'")
    assert "immutable" in str(exc.value)


def test_page_break_detection_form_feed_and_triple_newline(client):
    text = "one\fpage two\n\n\npage three\r\n\r\n\r\nfour"
    t = mk_text(client, text)
    assert t["page_breaks"] == [text.index("page two"), text.index("page three"), text.index("four")]
    assert [p["char_end"] for p in client.get(f"/v2/texts/{t['id']}").json()["text"]["pages"]][-1] == len(text)
    assert mk_text(client, text, detect_pages=False)["page_breaks"] == []
    manual = client.patch(f"/v2/texts/{t['id']}", json={"page_breaks": [5, 3]}).json()["text"]
    assert manual["page_breaks"] == [3, 5]
    assert client.patch(f"/v2/texts/{t['id']}", json={"page_breaks": [0]}).status_code == 422
    assert client.patch(f"/v2/texts/{t['id']}", json={"page_breaks": [len(text)]}).status_code == 422


def test_text_from_path_and_validation(client, tmp_path):
    p = tmp_path / "story.txt"
    p.write_bytes("first page\fsecond page\r\nwith crlf".encode())
    t = mk_text_path = client.post("/v2/texts", json={"path": str(p)}).json()["text"]
    assert t["title"] == "story" and t["origin_path"] == str(p) and t["original_text"] == "first page\fsecond page\r\nwith crlf"
    assert t["page_breaks"] == [len("first page\f")]
    p.write_bytes(b"changed")                               # copied in: later edits to the file do not matter
    assert client.get(f"/v2/texts/{t['id']}").json()["text"]["original_text"].startswith("first page")
    assert client.post("/v2/texts", json={"title": "x"}).status_code == 422
    assert client.post("/v2/texts", json={"title": "x", "text": "a", "path": str(p)}).status_code == 422
    assert client.post("/v2/texts", json={"text": "no title"}).status_code == 422
    assert client.post("/v2/texts", json={"title": "x", "text": "   "}).status_code == 422
    bad = tmp_path / "bad.txt"
    bad.write_bytes(b"\xff\xfe\xfa")
    assert client.post("/v2/texts", json={"path": str(bad)}).status_code == 400


def test_text_delete_restore_and_filters(client):
    t = mk_text(client, "A line.", title="Findable", tags=["x"])
    assert len(client.get("/v2/texts", params={"q": "find"}).json()["texts"]) == 1
    assert len(client.get("/v2/texts", params={"tag": "y"}).json()["texts"]) == 0
    client.delete(f"/v2/texts/{t['id']}")
    assert client.get(f"/v2/texts/{t['id']}").status_code == 404
    assert client.post(f"/v2/trash/text/{t['id']}/restore").status_code == 200
    assert client.get(f"/v2/texts/{t['id']}").status_code == 200


# ---------------------------------------------------------------- variants
def test_variant_tokens_cover_text_exactly_with_pos(client):
    text = "caf\u00e9 cafe\u0301 \tdon't\r\nwalk\u2014now."
    t = mk_text(client, text, detect_pages=False)
    v = mk_variant(client, t["id"])
    tokens = client.post(f"/v2/variants/{v['id']}/tag").json()["tokens"]
    assert "".join(tk["text"] for tk in tokens) == text
    assert [tk["occurrence_id"] for tk in tokens] == list(range(len(tokens)))
    assert tokens[0]["char_start"] == 0 and all(a["char_end"] == b["char_start"] for a, b in zip(tokens, tokens[1:]))
    words = [tk["text"] for tk in tokens if tk["is_word"]]
    assert words == ["caf\u00e9", "cafe\u0301", "don't", "walk", "now"]
    assert all(tk["pos"] for tk in tokens if tk["is_word"]) and all(tk["pos"] is None for tk in tokens if not tk["is_word"])
    full = client.get(f"/v2/variants/{v['id']}").json()["variant"]
    assert full["tokens"] == tokens and full["pages"] == [{"index": 0, "char_start": 0, "char_end": len(text)}]
    assert "tokens" not in client.get(f"/v2/variants/{v['id']}", params={"tokens": "false"}).json()["variant"]


def test_variant_defaults_parent_and_themes(client):
    t = mk_text(client, "Alpha beta.")
    v = mk_variant(client, t["id"])
    assert v["name"] == "Variant 1" and v["group_id"] is None and v["revision"] == 0
    assert v["mark_theme"] == "underline" and v["passage_theme"] == "hover_all" and v["current_text"] == "Alpha beta."
    v2 = mk_variant(client, t["id"], name="Child", parent_variant_id=v["id"])
    assert v2["parent_variant_id"] == v["id"]
    other = mk_text(client, "Other text.", title="o")
    assert client.post(f"/v2/texts/{other['id']}/variants", json={"parent_variant_id": v["id"]}).status_code == 422
    p = client.patch(f"/v2/variants/{v['id']}", json={"mark_theme": "cite_sup", "passage_theme": "trail", "name": "Renamed"}).json()["variant"]
    assert (p["mark_theme"], p["passage_theme"], p["name"]) == ("cite_sup", "trail", "Renamed")
    assert client.patch(f"/v2/variants/{v['id']}", json={"mark_theme": "neon"}).status_code == 422
    assert [x["id"] for x in client.get(f"/v2/texts/{t['id']}").json()["text"]["variants"]] == [v["id"], v2["id"]]
    client.delete(f"/v2/variants/{v['id']}")
    assert client.get(f"/v2/variants/{v['id']}").status_code == 404
    assert client.post(f"/v2/trash/variant/{v['id']}/restore").status_code == 200


def test_save_as_variant_copies_marks_sources_history_and_themes(client, make_db):
    """"Save as variant" (a variant with a parent) is a whole copy: what a zine shows of it matches the parent."""
    db_id, _ = make_db("sea", "city")
    g = mk_group(client, db_id, top_n=4)
    t = mk_text(client, TEXT, detect_pages=False)
    v = mk_variant(client, t["id"])
    r = cycle(client, v["id"], 0, span_of(v["current_text"], "wind"), g["id"])
    assert r.status_code == 200, r.text
    r = client.post(f"/v2/variants/{v['id']}/edit", json={"expected_revision": r.json()["revision"], "char_start": 0,
                                                           "char_end": 3, "replacement": "A"})
    rev = r.json()["variant"]["revision"]
    fx = {"marks": {"style": "riso_overprint", "color": "#ff48b0"}, "passages": {"theme": "outline"}}
    assert client.post(f"/v2/variants/{v['id']}/format", json={"revision": rev, "block": {"effects": fx},
                                                               "runs_set": [{"start": 0, "end": 1, "bold": True}]}).status_code == 200
    client.patch(f"/v2/variants/{v['id']}", json={"mark_theme": "cite_sup", "passage_theme": "trail"})
    parent = client.get(f"/v2/variants/{v['id']}").json()["variant"]
    made = mk_variant(client, t["id"], parent_variant_id=v["id"], name="copy")
    child = client.get(f"/v2/variants/{made['id']}").json()["variant"]
    assert child["id"] != parent["id"] and child["parent_variant_id"] == parent["id"] and child["name"] == "copy"
    for key in ("current_text", "format", "pages", "group_id", "revision", "mark_theme", "passage_theme", "change_count",
                "can_undo", "pos_overrides"):
        assert child[key] == parent[key], key
    strip = lambda marks: [{k: x for k, x in m.items() if k != "change_id"} for m in marks]
    assert child["marks"] and strip(child["marks"]) == strip(parent["marks"])
    assert {m["change_id"] for m in child["marks"]}.isdisjoint({m["change_id"] for m in parent["marks"]})
    pch = client.get(f"/v2/variants/{v['id']}/changes").json()["changes"]
    cch = client.get(f"/v2/variants/{child['id']}/changes").json()["changes"]
    assert [(c["kind"], c["before"], c["after"], c["chunk_id"]) for c in cch] == [(c["kind"], c["before"], c["after"], c["chunk_id"]) for c in pch]
    # a pinned older revision of the copy reads as that revision of the parent did (a zine frame can pin one)
    old_p = client.get(f"/v2/variants/{v['id']}", params={"revision": 1}).json()["variant"]
    old_c = client.get(f"/v2/variants/{child['id']}", params={"revision": 1}).json()["variant"]
    assert old_c["current_text"] == old_p["current_text"] and strip(old_c["marks"]) == strip(old_p["marks"])
    # the copy goes on by itself: undo there leaves the parent alone, and revert goes back to the original text
    undone = client.post(f"/v2/variants/{child['id']}/undo", json={}).json()["variant"]
    assert undone["format"]["runs"] == [] and client.get(f"/v2/variants/{v['id']}").json()["variant"]["format"] == parent["format"]
    r = client.post(f"/v2/variants/{child['id']}/revert", json={"revision": undone["revision"]})
    assert r.status_code == 200 and r.json()["variant"]["current_text"] == TEXT
    assert client.get(f"/v2/variants/{v['id']}").json()["variant"]["current_text"] == parent["current_text"]


def test_cycle_binds_on_first_swap_and_logs_provenance(client, make_db):
    db_id, _ = make_db("sea", "city")
    g = mk_group(client, db_id, top_n=4)
    t = mk_text(client, TEXT, detect_pages=False)
    v = mk_variant(client, t["id"])
    assert v["group_id"] is None
    # free typing is allowed while unbound and does not bind
    r = client.post(f"/v2/variants/{v['id']}/edit", json={"expected_revision": 0, "char_start": 0, "char_end": 3, "replacement": "A"})
    assert r.status_code == 200 and r.json()["variant"]["group_id"] is None and r.json()["change"]["kind"] == "manual"
    cur = r.json()["variant"]["current_text"]
    sp = span_of(cur, "wind")
    r = cycle(client, v["id"], 1, sp, g["id"])
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["revision"] == 2 and body["variant"]["group_id"] == g["id"]
    change = body["change"]
    assert change["kind"] == "swap" and change["before"] == "wind" and change["pos"] == "NOUN" and change["group_id"] == g["id"]
    assert body["variant"]["current_text"][sp[0]:sp[0] + len(change["after"])] == change["after"]
    chunk_text = {m["chunk_id"]: m["text"] for m in client.get(f"/v2/groups/{g['id']}").json()["group"]["members"]}
    assert chunk_text[change["chunk_id"]][change["chunk_char_start"]:change["chunk_char_end"]] == change["after"]
    assert change["rank"] >= 1 and change["score"] is not None
    assert body["source_chunk"]["chunk_id"] == change["chunk_id"] and body["candidate"]["position"] == body["candidate"]["position"] >= 0
    assert body["variant"]["marks"][0]["original"] == "wind" and body["variant"]["marks"][0]["index"] == 0
    # whitespace around the swap is untouched
    new = body["variant"]["current_text"]
    assert new.replace(change["after"], "wind", 1) == cur
    # binding is permanent: another group is refused with 409 and nothing changes
    g2 = mk_group(client, db_id, text="fog", name="g2")
    r = cycle(client, v["id"], 2, sp, g2["id"])
    assert r.status_code == 409 and r.json()["error"]["code"] == "variant_bound_to_other_group"
    assert client.get(f"/v2/variants/{v['id']}").json()["variant"]["revision"] == 2
    # the store itself refuses rebinding
    with pytest.raises(Exception) as exc:
        with client.app.state.speculate.db.tx():
            client.app.state.speculate.db.conn.execute("UPDATE variant SET group_id=? WHERE id=?", (g2["id"], v["id"]))
    assert "bound" in str(exc.value)
    # a variant created with a group is bound from the start; a child inherits the binding
    v3 = mk_variant(client, t["id"], group_id=g2["id"])
    assert v3["group_id"] == g2["id"]
    assert mk_variant(client, t["id"], parent_variant_id=v["id"])["group_id"] == g["id"]
    assert client.post(f"/v2/texts/{t['id']}/variants", json={"parent_variant_id": v["id"], "group_id": g2["id"]}).status_code == 409


def test_cycle_candidates_same_pos_non_excluded_deterministic_and_revert(client, make_db):
    db_id, _ = make_db("sea", "city")
    g = mk_group(client, db_id, top_n=6)
    lex = client.get(f"/v2/groups/{g['id']}/lexicon").json()["lexicon"]
    # "wind" is singular: the swaps stay singular when the group has singular nouns (see test_grammar.py)
    nouns = [f["form"] for f in same_number([f for f in lex["NOUN"] if f["form"] != "wind"], "wind", "NOUN")]
    assert len(nouns) >= 2
    t = mk_text(client, "The wind is here.", detect_pages=False)
    v = mk_variant(client, t["id"])
    sp = span_of("The wind is here.", "wind")
    seen, rev, current = [], 0, "The wind is here."
    for _ in range(len(nouns)):
        r = cycle(client, v["id"], rev, sp, g["id"])
        assert r.status_code == 200, r.text
        rev = r.json()["revision"]
        word = r.json()["change"]["after"]
        seen.append(word)
        sp = (sp[0], sp[0] + len(word))
        assert r.json()["change"]["pos"] == "NOUN"
    # every candidate is a NOUN of the group, visited exactly once, in lexicon order from the occurrence's start offset
    start = nouns.index(seen[0])
    assert seen == nouns[start:] + nouns[:start]
    assert sorted(seen) == sorted(nouns)
    assert [r.json()["change"]["kind"] for r in []] == []
    changes = client.get(f"/v2/variants/{v['id']}/changes").json()["changes"]
    assert [c["kind"] for c in changes] == ["swap"]        # one run of clicks on one word is one step of history
    assert changes[0]["before"] == "wind" and changes[0]["after"] == seen[-1]
    # cycling past the end returns to the original word
    r = cycle(client, v["id"], rev, sp, g["id"])
    assert r.status_code == 200 and r.json()["change"]["kind"] == "revert" and r.json()["change"]["after"] == "wind"
    assert r.json()["change"]["chunk_id"] is None and r.json()["variant"]["current_text"] == "The wind is here."
    assert r.json()["variant"]["marks"] == []
    rev = r.json()["revision"]
    # prev from the original wraps to the last candidate
    r = cycle(client, v["id"], rev, (sp[0], sp[0] + 4), g["id"], "prev")
    assert r.json()["change"]["after"] == seen[-1] and r.json()["change"]["kind"] == "swap"
    # replaying the same swap on a revert-and-redo of the same occurrence is deterministic
    rev = r.json()["revision"]
    after_prev = r.json()["change"]["after"]
    r = cycle(client, v["id"], rev, (sp[0], sp[0] + len(after_prev)), g["id"], "next")
    assert r.json()["change"]["kind"] == "revert"
    rev = r.json()["revision"]
    r = cycle(client, v["id"], rev, (sp[0], sp[0] + 4), g["id"], "next")
    assert r.json()["change"]["after"] == seen[0]
    # prev walks the same stops backwards and ends on the original
    cur = seen[0]
    for want in seen[1:]:
        r = cycle(client, v["id"], r.json()["revision"], (sp[0], sp[0] + len(cur)), g["id"], "next")
        cur = r.json()["change"]["after"]
        assert cur == want
    for want in reversed(seen[:-1]):
        r = cycle(client, v["id"], r.json()["revision"], (sp[0], sp[0] + len(cur)), g["id"], "prev")
        cur = r.json()["change"]["after"]
        assert cur == want
    r = cycle(client, v["id"], r.json()["revision"], (sp[0], sp[0] + len(cur)), g["id"], "prev")
    assert r.json()["change"]["kind"] == "revert" and r.json()["change"]["after"] == "wind"


def test_first_swaps_vary_by_occurrence_and_are_stable(client, make_db):
    db_id, _ = make_db("sea", "city")
    g = mk_group(client, db_id, top_n=6)
    nouns = [f["form"] for f in client.get(f"/v2/groups/{g['id']}/lexicon").json()["lexicon"]["NOUN"]]
    text = "The wind and the wind and the wind and the wind and the wind and the wind."
    t = mk_text(client, text, detect_pages=False)

    def first_swaps():
        v = mk_variant(client, t["id"])
        rev, cur, got = 0, text, []
        while "wind" in cur:
            pos = cur.index("wind")
            body = cycle(client, v["id"], rev, (pos, pos + 4), g["id"]).json()
            rev, cur = body["revision"], body["variant"]["current_text"]
            got.append(body["change"]["after"])
        return v, got

    v, got = first_swaps()
    if len(nouns) > 2:
        assert len(set(got)) > 1, got          # no longer every first swap picking the same top candidate
    # stable: the same variant identity and occurrence always starts at the same stop
    from wisp_slice.v2.compose import Compose
    assert Compose.cycle_start("var_x", "wind", 0, 5) == Compose.cycle_start("var_x", "WIND", 0, 5)
    assert 0 <= Compose.cycle_start("var_x", "wind", 3, 5) < 5


def test_excluded_members_never_supply_candidates(client, make_db):
    db_id, _ = make_db("sea", "city")
    full = mk_group(client, db_id, top_n=6, name="full")
    candidates_all = {o["chunk_id"] for e in client.get(f"/v2/groups/{full['id']}/lexicon").json()["lexicon"]["NOUN"] for o in e["occurrences"]}
    drop = sorted(candidates_all)[0]
    g = mk_group(client, db_id, top_n=6, excluded=[drop], name="less")
    t = mk_text(client, "The wind is here.", detect_pages=False)
    v = mk_variant(client, t["id"])
    rev, sp = 0, span_of("The wind is here.", "wind")
    n = sum(1 for e in client.get(f"/v2/groups/{g['id']}/lexicon").json()["lexicon"]["NOUN"] if e["form"] != "wind")
    for _ in range(n):
        body = cycle(client, v["id"], rev, sp, g["id"]).json()
        assert body["change"]["chunk_id"] != drop
        rev = body["revision"]
        sp = (sp[0], sp[0] + len(body["change"]["after"]))


def test_cycle_rejections(client, make_db):
    db_id, _ = make_db("sea")
    g = mk_group(client, db_id)
    t = mk_text(client, "The wind, here.", detect_pages=False)
    v = mk_variant(client, t["id"])
    sp = span_of("The wind, here.", "wind")
    assert cycle(client, v["id"], 0, (sp[0], sp[0] + 2), g["id"]).json()["error"]["code"] == "not_a_word"      # partial word
    assert cycle(client, v["id"], 0, (8, 10), g["id"]).json()["error"]["code"] == "not_a_word"                  # punctuation
    assert cycle(client, v["id"], 0, (3, 3), g["id"]).json()["error"]["code"] == "not_a_word"
    assert cycle(client, v["id"], 0, (0, 999), g["id"]).json()["error"]["code"] == "invalid_span"
    assert cycle(client, v["id"], 0, sp, "grp_nope").status_code == 404
    assert cycle(client, v["id"], 5, sp, g["id"]).json()["error"]["code"] == "stale_revision"
    assert cycle(client, v["id"], 0, sp, g["id"], "sideways").status_code == 422
    assert client.get(f"/v2/variants/{v['id']}").json()["variant"]["group_id"] is None      # failures never bind
    r = cycle(client, v["id"], 0, sp, g["id"])
    assert r.status_code == 200
    # two swapped words cannot overlap each other
    ov = cycle(client, v["id"], r.json()["revision"], (sp[0] - 1, sp[0] + 3), g["id"])
    assert ov.status_code == 422


def test_optimistic_concurrency_edit_and_page_breaks(client):
    t = mk_text(client, "Alpha beta gamma.", detect_pages=False)
    v = mk_variant(client, t["id"])
    ok = client.post(f"/v2/variants/{v['id']}/edit", json={"expected_revision": 0, "char_start": 0, "char_end": 5, "replacement": "ALPHA"})
    assert ok.status_code == 200 and ok.json()["revision"] == 1
    stale = client.post(f"/v2/variants/{v['id']}/edit", json={"expected_revision": 0, "char_start": 0, "char_end": 5, "replacement": "x"})
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "stale_revision" and stale.json()["error"]["details"]["current_revision"] == 1
    assert client.post(f"/v2/variants/{v['id']}/page-breaks", json={"expected_revision": 0, "offsets": [3]}).status_code == 409
    assert client.post(f"/v2/variants/{v['id']}/undo", json={"expected_revision": 0}).status_code == 409
    assert client.post(f"/v2/variants/{v['id']}/edit", json={"expected_revision": 1, "char_start": 0, "char_end": 5, "replacement": "ALPHA"}).json()["error"]["code"] == "no_change"
    assert client.post(f"/v2/variants/{v['id']}/edit", json={"char_start": 0, "char_end": 1, "replacement": "x"}).status_code == 422


def test_manual_edit_preserves_unicode_whitespace_and_original(client):
    original = "Line one\r\n\tTabbed  two\n\n\u0301combining e\u0301 end \U0001F600\n"
    t = mk_text(client, original, detect_pages=False)
    v = mk_variant(client, t["id"])
    i = original.index("Tabbed")
    r = client.post(f"/v2/variants/{v['id']}/edit", json={"expected_revision": 0, "char_start": i, "char_end": i + 6, "replacement": "Tidy\t"})
    assert r.status_code == 200
    expect = original[:i] + "Tidy\t" + original[i + 6:]
    assert r.json()["variant"]["current_text"] == expect
    ch = r.json()["change"]
    assert (ch["kind"], ch["before"], ch["after"], ch["char_start"], ch["char_end"]) == ("manual", "Tabbed", "Tidy\t", i, i + 6)
    assert ch["group_id"] is None and ch["chunk_id"] is None
    j = expect.index("\U0001F600")
    r = client.post(f"/v2/variants/{v['id']}/edit", json={"expected_revision": 1, "char_start": j, "char_end": j + 1, "replacement": ""})
    assert r.json()["variant"]["current_text"] == expect[:j] + expect[j + 1:]
    assert client.get(f"/v2/texts/{t['id']}").json()["text"]["original_text"] == original       # original untouched
    r = client.post(f"/v2/variants/{v['id']}/edit", json={"expected_revision": 2, "char_start": 0, "char_end": 0, "replacement": "\r\n\r\n"})
    assert r.json()["variant"]["current_text"].startswith("\r\n\r\nLine one")


def test_page_breaks_shift_with_edits_and_undo(client):
    text = "aaaa bbbb\fcccc dddd"
    t = mk_text(client, text)
    v = mk_variant(client, t["id"])
    assert v["page_breaks"] == [10]                      # inherited from the text
    r = client.post(f"/v2/variants/{v['id']}/edit", json={"expected_revision": 0, "char_start": 0, "char_end": 4, "replacement": "longer"})
    assert r.json()["variant"]["page_breaks"] == [12]
    r = client.post(f"/v2/variants/{v['id']}/page-breaks", json={"expected_revision": 1, "offsets": [5, 12, 5]})
    assert r.status_code == 200 and r.json()["variant"]["page_breaks"] == [5, 12] and r.json()["change"]["kind"] == "page_break"
    assert [p["char_start"] for p in r.json()["variant"]["pages"]] == [0, 5, 12]
    assert client.post(f"/v2/variants/{v['id']}/page-breaks", json={"expected_revision": 2, "offsets": [0]}).status_code == 422
    assert client.post(f"/v2/variants/{v['id']}/page-breaks", json={"expected_revision": 2, "offsets": [5, 12]}).json()["error"]["code"] == "no_change"
    u = client.post(f"/v2/variants/{v['id']}/undo", json={"expected_revision": 2})
    assert u.json()["variant"]["page_breaks"] == [12] and u.json()["change"]["kind"] == "undo"
    u = client.post(f"/v2/variants/{v['id']}/undo")
    assert u.json()["variant"]["current_text"] == text and u.json()["variant"]["page_breaks"] == [10]
    assert client.post(f"/v2/variants/{v['id']}/undo").json()["error"]["code"] == "nothing_to_undo"


def test_undo_swap_cycle_and_append_only_log(client, make_db, service):
    db_id, _ = make_db("sea", "city")
    g = mk_group(client, db_id, top_n=6)
    t = mk_text(client, "The wind is here.", detect_pages=False)
    v = mk_variant(client, t["id"])
    sp = span_of("The wind is here.", "wind")
    a = cycle(client, v["id"], 0, sp, g["id"]).json()
    sp2 = (sp[0], sp[0] + len(a["change"]["after"]))
    # an edit elsewhere ends the run: the next click on the word is a step of its own (clicks in a row are one step)
    e = client.post(f"/v2/variants/{v['id']}/edit", json={"expected_revision": 1, "char_start": 16 - 4 + len(a["change"]["after"]),
                                                          "char_end": 17 - 4 + len(a["change"]["after"]), "replacement": "!"}).json()
    assert e["change"]["kind"] == "manual"
    b = cycle(client, v["id"], 2, sp2, g["id"]).json()
    assert b["change"]["kind"] == "cycle"
    u1 = client.post(f"/v2/variants/{v['id']}/undo").json()
    assert u1["variant"]["current_text"].count(a["change"]["after"]) == 1 and u1["variant"]["marks"][0]["current"] == a["change"]["after"]
    client.post(f"/v2/variants/{v['id']}/undo")
    u2 = client.post(f"/v2/variants/{v['id']}/undo").json()
    assert u2["variant"]["current_text"] == "The wind is here." and u2["variant"]["marks"] == []
    assert u2["variant"]["group_id"] == g["id"]                  # undo never unbinds
    log = client.get(f"/v2/variants/{v['id']}/changes").json()["changes"]
    assert [c["kind"] for c in log] == ["swap", "manual", "cycle", "undo", "undo", "undo"]
    assert [c["revision"] for c in log] == [1, 2, 3, 4, 5, 6]
    assert [c["undone"] for c in log] == [True, True, True, False, False, False]
    assert log[3]["undoes"] == log[2]["id"] and log[5]["undoes"] == log[0]["id"]
    # state is reproducible from the log and swapping again after undo works with fresh marks
    again = cycle(client, v["id"], 6, sp, g["id"]).json()
    assert again["change"]["kind"] == "swap"
    # the log is append-only in the store
    for sql in ("UPDATE variant_change SET after='x'", "DELETE FROM variant_change"):
        with pytest.raises(Exception) as exc:
            with service.db.tx():
                service.db.conn.execute(sql)
        assert "append-only" in str(exc.value)


def test_mark_indexes_are_stable_order_of_first_change(client, make_db):
    db_id, _ = make_db("sea", "city")
    g = mk_group(client, db_id, top_n=6)
    text = "The wind and the bay."
    t = mk_text(client, text, detect_pages=False)
    v = mk_variant(client, t["id"])
    bay = cycle(client, v["id"], 0, span_of(text, "bay"), g["id"]).json()
    cur = bay["variant"]["current_text"]
    wind = cycle(client, v["id"], 1, span_of(cur, "wind"), g["id"]).json()
    marks = {m["original"]: m for m in wind["variant"]["marks"]}
    assert marks["bay"]["index"] == 0 and marks["wind"]["index"] == 1
    # marks follow their words when text before them changes length
    assert wind["variant"]["current_text"][marks["bay"]["start"]:marks["bay"]["end"]] == marks["bay"]["current"]
    assert wind["variant"]["current_text"][marks["wind"]["start"]:marks["wind"]["end"]] == marks["wind"]["current"]


def test_cycling_keeps_surrounding_whitespace_exactly(client, make_db):
    db_id, _ = make_db("sea", "city")
    g = mk_group(client, db_id, top_n=6)
    text = "\tThe  wind\r\nblows\u0301 \n\n\n over the bay.\r\n"
    t = mk_text(client, text, detect_pages=False)
    v = mk_variant(client, t["id"])
    sp = span_of(text, "wind")
    r = cycle(client, v["id"], 0, sp, g["id"]).json()
    new = r["variant"]["current_text"]
    after = r["change"]["after"]
    assert new == text[:sp[0]] + after + text[sp[1]:]
    assert new.startswith("\tThe  ") and "\r\n" in new and "\n\n\n" in new and "\u0301" in new and new.endswith("bay.\r\n")


def test_variant_group_must_exist_and_trashed_group_refused(client, make_db):
    db_id, _ = make_db("sea")
    g = mk_group(client, db_id)
    t = mk_text(client, "The wind is here.", detect_pages=False)
    assert client.post(f"/v2/texts/{t['id']}/variants", json={"group_id": "grp_nope"}).status_code == 404
    v = mk_variant(client, t["id"])
    client.delete(f"/v2/groups/{g['id']}")
    assert cycle(client, v["id"], 0, span_of("The wind is here.", "wind"), g["id"]).status_code == 404


# ---------------------------------------------------------------- reading a variant at a past revision
def test_variant_read_at_past_revision_matches_snapshots(client, make_db):
    db_id, _ = make_db("sea", "city")
    g = mk_group(client, db_id, top_n=6)
    text = "aaaa wind bbbb\fcccc dddd"
    t = mk_text(client, text)
    v = mk_variant(client, t["id"])
    vid = v["id"]
    get = lambda **q: client.get(f"/v2/variants/{vid}", params=q)
    snaps = [get().json()["variant"]]
    assert snaps[0]["revision"] == 0

    def step(resp):
        assert resp.status_code == 200, resp.text
        snaps.append(get().json()["variant"])

    rev = lambda: len(snaps) - 1
    sp = span_of(text, "wind")
    step(cycle(client, vid, rev(), sp, g["id"]))
    cur = snaps[-1]["current_text"]
    step(client.post(f"/v2/variants/{vid}/edit", json={"expected_revision": rev(), "char_start": 0, "char_end": 4, "replacement": "longer"}))
    step(client.post(f"/v2/variants/{vid}/format", json={"revision": rev(), "runs_set": [{"start": 0, "end": 3, "bold": True}]}))
    step(client.post(f"/v2/variants/{vid}/page-breaks", json={"expected_revision": rev(), "offsets": [5, 12]}))
    step(client.post(f"/v2/variants/{vid}/undo", json={"expected_revision": rev()}))
    step(client.post(f"/v2/variants/{vid}/undo", json={"expected_revision": rev()}))
    step(client.post(f"/v2/variants/{vid}/revert", json={"revision": rev()}))
    assert len({s["current_text"] for s in snaps}) > 2 and cur != text
    current = snaps[-1]
    for n, snap in enumerate(snaps):
        got = get(revision=n).json()["variant"]
        # replayed fields equal the snapshot taken right after that change; identity fields stay as current
        for key in ("revision", "current_text", "page_breaks", "pages", "marks", "can_undo", "format", "pos_overrides", "tokens"):
            assert got[key] == snap[key], (n, key)
        for key in ("id", "name", "group_id", "text_id", "mark_theme", "passage_theme", "updated_at", "change_count", "group_name"):
            assert got[key] == current[key], (n, key)
        assert got["revision"] == n
    # tokens too, and the plain GET is untouched
    assert get(revision=len(snaps) - 1).json() == get().json()
    assert get(revision=0, tokens="false").json()["variant"]["current_text"] == text
    assert "tokens" not in get(revision=0, tokens="false").json()["variant"]


def test_variant_read_at_revision_errors_and_trashed(client):
    t = mk_text(client, "Alpha beta gamma.", detect_pages=False)
    vid = mk_variant(client, t["id"])["id"]
    client.post(f"/v2/variants/{vid}/edit", json={"expected_revision": 0, "char_start": 0, "char_end": 5, "replacement": "Omega"})
    for bad in ("x", "-1", "1.5", "", "1e0"):
        r = client.get(f"/v2/variants/{vid}", params={"revision": bad})
        assert r.status_code == 422 and r.json()["error"]["code"] == "invalid_request" and r.json()["error"]["details"]["field"] == "revision", bad
    r = client.get(f"/v2/variants/{vid}", params={"revision": 2})
    assert r.status_code == 404 and r.json()["error"]["code"] == "revision_not_found"
    assert client.get("/v2/variants/nope", params={"revision": 0}).status_code == 404
    assert client.get(f"/v2/variants/{vid}", params={"revision": 0}).json()["variant"]["current_text"] == "Alpha beta gamma."
    # a trashed variant is as unreadable at a revision as it is plainly
    assert client.delete(f"/v2/variants/{vid}").status_code == 200
    plain = client.get(f"/v2/variants/{vid}")
    assert client.get(f"/v2/variants/{vid}", params={"revision": 0}).status_code == plain.status_code


def test_redo_puts_back_undone_changes_in_order_and_new_work_ends_the_line(client, make_db):
    db_id, _ = make_db("sea", "city")
    g = mk_group(client, db_id, top_n=6)
    t = mk_text(client, "The wind is here.", detect_pages=False)
    v = mk_variant(client, t["id"])
    vid = v["id"]
    assert client.post(f"/v2/variants/{vid}/redo").json()["error"]["code"] == "nothing_to_redo"
    assert client.get(f"/v2/variants/{vid}").json()["variant"]["can_redo"] is False
    sp = span_of("The wind is here.", "wind")
    a = cycle(client, vid, 0, sp, g["id"]).json()
    sp2 = (sp[0], sp[0] + len(a["change"]["after"]))
    b = client.post(f"/v2/variants/{vid}/edit", json={"expected_revision": 1, "char_start": 0, "char_end": 3, "replacement": "A"}).json()
    after_b = b["variant"]
    client.post(f"/v2/variants/{vid}/undo")
    u2 = client.post(f"/v2/variants/{vid}/undo").json()
    assert u2["variant"]["current_text"] == "The wind is here." and u2["variant"]["can_redo"] is True
    r1 = client.post(f"/v2/variants/{vid}/redo", json={"expected_revision": 4}).json()
    assert r1["change"]["kind"] == "redo" and r1["variant"]["current_text"] == a["variant"]["current_text"]
    assert r1["variant"]["marks"] == a["variant"]["marks"] and r1["variant"]["can_redo"] is True
    r2 = client.post(f"/v2/variants/{vid}/redo").json()
    assert r2["variant"]["current_text"] == after_b["current_text"] and r2["variant"]["marks"] == after_b["marks"]
    assert r2["variant"]["can_redo"] is False and r2["variant"]["can_undo"] is True
    assert client.post(f"/v2/variants/{vid}/redo").json()["error"]["code"] == "nothing_to_redo"
    # a redone change can be undone again, and the log says which changes are in force
    u3 = client.post(f"/v2/variants/{vid}/undo").json()
    assert u3["variant"]["current_text"] == a["variant"]["current_text"] and u3["variant"]["can_redo"] is True
    log = client.get(f"/v2/variants/{vid}/changes").json()["changes"]
    assert [c["kind"] for c in log] == ["swap", "manual", "undo", "undo", "redo", "redo", "undo"]
    assert [c["undone"] for c in log][:2] == [False, True]
    # new work after an undo ends the redo line
    new = client.post(f"/v2/variants/{vid}/edit", json={"expected_revision": 7, "char_start": 0, "char_end": 3, "replacement": "One"})
    assert new.status_code == 200 and new.json()["variant"]["can_redo"] is False
    assert client.post(f"/v2/variants/{vid}/redo").json()["error"]["code"] == "nothing_to_redo"
    # a stale revision is refused
    client.post(f"/v2/variants/{vid}/undo")
    assert client.post(f"/v2/variants/{vid}/redo", json={"expected_revision": 1}).status_code == 409


def test_redo_covers_format_page_breaks_and_survives_reopening_the_log(client):
    text = "aaaa bbbbcccc dddd"
    t = mk_text(client, text)
    v = mk_variant(client, t["id"])
    vid = v["id"]
    client.post(f"/v2/variants/{vid}/page-breaks", json={"expected_revision": 0, "offsets": [5, 10]})
    client.post(f"/v2/variants/{vid}/format", json={"revision": 1, "block": {"size": 22}})
    client.post(f"/v2/variants/{vid}/undo")
    client.post(f"/v2/variants/{vid}/undo")
    r = client.post(f"/v2/variants/{vid}/redo").json()
    assert r["variant"]["page_breaks"] == [5, 10] and r["variant"]["format"]["block"].get("size") != 22
    r = client.post(f"/v2/variants/{vid}/redo").json()
    assert r["variant"]["format"]["block"]["size"] == 22
    # replaying the stored log (a fresh read) reproduces the same state, and an older revision still reads
    again = client.get(f"/v2/variants/{vid}").json()["variant"]
    assert again["format"] == r["variant"]["format"] and again["page_breaks"] == [5, 10] and again["can_redo"] is False
    old = client.get(f"/v2/variants/{vid}?revision=3").json()["variant"]
    assert old["page_breaks"] == [5, 10] and old["format"]["block"].get("size") != 22


OMNIBUS = ('"To see my love suffices me."\n--Ballades in Blue China.\n\n\nSome men to carriages aspire;\nOn some the costly hansoms wait;\n'
           'Some seek a fly, on job or hire;\nSome mount the trotting steed, elate.\n\nI mark, untroubled by desire,\n'
           'Lucullus\' phaeton and its freight.\n\n\nPrincess, your splendour you require,\nI, my simplicity; agree')


def test_an_epigraph_before_the_poem_is_not_a_page_of_its_own(client):
    """Ballade of an Omnibus opened in Compose with only its epigraph: two blank lines after it counted as a page break."""
    t = mk_text(client, OMNIBUS, title="Ballade")
    assert t["page_breaks"] == [OMNIBUS.index("Princess")]          # the later run of blank lines still starts a page
    pages = client.get(f"/v2/texts/{t['id']}").json()["text"]["pages"]
    assert len(pages) == 2 and pages[0]["char_end"] > OMNIBUS.index("Some mount")  # page 1 holds the epigraph and the stanzas
    # a short first page that ends in a form feed is the writer's own page and stays
    assert mk_text(client, '"Epigraph."\n\f' + "Body line one\nBody line two", title="x")["page_breaks"] == [len('"Epigraph."\n\f')]
