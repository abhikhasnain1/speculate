"""Bounded project inquiries, frozen source evidence and append-only revisions.

The existing workspace database owns these records and its backup transaction.
No source is re-anchored, scored or interpreted by saving a reader's observation.
"""
from __future__ import annotations

from copy import deepcopy
import hashlib
import json
import re

from .candidate_store import encode, identifier, name, now, request_key, revision
from .errors import WispError

MAX_PASSAGES = 32
MAX_SELECTED_CHARACTERS = 200_000
MAX_NOTES = 256
MAX_CAPTURES = 128
MAX_ADOPTIONS = 128
MAX_REVISIONS = 4096


def invalid(message):
    return WispError("invalid_inquiry", message, status_code=422)


def text_hash(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


class InquiryStore:
    def __init__(self, workspace, analysis, candidates, transformations, advanced=None):
        self.workspace, self.analysis = workspace, analysis
        self.candidates, self.transformations, self.advanced = candidates, transformations, advanced

    @staticmethod
    def _schema(connection):
        connection.execute("""CREATE TABLE IF NOT EXISTS inquiry_revisions (
            project_id TEXT NOT NULL REFERENCES projects(id), revision INTEGER NOT NULL,
            payload TEXT NOT NULL, sha256 TEXT NOT NULL, PRIMARY KEY(project_id,revision))""")
        connection.execute("""CREATE TABLE IF NOT EXISTS inquiry_current (
            project_id TEXT PRIMARY KEY REFERENCES projects(id), revision INTEGER NOT NULL,
            FOREIGN KEY(project_id,revision) REFERENCES inquiry_revisions(project_id,revision))""")
        connection.execute("""CREATE TABLE IF NOT EXISTS inquiry_requests (
            key TEXT PRIMARY KEY, request_sha256 TEXT NOT NULL, payload TEXT NOT NULL, sha256 TEXT NOT NULL)""")
        connection.execute("""CREATE TABLE IF NOT EXISTS inquiry_job_requests (
            key TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), request_sha256 TEXT NOT NULL,
            payload TEXT NOT NULL, sha256 TEXT NOT NULL)""")
        for table in ("inquiry_revisions", "inquiry_requests", "inquiry_job_requests"):
            for action in ("UPDATE", "DELETE"):
                connection.execute(f"CREATE TRIGGER IF NOT EXISTS {table}_no_{action.lower()} BEFORE {action} ON {table} BEGIN SELECT RAISE(ABORT,'Inquiry history is immutable'); END")

    @staticmethod
    def _decode(row):
        try:
            if text_hash(row["payload"]) != row["sha256"]:
                raise ValueError()
            result = json.loads(row["payload"])
            encode(result)
            return result
        except (ValueError, TypeError, WispError, RecursionError) as exc:
            raise WispError("inquiry_corrupt", "Saved inquiry evidence failed its integrity check. Restore a workspace backup.", status_code=409) from exc

    def _get(self, connection, project_id, version=None):
        if connection.execute("SELECT id FROM projects WHERE id=?", (project_id,)).fetchone() is None:
            raise WispError("project_not_found", "Choose an existing project for this inquiry.", status_code=404)
        if version is None:
            row = connection.execute("SELECT r.* FROM inquiry_revisions r JOIN inquiry_current c USING(project_id,revision) WHERE project_id=?", (project_id,)).fetchone()
        else:
            row = connection.execute("SELECT * FROM inquiry_revisions WHERE project_id=? AND revision=?", (project_id, version)).fetchone()
        if row:
            value = self._decode(row)
            if value.get("project_id") != project_id or value.get("revision") != row["revision"]:
                raise WispError("inquiry_corrupt", "Saved inquiry identity does not match its revision.", status_code=409)
            return value
        if version not in (None, 0):
            raise WispError("inquiry_revision_not_found", "This inquiry revision is unavailable.", status_code=404)
        return {"project_id": project_id, "revision": 0, "pair": [], "notes": [], "adoptions": [], "captures": [], "events": []}

    def get(self, project_id, version=None):
        identifier(project_id, "project")
        if version is not None:
            revision(version)
        with self.workspace._write_connection() as connection:
            self._schema(connection)
            return self._get(connection, project_id, version)

    def freeze_job(self, project_id, kind, payload, builder):
        """Retain the accepted request before queueing; retries never recapture.

        A queue-capacity refusal can be retried from this reservation. No worker
        may activate its eventual result; adoption is a separate revision check.
        """
        identifier(project_id, "project")
        if not isinstance(payload, dict):
            raise invalid("Submit an inquiry job as an object.")
        key = request_key(payload.get("request_id"))
        request_sha = encode({"project_id": project_id, "kind": kind, "request": payload})[1]
        with self.workspace._write_connection() as connection:
            self._schema(connection)
            previous = connection.execute("SELECT * FROM inquiry_job_requests WHERE key=?", (key,)).fetchone()
            if previous:
                if previous["request_sha256"] != request_sha:
                    raise WispError("request_conflict", "This job request key identifies a different inquiry operation.", status_code=409)
                return self._decode(previous)
        prepared = builder(project_id, payload)
        with self.workspace._write_connection() as connection:
            self._schema(connection)
            previous = connection.execute("SELECT * FROM inquiry_job_requests WHERE key=?", (key,)).fetchone()
            if previous:
                if previous["request_sha256"] != request_sha:
                    raise WispError("request_conflict", "This job request key identifies a different inquiry operation.", status_code=409)
                return self._decode(previous)
            self.require_revision(self._get(connection, project_id), payload.get("expected_revision"))
            count = connection.execute("SELECT count(*) FROM inquiry_job_requests WHERE project_id=?", (project_id,)).fetchone()[0]
            if count >= 2048:
                raise WispError("inquiry_job_limit", "This project has reached 2,048 captured inquiry jobs. Begin another project for further investigations.", status_code=413)
            text, checksum = encode(prepared)
            connection.execute("INSERT INTO inquiry_job_requests VALUES(?,?,?,?,?)", (key, project_id, request_sha, text, checksum))
            return prepared

    @staticmethod
    def require_revision(current, expected):
        if current["revision"] != revision(expected):
            raise WispError("revision_conflict", "This inquiry changed. Refresh before continuing.", status_code=409,
                            context={"current_revision": current["revision"]})

    @staticmethod
    def clean_ref(reference):
        if not isinstance(reference, dict) or set(reference) - {"experiment_id", "passage_id", "query_experiment_id", "probe_id"}:
            raise invalid("A passage selection needs its exact experiment and passage identifiers.")
        if any(not isinstance(reference.get(field), str) or not reference[field] or len(reference[field]) > 100 for field in ("experiment_id", "passage_id")):
            raise invalid("Choose an exact saved passage.")
        query_id = reference.get("query_experiment_id", "")
        if not isinstance(query_id, str) or len(query_id) > 100:
            raise invalid("An originating search must be a completed search identifier.")
        probe_id = reference.get("probe_id", "")
        if not isinstance(probe_id, str) or len(probe_id) > 100 or (query_id and probe_id):
            raise invalid("Choose either one completed search or one captured-writing probe as this passage's origin.")
        return {"experiment_id": reference["experiment_id"], "passage_id": reference["passage_id"], "query_experiment_id": query_id, "probe_id": probe_id}

    def passages(self, references, *, maximum=MAX_PASSAGES, minimum=1, retained=None):
        if not isinstance(references, list) or not minimum <= len(references) <= maximum:
            raise invalid(f"Choose {minimum}–{maximum} exact passages.")
        results, seen = [], set()
        for reference in references:
            clean = self.clean_ref(reference)
            identity = encode(clean)[1]
            if identity in seen:
                raise invalid("Choose each source and search selection once.")
            seen.add(identity)
            # Reuse only a server-retained exact snapshot. This supports offline
            # reading without accepting client-supplied source text as authority.
            found = next((p for p in self._retained_passages(retained or {}) if p["reference"] == clean), None)
            if found:
                results.append(deepcopy(found))
                continue
            snapshot = self.analysis.experiments.get(clean["experiment_id"])
            passage = self.analysis.passage(clean["experiment_id"], clean["passage_id"])
            if not snapshot.get("corpus_id") or not snapshot.get("map_id"):
                raise invalid("Choose a passage from a completed exploration map.")
            origin = {"kind": "browse", "label": "Selected while browsing"}
            if clean["query_experiment_id"]:
                query = self.analysis.experiments.get(clean["query_experiment_id"])
                match = next((row for row in query.get("results", []) if row.get("passage_id") == clean["passage_id"]), None)
                if (query.get("corpus_id") != snapshot["corpus_id"] or query.get("map_id") != snapshot["map_id"]
                        or not query.get("queries") or match is None):
                    raise WispError("inquiry_query_mismatch", "The originating completed search must actually include this highlighted passage on the same map.", status_code=409)
                origin = {"kind": "query", "label": "Selected from a completed search", "experiment_id": query["experiment_id"],
                          "experiment_sha256": query["experiment_sha256"], "query": deepcopy(query.get("query", {})),
                          "queries": deepcopy(query["queries"]), "score": match["score"], "rank": match["rank"],
                          "models": [deepcopy(run.get("model", {})) for run in query.get("runs", [])]}
            elif clean["probe_id"]:
                if self.advanced is None:
                    raise WispError("inquiry_analysis_unavailable", "Captured-writing evidence is unavailable in this engine.", status_code=503)
                probe = self.advanced.validate_record_for_experiment("probe", clean["probe_id"], clean["experiment_id"])
                match = next((p for p in probe["results"] if p["passage_id"] == clean["passage_id"]), None)
                if match is None:
                    raise WispError("inquiry_query_mismatch", "This passage was not highlighted by the captured-writing probe.", status_code=409)
                origin = {"kind": "query", "query_kind": "composition_probe", "label": "Selected from captured writing",
                          "probe_id": probe["probe_id"], "query": {"text": probe["text"], "mode": "composition_probe"},
                          "input_role": probe["input_role"], "version_label": probe["version_label"],
                          "configuration": deepcopy(probe["configuration"]), "models": [deepcopy(probe["encoder"])],
                          "score": match["score"], "rank": match["rank"], "probe": deepcopy(probe)}
            frozen = {"reference": clean, "experiment_sha256": snapshot["experiment_sha256"],
                      "corpus_id": snapshot["corpus_id"], "map_id": snapshot["map_id"], "origin": origin,
                      "text_sha256": text_hash(passage["text"]), "passage": deepcopy(passage),
                      "preparations": [{"model": deepcopy(run.get("model", {})), "indexes": deepcopy(run.get("indexes", []))} for run in snapshot.get("runs", [])]}
            results.append(frozen)
        if sum(len(item["passage"]["text"]) for item in results) > MAX_SELECTED_CHARACTERS:
            raise WispError("inquiry_selection_limit", "Select a smaller passage set (up to 200,000 characters).", status_code=413)
        encode(results, limit=1024 * 1024)
        return results

    @staticmethod
    def _retained_passages(state):
        yield from state.get("pair", [])
        for item in state.get("notes", []) + state.get("adoptions", []):
            yield from item.get("passages", [])

    def change(self, project_id, action, payload, note_id=""):
        identifier(project_id, "project")
        required = {"expected_revision", "idempotency_key"}
        additions = {"pair": {"passages"}, "note": {"note_id", "text", "assessment", "passages", "quotes"},
                     "remove_note": set(), "adopt": {"preview_id"},
                     "capture": {"name", "text", "transformation_event_ids", "probe_ids", "comparison_ids", "lens_ids"}}
        if not isinstance(payload, dict) or action not in additions or not required <= set(payload) or set(payload) - required - additions[action]:
            raise invalid("Send the current inquiry revision, a request key and the fields for this action.")
        key = request_key(payload["idempotency_key"])
        expected = revision(payload["expected_revision"])
        _, request_sha = encode({"project_id": project_id, "action": action, "note_id": note_id, "payload": payload})
        with self.workspace._write_connection() as connection:
            self._schema(connection)
            previous = connection.execute("SELECT * FROM inquiry_requests WHERE key=?", (key,)).fetchone()
            if previous:
                if previous["request_sha256"] != request_sha:
                    raise WispError("request_conflict", "This request key already identifies a different inquiry change.", status_code=409)
                return self._decode(previous)
            current = self._get(connection, project_id)
            self.require_revision(current, expected)
            if expected >= MAX_REVISIONS:
                raise WispError("inquiry_history_limit", "This inquiry has reached 4,096 revisions. Its evidence remains readable and exportable; begin another project for further work.", status_code=413)
            result = deepcopy(current)
            timestamp = now()
            detail = {}
            if action == "pair":
                result["pair"] = self.passages(payload.get("passages"), maximum=2, minimum=0, retained=current)
                detail = {"passage_ids": [p["reference"]["passage_id"] for p in result["pair"]]}
            elif action == "note":
                text = payload.get("text")
                assessment = payload.get("assessment", "")
                if not isinstance(text, str) or not text.strip() or len(text) > 4000 or assessment not in ("", "supported", "uncertain", "unconvincing"):
                    raise invalid("Write a note of 1–4,000 characters and choose an optional reading assessment.")
                passages = self.passages(payload.get("passages"), maximum=2, retained=current)
                quotes = payload.get("quotes", [])
                if not isinstance(quotes, list) or len(quotes) > 16:
                    raise invalid("Keep at most 16 exact quotations in a note.")
                for quote in quotes:
                    if not isinstance(quote, dict) or set(quote) != {"passage_index", "start", "end", "text"}:
                        raise invalid("A quotation needs a passage index, Unicode character offsets and exact text.")
                    p, start, end = (quote[field] for field in ("passage_index", "start", "end"))
                    if any(type(v) is not int for v in (p, start, end)) or not 0 <= p < len(passages):
                        raise invalid("A quotation must identify one of this note's passages.")
                    source = passages[p]["passage"]["text"]
                    if not 0 <= start < end <= len(source) or end - start > 4000 or source[start:end] != quote["text"]:
                        raise invalid("Quotation offsets must match the exact frozen text using Unicode characters.")
                selected_id = payload.get("note_id", "")
                old = next((note for note in result["notes"] if note["note_id"] == selected_id), None)
                if selected_id and old is None:
                    raise WispError("inquiry_note_not_found", "Choose a current note before revising it.", status_code=404)
                if not old and len(result["notes"]) >= MAX_NOTES:
                    raise WispError("inquiry_note_limit", "An inquiry supports 256 current notes. Remove a note before adding another.", status_code=413)
                selected_id = selected_id or "note-" + request_sha[:32]
                note = {"note_id": selected_id, "text": text, "assessment": assessment, "passages": passages,
                        "quotes": deepcopy(quotes), "created_at": old["created_at"] if old else timestamp,
                        "updated_at": timestamp, "revision": expected + 1}
                result["notes"] = [note if n["note_id"] == selected_id else n for n in result["notes"]] if old else result["notes"] + [note]
                detail = {"note_id": selected_id, "label": "Reader observation revised" if old else "Reader observation saved"}
            elif action == "remove_note":
                if not isinstance(note_id, str) or not re.fullmatch(r"note-[0-9a-f]{32}", note_id):
                    raise invalid("Choose a saved note identifier.")
                if not any(n["note_id"] == note_id for n in result["notes"]):
                    raise WispError("inquiry_note_not_found", "This note is no longer in the current inquiry.", status_code=404)
                result["notes"] = [n for n in result["notes"] if n["note_id"] != note_id]
                detail = {"note_id": note_id, "recoverable_revision": expected, "label": "Observation removed; earlier revision retained"}
            elif action == "adopt":
                preview = self.preview(payload.get("preview_id"))
                if preview["project_id"] != project_id or preview["inquiry_revision"] != expected:
                    raise WispError("inquiry_adoption_stale", "This vocabulary preview belongs to a different project or earlier inquiry. Prepare it again.", status_code=409)
                if len(result["adoptions"]) >= MAX_ADOPTIONS:
                    raise WispError("inquiry_adoption_limit", "This inquiry supports 128 adopted wordbanks. Begin another project for further work.", status_code=413)
                bank = self.candidates.get("wordbank", preview["wordbank"]["wordbank_id"], version=preview["wordbank"]["revision"])
                if bank["snapshot_sha256"] != preview["wordbank"]["snapshot_sha256"]:
                    raise WispError("inquiry_adoption_changed", "This vocabulary no longer matches its preview.", status_code=409)
                adoption = {"adoption_id": "adoption-" + request_sha[:32], "preview_id": preview["preview_id"],
                            "wordbank_id": bank["wordbank_id"], "wordbank_revision": bank["revision"], "wordbank_sha256": bank["snapshot_sha256"],
                            "name": bank["name"], "counts": deepcopy(bank["counts"]), "retrieval_ids": bank["retrieval_ids"],
                            "passages": deepcopy(preview["passages"]), "created_at": timestamp, "revision": expected + 1}
                result["adoptions"].append(adoption)
                result["active_adoption_id"] = adoption["adoption_id"]
                detail = {"adoption_id": adoption["adoption_id"], "name": bank["name"], "label": "Vocabulary deliberately adopted"}
            else:
                if len(result["captures"]) >= MAX_CAPTURES:
                    raise WispError("inquiry_capture_limit", "An inquiry supports 128 captured compositions.", status_code=413)
                capture = self._capture(payload, project_id, connection, request_sha, timestamp)
                for kind in ("probe", "comparison", "lens"):
                    ids = {record[kind + "_id"] for saved in result["captures"] + [capture]
                           for record in saved["research"].get(kind, [])}
                    if len(ids) > 100:
                        raise WispError("inquiry_analysis_limit", "An inquiry report supports 100 distinct records of each analysis type. Begin another project for further work.", status_code=413)
                result["captures"].append(capture)
                detail = {"capture_id": capture["capture_id"], "name": capture["name"],
                          "label": "Research context captured" if capture["kind"] == "research_context" else "Composition version captured"}
            result.update(revision=expected + 1, updated_at=timestamp)
            result["events"].append({"revision": result["revision"], "action": action, "created_at": timestamp, **detail})
            # Leave room for frozen job requests and their durable result header.
            encoded, checksum = encode(result, limit=3 * 1024 * 1024)
            connection.execute("INSERT INTO inquiry_revisions VALUES(?,?,?,?)", (project_id, result["revision"], encoded, checksum))
            connection.execute("INSERT INTO inquiry_current VALUES(?,?) ON CONFLICT(project_id) DO UPDATE SET revision=excluded.revision", (project_id, result["revision"]))
            connection.execute("INSERT INTO inquiry_requests VALUES(?,?,?,?)", (key, request_sha, encoded, checksum))
            return result

    def preview(self, preview_id):
        if not isinstance(preview_id, str) or not preview_id.startswith("inquirypreview-"):
            raise invalid("Choose a completed vocabulary preview.")
        result = self.analysis.experiments.get_document(preview_id)
        if result.get("kind") != "inquiry_wordbank_preview" or result.get("preview_id") != preview_id:
            raise WispError("inquiry_preview_corrupt", "This saved vocabulary preview is invalid.", status_code=409)
        return result

    def _capture(self, payload, project_id, connection, request_sha, timestamp):
        text = payload.get("text")
        research_only = text == "" and any(payload.get(field) for field in ("probe_ids", "comparison_ids", "lens_ids")) and not payload.get("transformation_event_ids")
        if not isinstance(text, str) or (not text.strip() and not research_only) or len(text) > 20_000:
            raise invalid("Capture 1–20,000 exact characters of composed text.")
        captured = {"capture_id": "capture-" + request_sha[:32], "name": name(payload.get("name")),
                    "kind": "research_context" if research_only else "composition",
                    "text": text, "text_sha256": text_hash(text), "created_at": timestamp, "transformations": [], "research": {}}
        for field, limit in (("transformation_event_ids", 64), ("probe_ids", 16), ("comparison_ids", 16), ("lens_ids", 16)):
            values = payload.get(field, [])
            if not isinstance(values, list) or len(values) > limit or any(not isinstance(v, str) for v in values) or len(set(values)) != len(values):
                raise invalid(f"Choose up to {limit} distinct saved {field.replace('_', ' ')}.")
            if field == "transformation_event_ids":
                for event_id in values:
                    event = self.transformations.get(event_id)
                    session_id = event.get("anchors", {}).get("session_id")
                    poem_id = event.get("anchors", {}).get("poem_id")
                    if session_id:
                        owner = connection.execute("SELECT project_id FROM sessions WHERE id=?", (session_id,)).fetchone()
                        if owner is None or owner[0] != project_id:
                            raise WispError("inquiry_capture_project", "A captured transformation belongs to another project.", status_code=409)
                    if poem_id:
                        owner = connection.execute("SELECT s.project_id FROM poems p JOIN sessions s ON p.session_id=s.id WHERE p.id=?", (poem_id,)).fetchone()
                        if owner is None or owner[0] != project_id:
                            raise WispError("inquiry_capture_project", "A captured poem belongs to another project.", status_code=409)
                    captured["transformations"].append(event)
                if values and captured["transformations"][-1]["after"]["text"] != text:
                    raise invalid("The final recorded transformation must match this exact captured composition.")
                for previous, following in zip(captured["transformations"], captured["transformations"][1:]):
                    if (previous["stream_id"] != following["stream_id"] or following["revision"] != previous["revision"] + 1
                            or following.get("previous_event_id") != previous["event_id"]):
                        raise invalid("Capture consecutive transformations in their original order from one composition stream.")
            elif values:
                if self.advanced is None:
                    raise WispError("inquiry_analysis_unavailable", "Composition investigation is not available in this engine.", status_code=503)
                kind = field.removesuffix("_ids")
                captured["research"][kind] = [getattr(self.advanced, "get_" + kind)(value) for value in values]
        captured["history_scope"] = ("Recorded history begins at stream revision " + str(captured["transformations"][0]["revision"])
                                      if captured["transformations"] else "No transformation history was attached; the captured text stands on its own.")
        captured["choices"] = self._choice_trails(captured["transformations"])
        encode(captured, limit=1024 * 1024)
        return captured

    def _choice_trails(self, events):
        """Freeze readable, source-verified trails while authority is available."""
        rows, retrievals, seen = [], {}, set()
        for event in events:
            before = {p.get("occurrence"): p for p in event["before"]["segments"] if p.get("kind") == "word"}
            for word in event["after"]["segments"]:
                if word.get("kind") != "word":
                    continue
                changed = before.get(word["occurrence"], {}).get("text") != word["text"]
                if not changed and event is not events[-1]:
                    continue
                candidate = word.get("candidate", {})
                if not changed and not candidate:
                    continue
                key = (word["occurrence"], word["text"], encode(candidate)[1])
                if key in seen:
                    continue
                seen.add(key)
                row = {"event_id": event["event_id"], "occurrence": word["occurrence"], "original": word["original"],
                       "selected_text": word["text"], "choice_status": "recorded_change" if changed else "retained_choice",
                       "history_status": "unavailable" if candidate else "human_entered_or_reverted", "sources": []}
                rid = candidate.get("retrieval_id")
                if rid:
                    if rid not in retrievals:
                        try:
                            retrievals[rid] = self.transformations.retrievals.get(rid)
                        except WispError as exc:
                            if exc.code != "retrieval_unavailable":
                                raise
                            retrievals[rid] = None
                    record = retrievals[rid]
                    if record:
                        row.update(history_status="available", retrieval_id=rid, retrieval_sha256=record["snapshot_sha256"])
                        for provenance in candidate.get("provenance", []):
                            selected = next((p for p in record.get("selection", {}).get("passages", [])
                                if p["reference"]["experiment_id"] == provenance.get("experiment_id")
                                and p["reference"]["passage_id"] == provenance.get("passage_id")
                                and p["reference"].get("query_experiment_id", "") == provenance.get("query_experiment_id", "")
                                and p["reference"].get("probe_id", "") == provenance.get("probe_id", "")), None)
                            if selected:
                                row["sources"].append({"passage": deepcopy(selected["passage"]), "reference": deepcopy(selected["reference"]),
                                    "origin": deepcopy(selected["origin"]), "text_sha256": selected["text_sha256"], "occurrence": deepcopy(provenance)})
                                continue
                            book = next((b for b in record.get("books", []) if b["book_id"] == provenance.get("book_id")), None)
                            match = next((p for p in book.get("matches", []) if p.get("chunk_id", p.get("paragraph_id")) == provenance.get("chunk_id", provenance.get("paragraph_id"))), None) if book else None
                            if match is None:
                                continue
                            origin = {"kind": "query", "label": "Selected from a saved vocabulary search", "query": {"text": record.get("input_probe") or record.get("probe", "")},
                                      "models": [deepcopy(record.get("model", {}))]}
                            if record.get("retrieval_mode") == "passage_selection":
                                origin = {"kind": "unavailable", "label": "Original passage-selection details unavailable"}
                            for field in ("score", "rank"):
                                if field in match:
                                    origin[field] = match[field]
                            row["sources"].append({"passage": {**deepcopy(match), "title": book.get("title", "Source")},
                                "origin": origin, "text_sha256": text_hash(match.get("text", "")), "occurrence": deepcopy(provenance)})
                rows.append(row)
        return rows
