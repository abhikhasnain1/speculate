"""Release 0.9.1, package 1B: long paragraphs, embedding failures, Markdown texts, folder preview, CSV details,
the embed estimate and the shared cleanup step."""
from __future__ import annotations

from pathlib import Path

import pytest

from wisp_slice.errors import WispError
from wisp_slice.textsplit import split_spans
from wisp_slice.v2.cleanup import MIN_PASSAGE_WORDS, classify_passages
from wisp_slice.v2.extract import chunk_source, extract
from wisp_slice.v2.markdown_text import parse_markdown_text

from ..helpers import make_epub, prose, standard_sections
from .conftest import FakeEmbedder, wait_job


def sentence_block(count: int, prefix: str = "The tide") -> str:
    return " ".join(f"{prefix} number {n} rolled over the grey stones of the harbour wall." for n in range(count))


class LimitedEmbedder(FakeEmbedder):
    """Behaves like Ollama with a small context: refuses a text longer than `limit` characters."""
    limit = 1000

    def embed_documents(self, texts):
        for text in texts:
            if len(text) > self.limit:
                raise WispError("embedding_input_too_long", "A passage is longer than the embedding model can read in one go.",
                                status_code=503)
        return super().embed_documents(texts)


class BrokenEmbedder(FakeEmbedder):
    def embed_documents(self, texts):
        raise WispError("embedding_failed", "The local embedding request failed. Ollama said: boom.", status_code=503)


def start_db(client, source_ids, chunking=None, model="fake-embed"):
    r = client.post("/v2/databases", json={"title": "T", "model": model, "chunking": chunking or {"mode": "paragraph"},
                                           "source_ids": source_ids})
    assert r.status_code == 202, r.text
    return r.json()["database"]["id"], wait_job(client, r.json()["job"]["id"])


# ---- F26 and 3.1c: long passages ---------------------------------------------------------------------------------
def test_split_spans_partition_the_text_at_sentence_ends():
    text = sentence_block(60)
    spans = split_spans(text, 500)
    assert spans[0][0] == 0 and spans[-1][1] == len(text)
    assert all(a[1] == b[0] for a, b in zip(spans, spans[1:], strict=False))
    assert all(b - a <= 500 for a, b in spans)
    assert all(text[a:b].rstrip().endswith(".") for a, b in spans)
    assert split_spans("short text", 500) == [(0, 10)]


def test_split_spans_never_drop_text_without_sentence_ends_or_spaces():
    for text in ("word " * 400, "x" * 1234, "a, b, c, " * 200):
        spans = split_spans(text, 300)
        assert "".join(text[a:b] for a, b in spans) == text and all(b - a <= 300 for a, b in spans)


def test_a_20k_character_paragraph_imports_and_embeds_in_pieces(client, tmp_path):
    body = sentence_block(300)
    assert len(body) > 20_000
    path = tmp_path / "blazing.txt"
    path.write_text("A short opening paragraph with enough words to be kept as it is.\n\n" + body + "\n\nA closing paragraph, also long enough to be kept.",
                    encoding="utf-8")
    r = client.post("/v2/sources/import", json={"paths": [str(path)]})
    assert r.status_code == 201 and not r.json()["errors"], r.text
    source = r.json()["sources"][0]
    db_id, job = start_db(client, [source["id"]])
    assert job["status"] == "completed", job
    chunks = client.get(f"/v2/databases/{db_id}/chunks", params={"limit": 500}).json()["chunks"]
    assert len(chunks) > 8 and max(len(c["text"]) for c in chunks) <= 4000
    text = client.get(f"/v2/sources/{source['id']}/text", params={"limit": 24000}).json()
    full = text["text"]
    assert all(full[c["char_start"]:c["char_end"]] == c["text"] for c in chunks if c["char_end"] <= len(full))
    long_pieces = [c["text"] for c in chunks if c["text"].startswith("The tide")]
    assert "".join(long_pieces).replace(" ", "") .startswith(body.replace(" ", "")[:500])
    assert all(p.rstrip().endswith(".") for p in long_pieces)


