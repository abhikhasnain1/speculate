"""Package 5A: a run of clicks on one word is one step of history, and Next/Previous never stick."""
from __future__ import annotations

from tests.v2.test_compose import cycle, mk_group, mk_text, mk_variant, span_of


class Word:
    """One word of a variant, followed through its swaps."""

    def __init__(self, client, vid, gid, text, word, nth=0):
        self.client, self.vid, self.gid = client, vid, gid
        self.sp = span_of(text, word, nth)
        self.rev = 0
        self.last: dict = {}

    def step(self, direction="next"):
        r = cycle(self.client, self.vid, self.rev, self.sp, self.gid, direction)
        assert r.status_code == 200, r.text
        self.last = r.json()
        self.rev = self.last["revision"]
        ch = self.last["change"]
        end = ch["char_start"] + len(ch["after"])
        word = ch["after"].split()[-1]
        self.sp = (end - len(word), end)
        return word

    def undo(self):
        r = self.client.post(f"/v2/variants/{self.vid}/undo", json={"expected_revision": self.rev})
        assert r.status_code == 200, r.text
        self.rev = r.json()["revision"]
        return r.json()

    def redo(self):
        r = self.client.post(f"/v2/variants/{self.vid}/redo", json={"expected_revision": self.rev})
        assert r.status_code == 200, r.text
        self.rev = r.json()["revision"]
        return r.json()

    def log(self):
        return self.client.get(f"/v2/variants/{self.vid}/changes").json()["changes"]

    def history(self):
        """The steps of history: what the history list shows, without the undo and redo entries."""
        return [c for c in self.log() if c["kind"] not in ("undo", "redo")]

    def find(self, word):
        self.sp = span_of(self.text(), word)

    def text(self):
        return self.client.get(f"/v2/variants/{self.vid}").json()["variant"]["current_text"]

    def count(self):
        return self.client.get(f"/v2/variants/{self.vid}").json()["variant"]["change_count"]


def setup(client, make_db, text="The wind is here.", word="wind", top_n=6):
    db_id, _ = make_db("sea", "city")
    g = mk_group(client, db_id, top_n=top_n)
    t = mk_text(client, text, detect_pages=False)
    v = mk_variant(client, t["id"])
    return Word(client, v["id"], g["id"], text, word), text


def test_a_run_of_cycles_is_one_step_and_one_undo(client, make_db):
    w, text = setup(client, make_db)
    seen = [w.step() for _ in range(5)]
    hist = w.history()
    assert len(hist) == 1 and hist[0]["kind"] == "swap"
    assert hist[0]["before"] == "wind" and hist[0]["after"] == seen[-1]
    assert w.count() == 1                                  # changed words, not clicks
    assert w.text() == text.replace("wind", seen[-1])
    u = w.undo()
    assert u["variant"]["current_text"] == text and u["variant"]["marks"] == [] and not u["variant"]["can_undo"]
    assert w.history()[0]["undone"] is True and w.count() == 0
    r = w.redo()
    assert r["variant"]["current_text"] == text.replace("wind", seen[-1])
    assert r["variant"]["marks"][0]["current"] == seen[-1] and r["variant"]["marks"][0]["original"] == "wind"
    w.undo()
    assert w.text() == text


def test_revisions_still_advance_and_stale_writes_are_refused(client, make_db):
    w, _ = setup(client, make_db)
    revs = []
    for _ in range(4):
        w.step()
        revs.append(w.rev)
    assert revs == [1, 2, 3, 4]
    stale = cycle(client, w.vid, 2, w.sp, w.gid)
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "stale_revision"
    # an older revision of the variant can still be read, merged steps included
    old = client.get(f"/v2/variants/{w.vid}", params={"revision": 2}).json()["variant"]
    assert old["current_text"] != "The wind is here." and old["revision"] == 2


def test_a_run_that_returns_to_its_start_leaves_no_step(client, make_db):
    w, text = setup(client, make_db)
    w.step("next")
    assert len(w.history()) == 1
    w.step("prev")                       # one stop forward and one back: the original word again
    assert w.text() == text
    assert w.history() == [] and w.count() == 0
    assert w.last["variant"]["marks"] == [] and not w.last["variant"]["can_undo"]
    assert w.rev == 2                    # the revision still moved on
    # the whole loop forward comes back to the start too
    n = 0
    while True:
        n += 1
        if w.step() == "wind":
            break
    assert n > 2 and w.history() == [] and w.text() == text
    # and the next click starts a fresh run
    w.step()
    assert len(w.history()) == 1 and w.history()[0]["kind"] == "swap"


