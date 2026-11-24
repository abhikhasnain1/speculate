"""Release 0.10.0, package 2B: the passage preview, what a source leaves out, Word and Markdown sources, Word texts,
the MOBI refusal and partial re-embedding."""
from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest

from wisp_slice.v2 import exclusions as ex
from wisp_slice.v2.extract import chunk_source, extract
from wisp_slice.v2.migrations import LATEST_VERSION, migrate
from wisp_slice.v2.outline import looks_like_heading, outline

from ..helpers import make_epub, prose, standard_sections
from .conftest import FakeEmbedder, wait_job

ROMAN = ["I", "II", "III", "IV", "V", "VI"]


def sentence(tag: str) -> str:
    return f"The tide {tag} rolled over the grey stones of the old harbour wall."


def paragraph(tag: str, sentences: int = 4) -> str:
    return " ".join(sentence(f"{tag}{k}") for k in range(sentences))


def story(chapters: int = 3, paragraphs: int = 3, sentences: int = 4) -> str:
    parts = []
    for c in range(chapters):
        parts.append(f"CHAPTER {ROMAN[c]}")
        parts.extend(paragraph(f"c{c}p{p}", sentences) for p in range(paragraphs))
    return "\n\n".join(parts)


class RecordingEmbedder(FakeEmbedder):
    """Remembers every text it was asked to embed."""

    def __init__(self) -> None:
        super().__init__()
        self.texts: list[str] = []

    def embed_documents(self, texts):
        self.texts.extend(texts)
        return super().embed_documents(texts)


@pytest.fixture
def recorder(service):
    recorder = RecordingEmbedder()
    service.embedding.embedders["fake-embed"] = recorder
    return recorder


def import_file(client, path: Path) -> dict:
    r = client.post("/v2/sources/import", json={"paths": [str(path)]})
    assert r.status_code == 201 and not r.json()["errors"], r.text
    return r.json()["sources"][0]


def preview(client, source_id, chunking=None, **extra):
    r = client.post(f"/v2/sources/{source_id}/passages/preview", json={"chunking": chunking or {"mode": "paragraph"}, **extra})
    assert r.status_code == 200, r.text
    return r.json()


def cards(p) -> list[dict]:
    return [i for i in p["items"] if i["kind"] == "passage"]


def gaps(p) -> list[dict]:
    return [i for i in p["items"] if i["kind"] == "gap"]


def card_with(p, needle: str) -> dict:
    return next(c for c in cards(p) if needle in c["text"])


def make_db(client, source_ids, chunking=None, title="DB"):
    r = client.post("/v2/databases", json={"title": title, "model": "fake-embed", "chunking": chunking or {"mode": "paragraph"},
                                           "source_ids": source_ids})
    assert r.status_code == 202, r.text
    job = wait_job(client, r.json()["job"]["id"])
    assert job["status"] == "completed", job
    return r.json()["database"]["id"]


def chunks_of(client, db_id) -> list[dict]:
    return client.get(f"/v2/databases/{db_id}/chunks", params={"limit": 500}).json()["chunks"]


def put(client, source_id, exclusions):
    r = client.put(f"/v2/sources/{source_id}/exclusions", json={"exclusions": exclusions})
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture
def book(client, tmp_path):
    path = tmp_path / "harbour.txt"
    path.write_text(story(), encoding="utf-8")
    return import_file(client, path)


# ---- the preview ---------------------------------------------------------------------------------------------------
def test_preview_shows_numbered_cards_in_reading_order_and_an_outline_of_chapters(client, book):
    p = preview(client, book["id"])
    assert [c["n"] for c in cards(p)] == list(range(1, len(cards(p)) + 1))
    assert [c["start"] for c in cards(p)] == sorted(c["start"] for c in cards(p))
    assert all(c["words"] == len(c["text"].split()) for c in cards(p))
    assert [s["label"] for s in p["outline"]] == ["CHAPTER I", "CHAPTER II", "CHAPTER III"]
    assert all(s["state"] == "in" for s in p["outline"]) and p["passage_count"] == len(cards(p))   # quiet guesses do not make a chapter "partly" out
    # The three headings are one-line fragments: the cleanup step suggests leaving them out, and the preview says why.
    assert {g["excerpt"] for g in gaps(p)} == {"CHAPTER I", "CHAPTER II", "CHAPTER III"}
    assert all("Fewer than 8 words" in g["causes"][0]["reason"] and g["causes"][0]["kind"] == "suggestion" for g in gaps(p))


