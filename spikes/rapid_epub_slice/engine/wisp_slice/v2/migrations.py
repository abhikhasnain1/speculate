"""Forward-only schema migrations. Version 1 is the redesign schema.

Add a new entry to MIGRATIONS for every schema change; never edit an applied one.
A database newer than this engine is refused rather than opened.
"""
from __future__ import annotations

import sqlite3
from datetime import datetime, timezone

from ..errors import WispError

SCHEMA_V1 = """
CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);

CREATE TABLE source_text (
  id TEXT PRIMARY KEY, path TEXT NOT NULL, format TEXT NOT NULL CHECK (format IN ('txt','epub','pdf')),
  sha256 TEXT NOT NULL, size_bytes INTEGER NOT NULL, title TEXT NOT NULL,
  authors TEXT NOT NULL DEFAULT '[]', tags TEXT NOT NULL DEFAULT '[]', metadata TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok','missing','changed')),
  imported_at TEXT NOT NULL, deleted_at TEXT);
CREATE UNIQUE INDEX source_text_path_active ON source_text(path) WHERE deleted_at IS NULL;

CREATE TABLE collection (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE collection_member (
  collection_id TEXT NOT NULL REFERENCES collection(id), source_id TEXT NOT NULL REFERENCES source_text(id),
  added_at TEXT NOT NULL, removed_at TEXT, PRIMARY KEY (collection_id, source_id));

CREATE TABLE embedding_db (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]',
  kind TEXT NOT NULL CHECK (kind IN ('sources','collection')),
  collection_id TEXT REFERENCES collection(id),
  model TEXT NOT NULL, model_digest TEXT NOT NULL, chunking TEXT NOT NULL, dimension INTEGER NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, deleted_at TEXT,
  CHECK ((kind = 'collection' AND collection_id IS NOT NULL) OR (kind = 'sources' AND collection_id IS NULL)));

CREATE TABLE db_member (
  db_id TEXT NOT NULL REFERENCES embedding_db(id), source_id TEXT NOT NULL REFERENCES source_text(id),
  source_sha256_at_embed TEXT NOT NULL, chunk_count INTEGER NOT NULL, embedded_at TEXT NOT NULL,
  removed_from_collection INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (db_id, source_id));

CREATE TABLE chunk (
  id TEXT PRIMARY KEY, db_id TEXT NOT NULL REFERENCES embedding_db(id), source_id TEXT NOT NULL REFERENCES source_text(id),
  seq INTEGER NOT NULL, global_seq INTEGER NOT NULL, text TEXT NOT NULL,
  char_start INTEGER NOT NULL, char_end INTEGER NOT NULL, page_start INTEGER, page_end INTEGER,
  section_label TEXT, vector_batch TEXT NOT NULL, vector_row INTEGER NOT NULL, source_snapshot TEXT NOT NULL);
CREATE UNIQUE INDEX chunk_db_global ON chunk(db_id, global_seq);
CREATE INDEX chunk_db_source ON chunk(db_id, source_id, seq);

CREATE TABLE embed_job (
  id TEXT PRIMARY KEY, db_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('create','add','embed_changes')),
  status TEXT NOT NULL CHECK (status IN ('queued','running','completed','failed','cancelled','interrupted')),
  progress TEXT NOT NULL DEFAULT '{}', error TEXT, request TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT, updated_at TEXT NOT NULL);

CREATE TABLE paragraph_group (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', db_id TEXT NOT NULL REFERENCES embedding_db(id),
  query TEXT NOT NULL, query_text TEXT NOT NULL, model TEXT NOT NULL, top_n INTEGER NOT NULL,
  per_source INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE group_member (
  group_id TEXT NOT NULL REFERENCES paragraph_group(id), chunk_id TEXT NOT NULL REFERENCES chunk(id),
  rank INTEGER NOT NULL, score REAL NOT NULL, excluded INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (group_id, chunk_id));

CREATE TABLE editable_text (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, authors TEXT NOT NULL DEFAULT '[]', tags TEXT NOT NULL DEFAULT '[]',
  metadata TEXT NOT NULL DEFAULT '{}', original_text TEXT NOT NULL, sha256 TEXT NOT NULL,
  page_breaks TEXT NOT NULL DEFAULT '[]', origin_path TEXT, created_at TEXT NOT NULL, deleted_at TEXT);

CREATE TABLE variant (
  id TEXT PRIMARY KEY, text_id TEXT NOT NULL REFERENCES editable_text(id),
  parent_variant_id TEXT REFERENCES variant(id), name TEXT NOT NULL,
  group_id TEXT REFERENCES paragraph_group(id),
  base_text TEXT NOT NULL, base_page_breaks TEXT NOT NULL DEFAULT '[]',
  current_text TEXT NOT NULL, page_breaks TEXT NOT NULL DEFAULT '[]', revision INTEGER NOT NULL DEFAULT 0,
  mark_theme TEXT NOT NULL DEFAULT 'underline', passage_theme TEXT NOT NULL DEFAULT 'hover_all',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);

CREATE TABLE variant_change (
  id TEXT PRIMARY KEY, variant_id TEXT NOT NULL REFERENCES variant(id), revision INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('swap','cycle','revert','manual','page_break','undo')),
  char_start INTEGER, char_end INTEGER, before TEXT NOT NULL, after TEXT NOT NULL, pos TEXT,
  group_id TEXT, chunk_id TEXT, chunk_char_start INTEGER, chunk_char_end INTEGER, rank INTEGER, score REAL,
  undoes TEXT, created_at TEXT NOT NULL);
CREATE UNIQUE INDEX variant_change_rev ON variant_change(variant_id, revision);

CREATE TABLE project (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE project_item (
  project_id TEXT NOT NULL REFERENCES project(id),
  item_kind TEXT NOT NULL CHECK (item_kind IN ('source','collection','db','group','text','variant','zine')),
  item_id TEXT NOT NULL, added_at TEXT NOT NULL, PRIMARY KEY (project_id, item_kind, item_id));

CREATE TABLE zine (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, format TEXT NOT NULL CHECK (format IN ('mini8','two_sheet16','reader')),
  page_size TEXT NOT NULL, custom_mm TEXT, theme TEXT NOT NULL DEFAULT '{}', pages TEXT NOT NULL DEFAULT '[]',
  revision INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE zine_export (
  id TEXT PRIMARY KEY, zine_id TEXT NOT NULL REFERENCES zine(id), revision INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('reader','imposed')), paper TEXT, path TEXT NOT NULL,
  sha256 TEXT NOT NULL, created_at TEXT NOT NULL);

-- Invariants enforced by the store itself.
CREATE TRIGGER variant_group_bind_once BEFORE UPDATE OF group_id ON variant
  WHEN OLD.group_id IS NOT NULL AND NEW.group_id IS NOT OLD.group_id
  BEGIN SELECT RAISE(ABORT, 'variant.group_id is bound and cannot change'); END;
CREATE TRIGGER variant_text_fixed BEFORE UPDATE OF text_id, base_text ON variant
  BEGIN SELECT RAISE(ABORT, 'variant text identity is immutable'); END;
CREATE TRIGGER variant_change_no_update BEFORE UPDATE ON variant_change
  BEGIN SELECT RAISE(ABORT, 'variant changes are append-only'); END;
CREATE TRIGGER variant_change_no_delete BEFORE DELETE ON variant_change
  BEGIN SELECT RAISE(ABORT, 'variant changes are append-only'); END;
CREATE TRIGGER group_member_no_update BEFORE UPDATE ON group_member
  BEGIN SELECT RAISE(ABORT, 'saved group membership is immutable'); END;
CREATE TRIGGER group_member_no_delete BEFORE DELETE ON group_member
  BEGIN SELECT RAISE(ABORT, 'saved group membership is immutable'); END;
CREATE TRIGGER group_query_fixed BEFORE UPDATE OF db_id, query, query_text, model, top_n, per_source ON paragraph_group
  BEGIN SELECT RAISE(ABORT, 'saved group queries are immutable'); END;
CREATE TRIGGER editable_text_original_fixed BEFORE UPDATE OF original_text, sha256 ON editable_text
  BEGIN SELECT RAISE(ABORT, 'the original text is immutable'); END;
CREATE TRIGGER zine_export_no_update BEFORE UPDATE ON zine_export
  BEGIN SELECT RAISE(ABORT, 'exports are immutable'); END;
CREATE TRIGGER zine_export_no_delete BEFORE DELETE ON zine_export
  BEGIN SELECT RAISE(ABORT, 'exports are immutable'); END;
"""

