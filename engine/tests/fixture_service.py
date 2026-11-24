"""Synthetic loopback service for Godot/Python integration checks.

Run from the rapid-slice engine directory, always with an expendable external
data directory::

    python tests/fixture_service.py --data-dir <system-temp-dir> --port 18765

The fixture never contacts Ollama and never opens a user EPUB.  It seeds one
invented cached index so the Godot library/restore path can be exercised over
real HTTP without touching the normal Wisp cache or a private corpus.
"""

from __future__ import annotations

import argparse
import hashlib
import sys
from pathlib import Path
from typing import Any

import numpy as np

ENGINE_ROOT = Path(__file__).resolve().parents[1]
if str(ENGINE_ROOT) not in sys.path:
    sys.path.insert(0, str(ENGINE_ROOT))

from wisp_slice.constants import POLICY_VERSION  # noqa: E402
from wisp_slice.engine import WispEngine  # noqa: E402
from wisp_slice.service import create_app  # noqa: E402
from wisp_slice.storage import CacheStore  # noqa: E402
from wisp_slice.workspace import WorkspaceStore  # noqa: E402
from wisp_slice.library import LibraryStore  # noqa: E402

FIXTURE_MODEL_IDENTITY = "wisp-fixture-embedding@1"


class FixtureEmbedder:
    model_name = "wisp-fixture-embedding"
    dimension = 3

    @staticmethod
    def available() -> bool:
        return True

    @staticmethod
    def model_identity() -> str:
        return FIXTURE_MODEL_IDENTITY

    def embed_documents(self, texts: list[str]) -> np.ndarray:
        return np.asarray([self._vector(text) for text in texts], dtype=np.float32)

    def embed_query(self, text: str) -> np.ndarray:
        return np.asarray(self._vector(text), dtype=np.float32)

    @staticmethod
    def _vector(text: str) -> list[float]:
        digest = hashlib.sha256(text.encode("utf-8")).digest()
        values = [float(digest[index] + 1) for index in range(3)]
        length = sum(value * value for value in values) ** 0.5
        return [value / length for value in values]


class AlternateFixtureEmbedder(FixtureEmbedder):
    """A second deterministic model space, explicitly synthetic and distinct."""

    model_name = "wisp-fixture-alternate"

    @staticmethod
    def model_identity() -> str:
        return "wisp-fixture-alternate@1"

    @staticmethod
    def _vector(text: str) -> list[float]:
        digest = hashlib.sha256(("alternate-space:" + text).encode("utf-8")).digest()
        values = [float(digest[index] + 1) for index in range(3)]
        length = sum(value * value for value in values) ** 0.5
        return [value / length for value in values]