def test_the_preview_is_what_embedding_makes_and_writes_nothing(client, book):
    for chunking in ({"mode": "paragraph"}, {"mode": "sentences", "size": 2}):
        p = preview(client, book["id"], chunking)
        db_id = make_db(client, [book["id"]], chunking, title=str(chunking))
        assert [c["text"] for c in cards(p)] == [c["text"] for c in chunks_of(client, db_id)]
        assert [(c["start"], c["end"]) for c in cards(p)] == [(c["char_start"], c["char_end"]) for c in chunks_of(client, db_id)]
    assert client.get(f"/v2/sources/{book['id']}/exclusions").json()["has_exclusions"] is False


def test_changing_the_passage_size_recuts_the_cards(client, book):
    by_paragraph = preview(client, book["id"])
    by_two = preview(client, book["id"], {"mode": "sentences", "size": 2})
    by_five = preview(client, book["id"], {"mode": "sentences", "size": 5})
    assert len(cards(by_paragraph)) == 9 and len(cards(by_two)) == 18 and len(cards(by_five)) == 9
    assert "".join(c["text"] for c in cards(by_two)).replace(" ", "") == "".join(c["text"] for c in cards(by_paragraph)).replace(" ", "")


def test_very_short_and_odd_passages_are_flagged_quietly(client, tmp_path):
    path = tmp_path / "odd.txt"
    odd_line = "1234 5678 9012 3456 7890 1234 5678 9012 3456 7890 1234 5678 9012"
    path.write_text("\n\n".join([prose("fine", 40), "A short line with nine words in it here.", odd_line, prose("more", 40)]),
                    encoding="utf-8")
    source = import_file(client, path)
    items = cards(preview(client, source["id"]))
    short = next(c for c in items if c["text"].startswith("A short line"))
    assert short["flags"] == ["short"] and "Very short" in short["notes"][0]
    odd = next(c for c in items if c["text"].startswith("1234"))
    assert "odd" in odd["flags"] and odd["notes"]
    assert not [c for c in items if c["text"].startswith("fine")][0]["flags"]


def test_an_overlong_paragraph_is_split_at_sentence_ends_and_the_preview_says_so(client, tmp_path):
    path = tmp_path / "blazing.txt"
    path.write_text(paragraph("a", 3) + "\n\n" + " ".join(sentence(f"x{k}") for k in range(400)) + "\n\n" + paragraph("z", 3), encoding="utf-8")
    source = import_file(client, path)
    p = preview(client, source["id"], {"mode": "paragraph"})
    pieces = [c for c in cards(p) if "split" in c["flags"]]
    assert len(pieces) > 2 and all(c["text"].rstrip().endswith(".") for c in pieces)
    assert all("sentence end" in " ".join(c["notes"]) for c in pieces)


# ---- start and end markers -----------------------------------------------------------------------------------------
def test_markers_are_anchored_to_text_and_survive_a_size_change(client, book):
    first = preview(client, book["id"])
    start_card, end_card = card_with(first, "c1p1"), card_with(first, "c1p2")
    marks = {"start": {"start": start_card["start"], "end": start_card["end"]}, "end": {"start": end_card["start"], "end": end_card["end"]}}
    marked = preview(client, book["id"], exclusions=marks)
    assert marked["markers"]["start"]["offset"] == start_card["start"] and marked["markers"]["end"]["offset"] == end_card["end"]
    assert [c["text"] for c in cards(marked)] == [start_card["text"], end_card["text"]]
    full = client.get(f"/v2/sources/{book['id']}/text", params={"limit": 24000}).json()["text"]
    for chunking in ({"mode": "sentences", "size": 2}, {"mode": "sentences", "size": 3}, {"mode": "sentences", "size": 5}, {"mode": "paragraph"}):
        p = preview(client, book["id"], chunking, exclusions=marks)
        joined = "".join(c["text"] for c in cards(p))
        assert full[start_card["start"]:end_card["end"]].replace(" ", "").replace("\n", "").startswith(joined.replace(" ", "")[:50])
        assert cards(p)[0]["start"] >= start_card["start"] and cards(p)[-1]["end"] <= end_card["end"]
        assert "c0p0" not in joined and "c2p2" not in joined
    assert {c["kind"] for g in gaps(marked) for c in g["causes"]} >= {"start", "end"}


def test_the_end_cannot_come_before_the_start(client, book):
    p = preview(client, book["id"])
    a, b = cards(p)[1], cards(p)[4]
    r = client.post(f"/v2/sources/{book['id']}/passages/preview",
                    json={"exclusions": {"start": {"start": b["start"], "end": b["end"]}, "end": {"start": a["start"], "end": a["end"]}}})
    assert r.status_code == 422 and "cannot end before it starts" in r.json()["error"]["message"]


