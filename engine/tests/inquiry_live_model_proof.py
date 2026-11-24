"""Optional installed-model proof: python -m tests.inquiry_live_model_proof.

Uses only invented source text and temporary storage. Never pulls a model,
touches user books, or changes the running Ollama service configuration.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import tempfile
from urllib.request import urlopen

import numpy as np

from wisp_slice.analysis import AnalysisEngine
from wisp_slice.embeddings import MODEL_PROFILES, OllamaEmbedder
from wisp_slice.engine import WispEngine
from wisp_slice.experiments import ExperimentStore, digest
from wisp_slice.inquiry_analysis import InquiryAnalysis
from wisp_slice.storage import CacheStore
from .test_analysis import cache_book
from .test_engine import FakeCandidates


TEXTS = [
    "The gardener planted young trees beside a stream. Rain touched the leaves and roots.",
    "A factory robot carried steel parts between noisy engines and an assembly conveyor.",
    "Neighbors shared bread at the village table and exchanged stories through the evening.",
    "Alone in a silent room, the traveler watched an empty chair and waited without speaking.",
    "Wildflowers grew around an abandoned machine while birds nested above its rusted gears.",
    "Friends repaired the workshop tools together and discussed their plans for a public garden.",
    "The forest path vanished into moss, wet soil, tangled branches, and deep green shade.",
    "The technician adjusted a metal sensor, measured its voltage, and restarted the electric motor.",
]
AXES = [
    {"label": "Nature to machinery", "negative": "plants and wild forests", "positive": "machines and industry"},
    {"label": "Isolation to companionship", "negative": "isolation and silence", "positive": "community and conversation"},
]


def main():
    with urlopen("http://127.0.0.1:11434/api/tags", timeout=5) as response:
        installed = {row["name"] for row in json.load(response)["models"]}
    profiles = [profile for profile in MODEL_PROFILES.values() if profile.name in installed]
    if not profiles:
        raise SystemExit("No supported embedding model is installed; no model was downloaded.")
    destination = Path(tempfile.mkdtemp(prefix="wisp-inquiry-live-"))
    reports = []
    for profile in profiles:
        provider = OllamaEmbedder(profile=profile)
        model = {"name": provider.model_name, "identity": provider.model_identity(),
                 "dimension": provider.dimension, "configuration": provider.configuration()}
        vectors = provider.embed_documents(TEXTS)
        assert provider.model_identity() == model["identity"]
        store = CacheStore(destination / profile.key)
        engine = WispEngine(store=store, embedder=provider, pos_extractor=FakeCandidates(), model_providers={profile.key: provider})
        analysis = AnalysisEngine(engine, store, ExperimentStore(store.root))
        inquiry = InquiryAnalysis(analysis)
        book = cache_book(store, key="invented-live-proof", source="invented-live-proof", texts=TEXTS, vectors=vectors, model=model)
        manifest = analysis.prepare_map({"book_ids": [book]})
        exp = manifest["experiment_id"]
        original = analysis.map_points(exp)
        query = {"text": "a machine in the garden", "top_k": 4}
        first_query = analysis.preview_query(exp, query)
        before = inquiry.create_probe(exp, {"text": "  A garden grows around our quiet room.\n", "input_role": "draft", "version_label": "Garden draft", "top_k": 4})
        after = inquiry.create_probe(exp, {"text": "  A machine hums beside our shared table.\n", "input_role": "draft", "version_label": "Workshop draft", "top_k": 4})
        lens = inquiry.create_lens(exp, {"name": "Invented concept proof", "axes": AXES})
        pages = inquiry.lens_points(exp, lens["lens_id"])
        saved = inquiry.documents.get_document(lens["lens_id"])
        neg, pos = [np.asarray(saved["evidence"][name], dtype=np.float64) for name in ("negative_vectors", "positive_vectors")]
        source = vectors.astype(np.float64)
        source /= np.linalg.norm(source, axis=1)[:, None]
        expected = source @ pos.T - source @ neg.T
        actual = np.asarray([p["coordinates"] for p in pages["points"]])
        max_error = float(np.max(np.abs(expected - actual[:, :2])))
        assert max_error < 1e-6 and np.array_equal(actual[:, 2], np.zeros(len(TEXTS)))
        assert [{key: axis[key] for key in ("label", "negative", "positive")} for axis in lens["axes"]] == AXES
        assert analysis.map_points(exp) == original
        assert analysis.preview_query(exp, query) == first_query
        markers = inquiry.markers(exp, lens["lens_id"], {"probe_id": before["probe_id"]})
        probe_vector = np.asarray(inquiry.documents.get_document(before["probe_id"])["evidence"]["search_vector"])
        marker_expected = probe_vector @ pos.T - probe_vector @ neg.T
        assert np.allclose(markers["markers"]["search"][:2], marker_expected, atol=1e-6)
        comparison = inquiry.compare(exp, {"before_probe_id": before["probe_id"], "after_probe_id": after["probe_id"]})
        # Completed evidence and coordinates do not depend on the model staying online.
        engine.provider_for_model = lambda _: (_ for _ in ()).throw(AssertionError("This saved read must be offline"))
        assert inquiry.get_probe(before["probe_id"]) == before
        assert inquiry.get_lens(lens["lens_id"]) == lens
        assert inquiry.lens_points(exp, lens["lens_id"]) == pages
        reports.append({"profile": profile.key, "model": model, "corpus_id": manifest["corpus_id"],
            "experiment_id": exp, "base_map_id": manifest["map_id"], "lens_id": lens["lens_id"],
            "probe_ids": [before["probe_id"], after["probe_id"]], "comparison_id": comparison["comparison_id"],
            "source_sha256": hashlib.sha256("\n".join(TEXTS).encode()).hexdigest(),
            "max_coordinate_error": max_error, "axes": lens["axes"], "warnings": lens["warnings"],
            "points": [{"text": text, "coordinates": row.tolist()} for text, row in zip(TEXTS, actual)],
            "probe_lens_marker": markers["markers"], "comparison_counts": comparison["counts"],
            "query_results_sha256": digest(first_query["results"]), "base_pca_unchanged": True,
            "query_ranking_unchanged": True, "saved_offline_read_verified": True})
    report = {"status": "passed", "scope": "Installed-model numerical and saved-evidence proof using eight invented passages only.",
              "semantic_boundary": "This confirms the declared cosine formula, labels, projection compatibility, and preserved ranking; it does not establish that these contrasts are valid interpretations of a literary corpus.",
              "downloaded_models": False, "models": reports}
    path = destination / "inquiry-live-proof.json"
    path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({"status": "passed", "evidence": str(path), "profiles": [r["profile"] for r in reports],
                      "max_coordinate_error": max(r["max_coordinate_error"] for r in reports)}, indent=2))


if __name__ == "__main__":
    main()
