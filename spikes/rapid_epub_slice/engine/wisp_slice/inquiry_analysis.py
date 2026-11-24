"""Immutable composition probes and explicit concept lenses on a frozen corpus.

Only Python retains numerical evidence. A lens never changes retrieval, the
original PCA, or a source identity; its unscaled axes are literal cosine
differences, not orthogonal components or claims about literary meaning.
"""
from __future__ import annotations

from copy import deepcopy
import hashlib

import numpy as np

from .analysis import stable_ranks
from .embeddings import normalized_model_space, validate_and_normalize
from .errors import WispError
from .experiments import MAX_PUBLIC_BYTES, canonical, digest
from .exploration import ExplorationEngine, PAGE_LIMIT, PROJECT_BATCH, project_vectors

MAX_PROBE_CHARACTERS = 8192
MAX_POLE_CHARACTERS = 500
MAX_EXPORT_EVIDENCE_BYTES = 128 * 1024 * 1024
FORMULA = "cosine(passage, positive) - cosine(passage, negative)"


def invalid(message, code="invalid_inquiry_analysis", status=422):
    return WispError(code, message, status_code=status)


def _text(value, limit, label):
    if not isinstance(value, str) or not value.strip():
        raise invalid(f"{label} must contain text.")
    if len(value) > limit:
        raise invalid(f"{label} supports up to {limit:,} characters. Select a shorter passage; nothing was truncated.", "inquiry_text_too_long", 413)
    return value


def validate_probe_request(request):
    if not isinstance(request, dict) or set(request) - {"text", "version_label", "input_role", "top_k", "retrieval_mode", "request_id"}:
        raise invalid("Capture text, a version name, its role, and retrieval settings.")
    text = _text(request.get("text"), MAX_PROBE_CHARACTERS, "Captured text")
    label = _text(request.get("version_label", "Captured version"), 160, "Version name")
    role = request.get("input_role", "selected_text")
    k, scope = request.get("top_k", 12), request.get("retrieval_mode", "combined")
    if role not in ("selected_text", "draft") or type(k) is not int or not 1 <= k <= 50 or scope not in ("combined", "per_book"):
        raise invalid("Choose selected text or a draft, 1–50 results, and combined or per-book retrieval.")
    return {"text": text, "version_label": label, "input_role": role,
            "configuration": {"top_k": k, "retrieval_mode": scope, "metric": "cosine"}}


def validate_lens_request(request):
    if not isinstance(request, dict) or set(request) - {"name", "axes", "request_id"}:
        raise invalid("A concept lens accepts a name and one to three phrase contrasts.")
    name = _text(request.get("name", "Concept lens"), 160, "Lens name")
    axes = request.get("axes")
    if not isinstance(axes, list) or not 1 <= len(axes) <= 3:
        raise invalid("Choose one, two, or three phrase contrasts.")
    cleaned = []
    for axis in axes:
        if not isinstance(axis, dict) or set(axis) - {"negative", "positive", "label"}:
            raise invalid("Each axis needs a negative phrase and a positive phrase.")
        negative = _text(axis.get("negative"), MAX_POLE_CHARACTERS, "Negative phrase")
        positive = _text(axis.get("positive"), MAX_POLE_CHARACTERS, "Positive phrase")
        label = _text(axis.get("label") or f"{negative} → {positive}", 1024, "Axis label")
        cleaned.append({"negative": negative, "positive": positive, "label": label})
    return {"name": name, "axes": cleaned}


