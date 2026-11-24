"""Global search (S2.5): titles, authors, tags, descriptions, text and variant snippets, groups, and the top semantic passages."""
from __future__ import annotations

import re
from typing import Any

from ..errors import WispError
from .db import Database
from .library import TRASH_KINDS
from .util import err, loads

KINDS = tuple(TRASH_KINDS) + ("passage",)
SNIPPET = 90


def _snippet(text: str, pattern: tuple[re.Pattern, re.Pattern]) -> dict | None:
    m = pattern[0].search(text) or pattern[1].search(text)
    if m is None:
        return None
    start = max(0, m.start() - SNIPPET // 2)
    end = min(len(text), m.end() + SNIPPET // 2)
    piece = text[start:end]
    flat = re.sub(r"\s", " ", piece)               # same length: every whitespace char becomes one space
    return {"text": ("…" if start else "") + flat + ("…" if end < len(text) else ""),
            "match_start": m.start() - start + (1 if start else 0), "match_end": m.end() - start + (1 if start else 0)}


class Search:
    def __init__(self, db: Database, library: Any, embedding: Any, observe: Any) -> None:
        self.db, self.library, self.embedding, self.observe = db, library, embedding, observe

    @staticmethod
    def _tokens(q: str) -> list[str]:
        return [t for t in q.casefold().split() if t]

    def search(self, q: str, kinds: list[str] | None, limit: int = 50, semantic: bool = True) -> dict:
        q = " ".join((q or "").split())
        wanted = set(kinds) if kinds else set(KINDS)
        unknown = wanted - set(KINDS)
        if unknown:
            raise err("invalid_request", "kinds may be " + ", ".join(KINDS) + ".", 422, field="kinds", unknown=sorted(unknown))
        if not q:
            return {"q": q, "results": [], "passages": [], "semantic": {"searched": False, "reason": "empty_query"}}
        words = self._tokens(q)
        phrase = (re.compile(re.escape(q), re.IGNORECASE), re.compile("|".join(map(re.escape, words)), re.IGNORECASE))

        def hit(*fields: str) -> bool:
            hay = " ".join(f for f in fields if f).casefold()
            return all(w in hay for w in words)

        results: list[dict] = []

        def add(kind, row_id, title, subtitle, matched, score, snippet=None, parent=None):
            results.append({"kind": kind, "id": row_id, "title": title, "subtitle": subtitle, "matched": matched, "score": score,
                            "snippet": snippet, "parent": parent})

        def title_score(title: str) -> int:
            t = title.casefold()
            if t == q.casefold():
                return 120
            if t.startswith(q.casefold()):
                return 100
            return 80 if hit(title) else 0

        def common(kind, row, title, authors=(), tags=(), description="", subtitle=""):
            matched, score = [], 0
            ts = title_score(title)
            if ts:
                matched.append("title"); score = max(score, ts)
            if authors and hit(" ".join(authors)):
                matched.append("author"); score = max(score, 60)
            if tags and hit(" ".join(tags)):
                matched.append("tag"); score = max(score, 60)
            if description and hit(description):
                matched.append("description"); score = max(score, 40)
            if matched:
                add(kind, row["id"], title, subtitle, matched, score)
            return matched

        if "source" in wanted:
            for r in self.db.all("SELECT * FROM source_text WHERE deleted_at IS NULL"):
                common("source", r, r["title"], loads(r["authors"], []), loads(r["tags"], []), "", ", ".join(loads(r["authors"], [])))
        if "collection" in wanted:
            for r in self.db.all("SELECT * FROM collection WHERE deleted_at IS NULL"):
                common("collection", r, r["name"], (), loads(r["tags"], []), r["description"])
        if "db" in wanted:
            for r in self.db.all("SELECT * FROM embedding_db WHERE deleted_at IS NULL"):
                common("db", r, r["title"], (), loads(r["tags"], []), r["description"], r["model"])
        if "group" in wanted:
            for r in self.db.all("SELECT g.*, e.title AS db_title FROM paragraph_group g JOIN embedding_db e ON e.id=g.db_id "
                                 "WHERE g.deleted_at IS NULL"):
                matched = common("group", r, r["name"], (), (), r["description"], r["db_title"])
                parent = {"kind": "db", "id": r["db_id"], "db_id": r["db_id"], "title": r["db_title"]}
                if matched:
                    next(x for x in results if x["id"] == r["id"])["parent"] = parent
                if not matched and hit(r["query_text"]):
                    add("group", r["id"], r["name"], r["db_title"], ["query"], 40, None, parent)
        if "text" in wanted:
            for r in self.db.all("SELECT * FROM editable_text WHERE deleted_at IS NULL"):
                authors = loads(r["authors"], [])
                matched = common("text", r, r["title"], authors, loads(r["tags"], []), "", ", ".join(authors))
                if hit(r["original_text"]):
                    snip = _snippet(r["original_text"], phrase)
                    if matched:
                        next(x for x in results if x["id"] == r["id"])["snippet"] = snip
                    else:
                        add("text", r["id"], r["title"], ", ".join(authors), ["text"], 20, snip)
        if "variant" in wanted:
            for r in self.db.all("SELECT v.*, t.title AS text_title FROM variant v JOIN editable_text t ON t.id=v.text_id "
                                 "WHERE v.deleted_at IS NULL AND t.deleted_at IS NULL"):
                parent = {"kind": "text", "id": r["text_id"], "text_id": r["text_id"], "title": r["text_title"]}
                ts = title_score(r["name"])
                body = hit(r["current_text"])
                if ts or body:
                    add("variant", r["id"], r["name"], r["text_title"], (["title"] if ts else []) + (["text"] if body else []),
                        ts or 20, _snippet(r["current_text"], phrase) if body else None, parent)
        if "zine" in wanted:
            for r in self.db.all("SELECT * FROM zine WHERE deleted_at IS NULL"):
                common("zine", r, r["title"], (), (), r["description"], r["format"])
        if "project" in wanted:
            for r in self.db.all("SELECT * FROM project WHERE deleted_at IS NULL"):
                common("project", r, r["name"], (), loads(r["tags"], []), r["description"])
        results.sort(key=lambda x: (-x["score"], x["title"].casefold(), x["id"]))
        out = {"q": q, "results": results[:limit], "total": len(results), "passages": [],
               "semantic": {"searched": False, "reason": "disabled" if not semantic else "not_requested"}}
        if "passage" in wanted and semantic:
            out["passages"], out["semantic"] = self._passages(q)
        return out

    def _passages(self, q: str) -> tuple[list[dict], dict]:
        if len(q) < 2 or len(q) > 500:
            return [], {"searched": False, "reason": "query_length"}
        dbs = [r for r in self.db.all("SELECT id, title FROM embedding_db WHERE deleted_at IS NULL "
                                      "ORDER BY pinned DESC, created_at DESC, rowid DESC")
               if self.db.one("SELECT 1 FROM chunk WHERE db_id=? LIMIT 1", (r["id"],))]
        if not dbs:
            return [], {"searched": False, "reason": "no_embedded_database"}
        found, searched, reason = [], 0, None
        for db_row in dbs:
            try:
                run = self.observe.run_query(db_row["id"], {"kind": "text", "text": q}, 5)
            except WispError as exc:          # Ollama down, model changed...: keyword results still work
                reason = exc.code
                continue
            searched += 1
            for res in run["results"]:
                found.append({"db_id": db_row["id"], "db_title": db_row["title"], "chunk_id": res["chunk_id"],
                              "source_id": res["source_id"], "source_title": res["source_title"], "score": res["score"],
                              "page_start": res["page_start"], "page_end": res["page_end"], "model": run["model"],
                              "text": res["text"]})
        found.sort(key=lambda p: (-p["score"], p["chunk_id"]))
        info = {"searched": searched > 0, "databases": searched, "reason": None if searched else (reason or "unavailable")}
        return found[:5], info
