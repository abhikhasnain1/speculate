"""Import details for sources from a CSV file (a catalog): match each row to sources, preview, then write.

A row is matched to a source by file path first (a path column such as `epub` or `txt` whose value ends the source's
path, so a path relative to the catalog's folder works wherever the folder lives), then by title and author.
Every other column with a value becomes a detail (metadata) on each source the row matched. `title` and `author`
can also set the source's own title and author.
"""
from __future__ import annotations

import csv
import io
import re
from pathlib import Path
from typing import Any

from ..errors import WispError
from .util import clean_metadata, dumps, err, loads, reject_unknown

MAX_CSV_BYTES = 8 * 1024 * 1024
MAX_ROWS = 5000
PATH_COLUMNS = {"epub", "txt", "pdf", "path", "file", "filename", "file_path", "file path"}
NAME_COLUMNS = {"title", "author", "authors"}
_YEAR_PREFIX = re.compile(r"^\s*\d{3,4}\s*[-–—.:]\s*")
_NON_WORD = re.compile(r"[^\w]+", re.UNICODE)


def _norm(value: str) -> str:
    return _NON_WORD.sub(" ", value.casefold()).strip()


def _norm_path(value: str) -> str:
    return value.replace(chr(92), "/").strip().strip("/").casefold()


def _title_keys(title: str) -> set[str]:
    stripped = _YEAR_PREFIX.sub("", title)
    return {k for k in (_norm(title), _norm(stripped)) if k}


def _read_rows(path_value: Any) -> tuple[list[str], list[dict[str, str]]]:
    if not isinstance(path_value, str) or not path_value.strip():
        raise err("invalid_request", "Choose the CSV file to import.", 422, field="path")
    path = Path(path_value).expanduser().absolute()
    if path.is_symlink() or not path.is_file():
        raise err("csv_missing", "That CSV file is not available.", 404)
    if path.suffix.casefold() not in (".csv", ".tsv", ".txt"):
        raise err("csv_not_csv", "Choose a .csv file.", 422)
    if path.stat().st_size > MAX_CSV_BYTES:
        raise err("csv_too_large", "That CSV file is larger than 8 MB.", 413)
    try:
        raw = path.read_bytes().decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise err("csv_encoding", "That CSV file is not UTF-8. Save it as CSV UTF-8 and try again.", 422) from exc
    sample = raw[:4096]
    delimiter = "\t" if path.suffix.casefold() == ".tsv" or (sample.count("\t") > sample.count(",")) else ","
    reader = csv.reader(io.StringIO(raw, newline=""), delimiter=delimiter)
    try:
        header = next(reader)
    except StopIteration as exc:
        raise err("csv_empty", "That CSV file is empty.", 422) from exc
    columns = [" ".join(h.split()) for h in header]
    if not any(columns) or len(set(c.casefold() for c in columns if c)) != len([c for c in columns if c]):
        raise err("csv_header", "The first row of the CSV must name each column once.", 422)
    rows = []
    for number, record in enumerate(reader, start=2):
        if not any(cell.strip() for cell in record):
            continue
        if len(rows) >= MAX_ROWS:
            raise err("csv_too_many_rows", f"That CSV has more than {MAX_ROWS:,} rows.", 413)
        row = {columns[i]: record[i].strip() for i in range(min(len(columns), len(record))) if columns[i]}
        row["__row__"] = str(number)
        rows.append(row)
    return [c for c in columns if c], rows