def lens_coordinates(vectors, negative, positive):
    """Normalize each nonzero input and preserve literal, unscaled contrasts."""
    rows = np.asarray(vectors, dtype=np.float64)
    neg, pos = np.asarray(negative, dtype=np.float64), np.asarray(positive, dtype=np.float64)
    if (rows.ndim != 2 or rows.shape[1] == 0 or neg.ndim != 2 or pos.shape != neg.shape or not 1 <= len(neg) <= 3
            or rows.shape[1] != neg.shape[1] or not all(np.isfinite(x).all() for x in (rows, neg, pos))):
        raise invalid("Lens vectors must be finite, aligned, and have one to three contrasts.")
    scales = [np.max(np.abs(x), axis=1) for x in (rows, neg, pos)]
    if any(np.any(scale == 0) for scale in scales):
        raise invalid("A zero vector has no cosine coordinate.", "undefined_lens_coordinate")
    # Scaling first makes cosine directions safe for very small or large valid
    # arithmetic coefficients, without changing the mathematical coordinate.
    scaled = [x / scale[:, None] for x, scale in zip((rows, neg, pos), scales)]
    rows, neg, pos = [x / np.linalg.norm(x, axis=1)[:, None] for x in scaled]
    result = np.zeros((len(rows), 3), dtype=np.float64)
    result[:, :len(neg)] = np.clip(rows @ pos.T, -1, 1) - np.clip(rows @ neg.T, -1, 1)
    return result