def test_a_passage_over_the_models_context_is_split_not_failed(client, files, tmp_path, service, embedder):
    limited = LimitedEmbedder()
    service.embedding.embedders["fake-embed"] = limited
    service.embedding.library.db  # noqa: B018 - the same service, only the embedder changes
    path = tmp_path / "long.txt"
    long_paragraph = sentence_block(40)               # about 2,700 characters, over the 1,000 the model reads
    path.write_text("This opening paragraph has plenty of words to be kept as a passage.\n\n" + long_paragraph, encoding="utf-8")
    source = client.post("/v2/sources/import", json={"paths": [str(path)]}).json()["sources"][0]
    db_id, job = start_db(client, [source["id"]])
    assert job["status"] == "completed", job
    chunks = client.get(f"/v2/databases/{db_id}/chunks", params={"limit": 200}).json()["chunks"]
    assert len(chunks) >= 3 and max(len(c["text"]) for c in chunks) <= limited.limit
    assert "".join(c["text"] for c in chunks[1:]).replace(" ", "") == long_paragraph.replace(" ", "")


def test_a_failed_embedding_names_the_book_and_the_passage(client, files, service):
    service.embedding.embedders["fake-embed"] = BrokenEmbedder()
    source = client.post("/v2/sources/import", json={"paths": [str(files["sea"])]}).json()["sources"][0]
    _, job = start_db(client, [source["id"]])
    assert job["status"] == "failed"
    error = job["error"]
    assert source["title"] in error["message"] and "Ollama said: boom" in error["message"]
    assert "passage 1 of" in error["message"]
    assert error["context"]["source_id"] == source["id"] and error["context"]["passage"] == 1


def test_ollama_errors_are_put_in_plain_words():
    from wisp_slice.embeddings import embedding_error
    too_long = embedding_error(RuntimeError("the input length exceeds the context length (status code: 400)"))
    assert too_long.code == "embedding_input_too_long" and "longer than the embedding model" in too_long.message
    down = embedding_error(ConnectionError("All connection attempts failed"))
    assert down.code == "embedding_unreachable" and "Ollama" in down.message
    other = embedding_error(RuntimeError("model crashed"))
    assert other.code == "embedding_failed" and "model crashed" in other.message


def test_epub_long_paragraph_is_split_and_the_book_imports(client, tmp_path):
    sections = standard_sections()
    sections[1]["paragraphs"] = [sentence_block(400), prose("quiet", 90)]
    epub = make_epub(tmp_path / "blazing.epub", sections)
    r = client.post("/v2/sources/import", json={"paths": [str(epub)]})
    assert r.status_code == 201 and not r.json()["errors"], r.text
    extracted = extract(epub)
    assert max(len(e.paragraph.text) for e in extracted.paragraphs) <= 16_000
    assert len({e.paragraph.id for e in extracted.paragraphs}) == len(extracted.paragraphs)
    drafts = chunk_source(extracted, {"mode": "paragraph"}, None, 1000)
    assert max(len(d.text) for d in drafts) <= 1000


# ---- F36 and 3.1: the shared cleanup step ------------------------------------------------------------------------
def test_cleanup_skips_front_matter_licence_and_short_passages_and_says_why():
    texts = ["Title: Little Brother", "Author: Cory Doctorow", "Copyright 2008 by the author. All rights reserved.",
             "*** START OF THE PROJECT GUTENBERG EBOOK LITTLE BROTHER ***",
             "CHAPTER I", prose("real", 40), "Yes.", prose("more", 60),
             "*** END OF THE PROJECT GUTENBERG EBOOK LITTLE BROTHER ***",
             "This eBook is for the use of anyone anywhere under the Project Gutenberg License."]
    verdicts = classify_passages(texts)
    codes = [v[0] if v else None for v in verdicts]
    assert codes == ["gutenberg"] * 4 + ["too_short", None, "too_short", None, "gutenberg", "gutenberg"]
    assert all(v[1] for v in verdicts if v) and f"{MIN_PASSAGE_WORDS} words" in verdicts[4][1]
    # No Gutenberg markers: a title or publisher page at the start is still recognised, in the first passages only.
    plain = classify_passages(["Little Brother", "Copyright 2008 by the author. All rights reserved.", "Published by Tor Books, New York.",
                               prose("real", 40), prose("more", 60), "Copyright law protects this sentence about a story, which is in the story itself and long enough to count as prose for the story text."])
    assert [v[0] if v else None for v in plain] == ["too_short", "publisher_page", "publisher_page", None, None, None]
    ads = classify_passages([prose("real", 40), prose("more", 60), "About the Author", "Also by Cory Doctorow: Makers, Eastern Standard Tribe, and more."])
    assert [v[0] if v else None for v in ads] == [None, None, "promo_page", "promo_page"]