def import_catalog(library, payload: dict) -> dict:
    reject_unknown(payload, {"path", "apply", "set_names", "overwrite"})
    flags = {}
    for name, default in (("apply", False), ("set_names", True), ("overwrite", True)):
        value = payload.get(name, default)
        if not isinstance(value, bool):
            raise err("invalid_request", f"{name} must be true or false.", 422, field=name)
        flags[name] = value
    columns, rows = _read_rows(payload.get("path"))
    lower = {c.casefold(): c for c in columns}
    path_cols = [lower[c] for c in lower if c in PATH_COLUMNS]
    title_col = lower.get("title")
    author_col = lower.get("author") or lower.get("authors")
    detail_cols = [c for c in columns if c.casefold() not in PATH_COLUMNS and c.casefold() not in NAME_COLUMNS]
    if not path_cols and not title_col:
        raise err("csv_no_key", "The CSV needs a title column or a file-path column (such as epub or txt) to match rows to sources.", 422)

    sources = [dict(r) for r in library.db.all("SELECT id,path,format,title,authors,metadata FROM source_text WHERE deleted_at IS NULL")]
    by_name: dict[str, list[dict]] = {}
    for s in sources:
        s["_path"] = _norm_path(s["path"])
        s["_authors"] = loads(s["authors"], [])
        s["_metadata"] = loads(s["metadata"], {})
        s["_title_keys"] = _title_keys(s["title"]) | _title_keys(Path(s["path"]).stem)
        by_name.setdefault(s["_path"].rsplit("/", 1)[-1], []).append(s)

    matches, unmatched = [], []
    for row in rows:
        found: dict[str, dict] = {}
        how = "path"
        for column in path_cols:
            rel = _norm_path(row.get(column, ""))
            if not rel:
                continue
            for s in by_name.get(rel.rsplit("/", 1)[-1], []):
                if s["_path"] == rel or s["_path"].endswith("/" + rel):
                    found[s["id"]] = s
        title, author = row.get(title_col or "", ""), row.get(author_col or "", "")
        if not found and title:
            how = "title"
            keys = _title_keys(title)
            author_key = _norm(author)
            for s in sources:
                exact = bool(keys & s["_title_keys"])
                near = any(len(k) >= 8 and (j.startswith(k) or k.startswith(j)) for k in keys for j in s["_title_keys"])
                if not (exact or near):
                    continue
                if author_key and s["_authors"] and not any(
                        author_key == _norm(a) or author_key in _norm(a) or _norm(a) in author_key for a in s["_authors"]):
                    continue
                found[s["id"]] = s
        label = {"row": int(row["__row__"]), "title": title, "author": author}
        if not found:
            unmatched.append({**label, "reason": "No source has this file path or this title and author."})
            continue
        fields = {c: row[c] for c in detail_cols if row.get(c)}
        matches.append({**label, "by": how, "fields": fields,
                        "sources": [{"id": s["id"], "title": s["title"], "format": s["format"], "path": s["path"]}
                                    for s in found.values()]})

    # What each source would get. A source matched by two rows takes the later row.
    plan: dict[str, dict] = {}
    for m in matches:
        for ref in m["sources"]:
            plan[ref["id"]] = m
    by_id = {s["id"]: s for s in sources}
    changed = 0
    updates = []
    for source_id, m in plan.items():
        s = by_id[source_id]
        metadata = dict(s["_metadata"])
        for key, value in m["fields"].items():
            if flags["overwrite"] or key not in metadata:
                metadata[key] = value
        title = s["title"]
        authors = list(s["_authors"])
        if flags["set_names"]:
            if m["title"]:
                title = m["title"][:200]
            if m["author"]:
                authors = [m["author"][:500]]
        if metadata != s["_metadata"] or title != s["title"] or authors != s["_authors"]:
            changed += 1
        updates.append((source_id, title, authors, clean_metadata(metadata)))

    result = {"applied": False, "rows": len(rows), "columns": columns, "detail_columns": detail_cols,
              "matched_rows": len(matches), "matches": matches, "unmatched": unmatched,
              "matched_sources": len(plan), "sources_changed": changed, "updated_sources": 0}
    if flags["apply"]:
        try:
            with library.db.tx():
                for source_id, title, authors, metadata in updates:
                    library.db.run("UPDATE source_text SET title=?, authors=?, metadata=? WHERE id=?",
                                   (title, dumps(authors), dumps(metadata), source_id))
        except WispError:
            raise
        result["applied"] = True
        result["updated_sources"] = changed
    return result
