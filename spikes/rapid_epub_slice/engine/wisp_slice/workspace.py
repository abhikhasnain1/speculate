"""Small, private SQLite workspace store for the rapid EPUB slice.

This is deliberately narrower than Wisp's production persistence design.  It
gives the current vertical slice durable projects, creative sessions, and
append-only poem/session snapshots while keeping Python as the only writer.
Corpus-derived paragraphs and vectors remain in :mod:`wisp_slice.storage`.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from .errors import WispError
from .pos import MAX_POEM_CHARACTERS, MAX_POEM_OCCURRENCES
from .storage import CacheStore
from .trash import (
    assert_not_trashed, get_trash_entry, install_trash_schema,
    list_trash_entries, mark_restored, mark_trashed,
    trash_revision as current_trash_revision,
)

SCHEMA_VERSION = 3
MAX_NAME_CHARACTERS = 200
MAX_SNAPSHOT_JSON_BYTES = 4 * 1024 * 1024
MAX_LIST_ITEMS = 500

_PROJECT_ID_RE = re.compile(r"^project-[0-9a-f]{32}$")
_SESSION_ID_RE = re.compile(r"^session-[0-9a-f]{32}$")
_POEM_ID_RE = re.compile(r"^poem-[0-9a-f]{32}$")
_ZINE_ID_RE = re.compile(r"^zine-[0-9a-f]{32}$")


class WorkspaceStore:
    """Persist the bounded rapid-slice workspace in one SQLite database.

    The database is created lazily so importing the FastAPI module does not
    write to the user's data directory.  Every revision check and append runs
    in one ``BEGIN IMMEDIATE`` transaction.  Snapshot tables have triggers
    which reject updates and deletes, making successful saves append-only even
    if a future caller accidentally issues a mutation against those tables.
    """

    def __init__(self, root: str | os.PathLike[str] | None = None) -> None:
        # Reuse CacheStore's resolved-root and Git-worktree safety policy.
        self.root = CacheStore(root).root
        self.database_path = self.root / "workspace.sqlite3"
        self._schema_lock = threading.Lock()
        self._write_lock = threading.RLock()
        self._schema_ready = False

    def create_project(self, name: str) -> dict[str, Any]:
        project_id = f"project-{uuid.uuid4().hex}"
        clean_name = _validate_name(name)
        created_at = _utc_now()
        with self._write_connection() as connection:
            connection.execute(
                "INSERT INTO projects (id, name, created_at) VALUES (?, ?, ?)",
                (project_id, clean_name, created_at),
            )
        return self.get_project(project_id, include_children=False)

    def list_projects(self, *, limit: int = MAX_LIST_ITEMS) -> list[dict[str, Any]]:
        bounded_limit = _validate_limit(limit)
        with self._read_connection() as connection:
            rows = connection.execute(
                """
                SELECT
                    p.id,
                    p.name,
                    p.created_at,
                    (SELECT COUNT(*) FROM sessions s WHERE s.project_id = p.id) AS session_count,
                    (
                        SELECT COUNT(*)
                        FROM poems po
                        JOIN sessions s ON s.id = po.session_id
                        WHERE s.project_id = p.id
                          AND NOT EXISTS (SELECT 1 FROM trash_items ti WHERE ti.kind = 'poem' AND ti.entity_id = po.id AND ti.state != 'restored')
                    ) AS poem_count
                FROM projects p
                ORDER BY p.created_at DESC, p.id DESC
                LIMIT ?
                """,
                (bounded_limit,),
            ).fetchall()
        return [_project_summary(row) for row in rows]

    def get_project(self, project_id: str, *, include_children: bool = True) -> dict[str, Any]:
        _validate_id(project_id, _PROJECT_ID_RE, "project")
        with self._read_connection() as connection:
            row = connection.execute(
                """
                SELECT
                    p.id,
                    p.name,
                    p.created_at,
                    (SELECT COUNT(*) FROM sessions s WHERE s.project_id = p.id) AS session_count,
                    (
                        SELECT COUNT(*)
                        FROM poems po
                        JOIN sessions s ON s.id = po.session_id
                        WHERE s.project_id = p.id
                          AND NOT EXISTS (SELECT 1 FROM trash_items ti WHERE ti.kind = 'poem' AND ti.entity_id = po.id AND ti.state != 'restored')
                    ) AS poem_count
                FROM projects p
                WHERE p.id = ?
                """,
                (project_id,),
            ).fetchone()
            if row is None:
                raise WispError("project_not_found", "The requested project does not exist.", status_code=404)
            project = _project_summary(row)
            if include_children:
                project["sessions"] = [
                    _session_summary(item)
                    for item in self._session_rows(connection, project_id=project_id)
                ]
                project["poems"] = [
                    self._catalog_summary(connection, item)
                    for item in self._poem_rows(connection, project_id=project_id)
                ]
        return project

    def create_session(self, project_id: str, name: str) -> dict[str, Any]:
        _validate_id(project_id, _PROJECT_ID_RE, "project")
        session_id = f"session-{uuid.uuid4().hex}"
        clean_name = _validate_name(name)
        created_at = _utc_now()
        with self._write_connection() as connection:
            if not _row_exists(connection, "projects", project_id):
                raise WispError("project_not_found", "The requested project does not exist.", status_code=404)
            connection.execute(
                """
                INSERT INTO sessions (id, project_id, name, current_revision, created_at)
                VALUES (?, ?, ?, 0, ?)
                """,
                (session_id, project_id, clean_name, created_at),
            )
        return self.get_session(session_id)

    def list_sessions(
        self,
        *,
        project_id: str | None = None,
        limit: int = MAX_LIST_ITEMS,
    ) -> list[dict[str, Any]]:
        bounded_limit = _validate_limit(limit)
        if project_id is not None:
            _validate_id(project_id, _PROJECT_ID_RE, "project")
        with self._read_connection() as connection:
            rows = self._session_rows(connection, project_id=project_id, limit=bounded_limit)
        return [_session_summary(row) for row in rows]

    def get_session(self, session_id: str) -> dict[str, Any]:
        _validate_id(session_id, _SESSION_ID_RE, "session")
        with self._read_connection() as connection:
            row = connection.execute(
                """
                SELECT
                    s.id,
                    s.project_id,
                    s.name,
                    s.current_revision,
                    s.created_at,
                    (SELECT COUNT(*) FROM poems p WHERE p.session_id = s.id
                       AND NOT EXISTS (SELECT 1 FROM trash_items ti WHERE ti.kind = 'poem' AND ti.entity_id = p.id AND ti.state != 'restored')) AS poem_count
                FROM sessions s
                WHERE s.id = ?
                """,
                (session_id,),
            ).fetchone()
            if row is None:
                raise WispError("session_not_found", "The requested session does not exist.", status_code=404)
            session = _session_summary(row)
            session["poems"] = [
                self._catalog_summary(connection, item)
                for item in self._poem_rows(connection, session_id=session_id)
            ]
            if row["current_revision"]:
                snapshot = connection.execute(
                    """
                    SELECT session_id, revision, payload_json, payload_sha256, created_at
                    FROM session_snapshots
                    WHERE session_id = ? AND revision = ?
                    """,
                    (session_id, row["current_revision"]),
                ).fetchone()
                if snapshot is None:
                    raise _corrupt_workspace()
                session["latest_snapshot"] = _session_snapshot(snapshot)
            else:
                session["latest_snapshot"] = None
        return session

    def save_session_snapshot(
        self,
        session_id: str,
        *,
        expected_revision: int,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        _validate_id(session_id, _SESSION_ID_RE, "session")
        expected_revision = _validate_revision(expected_revision)
        payload_json, payload_sha256 = _encode_json(payload, expected=dict, label="session payload")
        created_at = _utc_now()
        with self._write_connection() as connection:
            row = connection.execute(
                "SELECT current_revision FROM sessions WHERE id = ?",
                (session_id,),
            ).fetchone()
            if row is None:
                raise WispError("session_not_found", "The requested session does not exist.", status_code=404)
            current_revision = int(row["current_revision"])
            _require_expected_revision(expected_revision, current_revision)
            revision = current_revision + 1
            connection.execute(
                """
                INSERT INTO session_snapshots
                    (session_id, revision, payload_json, payload_sha256, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (session_id, revision, payload_json, payload_sha256, created_at),
            )
            connection.execute(
                "UPDATE sessions SET current_revision = ? WHERE id = ?",
                (revision, session_id),
            )
        return self.get_session_snapshot(session_id, revision)

    def get_session_snapshot(self, session_id: str, revision: int) -> dict[str, Any]:
        _validate_id(session_id, _SESSION_ID_RE, "session")
        revision = _validate_positive_revision(revision)
        with self._read_connection() as connection:
            row = connection.execute(
                """
                SELECT session_id, revision, payload_json, payload_sha256, created_at
                FROM session_snapshots
                WHERE session_id = ? AND revision = ?
                """,
                (session_id, revision),
            ).fetchone()
            if row is None:
                if not _row_exists(connection, "sessions", session_id):
                    raise WispError("session_not_found", "The requested session does not exist.", status_code=404)
                raise WispError(
                    "session_snapshot_not_found",
                    "The requested session snapshot does not exist.",
                    status_code=404,
                )
        return _session_snapshot(row)

    def create_poem(
        self,
        session_id: str | None = None,
        *,
        name: str,
        original_text: str,
        transformed_text: str,
        occurrences: list[dict[str, Any]],
        provenance: dict[str, Any],
        session_payload: dict[str, Any],
        authors: list[str] | None = None,
        metadata: dict[str, Any] | None = None,
        embedding_snapshot: dict[str, Any] | None = None,
        variant_of: dict[str, Any] | None = None,
        _copy_of: str | None = None,
    ) -> dict[str, Any]:
        if session_id is not None:
            _validate_id(session_id, _SESSION_ID_RE, "session")
        lineage: dict[str, Any] = {"kind": "independent"}
        if variant_of is not None:
            if not isinstance(variant_of, dict) or set(variant_of) != {"poem_id", "revision"}:
                raise WispError("invalid_variant", "A variant must pin its parent poem and revision.")
            parent = self.get_poem_revision(variant_of["poem_id"], variant_of["revision"])
            lineage = {
                "kind": "variant", "parent_poem_id": parent["poem_id"],
                "parent_revision": parent["revision"],
                "parent_snapshot_sha256": parent["complete_snapshot_sha256"],
                "root_poem_id": parent["lineage"].get("root_poem_id", parent["poem_id"]),
            }
        catalog = _prepare_catalog(
            [] if authors is None else authors, {} if metadata is None else metadata,
            {} if embedding_snapshot is None else embedding_snapshot, lineage,
        )
        poem_id = f"poem-{uuid.uuid4().hex}"
        snapshot = _prepare_poem_snapshot(
            name=name,
            original_text=original_text,
            transformed_text=transformed_text,
            occurrences=occurrences,
            provenance=provenance,
            session_payload=session_payload,
        )
        created_at = _utc_now()
        with self._write_connection() as connection:
            if variant_of is not None:
                assert_not_trashed(connection, "poem", variant_of["poem_id"])
            if _copy_of is not None:
                _validate_id(_copy_of, _POEM_ID_RE, "poem")
                assert_not_trashed(connection, "poem", _copy_of)
            if session_id is None:
                session_id = self._standalone_session(connection, created_at)
            if not _row_exists(connection, "sessions", session_id):
                raise WispError("session_not_found", "The requested session does not exist.", status_code=404)
            connection.execute(
                """
                INSERT INTO poems (id, session_id, current_revision, created_at)
                VALUES (?, ?, 1, ?)
                """,
                (poem_id, session_id, created_at),
            )
            _insert_poem_snapshot(
                connection,
                poem_id=poem_id,
                revision=1,
                created_at=created_at,
                snapshot=snapshot,
            )
            _insert_catalog(connection, poem_id, 1, catalog)
        return self.get_poem_revision(poem_id, 1)

    def save_poem_revision(
        self,
        poem_id: str,
        *,
        expected_revision: int,
        name: str,
        original_text: str,
        transformed_text: str,
        occurrences: list[dict[str, Any]],
        provenance: dict[str, Any],
        session_payload: dict[str, Any],
        authors: list[str] | None = None,
        metadata: dict[str, Any] | None = None,
        embedding_snapshot: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        _validate_id(poem_id, _POEM_ID_RE, "poem")
        expected_revision = _validate_positive_revision(expected_revision)
        snapshot = _prepare_poem_snapshot(
            name=name,
            original_text=original_text,
            transformed_text=transformed_text,
            occurrences=occurrences,
            provenance=provenance,
            session_payload=session_payload,
        )
        created_at = _utc_now()
        with self._write_connection() as connection:
            row = connection.execute(
                "SELECT current_revision FROM poems WHERE id = ?",
                (poem_id,),
            ).fetchone()
            if row is None:
                raise WispError("poem_not_found", "The requested poem does not exist.", status_code=404)
            assert_not_trashed(connection, "poem", poem_id)
            current_revision = int(row["current_revision"])
            _require_expected_revision(expected_revision, current_revision)
            previous = _read_catalog(connection, poem_id, current_revision)
            catalog = _prepare_catalog(
                previous["authors"] if authors is None else authors,
                previous["metadata"] if metadata is None else metadata,
                previous["embedding_snapshot"] if embedding_snapshot is None else embedding_snapshot,
                previous["lineage"],
            )
            revision = current_revision + 1
            _insert_poem_snapshot(
                connection,
                poem_id=poem_id,
                revision=revision,
                created_at=created_at,
                snapshot=snapshot,
            )
            _insert_catalog(connection, poem_id, revision, catalog)
            connection.execute(
                "UPDATE poems SET current_revision = ? WHERE id = ?",
                (revision, poem_id),
            )
        # Return the exact revision this call committed.  If another local
        # client appends immediately afterward, this caller must keep revision
        # N and receive a conflict on its next save rather than unknowingly
        # adopting revision N+1 without loading that state.
        return self.get_poem_revision(poem_id, revision)

    def update_poem_metadata(
        self, poem_id: str, *, expected_revision: int, title: str,
        authors: list[str], metadata: dict[str, Any],
    ) -> dict[str, Any]:
        """Metadata edits append a revision; historical content and hashes stay intact."""
        current = self.get_poem(poem_id)
        _require_expected_revision(_validate_positive_revision(expected_revision), current["revision"])
        return self.save_poem_revision(
            poem_id, expected_revision=expected_revision, name=title,
            authors=authors, metadata=metadata,
            **{key: current[key] for key in (
                "original_text", "transformed_text", "occurrences", "provenance",
                "session_payload", "embedding_snapshot",
            )},
        )

    def copy_poem(
        self, poem_id: str, revision: int, *, name: str, as_variant: bool,
    ) -> dict[str, Any]:
        if not isinstance(as_variant, bool):
            raise WispError("invalid_variant", "Choose an independent copy or a linked variant.")
        source = self.get_poem_revision(poem_id, revision)
        return self.create_poem(
            name=name,
            _copy_of=poem_id,
            variant_of={"poem_id": poem_id, "revision": revision} if as_variant else None,
            **{key: source[key] for key in (
                "original_text", "transformed_text", "occurrences", "provenance",
                "session_payload", "authors", "metadata", "embedding_snapshot",
            )},
        )

    def trash_revision(self, kind: str, entity_id: str) -> int:
        _validate_workspace_entity(kind, entity_id)
        with self._read_connection() as connection:
            return current_trash_revision(connection, kind, entity_id)

    def is_trashed(self, kind: str, entity_id: str) -> bool:
        _validate_workspace_entity(kind, entity_id)
        with self._read_connection() as connection:
            return get_trash_entry(connection, kind, entity_id) is not None

    def trash_poem(
        self, poem_id: str, *, expected_revision: int, expected_trash_revision: int,
    ) -> dict[str, Any]:
        """Hide a poem without changing any saved text, metadata, or lineage."""
        _validate_id(poem_id, _POEM_ID_RE, "poem")
        expected_revision = _validate_positive_revision(expected_revision)
        with self._write_connection() as connection:
            row = connection.execute(
                "SELECT p.current_revision, ps.name FROM poems p JOIN poem_snapshots ps "
                "ON ps.poem_id=p.id AND ps.revision=p.current_revision WHERE p.id=?", (poem_id,),
            ).fetchone()
            if row is None:
                raise WispError("poem_not_found", "The requested poem does not exist.", status_code=404)
            _require_expected_revision(expected_revision, int(row["current_revision"]))
            return mark_trashed(connection, "poem", poem_id, name=row["name"],
                                entity_revision=int(row["current_revision"]),
                                expected_trash_revision=expected_trash_revision)

    def restore_poem(self, poem_id: str, *, expected_trash_revision: int) -> dict[str, Any]:
        _validate_id(poem_id, _POEM_ID_RE, "poem")
        with self._write_connection() as connection:
            if not _row_exists(connection, "poems", poem_id):
                raise WispError("poem_not_found", "The requested poem does not exist.", status_code=404)
            return mark_restored(connection, "poem", poem_id, expected_trash_revision=expected_trash_revision)

    def list_trash(self) -> list[dict[str, Any]]:
        with self._read_connection() as connection:
            return list_trash_entries(connection, kinds=("poem", "zine"))

    @staticmethod
    def _poem_lifecycle(connection: sqlite3.Connection, snapshot: dict[str, Any]) -> dict[str, Any]:
        poem_id = snapshot["poem_id"]
        snapshot["trash_revision"] = current_trash_revision(connection, "poem", poem_id)
        snapshot["trashed"] = get_trash_entry(connection, "poem", poem_id) is not None
        return snapshot

    @staticmethod
    def _standalone_session(connection: sqlite3.Connection, created_at: str) -> str:
        saved = connection.execute(
            "SELECT value FROM workspace_meta WHERE key = 'standalone_session_id'"
        ).fetchone()
        if saved is not None:
            return str(saved["value"])
        project_id, session_id = f"project-{uuid.uuid4().hex}", f"session-{uuid.uuid4().hex}"
        connection.execute("INSERT INTO projects VALUES (?, ?, ?)", (project_id, "Poems", created_at))
        connection.execute(
            "INSERT INTO sessions VALUES (?, ?, ?, 0, ?)",
            (session_id, project_id, "Standalone poems", created_at),
        )
        connection.execute(
            "INSERT INTO workspace_meta VALUES ('standalone_session_id', ?)", (session_id,),
        )
        return session_id

    def list_poems(
        self,
        *,
        project_id: str | None = None,
        session_id: str | None = None,
        limit: int = MAX_LIST_ITEMS,
    ) -> list[dict[str, Any]]:
        bounded_limit = _validate_limit(limit)
        if project_id is not None:
            _validate_id(project_id, _PROJECT_ID_RE, "project")
        if session_id is not None:
            _validate_id(session_id, _SESSION_ID_RE, "session")
        with self._read_connection() as connection:
            rows = self._poem_rows(
                connection,
                project_id=project_id,
                session_id=session_id,
                limit=bounded_limit,
            )
            return [self._catalog_summary(connection, row) for row in rows]

    def get_poem(self, poem_id: str) -> dict[str, Any]:
        _validate_id(poem_id, _POEM_ID_RE, "poem")
        with self._read_connection() as connection:
            poem = connection.execute(
                "SELECT id, session_id, current_revision, created_at FROM poems WHERE id = ?",
                (poem_id,),
            ).fetchone()
            if poem is None:
                raise WispError("poem_not_found", "The requested poem does not exist.", status_code=404)
            row = connection.execute(
                """
                SELECT
                    ps.poem_id,
                    p.session_id,
                    s.project_id,
                    ps.revision,
                    ps.name,
                    ps.original_text,
                    ps.transformed_text,
                    ps.occurrences_json,
                    ps.provenance_json,
                    ps.session_payload_json,
                    ps.original_sha256,
                    ps.transformed_sha256,
                    ps.snapshot_sha256,
                    ps.created_at
                FROM poem_snapshots ps
                JOIN poems p ON p.id = ps.poem_id
                JOIN sessions s ON s.id = p.session_id
                WHERE ps.poem_id = ? AND ps.revision = ?
                """,
                (poem_id, poem["current_revision"]),
            ).fetchone()
            if row is None:
                raise _corrupt_workspace()
            return self._poem_lifecycle(connection, _with_catalog(_poem_snapshot(row), _read_catalog(connection, poem_id, int(row["revision"]))))

    def get_poem_revision(self, poem_id: str, revision: int) -> dict[str, Any]:
        _validate_id(poem_id, _POEM_ID_RE, "poem")
        revision = _validate_positive_revision(revision)
        with self._read_connection() as connection:
            row = connection.execute(
                """
                SELECT
                    ps.poem_id,
                    p.session_id,
                    s.project_id,
                    ps.revision,
                    ps.name,
                    ps.original_text,
                    ps.transformed_text,
                    ps.occurrences_json,
                    ps.provenance_json,
                    ps.session_payload_json,
                    ps.original_sha256,
                    ps.transformed_sha256,
                    ps.snapshot_sha256,
                    ps.created_at
                FROM poem_snapshots ps
                JOIN poems p ON p.id = ps.poem_id
                JOIN sessions s ON s.id = p.session_id
                WHERE ps.poem_id = ? AND ps.revision = ?
                """,
                (poem_id, revision),
            ).fetchone()
            if row is None:
                if not _row_exists(connection, "poems", poem_id):
                    raise WispError("poem_not_found", "The requested poem does not exist.", status_code=404)
                raise WispError(
                    "poem_revision_not_found",
                    "The requested poem revision does not exist.",
                    status_code=404,
                )
            return self._poem_lifecycle(connection, _with_catalog(_poem_snapshot(row), _read_catalog(connection, poem_id, revision)))

    @staticmethod
    def _catalog_summary(connection: sqlite3.Connection, row: sqlite3.Row) -> dict[str, Any]:
        summary = _poem_summary(row)
        catalog = _read_catalog(connection, summary["poem_id"], summary["revision"])
        summary.update({key: catalog[key] for key in ("authors", "metadata", "lineage")})
        summary["title"] = summary["name"]
        summary["trash_revision"] = current_trash_revision(connection, "poem", summary["poem_id"])
        summary["trashed"] = False  # SQL selection already excludes active tombstones.
        return summary

    def snapshot(self) -> dict[str, list[dict[str, Any]]]:
        """Return one bounded, transactionally consistent workspace overview."""

        with self._read_connection() as connection:
            connection.execute("BEGIN")
            try:
                project_rows = connection.execute(
                    """
                    SELECT
                        p.id,
                        p.name,
                        p.created_at,
                        (SELECT COUNT(*) FROM sessions s WHERE s.project_id = p.id) AS session_count,
                        (
                            SELECT COUNT(*)
                            FROM poems po
                            JOIN sessions s ON s.id = po.session_id
                            WHERE s.project_id = p.id
                              AND NOT EXISTS (SELECT 1 FROM trash_items ti WHERE ti.kind = 'poem' AND ti.entity_id = po.id AND ti.state != 'restored')
                        ) AS poem_count
                    FROM projects p
                    ORDER BY p.created_at DESC, p.id DESC
                    LIMIT ?
                    """,
                    (MAX_LIST_ITEMS,),
                ).fetchall()
                session_rows = self._session_rows(connection, limit=MAX_LIST_ITEMS)
                poem_rows = self._poem_rows(connection, limit=MAX_LIST_ITEMS)
                poem_summaries = [self._catalog_summary(connection, row) for row in poem_rows]
            finally:
                connection.rollback()
        return {
            "projects": [_project_summary(row) for row in project_rows],
            "sessions": [_session_summary(row) for row in session_rows],
            "poems": poem_summaries,
        }

    def _session_rows(
        self,
        connection: sqlite3.Connection,
        *,
        project_id: str | None = None,
        limit: int = MAX_LIST_ITEMS,
    ) -> list[sqlite3.Row]:
        query = """
            SELECT
                s.id,
                s.project_id,
                s.name,
                s.current_revision,
                s.created_at,
                (SELECT COUNT(*) FROM poems p WHERE p.session_id = s.id
                   AND NOT EXISTS (SELECT 1 FROM trash_items ti WHERE ti.kind = 'poem' AND ti.entity_id = p.id AND ti.state != 'restored')) AS poem_count
            FROM sessions s
        """
        parameters: list[Any] = []
        if project_id is not None:
            query += " WHERE s.project_id = ?"
            parameters.append(project_id)
        query += " ORDER BY s.created_at DESC, s.id DESC LIMIT ?"
        parameters.append(limit)
        return connection.execute(query, parameters).fetchall()

    def _poem_rows(
        self,
        connection: sqlite3.Connection,
        *,
        project_id: str | None = None,
        session_id: str | None = None,
        limit: int = MAX_LIST_ITEMS,
    ) -> list[sqlite3.Row]:
        query = """
            SELECT
                p.id,
                p.session_id,
                s.project_id,
                p.current_revision,
                p.created_at,
                ps.name,
                ps.transformed_sha256,
                ps.created_at AS saved_at
            FROM poems p
            JOIN sessions s ON s.id = p.session_id
            JOIN poem_snapshots ps
              ON ps.poem_id = p.id AND ps.revision = p.current_revision
        """
        clauses: list[str] = ["NOT EXISTS (SELECT 1 FROM trash_items ti WHERE ti.kind = 'poem' AND ti.entity_id = p.id AND ti.state != 'restored')"]
        parameters: list[Any] = []
        if project_id is not None:
            clauses.append("s.project_id = ?")
            parameters.append(project_id)
        if session_id is not None:
            clauses.append("p.session_id = ?")
            parameters.append(session_id)
        if clauses:
            query += " WHERE " + " AND ".join(clauses)
        query += " ORDER BY ps.created_at DESC, p.id DESC LIMIT ?"
        parameters.append(limit)
        return connection.execute(query, parameters).fetchall()

    @contextmanager
    def _read_connection(self) -> Iterator[sqlite3.Connection]:
        self._ensure_schema()
        connection = self._open_connection()
        try:
            yield connection
        except WispError:
            raise
        except sqlite3.Error as exc:
            raise _unavailable_workspace() from exc
        finally:
            connection.close()

    @contextmanager
    def _write_connection(self) -> Iterator[sqlite3.Connection]:
        self._ensure_schema()
        with self._write_lock:
            connection = self._open_connection()
            try:
                connection.execute("BEGIN IMMEDIATE")
                yield connection
                connection.commit()
            except WispError:
                connection.rollback()
                raise
            except sqlite3.Error as exc:
                connection.rollback()
                raise _unavailable_workspace() from exc
            finally:
                connection.close()

    def _ensure_schema(self) -> None:
        if self._schema_ready:
            return
        with self._schema_lock:
            if self._schema_ready:
                return
            connection = self._open_connection()
            try:
                self._backup_prior_schema(connection)
                connection.execute("BEGIN IMMEDIATE")
                tables = {
                    str(row["name"])
                    for row in connection.execute(
                        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
                    ).fetchall()
                }
                if tables and "workspace_meta" not in tables:
                    raise WispError(
                        "workspace_schema_unsupported",
                        "The local workspace database has an unsupported schema and was left unchanged.",
                        status_code=409,
                    )
                if "workspace_meta" in tables:
                    version_row = connection.execute(
                        "SELECT value FROM workspace_meta WHERE key = 'schema_version'"
                    ).fetchone()
                    if version_row is None or version_row["value"] not in ("1", "2", str(SCHEMA_VERSION)):
                        raise WispError(
                            "workspace_schema_unsupported",
                            "The local workspace database was created by an incompatible Wisp version and was left unchanged.",
                            status_code=409,
                        )
                self._create_schema(connection)
                connection.commit()
                self._schema_ready = True
            except WispError:
                connection.rollback()
                raise
            except sqlite3.Error as exc:
                connection.rollback()
                raise _unavailable_workspace() from exc
            finally:
                connection.close()
            _restrict_file_permissions(self.database_path)

    def _backup_prior_schema(self, connection: sqlite3.Connection) -> None:
        """Take a coherent, non-overwriting backup before an additive v1/v2 upgrade."""
        exists = connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_meta'"
        ).fetchone()
        if exists is None:
            return
        version = connection.execute(
            "SELECT value FROM workspace_meta WHERE key='schema_version'"
        ).fetchone()
        if version is None or version["value"] not in ("1", "2"):
            return
        backup_path = self.root / f"workspace.schema-v{version['value']}.{uuid.uuid4().hex}.sqlite3"
        try:
            with sqlite3.connect(backup_path) as backup:
                connection.backup(backup)
        except (OSError, sqlite3.Error) as exc:
            raise WispError("workspace_backup_failed", "The existing workspace could not be backed up before upgrading; it was left unchanged.", status_code=500) from exc
        _restrict_file_permissions(backup_path)

    def _open_connection(self) -> sqlite3.Connection:
        try:
            self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
            _restrict_file_permissions(self.root, directory=True)
            connection = sqlite3.connect(self.database_path, timeout=5.0)
            connection.row_factory = sqlite3.Row
            connection.execute("PRAGMA foreign_keys = ON")
            connection.execute("PRAGMA busy_timeout = 5000")
            connection.execute("PRAGMA journal_mode = WAL")
            connection.execute("PRAGMA synchronous = FULL")
            return connection
        except (OSError, sqlite3.Error) as exc:
            raise _unavailable_workspace() from exc

    @staticmethod
    def _create_schema(connection: sqlite3.Connection) -> None:
        statements = (
            """
            CREATE TABLE IF NOT EXISTS workspace_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS projects (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL REFERENCES projects(id),
                name TEXT NOT NULL,
                current_revision INTEGER NOT NULL DEFAULT 0 CHECK (current_revision >= 0),
                created_at TEXT NOT NULL
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS session_snapshots (
                session_id TEXT NOT NULL REFERENCES sessions(id),
                revision INTEGER NOT NULL CHECK (revision > 0),
                payload_json TEXT NOT NULL,
                payload_sha256 TEXT NOT NULL,
                created_at TEXT NOT NULL,
                PRIMARY KEY (session_id, revision)
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS poems (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL REFERENCES sessions(id),
                current_revision INTEGER NOT NULL CHECK (current_revision > 0),
                created_at TEXT NOT NULL
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS poem_snapshots (
                poem_id TEXT NOT NULL REFERENCES poems(id),
                revision INTEGER NOT NULL CHECK (revision > 0),
                name TEXT NOT NULL,
                original_text TEXT NOT NULL,
                transformed_text TEXT NOT NULL,
                occurrences_json TEXT NOT NULL,
                provenance_json TEXT NOT NULL,
                session_payload_json TEXT NOT NULL,
                original_sha256 TEXT NOT NULL,
                transformed_sha256 TEXT NOT NULL,
                snapshot_sha256 TEXT NOT NULL,
                created_at TEXT NOT NULL,
                PRIMARY KEY (poem_id, revision)
            )
            """,
            "CREATE INDEX IF NOT EXISTS sessions_project_idx ON sessions(project_id)",
            "CREATE INDEX IF NOT EXISTS poems_session_idx ON poems(session_id)",
            """
            CREATE TABLE IF NOT EXISTS poem_catalog_snapshots (
                poem_id TEXT NOT NULL, revision INTEGER NOT NULL,
                payload_json TEXT NOT NULL, payload_sha256 TEXT NOT NULL,
                PRIMARY KEY (poem_id, revision),
                FOREIGN KEY (poem_id, revision) REFERENCES poem_snapshots(poem_id, revision)
            )
            """,
            """
            CREATE TRIGGER IF NOT EXISTS poem_catalog_no_update
            BEFORE UPDATE ON poem_catalog_snapshots
            BEGIN SELECT RAISE(ABORT, 'poem catalog snapshots are immutable'); END
            """,
            """
            CREATE TRIGGER IF NOT EXISTS poem_catalog_no_delete
            BEFORE DELETE ON poem_catalog_snapshots
            BEGIN SELECT RAISE(ABORT, 'poem catalog snapshots are immutable'); END
            """,
            """
            CREATE TRIGGER IF NOT EXISTS session_snapshots_no_update
            BEFORE UPDATE ON session_snapshots
            BEGIN
                SELECT RAISE(ABORT, 'session snapshots are immutable');
            END
            """,
            """
            CREATE TRIGGER IF NOT EXISTS session_snapshots_no_delete
            BEFORE DELETE ON session_snapshots
            BEGIN
                SELECT RAISE(ABORT, 'session snapshots are immutable');
            END
            """,
            """
            CREATE TRIGGER IF NOT EXISTS poem_snapshots_no_update
            BEFORE UPDATE ON poem_snapshots
            BEGIN
                SELECT RAISE(ABORT, 'poem snapshots are immutable');
            END
            """,
            """
            CREATE TRIGGER IF NOT EXISTS poem_snapshots_no_delete
            BEFORE DELETE ON poem_snapshots
            BEGIN
                SELECT RAISE(ABORT, 'poem snapshots are immutable');
            END
            """,
        )
        for statement in statements:
            connection.execute(statement)
        install_trash_schema(connection)
        connection.execute(
            "INSERT INTO workspace_meta (key, value) VALUES ('schema_version', ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (str(SCHEMA_VERSION),),
        )
        connection.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")


