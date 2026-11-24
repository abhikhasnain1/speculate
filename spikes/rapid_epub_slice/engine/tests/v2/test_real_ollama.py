"""Opt-in smoke test against a real local Ollama (SPECULATE_REAL_OLLAMA=1). Never part of the default run."""
import os

import pytest

from wisp_slice.pos import SpacyCandidateExtractor
from wisp_slice.service import create_app
from wisp_slice.storage import CacheStore
from wisp_slice.v2 import SpeculateService
from fastapi.testclient import TestClient

from .conftest import FakeV1Engine, wait_job

pytestmark = pytest.mark.skipif(os.environ.get("SPECULATE_REAL_OLLAMA") != "1", reason="set SPECULATE_REAL_OLLAMA=1 to run")


def test_real_embedding_end_to_end(tmp_path):
    from .test_compose import cycle, mk_group, mk_text, mk_variant, span_of
    sources = tmp_path / "invented"
    sources.mkdir()
    (sources / "harbour.txt").write_bytes(
        b"The grey sea rolled under the pale harbour light. Gulls cried above the cold water.\n\n"
        b"A lonely lighthouse watched the violent waves break against black rocks.")
    (sources / "city.txt").write_bytes(
        b"Fog filled the neon city streets. Taxis hummed past silent towers.\n\n"
        b"Bright signs flickered above the wet pavement while engines whispered.")
    svc = SpeculateService(tmp_path / "data")           # real OllamaEmbedder profiles + real spaCy
    try:
        store = CacheStore(tmp_path / "old")
        app = create_app(FakeV1Engine(store), cache_store=store)
        app.state.speculate = svc
        client = TestClient(app)
        models = client.get("/v2/models").json()
        assert any(m["name"] == "nomic-embed-text:latest" and m["available"] for m in models["models"])
        ids = [s["id"] for s in client.post("/v2/sources/import", json={"paths": [str(p) for p in sorted(sources.iterdir())]}).json()["sources"]]
        r = client.post("/v2/databases", json={"title": "real", "model": "nomic-embed-text:latest", "chunking": {"mode": "paragraph"}, "source_ids": ids})
        assert r.status_code == 202, r.text
        job = wait_job(client, r.json()["job"]["id"], timeout=240)
        assert job["status"] == "completed", job
        db_id = r.json()["database"]["id"]
        db = client.get(f"/v2/databases/{db_id}").json()["database"]
        assert db["dimension"] == 768 and db["chunk_count"] == 4
        top = client.post(f"/v2/databases/{db_id}/query", json={"query": {"kind": "text", "text": "ocean waves and gulls"}, "top_n": 2}).json()
        assert top["results"][0]["source_title"] == "harbour"
        group = mk_group(client, db_id, text="ocean waves and gulls", top_n=2)
        text = "The wind is here."
        v = mk_variant(client, mk_text(client, text, detect_pages=False)["id"])
        r = cycle(client, v["id"], 0, span_of(text, "wind"), group["id"])
        assert r.status_code == 200, r.text
        assert r.json()["variant"]["group_id"] == group["id"] and r.json()["change"]["chunk_id"]
    finally:
        svc.close()


def test_real_embedding_of_a_paragraph_longer_than_the_models_context(tmp_path):
    """F26: one 12,000-character paragraph (Little Brother's afterword was 9,400) used to fail every embedding job."""
    book = tmp_path / "long.txt"
    sentences = " ".join(f"Sentence {n} says that the tide rolled over the grey harbour wall." for n in range(190))
    assert len(sentences) > 12_000
    book.write_bytes(("A short opening paragraph that has enough words to be kept.\n\n" + sentences).encode("utf-8"))
    svc = SpeculateService(tmp_path / "data")
    try:
        store = CacheStore(tmp_path / "old")
        app = create_app(FakeV1Engine(store), cache_store=store)
        app.state.speculate = svc
        client = TestClient(app)
        source = client.post("/v2/sources/import", json={"paths": [str(book)]}).json()["sources"][0]
        r = client.post("/v2/databases", json={"title": "long", "model": "nomic-embed-text:latest",
                                               "chunking": {"mode": "paragraph"}, "source_ids": [source["id"]]})
        job = wait_job(client, r.json()["job"]["id"], timeout=240)
        assert job["status"] == "completed", job
        chunks = client.get(f"/v2/databases/{r.json()['database']['id']}/chunks", params={"limit": 100}).json()["chunks"]
        assert len(chunks) >= 4 and max(len(c["text"]) for c in chunks) <= 4000
    finally:
        svc.close()
