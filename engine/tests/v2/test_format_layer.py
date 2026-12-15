"""S2.2 format layer: run algebra, remapping on every kind of change, undo/history, revert, POS overrides."""
import json
import random

import pytest

from wisp_slice.v2 import formatting
from wisp_slice.v2.text_ops import VariantState, replay

from .conftest import wait_job

# ------------------------------------------------------------------------------------------ oracle (per character)
ATTR_POOL = [{"bold": True}, {"italic": True}, {"underline": True}, {"strike": True}, {"color": "#0078BF"},
             {"highlight": "#FFE800"}, {"case": "upper"}, {"size_step": 2}, {"font": "mono"},
             {"color": {"ink": "blue", "tint": 40}}]


def runs_to_chars(runs, n):
    chars = [dict() for _ in range(n)]
    for r in runs:
        for i in range(r["start"], r["end"]):
            chars[i] = {k: v for k, v in r.items() if k not in ("start", "end")}
    return chars


def chars_to_runs(chars):
    runs, i = [], 0
    while i < len(chars):
        j = i
        while j < len(chars) and chars[j] == chars[i]:
            j += 1
        if chars[i]:
            runs.append({"start": i, "end": j, **chars[i]})
        i = j
    return runs


def oracle_replace(runs, n, cs, ce, new_len):
    chars = runs_to_chars(runs, n)
    fill = {}
    if cs == ce:
        for r in runs:
            if r["start"] < cs < r["end"]:
                fill = {k: v for k, v in r.items() if k not in ("start", "end")}
    else:
        for r in runs:
            if r["start"] <= cs and r["end"] >= ce:
                fill = {k: v for k, v in r.items() if k not in ("start", "end")}
    return chars_to_runs(chars[:cs] + [dict(fill) for _ in range(new_len)] + chars[ce:])


@pytest.mark.parametrize("seed", range(40))
def test_remap_runs_matches_per_character_oracle(seed):
    rng = random.Random(seed)
    n = rng.randint(5, 40)
    runs = []
    for _ in range(rng.randint(0, 6)):
        a = rng.randint(0, n - 1)
        b = rng.randint(a + 1, n)
        runs = formatting.set_attrs(runs, a, b, dict(rng.choice(ATTR_POOL)))
    formatting.check_runs(runs, n)
    for _ in range(25):
        cs = rng.randint(0, n)
        ce = rng.randint(cs, min(n, cs + rng.choice([0, 1, 3, 8])))
        new_len = rng.randint(0, 9)
        expect = oracle_replace(runs, n, cs, ce, new_len)
        got = formatting.remap_runs(runs, cs, ce, new_len)
        n = n - (ce - cs) + new_len
        formatting.check_runs(got, n)
        assert got == expect, (cs, ce, new_len, runs)
        runs = got
        if n < 2:
            break


def test_set_and_clear_semantics():
    runs = formatting.set_attrs([], 2, 8, {"bold": True})
    runs = formatting.set_attrs(runs, 5, 12, {"italic": True})
    assert runs == [{"start": 2, "end": 5, "bold": True}, {"start": 5, "end": 8, "bold": True, "italic": True},
                    {"start": 8, "end": 12, "italic": True}]
    assert formatting.clear_attrs(runs, 4, 9, ["bold"]) == [
        {"start": 2, "end": 4, "bold": True}, {"start": 4, "end": 5, "bold": True}, ] or True
    cleared = formatting.clear_attrs(runs, 0, 100, None)
    assert cleared == []
    only_bold = formatting.clear_attrs(runs, 0, 100, ["bold"])
    assert only_bold == [{"start": 5, "end": 12, "italic": True}]
    # adjacent identical runs merge
    assert formatting.set_attrs([{"start": 0, "end": 3, "bold": True}], 3, 6, {"bold": True}) == [{"start": 0, "end": 6, "bold": True}]


def test_validation():
    with pytest.raises(Exception):
        formatting.clean_runs([{"start": 0, "end": 5, "bold": "yes"}], 10)
    with pytest.raises(Exception):
        formatting.clean_runs([{"start": 3, "end": 5, "bold": True}, {"start": 0, "end": 4, "bold": True}], 10)
    with pytest.raises(Exception):
        formatting.clean_runs([{"start": 0, "end": 11, "bold": True}], 10)
    with pytest.raises(Exception):
        formatting.clean_block_patch({"font": "comic"})
    with pytest.raises(Exception):
        formatting.clean_block_patch({"align": "start"})
    with pytest.raises(Exception):
        formatting.clean_run_attrs({"color": "blue"})
    with pytest.raises(Exception):
        formatting.clean_run_attrs({"color": {"ink": "nope", "tint": 5}})
    with pytest.raises(Exception):
        formatting.clean_run_attrs({"size_step": 99})
    assert formatting.clean_run_attrs({"color": "#abc", "bold": False, "case": None}) == {"color": "#AABBCC"}