def _validate_workspace_entity(kind: str, entity_id: str) -> None:
    if kind not in ("poem", "zine"):
        raise WispError("invalid_workspace_entity", "Choose a poem or zine.")
    _validate_id(entity_id, _POEM_ID_RE if kind == "poem" else _ZINE_ID_RE, kind)


def _prepare_catalog(authors: Any, metadata: Any, embedding_snapshot: Any, lineage: Any) -> dict[str, Any]:
    if not isinstance(authors, list) or len(authors) > 50 or any(
        not isinstance(author, str) or not author.strip() or len(author) > 200 for author in authors
    ):
        raise WispError("invalid_poem_authors", "Supply up to 50 nonempty author names of at most 200 characters.")
    if not isinstance(metadata, dict) or len(metadata) > 128 or any(
        not isinstance(key, str) or not key.strip() or len(key) > 128 for key in metadata
    ):
        raise WispError("invalid_poem_metadata", "Supply up to 128 named metadata fields.")
    metadata_json, _ = _encode_json(metadata, expected=dict, label="poem metadata")
    if len(metadata_json.encode("utf-8")) > 256 * 1024:
        raise WispError("workspace_payload_too_large", "Poem metadata exceeds 256 KiB.", status_code=413)
    _encode_json(embedding_snapshot, expected=dict, label="embedding snapshot")
    value = {"version": 1, "authors": authors, "metadata": metadata,
             "embedding_snapshot": embedding_snapshot, "lineage": lineage}
    _encode_json(value, expected=dict, label="poem catalog snapshot")
    return value


