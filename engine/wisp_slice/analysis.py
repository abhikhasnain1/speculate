"""Bounded exact retrieval analysis; no composition state is read or changed."""
from __future__ import annotations

from collections import defaultdict
from copy import deepcopy
import hashlib
import math
import re
from typing import Any, Callable

import numpy as np

from .embeddings import normalized_model_space, validate_and_normalize
from .errors import WispError
from .experiments import ExperimentStore, canonical, digest

MAX_ANALYSIS_PASSAGES = 50_000
MAX_VECTOR_BYTES = 256 * 1024 * 1024
MAX_POINTS = 2000
MAX_QUERIES = 12
PCA_FIT_LIMIT = 384
MAX_RIBBON_BINS = 128
MAX_MODEL_DIMENSION = 4096
MAX_QUERY_LENGTH = 500
MAX_PUBLIC_BYTES = 8 * 1024 * 1024


def compact_metadata(metadata: dict) -> dict:
    result = {}
    for key, value in metadata.items():
        if len(result) >= 12:
            break
        if len(canonical(value)) <= 120 and len(str(key)) <= 64:
            result[key] = value
    return result


def passage_identity(metadata: dict, paragraph: dict) -> str:
    """Identity of exact canonical source text/offsets, independent of model/cache."""
    source = paragraph.get("source", {})
    fingerprint = metadata.get("content_sha256")
    if not isinstance(fingerprint, str) or len(fingerprint) != 64:
        raise WispError("missing_source_identity", "This index lacks a source fingerprint; re-index it before research.", status_code=409)
    identity = {"content_sha256": fingerprint, "section_id": paragraph.get("section_id"),
                "paragraph_id": paragraph.get("paragraph_id", paragraph.get("id")),
                "href": source.get("href", ""), "block_index": source.get("block_index", 0),
                "start": source.get("paragraph_char_start", 0),
                "end": source.get("paragraph_char_end", len(paragraph.get("text", ""))),
                "text_sha256": hashlib.sha256(paragraph.get("text", "").encode("utf-8")).hexdigest()}
    # Preserve every legacy EPUB identity. New format adapters bind their exact
    # extraction revision in addition to source bytes and chunk boundaries.
    if source.get("extraction_id"):
        identity.update(extraction_id=source["extraction_id"], format=source.get("format"))
    return "passage-" + digest(identity)[:32]


def validate_request(request: dict) -> dict:
    if not isinstance(request, dict):
        raise WispError("invalid_analysis", "Submit research settings as an object.", status_code=422)
    allowed = {"book_ids", "embedding_id", "comparison_book_ids", "comparison_embedding_id", "queries",
               "top_k", "point_limit", "seed", "retrieval_mode", "request_id", "source_experiment_id"}
    if set(request) - allowed:
        raise WispError("invalid_analysis_settings", "The research request contains unsupported settings.", status_code=422)
    value = deepcopy(request)
    request_id = value.get("request_id", "")
    if not isinstance(request_id, str) or len(request_id) > 120:
        raise WispError("invalid_request_id", "Research request IDs must be strings up to 120 characters.", status_code=422)
    if "source_experiment_id" in value and (not isinstance(value["source_experiment_id"], str)
            or not re.fullmatch(r"experiment-[0-9a-f]{16,64}", value["source_experiment_id"])):
        raise WispError("invalid_source_experiment", "Choose the exact completed source exploration.", status_code=422)
    for key in ("embedding_id", "comparison_embedding_id"):
        identifier = value.get(key)
        if identifier is not None and (not isinstance(identifier, str) or len(identifier) != 42
                                       or not identifier.startswith("embedding-") or any(c not in "0123456789abcdef" for c in identifier[10:])):
            raise WispError("invalid_analysis_collection", "Choose a valid saved collection identifier.", status_code=422)
    if value.get("comparison_embedding_id") and not value.get("comparison_book_ids"):
        raise WispError("invalid_analysis_collection", "The comparison collection needs its exact index membership.", status_code=422)
    for key in ("book_ids", "comparison_book_ids"):
        ids = value.get(key, [])
        if (not isinstance(ids, list) or any(not isinstance(x, str) or len(x) != 29 or not x.startswith("book-")
                                             or any(c not in "0123456789abcdef" for c in x[5:]) for x in ids)
                or len(ids) > 32 or len(set(ids)) != len(ids)):
            raise WispError("invalid_analysis_indexes", "Select up to 32 distinct indexes in each model run.", status_code=422)
        if key == "book_ids" and not ids:
            raise WispError("empty_analysis", "Select indexed books or a saved collection for research.", status_code=422)
        value[key] = ids
    queries = value.get("queries")
    if not isinstance(queries, list) or not 1 <= len(queries) <= MAX_QUERIES or any(
        not isinstance(q, str) or not q.strip() or len(q) > MAX_QUERY_LENGTH for q in queries
    ):
        raise WispError("invalid_analysis_queries", "Submit 1–12 nonempty probes, each at most 500 characters.", status_code=422)
    # Preserve exact submitted strings: normalization/preparation belongs to provider.
    for key, default, low, high in (("top_k", 5, 1, 50), ("point_limit", 800, 1, MAX_POINTS), ("seed", 0, 0, 2**31 - 1)):
        number = value.setdefault(key, default)
        if type(number) is not int or not low <= number <= high:
            raise WispError("invalid_analysis_limit", f"{key} must be an integer from {low} to {high}.", status_code=422)
    if value.setdefault("retrieval_mode", "per_book") not in ("per_book", "combined"):
        raise WispError("invalid_retrieval_mode", "Choose per-book or combined retrieval.", status_code=422)
    return value


