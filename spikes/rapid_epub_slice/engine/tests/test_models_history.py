from copy import deepcopy
from dataclasses import replace
import hashlib
import json
import sqlite3

import numpy as np
import pytest
from fastapi.testclient import TestClient

from wisp_slice.constants import POLICY_VERSION
from wisp_slice.embeddings import OllamaEmbedder, NOMIC_PROFILE, MXBAI_PROFILE, validate_and_normalize
from wisp_slice.library import LibraryStore
from wisp_slice.engine import WispEngine
from wisp_slice.errors import WispError
from wisp_slice.retrieval_history import RetrievalHistory
from wisp_slice.service import create_app
from wisp_slice.storage import CacheStore
from .helpers import make_epub, standard_sections
from .test_engine import FakeEmbedder, FakeCandidates, build_engine


class SecondModel(FakeEmbedder):
    model_name = "synthetic-second"
    dimension = 4

    def model_identity(self):
        return "synthetic-second@fixture-v1"

    @staticmethod
    def _vector(text):
        return [0.0, 0.0, 1.0, 1.0] if "blue" in text else [1.0, 0.0, 0.0, 1.0]


def indexed(tmp_path):
    engine, provider = build_engine(tmp_path)
    second = SecondModel()
    engine.model_providers["second"] = second
    source = make_epub(tmp_path / "synthetic.epub", standard_sections())
    inspection = engine.inspect_book(str(source))
    ids = [section["id"] for section in inspection["sections"] if section["selected_by_default"]]
    result = engine.index_book(str(source), ids, inspection["book"]["inspection_id"])
    return engine, result["book"]["book_id"], source, second


def test_model_task_preparation_and_legacy_identity():
    class Client:
        def __init__(self):
            self.calls = []

        def list(self):
            return {"models": [{"model": NOMIC_PROFILE.name, "digest": "known"},
                               {"model": MXBAI_PROFILE.name, "digest": "second"}]}

        def embed(self, **kwargs):
            self.calls.append(kwargs)
            size = 768 if kwargs["model"] == NOMIC_PROFILE.name else 1024
            return {"embeddings": [[1.0] * size for _ in kwargs["input"]]}

    client = Client()
    nomic = OllamaEmbedder(client)
    assert nomic.model_identity() == "nomic-embed-text:latest@known"
    nomic.embed_query("  Exact\nprobe  ")
    assert client.calls[-1]["input"] == ["search_query:   Exact\nprobe  "]
    mixed = OllamaEmbedder(client, profile=MXBAI_PROFILE)
    mixed.embed_documents(["Exact source"])
    assert client.calls[-1]["input"] == ["Exact source"]
    mixed.embed_query("Exact probe")
    assert client.calls[-1]["input"] == [MXBAI_PROFILE.query_prefix + "Exact probe"]
    assert client.calls[-1]["truncate"] is False
    assert mixed.model_identity() != OllamaEmbedder(client, profile=replace(MXBAI_PROFILE, query_prefix="different: ")).model_identity()
    assert client.calls[-1]["model"] == MXBAI_PROFILE.name


def test_reindex_frozen_passages_reuses_cache_and_preserves_original(tmp_path):
    engine, first, source, second = indexed(tmp_path)
    before = engine.store.artifact_checksums(first)
    source.unlink()  # Comparison needs retained chunks, not the original EPUB.
    result = engine.reindex_passages([first], "second")
    other = result["books"][0]["book_id"]
    assert first != other
    assert engine.store.artifact_checksums(first) == before
    assert engine.store.load(first).paragraphs == engine.store.load(other).paragraphs
    calls = second.document_calls
    assert engine.reindex_passages([first], "second")["books"][0]["book_id"] == other
    assert second.document_calls == calls
    assert engine.run_probe([other], "blue", 2)["model"]["name"] == second.model_name
    with pytest.raises(WispError, match="different embedding model"):
        engine.run_probe([first, other], "blue", 2)
    model = deepcopy(engine.store.load(other).metadata["model"])
    model["configuration"]["query_prefix"] = "invented"
    with pytest.raises(WispError):
        engine.provider_for_model(model)