# ---- section ticks and the cleanup suggestions ----------------------------------------------------------------------
def test_epub_front_and_back_matter_are_visible_suggestions_with_reasons(client, tmp_path):
    epub = make_epub(tmp_path / "story.epub", standard_sections())
    source = import_file(client, epub)
    p = preview(client, source["id"])
    by_label = {s["label"]: s for s in p["outline"]}
    assert set(by_label) == {"Copyright", "Chapter One", "Chapter Two", "Afterword", "About the Author"}
    assert by_label["Copyright"]["state"] == "out" and by_label["Copyright"]["suggested"]["reason"] == "Looks like a copyright page."
    assert by_label["About the Author"]["state"] == "out" and "author page" in by_label["About the Author"]["suggested"]["reason"]
    assert by_label["Chapter One"]["state"] == "in" and by_label["Chapter One"]["suggested"] is None
    assert any(g["causes"][0]["kind"] == "suggestion" and g["causes"][0]["scope"] == "section" for g in gaps(p))
    # The default is what was always embedded: nothing but the story.
    assert all("rights" not in c["text"] and "biography" not in c["text"] for c in cards(p))


def test_a_suggested_section_can_be_ticked_back_and_another_ticked_off(client, tmp_path):
    epub = make_epub(tmp_path / "story.epub", standard_sections())
    source = import_file(client, epub)
    p = preview(client, source["id"])
    by_label = {s["label"]: s for s in p["outline"]}
    copyright_, chapter2 = by_label["Copyright"], by_label["Chapter Two"]
    changed = preview(client, source["id"], exclusions={"sections": [
        {"start": copyright_["start"], "end": copyright_["end"], "include": True},
        {"start": chapter2["start"], "end": chapter2["end"], "include": False}]})
    states = {s["label"]: s for s in changed["outline"]}
    assert states["Copyright"]["state"] == "in" and states["Copyright"]["put_back"] and states["Chapter Two"]["state"] == "out"
    texts = " ".join(c["text"] for c in cards(changed))
    assert "rights moves" in texts and "blue moves" not in texts and "red moves" in texts
    assert changed["changed"] is True


def test_the_epub_text_now_holds_every_section_and_the_story_text_is_unchanged(tmp_path):
    epub = make_epub(tmp_path / "story.epub", standard_sections())
    extracted = extract(epub)
    assert "rights moves" in extracted.text and "biography" in extracted.text
    assert "rights moves" not in extracted.reading_text and "red moves" in extracted.reading_text
    kept = [d.text for d in chunk_source(extracted, {"mode": "paragraph"}, None, 4000)]
    assert len(kept) == 4 and all("rights" not in t for t in kept)


def test_plain_text_sections_come_from_headings_then_scene_breaks(tmp_path):
    texts = [paragraph(f"t{i}", 2) for i in range(6)]
    assert [s[0] for s in outline(["CHAPTER I", texts[0], "CHAPTER II", texts[1]], [1, 1, 1, 0])] == ["CHAPTER I", "CHAPTER II"]
    sections = outline(texts, [1, 1, 2, 1, 2, 0])
    assert [len(s[2]) for s in sections] == [3, 2, 1] and sections[0][1] == "section"
    assert outline(texts, [1] * 6)[0][0] == "Whole text"
    assert looks_like_heading("Part Two") and looks_like_heading("IV.") and looks_like_heading("THE BOY") and not looks_like_heading(texts[0])


# ---- single passages ------------------------------------------------------------------------------------------------
def test_a_single_passage_is_left_out_by_its_text_and_stays_out_when_the_size_changes(client, book):
    first = preview(client, book["id"])
    victim = card_with(first, "c1p1")
    gone = {"passages": [{"start": victim["start"], "end": victim["end"], "include": False}]}
    p = preview(client, book["id"], exclusions=gone)
    assert "c1p1" not in " ".join(c["text"] for c in cards(p)) and len(cards(p)) == len(cards(first)) - 1
    assert any(g["causes"][0]["kind"] == "passage" for g in gaps(p))
    for size in (2, 3, 5):
        q = preview(client, book["id"], {"mode": "sentences", "size": size}, exclusions=gone)
        assert "c1p1" not in " ".join(c["text"] for c in cards(q))
        assert "c1p0" in " ".join(c["text"] for c in cards(q)) and "c1p2" in " ".join(c["text"] for c in cards(q))