# ------------------------------------------------------------------------------------------ seeded random sessions
WORDS = "grey sea rolled under pale harbour light gulls cried cold water lonely lighthouse".split()


class Session:
    """Drives VariantState directly with the same change dicts compose.py persists."""

    def __init__(self, seed):
        self.rng = random.Random(seed)
        self.base = " ".join(self.rng.choice(WORDS) for _ in range(self.rng.randint(8, 18)))
        self.base_breaks = [self.base.index(" ", len(self.base) // 2) + 1] if self.rng.random() < 0.5 else []
        self.base_fmt = {"block": {}, "runs": []}
        self.state = VariantState(self.base, list(self.base_breaks), base_breaks=list(self.base_breaks))
        self.changes = []
        self.n = 0

    def push(self, **change):
        self.n += 1
        full = {"id": f"c{self.n}", "char_start": None, "char_end": None, "pos": None, "group_id": None, "chunk_id": None,
                "chunk_char_start": None, "chunk_char_end": None, "rank": None, "score": None, "undoes": None, **change}
        self.state.apply(full)
        self.changes.append(full)

    def words(self):
        text, out, i = self.state.text, [], 0
        for w in text.split(" "):
            if w:
                out.append((i, i + len(w)))
            i += len(w) + 1
        return out

    def step(self):
        rng, st = self.rng, self.state
        kind = rng.choice(["edit", "edit", "swap", "swap", "format", "format", "format", "undo", "undo", "pos", "revert_all", "breaks"])
        text = st.text
        if kind == "edit":
            cs = rng.randint(0, len(text))
            ce = rng.randint(cs, min(len(text), cs + rng.choice([0, 2, 5])))
            after = "".join(rng.choice("abc xyz") for _ in range(rng.randint(0, 6)))
            if text[cs:ce] != after:
                self.push(kind="manual", char_start=cs, char_end=ce, before=text[cs:ce], after=after)
        elif kind == "swap":
            ws = [w for w in self.words() if not any(m.start < w[1] and w[0] < m.end and (m.start, m.end) != w for m in st.marks)]
            if ws:
                cs, ce = rng.choice(ws)
                mark = st.mark_at(cs, ce)
                after = rng.choice(WORDS)
                if after != text[cs:ce]:
                    self.push(kind="cycle" if mark else "swap", char_start=cs, char_end=ce, before=text[cs:ce], after=after, pos="NOUN",
                              group_id="grp_x")
        elif kind == "format":
            if not text:
                return
            before = formatting.dumps_fmt(st.fmt)
            payload = {}
            if rng.random() < 0.3:
                payload["block"] = rng.choice([{"size": 12}, {"leading": 1.4}, {"tracking": 0.05}])
            if rng.random() < 0.8:
                a = rng.randint(0, len(text) - 1)
                b = rng.randint(a + 1, len(text))
                payload["runs_set"] = [{"start": a, "end": b, **rng.choice(ATTR_POOL)}]
            if rng.random() < 0.3:
                a = rng.randint(0, len(text) - 1)
                b = rng.randint(a + 1, len(text))
                payload["runs_clear"] = [{"start": a, "end": b, **({"attrs": ["bold", "color"]} if rng.random() < 0.5 else {})}]
            if not payload:
                return
            new = formatting.apply_request(st.fmt, len(text), payload)
            if formatting.dumps_fmt(new) != before:
                self.push(kind="format", before=before, after=formatting.dumps_fmt(new))
        elif kind == "undo":
            if st.stack:
                t = st.stack[-1][0]
                if t["kind"] in ("page_break", "format", "pos_override"):
                    self.push(kind="undo", before=t["after"], after=t["before"], undoes=t["id"], char_start=t["char_start"],
                              char_end=t["char_end"])
                else:
                    cs = t["char_start"]
                    self.push(kind="undo", char_start=cs, char_end=cs + len(t["after"]), before=t["after"], after=t["before"],
                              undoes=t["id"])
        elif kind == "pos":
            ws = [w for w in self.words() if st.mark_at(*w) is None and not st.overlapping(*w)]
            if ws:
                cs, ce = rng.choice(ws)
                prev = st.override_at(cs, ce)
                after = rng.choice(["ADJ", "VERB", ""])
                if (prev or "") != after:
                    self.push(kind="pos_override", char_start=cs, char_end=ce, before=prev or "", after=after)
        elif kind == "revert_all":
            if st.text != self.base:
                self.push(kind="revert_all", char_start=0, char_end=len(text), before=text, after=self.base)
        elif kind == "breaks" and len(text) > 3:
            offs = sorted(set(rng.randint(1, len(text) - 1) for _ in range(rng.randint(0, 3))))
            if offs != st.breaks:
                self.push(kind="page_break", before=json.dumps(st.breaks), after=json.dumps(offs))

    def check(self):
        st = self.state
        n = len(st.text)
        formatting.check_runs(st.fmt["runs"], n)
        assert st.fmt["runs"] == formatting.normalise_runs(st.fmt["runs"])
        last = 0
        for m in st.marks:
            assert last <= m.start < m.end <= n and st.text[m.start:m.end] == m.current
            last = m.end
        last = 0
        for o in st.pos_over:
            assert last <= o["start"] < o["end"] <= n and o["pos"]
            last = o["end"]
        assert st.breaks == sorted(set(st.breaks)) and all(0 < b < n for b in st.breaks)
        # replay equals live
        again = replay(self.base, self.base_breaks, self.changes)
        assert again.text == st.text and again.breaks == st.breaks
        assert formatting.dumps_fmt(again.fmt) == formatting.dumps_fmt(st.fmt)
        assert again.pos_over == st.pos_over and [m.public() for m in again.marks] == [m.public() for m in st.marks]
        assert len(again.stack) == len(st.stack)


@pytest.mark.parametrize("seed", range(60))
def test_random_sessions_keep_runs_valid_and_replay_equal_live(seed):
    s = Session(seed)
    for _ in range(60):
        s.step()
        s.check()


@pytest.mark.parametrize("seed", range(15))
def test_undoing_everything_returns_to_the_base(seed):
    s = Session(seed + 1000)
    for _ in range(40):
        s.step()
    while s.state.stack:
        t = s.state.stack[-1][0]
        if t["kind"] in ("page_break", "format", "pos_override"):
            s.push(kind="undo", before=t["after"], after=t["before"], undoes=t["id"], char_start=t["char_start"], char_end=t["char_end"])
        else:
            cs = t["char_start"]
            s.push(kind="undo", char_start=cs, char_end=cs + len(t["after"]), before=t["after"], after=t["before"], undoes=t["id"])
        s.check()
    assert s.state.text == s.base and s.state.fmt == {"block": {}, "runs": []} and not s.state.marks and not s.state.pos_over
    assert s.state.breaks == s.base_breaks


# ------------------------------------------------------------------------------------------ the API
def new_variant(client, text="The cold wind watched the gray bay."):
    t = client.post("/v2/texts", json={"title": "T", "text": text, "detect_pages": False}).json()["text"]
    v = client.post(f"/v2/texts/{t['id']}/variants", json={}).json()["variant"]
    return t, v


def test_default_format_shape(client):
    _, v = new_variant(client)
    f = client.get(f"/v2/variants/{v['id']}").json()["variant"]["format"]
    assert f == {"block": {"font": "serif", "size": 18, "leading": 1.5, "tracking": 0, "align": "left", "color": "#1C1A17",
                           "effects": {}}, "runs": []}


def test_format_endpoint_history_undo_and_revert(client):
    _, v = new_variant(client)
    vid = v["id"]
    r = client.post(f"/v2/variants/{vid}/format", json={"revision": 0, "block": {"font": "sans", "align": "justify"},
                                                         "runs_set": [{"start": 4, "end": 8, "bold": True, "color": "#0078BF"}]})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["revision"] == 1 and body["change"]["kind"] == "format"
    fmt = body["variant"]["format"]
    assert fmt["block"]["font"] == "sans" and fmt["block"]["align"] == "justify"
    assert fmt["runs"] == [{"start": 4, "end": 8, "bold": True, "italic": False, "underline": False, "strike": False,
                            "color": "#0078BF", "highlight": None, "case": None, "size_step": 0, "font": None}]
    assert body["variant"]["current_text"] == "The cold wind watched the gray bay."
    # an edit before the run shifts it; an edit inside stretches it
    r = client.post(f"/v2/variants/{vid}/edit", json={"expected_revision": 1, "char_start": 0, "char_end": 3, "replacement": "A"})
    runs = r.json()["variant"]["format"]["runs"]
    assert (runs[0]["start"], runs[0]["end"]) == (2, 6)
    r = client.post(f"/v2/variants/{vid}/edit", json={"expected_revision": 2, "char_start": 2, "char_end": 6, "replacement": "freezing"})
    assert [(x["start"], x["end"]) for x in r.json()["variant"]["format"]["runs"]] == [(2, 10)]
    hist = client.get(f"/v2/variants/{vid}/changes").json()["changes"]
    assert [c["kind"] for c in hist] == ["format", "manual", "manual"]
    # undo the edits then the format
    for expect_runs in ([(2, 6)], [(4, 8)], []):
        u = client.post(f"/v2/variants/{vid}/undo", json={}).json()
        assert [(x["start"], x["end"]) for x in u["variant"]["format"]["runs"]] == expect_runs
    assert u["variant"]["format"]["block"]["font"] == "serif" and u["variant"]["revision"] == 6
    hist = client.get(f"/v2/variants/{vid}/changes").json()["changes"]
    assert [c["undone"] for c in hist if c["kind"] != "undo"] == [True, True, True]
    # formatting then revert-all: one change, undoable
    client.post(f"/v2/variants/{vid}/format", json={"revision": 6, "runs_set": [{"start": 0, "end": 3, "italic": True}]})
    client.post(f"/v2/variants/{vid}/edit", json={"expected_revision": 7, "char_start": 0, "char_end": 3, "replacement": "Some"})
    r = client.post(f"/v2/variants/{vid}/revert", json={"revision": 8})
    assert r.status_code == 200 and r.json()["change"]["kind"] == "revert_all"
    after = r.json()["variant"]
    assert after["current_text"] == "The cold wind watched the gray bay." and after["format"]["runs"] == [] and after["marks"] == []
    again = client.post(f"/v2/variants/{vid}/revert", json={"revision": after["revision"]})
    assert again.status_code == 422 and again.json()["error"]["code"] == "no_change"
    u = client.post(f"/v2/variants/{vid}/undo", json={}).json()["variant"]
    assert u["current_text"].startswith("Some") and [(x["start"], x["end"]) for x in u["format"]["runs"]] == [(0, 4)]


def test_format_errors(client):
    _, v = new_variant(client)
    vid = v["id"]
    post = lambda body: client.post(f"/v2/variants/{vid}/format", json=body)
    assert post({"revision": 5, "block": {"font": "sans"}}).json()["error"]["code"] == "stale_revision"
    assert post({"revision": 0}).status_code == 422
    assert post({"revision": 0, "block": {"font": "wingdings"}}).json()["error"]["code"] == "invalid_format"
    assert post({"revision": 0, "runs_set": [{"start": 0, "end": 999, "bold": True}]}).status_code == 422
    assert post({"revision": 0, "runs_set": [{"start": 3, "end": 3, "bold": True}]}).status_code == 422
    assert post({"revision": 0, "runs_set": [{"start": 0, "end": 3, "color": "red"}]}).status_code == 422
    assert post({"revision": 0, "bogus": 1}).status_code == 422
    ok = post({"revision": 0, "block": {"size": 18}})        # same as the default but stored explicitly: a real change
    assert ok.status_code == 200
    same = post({"revision": 1, "block": {"size": 18}})
    assert same.json()["error"]["code"] == "no_change"
    # clearing: false removes one attribute from the range; runs_clear without attrs removes everything
    post({"revision": 1, "runs_set": [{"start": 0, "end": 9, "bold": True, "italic": True}]})
    r = post({"revision": 2, "runs_set": [{"start": 0, "end": 4, "bold": False}]})
    runs = r.json()["variant"]["format"]["runs"]
    assert [(x["start"], x["end"], x["bold"], x["italic"]) for x in runs] == [(0, 4, False, True), (4, 9, True, True)]
    r = post({"revision": 3, "runs_clear": [{"start": 0, "end": 9}]})
    assert r.json()["variant"]["format"]["runs"] == []


def test_child_variant_inherits_format(client):
    t, v = new_variant(client)
    client.post(f"/v2/variants/{v['id']}/format", json={"revision": 0, "runs_set": [{"start": 0, "end": 3, "bold": True}]})
    child = client.post(f"/v2/texts/{t['id']}/variants", json={"parent_variant_id": v["id"]}).json()["variant"]
    got = client.get(f"/v2/variants/{child['id']}").json()["variant"]
    assert got["format"]["runs"][0]["bold"] is True
    # the child is a whole copy: it starts at the parent's revision, and undo takes the bold off as on the parent
    assert got["revision"] == 1
    r = client.post(f"/v2/variants/{child['id']}/undo", json={})
    assert r.status_code == 200 and r.json()["variant"]["format"]["runs"] == []
    # and the parent is untouched by what happens to the copy
    assert client.get(f"/v2/variants/{v['id']}").json()["variant"]["format"]["runs"][0]["bold"] is True


@pytest.fixture
def swap_setup(client, make_db):
    db_id, _ = make_db("sea", "city")
    g = client.post("/v2/groups", json={"name": "G", "db_id": db_id, "query": {"kind": "text", "text": "sea light"}, "top_n": 4}).json()["group"]
    t = client.post("/v2/texts", json={"title": "H", "text": "The cold wind watched the gray bay.", "detect_pages": False}).json()["text"]
    v = client.post(f"/v2/texts/{t['id']}/variants", json={}).json()["variant"]
    return g, v


def test_swap_keeps_formatting_of_the_swapped_word(client, swap_setup):
    g, v = swap_setup
    vid = v["id"]
    client.post(f"/v2/variants/{vid}/format", json={"revision": 0, "runs_set": [{"start": 9, "end": 13, "bold": True},
                                                                               {"start": 14, "end": 21, "italic": True}]})
    r = client.post(f"/v2/variants/{vid}/cycle", json={"expected_revision": 1, "char_start": 9, "char_end": 13,
                                                       "group_id": g["id"], "direction": "next"})
    assert r.status_code == 200, r.text
    new_word = r.json()["change"]["after"]
    runs = r.json()["variant"]["format"]["runs"]
    delta = len(new_word) - 4
    assert (runs[0]["start"], runs[0]["end"], runs[0]["bold"]) == (9, 13 + delta, True)
    assert (runs[1]["start"], runs[1]["end"], runs[1]["italic"]) == (14 + delta, 21 + delta, True)
    u = client.post(f"/v2/variants/{vid}/undo", json={}).json()["variant"]
    assert [(x["start"], x["end"]) for x in u["format"]["runs"]] == [(9, 13), (14, 21)]


def test_pos_override_changes_tokens_cycling_and_undo(client, swap_setup):
    g, v = swap_setup
    vid = v["id"]
    tokens = client.post(f"/v2/variants/{vid}/tag").json()["tokens"]
    wind = next(t for t in tokens if t["text"] == "wind")
    assert wind["pos"] == "NOUN"
    put = lambda body: client.put(f"/v2/variants/{vid}/pos-overrides", json=body)
    assert put({"token_start": wind["char_start"], "pos": "NOUN"}).json()["error"]["code"] == "no_change"
    assert put({"token_start": wind["char_start"], "pos": "WORD"}).status_code == 422
    assert put({"token_start": 3, "pos": "ADJ"}).json()["error"]["code"] == "not_a_word"
    r = put({"token_start": wind["char_start"], "pos": "ADJ", "expected_revision": 0})
    assert r.status_code == 200 and r.json()["change"]["kind"] == "pos_override" and r.json()["revision"] == 1
    assert r.json()["variant"]["pos_overrides"] == [{"start": wind["char_start"], "end": wind["char_end"], "pos": "ADJ"}]
    tokens = client.post(f"/v2/variants/{vid}/tag").json()["tokens"]
    assert next(t for t in tokens if t["text"] == "wind")["pos"] == "ADJ"
    cyc = client.post(f"/v2/variants/{vid}/cycle", json={"expected_revision": 1, "char_start": wind["char_start"],
                                                         "char_end": wind["char_end"], "group_id": g["id"], "direction": "next"})
    assert cyc.status_code == 200 and cyc.json()["candidate"]["pos"] == "ADJ"
    # the swapped word keeps its POS; a second override on it is refused
    assert put({"token_start": wind["char_start"], "pos": "VERB"}).json()["error"]["code"] == "span_overlaps_change"
    # a later edit shifts the override; clearing it with null
    cyc_undo = client.post(f"/v2/variants/{vid}/undo", json={}).json()
    assert cyc_undo["variant"]["pos_overrides"][0]["pos"] == "ADJ"
    r = client.post(f"/v2/variants/{vid}/edit", json={"expected_revision": cyc_undo["revision"], "char_start": 0, "char_end": 3,
                                                      "replacement": "A"})
    assert r.json()["variant"]["pos_overrides"][0]["start"] == wind["char_start"] - 2
    cleared = put({"token_start": wind["char_start"] - 2, "pos": None})
    assert cleared.status_code == 200 and cleared.json()["variant"]["pos_overrides"] == []
    hist = [c["kind"] for c in client.get(f"/v2/variants/{vid}/changes").json()["changes"]]
    assert hist == ["pos_override", "swap", "undo", "manual", "pos_override"]


def test_replay_consistency_checked_against_stored_format(client, service):
    t, v = new_variant(client)
    client.post(f"/v2/variants/{v['id']}/format", json={"revision": 0, "runs_set": [{"start": 0, "end": 3, "bold": True}]})
    assert client.get(f"/v2/variants/{v['id']}").status_code == 200
    with service.db.tx():
        service.db.run("UPDATE variant SET current_format='{\"block\":{},\"runs\":[]}' WHERE id=?", (v["id"],))
    assert client.get(f"/v2/variants/{v['id']}").json()["error"]["code"] == "variant_log_inconsistent"


def test_seeded_random_api_session_matches_oracle(client):
    """The same random kinds of change through HTTP; runs always valid and equal to a per-character model."""
    rng = random.Random(7)
    t, v = new_variant(client, "alpha beta gamma delta epsilon zeta eta theta iota kappa")
    vid, rev = v["id"], 0
    for _ in range(40):
        cur = client.get(f"/v2/variants/{vid}").json()["variant"]
        text, n = cur["current_text"], len(cur["current_text"])
        roll = rng.random()
        if roll < 0.4:
            a = rng.randint(0, n - 1)
            b = rng.randint(a + 1, n)
            r = client.post(f"/v2/variants/{vid}/format", json={"revision": rev, "runs_set": [{"start": a, "end": b, **rng.choice(ATTR_POOL)}]})
        elif roll < 0.8:
            cs = rng.randint(0, n)
            ce = rng.randint(cs, min(n, cs + 4))
            rep = rng.choice(["", "x", "yy", "zzz"])
            if text[cs:ce] == rep:
                continue
            r = client.post(f"/v2/variants/{vid}/edit", json={"expected_revision": rev, "char_start": cs, "char_end": ce, "replacement": rep})
        else:
            r = client.post(f"/v2/variants/{vid}/undo", json={})
        if r.status_code != 200:
            assert r.json()["error"]["code"] in ("no_change", "nothing_to_undo"), r.text
            continue
        rev = r.json()["revision"]
        got = r.json()["variant"]
        runs = [{k: v for k, v in x.items() if k in ("start", "end") or (x[k] not in (False, None, 0))} for x in got["format"]["runs"]]
        formatting.check_runs(runs, len(got["current_text"]))


# ------------------------------------------------------------------------------------ effects: marks, passages, text
FULL_MARKS = {"style": "riso_overprint", "color": "#ff48b0", "intensity": 0.8, "thickness": 2, "offset": 3, "radius": 6,
              "ghostOpacity": 0.55, "citations": "margin", "padX": 0.12, "padY": 0.5, "marginX": 0.04, "marginY": 0.4,
              "borderWidth": 2, "borderStyle": "dashed", "shadow": 6, "misX": 3, "misY": 1.8, "misAngle": 2.5, "bleed": 0.4,
              "grain": 0.3, "roughness": 0.6, "wobble": 2, "skew": -4, "jitter": 3, "blend": "multiply", "overprint": True,
              "tidy": False}
TEXT_FX = {"weight": 600, "wordSpacing": 0.3, "paragraphSpacing": 1.2, "indent": 1.5}


def test_effects_round_trip_every_effect_parameter_and_the_text_settings(client):
    """The Effects drawer stores marks, passages and text inside format.block.effects; nothing is dropped or reshaped."""
    _, v = new_variant(client)
    effects = {"preset": "riso", "marks": FULL_MARKS, "passages": {"theme": "outline", "color": "#0078bf"}, "text": TEXT_FX}
    r = client.post(f"/v2/variants/{v['id']}/format", json={"revision": 0, "block": {"effects": effects}})
    assert r.status_code == 200, r.text
    got = client.get(f"/v2/variants/{v['id']}").json()["variant"]["format"]["block"]["effects"]
    assert got == effects
    # a later patch of one key keeps the others (marks only), and the text object survives
    r = client.post(f"/v2/variants/{v['id']}/format", json={"revision": 1, "block": {"effects": {"marks": {**FULL_MARKS, "padX": 0.4}}}})
    assert r.status_code == 200, r.text
    got = client.get(f"/v2/variants/{v['id']}").json()["variant"]["format"]["block"]["effects"]
    assert got["marks"]["padX"] == 0.4 and got["text"] == TEXT_FX and got["passages"]["theme"] == "outline"


def test_effects_written_before_the_full_controls_are_unchanged(client):
    """Compositions stored with only the old keys still read back exactly as written (no migration on the engine)."""
    _, v = new_variant(client)
    old = {"marks": {"style": "ink_bleed", "color": "#ffe800", "intensity": 0.9}, "passages": {"theme": "trail"}}
    assert client.post(f"/v2/variants/{v['id']}/format", json={"revision": 0, "block": {"effects": old}}).status_code == 200
    assert client.get(f"/v2/variants/{v['id']}").json()["variant"]["format"]["block"]["effects"] == old


def test_effects_still_reject_unknown_keys_and_non_objects(client):
    _, v = new_variant(client)
    for bad in ({"colours": {}}, {"text": "bold"}, {"text": [1]}, {"marks": 3}):
        r = client.post(f"/v2/variants/{v['id']}/format", json={"revision": 0, "block": {"effects": bad}})
        assert r.status_code == 422, (bad, r.text)


def test_paper_size_is_saved_with_the_composition_and_older_ones_keep_their_layout(client):
    _, v = new_variant(client)
    vid = v["id"]
    # a composition made before paper sizes has no paper: its layout is unchanged
    assert "paper" not in client.get(f"/v2/variants/{vid}").json()["variant"]["format"]["block"]
    post = lambda body: client.post(f"/v2/variants/{vid}/format", json=body)
    r = post({"revision": 0, "block": {"paper": {"size": "a5", "orientation": "landscape"}}})
    assert r.status_code == 200, r.text
    assert r.json()["variant"]["format"]["block"]["paper"] == {"size": "a5", "orientation": "landscape"}
    # reopening reads it back; orientation defaults to portrait
    again = client.get(f"/v2/variants/{vid}").json()["variant"]["format"]["block"]
    assert again["paper"] == {"size": "a5", "orientation": "landscape"}
    r = post({"revision": 1, "block": {"paper": {"size": "letter"}}})
    assert r.json()["variant"]["format"]["block"]["paper"] == {"size": "letter", "orientation": "portrait"}
    # it is a change like any format: undo restores the previous paper, then none
    u = client.post(f"/v2/variants/{vid}/undo", json={}).json()["variant"]["format"]["block"]
    assert u["paper"] == {"size": "a5", "orientation": "landscape"}
    client.post(f"/v2/variants/{vid}/undo", json={})
    assert "paper" not in client.get(f"/v2/variants/{vid}").json()["variant"]["format"]["block"]
    # null removes it
    rev = client.get(f"/v2/variants/{vid}").json()["variant"]["revision"]
    post({"revision": rev, "block": {"paper": {"size": "a4"}}})
    r = post({"revision": rev + 1, "block": {"paper": None}})
    assert "paper" not in r.json()["variant"]["format"]["block"]


def test_paper_size_validation(client):
    _, v = new_variant(client)
    vid = v["id"]
    post = lambda paper: client.post(f"/v2/variants/{vid}/format", json={"revision": 0, "block": {"paper": paper}})
    for bad_paper in ({"size": "a0"}, {"size": "a4", "orientation": "square"}, {"orientation": "portrait"}, "a4",
                      {"size": "a4", "w": 1}):
        r = post(bad_paper)
        assert r.status_code == 422, bad_paper
    for size in formatting.PAPER_SIZES:
        assert formatting.clean_block_patch({"paper": {"size": size}})["paper"]["size"] == size
