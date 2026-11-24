"""Invented EPUBs only; durable preparation must not occupy the save lane."""
import json
import threading

from fastapi.testclient import TestClient
import numpy as np
import pytest

from wisp_slice.engine import WispEngine
from wisp_slice.errors import WispError
from wisp_slice.service import create_app
from wisp_slice.storage import CacheStore

from .helpers import make_epub, prose
from .test_analysis import wait_job
from .test_engine import FakeCandidates, FakeEmbedder
from .test_sources import make_pdf


def setup(tmp_path, embedder=None, count=3):
    engine = WispEngine(store=CacheStore(tmp_path / "private"), embedder=embedder or FakeEmbedder(), pos_extractor=FakeCandidates())
    app = create_app(engine, cache_store=engine.store)
    source = make_epub(tmp_path / "invented.epub", [{"filename": "chapter.xhtml", "label": "Invented chapter",
        "paragraphs": [prose("red") + f" Invented paragraph {i}." for i in range(count)]}])
    inspection = engine.inspect_book(str(source))
    payload = {"path": str(source), "selected_section_ids": [row["id"] for row in inspection["sections"]],
               "expected_inspection_id": inspection["book"]["inspection_id"], "sentences_per_chunk": 0,
               "idempotency_key": "first-preparation"}
    return app, engine, source, payload


def submitted(client, path, payload):
    response = client.post(path, json=payload)
    assert response.status_code == 202, response.text
    return response.json()


def group_selection(app, engine, source, tmp_path):
    library = app.state.library_store
    first = library.import_source(str(source))
    second_file = make_epub(tmp_path / "second.epub", [{"filename": "chapter.xhtml", "label": "Second invented chapter", "paragraphs": [prose("blue")]}])
    second = library.import_source(str(second_file))
    group = library.create_group("Invented pair", "book", member_ids=[first["source_id"], second["source_id"]])
    reviews = []
    for book in (first, second):
        inspection = engine.inspect_book(book["source_path"])
        reviews.append({"source_id": book["source_id"], "selected_section_ids": [row["id"] for row in inspection["sections"]],
                        "expected_inspection_id": inspection["book"]["inspection_id"]})
    return group, {"expected_revision": group["revision"], "sources": reviews, "sentences_per_chunk": 0, "idempotency_key": "group-preparation"}


def test_book_result_and_cache_identity_match_legacy_and_completed_replay_is_offline(tmp_path):
    app, engine, source, payload = setup(tmp_path)
    legacy = WispEngine(store=CacheStore(tmp_path / "legacy"), embedder=FakeEmbedder(), pos_extractor=FakeCandidates())
    expected = legacy.index_book(str(source), payload["selected_section_ids"], payload["expected_inspection_id"])
    with TestClient(app) as client:
        job = submitted(client, "/v1/books/index/jobs", payload)
        completed = wait_job(app.state.analysis_service, job["job_id"])
        assert completed["status"] == "completed", completed
        assert completed["result"] == expected
        assert app.state.analysis_service.durable.events(job["job_id"])["events"][-1]["event_type"] == "completed"
    source.unlink()
    engine.embedder.model_identity = lambda: (_ for _ in ()).throw(AssertionError("Completed replay must be offline"))
    reopened = create_app(engine, cache_store=engine.store)
    with TestClient(reopened) as client:
        replay = submitted(client, "/v1/books/index/jobs", payload)
        assert replay["job_id"] == completed["job_id"] and replay["result"] == expected


@pytest.mark.parametrize("format_name", ["txt", "pdf"])
def test_new_source_formats_durable_preparation_and_completed_offline_replay(tmp_path, format_name):
    app, engine, _, _ = setup(tmp_path)
    path = tmp_path / ("New invented source." + format_name)
    if format_name == "txt":
        path.write_bytes(b"Red planet.\r\n\r\nBlue moon.\r\n")
    else:
        make_pdf(path)
    inspected = engine.inspect_book(str(path))
    payload = {"path": str(path), "selected_section_ids": [s["id"] for s in inspected["sections"] if s["selected_by_default"]],
               "expected_inspection_id": inspected["book"]["inspection_id"], "sentences_per_chunk": 0,
               "idempotency_key": "new-format-preparation"}
    with TestClient(app) as client:
        job = submitted(client, "/v1/books/index/jobs", payload)
        completed = wait_job(app.state.analysis_service, job["job_id"])
        assert completed["status"] == "completed", completed
        book_id = completed["result"]["book"]["book_id"]
        frozen = engine.store.load(book_id)
        assert frozen.metadata["format"] == format_name
        assert all(p["source"]["extraction_id"] == inspected["book"]["extraction"]["extraction_id"] for p in frozen.paragraphs)
    path.unlink()
    engine.embedder.model_identity = lambda: (_ for _ in ()).throw(AssertionError("Offline replay must not use a model"))
    reopened = create_app(engine, cache_store=engine.store)
    with TestClient(reopened) as client:
        replay = submitted(client, "/v1/books/index/jobs", payload)
        assert replay["result"] == completed["result"]