def stable_ranks(scores: np.ndarray, book_ids: list[str], mode: str) -> np.ndarray:
    ranks = np.empty(scores.shape, dtype=np.int32)
    groups = [np.arange(len(book_ids))] if mode == "combined" else [
        np.asarray([i for i, item in enumerate(book_ids) if item == book], dtype=np.int64) for book in dict.fromkeys(book_ids)]
    for indices in groups:
        for row in range(scores.shape[0]):
            order = indices[np.argsort(-scores[row, indices], kind="stable")]
            ranks[row, order] = np.arange(1, len(order) + 1)
    return ranks


def fixed_sample(passages: list[dict], limit: int, seed: int) -> list[str]:
    """Deterministic source-balanced sample, unaffected by probes or display filters."""
    groups = defaultdict(list)
    for passage in passages:
        groups[passage["source_id"]].append(passage["passage_id"])
    for key in groups:
        groups[key].sort(key=lambda item: hashlib.sha256(f"{seed}:{item}".encode()).digest())
    selected = []
    cursor = 0
    while len(selected) < min(limit, len(passages)):
        for key in sorted(groups):
            if cursor < len(groups[key]):
                selected.append(groups[key][cursor])
                if len(selected) == limit:
                    break
        cursor += 1
    chosen = set(selected)
    return [p["passage_id"] for p in passages if p["passage_id"] in chosen]


def pca_projection(vectors: np.ndarray, passage_ids: list[str], *, seed: int, cache_key: str) -> dict:
    if not len(vectors):
        return {"method": "pca", "dimensions": 3, "seed": seed, "coordinates": [], "explained_variance_ratio": [0.0] * 3,
                "cache_key": cache_key, "fit_count": 0, "fit_passage_ids": [], "algorithm_version": 1,
                "label": "No passages in this model sample."}
    count = min(PCA_FIT_LIMIT, len(vectors))
    fit_indices = sorted(range(len(vectors)), key=lambda i: hashlib.sha256(f"{seed}:{passage_ids[i]}".encode()).digest())[:count]
    fit = np.asarray(vectors[fit_indices], dtype=np.float64)
    mean = fit.mean(axis=0)
    centered = fit - mean
    # Reduced SVD avoids a passage-by-passage square allocation. The deterministic
    # sign convention removes arbitrary axis reflection within a fixed LAPACK build.
    _, singular, basis = np.linalg.svd(centered, full_matrices=False)
    components = min(3, len(singular))
    basis = basis[:components].copy()
    for component in range(components):
        anchor = int(np.argmax(np.abs(basis[component])))
        if basis[component, anchor] < 0:
            basis[component] *= -1
    coordinates = np.zeros((len(vectors), 3), dtype=np.float64)
    coordinates[:, :components] = (np.asarray(vectors, dtype=np.float64) - mean) @ basis.T
    variance = np.square(singular)
    ratios = [0.0] * 3
    if variance.sum() > np.finfo(float).eps:
        ratios[:components] = (variance[:components] / variance.sum()).tolist()
    return {"method": "pca", "dimensions": 3, "seed": seed, "coordinates": coordinates.tolist(),
            "explained_variance_ratio": ratios, "cache_key": cache_key, "fit_count": count,
            "fit_passage_ids": [passage_ids[i] for i in fit_indices], "algorithm_version": 1,
            "label": f"PCA fitted to {count} fixed sampled passages; approximate geometry, not semantic axes."}