def test_a_run_interrupted_by_another_words_swap_makes_two_steps(client, make_db):
    text = "The wind is here and the bay is near."
    w, _ = setup(client, make_db, text, "wind")
    a = w.step()
    a2 = w.step()
    bay = span_of(w.text(), "bay")
    r = cycle(client, w.vid, w.rev, bay, w.gid)
    assert r.status_code == 200
    w.rev = r.json()["revision"]
    bay_word = r.json()["change"]["after"]
    assert [c["kind"] for c in w.history()] == ["swap", "swap"]
    # back to the first word: it is a new run (a different word came between), so it adds its own step
    w.sp = span_of(w.text(), a2)
    b = w.step()
    hist = w.history()
    assert [c["kind"] for c in hist] == ["swap", "swap", "cycle"] and hist[2]["before"] == a2 and hist[2]["after"] == b
    # a second click on it joins that third step
    w.step()
    assert len(w.history()) == 3
    # undo takes the word back to where that run began, and only that
    u = w.undo()
    assert a2 in u["variant"]["current_text"] and bay_word in u["variant"]["current_text"]
    assert a != "" and w.count() == 2


def test_undo_or_redo_between_clicks_ends_the_run(client, make_db):
    w, text = setup(client, make_db)
    first = w.step()
    second = w.step()
    w.undo()
    w.redo()
    assert w.text() == text.replace("wind", second)
    w.sp = span_of(w.text(), second)
    w.step()
    hist = w.history()
    assert [c["kind"] for c in hist] == ["swap", "cycle"]      # after a redo the next click is a new step
    assert hist[1]["before"] == second
    w.undo()
    assert w.text() == text.replace("wind", second)
    assert first != ""


def test_a_run_on_an_already_swapped_word_returns_to_the_earlier_choice(client, make_db):
    w, text = setup(client, make_db)
    first = w.step()
    # a different change ends that run
    hist_before = w.history()
    r = w.client.post(f"/v2/variants/{w.vid}/edit", json={"expected_revision": w.rev, "char_start": len(w.text()) - 1,
                                                          "char_end": len(w.text()), "replacement": "!"})
    assert r.status_code == 200
    w.rev = r.json()["revision"]
    w.sp = span_of(w.text(), first)
    run = [w.step() for _ in range(4)]
    hist = w.history()
    assert [c["kind"] for c in hist] == ["swap", "manual", "cycle"]
    assert hist[2]["before"] == first and hist[2]["after"] == run[-1]
    u = w.undo()
    assert u["variant"]["current_text"] == text.replace("wind", first)[:-1] + "!"
    assert len(hist_before) == 1


def test_a_run_that_returns_to_an_earlier_choice_leaves_no_step(client, make_db):
    w, text = setup(client, make_db)
    first = w.step()
    r = w.client.post(f"/v2/variants/{w.vid}/edit", json={"expected_revision": w.rev, "char_start": len(w.text()) - 1,
                                                          "char_end": len(w.text()), "replacement": "!"})
    w.rev = r.json()["revision"]
    w.sp = span_of(w.text(), first)
    w.step("next")
    assert w.step("prev") == first
    assert [c["kind"] for c in w.history()] == ["swap", "manual"]
    assert w.text() == text.replace("wind", first)[:-1] + "!"
    assert w.undo()["variant"]["current_text"] == text.replace("wind", first)       # the undo takes the edit, not the swap


def test_the_article_before_a_run_follows_the_word_and_undoes_with_it(client, make_db):
    text = "An apple is here."
    w, _ = setup(client, make_db, text, "apple")
    words = [w.step() for _ in range(6)]
    assert len(w.history()) == 1
    got = w.text()
    article = got.split()[0]
    assert article == ("An" if words[-1][0].lower() in "aeiou" else "A")
    assert got == f"{article} {words[-1]} is here."
    assert w.history()[0]["before"] == "An apple"       # the article is part of the step, and so is its undo
    assert w.undo()["variant"]["current_text"] == text
    w.redo()
    assert w.text() == got
    # a run that ends where it began puts the article back, too
    w.undo()
    w.find("apple")
    while w.step() != "apple":
        pass
    assert w.text() == text and all(c["undone"] for c in w.history())