def test_mixed_epub_txt_pdf_group_keeps_independent_source_provenance(tmp_path):
    app, engine, epub, _ = setup(tmp_path)
    text = tmp_path / "Invented.txt"
    text.write_text("Red passage.\n\nBlue passage.", encoding="utf-8")
    pdf = make_pdf(tmp_path / "Invented.pdf")
    sources = [app.state.library_store.import_source(str(path)) for path in (epub, text, pdf)]
    group = app.state.library_store.create_group("Mixed invented formats", "book", member_ids=[source["source_id"] for source in sources])
    reviews = []
    for source in sources:
        review = engine.inspect_book(source["source_path"])
        reviews.append({"source_id": source["source_id"], "expected_inspection_id": review["book"]["inspection_id"],
                        "selected_section_ids": [s["id"] for s in review["sections"] if s["selected_by_default"]]})
    with TestClient(app) as client:
        job = submitted(client, f"/v1/library/groups/{group['group_id']}/index/jobs", {
            "sources": reviews, "expected_revision": group["revision"], "sentences_per_chunk": 1,
            "idempotency_key": "mixed-source-group"})
        completed = wait_job(app.state.analysis_service, job["job_id"])
        assert completed["status"] == "completed", completed
        assert [b["source_id"] for b in completed["result"]["books"]] == [s["source_id"] for s in sources]
        assert [engine.store.load(b["book_id"]).metadata.get("format", "epub") for b in completed["result"]["books"]] == ["epub", "txt", "pdf"]


def test_preparation_preflight_refuses_invalid_model_vector_before_embedding(tmp_path):
    class NotReady(FakeEmbedder):
        def embed_query(self, probe):
            return np.array([float("nan"), 0, 1], dtype=np.float32)
    provider = NotReady()
    app, engine, _, payload = setup(tmp_path, provider)
    with TestClient(app) as client:
        job = submitted(client, "/v1/books/index/jobs", payload)
        failed = wait_job(app.state.analysis_service, job["job_id"])
        assert failed["status"] == "failed", failed
        assert provider.document_calls == 0 and not engine.store.list_books()


def test_embedding_batches_allow_saves_and_cancel_without_partial_index(tmp_path):
    started, release = threading.Event(), threading.Event()
    class Held(FakeEmbedder):
        def embed_documents(self, texts):
            assert len(texts) <= 32
            started.set()
            assert release.wait(5)
            return super().embed_documents(texts)
    app, engine, _, payload = setup(tmp_path, Held(), count=70)
    with TestClient(app) as client:
        job = submitted(client, "/v1/books/index/jobs", payload)
        assert started.wait(3)
        try:
            saved = client.post("/v1/projects", json={"name": "Saved during invented embedding"})
            assert saved.status_code == 201, saved.text
            polled = client.get("/v1/jobs/" + job["job_id"]).json()
            assert polled["status"] == "running"
            assert client.delete("/v1/jobs/" + job["job_id"]).json()["cancel_requested"]
        finally:
            release.set()
        cancelled = wait_job(app.state.analysis_service, job["job_id"])
        assert cancelled["status"] == "cancelled"
        assert engine.embedder.document_calls == 1
        assert engine.store.list_books() == []
        retry = submitted(client, "/v1/jobs/" + job["job_id"] + "/retry", {"idempotency_key": "retry-batches"})
        completed = wait_job(app.state.analysis_service, retry["job_id"])
        assert completed["status"] == "completed", completed
        assert engine.embedder.document_calls == 4  # cancelled first batch, then all three verified batches