class InquiryAnalysis:
    def __init__(self, analysis):
        self.analysis, self.documents = analysis, analysis.experiments
        self.explore = ExplorationEngine(analysis)

    @staticmethod
    def _public(record):
        result = {k: deepcopy(v) for k, v in record.items() if k not in ("evidence", "coordinates", "passage_ids")}
        if len(canonical(result)) > MAX_PUBLIC_BYTES:
            raise invalid("The completed record exceeds the response limit.", "analysis_payload_limit", 413)
        return result

    def _context(self, experiment_id):
        experiment = self.explore._read(experiment_id)
        run = experiment["evidence"]["runs"][0]
        model = normalized_model_space(run["model"])
        config = model.get("configuration", {})
        if (config.get("truncate") is not False or config.get("normalization") != "l2"
                or not isinstance(config.get("query_prefix"), str) or not isinstance(config.get("document_prefix"), str)):
            raise invalid("This corpus needs a declared, non-truncating compatible query encoder.", "inquiry_encoder_unavailable", 409)
        return experiment, run, model

    @staticmethod
    def _binding(experiment, model):
        return {"experiment_id": experiment["experiment_id"], "experiment_sha256": digest(experiment),
                "map_id": experiment["map_id"], "corpus_id": experiment["corpus_id"], "encoder": model,
                "encoder_role": "query", "version": 1, "completed": True}

    def fingerprint(self, experiment_id):
        experiment, _, model = self._context(experiment_id)
        return self._binding(experiment, model)

    def _verify_indexes(self, run, check):
        for index in run["indexes"]:
            check()
            if self.analysis.store.artifact_checksums(index["book_id"]) != index["artifact_sha256"]:
                raise invalid("The indexed corpus changed during analysis. Reopen its prepared map.", "analysis_index_changed", 409)

    def _query_vector(self, model, text, check):
        # Same cache as ordinary query operands; exact whitespace is significant.
        key = "contextvector-" + digest({"kind": "query_operand_v1", "role": "query", "model": model, "text": text})
        try:
            cached = self.documents.get_document(key)
        except WispError as exc:
            if exc.code != "experiment_not_found":
                raise
        else:
            if cached.get("kind") != "query_operand_v1" or cached.get("text") != text or cached.get("model") != model:
                raise invalid("The cached query belongs to a different encoder or text.", "query_cache_changed", 409)
            return validate_and_normalize([cached["vector"]], expected_rows=1, expected_dimension=model["dimension"])[0]
        check()
        provider = self.analysis._provider(model)
        if self.analysis.engine.provider_configuration(provider) != model["configuration"]:
            raise invalid("The query encoder preparation differs from this corpus.", "model_identity_changed", 409)
        row = validate_and_normalize([provider.embed_query(text)], expected_rows=1, expected_dimension=model["dimension"])[0]
        if (str(provider.model_identity()) != model["identity"]
                or self.analysis.engine.provider_configuration(provider) != model["configuration"]):
            raise invalid("The query encoder changed while analyzing the captured text.", "model_identity_changed", 409)
        check()
        self.documents.put_document(key, {"kind": "query_operand_v1", "model": model, "text": text, "vector": row.tolist()})
        return row

    def _get(self, kind, identifier):
        if not isinstance(identifier, str) or not identifier.startswith(kind + "-"):
            raise invalid(f"Choose a completed {kind} record.")
        record = self.documents.get_document(identifier)
        if record.get("kind") != kind or record.get("version") != 1 or record.get("completed") is not True:
            raise invalid("This record requires a compatible completed analysis.", "inquiry_record_version", 409)
        experiment, _, model = self._context(record["experiment_id"])
        if any(record.get(k) != v for k, v in self._binding(experiment, model).items()):
            raise invalid("This record no longer matches its frozen exploration.", "inquiry_record_mismatch", 409)
        return record

    def get_probe(self, probe_id):
        return self._public(self._get("probe", probe_id))

    def get_lens(self, lens_id):
        return self._public(self._get("lens", lens_id))

    def get_comparison(self, comparison_id):
        return self._public(self._get("comparison", comparison_id))

    def _compatible(self, record, experiment, model):
        if record["map_id"] != experiment["map_id"] or record["corpus_id"] != experiment["corpus_id"] or record["encoder"] != model:
            raise invalid("Choose records from the same frozen corpus, model, and map.", "inquiry_space_mismatch", 409)

    def validate_record_for_experiment(self, kind, identifier, experiment_id):
        record = self._get(kind, identifier)
        experiment, _, model = self._context(experiment_id)
        self._compatible(record, experiment, model)
        return self._public(record)

    def create_probe(self, experiment_id, request, *, check=lambda: None, progress=lambda *_: None):
        captured = validate_probe_request(deepcopy(request))
        experiment, run, model = self._context(experiment_id)
        binding = self._binding(experiment, model)
        identifier = "probe-" + digest({"binding": binding, "captured": captured})
        try:
            return self.get_probe(identifier)
        except WispError as exc:
            if exc.code != "experiment_not_found":
                raise
        progress("encoding captured text", 0, 1)
        vector = self._query_vector(model, captured["text"], check).astype(np.float64)
        vector /= np.linalg.norm(vector)
        matrix = self.analysis._frozen_run_vectors(run, check)
        scores = np.empty(len(matrix), dtype=np.float64)
        for start in range(0, len(matrix), PROJECT_BATCH):
            check()
            scores[start:start + PROJECT_BATCH] = np.clip(matrix[start:start + PROJECT_BATCH] @ vector, -1, 1)
            progress("scoring captured text against the corpus", min(start + PROJECT_BATCH, len(matrix)), len(matrix))
        ranks = stable_ranks(scores[None, :], [p["book_id"] for p in run["passages"]], captured["configuration"]["retrieval_mode"])[0]
        results = []
        for index in np.argsort(-scores, kind="stable"):
            if ranks[index] <= captured["configuration"]["top_k"]:
                p = run["passages"][index]
                results.append({k: p[k] for k in ("passage_id", "book_id", "source_id")} | {
                    "title": str(p["title"])[:512], "section_label": str(p["section_label"])[:256],
                    "preview": p["text"][:240], "score": float(scores[index]), "rank": int(ranks[index])})
        record = {**binding, **captured, "probe_id": identifier, "kind": "probe",
                  "text_sha256": hashlib.sha256(captured["text"].encode("utf-8")).hexdigest(),
                  "text_characters": len(captured["text"]), "text_was_truncated": False,
                  "passage_count": len(matrix), "results": results,
                  "markers": {"search": project_vectors(vector[None, :], self.explore._projection(experiment))[0].tolist(),
                              "label": "Captured text marker; this is not a source passage."},
                  "explanation": "These passages are close to this exact text in the saved embedding model. Scores describe source associations, not writing quality.",
                  "evidence": {"search_vector": vector.tolist(), "scores": scores.tolist(), "ranks": ranks.tolist()}}
        self._verify_indexes(run, check)
        self.documents.put_document(identifier, record)
        self._verify_indexes(run, check)
        return self._public(record)

    def compare(self, experiment_id, request):
        if not isinstance(request, dict) or set(request) != {"before_probe_id", "after_probe_id"}:
            raise invalid("Choose two completed captured versions to compare.")
        experiment, run, model = self._context(experiment_id)
        before, after = [self._get("probe", request[k]) for k in ("before_probe_id", "after_probe_id")]
        for record in (before, after):
            self._compatible(record, experiment, model)
        if before["configuration"] != after["configuration"]:
            raise invalid("Compare versions using the same result count and retrieval scope.", "inquiry_configuration_mismatch", 409)
        binding = self._binding(experiment, model)
        identifier = "comparison-" + digest({"binding": binding, "before": before["probe_id"], "after": after["probe_id"]})
        left, right = [{p["passage_id"]: p for p in probe["results"]} for probe in (before, after)]
        positions = {p["passage_id"]: i for i, p in enumerate(run["passages"])}
        retained, gained, lost = [], [], []
        for pid in dict.fromkeys([*left, *right]):
            item = deepcopy(right.get(pid, left.get(pid)))
            index = positions[pid]
            item.update(before_score=before["evidence"]["scores"][index], after_score=after["evidence"]["scores"][index],
                        before_rank=before["evidence"]["ranks"][index], after_rank=after["evidence"]["ranks"][index],
                        before_selected=pid in left, after_selected=pid in right)
            (retained if pid in left and pid in right else gained if pid in right else lost).append(item)
        record = {**binding, "comparison_id": identifier, "kind": "comparison", "configuration": before["configuration"],
                  "before": {k: before[k] for k in ("probe_id", "text", "text_sha256", "input_role", "version_label")},
                  "after": {k: after[k] for k in ("probe_id", "text", "text_sha256", "input_role", "version_label")},
                  "retained": retained, "gained": gained, "lost": lost,
                  "markers": {"before": before["markers"]["search"], "after": after["markers"]["search"]},
                  "counts": {"retained": len(retained), "gained": len(gained), "lost": len(lost)},
                  "explanation": "Retained passages appear in both result sets; gained appear only after; lost appear only before. Changes reflect the entire captured texts and the chosen result cutoff, not a controlled word experiment or a writing-quality grade."}
        self.documents.put_document(identifier, record)
        return self._public(record)

    def create_lens(self, experiment_id, request, *, check=lambda: None, progress=lambda *_: None):
        settings = validate_lens_request(deepcopy(request))
        experiment, run, model = self._context(experiment_id)
        binding = self._binding(experiment, model)
        identifier = "lens-" + digest({"binding": binding, "settings": settings, "formula_version": 1})
        try:
            return self.get_lens(identifier)
        except WispError as exc:
            if exc.code != "experiment_not_found":
                raise
        negative, positive = [], []
        for index, axis in enumerate(settings["axes"]):
            progress("encoding concept phrases", index, len(settings["axes"]))
            negative.append(self._query_vector(model, axis["negative"], check))
            positive.append(self._query_vector(model, axis["positive"], check))
        negative, positive = np.asarray(negative, dtype=float), np.asarray(positive, dtype=float)
        negative /= np.linalg.norm(negative, axis=1)[:, None]
        positive /= np.linalg.norm(positive, axis=1)[:, None]
        matrix = self.analysis._frozen_run_vectors(run, check)
        coordinates = np.zeros((len(matrix), 3), dtype=float)
        for start in range(0, len(matrix), PROJECT_BATCH):
            check()
            coordinates[start:start + PROJECT_BATCH] = lens_coordinates(matrix[start:start + PROJECT_BATCH], negative, positive)
            progress("projecting every passage through the lens", min(start + PROJECT_BATCH, len(matrix)), len(matrix))
        warnings, ranges = [], []
        directions = positive - negative
        for index, axis in enumerate(settings["axes"]):
            similarity = float(np.clip(negative[index] @ positive[index], -1, 1))
            low, high = float(coordinates[:, index].min()), float(coordinates[:, index].max())
            ranges.append({"min": low, "max": high})
            axis["pole_cosine"] = similarity
            if similarity >= 1 - 1e-7:
                warnings.append({"code": "identical_poles", "axis": index, "message": f"Axis {index + 1} has identical encoded poles; it contributes no meaningful separation."})
            elif similarity >= .98:
                warnings.append({"code": "near_identical_poles", "axis": index, "message": f"Axis {index + 1} has very similar poles; differences may be weak."})
            if high - low < .05:
                warnings.append({"code": "weak_range", "axis": index, "message": f"Axis {index + 1} separates this corpus by less than 0.05 cosine units. The range is retained without stretching it."})
            for earlier in range(index):
                denominator = float(np.linalg.norm(directions[index]) * np.linalg.norm(directions[earlier]))
                if denominator > 1e-12:
                    correlation = float(np.clip(directions[index] @ directions[earlier] / denominator, -1, 1))
                    if abs(correlation) >= .9:
                        warnings.append({"code": "correlated_axes", "axis": index, "other_axis": earlier,
                                         "direction_cosine": correlation, "message": f"Axes {earlier + 1} and {index + 1} measure strongly related contrasts. They remain unchanged."})
        record = {**binding, **settings, "lens_id": identifier, "projection_id": identifier, "base_map_id": experiment["map_id"],
                  "kind": "lens", "axis_count": len(negative), "formula": FORMULA, "formula_version": 1,
                  "display_scaling": "none", "orthogonalized": False, "unused_axes": "zero_padded",
                  "point_count": len(matrix), "display_coverage": "complete", "ranges": ranges, "warnings": warnings,
                  "coordinates": coordinates.tolist(), "passage_ids": [p["passage_id"] for p in run["passages"]],
                  "explanation": "Positive values are closer to the positive phrase; negative values are closer to the negative phrase. These user-chosen contrasts are interpretations, not objective categories. Search ranking still uses the original embedding space.",
                  "evidence": {"negative_vectors": negative.tolist(), "positive_vectors": positive.tolist()}}
        self._verify_indexes(run, check)
        self.documents.put_document(identifier, record)
        self._verify_indexes(run, check)
        return self._public(record)

    def lens_points(self, experiment_id, lens_id, *, offset=0, limit=PAGE_LIMIT):
        lens = self._get("lens", lens_id)
        experiment, _, model = self._context(experiment_id)
        self._compatible(lens, experiment, model)
        page = self.explore.map_points(experiment_id, offset=offset, limit=limit)
        for index, point in enumerate(page["points"], offset):
            if point["passage_id"] != lens["passage_ids"][index]:
                raise invalid("The lens row order does not match its corpus.", "inquiry_record_mismatch", 409)
            point["coordinates"] = deepcopy(lens["coordinates"][index])
            point["axis_values"] = deepcopy(lens["coordinates"][index][:lens["axis_count"]])
        page.update(lens_id=lens_id, projection_id=lens_id, display_scaling="none")
        # Extra axis values must respect the same wire limit as base-map pages.
        size, bounded = len(canonical({**page, "points": []})), []
        for point in page["points"]:
            size += len(canonical(point)) + 1
            if size > MAX_PUBLIC_BYTES - 128:
                if not bounded:
                    raise invalid("This point exceeds the map response limit.", "analysis_payload_limit", 413)
                break
            bounded.append(point)
        page["points"] = bounded
        end = offset + len(bounded)
        page["next_offset"] = end if end < page["total"] else None
        return page

    def markers(self, experiment_id, lens_id, request):
        if not isinstance(request, dict) or len(request) != 1 or not set(request) <= {"probe_id", "preview_id", "comparison_id"}:
            raise invalid("Choose one completed query, captured text, or version comparison.")
        lens = self._get("lens", lens_id)
        experiment, _, model = self._context(experiment_id)
        self._compatible(lens, experiment, model)
        evidence = lens["evidence"]
        project = lambda row: lens_coordinates(np.asarray([row]), evidence["negative_vectors"], evidence["positive_vectors"])[0].tolist()
        if "probe_id" in request:
            probe = self._get("probe", request["probe_id"])
            self._compatible(probe, experiment, model)
            markers = {"search": project(probe["evidence"]["search_vector"]), "label": "Captured text in this concept lens; not a source passage."}
        elif "comparison_id" in request:
            comparison = self._get("comparison", request["comparison_id"])
            self._compatible(comparison, experiment, model)
            markers = {role: project(self._get("probe", comparison[role]["probe_id"])["evidence"]["search_vector"]) for role in ("before", "after")}
        else:
            preview = self.documents.get_document(request["preview_id"])
            origin, _, origin_model = self._context(preview.get("experiment_id"))
            preview = self.explore._preview(origin, request["preview_id"])
            self._compatible({**preview, "encoder": origin_model}, experiment, model)
            saved = preview["evidence"]
            markers = {"search": project(saved["search_vector"]), "raw": project(saved["raw_vector"]),
                       "operands": [project(row) for row in saved["operand_vectors"]], "origin": None,
                       "label": "Concept coordinates use cosine directions; raw and normalized result markers coincide. A zero-vector origin has no cosine coordinate."}
        return {"experiment_id": experiment_id, "lens_id": lens_id, "projection_id": lens_id, "map_id": lens["map_id"],
                "corpus_id": lens["corpus_id"], **request, "markers": markers}

    def list_records(self, experiment_id, kind, *, offset=0, limit=50):
        if kind not in ("probe", "lens", "comparison") or type(offset) is not int or offset < 0 or type(limit) is not int or not 1 <= limit <= 100:
            raise invalid("List 1–100 completed records from a nonnegative offset.")
        experiment, _, model = self._context(experiment_id)
        page, size, total, full = [], 0, 0, False
        for path in sorted(self.documents.root.glob(kind + "-*.json")):
            record = self._get(kind, path.stem)
            if record["map_id"] == experiment["map_id"] and record["corpus_id"] == experiment["corpus_id"] and record["encoder"] == model:
                total += 1
                if total <= offset or full or len(page) >= limit:
                    continue
                public = self._public(record)
                size += len(canonical(public))
                if size > MAX_PUBLIC_BYTES - 2048:
                    full = True
                    continue
                page.append(public)
        end = offset + len(page)
        return {kind + ("es" if kind == "lens" else "s"): page, "experiment_id": experiment_id, "map_id": experiment["map_id"],
                "corpus_id": experiment["corpus_id"], "offset": offset, "next_offset": end if end < total else None, "total": total}

    def export_records(self, *, probe_ids=(), comparison_ids=(), lens_ids=()):
        result = {}
        evidence_bytes = 0
        def freeze(kind, identifier):
            nonlocal evidence_bytes
            if identifier in result:
                return result[identifier]["record"]
            record = self._get(kind, identifier)
            entry = {"sha256": digest(record), "record": deepcopy(record)}
            if kind == "probe":
                experiment, run, _ = self._context(record["experiment_id"])
                entry["row_ids"] = [p["passage_id"] for p in run["passages"]]
                entry["row_ids_sha256"] = digest(entry["row_ids"])
                entry["experiment_sha256"] = digest(experiment)
            evidence_bytes += len(canonical(entry))
            if evidence_bytes > MAX_EXPORT_EVIDENCE_BYTES:
                raise invalid("Captured numerical evidence exceeds 128 MiB. Export fewer captured analyses together.", "inquiry_export_limit", 413)
            result[identifier] = entry
            return record
        for kind, ids in (("probe", probe_ids), ("comparison", comparison_ids), ("lens", lens_ids)):
            if not isinstance(ids, (list, tuple)) or len(ids) > 100:
                raise invalid("A report may include up to 100 explicit records of each type.")
            for identifier in ids:
                record = freeze(kind, identifier)
                if kind == "comparison":
                    for role in ("before", "after"):
                        probe_id = record[role]["probe_id"]
                        freeze("probe", probe_id)
        return result
