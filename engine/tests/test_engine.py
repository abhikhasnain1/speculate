from __future__ import annotations

from dataclasses import dataclass
import json
import re

import numpy as np
import pytest
from fastapi.testclient import TestClient

from wisp_slice.engine import WispEngine
from wisp_slice.audit import sanitize_inspection, sanitize_probe
from wisp_slice.errors import WispError
from wisp_slice.pos import SpacyCandidateExtractor
from wisp_slice.service import create_app
from wisp_slice.storage import CacheStore

from .helpers import make_epub, standard_sections


class FakeEmbedder:
    model_name = "nomic-embed-text:latest"
    dimension = 3

    def __init__(self) -> None:
        self.document_calls = 0

    def available(self) -> bool:
        return True

    def model_identity(self) -> str:
        return "nomic-embed-text:latest@synthetic"

    def embed_documents(self, texts):
        self.document_calls += 1
        return np.asarray([self._vector(text) for text in texts], dtype=np.float32)

    def embed_query(self, probe):
        return np.asarray(self._vector(probe), dtype=np.float32)

    @staticmethod
    def _vector(text):
        lowered = text.casefold()
        if "red" in lowered:
            return [1.0, 0.0, 0.0]
        if "blue" in lowered:
            return [0.0, 1.0, 0.0]
        return [0.0, 0.0, 1.0]


class MutableIdentityEmbedder(FakeEmbedder):
    def __init__(self) -> None:
        super().__init__()
        self.identity = "nomic-embed-text:latest@synthetic-a"
        self.change_during_documents = False
        self.change_during_query = False

    def model_identity(self) -> str:
        return self.identity

    def embed_documents(self, texts):
        vectors = super().embed_documents(texts)
        if self.change_during_documents:
            self.identity = "nomic-embed-text:latest@synthetic-b"
        return vectors

    def embed_query(self, probe):
        vector = super().embed_query(probe)
        if self.change_during_query:
            self.identity = "nomic-embed-text:latest@synthetic-b"
        return vector


class FakeCandidates:
    model_name = "en_core_web_sm"

    def available(self) -> bool:
        return True

    def sentence_model_identity(self) -> str:
        return "en_core_web_sm@synthetic"

    def sentence_boundaries(self, texts):
        results = []
        for text in texts:
            spans = []
            for match in re.finditer(r"[^.!?]*[.!?]+|[^.!?]+$", text):
                start, end = match.span()
                while start < end and text[start].isspace():
                    start += 1
                while end > start and text[end - 1].isspace():
                    end -= 1
                if end > start:
                    spans.append((start, end))
            results.append(spans or [(0, len(text))])
        return results

    def candidates(self, matches):
        return {
            "NOUN": [
                {
                    "text": "signal",
                    "lemma": "signal",
                    "pos": "NOUN",
                    "count": 1,
                    "provenance": [
                        {
                            "book_id": matches[0]["book_id"],
                            "paragraph_id": matches[0]["paragraph_id"],
                            "rank": matches[0]["rank"],
                            "score": matches[0]["score"],
                            "section_id": matches[0]["section_id"],
                        }
                    ],
                }
            ]
        }


def build_engine(tmp_path):
    embedder = FakeEmbedder()
    engine = WispEngine(
        embedder=embedder,
        pos_extractor=FakeCandidates(),
        store=CacheStore(tmp_path / "private-cache"),
    )
    return engine, embedder


def test_index_cache_and_exact_per_book_ranking(tmp_path):
    source = make_epub(tmp_path / "story.epub", standard_sections())
    engine, embedder = build_engine(tmp_path)
    inspection = engine.inspect_book(str(source))
    selected = [section["id"] for section in inspection["sections"] if section["selected_by_default"]]
    inspection_id = inspection["book"]["inspection_id"]

    first = engine.index_book(str(source), selected, inspection_id)
    second = engine.index_book(str(source), list(reversed(selected)), inspection_id)
    result = engine.run_probe([first["book"]["book_id"]], "red idea", 3)

    assert first["book"]["cache_hit"] is False
    assert second["book"]["cache_hit"] is True
    assert first["book"]["book_id"] == second["book"]["book_id"]
    assert embedder.document_calls == 1
    assert result["books"][0]["matches"][0]["score"] == 1.0
    assert result["books"][0]["matches"][0]["section_label"] == "Chapter One"
    assert result["candidates_by_pos"]["NOUN"][0]["provenance"][0]["book_id"] == first["book"]["book_id"]