def test_group_retry_reuses_only_verified_complete_books(tmp_path):
    class FailSecond(FakeEmbedder):
        failed = False
        def embed_documents(self, texts):
            if self.document_calls == 1 and not self.failed:
                self.failed = True
                raise WispError("embedding_failed", "Invented provider interruption.", status_code=503)
            return super().embed_documents(texts)
    app, engine, source, _ = setup(tmp_path, FailSecond())
    group, payload = group_selection(app, engine, source, tmp_path)
    path = "/v1/library/groups/" + group["group_id"] + "/index/jobs"
    with TestClient(app) as client:
        job = submitted(client, path, payload)
        failed = wait_job(app.state.analysis_service, job["job_id"])
        assert failed["status"] == "failed", failed
        books = engine.store.list_books()
        assert len(books) == 1
        checkpoint = engine.store.artifact_checksums(books[0]["book_id"])
        retry = submitted(client, "/v1/jobs/" + job["job_id"] + "/retry", {"idempotency_key": "retry-group"})
        completed = wait_job(app.state.analysis_service, retry["job_id"])
        assert completed["status"] == "completed", completed
        assert completed["result"]["books"][0]["cache_hit"]
        assert completed["result"]["group"] == group
        assert engine.store.artifact_checksums(books[0]["book_id"]) == checkpoint
        assert engine.embedder.document_calls == 2
        assert app.state.library_store.list_embeddings() == []


@pytest.mark.parametrize("change", ["source", "model", "sentence_model"])
def test_interrupted_retry_rejects_changed_original_fingerprint(tmp_path, change):
    app, engine, source, payload = setup(tmp_path)
    payload["model_key"] = None
    service = app.state.analysis_service
    job, _ = service.durable.create("book_index", payload, app.state.indexing_jobs.book_fingerprint(payload), key=payload["idempotency_key"])
    service.durable.update(job["job_id"], event="started", status="running")
    service.initialize()
    assert service.get_job(job["job_id"])["status"] == "interrupted"
    if change == "source":
        source.write_bytes(source.read_bytes() + b"invented new source bytes")
    elif change == "model":
        engine.embedder.model_identity = lambda: "nomic-embed-text:latest@changed"
    else:
        engine.pos_extractor.sentence_model_identity = lambda: "en_core_web_sm@changed"
    with TestClient(app) as client:
        response = client.post("/v1/jobs/" + job["job_id"] + "/retry", json={"idempotency_key": "changed-retry"})
        assert response.status_code == 409, response.text
        assert engine.embedder.document_calls == 0


def test_group_metadata_change_during_embedding_fails_without_mislabeling_result(tmp_path):
    started, release = threading.Event(), threading.Event()
    class Held(FakeEmbedder):
        def embed_documents(self, texts):
            started.set()
            assert release.wait(5)
            return super().embed_documents(texts)
    app, engine, source, _ = setup(tmp_path, Held())
    group, payload = group_selection(app, engine, source, tmp_path)
    with TestClient(app) as client:
        job = submitted(client, "/v1/library/groups/" + group["group_id"] + "/index/jobs", payload)
        assert started.wait(3)
        try:
            first_id = payload["sources"][0]["source_id"]
            app.state.library_store.update_source(first_id, title="Changed invented title", authors=[], metadata={}, expected_revision=1)
        finally:
            release.set()
        failed = wait_job(app.state.analysis_service, job["job_id"])
        assert failed["status"] == "failed" and failed["error"]["code"] == "job_inputs_changed", failed
        assert "result" not in failed
        assert client.post("/v1/jobs/" + job["job_id"] + "/retry", json={"idempotency_key": "retry-changed-card"}).status_code == 409


@pytest.mark.parametrize("artifact", ["paragraphs", "vectors"])
def test_changed_complete_checkpoint_is_refused_without_overwriting(tmp_path, artifact):
    app, engine, _, payload = setup(tmp_path)
    with TestClient(app) as client:
        first = submitted(client, "/v1/books/index/jobs", payload)
        result = wait_job(app.state.analysis_service, first["job_id"])
        assert result["status"] == "completed", result
        book_id = result["result"]["book"]["book_id"]
        directory = engine.store.root / "books" / book_id
        if artifact == "paragraphs":
            path = directory / "paragraphs.json"
            rows = json.loads(path.read_text())
            rows[0]["text"] = "Different invented text."
            path.write_text(json.dumps(rows), encoding="utf-8")
        else:
            path = directory / "vectors.npy"
            matrix = np.load(path)
            matrix[0] = [0, 1, 0]
            np.save(path, matrix)
        changed_bytes = path.read_bytes()
        second = submitted(client, "/v1/books/index/jobs", {**payload, "idempotency_key": "verify-checkpoint"})
        failed = wait_job(app.state.analysis_service, second["job_id"])
        assert failed["status"] == "failed" and failed["error"]["code"] in {"cache_changed", "cache_corrupt"}, failed
        assert path.read_bytes() == changed_bytes
        assert engine.embedder.document_calls == 1