def test_cleanup_never_leaves_a_book_empty():
    assert classify_passages(["Short one.", "Short two."]) == [None, None]


LICENCE_PARAGRAPHS = [
    "• You provide, in accordance with paragraph 1.F.3, a full refund of any money paid for a work or a replacement copy, "
    "if a defect in the electronic work is discovered and reported to you within 90 days of receipt of the work.",
    "• You comply with all other terms of this agreement for free distribution of Project Gutenberg™ works.",
]
CREDITS = "Credits: Produced by Jane Reader, Joe Proof and the Online Distributed Proofreading Team at https://www.pgdp.net"


def test_gutenberg_licence_credits_and_terms_passages_are_left_out_without_markers():
    """Boilerplate that carries no START/END marker (EPUB and old TXT files) is recognised by what it says."""
    texts = [CREDITS, "[Transcriber's note: the chapters have been renumbered in this edition.]", prose("story", 60), *LICENCE_PARAGRAPHS,
             "End of Project Gutenberg's A Martian Odyssey, by Stanley Weinbaum"]
    codes = [v[0] if v else None for v in classify_passages(texts)]
    assert codes == ["gutenberg", "gutenberg", None, "gutenberg", "gutenberg", "gutenberg"]
    # Story text that merely uses the same words is kept.
    kept = [prose("credits", 40), "He gave full credit to the crew, and the terms of the agreement were fair to all of them.",
            "The produced by-products of the engine were few, and nobody on the ship complained about the licence fee."]
    assert classify_passages(kept) == [None, None, None]


def test_an_epubs_gutenberg_licence_section_and_credits_are_excluded_by_default(tmp_path):
    sections = [
        {"filename": "text/chapter-01.xhtml", "label": "Chapter One", "semantic": "chapter",
         "paragraphs": [CREDITS, prose("red", 90), prose("quiet", 90)]},
        {"filename": "text/chapter-02.xhtml", "label": "Chapter Two", "semantic": "chapter",
         "paragraphs": [prose("blue", 90), prose("distant", 90)]},
        {"filename": "text/pg-footer.xhtml", "label": "THE FULL PROJECT GUTENBERG™ LICENSE", "semantic": "",
         "paragraphs": LICENCE_PARAGRAPHS},
    ]
    extracted = extract(make_epub(tmp_path / "pg.epub", sections))
    drafts = chunk_source(extracted, {"mode": "paragraph"}, None)
    kept = " ".join(d.text for d in drafts)
    assert "Gutenberg" not in kept and "Credits:" not in kept and "refund" not in kept
    assert "red moves" in kept and "distant moves" in kept          # the story is all there
    left_out = {(d.scope, d.code) for d in extracted.decisions}
    assert ("section", "gutenberg") in left_out and ("passage", "gutenberg") in left_out
    assert all(d.reason for d in extracted.decisions)
    # They are suggestions like every other: the licence section can be put back by the creator.
    section = next(s for s in extracted.sections if "LICENSE" in s.label)
    assert section.suggestion is not None and section.suggestion.code == "gutenberg"


def test_a_book_that_is_nothing_but_a_gutenberg_named_section_is_kept(tmp_path):
    sections = [{"filename": "text/only.xhtml", "label": "Project Gutenberg Poems", "semantic": "chapter",
                 "paragraphs": [prose("verse", 90), prose("more", 90)]}]
    extracted = extract(make_epub(tmp_path / "only.epub", sections))
    assert all(s.suggestion is None for s in extracted.sections)


def test_epub_sections_outside_the_story_are_recorded_by_the_cleanup_step(tmp_path):
    epub = make_epub(tmp_path / "story.epub", standard_sections())
    extracted = extract(epub)
    sections = [d for d in extracted.decisions if d.scope == "section"]
    assert sections and all(d.reason and d.words for d in sections)
    labels = {d.section for d in sections}
    assert {"Copyright", "About the Author"} <= labels
    assert any(d.code == "section_front" for d in sections) and any(d.code == "section_back" for d in sections)