def _insert_catalog(connection: sqlite3.Connection, poem_id: str, revision: int, value: dict[str, Any]) -> None:
    encoded, checksum = _encode_json(value, expected=dict, label="poem catalog snapshot")
    connection.execute("INSERT INTO poem_catalog_snapshots VALUES (?, ?, ?, ?)",
                       (poem_id, revision, encoded, checksum))


def _read_catalog(connection: sqlite3.Connection, poem_id: str, revision: int) -> dict[str, Any]:
    row = connection.execute(
        "SELECT payload_json, payload_sha256 FROM poem_catalog_snapshots WHERE poem_id = ? AND revision = ?",
        (poem_id, revision),
    ).fetchone()
    if row is None:
        return {"version": 0, "authors": [], "metadata": {}, "embedding_snapshot": {},
                "lineage": {"kind": "independent"}, "catalog_sha256": None}
    encoded = row["payload_json"]
    if not isinstance(encoded, str) or _text_sha256(encoded) != row["payload_sha256"]:
        raise _corrupt_workspace()
    value = _decode_json(encoded, expected=dict)
    if value.get("version") != 1 or not {"authors", "metadata", "embedding_snapshot", "lineage"} <= value.keys():
        raise _corrupt_workspace()
    value["catalog_sha256"] = row["payload_sha256"]
    return value


