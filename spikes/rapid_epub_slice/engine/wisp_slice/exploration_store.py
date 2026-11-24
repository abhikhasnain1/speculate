"""Project-owned exploration pointers and immutable, source-verified bookmarks.

Uses the existing workspace transaction/backup boundary. Research artifacts stay
in ExperimentStore; this table only retains exact references and small view state.
"""
from __future__ import annotations

from copy import deepcopy
import hashlib
import json

from .candidate_store import encode, identifier, now, request_key, revision
from .errors import WispError


class ExplorationStore:
    def __init__(self, workspace, analysis):
        self.workspace, self.analysis = workspace, analysis

    @staticmethod
    def _schema(connection):
        connection.execute("""CREATE TABLE IF NOT EXISTS exploration_revisions (
            project_id TEXT NOT NULL REFERENCES projects(id), revision INTEGER NOT NULL,
            payload TEXT NOT NULL, sha256 TEXT NOT NULL, PRIMARY KEY(project_id,revision))""")
        connection.execute("""CREATE TABLE IF NOT EXISTS exploration_current (
            project_id TEXT PRIMARY KEY REFERENCES projects(id), revision INTEGER NOT NULL,
            FOREIGN KEY(project_id,revision) REFERENCES exploration_revisions(project_id,revision))""")
        connection.execute("""CREATE TABLE IF NOT EXISTS exploration_requests (
            key TEXT PRIMARY KEY, request_sha256 TEXT NOT NULL, payload TEXT NOT NULL, sha256 TEXT NOT NULL)""")
        for table in ("exploration_revisions", "exploration_requests"):
            for action in ("UPDATE", "DELETE"):
                connection.execute(f"CREATE TRIGGER IF NOT EXISTS {table}_no_{action.lower()} BEFORE {action} ON {table} BEGIN SELECT RAISE(ABORT,'Exploration history is immutable'); END")

    @staticmethod
    def _decode(row):
        if hashlib.sha256(row["payload"].encode("utf-8")).hexdigest() != row["sha256"]:
            raise WispError("exploration_corrupt", "Saved exploration failed its integrity check. Restore a workspace backup.", status_code=409)
        return json.loads(row["payload"])

    def _current(self, connection, project_id):
        if connection.execute("SELECT id FROM projects WHERE id=?", (project_id,)).fetchone() is None:
            raise WispError("project_not_found", "Choose an existing project before saving an exploration.", status_code=404)
        row = connection.execute("SELECT r.* FROM exploration_revisions r JOIN exploration_current c USING(project_id,revision) WHERE project_id=?", (project_id,)).fetchone()
        return self._decode(row) if row else {"project_id": project_id, "revision": 0,
            "experiment_id": "", "selected_passage_id": "", "view_settings": {}, "bookmarks": []}

    def get(self, project_id):
        identifier(project_id, "project")
        with self.workspace._write_connection() as connection:
            self._schema(connection)
            return self._current(connection, project_id)

    def change(self, project_id, action, payload, bookmark_id=""):
        identifier(project_id, "project")
        required = {"expected_revision", "idempotency_key"}
        permitted = {"save": required | {"experiment_id", "selected_passage_id", "view_settings", "session_id"},
                     "bookmark": required | {"experiment_id", "passage_id", "query_experiment_id", "probe_id"}, "unbookmark": required}
        if action not in permitted or not required <= set(payload) or set(payload) - permitted[action]:
            raise WispError("invalid_exploration_change", "Send an exploration change with its current revision and a request key.", status_code=422)
        key, expected = request_key(payload["idempotency_key"]), revision(payload["expected_revision"])
        _, request_sha = encode({"project_id": project_id, "action": action, "bookmark_id": bookmark_id, **payload})
        with self.workspace._write_connection() as connection:
            self._schema(connection)
            receipt = connection.execute("SELECT * FROM exploration_requests WHERE key=?", (key,)).fetchone()
            if receipt:
                if receipt["request_sha256"] != request_sha:
                    raise WispError("request_conflict", "This request key already identifies a different change.", status_code=409)
                return self._decode(receipt)
            current = self._current(connection, project_id)
            if current["revision"] != expected:
                raise WispError("revision_conflict", "The exploration changed. Refresh before saving.", status_code=409,
                                context={"current_revision": current["revision"]})
            result = deepcopy(current)
            if action == "save":
                experiment_id = payload.get("experiment_id", "")
                snapshot = self.analysis.experiments.get(experiment_id)
                if not snapshot.get("map_id"):
                    raise WispError("invalid_exploration", "Save a completed passage map or one of its completed searches.", status_code=422)
                selected = payload.get("selected_passage_id", "")
                if not isinstance(selected, str):
                    raise WispError("invalid_exploration_selection", "The selected passage must be a passage identifier.", status_code=422)
                if selected:
                    self.analysis.passage(experiment_id, selected)
                view = payload.get("view_settings", {})
                if not isinstance(view, dict) or len(view) > 32:
                    raise WispError("invalid_exploration_view", "A view must contain at most 32 fields.", status_code=422)
                encode(view, limit=8192)
                if set(view) - {"camera", "map_id", "base_experiment_id", "lens_id"}:
                    raise WispError("invalid_exploration_view", "An exploration view retains its map, optional concept lens and camera only.", status_code=422)
                if "map_id" in view and view["map_id"] != snapshot["map_id"]:
                    raise WispError("invalid_exploration_view", "The saved view belongs to another map.", status_code=409)
                if "base_experiment_id" in view and view["base_experiment_id"] != snapshot.get("base_experiment_id", experiment_id):
                    raise WispError("invalid_exploration_view", "The saved view belongs to another prepared corpus.", status_code=409)
                if "lens_id" in view:
                    lens_id = view["lens_id"]
                    if not isinstance(lens_id, str):
                        raise WispError("invalid_exploration_view", "Choose a saved concept lens or an empty value for the original map.", status_code=422)
                    if lens_id:
                        from .inquiry_analysis import InquiryAnalysis
                        InquiryAnalysis(self.analysis).validate_record_for_experiment("lens", lens_id, experiment_id)
                self.analysis.experiments._validate_view_settings({key: value for key, value in view.items() if key == "camera"}, snapshot)
                session_id = payload.get("session_id", "")
                if not isinstance(session_id, str) or len(session_id) > 80:
                    raise WispError("invalid_exploration_session", "Use a saved session identifier.", status_code=422)
                if session_id:
                    session = connection.execute("SELECT project_id FROM sessions WHERE id=?", (session_id,)).fetchone()
                    if session is None or session["project_id"] != project_id:
                        raise WispError("exploration_session_mismatch", "Choose a session belonging to this project.", status_code=409)
                result.update(experiment_id=experiment_id, selected_passage_id=selected, view_settings=deepcopy(view),
                              session_id=session_id, map_id=snapshot["map_id"], corpus_id=snapshot.get("corpus_id", ""))
            elif action == "bookmark":
                experiment_id, passage_id = payload.get("experiment_id", ""), payload.get("passage_id", "")
                snapshot = self.analysis.experiments.get(experiment_id)
                if not snapshot.get("map_id") or not snapshot.get("corpus_id"):
                    raise WispError("invalid_exploration", "Bookmark a passage from a prepared exploration map.", status_code=422)
                passage = self.analysis.passage(experiment_id, passage_id)
                corpus_id = snapshot.get("corpus_id", snapshot.get("map_id", experiment_id))
                bookmark_id = "bookmark-" + hashlib.sha256((corpus_id + "\0" + passage_id).encode()).hexdigest()[:32]
                query_id = payload.get("query_experiment_id", "")
                probe_id = payload.get("probe_id", "")
                if (not isinstance(query_id, str) or not isinstance(probe_id, str) or len(query_id) > 100 or len(probe_id) > 100
                        or (query_id and probe_id)):
                    raise WispError("bookmark_query_mismatch", "Choose either a completed search or a captured-text probe as this passage's origin.", status_code=422)
                if query_id:
                    query = self.analysis.experiments.get(query_id)
                    if (query.get("map_id") != snapshot.get("map_id") or query.get("corpus_id") != corpus_id or not query.get("queries")
                            or passage_id not in {p["passage_id"] for p in query.get("results", [])}):
                        raise WispError("bookmark_query_mismatch", "The originating search must be a completed result on this map.", status_code=409)
                    self.analysis.passage(query_id, passage_id)
                if probe_id:
                    from .inquiry_analysis import InquiryAnalysis
                    probe = InquiryAnalysis(self.analysis).validate_record_for_experiment("probe", probe_id, experiment_id)
                    if passage_id not in {p["passage_id"] for p in probe["results"]}:
                        raise WispError("bookmark_query_mismatch", "The originating captured text must include this passage in its completed results.", status_code=409)
                if not any(item["bookmark_id"] == bookmark_id for item in result["bookmarks"]):
                    if len(result["bookmarks"]) >= 2000:
                        raise WispError("shortlist_limit", "A project shortlist supports 2,000 saved passages. Remove an entry before adding another.", status_code=413)
                    result["bookmarks"].append({"bookmark_id": bookmark_id, "experiment_id": experiment_id,
                        "passage_id": passage_id, "corpus_id": corpus_id, "map_id": snapshot.get("map_id", ""),
                        "source_id": passage.get("source_id", passage.get("book_id", "")),
                        "title": passage.get("title", passage.get("metadata", {}).get("title", "Source")),
                        "section_label": passage.get("section_label", ""), "source": deepcopy(passage.get("source", {})),
                        "excerpt": passage.get("text", "")[:300], "query_experiment_id": query_id, "probe_id": probe_id, "created_at": now()})
            else:
                result["bookmarks"] = [item for item in result["bookmarks"] if item["bookmark_id"] != bookmark_id]
            result.update(revision=expected + 1, updated_at=now())
            text, checksum = encode(result)
            connection.execute("INSERT INTO exploration_revisions VALUES(?,?,?,?)", (project_id, result["revision"], text, checksum))
            connection.execute("INSERT INTO exploration_current VALUES(?,?) ON CONFLICT(project_id) DO UPDATE SET revision=excluded.revision", (project_id, result["revision"]))
            connection.execute("INSERT INTO exploration_requests VALUES(?,?,?,?)", (key, request_sha, text, checksum))
            return result