class AnalysisEngine:
    def __init__(self, engine: Any, store: Any, experiments: ExperimentStore, library: Any = None) -> None:
        self.engine, self.store, self.experiments, self.library = engine, store, experiments, library

    def _explore(self):
        from .exploration import ExplorationEngine
        return ExplorationEngine(self)

    def prepare_map(self, request: dict, **callbacks) -> dict:
        return self._explore().prepare_map(request, **callbacks)

    def map_points(self, experiment_id: str, **paging) -> dict:
        return self._explore().map_points(experiment_id, **paging)

    def preview_query(self, experiment_id: str, request: dict, **callbacks) -> dict:
        return self._explore().preview_query(experiment_id, request, **callbacks)

    def save_preview(self, experiment_id: str, preview_id: str, **options) -> dict:
        return self._explore().save_preview(experiment_id, preview_id, **options)

    def read_surrounding(self, experiment_id: str, passage_id: str, **options) -> dict:
        return self._explore().read_surrounding(experiment_id, passage_id, **options)

    def export_exploration(self, experiment_id: str, **callbacks) -> dict:
        return self._explore().export_exploration(experiment_id, **callbacks)

    def export_artifact(self, export_id: str):
        return self._explore().export_artifact(export_id)

    def _provider(self, model: dict) -> Any:
        resolver = getattr(self.engine, "provider_for_model", None)
        provider = resolver(model) if callable(resolver) else self.engine.embedder
        if str(provider.model_identity()) != model.get("identity") or int(provider.dimension) != model.get("dimension"):
            raise WispError("analysis_model_unavailable", "The exact embedding model build for this run is unavailable. Saved results remain inspectable.", status_code=409)
        return provider

    def _load_run(self, book_ids: list[str], embedding_id: str | None, check: Callable, progress: Callable) -> dict:
        collection = None
        members = {}
        if embedding_id:
            if self.library is None:
                raise WispError("analysis_collection_unavailable", "The saved collection is unavailable.", status_code=409)
            collection = self.library.get_embedding(embedding_id, verify=True)
            if collection.get("trashed") or set(collection["book_ids"]) != set(book_ids):
                raise WispError("analysis_collection_membership", "Use the exact active saved collection membership.", status_code=409)
            members = {x["book_id"]: x for x in collection["members"]}
        passages, matrices, indexes, books = [], [], [], []
        model = None
        bytes_total = 0
        seen = set()
        for book_number, book_id in enumerate(book_ids):
            check()
            progress("loading indexes", book_number, len(book_ids))
            summary = self.store.get_book_summary(book_id)
            dimension = summary.get("model", {}).get("dimension", 0)
            if type(dimension) is not int or not 1 <= dimension <= MAX_MODEL_DIMENSION:
                raise WispError("analysis_dimension_limit", "Research supports model dimensions from 1 to 4096.", status_code=422)
            anticipated = int(summary.get("chunk_count", summary.get("paragraph_count", 0)))
            bytes_total += anticipated * dimension * 4
            if bytes_total > MAX_VECTOR_BYTES:
                raise WispError("analysis_vector_limit", "Each model run is limited to 256 MiB of vectors. Choose fewer indexes.", status_code=413)
            checksums = self.store.artifact_checksums(book_id)
            if book_id in members and checksums != members[book_id].get("artifact_sha256"):
                raise WispError("analysis_collection_artifact_changed", "An index changed after its saved collection was verified. The original collection and experiment remain unchanged.", status_code=409)
            # Metadata counts are advisory for a corrupt cache. Bound the actual
            # vector artifact before the legacy store allocates its ndarray.
            try:
                artifact_bytes = (self.store.root / "books" / book_id / "vectors.npy").stat().st_size
            except OSError as exc:
                raise WispError("analysis_vectors_unavailable", "The research vector artifact is unavailable.", status_code=409) from exc
            if sum(matrix.nbytes for matrix in matrices) + artifact_bytes > MAX_VECTOR_BYTES + 16_384:
                raise WispError("analysis_vector_limit", "Each model run is limited to 256 MiB of vectors.", status_code=413)
            cached = self.store.load(book_id)
            if len(passages) + len(cached.paragraphs) > MAX_ANALYSIS_PASSAGES:
                raise WispError("analysis_passage_limit", "Each model run supports at most 50,000 passages. Choose fewer books.", status_code=413)
            current_model = cached.metadata.get("model", {})
            if model is None:
                model = deepcopy(current_model)
            elif canonical(normalized_model_space(model)) != canonical(normalized_model_space(current_model)):
                raise WispError("incompatible_embedding_spaces", "Every index in one run must use the same exact model and task configuration.", status_code=409)
            matrix = validate_and_normalize(cached.vectors, expected_rows=len(cached.paragraphs), expected_dimension=dimension)
            if sum(m.nbytes for m in matrices) + matrix.nbytes > MAX_VECTOR_BYTES:
                raise WispError("analysis_vector_limit", "Each model run is limited to 256 MiB of vectors.", status_code=413)
            member = deepcopy(members.get(book_id, {}))
            fingerprint = cached.metadata.get("content_sha256", "")
            source_id = "source-" + fingerprint[:24]
            if not member and self.library is not None:
                try:
                    source = self.library.get_source(source_id)
                    member = {key: source.get(key) for key in ("title", "authors", "metadata")}
                    member["metadata_revision"] = source.get("revision", 0)
                except WispError as exc:
                    if exc.status_code != 404:
                        raise
            book = {"book_id": book_id, "source_id": source_id, "content_sha256": fingerprint,
                    "title": member.get("title", cached.metadata.get("title", "Untitled book")),
                    "authors": member.get("authors", cached.metadata.get("authors", [])),
                    "metadata": member.get("metadata", {}), "metadata_revision": member.get("metadata_revision", 0),
                    "artifact_sha256": checksums, "model": current_model, "chunking": cached.metadata.get("chunking", {}),
                    "selected_section_ids": cached.metadata.get("selected_section_ids", []), "passage_count": len(cached.paragraphs)}
            for order, paragraph in enumerate(cached.paragraphs):
                passage_id = passage_identity(cached.metadata, paragraph)
                if passage_id in seen:
                    raise WispError("duplicate_analysis_passage", "One source passage appears in multiple indexes in this run. Choose one index per source/chunk setting.", status_code=409)
                seen.add(passage_id)
                passages.append({"passage_id": passage_id, "book_id": book_id, "source_id": source_id,
                                 "title": book["title"], "authors": book["authors"], "source_order": order,
                                 "chunk_id": paragraph["id"], "paragraph_id": paragraph.get("paragraph_id", paragraph["id"]),
                                 "section_id": paragraph.get("section_id", ""), "section_label": paragraph.get("section_label", ""),
                                 "source": deepcopy(paragraph.get("source", {})), "text": paragraph["text"]})
            if checksums != self.store.artifact_checksums(book_id):
                raise WispError("analysis_index_changed", "An index changed while research was loading. Run the experiment again.", status_code=409)
            matrices.append(matrix)
            indexes.append({"book_id": book_id, "artifact_sha256": checksums})
            books.append(book)
        if not passages:
            raise WispError("empty_analysis", "These indexes have no embedded passages.", status_code=422)
        return {"book_ids": book_ids, "model": model, "passages": passages, "vectors": np.concatenate(matrices),
                "indexes": indexes, "books": books, "collection": collection}

    def source_exploration(self, settings: dict) -> tuple[dict, dict]:
        """Bind contextual tools to a saved map, without resolving a live collection."""
        source = self._explore()._read(settings["source_experiment_id"])
        run = source["evidence"]["runs"][0]
        collection_id = (run.get("collection") or {}).get("embedding_id")
        if settings.get("book_ids") != run["book_ids"] or (settings.get("embedding_id") is not None and settings["embedding_id"] != collection_id):
            raise WispError("analysis_source_mismatch", "The contextual tool must use its saved map's exact ordered indexes and collection.", status_code=409)
        return source, run

    def run(self, request: dict, *, check: Callable = lambda: None, progress: Callable = lambda *_: None) -> dict:
        settings = validate_request(request)
        origin = None
        if settings.get("source_experiment_id"):
            source, frozen = self.source_exploration(settings)
            run = deepcopy(frozen)
            run["vectors"] = self._frozen_run_vectors(frozen, check)
            runs = [run]
            origin = {"experiment_id": source["experiment_id"], "experiment_sha256": digest(source),
                      "corpus_id": source["corpus_id"], "map_id": source["map_id"]}
        else:
            runs = [self._load_run(settings["book_ids"], settings.get("embedding_id"), check, progress)]
        if settings["comparison_book_ids"]:
            runs.append(self._load_run(settings["comparison_book_ids"], settings.get("comparison_embedding_id"), check, progress))
            if origin and {p["passage_id"] for p in runs[0]["passages"]} != {p["passage_id"] for p in runs[1]["passages"]}:
                raise WispError("analysis_comparison_mismatch", "Compare another model indexed over exactly this map's frozen source passages.", status_code=409)
        for run_index, run in enumerate(runs):
            check()
            provider = self._provider(run["model"])
            query_rows = []
            for index, query in enumerate(settings["queries"]):
                check()
                progress(f"scoring model {run_index + 1}", index, len(settings["queries"]))
                query_rows.append(provider.embed_query(query))
            if (str(provider.model_identity()) != run["model"]["identity"]
                    or self.engine.provider_configuration(provider) != normalized_model_space(run["model"])["configuration"]):
                raise WispError("model_identity_changed", "The model or query preparation changed during contextual analysis.", status_code=409)
            query_matrix = validate_and_normalize(query_rows, expected_rows=len(query_rows), expected_dimension=run["vectors"].shape[1])
            run["scores"] = np.clip(query_matrix @ run["vectors"].T, -1.0, 1.0)
            run["ranks"] = stable_ranks(run["scores"], [p["book_id"] for p in run["passages"]], settings["retrieval_mode"])
        all_passages = {p["passage_id"]: p for run in reversed(runs) for p in run["passages"]}
        # Primary reading order followed by comparison-only passages is stable.
        ordered = list({p["passage_id"]: p for run in runs for p in run["passages"]}.values())
        selected_ids = fixed_sample(ordered, settings["point_limit"], settings["seed"])
        compact_passages = [self._compact(all_passages[pid], runs) for pid in selected_ids]
        public_runs, evidence_runs = [], []
        for run_index, run in enumerate(runs):
            check()
            progress("projecting fixed passage sample", run_index, len(runs))
            positions = {p["passage_id"]: i for i, p in enumerate(run["passages"])}
            present = [pid for pid in selected_ids if pid in positions]
            key = "projection-" + digest({"algorithm": "pca-v1", "indexes": run["indexes"], "model": run["model"],
                                           "passages": present, "seed": settings["seed"], "fit_limit": PCA_FIT_LIMIT})
            try:
                projection = self.experiments.get_document(key)
                projection["cache_hit"] = True
            except WispError as exc:
                if exc.code != "experiment_not_found":
                    raise
                projection = pca_projection(run["vectors"][[positions[p] for p in present]], present, seed=settings["seed"], cache_key=key)
                self.experiments.put_document(key, projection)
                projection["cache_hit"] = False
            by_id = dict(zip(present, projection["coordinates"]))
            projection["coordinates"] = [by_id.get(pid) for pid in selected_ids]
            top_ids = [[run["passages"][i]["passage_id"] for i in np.argsort(-row, kind="stable")
                        if run["ranks"][q, i] <= settings["top_k"]] for q, row in enumerate(run["scores"])]
            public_books = [{**book, "metadata": compact_metadata(book["metadata"])} for book in run["books"]]
            collection = run["collection"]
            public_collection = {key: collection.get(key) for key in ("embedding_id", "name", "manifest_sha256", "book_ids")} if collection else None
            public_runs.append({"model": run["model"], "book_ids": run["book_ids"], "books": public_books,
                                "collection": public_collection, "passage_count": len(run["passages"]),
                                "scores": [[float(row[positions[pid]]) if pid in positions else None for pid in selected_ids] for row in run["scores"]],
                                "ranks": [[int(row[positions[pid]]) if pid in positions else None for pid in selected_ids] for row in run["ranks"]],
                                "top_passage_ids": top_ids, "projection": projection, "ribbons": self._ribbons(run)})
            evidence_runs.append({"model": run["model"], "book_ids": run["book_ids"], "indexes": run["indexes"],
                                  "books": run["books"], "collection": run["collection"], "passages": run["passages"],
                                  "scores": run["scores"].tolist(), "ranks": run["ranks"].tolist()})
        compact = {"settings": settings, "queries": [{"query_id": f"query-{i}", "text": text} for i, text in enumerate(settings["queries"])],
                   "passages": compact_passages, "runs": public_runs, "disagreement": self._disagreement(runs, settings),
                   "sampling": {"method": "deterministic_source_balanced_hash", "total_passages": len(ordered),
                                "shown_passages": len(selected_ids), "seed": settings["seed"],
                                "label": f"Showing {len(selected_ids)} of {len(ordered)} passages; all eligible passages are scored and ranked. Probes and display filters leave sample coordinates fixed."},
                   "limits": {"max_passages_per_model": MAX_ANALYSIS_PASSAGES, "max_plot_points": MAX_POINTS,
                              "max_queries": MAX_QUERIES, "pca_fit_limit": PCA_FIT_LIMIT, "ribbon_bins_per_book_query": MAX_RIBBON_BINS},
                   "interpretation": "Cosine similarities belong to passages within a model. PCA distances are approximate; compare original-vector neighbors. Metadata is authored, not causal."}
        check()
        if origin:
            compact["source_exploration"] = origin
        for run in runs:
            for index in run["indexes"]:
                check()
                if self.store.artifact_checksums(index["book_id"]) != index["artifact_sha256"]:
                    raise WispError("analysis_index_changed", "An indexed source changed while analysis was running. The saved map and writing remain unchanged.", status_code=409)
        if len(canonical(compact)) > MAX_PUBLIC_BYTES:
            raise WispError("analysis_payload_limit", "The research view exceeds its 8 MiB payload limit. Reduce plotted points or probes.", status_code=413)
        progress("saving immutable experiment", 0, 1)
        return self.experiments.create(compact, {"runs": evidence_runs})

    @staticmethod
    def _compact(passage: dict, runs: list[dict]) -> dict:
        result = {key: value for key, value in passage.items() if key not in ("text", "source")}
        result["preview"] = passage["text"][:100]
        book = next(book for run in runs for book in run["books"] if book["book_id"] == passage["book_id"])
        # Metadata legends stay compact; full authored values remain in book snapshot.
        result["metadata"] = compact_metadata(book["metadata"])
        return result

    @staticmethod
    def _ribbons(run: dict) -> list[dict]:
        results = []
        for book in run["books"]:
            indices = [i for i, p in enumerate(run["passages"]) if p["book_id"] == book["book_id"]]
            effective_bins = min(MAX_RIBBON_BINS, max(1, 4096 // (len(run["books"]) * len(run["scores"]))))
            size = max(1, math.ceil(len(indices) / effective_bins))
            for query_index, scores in enumerate(run["scores"]):
                bins = []
                for start in range(0, len(indices), size):
                    group = indices[start:start + size]
                    values = scores[group]
                    bins.append({"start_order": start, "end_order": start + len(group) - 1, "count": len(group),
                                 "min": float(values.min()), "mean": float(values.mean()), "max": float(values.max()),
                                 "passage_id": run["passages"][group[int(np.argmax(values))]]["passage_id"]})
                results.append({"book_id": book["book_id"], "title": book["title"], "query_index": query_index,
                                "total_count": len(indices), "aggregation": "contiguous_source_order_min_mean_max", "bins": bins,
                                "label": "Every passage scored; consecutive source-order bins show minimum, mean and maximum."})
        return results

    @staticmethod
    def _disagreement(runs: list[dict], settings: dict) -> dict:
        if len(runs) != 2:
            return {"available": False, "reason": "Choose a separately indexed second model to compare ranks."}
        if canonical(normalized_model_space(runs[0]["model"])) == canonical(normalized_model_space(runs[1]["model"])):
            return {"available": False, "reason": "Both runs use the same exact embedding model."}
        a, b = runs
        ai = {p["passage_id"]: i for i, p in enumerate(a["passages"])}
        bi = {p["passage_id"]: i for i, p in enumerate(b["passages"])}
        shared_universe = set(ai) & set(bi)
        if not shared_universe:
            return {"available": False, "reason": "The indexes contain no identical source passages and offsets."}
        # Compare on exactly the same eligible universe. Original run ranks remain
        # available separately; no score-space alignment or raw-score subtraction.
        ordered = [pid for pid in ai if pid in shared_universe]
        book_sources = [a["passages"][ai[pid]]["source_id"] for pid in ordered]
        ar = stable_ranks(a["scores"][:, [ai[p] for p in ordered]], book_sources, settings["retrieval_mode"])
        br = stable_ranks(b["scores"][:, [bi[p] for p in ordered]], book_sources, settings["retrieval_mode"])
        queries = []
        for q in range(len(settings["queries"])):
            aset = {p for i, p in enumerate(ordered) if ar[q, i] <= settings["top_k"]}
            bset = {p for i, p in enumerate(ordered) if br[q, i] <= settings["top_k"]}
            union, overlap = aset | bset, aset & bset
            items = [{"passage_id": p, "rank_a": int(ar[q, i]), "rank_b": int(br[q, i]), "shared": p in overlap,
                      "book_id": a["passages"][ai[p]]["book_id"], "source_id": a["passages"][ai[p]]["source_id"],
                      "title": a["passages"][ai[p]]["title"], "section_label": a["passages"][ai[p]]["section_label"]}
                     for i, p in enumerate(ordered) if p in union]
            items.sort(key=lambda item: (min(item["rank_a"], item["rank_b"]), item["passage_id"]))
            queries.append({"query_id": f"query-{q}", "overlap_count": len(overlap), "union_count": len(union),
                            "jaccard": len(overlap) / len(union) if union else 1.0,
                            "overlap_at_k": len(overlap) / min(len(aset), len(bset)) if aset and bset else 0.0,
                            "result_count_a": len(aset), "result_count_b": len(bset), "items": items})
        return {"available": True, "matched_passage_count": len(ordered), "unmatched_a": len(ai) - len(ordered),
                "unmatched_b": len(bi) - len(ordered), "queries": queries,
                "label": "Ranks recomputed on identical source passages shared by both models; compare ranks and membership, not cosine magnitudes."}

    def passage(self, experiment_id: str, passage_id: str) -> dict:
        experiment = self.experiments.get(experiment_id, evidence=True)
        found = None
        measures = []
        for model_index, run in enumerate(experiment["evidence"]["runs"]):
            position = next((i for i, p in enumerate(run["passages"]) if p["passage_id"] == passage_id), None)
            if position is None:
                measures.append({"model_index": model_index, "available": False})
                continue
            found = found or run["passages"][position]
            measures.append({"model_index": model_index, "available": True, "model": run["model"],
                             "scores": [row[position] for row in run["scores"]], "ranks": [row[position] for row in run["ranks"]]})
        if found is None:
            raise WispError("analysis_passage_not_found", "This passage does not belong to the frozen experiment.", status_code=404)
        book = next(book for run in experiment["evidence"]["runs"] for book in run["books"] if book["book_id"] == found["book_id"])
        return {**found, "metadata": book["metadata"], "metadata_revision": book["metadata_revision"],
                "measures": measures, "queries": experiment["queries"], "retrieval_mode": experiment["settings"]["retrieval_mode"],
                "evidence_status": "Frozen exact passage and scores; no live model required."}

    def passages(self, experiment_id: str, *, offset: int = 0, limit: int = 50, book_id: str | None = None) -> dict:
        if type(offset) is not int or offset < 0 or type(limit) is not int or not 1 <= limit <= 100:
            raise WispError("invalid_analysis_page", "Passage pages support 1–100 entries and a nonnegative offset.", status_code=422)
        self.experiments._require_experiment(experiment_id)
        experiment = self.experiments.get_document(experiment_id)
        passages = list({p["passage_id"]: p for run in experiment["evidence"]["runs"] for p in run["passages"]
                         if book_id is None or p["book_id"] == book_id}.values())
        result = {"passages": passages[offset:offset + limit], "offset": offset, "limit": limit, "total": len(passages)}
        if len(canonical(result)) > MAX_PUBLIC_BYTES:
            raise WispError("analysis_payload_limit", "This passage page exceeds 8 MiB. Request fewer passages per page.", status_code=413)
        return result

    def _frozen_run_vectors(self, run: dict, check: Callable = lambda: None) -> np.ndarray:
        matrices = []
        for index in run["indexes"]:
            check()
            if self.store.artifact_checksums(index["book_id"]) != index["artifact_sha256"]:
                raise WispError("analysis_index_changed", "The original vectors changed. Frozen text, scores and coordinates remain available.", status_code=409)
            cached = self.store.load(index["book_id"])
            if self.store.artifact_checksums(index["book_id"]) != index["artifact_sha256"]:
                raise WispError("analysis_index_changed", "The original vectors changed while they were loading. Frozen text, scores and coordinates remain available.", status_code=409)
            matrices.append(validate_and_normalize(cached.vectors, expected_rows=len(cached.paragraphs), expected_dimension=run["model"]["dimension"]))
        check()
        return np.concatenate(matrices)

    def neighbors(self, experiment_id: str, passage_id: str, *, model_index: int = 0, k: int = 10, dimensions: int = 2) -> dict:
        if type(k) is not int or not 1 <= k <= 50:
            raise WispError("invalid_neighbor_limit", "Choose 1–50 neighbors.", status_code=422)
        if type(dimensions) is not int or dimensions not in (2, 3):
            raise WispError("invalid_projection_dimension", "Choose the displayed 2D or 3D projection.", status_code=422)
        experiment = self.experiments.get(experiment_id, evidence=True)
        run = self._run_at(experiment, model_index)
        positions = {p["passage_id"]: i for i, p in enumerate(run["passages"])}
        if passage_id not in positions:
            raise WispError("analysis_passage_not_found", "This passage is absent from the selected model.", status_code=404)
        key = "neighbors-" + digest({"experiment": experiment["experiment_sha256"], "passage": passage_id, "model": model_index, "k": k, "dimensions": dimensions})
        try:
            result = self.experiments.get_document(key)
            if result.get("cache_key") != key:
                raise WispError("analysis_neighbor_cache_changed", "The neighbor cache has a mismatched identity.", status_code=409)
            result["cached"] = True
            return result
        except WispError as exc:
            if exc.code != "experiment_not_found":
                raise
        origin = self._compatible_origin(experiment)
        if origin is not None:
            origin_key = "neighbors-" + digest({"experiment": origin["experiment_sha256"], "passage": passage_id,
                                                  "model": model_index, "k": k, "dimensions": dimensions})
            try:
                original_neighbors = self.experiments.get_document(origin_key)
            except WispError as exc:
                if exc.code != "experiment_not_found":
                    raise
            else:
                result = {**original_neighbors, "cache_key": key, "experiment_id": experiment_id,
                          "inherited_neighbor_cache_key": origin_key, "origin_experiment_id": origin["experiment_id"], "cached": True}
                self.experiments.put_document(key, result)
                return result
        compact_ids = [p["passage_id"] for p in experiment["passages"]]
        projection = experiment["runs"][model_index]["projection"]["coordinates"]
        complete_map = experiment.get("exploration_version") == 1
        if complete_map:
            saved_projection = self._explore()._projection(experiment)
            compact_ids, projection = saved_projection["passage_ids"], saved_projection["coordinates"]
        projected = []
        if passage_id in compact_ids:
            anchor = projection[compact_ids.index(passage_id)]
            if anchor is not None:
                projected = sorted([{"passage_id": pid, "distance": float(np.linalg.norm(np.asarray(point[:dimensions]) - anchor[:dimensions]))}
                                    for pid, point in zip(compact_ids, projection) if point is not None and pid != passage_id],
                                   key=lambda item: (item["distance"], item["passage_id"]))[:k]
                for rank, item in enumerate(projected, 1):
                    item["rank"] = rank
        result = {"cache_key": key, "passage_id": passage_id, "model_index": model_index, "k": k, "projected_neighbors": projected,
                  "projection_scope": f"{'Complete displayed corpus' if complete_map else 'Displayed sample'}, Euclidean distance in {dimensions} PCA coordinates.", "dimensions": dimensions,
                  "original_scope": "All eligible passages in this model, exact cosine similarity.", "cached": False}
        try:
            matrix = self._frozen_run_vectors(run)
        except WispError as exc:
            result.update(available=False, reason=exc.message, original_neighbors=[], overlap_count=None)
            return result
        scores = np.clip(matrix @ matrix[positions[passage_id]], -1, 1)
        order = [i for i in np.argsort(-scores, kind="stable").tolist() if i != positions[passage_id]][:k]
        original = [{"passage_id": run["passages"][i]["passage_id"], "score": float(scores[i]), "rank": rank}
                    for rank, i in enumerate(order, 1)]
        result.update(available=True, original_neighbors=original,
                      overlap_count=len({x["passage_id"] for x in original} & {x["passage_id"] for x in projected}))
        self.experiments.put_document(key, result)
        return result

    @staticmethod
    def _run_at(experiment: dict, model_index: int) -> dict:
        runs = experiment["evidence"]["runs"]
        if type(model_index) is not int or not 0 <= model_index < len(runs):
            raise WispError("invalid_analysis_model", "Choose a model belonging to this experiment.", status_code=422)
        return runs[model_index]

    def context(self, experiment_id: str, passage_id: str, options: dict, *, check: Callable = lambda: None) -> dict:
        model_index, query_index = options.get("model_index", 0), options.get("query_index", 0)
        sentence_index, reference_k = options.get("sentence_index"), options.get("reference_k", 10)
        if (sentence_index is not None and (type(sentence_index) is not int or sentence_index < 0)) or type(reference_k) is not int or not 1 <= reference_k <= 50:
            raise WispError("invalid_context_settings", "Choose a nonnegative sentence and 1–50 fixed references.", status_code=422)
        experiment = self.experiments.get(experiment_id, evidence=True)
        if type(query_index) is not int or not 0 <= query_index < len(experiment["queries"]):
            raise WispError("invalid_context_query", "Choose a probe belonging to this experiment.", status_code=422)
        run = self._run_at(experiment, model_index)
        anchor = next((p for p in run["passages"] if p["passage_id"] == passage_id), None)
        if anchor is None:
            raise WispError("analysis_passage_not_found", "This passage is absent from the selected model.", status_code=404)
        if sentence_index is None:
            sentence_index = anchor["source"].get("sentence_start", 0)
        anchor_book = next(book for book in run["books"] if book["book_id"] == anchor["book_id"])
        boundary_model = anchor_book.get("chunking", {}).get("sentence_model_identity", "legacy-unspecified")
        key_settings = {"experiment_sha256": experiment["experiment_sha256"], "passage_id": passage_id,
                        "model_index": model_index, "query_index": query_index, "sentence_index": sentence_index,
                        "reference_k": reference_k, "boundary_model": boundary_model, "version": 1}
        key = "context-" + digest(key_settings)
        try:
            result = self.experiments.get_document(key)
            result["cached"] = True
            return result
        except WispError as exc:
            if exc.code != "experiment_not_found":
                raise
        origin = self._compatible_origin(experiment)
        if origin is not None:
            original_settings = {**key_settings, "experiment_sha256": origin["experiment_sha256"]}
            original_key = "context-" + digest(original_settings)
            try:
                original_context = self.experiments.get_document(original_key)
            except WispError as exc:
                if exc.code != "experiment_not_found":
                    raise
            else:
                if original_context.get("experiment_id") != origin["experiment_id"] or original_context.get("settings") != original_settings:
                    raise WispError("analysis_context_cache_changed", "The inherited context cache has mismatched settings.", status_code=409)
                result = {**original_context, "context_id": key, "experiment_id": experiment_id, "settings": key_settings,
                          "inherited_context_id": original_key, "origin_experiment_id": origin["experiment_id"], "cached": True}
                check()
                self.experiments.put_document(key, result)
                return result
        # Partition chunks preserve every character; require contiguity explicitly.
        parents = []
        by_parent = defaultdict(list)
        for p in run["passages"]:
            if p["book_id"] == anchor["book_id"] and p["section_id"] == anchor["section_id"]:
                by_parent[p["paragraph_id"]].append(p)
        for parent_id, children in by_parent.items():
            children.sort(key=lambda p: p["source"].get("paragraph_char_start", 0))
            cursor, text = 0, ""
            for child in children:
                start = child["source"].get("paragraph_char_start", 0)
                end = child["source"].get("paragraph_char_end", len(child["text"]))
                if start != cursor or end - start != len(child["text"]):
                    raise WispError("context_boundaries_unavailable", "The saved chunks cannot reconstruct this paragraph exactly.", status_code=409)
                text += child["text"]
                cursor = end
            parents.append({"paragraph_id": parent_id, "text": text, "source_order": children[0]["source_order"],
                            "source": children[0]["source"]})
        parents.sort(key=lambda p: p["source_order"])
        parent_position = next(i for i, p in enumerate(parents) if p["paragraph_id"] == anchor["paragraph_id"])
        parent = parents[parent_position]
        if len(parent["text"]) > 20_000:
            raise WispError("context_text_limit", "Context experiments support parent paragraphs up to 20,000 characters.", status_code=413)
        actual_boundary_model = self.engine._sentence_model_identity()
        if boundary_model != "legacy-unspecified" and actual_boundary_model != boundary_model:
            raise WispError("context_boundary_model_changed", "The sentence analyzer differs from this index. Existing context snapshots remain available; re-index to run new context experiments.", status_code=409)
        boundaries = self.engine._sentence_boundaries([parent["text"]])[0]
        if sentence_index >= len(boundaries):
            raise WispError("invalid_context_sentence", "This paragraph has fewer sentences than the requested position.", status_code=422)
        start, end = boundaries[sentence_index]
        nearby = parents[max(0, parent_position - 1):parent_position + 2]
        versions = [
            {"kind": "sentence", "label": f"Sentence {sentence_index + 1}", "text": parent["text"][start:end],
             "segments": [{"paragraph_id": parent["paragraph_id"], "start": start, "end": end, "text": parent["text"][start:end]}]},
            {"kind": "paragraph", "label": "Exact parent paragraph", "text": parent["text"],
             "segments": [{"paragraph_id": parent["paragraph_id"], "start": 0, "end": len(parent["text"]), "text": parent["text"]}]},
            {"kind": "expanded", "label": "Parent and available adjacent paragraphs", "text": "\n\n".join(p["text"] for p in nearby),
             "segments": [{"paragraph_id": p["paragraph_id"], "start": 0, "end": len(p["text"]), "text": p["text"]} for p in nearby],
             "join_separator": "\n\n"},
        ]
        if any(len(v["text"]) > 30_000 for v in versions):
            raise WispError("context_text_limit", "The expanded context exceeds 30,000 characters. Choose another source moment.", status_code=413)
        check()
        matrix = self._frozen_run_vectors(run)
        provider = self._provider(run["model"])
        document_vectors = self._context_vectors(provider, run["model"], [v["text"] for v in versions], check)
        check()
        query = experiment["queries"][query_index]
        query_vector = validate_and_normalize([provider.embed_query(query["text"])], expected_rows=1, expected_dimension=matrix.shape[1])[0]
        if str(provider.model_identity()) != run["model"]["identity"]:
            raise WispError("model_identity_changed", "The embedding model changed during context scoring.", status_code=409)
        # A single reference set from the original frozen query is used for every
        # text version. Version embeddings do not alter collection matrices/maps.
        reference_order = np.argsort(-np.asarray(run["scores"][query_index]), kind="stable")[:reference_k]
        reference_ids = [run["passages"][i]["passage_id"] for i in reference_order]
        for version, vector in zip(versions, document_vectors):
            version["version_id"] = "version-" + digest({"model": run["model"], "text": version["text"]})[:32]
            version["score"] = float(np.clip(vector @ query_vector, -1, 1))
            version["reference_scores"] = [{"passage_id": run["passages"][i]["passage_id"], "score": float(np.clip(matrix[i] @ vector, -1, 1))} for i in reference_order]
            version["boundary_note"] = "End-exclusive Unicode offsets within each canonical parent paragraph; expanded contexts insert the disclosed blank-line separator."
        result = {"context_id": key, "experiment_id": experiment_id, "passage_id": passage_id, "model_index": model_index,
                  "model": run["model"], "query": query, "settings": key_settings, "versions": versions,
                  "boundary_model": actual_boundary_model,
                  "sentence_count": len(boundaries), "reference": {"passage_ids": reference_ids, "fixed": True,
                    "label": "Fixed top passages from the original query, combined across this model run; every context version compared to the same vectors."},
                  "neighbors": [p for p in run["passages"] if p["book_id"] == anchor["book_id"] and p["paragraph_id"] in {v["paragraph_id"] for v in nearby}][:100], "cached": False}
        check()
        if len(canonical(result)) > MAX_PUBLIC_BYTES:
            raise WispError("analysis_payload_limit", "This context result exceeds 8 MiB. Select a shorter source context.", status_code=413)
        self.experiments.put_document(key, result)
        return result

    def _context_vectors(self, provider: Any, model: dict, texts: list[str], check: Callable) -> np.ndarray:
        rows = []
        for text in texts:
            check()
            text_digest = hashlib.sha256(text.encode("utf-8")).hexdigest()
            key = "contextvector-" + digest({"model": normalized_model_space(model), "text_sha256": text_digest, "task": "document"})
            try:
                payload = self.experiments.get_document(key)
                if (payload.get("text_sha256") != text_digest
                        or canonical(normalized_model_space(payload.get("model", {}))) != canonical(normalized_model_space(model))):
                    raise WispError("analysis_context_cache_changed", "The context-vector cache has a mismatched text or model identity.", status_code=409)
                vector = validate_and_normalize([payload["vector"]], expected_rows=1, expected_dimension=model["dimension"])[0]
            except WispError as exc:
                if exc.code != "experiment_not_found":
                    raise
                vector = validate_and_normalize(provider.embed_documents([text]), expected_rows=1, expected_dimension=model["dimension"])[0]
                if str(provider.model_identity()) != model["identity"]:
                    raise WispError("model_identity_changed", "The embedding model changed while scoring context.", status_code=409)
                self.experiments.put_document(key, {"model": model, "text_sha256": text_digest, "vector": vector.tolist()})
            rows.append(vector)
        return np.asarray(rows, dtype=np.float32)

    def _compatible_origin(self, experiment: dict) -> dict | None:
        origin_id = experiment.get("origin_experiment_id")
        if not isinstance(origin_id, str) or origin_id == experiment["experiment_id"]:
            return None
        try:
            origin = self.experiments.get(origin_id, evidence=True)
        except WispError as exc:
            if exc.code == "experiment_not_found":
                return None
            raise
        # A named save may change only presentation/name/pins. Reuse no derived
        # computation unless its exact scientific inputs/evidence remain equal.
        if any(digest(origin.get(key)) != digest(experiment.get(key)) for key in ("evidence", "queries", "settings")):
            raise WispError("analysis_origin_mismatch", "This saved experiment differs from its claimed source run. Cached results were not reused.", status_code=409)
        return origin
