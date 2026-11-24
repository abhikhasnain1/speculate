"""Explicit passage vocabulary preparation and coherent, readable inquiry export."""
from __future__ import annotations

from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import tempfile
import zipfile

from .candidate_store import encode, name, request_key
from .errors import WispError
from .storage import resolves_to_itself
from .experiments import canonical, digest
from .inquiry_store import invalid


class InquiryWorkflows:
    def __init__(self, state, retrievals, engine):
        self.state, self.retrievals, self.engine = state, retrievals, engine
        self.documents = state.analysis.experiments

    def preparation_request(self, project_id, payload):
        if not isinstance(payload, dict) or set(payload) != {"name", "passages", "expected_revision", "request_id"}:
            raise invalid("Name the vocabulary, choose passages and send the current inquiry revision and request ID.")
        request_key(payload["request_id"])
        current = self.state.get(project_id)
        self.state.require_revision(current, payload["expected_revision"])
        return {"project_id": project_id, "inquiry_revision": current["revision"], "inquiry_sha256": digest(current),
                "name": name(payload["name"]), "passages": self.state.passages(payload["passages"], retained=current),
                "request_id": payload["request_id"]}

    def prepare(self, payload, check=lambda: None, progress=lambda *_: None):
        check()
        extractor = self.engine.pos_extractor
        identity = str(getattr(extractor, "model_name", "unavailable"))
        if callable(getattr(extractor, "sentence_model_identity", None)):
            identity = extractor.sentence_model_identity()
        preview_id = "inquirypreview-" + digest({"kind": "inquiry_vocabulary_v1", "project_id": payload["project_id"],
            "inquiry_revision": payload["inquiry_revision"], "inquiry_sha256": payload["inquiry_sha256"],
            "name": payload["name"], "passages": payload["passages"], "extraction_model": identity})
        try:
            return {"preview": self.state.preview(preview_id)}
        except WispError as exc:
            if exc.code != "experiment_not_found":
                raise
        matches, books, origins, source_details = [], {}, {}, {}
        for item in payload["passages"]:
            check()
            passage, reference = item["passage"], item["reference"]
            match = {"book_id": passage["book_id"], "paragraph_id": passage["paragraph_id"],
                     "chunk_id": passage.get("chunk_id", passage["paragraph_id"]), "section_id": passage["section_id"],
                     "section_label": passage.get("section_label", ""), "text": passage["text"],
                     "source": deepcopy(passage.get("source", {})), "passage_id": reference["passage_id"],
                     "experiment_id": reference["experiment_id"], "query_experiment_id": reference["query_experiment_id"],
                     "probe_id": reference.get("probe_id", ""),
                     "origin": item["origin"]["kind"]}
            # The extraction order is source selection order. Similarities from
            # separate queries/models must not become a cross-model ranking.
            matches.append(match)
            origins[(match["experiment_id"], match["passage_id"], match["query_experiment_id"], match["probe_id"])] = item["origin"]
            source_details[(match["experiment_id"], match["passage_id"])] = {
                "book_title": passage.get("title", "Source"), "section_label": passage.get("section_label", ""),
                "source": deepcopy(passage.get("source", {}))}
            book = books.setdefault(passage["book_id"], {"book_id": passage["book_id"], "title": passage.get("title", "Source"), "matches": []})
            book["matches"].append(deepcopy(match))
        progress("preparing observed source words", 0, len(matches))
        candidates = extractor.candidates(matches)
        for group in candidates.values():
            for candidate in group:
                for source in candidate.get("provenance", []):
                    source.update(deepcopy(source_details.get((source.get("experiment_id"), source.get("passage_id")), {})))
                    origin = origins.get((source.get("experiment_id"), source.get("passage_id"), source.get("query_experiment_id"), source.get("probe_id", "")))
                    if origin and origin["kind"] == "query":
                        source.update(query_score=origin["score"], query_rank=origin["rank"])
        check()
        if not any(candidates.values()):
            raise WispError("inquiry_empty_vocabulary", "These passages have no supported observed replacement words. Choose another passage set.", status_code=422)
        progress("saving vocabulary preview", len(matches), len(matches))
        retrieval = self.retrievals.record({"retrieval_mode": "passage_selection", "candidates_by_pos": candidates,
            "books": list(books.values()), "selection": {"preview_id": preview_id, "project_id": payload["project_id"],
                "inquiry_revision": payload["inquiry_revision"], "passages": deepcopy(payload["passages"]),
                "meaning": "Words observed in deliberately selected passages. Browsing has no query or similarity score."}},
            input_probe="", indexes=[], extraction_model=identity, selection_id=preview_id)
        check()
        bank = self.state.candidates.save_wordbank(self.retrievals, {"name": payload["name"], "retrieval_ids": [retrieval["retrieval_id"]],
            "metadata": {"origin": "inquiry_passages", "preview_id": preview_id, "project_id": payload["project_id"],
                         "inquiry_revision": payload["inquiry_revision"], "selection_count": len(matches)}, "idempotency_key": preview_id})
        preview = {"preview_id": preview_id, "kind": "inquiry_wordbank_preview", "version": 1,
                   "project_id": payload["project_id"], "inquiry_revision": payload["inquiry_revision"],
                   "inquiry_sha256": payload["inquiry_sha256"], "wordbank": bank, "passages": deepcopy(payload["passages"]),
                   "extraction_model": identity, "mode": "replace", "meaning": "Adopting this vocabulary replaces the active pool and preserves every accepted word."}
        encode(preview, limit=2 * 1024 * 1024)
        check()
        self.documents.put_document(preview_id, preview)
        return {"preview": preview}

    @staticmethod
    def _source_label(item):
        passage = item["passage"]
        location = passage.get("section_label") or "Passage"
        source = passage.get("source", {})
        if type(source.get("page_index")) is int:
            page = "PDF page " + str(source["page_index"] + 1)
            if page not in location:
                location += " · " + page
            if source.get("page_label"):
                location += " · printed label " + str(source["page_label"])
        elif source.get("line_start") is not None:
            location += " · line " + str(source["line_start"])
        return f"{passage.get('title', 'Source')} — {location}"

    @staticmethod
    def _origin_description(origin):
        label = origin["label"]
        if origin["kind"] == "query":
            label += ': “' + origin.get("query", {}).get("text", "") + '”'
            if "score" in origin:
                label += f"; recorded similarity {origin['score']:.6g}"
            if "rank" in origin:
                label += f"; rank {origin['rank']}"
            models = [m.get("name") or m.get("identity", "") for m in origin.get("models", []) if isinstance(m, dict)]
            if any(models):
                label += "; model " + ", ".join(filter(None, models))
        return label

    def _research_description(self, kind, record):
        lines = []
        encoder = record.get("encoder", {})
        config = record.get("configuration", {})
        model_label = encoder.get("name") or encoder.get("identity", "Recorded embedding model")
        if kind == "probe":
            lines += [f"Captured-writing search: {record['version_label']} ({record['input_role'].replace('_', ' ')})", "", record["text"], "",
                f"Encoded as a query using {model_label}. Showing the top {config.get('top_k', '?')} associations ({config.get('retrieval_mode', 'recorded scope')}). Nothing was truncated.", ""]
            for result in record.get("results", []):
                lines += [f"{self._source_label({'passage': result})}: similarity {result['score']:.6g}, rank {result['rank']}"]
        elif kind == "comparison":
            lines += ["Comparison of captured versions", ""]
            for role in ("before", "after"):
                version = record[role]
                lines += [f"{role.capitalize()}: {version['version_label']} ({version['input_role'].replace('_', ' ')})", "", version["text"], ""]
            counts = record["counts"]
            lines += [f"Associations retained: {counts['retained']}; gained: {counts['gained']}; lost: {counts['lost']}.",
                      f"Both versions use {model_label}, the same frozen corpus, and the same top {config.get('top_k', '?')} result cutoff ({config.get('retrieval_mode', 'recorded scope')}).", ""]
            for category in ("retained", "gained", "lost"):
                for result in record[category]:
                    lines += [f"{category.capitalize()}: {self._source_label({'passage': result})}; recorded similarity {result['before_score']:.6g} → {result['after_score']:.6g}"]
        else:
            lines += ["Concept lens: " + record["name"], "",
                      "Each coordinate is similarity to the positive phrase minus similarity to the negative phrase, using " + model_label + ".", ""]
            for index, axis in enumerate(record["axes"]):
                bounds = record["ranges"][index]
                lines += [f"{'XYZ'[index]}: “{axis['negative']}” → “{axis['positive']}”; recorded range {bounds['min']:.6g} to {bounds['max']:.6g}."]
            lines += ["No display stretching or orthogonalization is applied. Retrieval still uses the original embedding space.", ""]
            lines += [warning["message"] for warning in record.get("warnings", [])]
        lines += ["", record.get("explanation", ""), ""]
        return lines

    def _report_sources(self, state):
        yield from self.state._retained_passages(state)
        for capture in state["captures"]:
            for choice in capture.get("choices", []):
                yield from choice["sources"]

    def report(self, frozen, *, include_source_text=False):
        state = deepcopy(frozen)
        steps, lines = [], ["# Inquiry report", "", f"Project: {state['project_id']}", f"Captured inquiry revision: {state['revision']}", "",
            "This report records choices and observations. It does not infer authorial intent, literary quality or a causal explanation from model similarity.", ""]
        lines += ["## Paired reading", ""]
        for item in state["pair"]:
            lines += [self._source_label(item), self._origin_description(item["origin"]), ""]
        lines += ["## Reader observations", ""]
        for note in state["notes"]:
            lines += [note["text"], ""]
            if note["assessment"]:
                lines += ["Reader assessment: " + note["assessment"], ""]
            for quote in note["quotes"]:
                lines += ["> " + quote["text"].replace("\n", "\n> "), ""]
            lines += ["Sources: " + "; ".join(self._source_label(p) for p in note["passages"]), ""]
        lines += ["## Deliberately adopted vocabulary", ""]
        for adopted in state["adoptions"]:
            lines += [f"{adopted['name']} — {sum(adopted['counts'].values())} observed candidate forms", ""]
            for item in adopted["passages"]:
                lines += [self._source_label(item) + ": " + self._origin_description(item["origin"]), ""]
        lines += ["## Captured compositions, accepted choices and investigations", ""]
        for capture in state["captures"]:
            lines += [capture["name"], "", capture["text"], "", capture.get("history_scope", ""), ""]
            for choice in capture.get("choices", []):
                lines += [f"Word {choice['occurrence'] + 1}: {choice['original']} → {choice['selected_text']}", ""]
                if choice["choice_status"] == "retained_choice":
                    lines += ["This sourced choice was already present in the captured version; these attached events do not establish when it was accepted.", ""]
                if choice["sources"]:
                    for source in choice["sources"]:
                        lines += [self._source_label(source), self._origin_description(source["origin"]), ""]
                else:
                    lines += ["Source history unavailable or human-entered; no source or search connection is inferred.", ""]
            for kind, records in capture["research"].items():
                for record in records:
                    lines += self._research_description(kind, record)
        lines += ["## Recorded path", ""]
        for event in state["events"]:
            label = event.get("label", "Paired passages selected" if event["action"] == "pair" else event["action"])
            step = {**deepcopy(event), "label": label}
            steps.append(step)
            lines += [f"Revision {event['revision']}: {label}"]
        seen = set()
        if include_source_text:
            lines += ["", "## Intentionally included source passages", ""]
        for item in self._report_sources(state):
            key = (item.get("reference", {}).get("experiment_id", ""), item["text_sha256"])
            if include_source_text and key not in seen:
                lines += [self._source_label(item), "", item["passage"]["text"], ""]
                seen.add(key)
            elif not include_source_text:
                item["passage"].pop("text", None)
        if not include_source_text:
            self._remove_excerpts(state)
        return {"title": "Inquiry report", "project_id": state["project_id"], "revision": state["revision"],
                "inquiry_sha256": digest(frozen), "source_text_included": include_source_text,
                "summary": f"{len(state['notes'])} observations · {len(state['adoptions'])} adopted vocabularies · {len(state['captures'])} captured versions and investigations",
                "steps": steps, "markdown": "\n".join(lines), "inquiry": state,
                "source_policy": "Exact user-chosen quotations and compositions are included. Full selected passages are included only when requested. Original source files and unselected corpus passages are never included."}

    def export_request(self, project_id, payload):
        if not isinstance(payload, dict) or set(payload) != {"expected_revision", "request_id", "include_source_text"} or type(payload.get("include_source_text")) is not bool:
            raise invalid("Choose whether selected source text is included, with the current inquiry revision and request ID.")
        request_key(payload["request_id"])
        current = self.state.get(project_id)
        self.state.require_revision(current, payload["expected_revision"])
        return {"inquiry": current, "include_source_text": payload["include_source_text"], "request_id": payload["request_id"]}

    def export(self, payload, check=lambda: None, progress=lambda *_: None):
        frozen = payload["inquiry"]
        include_text = payload["include_source_text"]
        identifier = "inquiryexport-" + digest({"format": "inquiry_bundle_v1", "inquiry": frozen, "include_source_text": include_text})
        try:
            receipt = self.documents.get_document(identifier)
        except WispError as exc:
            if exc.code != "experiment_not_found":
                raise
        else:
            self.export_artifact(identifier)
            return {"export": receipt}
        report = self.report(frozen, include_source_text=include_text)
        members = {"report.md": report["markdown"].encode("utf-8"), "inquiry.json": canonical(report["inquiry"])}
        # Include exact numerical definitions only for deliberately captured
        # analysis records. This does not silently bundle the source corpus.
        ids = {"probe_ids": [], "comparison_ids": [], "lens_ids": []}
        for capture in frozen["captures"]:
            for kind, records in capture["research"].items():
                ids[kind + "_ids"].extend(record[kind + "_id"] for record in records)
        if any(ids.values()):
            documents = self.state.advanced.export_records(**{key: list(dict.fromkeys(value)) for key, value in ids.items()})
            if not include_text:
                self._remove_excerpts(documents)
                for entry in documents.values():
                    entry["original_document_sha256"] = entry["sha256"]
                    entry["sha256"] = digest(entry["record"])
                    entry["source_excerpts_omitted"] = True
            members["recorded_analysis.json"] = canonical(documents)
        for index, adoption in enumerate(frozen["adoptions"]):
            check()
            bank = self.state.candidates.get("wordbank", adoption["wordbank_id"], version=adoption["wordbank_revision"])
            if bank["snapshot_sha256"] != adoption["wordbank_sha256"]:
                raise WispError("inquiry_wordbank_changed", "An adopted vocabulary no longer matches its recorded identity.", status_code=409)
            members[f"vocabulary/{index + 1}.json"] = canonical(bank)
        manifest = {"format": "wisp_inquiry_report", "version": 1, "project_id": frozen["project_id"], "revision": frozen["revision"],
                    "inquiry_sha256": digest(frozen), "source_text_included": include_text, "original_source_files_included": False,
                    "source_policy": report["source_policy"], "files": {key: {"sha256": hashlib.sha256(raw).hexdigest(), "size_bytes": len(raw)} for key, raw in members.items()}}
        members["manifest.json"] = canonical(manifest)
        root = self.documents.root / "exports"
        self.documents._path(identifier)
        if root.is_symlink() or not resolves_to_itself(root):
            raise WispError("unsafe_export_path", "Inquiry exports must remain in private managed storage.", status_code=409)
        root.mkdir(parents=True, exist_ok=True)
        target = root / (identifier + ".zip")
        if target.is_symlink():
            raise WispError("unsafe_export_path", "The export must be a regular managed file.", status_code=409)
        descriptor, temporary = tempfile.mkstemp(prefix=".inquiry-", suffix=".partial", dir=root)
        os.close(descriptor)
        try:
            with zipfile.ZipFile(temporary, "w", compression=zipfile.ZIP_DEFLATED) as bundle:
                for index, (filename, raw) in enumerate(sorted(members.items())):
                    check()
                    info = zipfile.ZipInfo(filename, date_time=(1980, 1, 1, 0, 0, 0))
                    info.compress_type = zipfile.ZIP_DEFLATED
                    bundle.writestr(info, raw)
                    progress("writing inquiry report", index + 1, len(members))
            check()
            with open(temporary, "r+b") as stream:
                os.fsync(stream.fileno())
            checksum = self._sha(Path(temporary))
            try:
                os.link(temporary, target)
            except FileExistsError:
                if target.is_symlink() or self._sha(target) != checksum:
                    raise WispError("inquiry_export_changed", "An existing report differs from this captured inquiry.", status_code=409)
            receipt = {"export_id": identifier, "project_id": frozen["project_id"], "revision": frozen["revision"],
                       "inquiry_sha256": digest(frozen), "source_text_included": include_text,
                       "artifact": {"file_name": target.name, "sha256": checksum, "size_bytes": target.stat().st_size, "media_type": "application/zip"}}
            self.documents.put_document(identifier, receipt)
            return {"export": receipt}
        finally:
            Path(temporary).unlink(missing_ok=True)

    @classmethod
    def _remove_excerpts(cls, value):
        if isinstance(value, dict):
            for key in ("preview", "excerpt"):
                value.pop(key, None)
            for child in value.values():
                cls._remove_excerpts(child)
        elif isinstance(value, list):
            for child in value:
                cls._remove_excerpts(child)

    @staticmethod
    def _sha(path):
        sha = hashlib.sha256()
        with path.open("rb") as stream:
            for block in iter(lambda: stream.read(1024 * 1024), b""):
                sha.update(block)
        return sha.hexdigest()

    def export_artifact(self, export_id):
        if not isinstance(export_id, str) or not export_id.startswith("inquiryexport-"):
            raise invalid("Choose a completed inquiry export.")
        receipt = self.documents.get_document(export_id)
        path = self.documents.root / "exports" / (export_id + ".zip")
        if path.is_symlink() or path.parent.is_symlink() or not resolves_to_itself(path) or not path.is_file():
            raise WispError("inquiry_export_unavailable", "This inquiry export is unavailable.", status_code=409)
        if path.stat().st_size != receipt["artifact"]["size_bytes"] or self._sha(path) != receipt["artifact"]["sha256"]:
            raise WispError("inquiry_export_changed", "This inquiry export no longer matches its saved checksum.", status_code=409)
        return path
