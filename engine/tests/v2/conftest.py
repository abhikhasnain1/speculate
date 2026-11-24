"""Fixtures for the v2 suite. Everything uses a deterministic fake embedder and temp dirs."""
from __future__ import annotations

import hashlib
import re
import threading
import time
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

from wisp_slice.pos import SpacyCandidateExtractor
from wisp_slice.service import create_app
from wisp_slice.storage import CacheStore
from wisp_slice.v2 import SpeculateService


class FakeEmbedder:
    """Bag-of-words hashing embedder: texts sharing words are similar."""
    model_name = "fake-embed"
    dimension = 48

    def __init__(self) -> None:
        self.identity = "fake-embed@1"
        self.gate: threading.Event | None = None
        self.entered = threading.Event()
        self.document_calls = 0

    def model_identity(self) -> str:
        return self.identity

    @staticmethod
    def _vector(text: str) -> np.ndarray:
        vec = np.zeros(FakeEmbedder.dimension, dtype=np.float64)
        for word in re.findall(r"[a-z]+", text.casefold()):
            seed = int.from_bytes(hashlib.sha256(word.encode()).digest()[:8], "big")
            vec += np.random.default_rng(seed).standard_normal(FakeEmbedder.dimension)
        if not vec.any():
            vec[0] = 1.0
        return vec.astype(np.float32)

    def embed_documents(self, texts):
        self.document_calls += 1
        self.entered.set()
        if self.gate is not None:
            self.gate.wait(10)
        return np.stack([self._vector(t) for t in texts])

    def embed_query(self, text):
        return self._vector(text)


@pytest.fixture(scope="session")
def extractor():
    import spacy
    return SpacyCandidateExtractor(spacy.load("en_core_web_sm"))


class FakeV1Engine:
    def __init__(self, store):
        self.store = store

    def health(self):
        return {"ready": True}


@pytest.fixture
def embedder():
    return FakeEmbedder()


@pytest.fixture
def service(tmp_path, embedder, extractor):
    svc = SpeculateService(tmp_path / "speculate-data", embedders={embedder.model_name: embedder}, extractor=extractor)
    yield svc
    svc.close()


@pytest.fixture
def client(tmp_path, service):
    store = CacheStore(tmp_path / "old-v1-root")
    app = create_app(FakeV1Engine(store), cache_store=store)
    app.state.speculate = service
    return TestClient(app)


SEA = ("The grey sea rolled under the pale harbour light. Gulls cried above the cold water.\n\n"
       "A lonely lighthouse watched the violent waves break against black rocks.\n\n"
       "Salt wind carried the sea song across the quiet bay.")
CITY = ("Fog filled the neon city streets. Taxis hummed past silent towers.\n\n"
        "The fog city never slept while engines whispered beneath the rain.\n\n"
        "Bright signs flickered above the wet pavement tonight.")
GARDEN = ("Green leaves opened in the warm garden. Bees drifted between soft flowers.\n\n"
          "An old gardener watered the roses every quiet morning.")


@pytest.fixture
def files(tmp_path):
    folder = tmp_path / "library"
    folder.mkdir()
    out = {}
    for name, body in (("sea", SEA), ("city", CITY), ("garden", GARDEN)):
        path = folder / f"{name}.txt"
        path.write_bytes(body.encode("utf-8"))
        out[name] = path
    return out


def wait_job(client, job_id, timeout=60):
    deadline = time.time() + timeout
    while time.time() < deadline:
        job = client.get(f"/v2/jobs/{job_id}").json()["job"]
        if job["status"] in ("completed", "failed", "cancelled", "interrupted"):
            return job
        time.sleep(0.02)
    raise AssertionError("job did not finish")


def import_sources(client, files, *names):
    r = client.post("/v2/sources/import", json={"paths": [str(files[n]) for n in names]})
    assert r.status_code == 201, r.text
    assert not r.json()["errors"], r.text
    return {s["title"]: s for s in r.json()["sources"]}


@pytest.fixture
def make_db(client, files):
    def make(*names, chunking=None, title="DB", model="fake-embed"):
        sources = import_sources(client, files, *(names or ("sea", "city")))
        r = client.post("/v2/databases", json={"title": title, "model": model,
                                               "chunking": chunking or {"mode": "paragraph"},
                                               "source_ids": [s["id"] for s in sources.values()]})
        assert r.status_code == 202, r.text
        job = wait_job(client, r.json()["job"]["id"])
        assert job["status"] == "completed", job
        return r.json()["database"]["id"], sources
    return make