def test_skipped_passages_stay_in_the_text_but_are_not_embedded(client, tmp_path):
    path = tmp_path / "book.txt"
    path.write_text("CHAPTER ONE\n\n" + prose("first", 60) + "\n\nNo.\n\n" + prose("second", 60), encoding="utf-8")
    source = client.post("/v2/sources/import", json={"paths": [str(path)]}).json()["sources"][0]
    report = client.get(f"/v2/sources/{source['id']}/cleanup").json()
    assert report["passages"] == 4 and report["kept_passages"] == 2 and report["counts"] == {"too_short": 2}
    assert {d["excerpt"] for d in report["skipped"]} == {"CHAPTER ONE", "No."}
    assert all(d["reason"] and d["char_end"] > d["char_start"] for d in report["skipped"])
    db_id, job = start_db(client, [source["id"]])
    assert job["status"] == "completed"
    chunks = client.get(f"/v2/databases/{db_id}/chunks").json()["chunks"]
    assert len(chunks) == 2 and not any(c["text"] in ("CHAPTER ONE", "No.") for c in chunks)
    full = client.get(f"/v2/sources/{source['id']}/text", params={"limit": 24000}).json()["text"]
    assert "CHAPTER ONE" in full and "No." in full


# ---- F25: the estimate comes from the extracted text -------------------------------------------------------------
def test_estimate_counts_extracted_passages_not_file_bytes(client, tmp_path):
    sections = standard_sections()
    epub = make_epub(tmp_path / "padded.epub", sections)
    source = client.post("/v2/sources/import", json={"paths": [str(epub)]}).json()["sources"][0]
    r = client.post("/v2/sources/estimate", json={"source_ids": [source["id"]], "chunking": {"mode": "paragraph"}})
    assert r.status_code == 200, r.text
    estimate = r.json()
    db_id, job = start_db(client, [source["id"]])
    assert job["status"] == "completed"
    actual = len(client.get(f"/v2/databases/{db_id}/chunks", params={"limit": 500}).json()["chunks"])
    assert estimate["passages"] == actual and estimate["exact"] is True and estimate["words"] > 0
    assert estimate["sources"][0]["id"] == source["id"]
    windows = client.post("/v2/sources/estimate", json={"source_ids": [source["id"]], "chunking": {"mode": "sentences", "size": 2}}).json()
    assert windows["exact"] is False and windows["passages"] >= actual


# ---- F11, F12, F13: Markdown texts and folders -------------------------------------------------------------------
POEM = "# A London Plane-Tree\n\n*Amy Levy*\n\nGreen is the plane-tree in the square,\nThe other trees are brown;\n\n    They droop and pine for country air;  \nThe plane-tree loves the town.\n"


def test_markdown_title_poet_and_lines_are_read_exactly():
    parsed = parse_markdown_text(POEM)
    assert parsed.title == "A London Plane-Tree" and parsed.authors == ["Amy Levy"]
    assert parsed.text == POEM.split("*Amy Levy*\n\n", 1)[1].rstrip()
    assert "\n\n    They droop and pine for country air;  \n" in parsed.text    # stanza break, indent, trailing spaces
    plain = parse_markdown_text("Just words\non two lines\n")
    assert plain.title is None and plain.authors == [] and plain.text == "Just words\non two lines"
    underscore = parse_markdown_text("# Title #\r\n\r\n_by Emily Dickinson_\r\n\r\nline one\r\nline two\r\n")
    assert underscore.title == "Title" and underscore.authors == ["Emily Dickinson"] and underscore.text == "line one\r\nline two"
    front = parse_markdown_text("---\ntitle: \"Ozymandias\"\nauthor: Percy Shelley\n---\n\nI met a traveller\n")
    assert front.title == "Ozymandias" and front.authors == ["Percy Shelley"]


