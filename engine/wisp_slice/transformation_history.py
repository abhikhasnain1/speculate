"""Append-only human transformation events over complete validated snapshots."""
from __future__ import annotations

from copy import deepcopy
import hashlib
import json

from .candidate_store import CandidateStore, encode, identifier, now, request_key, revision
from .errors import WispError
from .pos import MAX_POEM_CHARACTERS, MAX_POEM_OCCURRENCES

OPERATIONS = {"parse", "cycle", "undo", "revert", "assign", "grammar", "context"}


def _invalid(message="The transformation snapshot does not match its text and source occurrences."):
    return WispError("invalid_transformation", message, status_code=422)


def _number(value):
    return type(value) is int or (type(value) is float and value.is_integer())


def _chain(snapshot):
    result = deepcopy(snapshot)
    # Selecting a word is navigation, not a new transformation. The remaining
    # complete snapshot, including undo and candidate contexts, must match.
    result.pop("selected_occurrence", None)
    return encode(result)[1]


def _candidate_identity(value):
    """Allow Godot's equivalent numeric JSON forms, never bool/int coercion."""
    if isinstance(value, dict):
        return {key: _candidate_identity(child) for key, child in value.items()}
    if isinstance(value, list):
        return [_candidate_identity(child) for child in value]
    if type(value) is float and value.is_integer():
        return int(value)
    return value