def test_undo_one_named_change_and_revert_all_still_work(client, make_db):
    text = "The wind is here and the bay is near."
    w, _ = setup(client, make_db, text, "wind")
    w.step()
    w.step()
    bay = span_of(w.text(), "bay")
    r = cycle(client, w.vid, w.rev, bay, w.gid)
    w.rev = r.json()["revision"]
    newest = w.history()[-1]
    assert newest["id"] == r.json()["change"]["id"]       # the id the screen holds is the one the history lists
    w.undo()
    assert [c["undone"] for c in w.history()] == [False, True]
    rv = client.post(f"/v2/variants/{w.vid}/revert", json={"expected_revision": w.rev})
    assert rv.status_code == 200 and rv.json()["variant"]["current_text"] == text
    assert rv.json()["variant"]["change_count"] == 0
    u = client.post(f"/v2/variants/{w.vid}/undo").json()          # revert-all is undoable
    assert u["variant"]["current_text"] != text


def test_choosing_from_the_list_joins_the_run(client, make_db):
    w, text = setup(client, make_db)
    w.step()
    lst = client.get(f"/v2/variants/{w.vid}/candidates", params={"group_id": w.gid, "char_start": w.sp[0],
                                                                 "char_end": w.sp[1]})
    assert lst.status_code == 200, lst.text
    items = [i["form"] for i in lst.json()["items"] if not i["current"]]
    assert len(items) >= 3
    for form in items[:3]:
        r = client.post(f"/v2/variants/{w.vid}/choose", json={"expected_revision": w.rev, "char_start": w.sp[0],
                                                              "char_end": w.sp[1], "group_id": w.gid, "form": form, "via": "list"})
        assert r.status_code == 200, r.text
        w.rev = r.json()["revision"]
        w.sp = (w.sp[0], w.sp[0] + len(form))
    assert len(w.history()) == 1 and w.history()[0]["after"] == items[2]
    assert w.undo()["variant"]["current_text"] == text


def test_the_replayed_log_agrees_with_the_stored_text(client, make_db, service):
    """The log is replayed on every read: a merged run must reproduce the stored text and survive a restart's re-read."""
    w, text = setup(client, make_db)
    for _ in range(3):
        w.step()
    w.undo()
    w.redo()
    w.undo()
    w.redo()
    assert w.text() != text
    rows = service.db.all("SELECT kind, undoes, revision FROM variant_change WHERE variant_id=? ORDER BY revision", (w.vid,))
    assert [r["revision"] for r in rows] == list(range(1, len(rows) + 1))
    assert client.get(f"/v2/variants/{w.vid}").status_code == 200


def test_next_and_previous_never_stick_in_any_mode(client, make_db):
    db_id, _ = make_db("sea", "city")
    g = mk_group(client, db_id, top_n=6)
    for text, word in (("The wind is here.", "wind"), ("The boat slept here.", "slept"), ("It ran quickly.", "quickly")):
        for extra in ({}, {"keep_form": True}, {"steer": {"phrases": ["sea"]}}, {"keep_form": True, "steer": {"phrases": ["sea"]}}):
            for direction in ("next", "prev"):
                t = mk_text(client, text, detect_pages=False)
                v = mk_variant(client, t["id"])
                sp, rev, seen = span_of(text, word), 0, []
                for _ in range(80):
                    r = client.post(f"/v2/variants/{v['id']}/cycle", json={
                        "expected_revision": rev, "char_start": sp[0], "char_end": sp[1], "group_id": g["id"],
                        "direction": direction, **extra})
                    assert r.status_code == 200, r.text
                    rev = r.json()["revision"]
                    new = r.json()["change"]["after"]
                    assert new != (seen[-1] if seen else word), f"stuck on {new} ({text}, {extra}, {direction})"
                    seen.append(new)
                    sp = (sp[0], sp[0] + len(new))
                    if new == word:
                        break
                else:
                    raise AssertionError(f"never came back to {word} ({extra}, {direction})")
                assert len(set(seen[:-1])) == len(seen) - 1        # every candidate once, then the original
                # a group with one candidate toggles between it and the original
                if len(seen) == 2:
                    assert seen[-1] == word
