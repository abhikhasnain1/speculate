"""Additive browse-first maps and immutable lightweight query previews.

Full vectors stay in Python. Legacy sampled experiments retain their format and
algorithms; new maps use complete row coverage with a retained centered transform.
"""
from __future__ import annotations

from copy import deepcopy
import hashlib
import os
from pathlib import Path
import tempfile
from typing import Callable
import zipfile

import numpy as np

from .arithmetic import combine_vectors, query_definition
from .embeddings import normalized_model_space, validate_and_normalize
from .errors import WispError
from .storage import resolves_to_itself
from .experiments import canonical, digest, now

PAGE_LIMIT = 1000
PROJECT_BATCH = 2048


def project_vectors(vectors: np.ndarray, projection: dict) -> np.ndarray:
    rows = np.asarray(vectors, dtype=np.float64)
    mean = np.asarray(projection["mean"], dtype=np.float64)
    basis = np.asarray(projection["basis"], dtype=np.float64)
    if rows.ndim != 2 or mean.shape != (rows.shape[1],) or basis.shape != (3, rows.shape[1]):
        raise WispError("projection_mismatch", "The projection transform does not match these vectors.", status_code=409)
    coordinates = (rows - mean) @ basis.T
    if not np.isfinite(coordinates).all():
        raise WispError("projection_invalid", "The projected coordinates are not finite.", status_code=409)
    return coordinates


def full_projection(vectors: np.ndarray, passage_ids: list[str], *, seed: int, cache_key: str,
                    check: Callable = lambda: None, progress: Callable = lambda *_: None) -> dict:
    from .analysis import PCA_FIT_LIMIT
    count, dimension = vectors.shape
    if count != len(passage_ids) or not count:
        raise WispError("empty_analysis", "Prepare at least one passage before building a map.", status_code=422)
    fit_indices = sorted(range(count), key=lambda i: hashlib.sha256(f"{seed}:{passage_ids[i]}".encode()).digest())[:PCA_FIT_LIMIT]
    fit = np.asarray(vectors[fit_indices], dtype=np.float64)
    mean = fit.mean(axis=0)
    check()
    progress("fitting projection", 0, len(fit_indices))
    _, singular, axes = np.linalg.svd(fit - mean, full_matrices=False)
    check()
    # Zero-variance directions carry no fitted information. Padding, rather than
    # arbitrary LAPACK null axes, makes one-point/degenerate maps truthful.
    threshold = (singular[0] * max(fit.shape) * np.finfo(np.float64).eps) if len(singular) else 0
    active = min(3, int(np.sum(singular > threshold)))
    basis = np.zeros((3, dimension), dtype=np.float64)
    basis[:active] = axes[:active]
    for row in basis[:active]:
        if row[int(np.argmax(np.abs(row)))] < 0:
            row *= -1
    variance = np.square(singular)
    ratios = np.zeros(3)
    if variance.sum() > 0:
        ratios[:active] = variance[:active] / variance.sum()
    result = {"cache_key": cache_key, "algorithm_version": 1, "algorithm": "centered_pca_full_v1",
              "projection_contract_version": 2, "method": "pca", "dimensions": 3, "seed": seed,
              "mean": mean.tolist(), "basis": basis.tolist(), "basis_convention": "three_row_axes",
              "input_normalization": "l2", "input_dimension": dimension, "active_components": active,
              "fit_count": len(fit_indices), "fit_passage_ids": [passage_ids[i] for i in fit_indices],
              "passage_ids": passage_ids, "explained_variance_ratio": ratios.tolist(),
              "point_count": count, "display_coverage": "complete",
              "label": f"All {count} passages displayed. PCA fitted to {len(fit_indices)} fixed passages; projected distances are approximate."}
    coordinates = np.zeros((count, 3), dtype=np.float64)
    for offset in range(0, count, PROJECT_BATCH):
        check()
        coordinates[offset:offset + PROJECT_BATCH] = project_vectors(vectors[offset:offset + PROJECT_BATCH], result)
        progress("projecting all passages", min(offset + PROJECT_BATCH, count), count)
    result["coordinates"] = coordinates.tolist()
    return result


