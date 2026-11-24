"""Runs the real /v2 service on loopback with the deterministic fake embedder (no Ollama).

Used by the desktop contract test and the real-engine Playwright journeys (desktop/scripts/engine-harness.mjs). From the engine directory:

    python tests/v2/serve_fake_engine.py --data-root <empty temp dir> --port 18766
    python tests/v2/serve_fake_engine.py --data-root <empty temp dir> --port 8765 --ollama   # real Ollama, for the UI smoke

The fake embedder is registered under the model name "fake-embed" (see conftest.FakeEmbedder). The real engine
(`python -m wisp_slice`) is unchanged; this only swaps the embedder registry and uses an expendable data root.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

ENGINE_ROOT = Path(__file__).resolve().parents[2]
if str(ENGINE_ROOT) not in sys.path:
    sys.path.insert(0, str(ENGINE_ROOT))


def build_app(data_root: Path, real_ollama: bool = False):
    import spacy

    from tests.v2.conftest import FakeEmbedder as PlainFakeEmbedder
    from tests.v2.conftest import FakeV1Engine
    from wisp_slice.pos import SpacyCandidateExtractor
    from wisp_slice.service import create_app
    from wisp_slice.storage import CacheStore
    from wisp_slice.v2 import SpeculateService

    class FakeEmbedder(PlainFakeEmbedder):
        """The fake embedder with a clustering instruction, so the contract can build a database with the second vectors."""
        clustering_prefix = "clustering: "

        def embed_clustering(self, texts):
            return PlainFakeEmbedder.embed_documents(self, ["c " + " c".join(t.split()) for t in texts])

    data_root.mkdir(parents=True, exist_ok=True)
    extractor = SpacyCandidateExtractor(spacy.load("en_core_web_sm"))
    if real_ollama:   # default registry: OllamaEmbedder profiles (nomic-embed-text:latest, mxbai-embed-large:latest)
        service = SpeculateService(data_root / "v2", extractor=extractor)
    else:
        embedder = FakeEmbedder()
        service = SpeculateService(data_root / "v2", embedders={embedder.model_name: embedder}, extractor=extractor)
    store = CacheStore(data_root / "v1")
    app = create_app(FakeV1Engine(store), cache_store=store)
    app.state.speculate = service
    return app


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-root", required=True, type=Path, help="Expendable directory (never a real data root).")
    parser.add_argument("--port", type=int, default=18766)
    parser.add_argument("--ollama", action="store_true", help="Use the real local Ollama embedders instead of the fake one.")
    args = parser.parse_args()
    import uvicorn

    uvicorn.run(build_app(args.data_root, args.ollama), host="127.0.0.1", port=args.port, access_log=False, log_level="warning")


if __name__ == "__main__":
    main()