def test_a_markdown_file_becomes_an_editable_text(client, tmp_path):
    path = tmp_path / "1889 - A London Plane-Tree.md"
    path.write_bytes(POEM.encode("utf-8"))
    r = client.post("/v2/texts", json={"path": str(path)})
    assert r.status_code == 201, r.text
    text = r.json()["text"]
    assert text["title"] == "A London Plane-Tree" and text["authors"] == ["Amy Levy"]
    assert text["original_text"].startswith("Green is the plane-tree") and "\n\n    They droop" in text["original_text"]
    assert text["origin_path"] == str(path)
    patched = client.patch(f"/v2/texts/{text['id']}", json={"metadata": {"decade": "1880s", "gender": "female"}}).json()["text"]
    assert patched["metadata"] == {"decade": "1880s", "gender": "female"}
    assert client.get("/v2/texts", params={"q": "levy"}).json()["texts"][0]["id"] == text["id"]


def test_markdown_text_without_a_body_is_refused_with_a_reason(client, tmp_path):
    path = tmp_path / "empty.md"
    path.write_text("# Only a title\n\n*A poet*\n", encoding="utf-8")
    r = client.post("/v2/texts", json={"path": str(path)})
    assert r.status_code == 422 and "no text" in r.json()["error"]["message"]


def poem_folder(tmp_path) -> Path:
    folder = tmp_path / "poems"
    (folder / "Amy Levy").mkdir(parents=True)
    (folder / "Anne Finch").mkdir()
    (folder / "Amy Levy" / "1889 - A London Plane-Tree.md").write_bytes(POEM.encode("utf-8"))
    (folder / "Anne Finch" / "1713 - The Spleen.md").write_text("# The Spleen\n\n*Anne Finch*\n\nWhat art thou, Spleen,\nwhich every thing dost ape?\n", encoding="utf-8")
    (folder / "Anne Finch" / "plain.txt").write_text("A plain text poem\nin two lines\n", encoding="utf-8")
    (folder / "Anne Finch" / "cover.png").write_bytes(b"\x89PNG")
    (folder / "Anne Finch" / "book.epub").write_bytes(b"not really")
    return folder


def test_texts_from_folder_previews_then_imports_and_skips_what_it_cannot(client, tmp_path):
    folder = poem_folder(tmp_path)
    preview = client.post("/v2/texts/import-folder", json={"path": str(folder), "preview": True}).json()
    assert preview["preview"] is True and preview["found"] == 3 and len(preview["would_add"]) == 3
    assert {w["title"] for w in preview["would_add"]} == {"A London Plane-Tree", "The Spleen", "plain"}
    assert len(preview["skipped"]) == 2 and client.get("/v2/texts").json()["texts"] == []
    done = client.post("/v2/texts/import-folder", json={"path": str(folder)}).json()
    assert len(done["texts"]) == 3 and not done["errors"] and {s["reason"][:5] for s in done["skipped"]} == {"Books", "Not a"}
    assert {t["title"]: t["authors"] for t in done["texts"]}["The Spleen"] == ["Anne Finch"]
    again = client.post("/v2/texts/import-folder", json={"path": str(folder)}).json()
    assert again["texts"] == [] and len(again["already_imported"]) == 3
    assert len(client.get("/v2/texts").json()["texts"]) == 3


def test_texts_folder_reports_a_bad_file_and_still_imports_the_rest(client, tmp_path):
    folder = poem_folder(tmp_path)
    (folder / "bad.md").write_bytes(b"\xff\xfe\x00bad")
    done = client.post("/v2/texts/import-folder", json={"path": str(folder)}).json()
    assert len(done["texts"]) == 3 and len(done["errors"]) == 1 and done["errors"][0]["path"].endswith("bad.md")


# ---- F03, F04: folder preview and EPUB or TXT --------------------------------------------------------------------
def book_folder(tmp_path) -> Path:
    folder = tmp_path / "books"
    for author, titles in (("Mary Shelley", ["1826 - The Last Man"]), ("Cory Doctorow", ["2008 - Little Brother", "2009 - Makers"])):
        (folder / author).mkdir(parents=True)
        for title in titles:
            (folder / author / f"{title}.txt").write_text(prose(title[:4], 120), encoding="utf-8")
            make_epub(folder / author / f"{title}.epub", standard_sections(), title=title[7:], author=author)
    (folder / "Cory Doctorow" / "Alone.txt").write_text(prose("alone", 120), encoding="utf-8")
    (folder / "notes.rtf").write_bytes(b"x")
    return folder