SCHEMA_V2 = """
-- Zines: a description for the library details panel, and a durable job table for exports
-- (embed_job's kind check only allows embedding jobs).
ALTER TABLE zine ADD COLUMN description TEXT NOT NULL DEFAULT '';
CREATE INDEX zine_export_zine ON zine_export(zine_id, created_at);
CREATE TABLE zine_job (
  id TEXT PRIMARY KEY, zine_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('export')),
  status TEXT NOT NULL CHECK (status IN ('queued','running','completed','failed','cancelled','interrupted')),
  progress TEXT NOT NULL DEFAULT '{}', error TEXT, request TEXT NOT NULL DEFAULT '{}', result TEXT,
  created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT, updated_at TEXT NOT NULL);
"""

SCHEMA_V3 = """
-- S2.1 tag registry. Items keep their tags as JSON arrays; the registry holds the manageable list.
CREATE TABLE tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE, color TEXT, created_at TEXT NOT NULL);
CREATE TABLE tag_trash (
  id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE, color TEXT, items TEXT NOT NULL DEFAULT '[]',
  deleted_at TEXT NOT NULL, restored_at TEXT);
INSERT OR IGNORE INTO tags(name, color, created_at)
  SELECT name, NULL, strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM (
    SELECT substr(trim(j.value), 1, 40) AS name FROM source_text t, json_each(t.tags) j
    UNION ALL SELECT substr(trim(j.value), 1, 40) FROM collection t, json_each(t.tags) j
    UNION ALL SELECT substr(trim(j.value), 1, 40) FROM embedding_db t, json_each(t.tags) j
    UNION ALL SELECT substr(trim(j.value), 1, 40) FROM editable_text t, json_each(t.tags) j
    UNION ALL SELECT substr(trim(j.value), 1, 40) FROM project t, json_each(t.tags) j)
  WHERE name <> '' AND instr(name, '/') = 0;
"""