class TransformationHistory:
    def __init__(self, root, retrieval_history, workspace=None):
        self.store = CandidateStore(root)
        self.retrievals = retrieval_history
        self.workspace = workspace

    @staticmethod
    def _schema(connection):
        connection.execute("""CREATE TABLE IF NOT EXISTS workflow_transform_events (
            event_id TEXT PRIMARY KEY, stream_id TEXT NOT NULL, revision INTEGER NOT NULL,
            created_at TEXT NOT NULL, payload TEXT NOT NULL, sha256 TEXT NOT NULL,
            UNIQUE(stream_id,revision))""")
        connection.execute("""CREATE TABLE IF NOT EXISTS workflow_transform_summaries (
            event_id TEXT PRIMARY KEY REFERENCES workflow_transform_events(event_id),
            payload TEXT NOT NULL, sha256 TEXT NOT NULL)""")
        connection.execute("""CREATE TABLE IF NOT EXISTS workflow_transform_links (
            stream_id TEXT NOT NULL, kind TEXT NOT NULL, entity_id TEXT NOT NULL,
            PRIMARY KEY(stream_id,kind,entity_id))""")
        connection.execute("CREATE INDEX IF NOT EXISTS transform_links_entity ON workflow_transform_links(kind,entity_id,stream_id)")
        connection.execute("CREATE INDEX IF NOT EXISTS transform_events_recent ON workflow_transform_events(created_at,event_id)")
        for table in ("workflow_transform_events", "workflow_transform_summaries", "workflow_transform_links"):
            for action in ("UPDATE", "DELETE"):
                connection.execute(f"CREATE TRIGGER IF NOT EXISTS {table}_no_{action.lower()} BEFORE {action} ON {table} BEGIN SELECT RAISE(ABORT,'Transformations are immutable'); END")

    def initialize(self):
        with self.store.connection(write=True) as connection:
            self._schema(connection)

    def _validate_snapshot(self, snapshot, authority, authority_tokens):
        if not isinstance(snapshot, dict) or not isinstance(snapshot.get("segments"), list) or not isinstance(snapshot.get("text"), str):
            raise _invalid("Send the complete poem model before and after the change.")
        encode(snapshot)
        segments = snapshot["segments"]
        if len(segments) > MAX_POEM_OCCURRENCES * 2 + 1 or len(snapshot["text"]) > MAX_POEM_CHARACTERS:
            raise _invalid("This transformation exceeds the supported poem size.")
        original, current, source_cursor, occurrence = [], [], 0, 0
        verified, unavailable, unattributed = [], [], []
        for part in segments:
            if not isinstance(part, dict) or not isinstance(part.get("text"), str):
                raise _invalid()
            current.append(part["text"])
            if part.get("kind") == "separator":
                original.append(part["text"])
                source_cursor += len(part["text"])
                continue
            if (part.get("kind") != "word" or not isinstance(part.get("original"), str) or not part["original"]
                    or not all(_number(part.get(field)) for field in ("occurrence", "start", "end"))
                    or int(part["occurrence"]) != occurrence or int(part["start"]) != source_cursor
                    or int(part["end"]) != source_cursor + len(part["original"])):
                raise _invalid()
            original.append(part["original"])
            source_cursor += len(part["original"])
            occurrence += 1
            candidate = part.get("candidate", {})
            if not isinstance(candidate, dict):
                raise _invalid()
            if candidate:
                if part["text"] != candidate.get("text"):
                    raise _invalid("A selected form must match its exact observed candidate.")
                retrieval_id = candidate.get("retrieval_id")
                if retrieval_id:
                    if not isinstance(retrieval_id, str) or not isinstance(candidate.get("pos"), str):
                        raise _invalid()
                    if retrieval_id not in authority:
                        authority[retrieval_id] = self.retrievals.get(retrieval_id)
                    token_key = (retrieval_id, candidate["pos"])
                    if token_key not in authority_tokens:
                        authority_tokens[token_key] = {encode(_candidate_identity(value))[1] for value in authority[retrieval_id].get("candidates_by_pos", {}).get(candidate["pos"], [])}
                    if encode(_candidate_identity(candidate))[1] not in authority_tokens[token_key]:
                        raise _invalid("A selected candidate differs from its saved retrieval evidence.")
                    verified.append(retrieval_id)
                else:
                    unavailable.append(int(part["occurrence"]))
            elif part["text"] != part["original"]:
                # Existing human-entered forms remain valid, but never acquire
                # fabricated machine/source provenance from the current pool.
                unattributed.append(int(part["occurrence"]))
        if "".join(current) != snapshot["text"]:
            raise _invalid()
        source = "".join(original)
        if len(source) > MAX_POEM_CHARACTERS:
            raise _invalid()
        return source, {"retrieval_ids": list(dict.fromkeys(verified)), "unavailable_occurrences": unavailable,
                        "unattributed_occurrences": unattributed}

    @staticmethod
    def _validate_operation(operation, before, after):
        kind = operation["kind"]
        if kind == "parse":
            return
        before_words = {int(part["occurrence"]): part for part in before["segments"] if part.get("kind") == "word"}
        after_words = {int(part["occurrence"]): part for part in after["segments"] if part.get("kind") == "word"}
        if before_words.keys() != after_words.keys():
            raise _invalid("Only a new parse may change the original occurrence structure.")
        changed = [key for key in before_words if any(before_words[key].get(field) != after_words[key].get(field) for field in ("text", "candidate"))]
        if kind in ("context", "grammar") and changed:
            raise _invalid("Changing candidate context or grammar must preserve selected word forms.")
        if kind in ("cycle", "assign", "revert", "undo"):
            if len(changed) != 1 or ("occurrence" in operation and int(operation["occurrence"]) != changed[0]):
                raise _invalid("This operation must change exactly its selected occurrence.")
            if kind == "revert" and (after_words[changed[0]]["text"] != after_words[changed[0]]["original"] or after_words[changed[0]].get("candidate")):
                raise _invalid("Revert must restore the exact original word.")

    def record(self, payload):
        required = {"event_id", "stream_id", "expected_revision", "operation", "before", "after", "original_text", "idempotency_key"}
        if not isinstance(payload, dict) or not required <= set(payload) or set(payload) - required - {"session_id", "poem_id", "poem_revision"}:
            raise _invalid("A transformation event needs complete before and after snapshots, source text and its stream revision.")
        event_id = identifier(payload["event_id"], "event")
        stream_id = identifier(payload["stream_id"], "draft")
        expected = revision(payload["expected_revision"])
        key = request_key(payload["idempotency_key"])
        operation = payload["operation"]
        if not isinstance(operation, dict) or set(operation) - {"kind", "occurrence"} or operation.get("kind") not in OPERATIONS:
            raise _invalid("Choose a supported transformation operation.")
        if "occurrence" in operation and (not _number(operation["occurrence"]) or operation["occurrence"] < 0):
            raise _invalid()
        source = payload["original_text"]
        if not isinstance(source, str) or len(source) > MAX_POEM_CHARACTERS:
            raise _invalid()
        encode(payload, limit=4 * 1024 * 1024 - 8192)
        with self.store.connection() as connection:
            prior = self.store.receipt(connection, "transformation", key, payload)
        if prior is not None:
            return prior
        authority, authority_tokens = {}, {}
        before_source, before_evidence = self._validate_snapshot(payload["before"], authority, authority_tokens)
        after_source, after_evidence = self._validate_snapshot(payload["after"], authority, authority_tokens)
        if after_source != source or (operation["kind"] != "parse" and before_source != source):
            raise _invalid("The source text does not match the exact original occurrence spans.")
        self._validate_operation(operation, payload["before"], payload["after"])
        anchors = {}
        if payload.get("session_id"):
            anchors["session_id"] = self.workspace.get_session(payload["session_id"])["session_id"]
        if payload.get("poem_id"):
            poem = self.workspace.get_poem_revision(payload["poem_id"], payload.get("poem_revision"))
            anchors.update(poem_id=poem["poem_id"], poem_revision=poem["revision"], poem_snapshot_sha256=poem["snapshot_sha256"])
        elif "poem_revision" in payload:
            raise _invalid("A saved poem revision needs its poem ID.")
        with self.store.connection(write=True) as connection:
            self._schema(connection)
            prior = self.store.receipt(connection, "transformation", key, payload)
            if prior is not None:
                return prior
            previous = connection.execute("SELECT * FROM workflow_transform_events WHERE stream_id=? ORDER BY revision DESC LIMIT 1", (stream_id,)).fetchone()
            current = previous["revision"] if previous else 0
            if current != expected:
                raise WispError("transformation_conflict", "A newer transformation is saved for this draft. Reload its history before continuing the journal.", status_code=409, context={"current_revision": current})
            if previous:
                previous_value = self.store._decode(previous["payload"], previous["sha256"])
                if _chain(previous_value["after"]) != _chain(payload["before"]):
                    raise WispError("transformation_conflict", "The before snapshot differs from the last saved transformation.", status_code=409)
            if connection.execute("SELECT 1 FROM workflow_transform_events WHERE event_id=?", (event_id,)).fetchone():
                raise WispError("transformation_conflict", "This event ID is already saved. Use a new event ID.", status_code=409)
            result = {"schema_version": 1, "event_id": event_id, "stream_id": stream_id, "revision": current + 1,
                      "created_at": now(), "operation": deepcopy(operation), "before": deepcopy(payload["before"]), "after": deepcopy(payload["after"]),
                      "before_sha256": encode(payload["before"])[1], "after_sha256": encode(payload["after"])[1],
                      "original_text": source, "original_sha256": hashlib.sha256(source.encode("utf-8")).hexdigest(),
                      "previous_event_id": previous["event_id"] if previous else None, "anchors": anchors,
                      "evidence": {"before": before_evidence, "after": after_evidence,
                                   "retrievals": [{"retrieval_id": item, "snapshot_sha256": value["snapshot_sha256"]} for item, value in authority.items()]}}
            text, checksum = encode(result)
            connection.execute("INSERT INTO workflow_transform_events VALUES(?,?,?,?,?,?)", (event_id, stream_id, current + 1, result["created_at"], text, checksum))
            response = {key: value for key, value in result.items() if key not in ("before", "after", "original_text")}
            response["snapshot_sha256"] = checksum
            summary = {field: response[field] for field in ("event_id", "stream_id", "revision", "created_at", "operation", "before_sha256", "after_sha256", "anchors", "snapshot_sha256")}
            summary_text, summary_sha = encode(summary, limit=16_384)
            connection.execute("INSERT INTO workflow_transform_summaries VALUES(?,?,?)", (event_id, summary_text, summary_sha))
            for kind in ("poem", "session"):
                if anchors.get(kind + "_id"):
                    connection.execute("INSERT OR IGNORE INTO workflow_transform_links VALUES(?,?,?)", (stream_id, kind, anchors[kind + "_id"]))
            self.store._receipt(connection, "transformation", key, payload, response)
            return response

    def get(self, event_id):
        identifier(event_id, "event")
        with self.store.connection() as connection:
            self._schema(connection)
            row = connection.execute("SELECT * FROM workflow_transform_events WHERE event_id=?", (event_id,)).fetchone()
        if row is None:
            raise WispError("transformation_not_found", "This saved transformation is unavailable.", status_code=404)
        result = self.store._decode(row["payload"], row["sha256"])
        if result.get("event_id") != event_id or result.get("stream_id") != row["stream_id"] or result.get("revision") != row["revision"]:
            raise WispError("workflow_corrupt", "A transformation has an invalid saved identity.", status_code=409)
        return {**result, "snapshot_sha256": row["sha256"]}

    def list(self, stream_id=None, *, poem_id=None, session_id=None, offset=0, limit=100):
        if stream_id is not None:
            identifier(stream_id, "draft")
        if type(offset) is not int or offset < 0 or type(limit) is not int or not 1 <= limit <= 100:
            raise _invalid("Read up to 100 transformation events per page.")
        filters, parameters, alias_filters = [], [], []
        if stream_id is not None:
            filters.append("e.stream_id=?")
            parameters.append(stream_id)
        for kind, value in (("poem", poem_id), ("session", session_id)):
            if value is not None:
                if kind == "poem":
                    self.workspace.get_poem(value)
                else:
                    self.workspace.get_session(value)
                from .project_workflows import ProjectWorkflows
                aliases = ProjectWorkflows(self.workspace).history_aliases(kind, value)
                filters.append("EXISTS (SELECT 1 FROM workflow_transform_links l WHERE l.stream_id=e.stream_id AND l.kind=? AND l.entity_id IN (" + ",".join("?" for _ in aliases) + "))")
                parameters.extend((kind, *aliases))
                alias_filters.append((kind, value, aliases))
        with self.store.connection() as connection:
            self._schema(connection)
            query = "SELECT s.payload,s.sha256 FROM workflow_transform_events e JOIN workflow_transform_summaries s USING(event_id)"
            if filters:
                query += " WHERE " + " AND ".join(filters)
            # Clock resolution can give consecutive actions identical timestamps.
            # Within that tie, preserve stream order instead of sorting random IDs.
            rows = connection.execute(query + " ORDER BY e.created_at DESC,e.stream_id DESC,e.revision DESC,e.event_id DESC LIMIT ? OFFSET ?", (*parameters, limit, offset)).fetchall()
            results = [self.store._decode(row["payload"], row["sha256"]) for row in rows]
            for result in results:
                inherited = {}
                for kind, selected, aliases in alias_filters:
                    if len(aliases) == 1:
                        continue
                    links = {row[0] for row in connection.execute("SELECT entity_id FROM workflow_transform_links WHERE stream_id=? AND kind=? AND entity_id IN (" + ",".join("?" for _ in aliases) + ")", (result["stream_id"], kind, *aliases))}
                    if selected not in links:
                        inherited[kind + "_id"] = next(alias for alias in aliases[1:] if alias in links)
                if inherited:
                    result["inherited_from"] = inherited
        return {"events": results, "next_offset": offset + len(rows)}