def test_folder_preview_counts_formats_and_same_book_pairs(client, tmp_path):
    folder = book_folder(tmp_path)
    p = client.post("/v2/collections/import-folder/preview", json={"path": str(folder)}).json()
    assert p["total_files"] == 7 and p["formats"] == {"txt": 4, "epub": 3} and p["subfolders"] == 2
    assert p["same_book_pairs"] == 3 and p["unsupported_count"] == 1 and p["already_imported"] == 0
    assert p["would_import"] == {"both": 7, "epub": 4, "txt": 4}
    assert p["author_folders"] == ["Cory Doctorow", "Mary Shelley"]
    assert client.get("/v2/sources").json()["sources"] == []     # a preview imports nothing


def test_folder_import_can_prefer_one_format_and_stays_recursive(client, tmp_path):
    folder = book_folder(tmp_path)
    both = client.post("/v2/collections/import-folder", json={"path": str(folder)}).json()
    assert len(both["sources"]) == 7 and both["left_out"] == []
    for source in both["sources"]:
        client.delete(f"/v2/sources/{source['id']}")
    epub = client.post("/v2/collections/import-folder", json={"path": str(folder), "prefer": "epub"}).json()
    assert sorted(s["format"] for s in epub["sources"]) == ["epub", "epub", "epub", "txt"]
    assert len(epub["left_out"]) == 3 and all(p.endswith(".txt") for p in epub["left_out"])
    for source in epub["sources"]:
        client.delete(f"/v2/sources/{source['id']}")
    txt = client.post("/v2/collections/import-folder", json={"path": str(folder), "prefer": "txt"}).json()
    assert sorted(s["format"] for s in txt["sources"]) == ["txt"] * 4 and len(txt["left_out"]) == 3
    assert client.post("/v2/collections/import-folder", json={"path": str(folder), "prefer": "pdf"}).status_code == 422


def test_author_from_folder_fills_only_missing_authors(client, tmp_path):
    folder = book_folder(tmp_path)
    done = client.post("/v2/collections/import-folder", json={"path": str(folder), "prefer": "txt", "author_from_folder": True}).json()
    authors = {s["title"]: s["authors"] for s in done["sources"]}
    assert authors["2009 - Makers"] == ["Cory Doctorow"] and authors["Alone"] == ["Cory Doctorow"]


# ---- F15: details from a CSV -------------------------------------------------------------------------------------
CATALOG = ("author,title,year,decade,gender,country,epub,txt,licence,notes\n"
           'Mary Shelley,"The Last Man",1826,1820s,female,United Kingdom,"books/Mary Shelley/1826 - The Last Man.epub","books/Mary Shelley/1826 - The Last Man.txt",PD,\n'
           'Cory Doctorow,Little Brother,2008,2000s,male,Canada,,,CC,"a ""quoted"" note"\n'
           'Nobody Here,Missing Book,1900,1900s,male,Mars,books/none.epub,,PD,\n')


def test_csv_details_match_by_path_then_title_preview_then_write(client, tmp_path):
    folder = book_folder(tmp_path / "root")
    client.post("/v2/collections/import-folder", json={"path": str(folder)})
    sources = {s["path"].replace(chr(92), "/").rsplit("/", 1)[-1]: s for s in client.get("/v2/sources").json()["sources"]}
    csv_path = tmp_path / "catalog.csv"
    csv_path.write_bytes(("﻿" + CATALOG).encode("utf-8"))
    preview = client.post("/v2/sources/import-details", json={"path": str(csv_path)}).json()
    assert preview["applied"] is False and preview["rows"] == 3 and preview["matched_rows"] == 2
    by_row = {m["row"]: m for m in preview["matches"]}
    assert by_row[2]["by"] == "path" and len(by_row[2]["sources"]) == 2          # the EPUB and the TXT copy
    assert by_row[3]["by"] == "title" and len(by_row[3]["sources"]) == 2
    assert by_row[2]["fields"]["decade"] == "1820s" and "epub" not in by_row[2]["fields"] and "notes" not in by_row[2]["fields"]
    assert by_row[3]["fields"]["notes"] == 'a "quoted" note'
    assert [u["row"] for u in preview["unmatched"]] == [4] and preview["unmatched"][0]["reason"]
    assert preview["detail_columns"] == ["year", "decade", "gender", "country", "licence", "notes"]
    assert client.get(f"/v2/sources/{sources['1826 - The Last Man.txt']['id']}").json()["source"]["metadata"] == {}   # nothing written yet
    done = client.post("/v2/sources/import-details", json={"path": str(csv_path), "apply": True}).json()
    assert done["applied"] is True and done["updated_sources"] == 4
    txt = client.get(f"/v2/sources/{sources['1826 - The Last Man.txt']['id']}").json()["source"]
    assert txt["metadata"]["country"] == "United Kingdom" and txt["metadata"]["year"] == "1826"
    assert txt["title"] == "The Last Man" and txt["authors"] == ["Mary Shelley"]          # names set from the catalog
    brother = client.get(f"/v2/sources/{sources['2008 - Little Brother.txt']['id']}").json()["source"]
    assert brother["metadata"]["gender"] == "male" and brother["authors"] == ["Cory Doctorow"]