def _with_catalog(snapshot: dict[str, Any], catalog: dict[str, Any]) -> dict[str, Any]:
    snapshot.update({key: catalog[key] for key in ("authors", "metadata", "embedding_snapshot", "lineage", "catalog_sha256")})
    snapshot["title"] = snapshot["name"]
    snapshot["complete_snapshot_sha256"] = (
        _text_sha256(snapshot["snapshot_sha256"] + ":" + catalog["catalog_sha256"])
        if catalog["catalog_sha256"] else snapshot["snapshot_sha256"]
    )
    return snapshot


def _prepare_poem_snapshot(
    *,
    name: str,
    original_text: str,
    transformed_text: str,
    occurrences: list[dict[str, Any]],
    provenance: dict[str, Any],
    session_payload: dict[str, Any],
) -> dict[str, str]:
    clean_name = _validate_name(name)
    original_text = _validate_poem_text(original_text, "original poem")
    transformed_text = _validate_poem_text(transformed_text, "transformed poem")
    if len(occurrences) > MAX_POEM_OCCURRENCES:
        raise WispError("workspace_payload_too_large", "The poem contains too many saved occurrences.")
    occurrences_json, _ = _encode_json(occurrences, expected=list, label="poem occurrences")
    provenance_json, _ = _encode_json(provenance, expected=dict, label="poem provenance")
    session_payload_json, _ = _encode_json(
        session_payload,
        expected=dict,
        label="poem session payload",
    )
    original_sha256 = _text_sha256(original_text)
    transformed_sha256 = _text_sha256(transformed_text)
    identity = {
        "name": clean_name,
        "original_text": original_text,
        "transformed_text": transformed_text,
        "occurrences": json.loads(occurrences_json),
        "provenance": json.loads(provenance_json),
        "session_payload": json.loads(session_payload_json),
    }
    _identity_json, snapshot_sha256 = _encode_json(identity, expected=dict, label="poem snapshot")
    return {
        "name": clean_name,
        "original_text": original_text,
        "transformed_text": transformed_text,
        "occurrences_json": occurrences_json,
        "provenance_json": provenance_json,
        "session_payload_json": session_payload_json,
        "original_sha256": original_sha256,
        "transformed_sha256": transformed_sha256,
        "snapshot_sha256": snapshot_sha256,
    }