def test_a_cleanup_suggestion_for_one_passage_can_be_put_back(client, book):
    p = preview(client, book["id"])
    heading = next(g for g in gaps(p) if g["excerpt"] == "CHAPTER II")
    back = preview(client, book["id"], exclusions={"passages": [{"start": heading["start"], "end": heading["end"], "include": True}]})
    assert any(c["text"].strip() == "CHAPTER II" for c in cards(back)) and "CHAPTER II" not in {g["excerpt"] for g in gaps(back)}


def test_everything_left_out_is_refused(client, book):
    p = preview(client, book["id"])
    r = client.post(f"/v2/sources/{book['id']}/passages/preview", json={"exclusions": {"sections": [
        {"start": s["start"], "end": s["end"], "include": False} for s in p["outline"]]}})
    assert r.status_code == 409 and r.json()["error"]["code"] == "nothing_left"
    assert client.put(f"/v2/sources/{book['id']}/exclusions", json={"exclusions": {"sections": [
        {"start": s["start"], "end": s["end"], "include": False} for s in p["outline"]]}}).status_code == 409


# ---- saved with the source; every database reuses them -----------------------------------------------------------------
def test_exclusions_are_saved_with_the_source_and_every_database_reuses_them(client, book):
    victim = card_with(preview(client, book["id"]), "c1p1")
    saved = put(client, book["id"], {"passages": [{"start": victim["start"], "end": victim["end"], "include": False}]})
    assert saved["has_exclusions"] and saved["exclusions"]["passages"][0]["hash"] and saved["databases"] == []
    assert client.get(f"/v2/sources/{book['id']}").json()["source"]["has_exclusions"] is True
    first = make_db(client, [book["id"]], title="one")
    second = make_db(client, [book["id"]], {"mode": "sentences", "size": 2}, title="two")
    for db_id in (first, second):
        assert "c1p1" not in " ".join(c["text"] for c in chunks_of(client, db_id))
        assert "c1p0" in " ".join(c["text"] for c in chunks_of(client, db_id))
    # The preview with no draft shows the saved state, and the estimate counts it.
    assert "c1p1" not in " ".join(c["text"] for c in cards(preview(client, book["id"])))
    estimate = client.post("/v2/sources/estimate", json={"source_ids": [book["id"]], "chunking": {"mode": "paragraph"}}).json()
    assert estimate["passages"] == len(chunks_of(client, first)) == 8
    put(client, book["id"], None)
    assert client.get(f"/v2/sources/{book['id']}/exclusions").json()["has_exclusions"] is False


def test_saving_says_which_databases_now_differ(client, book):
    db_id = make_db(client, [book["id"]])
    assert client.get(f"/v2/databases/{db_id}").json()["database"]["passages_out_of_date"] == 0
    victim = card_with(preview(client, book["id"]), "c0p0")
    saved = put(client, book["id"], {"passages": [{"start": victim["start"], "end": victim["end"], "include": False}]})
    assert [d["id"] for d in saved["databases"]] == [db_id]
    assert client.get(f"/v2/databases/{db_id}").json()["database"]["passages_out_of_date"] == 1
    changes = client.get(f"/v2/databases/{db_id}/passage-changes").json()
    assert changes["up_to_date"] is False and changes["sources"][0]["removed"] == 1 and changes["sources"][0]["added"] == 0


# ---- changing them for an existing database re-embeds only what changed ---------------------------------------------------
def test_leaving_a_passage_out_of_an_existing_database_embeds_nothing_again(client, book, recorder):
    db_id = make_db(client, [book["id"]])
    before = chunks_of(client, db_id)
    seen = len(recorder.texts)
    victim = card_with(preview(client, book["id"]), "c1p1")
    put(client, book["id"], {"passages": [{"start": victim["start"], "end": victim["end"], "include": False}]})
    r = client.post(f"/v2/databases/{db_id}/refresh-passages", json={})
    assert r.status_code == 202, r.text
    assert wait_job(client, r.json()["job"]["id"])["status"] == "completed"
    after = chunks_of(client, db_id)
    assert len(recorder.texts) == seen                                  # nothing was embedded again
    assert [c["text"] for c in after] == [c["text"] for c in before if "c1p1" not in c["text"]]
    assert [c["global_seq"] for c in after] == list(range(len(after))) and [c["seq"] for c in after] == list(range(len(after)))
    kept_ids = {c["id"] for c in before if "c1p1" not in c["text"]}
    assert {c["id"] for c in after} == kept_ids                         # the kept passages are the same rows
    assert client.get(f"/v2/databases/{db_id}").json()["database"]["passages_out_of_date"] == 0
    assert client.get(f"/v2/databases/{db_id}/passage-changes").json()["up_to_date"] is True
    assert client.post(f"/v2/databases/{db_id}/refresh-passages", json={}).status_code == 409