def test_csv_import_can_keep_names_and_existing_values(client, tmp_path):
    folder = book_folder(tmp_path / "root")
    imported = client.post("/v2/collections/import-folder", json={"path": str(folder), "prefer": "epub"}).json()["sources"]
    last_man = next(s for s in imported if s["format"] == "epub" and "Last" in s["path"])
    client.patch(f"/v2/sources/{last_man['id']}", json={"metadata": {"decade": "kept", "own": "mine"}})
    csv_path = tmp_path / "catalog.csv"
    csv_path.write_text(CATALOG, encoding="utf-8")
    client.post("/v2/sources/import-details", json={"path": str(csv_path), "apply": True, "set_names": False, "overwrite": False})
    after = client.get(f"/v2/sources/{last_man['id']}").json()["source"]
    assert after["metadata"]["decade"] == "kept" and after["metadata"]["own"] == "mine" and after["metadata"]["country"] == "United Kingdom"
    assert after["title"] == last_man["title"]


@pytest.mark.parametrize("content,code", [("", "csv_empty"), ("country,notes\nUK,x\n", "csv_no_key"), ("title,title\na,b\n", "csv_header")])
def test_csv_import_refuses_unusable_files_with_a_reason(client, tmp_path, content, code):
    path = tmp_path / "bad.csv"
    path.write_text(content, encoding="utf-8")
    r = client.post("/v2/sources/import-details", json={"path": str(path)})
    assert r.status_code == 422 and r.json()["error"]["code"] == code, r.text
    assert client.post("/v2/sources/import-details", json={"path": str(tmp_path / "none.csv")}).status_code == 404


def test_package_1b_needed_no_migration():
    from wisp_slice.v2.migrations import LATEST_VERSION
    assert LATEST_VERSION >= 8     # 1B added none (8 was Observe's); later packages add their own


def test_missing_folders_are_reported_not_crashed(client, tmp_path):
    gone = str(tmp_path / "nowhere")
    assert client.post("/v2/collections/import-folder/preview", json={"path": gone}).status_code == 404
    assert client.post("/v2/texts/import-folder", json={"path": gone}).status_code == 404
    assert client.post("/v2/collections/import-folder", json={"path": gone}).status_code == 404


def test_symbol_heavy_text_gets_smaller_passages_than_prose():
    from wisp_slice.v2.extract import DENSE_MAX_PASSAGE_CHARS, passage_limit
    assert passage_limit("The tide rolled over the harbour wall. " * 50, 4000) == 4000
    assert passage_limit("1234 5678 !@#$ %^&* 9999 " * 50, 4000) == DENSE_MAX_PASSAGE_CHARS
    assert passage_limit("海の波が港の壁を越えて転がった。" * 50, 4000) == DENSE_MAX_PASSAGE_CHARS
    assert passage_limit("The tide rolled over the harbour wall. " * 50, 1200) == 1200


def test_the_model_profile_limits_are_not_part_of_the_model_identity():
    from dataclasses import asdict
    from wisp_slice.embeddings import MAX_PASSAGE_CHARS, MXBAI_PROFILE, NOMIC_PROFILE, max_passage_chars
    assert "max_passage_chars" not in asdict(MXBAI_PROFILE)        # it would change the identity of existing databases
    assert MAX_PASSAGE_CHARS == {"nomic": 4000, "mxbai": 1200}

    class Fake:
        profile = NOMIC_PROFILE
    assert max_passage_chars(Fake()) == 4000 and max_passage_chars(object()) is None
