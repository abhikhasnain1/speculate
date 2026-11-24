"""Atomic project lifecycle and full-history duplication in the workspace DB."""
from __future__ import annotations

from copy import deepcopy
import hashlib
import json
import uuid

from .candidate_store import encode, identifier, name, now, request_key, revision
from .errors import WispError
from .workspace import _session_snapshot, _poem_snapshot, _prepare_poem_snapshot, _insert_poem_snapshot

MAX_CLONE_SNAPSHOTS = 10_000
MAX_CLONE_BYTES = 256 * 1024 * 1024


class ProjectWorkflows:
    def __init__(self, workspace):
        self.workspace = workspace

    @staticmethod
    def _schema(connection):
        connection.execute("""CREATE TABLE IF NOT EXISTS project_workflow_revisions (
            project_id TEXT NOT NULL REFERENCES projects(id), revision INTEGER NOT NULL,
            payload TEXT NOT NULL, sha256 TEXT NOT NULL, PRIMARY KEY(project_id,revision))""")
        connection.execute("""CREATE TABLE IF NOT EXISTS project_workflow_current (
            project_id TEXT PRIMARY KEY REFERENCES projects(id), revision INTEGER NOT NULL,
            archived INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY(project_id,revision) REFERENCES project_workflow_revisions(project_id,revision))""")
        connection.execute("""CREATE TABLE IF NOT EXISTS project_workflow_requests (
            key TEXT PRIMARY KEY, request_sha256 TEXT NOT NULL, response TEXT NOT NULL, sha256 TEXT NOT NULL)""")
        for table in ("project_workflow_revisions", "project_workflow_requests"):
            for action in ("UPDATE", "DELETE"):
                connection.execute(f"CREATE TRIGGER IF NOT EXISTS {table}_no_{action.lower()} BEFORE {action} ON {table} BEGIN SELECT RAISE(ABORT,'Project workflow history is immutable'); END")

    def initialize(self):
        with self.workspace._write_connection() as connection:
            self._schema(connection)

    @staticmethod
    def _decode(text, checksum):
        if hashlib.sha256(text.encode("utf-8")).hexdigest() != checksum:
            raise WispError("project_history_corrupt", "The project history failed its integrity check.", status_code=409)
        result = json.loads(text)
        if not isinstance(result, dict):
            raise WispError("project_history_corrupt", "The project history has an invalid shape.", status_code=409)
        return result

    def _current(self, connection, project_id):
        project = connection.execute("SELECT * FROM projects WHERE id=?", (project_id,)).fetchone()
        if project is None:
            raise WispError("project_not_found", "This project is unavailable.", status_code=404)
        row = connection.execute("SELECT r.* FROM project_workflow_revisions r JOIN project_workflow_current c USING(project_id,revision) WHERE project_id=?", (project_id,)).fetchone()
        return self._decode(row["payload"], row["sha256"]) if row else {"project_id": project_id, "name": project["name"], "revision": 1, "archived": False, "created_at": project["created_at"]}

    def _append(self, connection, payload):
        text, checksum = encode(payload)
        connection.execute("INSERT INTO project_workflow_revisions VALUES(?,?,?,?)", (payload["project_id"], payload["revision"], text, checksum))
        connection.execute("INSERT INTO project_workflow_current VALUES(?,?,?) ON CONFLICT(project_id) DO UPDATE SET revision=excluded.revision,archived=excluded.archived", (payload["project_id"], payload["revision"], int(payload["archived"])))

    def list(self, *, include_archived=False):
        summaries = self.workspace.list_projects()
        with self.workspace._write_connection() as connection:
            self._schema(connection)
            result = []
            for row in summaries:
                current = self._current(connection, row["project_id"])
                result.append({**row, **{key: current[key] for key in ("name", "revision", "archived", "created_at", "updated_at") if key in current}})
        return [row for row in result if include_archived or not row["archived"]]

    def action(self, project_id, action, payload):
        identifier(project_id, "project")
        fields = {"expected_revision", "idempotency_key", "archived" if action == "archive" else "name"}
        if action not in ("rename", "archive", "duplicate") or set(payload) != fields:
            raise WispError("invalid_project_action", "Send the project change, its saved revision and a request key.", status_code=422)
        key = request_key(payload["idempotency_key"])
        expected = revision(payload["expected_revision"])
        if action == "archive" and type(payload["archived"]) is not bool:
            raise WispError("invalid_project_action", "Project archive state must be on or off.", status_code=422)
        clean_name = name(payload["name"]) if action != "archive" else None
        request = {"project_id": project_id, "action": action, **payload}
        _, request_sha = encode(request)
        with self.workspace._write_connection() as connection:
            self._schema(connection)
            receipt = connection.execute("SELECT * FROM project_workflow_requests WHERE key=?", (key,)).fetchone()
            if receipt:
                if receipt["request_sha256"] != request_sha:
                    raise WispError("request_conflict", "This request key already belongs to a different project change.", status_code=409)
                return self._decode(receipt["response"], receipt["sha256"])
            current = self._current(connection, project_id)
            if current["revision"] != expected:
                raise WispError("revision_conflict", "The project changed. Refresh before editing it.", status_code=409, context={"current_revision": current["revision"]})
            if connection.execute("SELECT 1 FROM project_workflow_current WHERE project_id=?", (project_id,)).fetchone() is None:
                self._append(connection, current)
            if action == "duplicate":
                result = self._duplicate(connection, current, clean_name)
            else:
                result = {**current, "revision": current["revision"] + 1, "updated_at": now()}
                if action == "rename":
                    result["name"] = clean_name
                    connection.execute("UPDATE projects SET name=? WHERE id=?", (clean_name, project_id))
                else:
                    result["archived"] = payload["archived"]
                self._append(connection, result)
            text, checksum = encode(result)
            connection.execute("INSERT INTO project_workflow_requests VALUES(?,?,?,?)", (key, request_sha, text, checksum))
            return result

    def _duplicate(self, connection, current, clean_name):
        source_id = current["project_id"]
        sessions = connection.execute("SELECT * FROM sessions WHERE project_id=? ORDER BY created_at,id LIMIT 2001", (source_id,)).fetchall()
        poems = connection.execute("SELECT p.* FROM poems p JOIN sessions s ON s.id=p.session_id WHERE s.project_id=? ORDER BY p.created_at,p.id LIMIT 2001", (source_id,)).fetchall()
        if len(sessions) + len(poems) > 2000:
            raise WispError("project_copy_limit", "This project exceeds the 2,000-item copy limit. Use a full workspace backup.", status_code=413)
        session_ids = {row["id"]: "session-" + uuid.uuid4().hex for row in sessions}
        poem_ids = {row["id"]: "poem-" + uuid.uuid4().hex for row in poems}
        destination_id, timestamp = "project-" + uuid.uuid4().hex, now()
        connection.execute("INSERT INTO projects VALUES(?,?,?)", (destination_id, clean_name, timestamp))
        for session in sessions:
            connection.execute("INSERT INTO sessions VALUES(?,?,?,?,?)", (session_ids[session["id"]], destination_id, session["name"], session["current_revision"], timestamp))
        for poem in poems:
            connection.execute("INSERT INTO poems VALUES(?,?,?,?)", (poem_ids[poem["id"]], session_ids[poem["session_id"]], poem["current_revision"], timestamp))

        def rebase_controller(payload):
            copied = deepcopy(payload)
            # Only these current controller identities are mutable pointers.
            # Candidate provenance, saved embeddings and variant ancestry stay exact.
            for key, mapping in (("poem_id", poem_ids), ("session_id", session_ids), ("project_id", {source_id: destination_id})):
                if isinstance(copied.get(key), str) and copied[key] in mapping:
                    copied[key] = mapping[copied[key]]
            return copied

        count, byte_count = 0, 0
        history = []
        def bounded(size):
            nonlocal count, byte_count
            count += 1
            byte_count += size
            if count > MAX_CLONE_SNAPSHOTS or byte_count > MAX_CLONE_BYTES:
                raise WispError("project_copy_limit", "This project's history exceeds the copy limit. Use a full workspace backup.", status_code=413)

        for session in sessions:
            rows = connection.execute("SELECT * FROM session_snapshots WHERE session_id=? ORDER BY revision", (session["id"],))
            for row in rows:
                bounded(len(row["payload_json"].encode("utf-8")))
                original = _session_snapshot(row)
                text, checksum = encode(rebase_controller(original["payload"]))
                connection.execute("INSERT INTO session_snapshots VALUES(?,?,?,?,?)", (session_ids[session["id"]], row["revision"], text, checksum, row["created_at"]))
                history.append({"kind": "session", "source_id": session["id"], "revision": row["revision"], "source_sha256": row["payload_sha256"]})
        for poem in poems:
            rows = connection.execute("SELECT ps.*,p.session_id,s.project_id FROM poem_snapshots ps JOIN poems p ON p.id=ps.poem_id JOIN sessions s ON s.id=p.session_id WHERE poem_id=? ORDER BY revision", (poem["id"],))
            for row in rows:
                bounded(sum(len(row[key].encode("utf-8")) for key in ("original_text", "transformed_text", "occurrences_json", "provenance_json", "session_payload_json")))
                original = _poem_snapshot(row)
                snapshot = _prepare_poem_snapshot(**{key: original[key] for key in ("name", "original_text", "transformed_text", "occurrences", "provenance")}, session_payload=rebase_controller(original["session_payload"]))
                _insert_poem_snapshot(connection, poem_id=poem_ids[poem["id"]], revision=row["revision"], created_at=row["created_at"], snapshot=snapshot)
                catalog = connection.execute("SELECT * FROM poem_catalog_snapshots WHERE poem_id=? AND revision=?", (poem["id"], row["revision"])).fetchone()
                if catalog:
                    self._decode(catalog["payload_json"], catalog["payload_sha256"])
                    connection.execute("INSERT INTO poem_catalog_snapshots VALUES(?,?,?,?)", (poem_ids[poem["id"]], row["revision"], catalog["payload_json"], catalog["payload_sha256"]))
                history.append({"kind": "poem", "source_id": poem["id"], "revision": row["revision"], "source_sha256": row["snapshot_sha256"]})
            trash = connection.execute("SELECT * FROM trash_items WHERE kind='poem' AND entity_id=?", (poem["id"],)).fetchone()
            if trash:
                columns = list(trash.keys())
                values = [poem_ids[poem["id"]] if key == "entity_id" else trash[key] for key in columns]
                connection.execute("INSERT INTO trash_items(" + ",".join(columns) + ") VALUES(" + ",".join("?" for _ in columns) + ")", values)
        if connection.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='exploration_revisions'").fetchone():
            exploration_rows = connection.execute("SELECT * FROM exploration_revisions WHERE project_id=? ORDER BY revision", (source_id,)).fetchall()
            for row in exploration_rows:
                bounded(len(row["payload"].encode("utf-8")))
                original = self._decode(row["payload"], row["sha256"])
                copied = {**deepcopy(original), "project_id": destination_id,
                          "session_id": session_ids.get(original.get("session_id", ""), ""),
                          "copied_from": {"project_id": source_id, "revision": row["revision"], "sha256": row["sha256"]}}
                text, checksum = encode(copied)
                connection.execute("INSERT INTO exploration_revisions VALUES(?,?,?,?)", (destination_id, row["revision"], text, checksum))
            pointer = connection.execute("SELECT revision FROM exploration_current WHERE project_id=?", (source_id,)).fetchone()
            if pointer:
                connection.execute("INSERT INTO exploration_current VALUES(?,?)", (destination_id, pointer["revision"]))
        if connection.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='inquiry_revisions'").fetchone():
            for row in connection.execute("SELECT * FROM inquiry_revisions WHERE project_id=? ORDER BY revision", (source_id,)).fetchall():
                bounded(len(row["payload"].encode("utf-8")))
                original = self._decode(row["payload"], row["sha256"])
                # Captured sources, adoptions and compositions remain historical
                # evidence. Only the inquiry owner changes in the duplicate.
                copied = {**deepcopy(original), "project_id": destination_id,
                          "copied_from": {"project_id": source_id, "revision": row["revision"], "sha256": row["sha256"]}}
                text, checksum = encode(copied)
                connection.execute("INSERT INTO inquiry_revisions VALUES(?,?,?,?)", (destination_id, row["revision"], text, checksum))
            pointer = connection.execute("SELECT revision FROM inquiry_current WHERE project_id=?", (source_id,)).fetchone()
            if pointer:
                connection.execute("INSERT INTO inquiry_current VALUES(?,?)", (destination_id, pointer["revision"]))
        result = {"project_id": destination_id, "name": clean_name, "revision": 1, "archived": False, "created_at": timestamp,
                  "session_count": len(sessions), "poem_count": len(poems),
                  "copied_from": {"project_id": source_id, "project_revision": current["revision"], "session_ids": session_ids, "poem_ids": poem_ids,
                                  "history": history, "linked_state": "Exact source, retrieval, embedding, experiment and published-edition references are shared; original histories and artifacts remain unchanged."}}
        self._append(connection, result)
        return result

    def session_history(self, session_id, *, offset=0, limit=100):
        session = self.workspace.get_session(session_id)
        with self.workspace._read_connection() as connection:
            rows = connection.execute("SELECT revision,payload_sha256,created_at FROM session_snapshots WHERE session_id=? ORDER BY revision DESC LIMIT ? OFFSET ?", (session_id, limit, offset)).fetchall()
        return {"session_id": session_id, "current_revision": session["revision"], "history": [dict(row) for row in rows], "next_offset": offset + len(rows)}

    def session_revision(self, session_id, selected_revision):
        selected_revision = revision(selected_revision)
        session = self.workspace.get_session(session_id)
        with self.workspace._read_connection() as connection:
            row = connection.execute("SELECT * FROM session_snapshots WHERE session_id=? AND revision=?", (session_id, selected_revision)).fetchone()
            if row is None:
                raise WispError("session_revision_not_found", "This saved session revision is unavailable.", status_code=404)
            snapshot = _session_snapshot(row)
        # Keep the current optimistic-save revision. Loading history is a view,
        # and the next save appends after current rather than overwriting history.
        return {**session, "viewed_revision": selected_revision, "latest_snapshot": snapshot}

    def history_aliases(self, kind, entity_id):
        """Read exact source IDs from immutable first-revision clone mappings."""
        if kind not in ("poem", "session"):
            raise WispError("invalid_history_scope", "Choose a saved poem or session.", status_code=422)
        aliases = [entity_id]
        with self.workspace._read_connection() as connection:
            if connection.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='project_workflow_revisions'").fetchone() is None:
                return aliases
            while len(aliases) <= 64:
                current = aliases[-1]
                if kind == "poem":
                    row = connection.execute("SELECT s.project_id FROM poems p JOIN sessions s ON s.id=p.session_id WHERE p.id=?", (current,)).fetchone()
                else:
                    row = connection.execute("SELECT project_id FROM sessions WHERE id=?", (current,)).fetchone()
                if row is None:
                    break
                history = connection.execute("SELECT payload,sha256 FROM project_workflow_revisions WHERE project_id=? AND revision=1", (row[0],)).fetchone()
                if history is None:
                    break
                frozen = self._decode(history["payload"], history["sha256"])
                mapping = frozen.get("copied_from", {}).get(kind + "_ids", {})
                if not isinstance(mapping, dict):
                    raise WispError("project_history_corrupt", "The project copy mapping is invalid.", status_code=409)
                originals = [source for source, copied in mapping.items() if copied == current]
                if not originals:
                    break
                if len(originals) != 1 or originals[0] in aliases:
                    raise WispError("project_history_corrupt", "The project copy mapping contains an invalid cycle.", status_code=409)
                aliases.append(originals[0])
        if len(aliases) > 64:
            raise WispError("project_history_limit", "This history has more than 64 successive project copies. Open an earlier source project to continue.", status_code=409)
        return aliases