def test_index_rejects_stale_section_id_before_embedding(tmp_path):
    source = make_epub(tmp_path / "story.epub", standard_sections())
    engine, embedder = build_engine(tmp_path)
    inspection_id = engine.inspect_book(str(source))["book"]["inspection_id"]

    with pytest.raises(WispError) as error:
        engine.index_book(str(source), ["s9999-stale"], inspection_id)

    assert error.value.code == "unknown_section"
    assert embedder.document_calls == 0


def test_index_rejects_epub_changed_after_section_review(tmp_path):
    source = make_epub(tmp_path / "story.epub", standard_sections())
    engine, embedder = build_engine(tmp_path)
    inspection = engine.inspect_book(str(source))
    selected = [section["id"] for section in inspection["sections"] if section["selected_by_default"]]
    make_epub(source, standard_sections(), title="Changed Synthetic Orbit")

    with pytest.raises(WispError) as error:
        engine.index_book(str(source), selected, inspection["book"]["inspection_id"])

    assert error.value.code == "inspection_changed"
    assert embedder.document_calls == 0


def test_index_and_probe_reject_model_digest_changes_during_embedding(tmp_path):
    source = make_epub(tmp_path / "story.epub", standard_sections())

    indexing_embedder = MutableIdentityEmbedder()
    indexing_embedder.change_during_documents = True
    indexing_engine = WispEngine(
        embedder=indexing_embedder,
        pos_extractor=FakeCandidates(),
        store=CacheStore(tmp_path / "indexing-cache"),
    )
    inspection = indexing_engine.inspect_book(str(source))
    selected = [section["id"] for section in inspection["sections"] if section["selected_by_default"]]
    with pytest.raises(WispError) as indexing_error:
        indexing_engine.index_book(str(source), selected, inspection["book"]["inspection_id"])
    assert indexing_error.value.code == "model_identity_changed"

    probing_embedder = MutableIdentityEmbedder()
    probing_engine = WispEngine(
        embedder=probing_embedder,
        pos_extractor=FakeCandidates(),
        store=CacheStore(tmp_path / "probing-cache"),
    )
    probing_inspection = probing_engine.inspect_book(str(source))
    indexed = probing_engine.index_book(
        str(source),
        selected,
        probing_inspection["book"]["inspection_id"],
    )
    probing_embedder.change_during_query = True
    with pytest.raises(WispError) as probing_error:
        probing_engine.run_probe([indexed["book"]["book_id"]], "red idea", 1)
    assert probing_error.value.code == "model_identity_changed"


@dataclass
class FakeToken:
    text: str
    lemma_: str
    pos_: str
    is_alpha: bool = True
    is_stop: bool = False
    morph: str = ""
    idx: int = 0
    is_space: bool = False
    is_punct: bool = False


class FakeNlp:
    def pipe(self, texts, batch_size):
        assert batch_size == 16
        for _text in texts:
            yield [
                FakeToken("Signals", "signal", "NOUN", morph="Number=Plur", idx=0),
                FakeToken("signal", "signal", "NOUN", morph="Number=Sing", idx=8),
                FakeToken("glowing", "glow", "VERB", morph="Aspect=Prog", idx=15),
                FakeToken("the", "the", "DET", is_stop=True, idx=23),
                FakeToken("42", "42", "NUM", is_alpha=False, morph="NumType=Card", idx=27),
                FakeToken("!", "!", "PUNCT", is_alpha=False, idx=29, is_punct=True),
                FakeToken("∞", "∞", "SYM", is_alpha=False, idx=30),
            ]


def test_pos_candidates_are_grouped_deduplicated_and_traceable():
    extractor = SpacyCandidateExtractor(nlp=FakeNlp())
    matches = [
        {
            "book_id": "book-000000000000000000000000",
            "paragraph_id": "s0001:p00001",
            "section_id": "s0001",
            "rank": 1,
            "score": 0.75,
            "text": "synthetic input is not interpreted by the fake pipeline",
        }
    ]

    grouped = extractor.candidates(matches)

    noun_forms = {candidate["text"]: candidate for candidate in grouped["NOUN"]}
    assert set(noun_forms) == {"Signals", "signal"}
    assert noun_forms["Signals"]["lemma"] == "signal"
    assert noun_forms["Signals"]["morphology"] == "Number=Plur"
    assert noun_forms["Signals"]["family"] == {
        "lemma": "signal",
        "pos": "NOUN",
        "morphology": "Number=Plur",
        "morph": {"Number": "Plur"},
    }
    assert noun_forms["Signals"]["morph"] == {"Number": "Plur"}
    assert noun_forms["Signals"]["count"] == 1
    assert len(noun_forms["Signals"]["provenance"]) == 1
    assert noun_forms["Signals"]["provenance"][0]["chunk_char_start"] == 0
    assert grouped["VERB"][0]["text"] == "glowing"
    assert grouped["DET"][0]["text"] == "the"
    assert grouped["NUM"][0]["text"] == "42"
    assert "PUNCT" not in grouped
    assert "SYM" not in grouped