class FixturePosExtractor:
    model_name = "wisp-fixture-pos"

    @staticmethod
    def available() -> bool:
        return True

    @staticmethod
    def sentence_model_identity() -> str:
        return "wisp-fixture-sentences@1"

    @staticmethod
    def sentence_boundaries(texts: list[str]) -> list[list[tuple[int, int]]]:
        return [[(0, len(text))] for text in texts]

    @staticmethod
    def tag_poem(text: str, occurrences: list[dict[str, int]]) -> dict[str, object]:
        return {
            "occurrences": [
                {
                    **occurrence,
                    "pos": "NOUN",
                    "tag": "NN",
                    "lemma": text[occurrence["start"] : occurrence["end"]].casefold(),
                    "morph": {"Number": ["Sing"]},
                }
                for occurrence in occurrences
            ],
            "model": "wisp-fixture-pos",
        }

    @staticmethod
    def candidates(matches: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
        provenance = []
        if matches:
            match = matches[0]
            provenance.append(
                {
                    "book_id": match["book_id"],
                    "paragraph_id": match["paragraph_id"],
                    "section_id": match["section_id"],
                    **{key: match[key] for key in ("rank", "score", "chunk_id", "passage_id", "experiment_id", "query_experiment_id", "probe_id", "origin") if key in match},
                }
            )
        return {
            "NOUN": [
                {
                    "text": "nebula",
                    "lemma": "nebula",
                    "pos": "NOUN",
                    "morph": {"Number": ["Sing"]},
                    "count": 1,
                    "provenance": provenance,
                },
                {
                    "text": "relay",
                    "lemma": "relay",
                    "pos": "NOUN",
                    "morph": {"Number": ["Sing"]},
                    "count": 1,
                    "provenance": provenance,
                },
            ]
        }


def build_fixture_app(data_dir: str | Path, *, seed_library: bool = False, auth_token: str | None = None, port: int = 18_765):
    cache = CacheStore(data_dir)
    _seed_invented_book(cache)
    if seed_library:
        _seed_source_library(cache)
    engine = WispEngine(
        embedder=FixtureEmbedder(),
        pos_extractor=FixturePosExtractor(),
        store=cache,
        model_providers={"fixture": FixtureEmbedder(), "alternate": AlternateFixtureEmbedder()},
    )
    from wisp_slice.runtime import RuntimeContext
    runtime = RuntimeContext(build_id="invented-http-fixture", token=auth_token, port=port) if auth_token else None
    app = create_app(
        engine,
        cache_store=cache,
        workspace_store=WorkspaceStore(cache.root),
        runtime=runtime,
    )
    if runtime is not None:
        runtime.initialize(app, {**runtime.compatibility(), "client_request_id": "invented-fixture-bootstrap"})
    return app


def _seed_source_library(cache: CacheStore) -> None:
    from tests.helpers import make_epub

    library = LibraryStore(cache.root)
    library.books_folder.mkdir(parents=True, exist_ok=True)
    for number in (1, 2):
        path = library.books_folder / f"invented-library-{number}.epub"
        if not path.exists():
            make_epub(path, [{"filename": "story.xhtml", "label": "Invented Chapter",
                              "semantic": "bodymatter chapter", "paragraphs": [
                                  f"The invented nebula opened a relay. Its quiet signal numbered {number}.",
                                  "A paper moon rested on the console. The navigator read a luminous note.",
                                  "Across the artificial sky, a synthetic garden unfolded. A careful clock replied.",
                              ]}], title=f"Invented Library Book {number}", author=f"Synthetic Author {number}")
    library.refresh_sources()


def _seed_invented_book(cache: CacheStore) -> str:
    book_id = cache.book_id_for("wisp-synthetic-http-fixture-v1")
    if cache.exists(book_id):
        return book_id
    text = "The invented relay listened beneath a violet artificial moon."
    cache.save(
        book_id,
        {
            "book_id": book_id,
            "content_sha256": hashlib.sha256(text.encode("utf-8")).hexdigest(),
            "title": "Synthetic Relay Almanac",
            "authors": ["Fixture Author"],
            "language": "en",
            "epub_version": "3.0",
            "paragraph_count": 1,
            "chunk_count": 1,
            "word_count": 9,
            "sentence_count": 1,
            "selected_section_ids": ["s0001"],
            "policy_version": POLICY_VERSION,
            "model": {
                "name": FixtureEmbedder.model_name,
                "identity": FIXTURE_MODEL_IDENTITY,
                "dimension": FixtureEmbedder.dimension,
                "configuration": WispEngine.provider_configuration(FixtureEmbedder()),
            },
            "chunking": {
                "mode": "paragraph",
                "sentences_per_chunk": 0,
                "sentence_model_identity": FixturePosExtractor.sentence_model_identity(),
            },
        },
        [
            {
                "id": "s0001:p00001",
                "paragraph_id": "s0001:p00001",
                "section_id": "s0001",
                "section_label": "Synthetic Chapter",
                "text": text,
                "word_count": 9,
                "sentence_count": 1,
                "source": {
                    "href": "fixture/chapter.xhtml",
                    "block_index": 0,
                    "paragraph_char_start": 0,
                    "paragraph_char_end": len(text),
                    "sentence_start": 0,
                    "sentence_end": 1,
                },
            }
        ],
        np.asarray([[1.0, 0.0, 0.0]], dtype=np.float32),
    )
    return book_id


def main() -> None:
    parser = argparse.ArgumentParser(description="Run Wisp's isolated synthetic HTTP fixture.")
    parser.add_argument("--data-dir", required=True, help="Expendable data directory outside every Git worktree.")
    parser.add_argument("--port", type=int, default=18_765)
    parser.add_argument("--seed-library", action="store_true", help="Add two invented EPUB source cards without indexing them.")
    parser.add_argument("--auth-token", help="Optional invented token for exercising the real authenticated runtime guard.")
    arguments = parser.parse_args()
    if not 1 <= arguments.port <= 65_535:
        parser.error("--port must be between 1 and 65535")

    import uvicorn

    uvicorn.run(
        build_fixture_app(arguments.data_dir, seed_library=arguments.seed_library, auth_token=arguments.auth_token, port=arguments.port),
        host="127.0.0.1",
        port=arguments.port,
        access_log=False,
        log_level="warning",
    )


if __name__ == "__main__":
    main()