SCHEMA_V4 = """
-- S2.5 recents + permanent delete, S2.2 format layer and POS overrides.
CREATE TABLE recents (kind TEXT NOT NULL, item_id TEXT NOT NULL, opened_at TEXT NOT NULL, PRIMARY KEY (kind, item_id));
CREATE INDEX recents_opened ON recents(opened_at);

-- A permanent delete inserts one row here (inside its transaction) so the append-only/immutable triggers let the
-- owning rows go. Nothing else ever writes this table, and the row never survives the transaction.
CREATE TABLE purge_ctx (flag INTEGER NOT NULL);

DROP TRIGGER group_member_no_delete;
CREATE TRIGGER group_member_no_delete BEFORE DELETE ON group_member WHEN NOT EXISTS (SELECT 1 FROM purge_ctx)
  BEGIN SELECT RAISE(ABORT, 'saved group membership is immutable'); END;
DROP TRIGGER zine_export_no_delete;
CREATE TRIGGER zine_export_no_delete BEFORE DELETE ON zine_export WHEN NOT EXISTS (SELECT 1 FROM purge_ctx)
  BEGIN SELECT RAISE(ABORT, 'exports are immutable'); END;

ALTER TABLE variant ADD COLUMN base_format TEXT NOT NULL DEFAULT '{"block":{},"runs":[]}';
ALTER TABLE variant ADD COLUMN current_format TEXT NOT NULL DEFAULT '{"block":{},"runs":[]}';

DROP TRIGGER variant_change_no_update;
DROP TRIGGER variant_change_no_delete;
DROP INDEX variant_change_rev;
ALTER TABLE variant_change RENAME TO variant_change_v3;
CREATE TABLE variant_change (
  id TEXT PRIMARY KEY, variant_id TEXT NOT NULL REFERENCES variant(id), revision INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('swap','cycle','revert','manual','page_break','undo','format','revert_all','pos_override')),
  char_start INTEGER, char_end INTEGER, before TEXT NOT NULL, after TEXT NOT NULL, pos TEXT,
  group_id TEXT, chunk_id TEXT, chunk_char_start INTEGER, chunk_char_end INTEGER, rank INTEGER, score REAL,
  undoes TEXT, created_at TEXT NOT NULL);
INSERT INTO variant_change SELECT id,variant_id,revision,kind,char_start,char_end,before,after,pos,group_id,chunk_id,
  chunk_char_start,chunk_char_end,rank,score,undoes,created_at FROM variant_change_v3;
DROP TABLE variant_change_v3;
CREATE UNIQUE INDEX variant_change_rev ON variant_change(variant_id, revision);
CREATE TRIGGER variant_change_no_update BEFORE UPDATE ON variant_change
  BEGIN SELECT RAISE(ABORT, 'variant changes are append-only'); END;
CREATE TRIGGER variant_change_no_delete BEFORE DELETE ON variant_change WHEN NOT EXISTS (SELECT 1 FROM purge_ctx)
  BEGIN SELECT RAISE(ABORT, 'variant changes are append-only'); END;
"""

