"""Editable texts and variants: tagging, bind-on-first-swap cycling, edits, undo, change log."""
from __future__ import annotations

import threading
import zlib
from collections import OrderedDict
import os
from pathlib import Path
from typing import Any

from ..errors import WispError
from ..pos import MAX_POEM_CHARACTERS, MAX_POEM_OCCURRENCES
from .db import Database
from .extract import extract
from .grammar import article_fix, same_number
from .library import Library
from .docx_text import is_docx, read_docx_text
from .extract import MOBI_SUFFIXES
from .markdown_text import MARKDOWN_SUFFIXES, is_markdown, read_markdown_text
from .observe import Observe
from . import formatting, language
from .text_ops import (VariantState, _last_word, changed_word_count, detect_page_breaks, pages_of, replay, tokenize,
                       validate_breaks)
from .util import (clean_authors, clean_metadata, clean_name, clean_tags, dumps, err, loads, new_id, not_found, now,
                   reject_unknown, sha256_text)

MARK_THEMES = ("underline", "block", "rounded", "cite_sup", "cite_sub", "strike_ghost")
PASSAGE_THEMES = ("hover_all", "trail", "outline", "margin_index")
MAX_TEXT_CHARACTERS = MAX_POEM_CHARACTERS


def text_dict(row, *, full: bool = True) -> dict:
    out = {"id": row["id"], "title": row["title"], "authors": loads(row["authors"], []), "tags": loads(row["tags"], []),
           "metadata": loads(row["metadata"], {}), "sha256": row["sha256"], "page_breaks": loads(row["page_breaks"], []),
           "origin_path": row["origin_path"], "created_at": row["created_at"], "deleted_at": row["deleted_at"],
           "length": len(row["original_text"])}
    if full:
        out["original_text"] = row["original_text"]
    return out