def test_only_the_passages_that_changed_are_embedded_again(client, tmp_path, recorder):
    path = tmp_path / "pair.txt"
    path.write_text(paragraph("keep", 4) + "\n\n" + paragraph("edge", 6) + "\n\n" + paragraph("tail", 4), encoding="utf-8")
    source = import_file(client, path)
    db_id = make_db(client, [source["id"]], {"mode": "sentences", "size": 2})
    before = chunks_of(client, db_id)
    assert len(before) == 2 + 3 + 2
    seen = len(recorder.texts)
    # The story starts at the second sentence-window of the middle paragraph: the window before it goes, the ones after stay.
    middle_second = before[3]
    put(client, source["id"], {"start": {"start": middle_second["char_start"], "end": middle_second["char_end"]}})
    r = client.post(f"/v2/databases/{db_id}/refresh-passages", json={"source_ids": [source["id"]]})
    assert wait_job(client, r.json()["job"]["id"])["status"] == "completed"
    after = chunks_of(client, db_id)
    assert [c["text"] for c in after] == [c["text"] for c in before[3:]]
    assert len(recorder.texts) == seen
    # A marker inside a window cuts that window: only the new, shorter passage is embedded.
    inner = before[4]
    mid = inner["char_start"] + inner["text"].index("The tide", 5)
    put(client, source["id"], {"start": {"start": mid, "end": inner["char_end"]}})
    r = client.post(f"/v2/databases/{db_id}/refresh-passages", json={})
    assert wait_job(client, r.json()["job"]["id"])["status"] == "completed"
    again = chunks_of(client, db_id)
    assert len(recorder.texts) - seen <= 2 and all(t.startswith("The tide") for t in recorder.texts[seen:])
    assert again[-1]["text"] == before[-1]["text"] and again[-2]["text"] == before[-2]["text"]


def test_passages_a_saved_group_uses_cannot_be_left_out_of_that_database(client, book):
    db_id = make_db(client, [book["id"]])
    g = client.post("/v2/groups", json={"name": "g", "db_id": db_id, "query": {"kind": "text", "text": "tide harbour"}, "top_n": 20})
    assert g.status_code == 201, g.text
    used = chunks_of(client, db_id)[0]
    put(client, book["id"], {"passages": [{"start": used["char_start"], "end": used["char_end"], "include": False}]})
    changes = client.get(f"/v2/databases/{db_id}/passage-changes").json()["sources"][0]
    assert changes["blocked_by_groups"] == ["g"]
    r = client.post(f"/v2/databases/{db_id}/refresh-passages", json={})
    assert r.status_code == 409 and r.json()["error"]["code"] == "passages_in_use"
    assert len(chunks_of(client, db_id)) == 9


def test_a_refresh_with_a_new_text_embeds_only_the_new_passages(client, tmp_path, recorder):
    path = tmp_path / "grow.txt"
    path.write_text(paragraph("one", 3) + "\n\n" + paragraph("two", 3), encoding="utf-8")
    source = import_file(client, path)
    first = preview(client, source["id"])
    victim = cards(first)[0]
    put(client, source["id"], {"passages": [{"start": victim["start"], "end": victim["end"], "include": False}]})
    db_id = make_db(client, [source["id"]])
    assert [c["text"] for c in chunks_of(client, db_id)] == [cards(first)[1]["text"]]
    seen = len(recorder.texts)
    put(client, source["id"], None)                                      # put the first paragraph back
    r = client.post(f"/v2/databases/{db_id}/refresh-passages", json={})
    assert wait_job(client, r.json()["job"]["id"])["status"] == "completed"
    assert recorder.texts[seen:] == [victim["text"]]
    assert [c["text"] for c in chunks_of(client, db_id)] == [victim["text"], cards(first)[1]["text"]]


# ---- anchors -------------------------------------------------------------------------------------------------------
def test_an_anchor_follows_its_text_and_a_vanished_one_is_reported_stale():
    old = "Alpha one two three.\n\nBeta four five six.\n\nGamma seven eight nine."
    clean, stale = ex.normalize({"passages": [{"start": 22, "end": 41, "include": False}]}, old)
    assert not stale and clean["passages"][0]["hash"]
    moved = "A new opening line.\n\n" + old
    again, stale = ex.normalize(clean, moved)
    assert not stale and moved[again["passages"][0]["start"]:again["passages"][0]["end"]] == "Beta four five six."
    gone, stale = ex.normalize(clean, "Completely different text now.")
    assert gone["passages"] == [] and stale and stale[0]["kind"] == "passage"