def validate_map_request(request: dict) -> dict:
    from .analysis import validate_request
    if not isinstance(request, dict) or set(request) - {"book_ids", "embedding_id", "seed", "request_id"}:
        raise WispError("invalid_map_settings", "Choose indexes, an optional saved collection and a projection seed.", status_code=422)
    validated = validate_request({**request, "queries": ["map validation only"]})
    return {key: validated[key] for key in ("book_ids", "embedding_id", "seed", "request_id") if key in validated}


class ExplorationEngine:
    def __init__(self, analysis):
        self.analysis = analysis
        self.documents = analysis.experiments

    def _read(self, identifier: str) -> dict:
        self.documents._require_experiment(identifier)
        value = self.documents.get_document(identifier)
        if value.get("exploration_version") != 1:
            raise WispError("not_prepared_map", "Prepare a complete map for these indexes. The old experiment remains available.", status_code=409)
        return value

    def _projection(self, experiment: dict) -> dict:
        projection = self.documents.get_document(experiment["map_id"])
        run = experiment["evidence"]["runs"][0]
        if (projection.get("algorithm") != "centered_pca_full_v1"
                or projection.get("corpus_id") != experiment["corpus_id"]
                or projection.get("passage_ids") != [p["passage_id"] for p in run["passages"]]
                or len(projection.get("coordinates", [])) != experiment["point_count"]):
            raise WispError("projection_mismatch", "The saved map does not match this exact corpus.", status_code=409)
        return projection

    def _publish(self, identifier: str, compact: dict, evidence: dict, *, name: str, saved: bool) -> dict:
        try:
            existing = self.documents.get_document(identifier)
        except WispError as exc:
            if exc.code != "experiment_not_found":
                raise
        else:
            if existing.get("map_id") != compact["map_id"] or existing.get("corpus_id") != compact["corpus_id"]:
                raise WispError("experiment_corrupt", "The saved exploration has mismatched identities.", status_code=409)
            return self.documents.get(identifier)
        payload = {**compact, "schema_version": 1, "experiment_id": identifier, "name": name,
                   "saved": saved, "created_at": now(), "evidence": evidence}
        self.documents.put_document(identifier, payload)
        self.documents._summary(payload)
        return self.documents.get(identifier)

    def prepare_map(self, request: dict, *, check: Callable = lambda: None, progress: Callable = lambda *_: None) -> dict:
        from .analysis import MAX_ANALYSIS_PASSAGES, MAX_VECTOR_BYTES, PCA_FIT_LIMIT
        settings = validate_map_request(request)
        run = self.analysis._load_run(settings["book_ids"], settings.get("embedding_id"), check, progress)
        ids = [p["passage_id"] for p in run["passages"]]
        corpus_id = "corpus-" + digest({"indexes": run["indexes"], "model": normalized_model_space(run["model"]), "passage_ids": ids})
        map_id = "projection-" + digest({"corpus_id": corpus_id, "algorithm": "centered_pca_full_v1",
                                         "seed": settings["seed"], "fit_limit": PCA_FIT_LIMIT})
        try:
            projection = self.documents.get_document(map_id)
        except WispError as exc:
            if exc.code != "experiment_not_found":
                raise
            projection = full_projection(run["vectors"], ids, seed=settings["seed"], cache_key=map_id, check=check, progress=progress)
            projection["corpus_id"] = corpus_id
            check()
            self.documents.put_document(map_id, projection)
        # The completed map is a reusable checkpoint. Never promote stale inputs.
        for index in run["indexes"]:
            check()
            if self.analysis.store.artifact_checksums(index["book_id"]) != index["artifact_sha256"]:
                raise WispError("analysis_index_changed", "An index changed during map preparation. Prepare its current version again.", status_code=409)
        if projection.get("corpus_id") != corpus_id or projection.get("passage_ids") != ids:
            raise WispError("projection_mismatch", "The cached projection belongs to a different corpus.", status_code=409)
        manifest = {key: value for key, value in projection.items() if key not in ("mean", "basis", "coordinates", "passage_ids", "fit_passage_ids")}
        public_books = [{key: book[key] for key in ("book_id", "source_id", "passage_count")} | {"title": str(book["title"])[:512]} for book in run["books"]]
        compact = {"exploration_version": 1, "kind": "browse_map", "map_id": map_id, "corpus_id": corpus_id,
                   "point_count": len(ids), "map_projection": manifest, "map": {**manifest, "page_limit": PAGE_LIMIT, "ready": True},
                   "settings": {**settings, "queries": [], "retrieval_mode": "combined", "top_k": 5}, "queries": [], "passages": [],
                   "runs": [{"model": run["model"], "book_ids": run["book_ids"], "books": public_books, "passage_count": len(ids),
                             "projection": {**manifest, "coordinates": []}, "scores": [], "ranks": [], "top_passage_ids": [], "ribbons": []}],
                   "sampling": {"method": "complete", "total_passages": len(ids), "shown_passages": len(ids), "label": manifest["label"]},
                   "limits": {"max_passages": MAX_ANALYSIS_PASSAGES, "max_vector_bytes": MAX_VECTOR_BYTES, "point_page_limit": PAGE_LIMIT}}
        evidence = {"runs": [{key: run[key] for key in ("model", "book_ids", "indexes", "books", "collection", "passages")} | {"scores": [], "ranks": []}]}
        identifier = "experiment-" + digest({"kind": "browse_map_v1", "map_id": map_id, "books": run["books"], "collection": run["collection"]})[:32]
        check()
        progress("saving complete map", 1, 1)
        def verify_indexes():
            for index in run["indexes"]:
                check()
                if self.analysis.store.artifact_checksums(index["book_id"]) != index["artifact_sha256"]:
                    raise WispError("analysis_index_changed", "An index changed before the complete map could be activated. Prepare its current version again.", status_code=409)
        verify_indexes()
        result = self._publish(identifier, compact, evidence, name="Prepared passage map", saved=False)
        # A publication interrupted by an external index change remains frozen
        # evidence, never a successful activation response or a partial map.
        verify_indexes()
        return result

    def map_points(self, experiment_id: str, *, offset: int = 0, limit: int = PAGE_LIMIT) -> dict:
        from .analysis import MAX_PUBLIC_BYTES
        if type(offset) is not int or offset < 0 or type(limit) is not int or not 1 <= limit <= PAGE_LIMIT:
            raise WispError("invalid_map_page", "Map pages support 1–1,000 points and a nonnegative offset.", status_code=422)
        experiment = self._read(experiment_id)
        projection = self._projection(experiment)
        rows = experiment["evidence"]["runs"][0]["passages"]
        points, size = [], 0
        for index in range(offset, min(offset + limit, len(rows))):
            passage = rows[index]
            point = {key: passage[key] for key in ("passage_id", "book_id", "source_id", "source_order", "paragraph_id", "section_id")}
            point.update(title=str(passage["title"])[:512], section_label=str(passage["section_label"])[:256],
                         preview=passage["text"][:240], coordinates=projection["coordinates"][index], source=passage["source"])
            size += len(canonical(point))
            if size > MAX_PUBLIC_BYTES - 2048:
                if not points:
                    raise WispError("analysis_payload_limit", "This point's source metadata exceeds the response limit.", status_code=413)
                break
            points.append(point)
        end = offset + len(points)
        return {"experiment_id": experiment_id, "map_id": experiment["map_id"], "corpus_id": experiment["corpus_id"],
                "total": len(rows), "offset": offset, "next_offset": end if end < len(rows) else None, "points": points}

    def _operand(self, model: dict, text: str, check: Callable) -> np.ndarray:
        key = "contextvector-" + digest({"kind": "query_operand_v1", "role": "query", "model": normalized_model_space(model), "text": text})
        try:
            cached = self.documents.get_document(key)
        except WispError as exc:
            if exc.code != "experiment_not_found":
                raise
        else:
            if cached.get("kind") != "query_operand_v1" or cached.get("text") != text or cached.get("model") != normalized_model_space(model):
                raise WispError("query_cache_changed", "The saved operand belongs to a different query or model.", status_code=409)
            return validate_and_normalize([cached["vector"]], expected_rows=1, expected_dimension=model["dimension"])[0]
        check()
        provider = self.analysis._provider(model)
        row = validate_and_normalize([provider.embed_query(text)], expected_rows=1, expected_dimension=model["dimension"])[0]
        if str(provider.model_identity()) != model["identity"]:
            raise WispError("model_identity_changed", "The embedding model changed while encoding a query. Try again with the intended model.", status_code=409)
        check()
        self.documents.put_document(key, {"kind": "query_operand_v1", "model": normalized_model_space(model), "text": text, "vector": row.tolist()})
        return row

    @staticmethod
    def _public_preview(preview: dict) -> dict:
        return {key: deepcopy(value) for key, value in preview.items() if key != "evidence"}

    def preview_query(self, experiment_id: str, request: dict, *, check: Callable = lambda: None, progress: Callable = lambda *_: None) -> dict:
        from .analysis import stable_ranks
        query = query_definition(request)
        experiment = self._read(experiment_id)
        run = experiment["evidence"]["runs"][0]
        projection = self._projection(experiment)
        preview_id = "preview-" + digest({"experiment_id": experiment_id, "experiment_sha256": digest(experiment), "query": query})
        try:
            return self._public_preview(self._preview(experiment, preview_id))
        except WispError as exc:
            if exc.code != "experiment_not_found":
                raise
        rows = []
        for index, operand in enumerate(query["operands"]):
            check()
            progress("encoding query operands", index, len(query["operands"]))
            rows.append(self._operand(run["model"], operand["text"], check))
        operands = np.asarray(rows, dtype=np.float64)
        operands /= np.linalg.norm(operands, axis=1)[:, None]
        raw, search = combine_vectors(operands, [o["coefficient"] for o in query["operands"]])
        matrix = self.analysis._frozen_run_vectors(run, check)
        scores = np.zeros(len(matrix), dtype=np.float64)
        for offset in range(0, len(matrix), PROJECT_BATCH):
            check()
            scores[offset:offset + PROJECT_BATCH] = np.clip(matrix[offset:offset + PROJECT_BATCH] @ search, -1, 1)
            progress("scoring complete corpus", min(offset + PROJECT_BATCH, len(matrix)), len(matrix))
        ranks = stable_ranks(scores[None, :], [p["book_id"] for p in run["passages"]], query["retrieval_mode"])[0]
        order = [i for i in np.argsort(-scores, kind="stable") if ranks[i] <= query["top_k"]]
        results = []
        for index in order:
            passage = run["passages"][index]
            results.append({"passage_id": passage["passage_id"], "book_id": passage["book_id"], "source_id": passage["source_id"],
                            "title": str(passage["title"])[:512], "section_label": str(passage["section_label"])[:256],
                            "preview": passage["text"][:240], "score": float(scores[index]), "rank": int(ranks[index])})
        markers = {"origin": project_vectors(np.zeros((1, len(search))), projection)[0].tolist(),
                   "operands": project_vectors(operands, projection).tolist(),
                   "raw": project_vectors(raw[None, :], projection)[0].tolist(),
                   "search": project_vectors(search[None, :], projection)[0].tolist(),
                   "label": "Query markers are projected calculated vectors, not corpus passages."}
        preview = {"preview_id": preview_id, "kind": "query_preview", "version": 1, "completed": True,
                   "experiment_id": experiment_id, "experiment_sha256": digest(experiment), "map_id": experiment["map_id"],
                   "corpus_id": experiment["corpus_id"], "query": {**query, "query_id": "query-" + digest(query)},
                   "markers": markers, "results": results, "score_scope": "all_eligible_passages", "passage_count": len(matrix),
                   "evidence": {"operand_vectors": operands.tolist(), "raw_vector": raw.tolist(), "search_vector": search.tolist(),
                                "scores": scores.tolist(), "ranks": ranks.tolist(), "model": run["model"]}}
        check()
        self.documents.put_document(preview_id, preview)
        return self._public_preview(preview)

    def _preview(self, experiment: dict, preview_id: str) -> dict:
        if not isinstance(preview_id, str) or not preview_id.startswith("preview-"):
            raise WispError("invalid_preview", "Choose a completed query preview.", status_code=422)
        preview = self.documents.get_document(preview_id)
        if (preview.get("experiment_id") != experiment["experiment_id"] or preview.get("experiment_sha256") != digest(experiment)
                or preview.get("map_id") != experiment["map_id"] or preview.get("corpus_id") != experiment["corpus_id"]
                or preview.get("completed") is not True):
            raise WispError("preview_mismatch", "This completed query belongs to a different exploration revision.", status_code=409)
        return preview

    def save_preview(self, experiment_id: str, preview_id: str, *, name: str = "Saved query") -> dict:
        experiment = self._read(experiment_id)
        preview = self._preview(experiment, preview_id)
        name = self.documents._name(name)
        base = experiment
        visited = set()
        while base.get("kind") != "browse_map":
            identifier = base.get("base_experiment_id")
            if not identifier or identifier in visited or len(visited) >= 64:
                raise WispError("exploration_base_unavailable", "The original browse map for this query is unavailable. Open its prepared map again.", status_code=409)
            visited.add(identifier)
            base = self._read(identifier)
            if base["map_id"] != experiment["map_id"] or base["corpus_id"] != experiment["corpus_id"]:
                raise WispError("exploration_base_mismatch", "The original browse map belongs to another corpus or projection.", status_code=409)
        compact = {key: deepcopy(value) for key, value in experiment.items()
                   if key not in ("experiment_id", "created_at", "evidence", "name", "saved", "schema_version")}
        compact.update(kind="query_exploration", base_experiment_id=base["experiment_id"], parent_experiment_id=experiment_id, preview_id=preview_id,
                       queries=[preview["query"]], query=preview["query"], results=preview["results"], markers=preview["markers"])
        compact["settings"].update(queries=[preview["query"]["text"]], retrieval_mode=preview["query"]["retrieval_mode"], top_k=preview["query"]["top_k"])
        compact["runs"][0]["top_passage_ids"] = [[p["passage_id"] for p in preview["results"]]]
        evidence = deepcopy(experiment["evidence"])
        evidence["query"] = preview["evidence"]
        evidence["runs"][0].update(scores=[preview["evidence"]["scores"]], ranks=[preview["evidence"]["ranks"]])
        identifier = "experiment-" + digest({"preview_id": preview_id, "name": name, "kind": "saved_query_v2"})[:32]
        return self._publish(identifier, compact, evidence, name=name, saved=True)

    def read_surrounding(self, experiment_id: str, passage_id: str, *, before: int = 1, after: int = 1) -> dict:
        if type(before) is not int or type(after) is not int or not 0 <= before <= 5 or not 0 <= after <= 5:
            raise WispError("invalid_reader_context", "Choose up to five surrounding passages on each side.", status_code=422)
        experiment = self.documents.get_document(experiment_id)
        run = experiment["evidence"]["runs"][0]
        anchor = next((p for p in run["passages"] if p["passage_id"] == passage_id), None)
        if anchor is None:
            raise WispError("analysis_passage_not_found", "This passage is absent from the saved corpus.", status_code=404)
        group = [p for p in run["passages"] if p["book_id"] == anchor["book_id"] and p["section_id"] == anchor["section_id"]]
        index = next(i for i, p in enumerate(group) if p["passage_id"] == passage_id)
        passages = group[max(0, index - before):index + after + 1]
        result = {"experiment_id": experiment_id, "passage_id": passage_id, "passages": passages,
                  "scope": "Retained indexed passages in the same source section, in reading order.",
                  "requires_model": False, "separator": "\n\n"}
        source = anchor.get("source", {})
        reader = getattr(self.analysis.library, "read_source", None)
        if source.get("extraction_id") and callable(reader):
            start = source.get("source_char_start", 0)
            if type(start) is int and start >= 0:
                try:
                    retained = reader(anchor["source_id"], source["extraction_id"], offset=max(0, start - 4000), limit=12000)
                except WispError as exc:
                    # A missing retained source leaves the frozen indexed passages
                    # readable. Integrity failures must remain visible, not fallback.
                    if exc.status_code != 404:
                        raise
                    result["source_context_unavailable"] = exc.message
                else:
                    expected_hash = next(book["content_sha256"] for book in run["books"] if book["book_id"] == anchor["book_id"])
                    if (retained.get("content_sha256") != expected_hash or retained.get("extraction_id") != source["extraction_id"]
                            or retained.get("source_id") != anchor["source_id"]):
                        raise WispError("source_context_mismatch", "The retained text does not match this passage's source revision.", status_code=409)
                    result.update(source_context=retained, scope="Frozen indexed passages and the exact retained source extraction.")
        if len(canonical(result)) > 8 * 1024 * 1024:
            raise WispError("reader_size_limit", "Request fewer surrounding passages for this large source.", status_code=413)
        return result

    def export_exploration(self, experiment_id: str, *, shortlist: dict | None = None,
                           check: Callable = lambda: None, progress: Callable = lambda *_: None) -> dict:
        if shortlist is not None and (not isinstance(shortlist, dict) or len(canonical(shortlist)) > 4 * 1024 * 1024):
            raise WispError("invalid_export_shortlist", "The captured shortlist must be an object of at most 4 MiB.", status_code=422)
        shortlist = deepcopy(shortlist)
        experiment = self._read(experiment_id)
        projection = self._projection(experiment)
        run = experiment["evidence"]["runs"][0]
        identifier = "export-" + digest({"experiment_sha256": digest(experiment), "format": "research_bundle_v1", "shortlist": shortlist})
        try:
            receipt = self.documents.get_document(identifier)
        except WispError as exc:
            if exc.code != "experiment_not_found":
                raise
        else:
            self.export_artifact(identifier)
            return receipt
        check()
        matrix = self.analysis._frozen_run_vectors(run, check)
        root = self.documents.root / "exports"
        self.documents._path(identifier)  # Validate the parent managed path too.
        if root.is_symlink() or not resolves_to_itself(root):
            raise WispError("unsafe_export_path", "Research exports must remain in private managed storage.", status_code=409)
        root.mkdir(parents=True, exist_ok=True)
        target = root / (identifier + ".zip")
        if target.is_symlink():
            raise WispError("unsafe_export_path", "The export path must be a regular managed file.", status_code=409)
        descriptor, temporary = tempfile.mkstemp(prefix=".research-", suffix=".partial", dir=root)
        os.close(descriptor)
        members = {}
        try:
            with zipfile.ZipFile(temporary, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=3) as archive:
                def write_bytes(filename, raw):
                    check()
                    archive.writestr(filename, raw)
                    members[filename] = {"sha256": hashlib.sha256(raw).hexdigest(), "size_bytes": len(raw)}

                def write_array(filename, array):
                    check()
                    # A bounded numeric ndarray, no pickle or full-matrix JSON.
                    with archive.open(filename, "w", force_zip64=True) as stream:
                        class HashWriter:
                            def __init__(self):
                                self.sha, self.size = hashlib.sha256(), 0

                            def write(self, data):
                                check()
                                self.sha.update(data)
                                self.size += len(data)
                                return stream.write(data)

                            def flush(self):
                                pass
                        writer = HashWriter()
                        np.save(writer, np.asarray(array), allow_pickle=False)
                    members[filename] = {"shape": list(array.shape), "dtype": str(array.dtype),
                                         "size_bytes": writer.size, "sha256": writer.sha.hexdigest()}

                write_array("passage_vectors.npy", matrix)
                progress("exporting complete corpus", len(matrix), len(matrix))
                write_array("coordinates.npy", np.asarray(projection["coordinates"], dtype=np.float64))
                write_array("pca_mean.npy", np.asarray(projection["mean"], dtype=np.float64))
                write_array("pca_basis.npy", np.asarray(projection["basis"], dtype=np.float64))
                write_bytes("passages.jsonl", b"".join(canonical(p) + b"\n" for p in run["passages"]))
                if shortlist is not None:
                    write_bytes("shortlist.json", canonical(shortlist))
                query = experiment.get("query")
                if query is not None:
                    evidence = experiment["evidence"]["query"]
                    write_bytes("query.json", canonical(query))
                    for key in ("operand_vectors", "raw_vector", "search_vector", "scores", "ranks"):
                        write_array(key + ".npy", np.asarray(evidence[key], dtype=np.int32 if key == "ranks" else np.float64))
                    write_bytes("results.json", canonical(experiment["results"]))
                manifest = {"schema_version": 1, "format": "speculate_research_bundle", "experiment_id": experiment_id,
                            "experiment_sha256": digest(experiment), "map_id": experiment["map_id"], "corpus_id": experiment["corpus_id"],
                            "model": normalized_model_space(run["model"]), "normalization": "l2", "dtype": "float32",
                            "row_ids": [p["passage_id"] for p in run["passages"]], "query_present": query is not None,
                            "projection": {key: value for key, value in projection.items() if key not in ("mean", "basis", "coordinates", "passage_ids")},
                            "sources": run["books"], "original_source_files_included": False,
                            "text": "Exact retained passage text is included; original source files are separate dependencies identified by content hashes.",
                            "shortlist_present": shortlist is not None, "files": deepcopy(members)}
                write_bytes("manifest.json", canonical(manifest))
            check()
            with open(temporary, "r+b") as stream:
                os.fsync(stream.fileno())
            sha = self._sha(Path(temporary))
            receipt = {"export_id": identifier, "experiment_id": experiment_id, "map_id": experiment["map_id"],
                       "corpus_id": experiment["corpus_id"], "format_version": 1,
                       "artifact": {"file_name": target.name, "sha256": sha, "size_bytes": Path(temporary).stat().st_size,
                                    "media_type": "application/zip"}}
            try:
                os.link(temporary, target)
            except FileExistsError:
                # A prior process may have completed bytes before its receipt.
                # ZIP timestamps vary; validate the immutable experiment manifest.
                with zipfile.ZipFile(target) as archive:
                    import json
                    old = json.loads(archive.read("manifest.json"))
                    if old != manifest or set(archive.namelist()) != set(manifest["files"]) | {"manifest.json"}:
                        raise WispError("export_collision", "An existing export does not match this snapshot.", status_code=409)
                    for filename, expected in manifest["files"].items():
                        if archive.getinfo(filename).file_size != expected["size_bytes"]:
                            raise WispError("export_collision", "An existing export has changed file sizes.", status_code=409)
                        actual = hashlib.sha256()
                        with archive.open(filename) as stream:
                            for block in iter(lambda: stream.read(1024 * 1024), b""):
                                check()
                                actual.update(block)
                        if actual.hexdigest() != expected["sha256"]:
                            raise WispError("export_collision", "An existing export has changed data.", status_code=409)
                receipt["artifact"].update(sha256=self._sha(target), size_bytes=target.stat().st_size)
            self.documents.put_document(identifier, receipt)
            return receipt
        finally:
            Path(temporary).unlink(missing_ok=True)

    @staticmethod
    def _sha(path: Path) -> str:
        result = hashlib.sha256()
        with path.open("rb") as stream:
            for block in iter(lambda: stream.read(1024 * 1024), b""):
                result.update(block)
        return result.hexdigest()

    def export_artifact(self, export_id: str) -> Path:
        if not isinstance(export_id, str) or not export_id.startswith("export-"):
            raise WispError("invalid_export", "Choose a saved research export.", status_code=422)
        receipt = self.documents.get_document(export_id)
        path = self.documents.root / "exports" / (export_id + ".zip")
        if path.is_symlink() or path.parent.is_symlink() or not resolves_to_itself(path) or not path.is_file():
            raise WispError("export_unavailable", "The research export is unavailable.", status_code=409)
        if path.stat().st_size != receipt["artifact"]["size_bytes"] or self._sha(path) != receipt["artifact"]["sha256"]:
            raise WispError("export_changed", "The research export no longer matches its saved checksum.", status_code=409)
        return path