SCHEMA_V5 = """
-- S2.3 freeform zine model v2 and S2.4b riso settings.
ALTER TABLE zine ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE zine ADD COLUMN riso TEXT NOT NULL DEFAULT '{"enabled":false,"inks":[],"paper":"#F7F3EA"}';
ALTER TABLE zine ADD COLUMN pages_v1 TEXT;
"""


def _zines_to_v2(conn: sqlite3.Connection) -> None:
    from .zines.layouts import migrate_rows
    migrate_rows(conn)


SCHEMA_V7 = """
-- R9: redo. A redo is a logged change of its own (kind 'redo', `undoes` names the change put back).
DROP TRIGGER variant_change_no_update;
DROP TRIGGER variant_change_no_delete;
DROP INDEX variant_change_rev;
ALTER TABLE variant_change RENAME TO variant_change_v6;
CREATE TABLE variant_change (
  id TEXT PRIMARY KEY, variant_id TEXT NOT NULL REFERENCES variant(id), revision INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('swap','cycle','revert','manual','page_break','undo','redo','format','revert_all','pos_override')),
  char_start INTEGER, char_end INTEGER, before TEXT NOT NULL, after TEXT NOT NULL, pos TEXT,
  group_id TEXT, chunk_id TEXT, chunk_char_start INTEGER, chunk_char_end INTEGER, rank INTEGER, score REAL,
  undoes TEXT, created_at TEXT NOT NULL);
INSERT INTO variant_change SELECT id,variant_id,revision,kind,char_start,char_end,before,after,pos,group_id,chunk_id,
  chunk_char_start,chunk_char_end,rank,score,undoes,created_at FROM variant_change_v6;
DROP TABLE variant_change_v6;
CREATE UNIQUE INDEX variant_change_rev ON variant_change(variant_id, revision);
CREATE TRIGGER variant_change_no_update BEFORE UPDATE ON variant_change
  BEGIN SELECT RAISE(ABORT, 'variant changes are append-only'); END;
CREATE TRIGGER variant_change_no_delete BEFORE DELETE ON variant_change WHEN NOT EXISTS (SELECT 1 FROM purge_ctx)
  BEGIN SELECT RAISE(ABORT, 'variant changes are append-only'); END;
"""


SCHEMA_V8 = """
-- Observe: the similarity layout is a job of its own kind. SQLite cannot change a CHECK constraint, so embed_job is
-- rebuilt with the same columns and the new kind; every existing job row is copied unchanged.
ALTER TABLE embed_job RENAME TO embed_job_v7;
CREATE TABLE embed_job (
  id TEXT PRIMARY KEY, db_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('create','add','embed_changes','layout')),
  status TEXT NOT NULL CHECK (status IN ('queued','running','completed','failed','cancelled','interrupted')),
  progress TEXT NOT NULL DEFAULT '{}', error TEXT, request TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT, updated_at TEXT NOT NULL);
INSERT INTO embed_job SELECT id,db_id,kind,status,progress,error,request,created_at,started_at,finished_at,updated_at FROM embed_job_v7;
DROP TABLE embed_job_v7;
"""


SCHEMA_V9 = """
-- 2B: Word (.docx) and Markdown sources, and passage exclusions saved with the source.
-- SQLite cannot widen a CHECK constraint, so source_text is rebuilt with the same columns (plus `exclusions`, the
-- source's saved left-out text as JSON, '' when nothing is left out). Run with foreign keys off (see `migrate`):
-- every row is copied unchanged and the unique path index is recreated.
CREATE TABLE source_text_v9 (
  id TEXT PRIMARY KEY, path TEXT NOT NULL, format TEXT NOT NULL CHECK (format IN ('txt','epub','pdf','md','docx')),
  sha256 TEXT NOT NULL, size_bytes INTEGER NOT NULL, title TEXT NOT NULL,
  authors TEXT NOT NULL DEFAULT '[]', tags TEXT NOT NULL DEFAULT '[]', metadata TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok','missing','changed')),
  imported_at TEXT NOT NULL, deleted_at TEXT, exclusions TEXT NOT NULL DEFAULT '');
INSERT INTO source_text_v9(id,path,format,sha256,size_bytes,title,authors,tags,metadata,status,imported_at,deleted_at)
  SELECT id,path,format,sha256,size_bytes,title,authors,tags,metadata,status,imported_at,deleted_at FROM source_text;
DROP TABLE source_text;
ALTER TABLE source_text_v9 RENAME TO source_text;
CREATE UNIQUE INDEX source_text_path_active ON source_text(path) WHERE deleted_at IS NULL;
-- Which saved exclusions each database's passages of a source were cut with (a hash; '' = none).
ALTER TABLE db_member ADD COLUMN exclusions_hash TEXT NOT NULL DEFAULT '';
"""