def test_bad_exclusions_are_refused_with_a_reason(client, book):
    for bad in ({"sections": [{"start": 0, "end": 10 ** 9, "include": False}]}, {"start": {"start": "a", "end": 3}}, {"nope": 1},
                {"passages": [{"start": 0, "end": 5, "include": "yes"}]}, [1]):
        r = client.put(f"/v2/sources/{book['id']}/exclusions", json={"exclusions": bad})
        assert r.status_code == 422, (bad, r.text)


# ---- Word and Markdown sources -------------------------------------------------------------------------------------------
def make_docx(path: Path, build) -> Path:
    import docx
    document = docx.Document()
    build(document)
    document.save(str(path))
    return path


def test_a_word_book_is_read_with_headings_as_its_outline(client, tmp_path):
    def build(d):
        d.core_properties.title = "A Harbour Book"
        d.core_properties.author = "Example Writer"
        d.add_heading("First Tide", 1)
        d.add_paragraph(paragraph("w1", 3))
        d.add_paragraph("")
        d.add_paragraph(paragraph("w2", 3))
        d.add_heading("Second Tide", 1)
        d.add_paragraph(paragraph("w3", 3))
        table = d.add_table(rows=1, cols=2)
        table.rows[0].cells[0].text = paragraph("cell", 2)
        table.rows[0].cells[1].text = paragraph("cell2", 2)
    source = import_file(client, make_docx(tmp_path / "harbour.docx", build))
    assert source["format"] == "docx" and source["title"] == "A Harbour Book" and source["authors"] == ["Example Writer"]
    p = preview(client, source["id"])
    assert [s["label"] for s in p["outline"]] == ["First Tide", "Second Tide"] and p["outline"][0]["kind"] == "heading"
    texts = [c["text"].strip() for c in cards(p)]
    assert paragraph("w1", 3) in texts and paragraph("w3", 3) in texts and paragraph("cell", 2) in texts
    assert {g["excerpt"] for g in gaps(p)} == {"First Tide", "Second Tide"}          # short headings: cleanup suggestions
    db_id = make_db(client, [source["id"]])
    assert [c["text"].strip() for c in chunks_of(client, db_id)] == texts


def test_a_word_file_that_is_not_word_is_refused_plainly(client, tmp_path):
    bad = tmp_path / "fake.docx"
    bad.write_bytes(b"this is not a zip")
    r = client.post("/v2/sources/import", json={"paths": [str(bad)]})
    assert r.json()["sources"] == [] and r.json()["errors"][0]["code"] == "invalid_docx"
    assert "not a Word" in r.json()["errors"][0]["message"]


def test_a_word_poem_keeps_its_lines_and_takes_title_and_poet_from_the_file(client, tmp_path):
    def build(d):
        d.add_paragraph("Harbour Night", style="Title")
        d.add_paragraph("Example Poet", style="Subtitle")
        d.add_paragraph("First line of the poem,")
        d.add_paragraph("   second line, indented")
        d.add_paragraph("")
        p = d.add_paragraph("third line")
        p.add_run().add_break()
        p.add_run("fourth line after a soft break")
        d.add_paragraph("")
        d.add_paragraph("")
        d.add_paragraph("last stanza line  ")
    path = make_docx(tmp_path / "poem.docx", build)
    r = client.post("/v2/texts", json={"path": str(path)})
    assert r.status_code == 201, r.text
    text = r.json()["text"]
    assert text["title"] == "Harbour Night" and text["authors"] == ["Example Poet"]
    assert text["original_text"] == ("First line of the poem,\n   second line, indented\n\nthird line\nfourth line after a soft break\n\n\nlast stanza line")
    assert text["origin_path"] == str(path)


def test_a_word_poem_without_a_title_style_uses_the_file_properties(client, tmp_path):
    def build(d):
        d.core_properties.title = "Properties Title"
        d.core_properties.author = "Properties Poet"
        d.add_paragraph("only a line")
    text = client.post("/v2/texts", json={"path": str(make_docx(tmp_path / "plain.docx", build))}).json()["text"]
    assert text["title"] == "Properties Title" and text["authors"] == ["Properties Poet"] and text["original_text"] == "only a line"
    def generic(d):
        d.add_paragraph("another line")
    other = client.post("/v2/texts", json={"path": str(make_docx(tmp_path / "Named File.docx", generic))}).json()["text"]
    assert other["title"] == "Named File" and other["authors"] == []        # python-docx's stock author is not a poet