class BroadPosNlp:
    def pipe(self, texts, batch_size):
        assert batch_size == 16
        categories = {
            "ADJ": "luminous",
            "ADP": "within",
            "ADV": "softly",
            "AUX": "might",
            "CCONJ": "and",
            "DET": "the",
            "INTJ": "oh",
            "NOUN": "signal",
            "NUM": "seven",
            "PART": "not",
            "PRON": "they",
            "PROPN": "Europa",
            "SCONJ": "because",
            "VERB": "drifts",
        }
        for _text in texts:
            yield [
                FakeToken(word, word.casefold(), pos, idx=index * 10)
                for index, (pos, word) in enumerate(categories.items())
            ] + [
                FakeToken("...", "...", "PUNCT", is_alpha=False, is_punct=True),
                FakeToken("∞", "∞", "SYM", is_alpha=False),
            ]


def test_all_english_lexical_pos_are_available_without_fabricating_forms():
    grouped = SpacyCandidateExtractor(nlp=BroadPosNlp()).candidates(
        [
            {
                "book_id": "book-synthetic",
                "chunk_id": "chunk-synthetic",
                "paragraph_id": "paragraph-synthetic",
                "section_id": "section-synthetic",
                "rank": 1,
                "score": 0.5,
                "text": "invented fixture",
                "source": {"paragraph_char_start": 40},
            }
        ]
    )

    assert set(grouped) == {
        "ADJ", "ADP", "ADV", "AUX", "CCONJ", "DET", "INTJ", "NOUN", "NUM",
        "PART", "PRON", "PROPN", "SCONJ", "VERB",
    }
    assert grouped["VERB"][0]["text"] == "drifts"
    assert grouped["VERB"][0]["lemma"] == "drifts"
    assert grouped["ADJ"][0]["provenance"][0]["paragraph_char_start"] == 40


def test_sentence_chunk_configuration_changes_cache_identity_and_public_counts(tmp_path):
    source = make_epub(
        tmp_path / "sentences.epub",
        [
            {
                "filename": "text/chapter.xhtml",
                "label": "Chapter",
                "semantic": "bodymatter chapter",
                "paragraphs": ["Red one. Blue two! Quiet three? Distant four."],
            }
        ],
    )
    engine, embedder = build_engine(tmp_path)
    inspection = engine.inspect_book(str(source))
    section_ids = [section["id"] for section in inspection["sections"]]
    inspection_id = inspection["book"]["inspection_id"]

    paragraphs = engine.index_book(str(source), section_ids, inspection_id)
    windows = engine.index_book(str(source), section_ids, inspection_id, sentences_per_chunk=2)
    cached_windows = engine.index_book(
        str(source), section_ids, inspection_id, sentences_per_chunk=2,
    )

    assert paragraphs["book"]["book_id"] != windows["book"]["book_id"]
    assert paragraphs["book"]["paragraph_count"] == 1
    assert paragraphs["book"]["chunk_count"] == 1
    assert paragraphs["book"]["sentence_count"] == 4
    assert paragraphs["book"]["word_count"] == 8
    assert windows["book"]["chunk_count"] == 2
    assert windows["book"]["sentence_count"] == 4
    assert windows["book"]["chunking"] == {
        "mode": "sentence_window", "sentences_per_chunk": 2,
    }
    assert cached_windows["book"]["cache_hit"] is True
    assert embedder.document_calls == 2

    probe = engine.run_probe([windows["book"]["book_id"]], "red", 50)
    matches = probe["books"][0]["matches"]
    assert probe["top_k"] == 50
    assert len(matches) == 2
    assert all(match["word_count"] == 4 for match in matches)
    assert all(match["sentence_count"] == 2 for match in matches)
    assert matches[0]["paragraph_id"] == matches[1]["paragraph_id"]
    assert matches[0]["chunk_id"] != matches[1]["chunk_id"]
    assert matches[0]["source"]["paragraph_char_start"] == 0
    assert matches[-1]["source"]["paragraph_char_end"] == len(
        "Red one. Blue two! Quiet three? Distant four."
    )