SCHEMA_V10 = """
-- 3D: options chosen when a database is built, as JSON: {"hide_names": bool, "clustering": bool}. '{}' = neither (every
-- database made before this). The second (clustering) vectors live in files beside the first, not in a column.
ALTER TABLE embedding_db ADD COLUMN options TEXT NOT NULL DEFAULT '{}';
"""

SCHEMA_V11 = """
-- Saved labels (3B): passages the person ticked as examples ("like these") and counter-examples ("not these"), kept per
-- database. `like_ids` and `unlike_ids` are JSON arrays of passage (chunk) ids; they are not foreign keys, because a
-- database can drop passages when it is updated (the label ignores ids that are gone and says how many). `seed` is NULL,
-- or JSON describing a book tag or source field the label was started from (the sources it stands for).
CREATE TABLE saved_label (
  id TEXT PRIMARY KEY, db_id TEXT NOT NULL REFERENCES embedding_db(id), name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '', like_ids TEXT NOT NULL DEFAULT '[]', unlike_ids TEXT NOT NULL DEFAULT '[]',
  seed TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX saved_label_db ON saved_label(db_id);
"""

# Migrations that rebuild a table other tables point at run with foreign keys off (a pragma that cannot change inside a
# transaction); the foreign key check afterwards must come back empty or the migration is rolled back.
NO_FOREIGN_KEYS = {9}


SCHEMA_V12 = """
-- 3A: saved themes (a direction defined by an anchor and a contrast, per database). `spec` is the theme as JSON
-- (phrases, a search or passage ids, the contrast). The word vectors are a rebuildable cache on disk, not stored here.
CREATE TABLE theme (
  id TEXT PRIMARY KEY, db_id TEXT NOT NULL REFERENCES embedding_db(id) ON DELETE CASCADE,
  name TEXT NOT NULL, spec TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE UNIQUE INDEX theme_db_name ON theme(db_id, lower(name));
"""


# (version, sql, optional python step run in the same transaction after the sql)
MIGRATIONS: list = [(1, SCHEMA_V1), (2, SCHEMA_V2), (3, SCHEMA_V3), (4, SCHEMA_V4), (5, SCHEMA_V5), (6, "", _zines_to_v2), (7, SCHEMA_V7), (8, SCHEMA_V8), (9, SCHEMA_V9), (10, SCHEMA_V10), (11, SCHEMA_V11), (12, SCHEMA_V12)]
LATEST_VERSION = MIGRATIONS[-1][0]


def current_version(conn: sqlite3.Connection) -> int:
    exists = conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_version'").fetchone()
    if not exists:
        return 0
    row = conn.execute("SELECT MAX(version) FROM schema_version").fetchone()
    return int(row[0] or 0)


def migrate(conn: sqlite3.Connection, upto: int | None = None) -> int:
    version = current_version(conn)
    if version > LATEST_VERSION:
        raise WispError("schema_too_new", "This data folder was written by a newer Speculate engine.",
                        status_code=409, context={"found": version, "supported": LATEST_VERSION})
    for target, sql, *step in MIGRATIONS:
        if target <= version or (upto is not None and target > upto):
            continue
        stamp = datetime.now(timezone.utc).isoformat()
        rebuild = target in NO_FOREIGN_KEYS
        if rebuild:
            conn.execute("PRAGMA foreign_keys=OFF")
        try:
            if step:
                conn.execute("BEGIN IMMEDIATE")
                step[0](conn)
                conn.execute("INSERT INTO schema_version VALUES(?, ?)", (target, stamp))
                conn.execute("COMMIT")
            else:
                script = "BEGIN IMMEDIATE;\n" + sql + "\nINSERT INTO schema_version VALUES(" + str(target) + ", '" + stamp + "');"
                conn.executescript(script)
                if rebuild and conn.execute("PRAGMA foreign_key_check").fetchall():
                    raise WispError("migration_failed", "The data could not be upgraded safely.", status_code=500)
                conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            if rebuild:
                conn.execute("PRAGMA foreign_keys=ON")
        version = target
    return version