def test_texts_from_folder_takes_word_files_too(client, tmp_path):
    folder = tmp_path / "poems"
    folder.mkdir()
    make_docx(folder / "a.docx", lambda d: (d.add_paragraph("One", style="Title"), d.add_paragraph("line a")))
    (folder / "b.txt").write_text("line b", encoding="utf-8")
    (folder / "c.mobi").write_bytes(b"x")
    r = client.post("/v2/texts/import-folder", json={"path": str(folder), "preview": True}).json()
    assert sorted(Path(a["path"]).name for a in r["would_add"]) == ["a.docx", "b.txt"]
    assert "Calibre" in r["skipped"][0]["reason"] and r["skipped"][0]["path"].endswith("c.mobi")


def test_a_markdown_book_has_headings_as_its_outline_and_no_markup(client, tmp_path):
    path = tmp_path / "essay.md"
    path.write_text("---\ntitle: The Harbour Essay\nauthor: Example Writer\n---\n\n"
                    f"## Morning\n\n{paragraph('m1', 3)} with **bold** and *italic* and a [link](http://example.test).\n\n"
                    f"## Evening\n\n> {paragraph('e1', 3)}\n\n- {paragraph('e2', 2)}\n", encoding="utf-8")
    source = import_file(client, path)
    assert source["format"] == "md" and source["title"] == "The Harbour Essay" and source["authors"] == ["Example Writer"]
    p = preview(client, source["id"])
    assert [s["label"] for s in p["outline"]] == ["Morning", "Evening"]
    joined = " ".join(c["text"] for c in cards(p))
    assert "bold and italic and a link." in joined and "**" not in joined and "http" not in joined and ">" not in joined
    assert paragraph("e1", 3) in joined and paragraph("e2", 2) in joined


def test_a_markdown_title_heading_names_the_book(client, tmp_path):
    path = tmp_path / "plain.markdown"
    path.write_text(f"# Whole Title\n\n{paragraph('p', 3)}\n\n{paragraph('q', 3)}", encoding="utf-8")
    source = import_file(client, path)
    assert source["title"] == "Whole Title" and source["format"] == "md"
    assert [s["label"] for s in preview(client, source["id"])["outline"]] == ["Whole text"]


@pytest.mark.parametrize("poet_line", ["*Edgar Allan Poe*", "_by Edgar Allan Poe_", "*By Edgar Allan Poe*"])
def test_a_markdown_source_reads_the_poet_line_under_the_title_like_a_text_does(client, tmp_path, poet_line):
    """The italic line under "# Title" names the author (as for a Markdown text) and is not a passage; emphasis marks go."""
    path = tmp_path / "dream.md"
    path.write_text(f"# A Dream Within a Dream\n\n{poet_line}\n\nIs it therefore the less _gone_?\n_All_ that we see or seem\n\n"
                    "I stand amid the roar of a surf-tormented shore, and I hold within my hand grains of the golden sand.\n",
                    encoding="utf-8")
    as_text = client.post("/v2/texts", json={"path": str(path)}).json()["text"]
    source = import_file(client, path)
    assert source["title"] == "A Dream Within a Dream" and source["authors"] == ["Edgar Allan Poe"] == as_text["authors"]
    joined = "\n".join(c["text"] for c in cards(preview(client, source["id"])))
    assert "Edgar" not in joined and "_" not in joined and "*" not in joined
    assert "Is it therefore the less gone?" in joined and "All that we see or seem" in joined


def test_a_markdown_source_with_a_front_matter_title_takes_the_poet_line_below_it(client, tmp_path):
    path = tmp_path / "front.md"
    path.write_text("---\ntitle: Front Title\n---\n\n*Some Poet*\n\n" + paragraph("f", 3), encoding="utf-8")
    source = import_file(client, path)
    assert source["title"] == "Front Title" and source["authors"] == ["Some Poet"]
    assert "Some Poet" not in " ".join(c["text"] for c in cards(preview(client, source["id"])))


# ---- MOBI ------------------------------------------------------------------------------------------------------------------
@pytest.mark.parametrize("suffix", [".mobi", ".azw", ".azw3", ".MOBI"])
def test_mobi_is_refused_with_a_message_that_suggests_epub(client, tmp_path, suffix):
    path = tmp_path / f"book{suffix}"
    path.write_bytes(b"BOOKMOBI")
    r = client.post("/v2/sources/import", json={"paths": [str(path)]})
    assert r.status_code == 201 and r.json()["sources"] == []
    error = r.json()["errors"][0]
    assert error["code"] == "mobi_not_supported" and "EPUB" in error["message"] and "Calibre" in error["message"]
    t = client.post("/v2/texts", json={"path": str(path)})
    assert t.status_code == 422 and t.json()["error"]["code"] == "mobi_not_supported"
    assert client.post(f"/v2/sources/{'nope'}/relink", json={"path": str(path)}).status_code == 404