def test_cache_hit_and_probe_derive_counts_for_legacy_records_without_reembedding(
    tmp_path, caplog,
):
    source = make_epub(tmp_path / "legacy-counts.epub", standard_sections())
    engine, embedder = build_engine(tmp_path)
    inspection = engine.inspect_book(str(source))
    section_ids = [section["id"] for section in inspection["sections"] if section["selected_by_default"]]
    indexed = engine.index_book(str(source), section_ids, inspection["book"]["inspection_id"])
    book_id = indexed["book"]["book_id"]
    book_directory = tmp_path / "private-cache" / "books" / book_id
    metadata_path = book_directory / "metadata.json"
    paragraphs_path = book_directory / "paragraphs.json"
    metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    paragraphs = json.loads(paragraphs_path.read_text(encoding="utf-8"))
    metadata.pop("word_count")
    metadata.pop("sentence_count")
    for paragraph in paragraphs:
        paragraph.pop("word_count")
        paragraph.pop("sentence_count")
    metadata_path.write_text(json.dumps(metadata), encoding="utf-8")
    paragraphs_path.write_text(json.dumps(paragraphs), encoding="utf-8")

    reopened = engine.index_book(str(source), section_ids, inspection["book"]["inspection_id"])
    probe = engine.run_probe([book_id], "red", 50)
    probe_book = probe["books"][0]

    assert reopened["book"]["cache_hit"] is True
    assert reopened["book"]["word_count"] > 0
    assert reopened["book"]["sentence_count"] == reopened["book"]["chunk_count"]
    assert probe_book["word_count"] == reopened["book"]["word_count"]
    assert probe_book["sentence_count"] == reopened["book"]["sentence_count"]
    assert sum(match["word_count"] for match in probe_book["matches"]) == probe_book["word_count"]
    assert sum(match["sentence_count"] for match in probe_book["matches"]) == probe_book["sentence_count"]
    assert all(match["word_count"] > 0 for match in probe_book["matches"])
    assert all(match["sentence_count"] > 0 for match in probe_book["matches"])
    assert all(str(match["text"]) not in caplog.text for match in probe_book["matches"])
    assert embedder.document_calls == 1


@pytest.mark.parametrize(
    ("value", "code"),
    [(0, "invalid_top_k"), (51, "invalid_top_k"), (True, "invalid_top_k")],
)
def test_direct_probe_rejects_out_of_range_retrieval_count(tmp_path, value, code):
    engine, _embedder = build_engine(tmp_path)

    with pytest.raises(WispError) as error:
        engine.run_probe(["book-unused"], "probe", value)

    assert error.value.code == code


@pytest.mark.parametrize("value", [-1, 51, True, 1.5])
def test_direct_index_rejects_invalid_sentence_window_before_source_read(tmp_path, value):
    engine, embedder = build_engine(tmp_path)

    with pytest.raises(WispError) as error:
        engine.index_book("private-does-not-exist.epub", ["s1"], "inspection-0", value)

    assert error.value.code == "invalid_sentence_window"
    assert embedder.document_calls == 0


def test_health_contract_uses_ready_and_reports_fixed_models(tmp_path):
    engine, _embedder = build_engine(tmp_path)

    health = engine.health()

    assert health["status"] == "ready"
    assert health["model"] == {"name": "nomic-embed-text:latest", "available": True}
    assert health["pos"] == {"model": "en_core_web_sm", "available": True}
    assert health["retrieval"] == {"top_k_min": 1, "top_k_max": 50, "default": 5}
    assert health["chunking"] == {
        "default": "paragraph",
        "sentences_per_chunk_min": 0,
        "sentences_per_chunk_max": 50,
    }


def test_request_validation_never_echoes_local_path(tmp_path):
    engine, _embedder = build_engine(tmp_path)
    client = TestClient(create_app(engine))
    secret_path = "C:/private/library/secret-title.epub"

    response = client.post(
        "/v1/books/index",
        json={
            "path": secret_path,
            "selected_section_ids": [],
            "expected_inspection_id": "inspection-00000000000000000000",
        },
    )

    assert response.status_code == 422
    assert secret_path not in response.text
    assert response.json()["detail"]["code"] == "invalid_request"


def test_local_http_guard_rejects_untrusted_host_and_browser_origin(tmp_path):
    engine, _embedder = build_engine(tmp_path)
    client = TestClient(create_app(engine))

    assert client.get("/health", headers={"host": "rebinding.example"}).status_code == 400
    origin_response = client.get(
        "/health",
        headers={"origin": "https://browser.example"},
    )
    assert origin_response.status_code == 403
    assert origin_response.json()["detail"]["code"] == "browser_origin_rejected"