class Compose:
    def __init__(self, db: Database, library: Library, observe: Observe, extractor: Any) -> None:
        self.db = db
        self.library = library
        self.observe = observe
        self.extractor = extractor
        self._tags: OrderedDict[str, list[dict]] = OrderedDict()
        self._lock = threading.Lock()

    # ----- editable texts -----------------------------------------------
    def _tags_clean(self, value: Any) -> list[str]:
        return self.library.tag_registry.canon(clean_tags(value))

    def get_text(self, text_id: str, *, include_deleted: bool = False):
        row = self.db.one("SELECT * FROM editable_text WHERE id=?", (text_id,))
        if row is None or (row["deleted_at"] and not include_deleted):
            raise not_found("text", text_id)
        return row

    def create_text(self, payload: dict) -> dict:
        reject_unknown(payload, {"title", "authors", "tags", "metadata", "text", "path", "detect_pages"})
        if (payload.get("text") is None) == (payload.get("path") is None):
            raise err("invalid_request", "Give either text or path.", 422)
        origin = title = None
        authors = clean_authors(payload.get("authors")) if "authors" in payload else None
        if payload.get("path") is not None:
            path = Library._path(payload["path"])
            if path.is_symlink() or not path.is_file():
                raise err("source_missing", "That file is not available.", 404)
            if is_markdown(path):
                # Title and poet come from the file; the lines are kept exactly as written.
                parsed = read_markdown_text(path)
                text, origin, title = parsed.text, str(path), parsed.title
                authors = authors if authors is not None else parsed.authors
                pdf_breaks = None
            elif is_docx(path):
                # Word: an empty paragraph is a blank line between stanzas, a soft break stays a line break.
                parsed_docx = read_docx_text(path)
                text, origin, title = parsed_docx.text, str(path), parsed_docx.title
                authors = authors if authors is not None else parsed_docx.authors
                pdf_breaks = None
            else:
                extracted = extract(path)
                text, origin, title = extracted.reading_text, str(path), extracted.title
                authors = authors if authors is not None else extracted.authors
                pdf_breaks = self._pdf_breaks(extracted)
        else:
            text, pdf_breaks = payload["text"], None
            if not isinstance(text, str):
                raise err("invalid_request", "text must be a string.", 422, field="text")
        if payload.get("title") is not None:
            title = clean_name(payload["title"], "title")
        if not title:
            raise err("invalid_request", "title is required.", 422, field="title")
        try:
            text.encode("utf-8")
        except UnicodeEncodeError as exc:
            raise err("invalid_text", "The text contains characters that cannot be stored as UTF-8.", 422) from exc
        if not text.strip():
            raise err("invalid_text", "The text is empty.", 422)
        if len(text) > MAX_TEXT_CHARACTERS:
            raise err("text_too_long", f"Editable texts hold up to {MAX_TEXT_CHARACTERS:,} characters.", 413)
        detect = payload.get("detect_pages", True)
        if not isinstance(detect, bool):
            raise err("invalid_request", "detect_pages must be true or false.", 422)
        breaks = sorted(set(pdf_breaks or []) | set(detect_page_breaks(text))) if detect else list(pdf_breaks or [])
        text_id = new_id("txt")
        with self.db.tx():
            self.db.run("INSERT INTO editable_text(id,title,authors,tags,metadata,original_text,sha256,page_breaks,origin_path,created_at) "
                        "VALUES(?,?,?,?,?,?,?,?,?,?)",
                        (text_id, title, dumps(authors or []), dumps(self._tags_clean(payload.get("tags"))),
                         dumps(clean_metadata(payload.get("metadata"))), text, sha256_text(text), dumps(breaks), origin, now()))
        return text_dict(self.get_text(text_id))

    def import_folder(self, payload: dict) -> dict:
        """Every TXT, Markdown or Word file in a folder (and its subfolders) becomes a text. With `preview` nothing is
        written: the answer lists what would be added, what is already here and what would be skipped."""
        reject_unknown(payload, {"path", "preview"})
        folder = Library._path(payload.get("path"))
        if not folder.is_dir():
            raise err("folder_missing", "That folder is not available.", 404)
        preview = payload.get("preview", False)
        if not isinstance(preview, bool):
            raise err("invalid_request", "preview must be true or false.", 422)
        suffixes = (".txt", ".docx", *MARKDOWN_SUFFIXES)
        books = (".epub", ".pdf")
        have = {r["origin_path"] for r in self.db.all("SELECT origin_path FROM editable_text WHERE deleted_at IS NULL AND origin_path IS NOT NULL")}
        files, skipped = [], []
        for current, dirs, names in os.walk(folder, followlinks=False):
            dirs.sort()
            for name in sorted(names):
                full = Path(current) / name
                suffix = full.suffix.casefold()
                if suffix in suffixes:
                    files.append(full)
                elif suffix in books:
                    skipped.append({"path": str(full), "reason": "Books go in Sources. Texts take TXT, Markdown and Word files."})
                elif suffix in MOBI_SUFFIXES:
                    skipped.append({"path": str(full), "reason": "MOBI files can’t be imported. Convert to EPUB first, for example with Calibre."})
                else:
                    skipped.append({"path": str(full), "reason": "Not a TXT, Markdown or Word file."})
        already = [str(f) for f in files if str(f) in have]
        fresh = [f for f in files if str(f) not in have]
        if preview:
            would_add, errors = [], []
            for f in fresh:
                try:
                    if is_markdown(f):
                        parsed = read_markdown_text(f)
                        would_add.append({"path": str(f), "title": parsed.title, "authors": parsed.authors})
                    elif is_docx(f):
                        parsed_docx = read_docx_text(f)
                        would_add.append({"path": str(f), "title": parsed_docx.title, "authors": parsed_docx.authors})
                    else:
                        would_add.append({"path": str(f), "title": f.stem, "authors": []})
                except WispError as exc:
                    errors.append({"path": str(f), **exc.as_detail()})
            return {"preview": True, "found": len(files), "would_add": would_add, "texts": [], "already_imported": already,
                    "skipped": skipped, "errors": errors}
        texts, errors = [], []
        for f in fresh:
            try:
                item = self.create_text({"path": str(f)})
                item.pop("original_text", None)
                texts.append(item)
            except WispError as exc:
                errors.append({"path": str(f), **exc.as_detail()})
        return {"preview": False, "found": len(files), "would_add": [], "texts": texts, "already_imported": already,
                "skipped": skipped, "errors": errors}

    @staticmethod
    def _pdf_breaks(extracted) -> list[int]:
        if extracted.format != "pdf":
            return []
        pages = sorted({e.page for e in extracted.paragraphs if e.page is not None})
        starts = {}
        for e in extracted.paragraphs:
            starts.setdefault(e.page, e.base)
        return [starts[p] for p in pages[1:]]

    def list_texts(self, q: str | None, tag: str | None) -> list[dict]:
        out = []
        for row in self.db.all("SELECT * FROM editable_text WHERE deleted_at IS NULL ORDER BY created_at, rowid"):
            item = text_dict(row, full=False)
            if q and q.casefold() not in (item["title"] + " " + " ".join(item["authors"])).casefold():
                continue
            if tag and tag.casefold() not in {t.casefold() for t in item["tags"]}:
                continue
            item["variant_count"] = self.db.one("SELECT COUNT(*) AS n FROM variant WHERE text_id=? AND deleted_at IS NULL", (row["id"],))["n"]
            out.append(item)
        return out

    def text(self, text_id: str) -> dict:
        row = self.get_text(text_id)
        out = text_dict(row)
        out["variants"] = [self._with_display(self.variant_summary(v), v) for v in self.db.all(
            "SELECT * FROM variant WHERE text_id=? AND deleted_at IS NULL ORDER BY created_at, rowid", (text_id,))]
        out["pages"] = pages_of(out["page_breaks"], len(row["original_text"]))
        return out

    def patch_text(self, text_id: str, payload: dict) -> dict:
        reject_unknown(payload, {"title", "authors", "tags", "metadata", "page_breaks"})
        row = self.get_text(text_id)
        sets, params = [], []
        if "title" in payload:
            sets.append("title=?"); params.append(clean_name(payload["title"], "title"))
        if "authors" in payload:
            sets.append("authors=?"); params.append(dumps(clean_authors(payload["authors"])))
        if "tags" in payload:
            sets.append("tags=?"); params.append(dumps(self._tags_clean(payload["tags"])))
        if "metadata" in payload:
            sets.append("metadata=?"); params.append(dumps(clean_metadata(payload["metadata"])))
        if "page_breaks" in payload:
            sets.append("page_breaks=?"); params.append(dumps(validate_breaks(payload["page_breaks"], len(row["original_text"]))))
        if sets:
            with self.db.tx():
                self.db.run(f"UPDATE editable_text SET {','.join(sets)} WHERE id=?", (*params, text_id))
        return self.text(text_id)

    # ----- variants ---------------------------------------------------------
    def get_variant(self, variant_id: str, *, include_deleted: bool = False):
        row = self.db.one("SELECT * FROM variant WHERE id=?", (variant_id,))
        if row is None or (row["deleted_at"] and not include_deleted):
            raise not_found("variant", variant_id)
        return row

    @staticmethod
    def variant_summary(row) -> dict:
        return {"id": row["id"], "text_id": row["text_id"], "parent_variant_id": row["parent_variant_id"],
                "name": row["name"], "group_id": row["group_id"], "revision": row["revision"],
                "mark_theme": row["mark_theme"], "passage_theme": row["passage_theme"],
                "created_at": row["created_at"], "updated_at": row["updated_at"], "deleted_at": row["deleted_at"]}

    def _with_display(self, summary: dict, row) -> dict:
        """Adds the counts/names screens show: `change_count` and `group_name` (bound group, else null).

        `change_count` is the number of words that differ from the original, not the number of clicks it took to get
        there: cycling one word through five candidates is one changed word. It describes the variant as it is now,
        also when an older revision of it is read.
        """
        current = row["current_text"]
        n = changed_word_count(row["base_text"], current)
        if n == 0 and (current != row["base_text"]
                       or loads(row["current_format"], None) != loads(row["base_format"], None)
                       or loads(row["page_breaks"], []) != loads(row["base_page_breaks"], [])):
            n = 1   # only punctuation, spacing, formatting or page breaks changed: still something to revert
        group = self.db.one("SELECT name FROM paragraph_group WHERE id=?", (summary["group_id"],)) if summary["group_id"] else None
        return {**summary, "change_count": n, "group_name": group["name"] if group else None}

    def _changes(self, variant_id: str) -> list[dict]:
        return [dict(r) for r in self.db.all("SELECT * FROM variant_change WHERE variant_id=? ORDER BY revision", (variant_id,))]

    def _state(self, row) -> VariantState:
        state = replay(row["base_text"], loads(row["base_page_breaks"], []), self._changes(row["id"]),
                       loads(row["base_format"], None))
        if state.text != row["current_text"]:
            raise err("variant_log_inconsistent", "The change log does not reproduce the stored text.", 500)
        if formatting.dumps_fmt(state.fmt) != formatting.dumps_fmt(loads(row["current_format"], formatting.empty())):
            raise err("variant_log_inconsistent", "The change log does not reproduce the stored formatting.", 500)
        return state

    def _state_at(self, row, revision: int) -> VariantState:
        """The state right after `revision` was applied, replayed through the same machinery as `_state`."""
        changes = [c for c in self._changes(row["id"]) if c["revision"] <= revision]
        return replay(row["base_text"], loads(row["base_page_breaks"], []), changes, loads(row["base_format"], None))

    def variant(self, variant_id: str, *, tokens: bool = True, include_deleted: bool = False,
                revision: Any = None) -> dict:
        row = self.get_variant(variant_id, include_deleted=include_deleted)
        summary = self.variant_summary(row)
        if revision is None:
            state = self._state(row)
        else:
            text = str(revision).strip()
            at = int(text) if text.isascii() and text.isdigit() else -1
            if at < 0:
                raise err("invalid_request", "revision must be a non-negative integer.", 422, field="revision")
            if at > row["revision"]:
                raise err("revision_not_found", "The variant has no such revision.", 404, current_revision=row["revision"])
            state = self.state_for(row, at)
            summary["revision"] = at
        out = self._with_display(summary, row)
        out.update(current_text=state.text, page_breaks=state.breaks,
                   pages=pages_of(state.breaks, len(state.text)),
                   marks=[m.public() for m in state.changed_marks()], can_undo=bool(state.stack), can_redo=bool(state.redo),
                   format=formatting.public(state.fmt),
                   pos_overrides=[dict(o) for o in state.pos_over])
        if tokens:
            out["tokens"] = self.variant_tokens(state.text, state)
        return out

    def state_for(self, row, revision: int) -> VariantState:
        return self._state(row) if revision == row["revision"] else self._state_at(row, revision)

    def create_variant(self, text_id: str, payload: dict) -> dict:
        reject_unknown(payload, {"name", "parent_variant_id", "group_id"})
        text = self.get_text(text_id)
        group_id = payload.get("group_id")
        base, breaks, parent_group = text["original_text"], loads(text["page_breaks"], []), None
        base_format = formatting.empty()
        parent_id = payload.get("parent_variant_id")
        parent = None
        if parent_id is not None:
            parent = self.get_variant(parent_id)
            if parent["text_id"] != text_id:
                raise err("invalid_request", "The parent variant belongs to a different text.", 422)
            parent_group = parent["group_id"]
        if group_id is not None:
            self.observe.get_group(group_id)
            if parent_group and parent_group != group_id:
                raise err("variant_bound_to_other_group", "The parent variant is bound to a different paragraph group.", 409,
                          bound_group_id=parent_group)
        else:
            group_id = parent_group
        count = self.db.one("SELECT COUNT(*) AS n FROM variant WHERE text_id=?", (text_id,))["n"]
        name = clean_name(payload["name"]) if payload.get("name") is not None else f"Variant {count + 1}"
        variant_id, stamp = new_id("var"), now()
        with self.db.tx():
            if parent is None:
                self.db.run("INSERT INTO variant(id,text_id,parent_variant_id,name,group_id,base_text,base_page_breaks,current_text,"
                            "page_breaks,revision,created_at,updated_at,base_format,current_format) VALUES(?,?,?,?,?,?,?,?,?,0,?,?,?,?)",
                            (variant_id, text_id, parent_id, name, group_id, base, dumps(breaks), base, dumps(breaks), stamp, stamp,
                             formatting.dumps_fmt(base_format), formatting.dumps_fmt(base_format)))
            else:
                self._clone_from(parent, variant_id, name, group_id, stamp)
        return self.variant(variant_id, tokens=False)

    def _clone_from(self, parent, variant_id: str, name: str, group_id: str | None, stamp: str) -> None:
        """A copy of a variant is the whole variant: the same starting text and the same change log under new ids, so the
        copy keeps its marks, where each word came from, undo and redo, and its mark and passage themes. Revert whole text
        on the copy goes back to the same text as on the parent. Called inside the caller's transaction."""
        self.db.run("INSERT INTO variant(id,text_id,parent_variant_id,name,group_id,base_text,base_page_breaks,current_text,"
                    "page_breaks,revision,mark_theme,passage_theme,created_at,updated_at,base_format,current_format) "
                    "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (variant_id, parent["text_id"], parent["id"], name, group_id, parent["base_text"], parent["base_page_breaks"],
                     parent["current_text"], parent["page_breaks"], parent["revision"], parent["mark_theme"],
                     parent["passage_theme"], stamp, stamp, parent["base_format"], parent["current_format"]))
        changes = self._changes(parent["id"])
        ids = {c["id"]: new_id("chg") for c in changes}
        for c in changes:
            self.db.run("INSERT INTO variant_change(id,variant_id,revision,kind,char_start,char_end,before,after,pos,group_id,chunk_id,"
                        "chunk_char_start,chunk_char_end,rank,score,undoes,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        (ids[c["id"]], variant_id, c["revision"], c["kind"], c["char_start"], c["char_end"], c["before"],
                         c["after"], c["pos"], c["group_id"], c["chunk_id"], c["chunk_char_start"], c["chunk_char_end"],
                         c["rank"], c["score"], ids.get(c["undoes"], c["undoes"]), c["created_at"]))

    def patch_variant(self, variant_id: str, payload: dict) -> dict:
        reject_unknown(payload, {"name", "mark_theme", "passage_theme"})
        self.get_variant(variant_id)
        sets, params = [], []
        if "name" in payload:
            sets.append("name=?"); params.append(clean_name(payload["name"]))
        if "mark_theme" in payload:
            if payload["mark_theme"] not in MARK_THEMES:
                raise err("invalid_request", "mark_theme must be one of " + ", ".join(MARK_THEMES) + ".", 422)
            sets.append("mark_theme=?"); params.append(payload["mark_theme"])
        if "passage_theme" in payload:
            if payload["passage_theme"] not in PASSAGE_THEMES:
                raise err("invalid_request", "passage_theme must be one of " + ", ".join(PASSAGE_THEMES) + ".", 422)
            sets.append("passage_theme=?"); params.append(payload["passage_theme"])
        if sets:
            with self.db.tx():
                self.db.run(f"UPDATE variant SET {','.join(sets)} WHERE id=?", (*params, variant_id))
        return self.variant(variant_id, tokens=False)

    # ----- tagging ------------------------------------------------------------
    def tag_tokens(self, text: str) -> list[dict]:
        key = sha256_text(text)
        with self._lock:
            hit = self._tags.get(key)
            if hit is not None:
                self._tags.move_to_end(key)
                return hit
        segments = tokenize(text)
        words = [(s, e) for s, e, w in segments if w]
        pos_by_start: dict[int, str] = {}
        lemma_by_start: dict[int, str] = {}
        for batch_start in range(0, len(words), MAX_POEM_OCCURRENCES):
            batch = words[batch_start:batch_start + MAX_POEM_OCCURRENCES]
            occurrences = [{"occurrence": i, "start": s, "end": e} for i, (s, e) in enumerate(batch)]
            tagged = self.extractor.tag_poem(text, occurrences)["occurrences"]
            for item in tagged:
                pos_by_start[item["start"]] = item["pos"]
                if item.get("lemma"):
                    lemma_by_start[item["start"]] = str(item["lemma"]).casefold()
        tokens = [{"occurrence_id": i, "char_start": s, "char_end": e, "text": text[s:e],
                   "pos": pos_by_start.get(s) if w else None, "is_word": w,
                   **({"lemma": lemma_by_start[s]} if w and s in lemma_by_start else {})}
                  for i, (s, e, w) in enumerate(segments)]
        with self._lock:
            self._tags[key] = tokens
            while len(self._tags) > 8:
                self._tags.popitem(last=False)
        return tokens

    def variant_tokens(self, text: str, state: VariantState) -> list[dict]:
        """Tokens with the variant's POS overrides ("Treat as ...") applied; cached tagging is not modified."""
        tokens = self.tag_tokens(text)
        if not state.pos_over:
            return tokens
        out = []
        for t in tokens:
            pos = state.override_at(t["char_start"], t["char_end"]) if t["is_word"] else None
            out.append({**t, "pos": pos, "pos_override": True, "auto_pos": t["pos"]} if pos else t)
        return out

    def tag(self, variant_id: str) -> dict:
        row = self.get_variant(variant_id)
        return {"variant_id": variant_id, "revision": row["revision"],
                "tokens": self.variant_tokens(row["current_text"], self._state(row))}

    # ----- changes ------------------------------------------------------------
    @staticmethod
    def _revision(payload: dict, row) -> None:
        expected = payload.get("expected_revision")
        if type(expected) is not int or expected < 0:
            raise err("invalid_request", "expected_revision must be a non-negative integer.", 422, field="expected_revision")
        if expected != row["revision"]:
            raise err("stale_revision", "The variant changed since it was loaded.", 409, current_revision=row["revision"])

    @staticmethod
    def _span(payload: dict, length: int) -> tuple[int, int]:
        cs, ce = payload.get("char_start"), payload.get("char_end")
        if type(cs) is not int or type(ce) is not int or not 0 <= cs <= ce <= length:
            raise err("invalid_span", "char_start and char_end must be integer offsets within the text.", 422)
        return cs, ce

    def _persist(self, row, state: VariantState, change: dict) -> dict:
        revision = row["revision"] + 1
        change = {**change, "id": new_id("chg"), "variant_id": row["id"], "revision": revision, "created_at": now()}
        for key in ("pos", "group_id", "chunk_id", "chunk_char_start", "chunk_char_end", "rank", "score", "undoes", "char_start", "char_end"):
            change.setdefault(key, None)
        with self.db.tx():
            self.db.run("INSERT INTO variant_change(id,variant_id,revision,kind,char_start,char_end,before,after,pos,group_id,chunk_id,"
                        "chunk_char_start,chunk_char_end,rank,score,undoes,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        (change["id"], row["id"], revision, change["kind"], change["char_start"], change["char_end"],
                         change["before"], change["after"], change["pos"], change["group_id"], change["chunk_id"],
                         change["chunk_char_start"], change["chunk_char_end"], change["rank"], change["score"],
                         change["undoes"], change["created_at"]))
            self.db.run("UPDATE variant SET current_text=?, page_breaks=?, current_format=?, revision=?, updated_at=? "
                        "WHERE id=? AND revision=?",
                        (state.text, dumps(state.breaks), formatting.dumps_fmt(state.fmt), revision, change["created_at"],
                         row["id"], row["revision"]))
        return change

    SWAP_KINDS = ("swap", "cycle", "revert")

    def _run_step(self, row, state: VariantState, cs: int, ce: int) -> dict | None:
        """The newest change, when it is a swap of this very word and nothing came after it (no undo, redo or other change)."""
        last = self.db.one("SELECT * FROM variant_change WHERE variant_id=? ORDER BY revision DESC LIMIT 1", (row["id"],))
        if last is None or last["kind"] not in self.SWAP_KINDS or last["before"] == last["after"]:
            return None
        if not state.stack or state.stack[-1][0]["id"] != last["id"]:
            return None
        mark = state.mark_at(cs, ce)
        return dict(last) if mark is not None and mark.change_id == last["id"] else None

    def save_swap(self, row, state: VariantState, change: dict) -> dict:
        """Applies and stores one swap, cycle or revert made from the text as it is now.

        One run of clicks on one word is one step of history: when the newest change is a swap of this same word, the new
        one takes its place (keeping its `before`) instead of being added, and a run that comes back to the word it began
        with leaves no step at all. The log stays append-only: the row that takes a place names the row it replaces in
        `undoes` (see VariantState.apply), and `changes()` leaves the replaced rows out. Revisions still advance by one.
        """
        defaults = {"id": "pending", "chunk_id": None, "chunk_char_start": None, "chunk_char_end": None, "rank": None,
                    "score": None, "undoes": None}
        word_end = change["char_end"]
        word = _last_word(change["after"])
        last = self._run_step(row, state, word_end - len(_last_word(state.text[change["char_start"]:word_end])), word_end)
        if last is None:
            state.apply({**defaults, **change})
            return self._persist(row, state, change)
        start, before = last["char_start"], last["before"]
        base_text = state.text[:start] + before + state.text[start + len(last["after"]):]
        base_marks = state.stack[-1][1]
        w_start = start + len(before) - len(_last_word(before))
        w_end = start + len(before)
        base_word = base_text[w_start:w_end]
        base_mark = next((m for m in base_marks if m.start == w_start and m.end == w_end), None)
        if word == base_word:        # back where the run began: no step
            merged = {"kind": "revert", "char_start": w_start, "char_end": w_end, "before": base_word, "after": base_word,
                      "pos": change.get("pos"), "group_id": change.get("group_id"), "undoes": last["id"]}
        else:
            kind = "swap" if base_mark is None else ("revert" if word == base_mark.original else "cycle")
            merged = {**{k: v for k, v in change.items() if k not in ("kind", "char_start", "char_end", "before", "after")},
                      "kind": kind, "char_start": w_start, "char_end": w_end, "before": base_word, "after": word,
                      "undoes": last["id"]}
            fix = article_fix(base_text, w_start, word)
            if fix is not None and not any(m.start == fix[0] and m.end == fix[1] for m in base_marks):
                art_start, art_end, article = fix
                merged.update(char_start=art_start, before=base_text[art_start:w_end],
                              after=f"{article}{base_text[art_end:w_start]}{word}")
            if kind == "revert":
                merged.update(chunk_id=None, chunk_char_start=None, chunk_char_end=None, rank=None, score=None)
        state.apply({**defaults, **merged})
        saved = self._persist(row, state, merged)
        # The caller (and the screen) read the step as the person just made it, from the text they were looking at.
        return {**saved, **{k: change[k] for k in ("kind", "char_start", "char_end", "before", "after")}}

    def edit(self, variant_id: str, payload: dict) -> dict:
        reject_unknown(payload, {"expected_revision", "char_start", "char_end", "replacement"})
        row = self.get_variant(variant_id)
        self._revision(payload, row)
        replacement = payload.get("replacement")
        if not isinstance(replacement, str):
            raise err("invalid_request", "replacement must be a string.", 422, field="replacement")
        try:
            replacement.encode("utf-8")
        except UnicodeEncodeError as exc:
            raise err("invalid_text", "The replacement cannot be stored as UTF-8.", 422) from exc
        cs, ce = self._span(payload, len(row["current_text"]))
        before = row["current_text"][cs:ce]
        if before == replacement:
            raise err("no_change", "The replacement is identical to the existing text.", 422)
        if len(row["current_text"]) - len(before) + len(replacement) > MAX_TEXT_CHARACTERS:
            raise err("text_too_long", "The text would exceed the supported length.", 413)
        state = self._state(row)
        change = {"kind": "manual", "char_start": cs, "char_end": ce, "before": before, "after": replacement}
        state.apply({**change, "id": "pending", "pos": None, "group_id": None, "chunk_id": None, "chunk_char_start": None,
                     "chunk_char_end": None, "rank": None, "score": None, "undoes": None})
        saved = self._persist(row, state, change)
        return self._response(variant_id, saved)

    def format(self, variant_id: str, payload: dict) -> dict:
        """POST /variants/{id}/format {revision, block?, runs_set?, runs_clear?}: one undoable `format` change."""
        alias = payload.get("revision")
        reject_unknown(payload, {"expected_revision", "revision", "block", "runs_set", "runs_clear"})
        if "revision" in payload:
            payload = {**{k: v for k, v in payload.items() if k != "revision"}, "expected_revision": alias}
        row = self.get_variant(variant_id)
        self._revision(payload, row)
        if not {"block", "runs_set", "runs_clear"} & set(payload):
            raise err("invalid_request", "Send block, runs_set or runs_clear.", 422)
        state = self._state(row)
        new = formatting.apply_request(state.fmt, len(row["current_text"]), payload)
        before, after = formatting.dumps_fmt(state.fmt), formatting.dumps_fmt(new)
        if before == after:
            raise err("no_change", "That formatting is already applied.", 422)
        change = {"kind": "format", "before": before, "after": after}
        state.apply({**change, "id": "pending"})
        saved = self._persist(row, state, change)
        return self._response(variant_id, saved)

    def revert(self, variant_id: str, payload: dict) -> dict:
        """POST /variants/{id}/revert {revision}: the whole variant back to its original in one undoable change."""
        alias = payload.get("revision")
        reject_unknown(payload, {"expected_revision", "revision"})
        if "revision" in payload:
            payload = {"expected_revision": alias}
        row = self.get_variant(variant_id)
        self._revision(payload, row)
        state = self._state(row)
        unchanged = (state.text == row["base_text"] and state.breaks == state.base_breaks and not state.pos_over
                     and formatting.dumps_fmt(state.fmt) == formatting.dumps_fmt(state.base_fmt))
        if unchanged:
            raise err("no_change", "This variant is already identical to its original.", 422)
        change = {"kind": "revert_all", "char_start": 0, "char_end": len(row["current_text"]),
                  "before": row["current_text"], "after": row["base_text"]}
        state.apply({**change, "id": "pending"})
        saved = self._persist(row, state, change)
        return self._response(variant_id, saved)

    POS_CHOICES = ("ADJ", "ADP", "ADV", "AUX", "CCONJ", "DET", "INTJ", "NOUN", "NUM", "PART", "PRON", "PROPN", "SCONJ", "VERB")

    def pos_override(self, variant_id: str, payload: dict) -> dict:
        """PUT /variants/{id}/pos-overrides {token_start, pos, expected_revision?}: "Treat as ..." (pos null clears)."""
        reject_unknown(payload, {"token_start", "pos", "expected_revision", "revision"})
        if "revision" in payload:
            payload = {**{k: v for k, v in payload.items() if k != "revision"}, "expected_revision": payload["revision"]}
        row = self.get_variant(variant_id)
        if "expected_revision" in payload:
            self._revision(payload, row)
        start, pos = payload.get("token_start"), payload.get("pos")
        if type(start) is not int or start < 0:
            raise err("invalid_request", "token_start must be a non-negative integer.", 422, field="token_start")
        if pos is not None and pos not in self.POS_CHOICES:
            raise err("invalid_request", "pos must be null or one of " + ", ".join(self.POS_CHOICES) + ".", 422, field="pos")
        state = self._state(row)
        token = next((t for t in self.tag_tokens(row["current_text"]) if t["char_start"] == start), None)
        if token is None or not token["is_word"]:
            raise err("not_a_word", "token_start is not the start of a word.", 422)
        end = token["char_end"]
        if state.mark_at(start, end) is not None or state.overlapping(start, end):
            raise err("span_overlaps_change", "A word that was already swapped keeps the part of speech it was swapped as.", 422)
        previous = state.override_at(start, end)
        effective = pos if pos is not None and pos != token["pos"] else None     # same as the automatic tag: no override
        if (previous or None) == effective:
            raise err("no_change", "That word already has this part of speech.", 422)
        change = {"kind": "pos_override", "char_start": start, "char_end": end, "before": previous or "", "after": effective or "",
                  "pos": effective}
        state.apply({**change, "id": "pending", "group_id": None, "chunk_id": None, "chunk_char_start": None,
                     "chunk_char_end": None, "rank": None, "score": None, "undoes": None})
        saved = self._persist(row, state, change)
        return self._response(variant_id, saved)

    def set_page_breaks(self, variant_id: str, payload: dict) -> dict:
        reject_unknown(payload, {"expected_revision", "offsets"})
        row = self.get_variant(variant_id)
        self._revision(payload, row)
        offsets = validate_breaks(payload.get("offsets"), len(row["current_text"]))
        state = self._state(row)
        change = {"kind": "page_break", "before": dumps(state.breaks), "after": dumps(offsets)}
        if state.breaks == offsets:
            raise err("no_change", "Those are already this variant's page breaks.", 422)
        state.apply({**change, "id": "pending"})
        saved = self._persist(row, state, change)
        return self._response(variant_id, saved)

    def undo(self, variant_id: str, payload: dict | None) -> dict:
        payload = payload or {}
        reject_unknown(payload, {"expected_revision"})
        row = self.get_variant(variant_id)
        if "expected_revision" in payload:
            self._revision(payload, row)
        state = self._state(row)
        if not state.stack:
            raise err("nothing_to_undo", "There is nothing left to undo.", 409)
        target = state.stack[-1][0]
        if target["kind"] in ("page_break", "format", "pos_override"):
            change = {"kind": "undo", "before": target["after"], "after": target["before"], "undoes": target["id"]}
            if target["kind"] == "pos_override":
                change.update(char_start=target["char_start"], char_end=target["char_end"])
        else:
            cs = target["char_start"]
            change = {"kind": "undo", "char_start": cs, "char_end": cs + len(target["after"]),
                      "before": target["after"], "after": target["before"], "undoes": target["id"]}
        state.apply({**change, "id": "pending"})
        saved = self._persist(row, state, change)
        return self._response(variant_id, saved)

    def redo(self, variant_id: str, payload: dict | None) -> dict:
        """POST /variants/{id}/redo {expected_revision?}: puts back the change the last undo took away."""
        payload = payload or {}
        reject_unknown(payload, {"expected_revision"})
        row = self.get_variant(variant_id)
        if "expected_revision" in payload:
            self._revision(payload, row)
        state = self._state(row)
        if not state.redo:
            raise err("nothing_to_redo", "There is nothing to redo.", 409)
        target = state.redo[-1]
        change = {"kind": "redo", "before": target["before"], "after": target["after"], "undoes": target["id"]}
        if target["kind"] not in ("page_break", "format"):
            change.update(char_start=target["char_start"], char_end=target["char_end"])
        state.apply({**change, "id": "pending"})
        saved = self._persist(row, state, change)
        return self._response(variant_id, saved)

    def _response(self, variant_id: str, change: dict, **extra: Any) -> dict:
        data = self.variant(variant_id, tokens=False)
        return {"variant": data, "revision": data["revision"], "change": change, **extra}

    def changes(self, variant_id: str) -> dict:
        self.get_variant(variant_id, include_deleted=True)
        rows = self._changes(variant_id)
        # A change is undone while the last word about it in the log is an undo (a redo puts it back).
        undone: set = set()
        for r in rows:
            if r["kind"] == "undo":
                undone.add(r["undoes"])
            elif r["kind"] == "redo":
                undone.discard(r["undoes"])
        # A swap that took the place of the one before it (one run of clicks is one step) hides that one, and a run that
        # came back to its start leaves nothing: the log keeps those rows, the history does not show them.
        replaced = {r["undoes"] for r in rows if r["kind"] in self.SWAP_KINDS and r["undoes"]}
        rows = [r for r in rows if r["id"] not in replaced
                and not (r["kind"] in self.SWAP_KINDS and r["undoes"] and r["before"] == r["after"])]
        for r in rows:
            r["undone"] = r["id"] in undone
        return {"variant_id": variant_id, "changes": rows}

    # ----- cycling --------------------------------------------------------------
    def candidates(self, group_id: str, pos: str, original: str) -> list[dict]:
        forms = self.observe.lexicon(group_id).get(pos, [])
        # A plural noun is swapped for plural nouns and a singular one for singular ones, when the group has both.
        return same_number([f for f in forms if f["form"] != original], original, pos)

    @staticmethod
    def cycle_start(variant_id: str, original: str, occurrence: int, count: int) -> int:
        """Stable offset into the candidate list for one occurrence (crc32, not Python's salted hash)."""
        key = f"{variant_id}|{original.casefold()}|{occurrence}".encode("utf-8")
        return zlib.crc32(key) % count if count else 0

    def cycle(self, variant_id: str, payload: dict) -> dict:
        reject_unknown(payload, {"expected_revision", "char_start", "char_end", "group_id", "direction", "keep_form", "steer"})
        row = self.get_variant(variant_id)
        group_id = payload.get("group_id")
        if not isinstance(group_id, str):
            raise err("invalid_request", "group_id is required.", 422, field="group_id")
        if row["group_id"] is not None and row["group_id"] != group_id:   # invariant 1
            raise err("variant_bound_to_other_group", "This variant is bound to a different paragraph group.", 409,
                      bound_group_id=row["group_id"])
        direction = payload.get("direction")
        if direction not in ("next", "prev"):
            raise err("invalid_request", "direction must be next or prev.", 422, field="direction")
        self._revision(payload, row)
        self.observe.get_group(group_id)
        cs, ce = self._span(payload, len(row["current_text"]))
        if cs == ce:
            raise err("not_a_word", "Choose a word to cycle.", 422)
        state = self._state(row)
        mark = state.mark_at(cs, ce)
        if mark is None:
            if state.overlapping(cs, ce):
                raise err("span_overlaps_change", "That span overlaps a word that was already swapped.", 422)
            token = next((t for t in self.variant_tokens(row["current_text"], state) if t["char_start"] == cs and t["char_end"] == ce), None)
            if token is None or not token["is_word"]:
                raise err("not_a_word", "That span is not exactly one word.", 422)
            pos, original = token["pos"] or "X", row["current_text"][cs:ce]
        else:
            pos, original = mark.pos, mark.original
        cands = self.candidates(group_id, pos, original)
        if payload.get("keep_form") is True and cands:
            # Keep the form (opt-in): candidates in the tense and number of the word they replace.
            tools = language.tools(self)
            slot = {"cs": cs, "ce": ce, "mark": mark, "current": state.text[cs:ce], "pos": pos, "original": original}
            cands = tools.keep_form_candidates(group_id, pos, original, tools.slot_tag(row, state, slot), state.text[cs:ce], cands)
        if not cands:
            raise err("no_candidates", f"This group has no {pos} words to swap in.", 409, pos=pos)
        steered = None
        if payload.get("steer") is not None:
            # Steering (3C, opt-in): the same candidates, softly re-ranked toward a theme. Nothing else about the swap changes.
            from . import steering   # noqa: PLC0415
            cands, steered = steering.steering_of(self.service).order_cands(group_id, cands, steering.parse_steer(payload["steer"]))
        forms = [c["form"] for c in cands]
        current_word = state.text[cs:ce]
        n = len(cands)
        # The cycle for one occurrence starts at a deterministic, occurrence-dependent offset so that
        # different nouns do not all begin with the same top candidate. The key is the mark's stable
        # index (or the index it is about to receive), never its character offset, because offsets
        # shift when earlier words are swapped.
        start = self.cycle_start(variant_id, original, mark.index if mark is not None else state.counter, n)
        if steered is not None:
            start %= min(n, 4)      # a steered cycle begins among the best fits (steering.SPREAD), then goes down the list
        if mark is not None and current_word in forms:
            position = (forms.index(current_word) - start) % n      # rotated index: 0 is the first stop
        else:
            position = -1
        if direction == "next":
            new_position = position + 1 if position + 1 < n else -1
        else:
            new_position = (n - 1) if position == -1 else position - 1
        if new_position == -1:
            kind, after, provenance = "revert", original, None
            shown = -1
        else:
            kind = "swap" if position == -1 else "cycle"
            shown = (start + new_position) % n
            after = cands[shown]["form"]
            provenance = cands[shown]["occurrences"][0] if cands[shown]["occurrences"] else None   # made forms have none
        change = {"kind": kind, "char_start": cs, "char_end": ce, "before": current_word, "after": after, "pos": pos,
                  "group_id": group_id}
        # "an apple" swapped for "craft" reads "a craft": the article before the word is fixed in the same change, so
        # Undo and the history see one step. An article the person swapped themselves is theirs and stays.
        fix = article_fix(state.text, cs, after)
        if fix is not None and state.mark_at(fix[0], fix[1]) is None:
            art_start, art_end, article = fix
            change.update(char_start=art_start, before=state.text[art_start:ce],
                          after=f"{article}{state.text[art_end:cs]}{after}")
        if provenance:
            change.update(chunk_id=provenance["chunk_id"], chunk_char_start=provenance["char_start"],
                          chunk_char_end=provenance["char_end"], rank=provenance["rank"], score=provenance["score"])
        with self.db.tx():
            saved = self.save_swap(row, state, change)
            if row["group_id"] is None:   # bind on first swap, permanently
                self.db.run("UPDATE variant SET group_id=? WHERE id=? AND group_id IS NULL", (group_id, variant_id))
        return self._response(variant_id, saved, candidate={
            "position": shown, "count": n, "form": after, "original": original, "pos": pos,
            "generated": bool(cands[shown].get("generated")) if shown >= 0 else False,
            **({"steered": True, "fit": cands[shown].get("fit") if shown >= 0 else None, "steer": steered.public()}
               if steered is not None else {})},
            source_chunk=None if provenance is None else {
                "chunk_id": provenance["chunk_id"], "char_start": provenance["char_start"],
                "char_end": provenance["char_end"], "rank": provenance["rank"], "score": provenance["score"]})