def test_original_nomic_cache_key_is_unchanged(tmp_path):
    engine, book_id, _, _ = indexed(tmp_path)
    metadata = engine.store.load(book_id).metadata
    original_payload = {"content_sha256": metadata["content_sha256"],
                        "selected_section_ids": metadata["selected_section_ids"],
                        "policy_version": POLICY_VERSION,
                        "model_identity": engine.embedder.model_identity(),
                        "sentences_per_chunk": 0,
                        "sentence_model_identity": engine._sentence_model_identity()}
    digest = hashlib.sha256(json.dumps(original_payload, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    assert engine.store.book_id_for(digest) == book_id


def test_cancelled_comparison_does_not_activate_partial_index(tmp_path):
    engine, first, _, _ = indexed(tmp_path)
    def cancel():
        raise WispError("cancelled", "Cancelled")
    with pytest.raises(WispError):
        engine.reindex_passages([first], "second", check_cancel=cancel)
    assert [row["book_id"] for row in engine.store.list_books()] == [first]


def test_http_history_stays_bound_to_original_probe_and_offline(tmp_path):
    engine, first, _, _ = indexed(tmp_path)
    client = TestClient(create_app(engine))
    a = client.post("/v1/probes/run", json={"book_ids": [first], "probe": " red ", "top_k": 2}).json()
    b = client.post("/v1/probes/run", json={"book_ids": [first], "probe": "blue", "top_k": 2}).json()
    assert a["retrieval_id"] != b["retrieval_id"]
    candidate = a["candidates_by_pos"]["NOUN"][0]
    assert candidate["provenance"][0]["retrieval_id"] == a["retrieval_id"]
    words = [{"kind": "word", "occurrence": 0, "original": "light", "text": "signal", "candidate": candidate}]
    trail = client.post("/v1/composition/trail", json={"occurrences": words}).json()
    assert trail["rows"][0]["history_status"] == "available"
    assert trail["rows"][0]["retrievals"][0]["input_probe"] == " red "
    legacy = deepcopy(words)
    legacy[0]["candidate"].pop("retrieval_id")
    assert client.post("/v1/composition/trail", json={"occurrences": legacy}).json()["rows"][0]["history_status"] == "unavailable"
    forged = deepcopy(words)
    forged[0]["candidate"]["text"] = "invented"
    assert client.post("/v1/composition/trail", json={"occurrences": forged}).json()["rows"][0]["history_status"] == "unavailable"
    mismatch = deepcopy(words)
    mismatch[0]["text"] = "unrelated"
    assert client.post("/v1/composition/trail", json={"occurrences": mismatch}).json()["rows"][0]["history_status"] == "unavailable"
    reopened = RetrievalHistory(engine.store.root)
    assert reopened.get(a["retrieval_id"])["input_probe"] == " red "
    assert reopened.trail(words)["rows"][0]["retrievals"][0]["probe"] == "red"
    with sqlite3.connect(engine.store.root / "retrievals.sqlite3") as connection:
        with pytest.raises(sqlite3.IntegrityError):
            connection.execute("DELETE FROM retrievals")
    assert client.get("/v1/retrievals/../../bad").status_code == 404


def test_history_pages_and_unknown_versions(tmp_path):
    history = RetrievalHistory(tmp_path / "history")
    words = [{"occurrence": n, "text": "word"} for n in range(101)]
    page = history.trail(words, offset=100)
    assert page["total"] == 101 and len(page["rows"]) == 1
    with pytest.raises(WispError):
        history.trail(words, limit=101)
    history.record({}, input_probe="invented", indexes=[], extraction_model="fixture")
    with sqlite3.connect(history.root / "retrievals.sqlite3") as connection:
        connection.execute("PRAGMA user_version=2")
    with pytest.raises(WispError, match="compatible engine"):
        history.get("retrieval-" + "a" * 32)


def test_large_finite_vectors_normalize_without_overflow():
    result = validate_and_normalize([[1e38, 1e38]], expected_rows=1, expected_dimension=2)
    np.testing.assert_allclose(np.linalg.norm(result, axis=1), [1.0], atol=1e-7)
    for vector in ([0, 0], [float("inf"), 1], [float("nan"), 1]):
        with pytest.raises(WispError):
            validate_and_normalize([vector], expected_rows=1, expected_dimension=2)


def test_legacy_and_explicit_nomic_metadata_are_compatible(tmp_path):
    engine, first, _, _ = indexed(tmp_path)
    cached = engine.store.load(first)
    legacy_metadata = deepcopy(cached.metadata)
    legacy_metadata["model"].pop("configuration")
    legacy_id = engine.store.book_id_for("synthetic-legacy-fixture")
    legacy_metadata["book_id"] = legacy_id
    legacy_metadata["content_sha256"] = "b" * 64
    engine.store.save(legacy_id, legacy_metadata, deepcopy(cached.paragraphs), cached.vectors)
    library = LibraryStore(engine.store.root)
    collection = library.save_embedding("Synthetic compatibility", [first, legacy_id])
    assert collection["book_ids"] == [first, legacy_id]
    assert "configuration" not in engine.store.load(legacy_id).metadata["model"]
    assert engine.provider_for_model(legacy_metadata["model"]) is engine.embedder


def test_retrieval_refuses_changed_index_before_history_is_written(tmp_path):
    engine, book_id, _, _ = indexed(tmp_path)
    original = engine.pos_extractor.candidates

    def mutate_after_scoring(matches):
        cached = engine.store.load(book_id)
        cached.metadata["title"] = "Changed during retrieval"
        engine.store.save(book_id, cached.metadata, cached.paragraphs, cached.vectors)
        return original(matches)

    engine.pos_extractor.candidates = mutate_after_scoring
    response = TestClient(create_app(engine)).post("/v1/probes/run", json={"book_ids": [book_id], "probe": "red"})
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "cache_changed"
    assert not (engine.store.root / "retrievals.sqlite3").exists()


def test_comparison_refuses_source_change_during_load(tmp_path, monkeypatch):
    engine, book_id, _, _ = indexed(tmp_path)
    original = engine.store.load

    def racing_load(identifier):
        cached = original(identifier)
        if identifier == book_id:
            metadata = {**cached.metadata, "title": "Changed during loading"}
            engine.store.save(identifier, metadata, cached.paragraphs, cached.vectors)
        return cached

    monkeypatch.setattr(engine.store, "load", racing_load)
    with pytest.raises(WispError, match="changed while comparison inputs"):
        engine.reindex_passages([book_id], "second")


@pytest.mark.parametrize("changes,code", [({"version": 2}, "retrieval_version"),
    ({"retrieval_id": "retrieval-" + "f" * 32}, "retrieval_corrupt")])
def test_retrieval_payload_version_and_identity_are_verified(tmp_path, changes, code):
    history = RetrievalHistory(tmp_path / "private")
    result = history.record({}, input_probe="invented", indexes=[], extraction_model="fixture")
    identifier = result["retrieval_id"]
    result.pop("snapshot_sha256")
    result.update(changes)
    encoded = json.dumps(result, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    with sqlite3.connect(history.root / "retrievals.sqlite3") as connection:
        connection.execute("DROP TRIGGER retrievals_no_update")
        connection.execute("UPDATE retrievals SET payload=?,sha256=? WHERE id=?", (encoded, hashlib.sha256(encoded.encode()).hexdigest(), identifier))
    with pytest.raises(WispError) as error:
        history.get(identifier)
    assert error.value.code == code


def test_trail_byte_pages_retain_exact_rows_without_skipping(tmp_path, monkeypatch):
    history = RetrievalHistory(tmp_path / "private")
    words = [{"occurrence": n, "text": "word" * 50} for n in range(8)]
    monkeypatch.setattr("wisp_slice.retrieval_history.MAX_TRAIL_BYTES", 2000)
    page = history.trail(words)
    assert 0 < len(page["rows"]) < len(words)
    assert page["page_limited_by_bytes"] and page["has_more"]
    next_page = history.trail(words, offset=page["next_offset"])
    assert next_page["rows"][0]["occurrence"] == len(page["rows"])
    assert next_page["rows"][0]["selected_text"] == words[0]["text"]