def test_the_folder_preview_names_mobi_files_instead_of_skipping_them_silently(client, tmp_path):
    folder = tmp_path / "kindle"
    folder.mkdir()
    (folder / "one.mobi").write_bytes(b"x")
    (folder / "two.azw3").write_bytes(b"x")
    (folder / "three.txt").write_text(prose("fine", 40), encoding="utf-8")
    (folder / "four.rtf").write_bytes(b"x")
    p = client.post("/v2/collections/import-folder/preview", json={"path": str(folder)}).json()
    assert p["mobi_count"] == 2 and sorted(Path(x).name for x in p["mobi"]) == ["one.mobi", "two.azw3"]
    assert p["total_files"] == 1 and p["unsupported_count"] == 3
    done = client.post("/v2/collections/import-folder", json={"path": str(folder)}).json()
    assert sorted(Path(x).name for x in done["mobi"]) == ["one.mobi", "two.azw3"] and len(done["sources"]) == 1


def test_a_word_or_markdown_copy_of_a_book_counts_as_the_same_book_in_a_folder(client, tmp_path):
    folder = tmp_path / "pairs"
    folder.mkdir()
    (folder / "Book.txt").write_text(prose("txt", 60), encoding="utf-8")
    (folder / "Book.md").write_text(prose("md", 60), encoding="utf-8")
    make_docx(folder / "Book.docx", lambda d: d.add_paragraph(prose("docx", 60)))
    p = client.post("/v2/collections/import-folder/preview", json={"path": str(folder)}).json()
    assert p["same_book_pairs"] == 1 and p["formats"] == {"txt": 1, "md": 1, "docx": 1}
    assert p["would_import"] == {"both": 3, "epub": 1, "txt": 1}
    done = client.post("/v2/collections/import-folder", json={"path": str(folder), "prefer": "txt"}).json()
    assert [s["format"] for s in done["sources"]] == ["txt"]


# ---- storage -------------------------------------------------------------------------------------------------------------------
def test_migration_nine_keeps_every_row_and_accepts_the_new_formats():
    assert LATEST_VERSION >= 9
    conn = sqlite3.connect(":memory:", isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    migrate(conn, upto=8)
    conn.execute("INSERT INTO source_text VALUES('s1','/a.txt','txt','x',1,'T','[]','[]','{}','ok','t',NULL)")
    conn.execute("INSERT INTO collection VALUES('c1','n','','[]','t',NULL)")
    conn.execute("INSERT INTO collection_member VALUES('c1','s1','t',NULL)")
    conn.execute("INSERT INTO embedding_db VALUES('d1','t','','[]','sources',NULL,'m','d','{}',3,0,0,'t',NULL)")
    conn.execute("INSERT INTO db_member VALUES('d1','s1','x',1,'t',0)")
    conn.execute("INSERT INTO chunk VALUES('k1','d1','s1',0,0,'t',0,1,NULL,NULL,NULL,'b',0,'{}')")
    assert migrate(conn) == LATEST_VERSION
    row = conn.execute("SELECT * FROM source_text WHERE id='s1'").fetchone()
    assert row["path"] == "/a.txt" and row["exclusions"] == ""
    assert conn.execute("SELECT exclusions_hash FROM db_member").fetchone()[0] == ""
    assert conn.execute("PRAGMA foreign_key_check").fetchall() == [] and conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1
    conn.execute("INSERT INTO source_text(id,path,format,sha256,size_bytes,title,imported_at) VALUES('s2','/b.docx','docx','y',1,'T','t')")
    conn.execute("INSERT INTO source_text(id,path,format,sha256,size_bytes,title,imported_at) VALUES('s3','/c.md','md','z',1,'T','t')")
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("INSERT INTO source_text(id,path,format,sha256,size_bytes,title,imported_at) VALUES('s4','/d.mobi','mobi','z',1,'T','t')")
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("INSERT INTO collection_member VALUES('c1','nope','t',NULL)")        # foreign keys are back on
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("INSERT INTO source_text(id,path,format,sha256,size_bytes,title,imported_at) VALUES('s5','/a.txt','txt','z',1,'T','t')")