def test_unexpected_http_failure_never_echoes_or_prints_exception_details(capsys):
    private_detail = "C:/private/library/secret-title.epub"

    class ExplodingEngine:
        def health(self):
            raise RuntimeError(private_detail)

    client = TestClient(create_app(ExplodingEngine()), raise_server_exceptions=False)
    response = client.get("/health")

    assert response.status_code == 500
    assert private_detail not in response.text
    assert response.json()["detail"]["code"] == "internal_error"
    captured = capsys.readouterr()
    assert private_detail not in captured.out
    assert private_detail not in captured.err


def test_http_contract_runs_inspect_index_and_probe_without_returning_source_path(tmp_path):
    source = make_epub(tmp_path / "private-name.epub", standard_sections())
    engine, _embedder = build_engine(tmp_path)
    client = TestClient(create_app(engine))

    inspected_response = client.post("/v1/books/inspect", json={"path": str(source)})
    assert inspected_response.status_code == 200
    inspected = inspected_response.json()
    assert str(source) not in inspected_response.text
    selected = [section["id"] for section in inspected["sections"] if section["selected_by_default"]]

    indexed_response = client.post(
        "/v1/books/index",
        json={
            "path": str(source),
            "selected_section_ids": selected,
            "expected_inspection_id": inspected["book"]["inspection_id"],
        },
    )
    assert indexed_response.status_code == 200
    book_id = indexed_response.json()["book"]["book_id"]

    probe_response = client.post(
        "/v1/probes/run",
        json={"book_ids": [book_id], "probe": "red idea", "top_k": 2},
    )
    assert probe_response.status_code == 200
    payload = probe_response.json()
    assert payload["books"][0]["matches"][0]["rank"] == 1
    assert payload["books"][0]["matches"][0]["text"]
    assert payload["candidates_by_pos"]["NOUN"]


def test_audit_sanitizers_omit_paths_passages_and_probe_text():
    inspection = {
        "book": {
            "title": "Synthetic",
            "authors": ["Private Person"],
            "content_sha256": "private-content-fingerprint",
            "inspection_id": "inspection-abc",
            "language": "UNTRUSTED-LANGUAGE-METADATA",
            "epub_version": "UNTRUSTED-VERSION-METADATA",
        },
        "sections": [
            {
                "id": "s0001",
                "spine_index": 1,
                "href": "OPS/chapter.xhtml",
                "label": "secret label",
                "semantic_types": ["UNTRUSTED-SEMANTIC-METADATA"],
                "word_count": 12,
                "paragraph_count": 1,
                "selected_by_default": True,
                "confidence": 0.9,
                "reasons": ["synthetic reason"],
            }
        ],
        "warnings": [],
    }
    probe = {
        "probe": "secret probe",
        "top_k": 1,
        "books": [
            {
                "book_id": "book-000000000000000000000000",
                "matches": [
                    {
                        "rank": 1,
                        "score": 0.8,
                        "paragraph_id": "p1",
                        "section_id": "s1",
                        "text": "secret paragraph",
                    }
                ],
            }
        ],
        "candidates_by_pos": {"NOUN": [{"text": "secret word"}]},
    }

    rendered = repr((sanitize_inspection(1, inspection), sanitize_probe(probe)))

    assert "secret label" not in rendered
    assert "OPS/chapter.xhtml" not in rendered
    assert "secret probe" not in rendered
    assert "secret paragraph" not in rendered
    assert "secret word" not in rendered
    assert "Synthetic" not in rendered
    assert "Private Person" not in rendered
    assert "private-content-fingerprint" not in rendered
    assert "UNTRUSTED-LANGUAGE-METADATA" not in rendered
    assert "UNTRUSTED-VERSION-METADATA" not in rendered
    assert "UNTRUSTED-SEMANTIC-METADATA" not in rendered
    assert "synthetic reason" not in rendered


def test_cache_rejects_every_git_worktree_location(tmp_path):
    repository = tmp_path / "repository"
    (repository / ".git").mkdir(parents=True)

    with pytest.raises(WispError) as error:
        CacheStore(repository / "ordinary-cache")

    assert error.value.code == "unsafe_cache_location"
    with pytest.raises(WispError) as ignored_name_error:
        CacheStore(repository / "nested" / ".devdata" / "rapid-slice")
    assert ignored_name_error.value.code == "unsafe_cache_location"

    outside = CacheStore(tmp_path / "outside-repository")
    assert outside.root == (tmp_path / "outside-repository").resolve()
