"""Prepared theme words (the vocabulary of a database, `themes.py`) inside a project archive.

An optional extra of the archive format (still version 1): a database whose project has a saved theme can carry the word
list its theme lists need, so the importing library does not spend minutes preparing it again. The files are the cache
files as they are on disk, under `databases/<dir>/theme-words/` (`vocab.json`, `vocab.npz`), and `database.json` says so
in `theme_words`. On import they are used only when they fit the database as it arrived: the same model build, the same
word-counting and template versions, the same dimension, and the same passages (the fingerprint the list was prepared
against is recomputed from the archive's own passage list). Anything else is dropped and the words are prepared on first
use, as before. Ids are remapped on import, so the stored fingerprint is rewritten to the one the new database has.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any, Callable

import numpy as np

from ..errors import WispError
from . import themes as th

THEME_WORDS_DIR = "theme-words"
FILES = ("vocab.json", "vocab.npz")


def exportable(service: Any, db_id: str) -> dict | None:
    """The prepared word list of a database when it is ready (matches the database now) and a theme is saved, else None."""
    if service.db.one("SELECT 1 FROM theme WHERE db_id=? LIMIT 1", (db_id,)) is None:
        return None
    return ready(service, db_id)


def ready(service: Any, db_id: str) -> dict | None:
    store = service.themes.store
    meta = store.meta(db_id)
    row = service.db.one("SELECT model, model_digest FROM embedding_db WHERE id=?", (db_id,))
    path = store.dir(db_id) / "vocab.npz"
    if meta is None or row is None or not path.is_file():
        return None
    if service.db.one("SELECT 1 FROM chunk WHERE db_id=? LIMIT 1", (db_id,)) is None:
        return None
    current = th.quick_fingerprint(service.db, db_id, row["model"], row["model_digest"])
    if meta.get("fingerprint") != current or meta.get("model_digest") != row["model_digest"]:
        return None
    return {"words": int(meta.get("words", 0)), "bytes": path.stat().st_size + (store.dir(db_id) / "vocab.json").stat().st_size}


def plan_for(service: Any, db_ids: list[str]) -> dict:
    """What the export dialog shows: the bytes the option adds, how many databases have words, and why not."""
    saved = ready_n = bytes_ = 0
    prepared_without_theme = False
    for d in db_ids:
        has_theme = service.db.one("SELECT 1 FROM theme WHERE db_id=? LIMIT 1", (d,)) is not None
        saved += has_theme
        info = ready(service, d)
        if info and has_theme:
            ready_n += 1
            bytes_ += info["bytes"]
        elif info:
            prepared_without_theme = True
    reason = None
    if not ready_n:
        if not db_ids:
            reason = "This project has no database."
        elif not saved:
            reason = "No database in this project has a saved theme."
        else:
            reason = "The word list has not been prepared yet. Open a saved theme in Observe to prepare it."
    return {"theme_words": ready_n > 0, "theme_words_databases": ready_n, "theme_words_bytes": bytes_,
            "theme_words_reason": reason}


def write(out: Any, d: str, service: Any, db_id: str, check: Callable[[], None]) -> dict | None:
    """Adds the files to the archive; returns the `theme_words` record for `database.json`."""
    info = exportable(service, db_id)
    if info is None:
        return None
    folder = service.themes.store.dir(db_id)
    for name in FILES:
        out.add_file(f"{d}/{THEME_WORDS_DIR}/{name}", folder / name, check)
    return {"dir": THEME_WORDS_DIR, "words": info["words"], "bytes": info["bytes"]}


# ------------------------------------------------------------------------------------------------ import
def archive_fingerprint(passages: list[dict], model: str, model_digest: str) -> str:
    """`themes.quick_fingerprint` of the database as the archive describes it (the archive's own ids)."""
    h = hashlib.sha256()
    h.update(f"{th.VOCAB_VERSION}|{th.LICENCE_VERSION}|{th.TEMPLATE}|{model}|{model_digest}".encode())
    for p in passages:
        h.update(f"{p.get('id')}|{p.get('source_id')}|{len(p.get('text') or '')}|{p.get('char_start')}\n".encode())
    return h.hexdigest()[:32]


def offered(reader: Any, rec: dict) -> dict | None:
    """The archive's `theme_words` record when both its members are listed, else None."""
    tw = rec.get("theme_words")
    if not isinstance(tw, dict) or tw.get("dir") != THEME_WORDS_DIR:
        return None
    if any(f"{rec['_dir']}/{THEME_WORDS_DIR}/{n}" not in reader.files for n in FILES):
        return None
    return tw


def restore(service: Any, reader: Any, rec: dict, new_db_id: str, check: Callable[[], None]) -> bool:
    """Puts the archive's word list in place for the imported database, when it fits. True when it did."""
    if offered(reader, rec) is None:
        return False
    store = service.themes.store
    try:
        meta = json.loads(reader.read(f"{rec['_dir']}/{THEME_WORDS_DIR}/vocab.json"))
        row = service.db.one("SELECT model, model_digest, dimension FROM embedding_db WHERE id=?", (new_db_id,))
        if not isinstance(meta, dict) or row is None:
            return False
        passages = list(reader.lines(f"{rec['_dir']}/{rec['passages']}"))
        if (meta.get("version") != th.VOCAB_VERSION or meta.get("template") != th.TEMPLATE
                or meta.get("model") != row["model"] or meta.get("model_digest") != row["model_digest"]
                or meta.get("dimension") != row["dimension"] or not passages
                or meta.get("fingerprint") != archive_fingerprint(passages, row["model"], row["model_digest"])):
            return False
        folder = store.dir(new_db_id)
        tmp = folder / "vocab.npz.import"
        reader.extract(f"{rec['_dir']}/{THEME_WORDS_DIR}/vocab.npz", tmp, check)
        try:
            with np.load(tmp, allow_pickle=False) as z:
                terms, vectors = z["terms"], z["vectors"]
                fits = (vectors.ndim == 2 and vectors.shape[1] == row["dimension"] and len(terms) == vectors.shape[0] == meta.get("words"))
        except (OSError, ValueError, KeyError):
            fits = False
        if not fits:
            tmp.unlink(missing_ok=True)
            return False
        tmp.replace(folder / "vocab.npz")
        meta = {**meta, "fingerprint": th.quick_fingerprint(service.db, new_db_id, row["model"], row["model_digest"]),
                "bytes": (folder / "vocab.npz").stat().st_size}
        (folder / "vocab.json").write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
        return True
    except WispError as exc:
        if exc.code == "job_cancelled":
            raise
        store.delete(new_db_id)
        return False
    except Exception:
        store.delete(new_db_id)
        return False