def _insert_poem_snapshot(
    connection: sqlite3.Connection,
    *,
    poem_id: str,
    revision: int,
    created_at: str,
    snapshot: dict[str, str],
) -> None:
    connection.execute(
        """
        INSERT INTO poem_snapshots (
            poem_id,
            revision,
            name,
            original_text,
            transformed_text,
            occurrences_json,
            provenance_json,
            session_payload_json,
            original_sha256,
            transformed_sha256,
            snapshot_sha256,
            created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            poem_id,
            revision,
            snapshot["name"],
            snapshot["original_text"],
            snapshot["transformed_text"],
            snapshot["occurrences_json"],
            snapshot["provenance_json"],
            snapshot["session_payload_json"],
            snapshot["original_sha256"],
            snapshot["transformed_sha256"],
            snapshot["snapshot_sha256"],
            created_at,
        ),
    )


def _project_summary(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "project_id": row["id"],
        "name": row["name"],
        "created_at": row["created_at"],
        "session_count": int(row["session_count"]),
        "poem_count": int(row["poem_count"]),
    }


def _session_summary(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "session_id": row["id"],
        "project_id": row["project_id"],
        "name": row["name"],
        "revision": int(row["current_revision"]),
        "created_at": row["created_at"],
        "poem_count": int(row["poem_count"]),
    }


def _poem_summary(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "poem_id": row["id"],
        "session_id": row["session_id"],
        "project_id": row["project_id"],
        "name": row["name"],
        "revision": int(row["current_revision"]),
        "created_at": row["created_at"],
        "saved_at": row["saved_at"],
        "transformed_sha256": row["transformed_sha256"],
    }


def _session_snapshot(row: sqlite3.Row) -> dict[str, Any]:
    payload_json = row["payload_json"]
    if not isinstance(payload_json, str):
        raise _corrupt_workspace()
    payload = _decode_json(payload_json, expected=dict)
    if hashlib.sha256(payload_json.encode("utf-8")).hexdigest() != row["payload_sha256"]:
        raise _corrupt_workspace()
    return {
        "session_id": row["session_id"],
        "revision": int(row["revision"]),
        "payload": payload,
        "payload_sha256": row["payload_sha256"],
        "created_at": row["created_at"],
    }


def _poem_snapshot(row: sqlite3.Row) -> dict[str, Any]:
    name = row["name"]
    original_text = row["original_text"]
    transformed_text = row["transformed_text"]
    if not isinstance(name, str) or not isinstance(original_text, str) or not isinstance(transformed_text, str):
        raise _corrupt_workspace()
    occurrences = _decode_json(row["occurrences_json"], expected=list)
    provenance = _decode_json(row["provenance_json"], expected=dict)
    session_payload = _decode_json(row["session_payload_json"], expected=dict)
    if _text_sha256(original_text) != row["original_sha256"]:
        raise _corrupt_workspace()
    if _text_sha256(transformed_text) != row["transformed_sha256"]:
        raise _corrupt_workspace()
    identity = {
        "name": name,
        "original_text": original_text,
        "transformed_text": transformed_text,
        "occurrences": occurrences,
        "provenance": provenance,
        "session_payload": session_payload,
    }
    try:
        identity_bytes = json.dumps(
            identity,
            ensure_ascii=False,
            allow_nan=False,
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
    except (TypeError, ValueError, UnicodeError, RecursionError) as exc:
        raise _corrupt_workspace() from exc
    if hashlib.sha256(identity_bytes).hexdigest() != row["snapshot_sha256"]:
        raise _corrupt_workspace()
    return {
        "poem_id": row["poem_id"],
        "session_id": row["session_id"],
        "project_id": row["project_id"],
        "revision": int(row["revision"]),
        "name": name,
        "original_text": original_text,
        "transformed_text": transformed_text,
        "occurrences": occurrences,
        "provenance": provenance,
        "session_payload": session_payload,
        "original_sha256": row["original_sha256"],
        "transformed_sha256": row["transformed_sha256"],
        "snapshot_sha256": row["snapshot_sha256"],
        "created_at": row["created_at"],
    }


def _encode_json(value: Any, *, expected: type, label: str) -> tuple[str, str]:
    if not isinstance(value, expected):
        raise WispError("invalid_workspace_payload", f"The {label} has an invalid structure.")
    try:
        encoded = json.dumps(
            value,
            ensure_ascii=False,
            allow_nan=False,
            sort_keys=True,
            separators=(",", ":"),
        )
        payload = encoded.encode("utf-8")
    except (TypeError, ValueError, UnicodeError, RecursionError) as exc:
        raise WispError("invalid_workspace_payload", f"The {label} is not valid JSON.") from exc
    if len(payload) > MAX_SNAPSHOT_JSON_BYTES:
        raise WispError("workspace_payload_too_large", f"The {label} is too large to save.", status_code=413)
    return encoded, hashlib.sha256(payload).hexdigest()


def _decode_json(encoded: Any, *, expected: type) -> Any:
    if not isinstance(encoded, str):
        raise _corrupt_workspace()
    try:
        decoded = json.loads(encoded)
    except (json.JSONDecodeError, RecursionError) as exc:
        raise _corrupt_workspace() from exc
    if not isinstance(decoded, expected):
        raise _corrupt_workspace()
    return decoded


def _validate_name(name: str) -> str:
    if not isinstance(name, str):
        raise WispError("invalid_name", "Enter a valid name.")
    clean_name = name.strip()
    if not clean_name or len(clean_name) > MAX_NAME_CHARACTERS:
        raise WispError("invalid_name", "Enter a name between 1 and 200 characters.")
    return clean_name


def _validate_poem_text(text: str, label: str) -> str:
    if not isinstance(text, str) or len(text) > MAX_POEM_CHARACTERS:
        raise WispError("invalid_poem_text", f"The {label} is too large or invalid.")
    try:
        text.encode("utf-8")
    except UnicodeError as exc:
        raise WispError("invalid_poem_text", f"The {label} contains invalid Unicode.") from exc
    return text


def _validate_id(identifier: str, pattern: re.Pattern[str], entity: str) -> None:
    if not isinstance(identifier, str) or not pattern.fullmatch(identifier):
        raise WispError(f"invalid_{entity}_id", f"The local {entity} identifier is invalid.")


def _validate_limit(limit: int) -> int:
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= MAX_LIST_ITEMS:
        raise WispError("invalid_list_limit", f"List limits must be between 1 and {MAX_LIST_ITEMS}.")
    return limit


def _validate_revision(revision: int) -> int:
    if isinstance(revision, bool) or not isinstance(revision, int) or revision < 0:
        raise WispError("invalid_revision", "The expected revision must be a non-negative integer.")
    return revision


def _validate_positive_revision(revision: int) -> int:
    revision = _validate_revision(revision)
    if revision == 0:
        raise WispError("invalid_revision", "The requested revision must be greater than zero.")
    return revision


def _require_expected_revision(expected: int, current: int) -> None:
    if expected != current:
        raise WispError(
            "entity_revision_conflict",
            "The saved object changed after it was loaded. Reload it before saving again.",
            status_code=409,
            context={"expected_revision": expected, "current_revision": current},
        )


def _row_exists(connection: sqlite3.Connection, table: str, identifier: str) -> bool:
    # ``table`` is always one of the hard-coded names passed by this module.
    return connection.execute(f"SELECT 1 FROM {table} WHERE id = ?", (identifier,)).fetchone() is not None


def _text_sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")


def _restrict_file_permissions(path: Path, *, directory: bool = False) -> None:
    try:
        path.chmod(0o700 if directory else 0o600)
    except OSError:
        # Windows ACLs are inherited from the private user profile directory;
        # POSIX best-effort permissions must not make an otherwise valid save fail.
        pass


def _unavailable_workspace() -> WispError:
    return WispError(
        "workspace_unavailable",
        "The private local workspace could not be opened or saved.",
        status_code=500,
    )


def _corrupt_workspace() -> WispError:
    return WispError(
        "workspace_corrupt",
        "The private local workspace contains invalid saved data and was left unchanged.",
        status_code=500,
    )