def test_initial_job_validates_reviews_and_allows_readonly_paged_history(tmp_path):
    app, engine, _, payload = setup(tmp_path)
    with TestClient(app) as client:
        assert client.post("/v1/books/index/jobs", json={**payload, "unknown": True}).status_code == 422
        assert client.post("/v1/books/index/jobs", json={**payload, "sentences_per_chunk": True}).status_code == 422
        bad = submitted(client, "/v1/books/index/jobs", {**payload, "selected_section_ids": ["unknown"]})
        failed = wait_job(app.state.analysis_service, bad["job_id"])
        assert failed["status"] == "failed" and failed["error"]["code"] == "unknown_section"
        assert engine.embedder.document_calls == 0
        good = submitted(client, "/v1/books/index/jobs", {**payload, "idempotency_key": "valid-selection"})
        assert wait_job(app.state.analysis_service, good["job_id"])["status"] == "completed"
        with app.state.data_operation_gate.maintenance():
            first = client.get("/v1/jobs?offset=0&limit=1").json()
            second = client.get("/v1/jobs?offset=1&limit=1").json()
            last = client.get("/v1/jobs?offset=2&limit=1").json()
        assert first["jobs"][0]["kind"] == "book_index"
        assert first["jobs"][0]["job_id"] != second["jobs"][0]["job_id"]
        assert first["next_offset"] == 1 and second["next_offset"] == 2 and last["next_offset"] == -1


def test_provider_changes_between_worker_preflight_and_handler_cannot_relabel_job(tmp_path):
    app, engine, _, payload = setup(tmp_path)
    service = app.state.analysis_service
    original = app.state.indexing_jobs.book
    def changed_provider(request, check, progress):
        engine.embedder.model_identity = lambda: "nomic-embed-text:latest@different-exact-build"
        return original(request, check, progress)
    service._handlers["book_index"] = changed_provider
    with TestClient(app) as client:
        job = submitted(client, "/v1/books/index/jobs", payload)
        failed = wait_job(service, job["job_id"])
        assert failed["status"] == "failed" and failed["error"]["code"] == "job_inputs_changed", failed
        assert "result" not in failed


def test_reopened_interrupted_initial_job_retries_same_verified_selection(tmp_path):
    app, engine, _, payload = setup(tmp_path)
    payload["model_key"] = None
    service = app.state.analysis_service
    job, _ = service.durable.create("book_index", payload, app.state.indexing_jobs.book_fingerprint(payload), key=payload["idempotency_key"])
    service.durable.update(job["job_id"], event="started", status="running")
    service.close()
    reopened = create_app(engine, cache_store=engine.store)
    reopened.state.analysis_service.initialize()
    with TestClient(reopened) as client:
        retry = submitted(client, "/v1/jobs/" + job["job_id"] + "/retry", {"idempotency_key": "restart-retry"})
        completed = wait_job(reopened.state.analysis_service, retry["job_id"])
        assert completed["status"] == "completed" and completed["attempt"] == 2
        events = client.get("/v1/jobs/" + job["job_id"] + "/events").json()["events"]
        assert [event["event_type"] for event in events] == ["queued", "started", "interrupted", "retry_queued", "started", "completed"]


def test_async_can_verify_legacy_complete_cache_without_rewriting_it(tmp_path):
    app, engine, source, payload = setup(tmp_path)
    prior = engine.index_book(str(source), payload["selected_section_ids"], payload["expected_inspection_id"])
    book_id = prior["book"]["book_id"]
    metadata_path = engine.store.root / "books" / book_id / "metadata.json"
    metadata = json.loads(metadata_path.read_text())
    metadata["model"].pop("configuration")  # Original documented Nomic metadata omission.
    metadata_path.write_text(json.dumps(metadata), encoding="utf-8")
    before = engine.store.artifact_checksums(book_id)
    with TestClient(app) as client:
        job = submitted(client, "/v1/books/index/jobs", payload)
        completed = wait_job(app.state.analysis_service, job["job_id"])
        assert completed["status"] == "completed", completed
        assert completed["result"]["book"]["cache_hit"]
        assert engine.store.artifact_checksums(book_id) == before
        assert engine.embedder.document_calls == 1
