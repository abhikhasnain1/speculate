from __future__ import annotations

import pytest
import spacy
from fastapi.testclient import TestClient
from spacy.tokens import Doc

from wisp_slice.engine import WispEngine
from wisp_slice.errors import WispError
from wisp_slice.pos import MAX_POEM_CHARACTERS, MAX_POEM_OCCURRENCES, SpacyCandidateExtractor
from wisp_slice.service import create_app


class FixedDocumentPipeline:
    """Exercise spaCy alignment/root behavior without a model download or prediction drift."""

    def __init__(
        self,
        words,
        pos,
        *,
        spaces=None,
        heads=None,
        deps=None,
        tags=None,
        lemmas=None,
        morphs=None,
    ):
        self.document = Doc(
            spacy.blank("en").vocab,
            words=words,
            spaces=spaces or [True] * (len(words) - 1) + [False],
            pos=pos,
            heads=heads,
            deps=deps,
            tags=tags,
            lemmas=lemmas,
            morphs=morphs,
        )
        self.calls = []

    def __call__(self, text):
        self.calls.append(text)
        assert text == self.document.text
        return self.document


class ForbiddenDependency:
    def __getattr__(self, name):
        raise AssertionError("Poem POS analysis must not access books, cache, or embeddings.")


def occurrence(index, start, end):
    return {"occurrence": index, "start": start, "end": end}


def client_for(extractor):
    untouched = ForbiddenDependency()
    return TestClient(create_app(WispEngine(
        reader=untouched,
        embedder=untouched,
        store=untouched,
        pos_extractor=extractor,
    )))


def test_same_spelling_keeps_its_contextual_pos_and_does_not_call_embeddings():
    nlp = FixedDocumentPipeline(
        ["I", "light", "the", "light"], ["PRON", "VERB", "DET", "NOUN"],
    )
    text = nlp.document.text
    spans = [occurrence(0, 2, 7), occurrence(1, 12, 17)]

    response = client_for(SpacyCandidateExtractor(nlp)).post(
        "/v1/poems/tag", json={"text": text, "occurrences": spans},
    )

    assert response.status_code == 200
    assert response.json() == {
        "occurrences": [
            {**spans[0], "pos": "VERB", "tag": "", "lemma": "light", "morph": {}},
            {**spans[1], "pos": "NOUN", "tag": "", "lemma": "light", "morph": {}},
        ],
        "model": "en_core_web_sm",
    }
    assert nlp.calls == [text]
    assert text not in response.text


def test_unicode_codepoint_offsets_preserve_astral_characters_combining_marks_and_spacing():
    nlp = FixedDocumentPipeline(
        ["🪐", "cafe\u0301", "\n\t", "कविता", "light"],
        ["SYM", "NOUN", "SPACE", "NOUN", "VERB"],
        spaces=[True, False, False, True, False],
    )
    text = nlp.document.text
    selected = ["cafe\u0301", "कविता", "light"]
    spans = [occurrence(index, text.index(word), text.index(word) + len(word))
             for index, word in enumerate(selected)]

    result = SpacyCandidateExtractor(nlp).tag_poem(text, spans)

    assert result["occurrences"] == [
        {
            **span,
            "pos": pos,
            "tag": "",
            "lemma": word,
            "morph": {},
        }
        for span, pos, word in zip(
            spans, ["NOUN", "NOUN", "VERB"], selected, strict=True,
        )
    ]
    assert spans[0]["start"] == 2  # A Python/Godot codepoint, not a UTF-16 code unit or byte offset.
    assert nlp.calls == [text]


def test_contraction_and_compound_use_the_grammatical_root_of_expanded_span():
    nlp = FixedDocumentPipeline(
        ["I", "ca", "n't", "see", "star", "-", "ship"],
        ["PRON", "AUX", "PART", "VERB", "NOUN", "PUNCT", "NOUN"],
        spaces=[True, False, True, True, False, False, False],
        heads=[3, 3, 1, 3, 6, 6, 3],
        deps=["nsubj", "aux", "neg", "ROOT", "compound", "punct", "obj"],
    )
    text = nlp.document.text

    result = SpacyCandidateExtractor(nlp).tag_poem(
        text, [occurrence(0, 2, 7), occurrence(1, 12, 21)],
    )

    assert [entry["pos"] for entry in result["occurrences"]] == ["AUX", "NOUN"]


def test_poem_tags_include_fine_tag_lemma_and_morphology_for_grammar_preference():
    nlp = FixedDocumentPipeline(
        ["signals", "drifted"],
        ["NOUN", "VERB"],
        tags=["NNS", "VBD"],
        lemmas=["signal", "drift"],
        morphs=["Number=Plur", "Tense=Past|VerbForm=Fin"],
    )
    text = nlp.document.text

    result = SpacyCandidateExtractor(nlp).tag_poem(
        text,
        [occurrence(0, 0, 7), occurrence(1, 8, 15)],
    )

    assert result["occurrences"] == [
        {
            "occurrence": 0,
            "start": 0,
            "end": 7,
            "pos": "NOUN",
            "tag": "NNS",
            "lemma": "signal",
            "morph": {"Number": "Plur"},
        },
        {
            "occurrence": 1,
            "start": 8,
            "end": 15,
            "pos": "VERB",
            "tag": "VBD",
            "lemma": "drift",
            "morph": {"Tense": "Past", "VerbForm": "Fin"},
        },
    ]


def test_unclassified_or_punctuation_only_selection_has_no_invented_category():
    nlp = FixedDocumentPipeline(["unknown", "!"], ["", "PUNCT"], spaces=[False, False])

    result = SpacyCandidateExtractor(nlp).tag_poem(
        nlp.document.text, [occurrence(0, 0, 7), occurrence(1, 7, 8)],
    )

    assert [entry["pos"] for entry in result["occurrences"]] == ["X", "X"]


@pytest.mark.parametrize("spans", [
    [occurrence(1, 0, 1)],
    [occurrence(0, 0, 2), occurrence(0, 3, 4)],
    [occurrence(0, 0, 3), occurrence(1, 2, 4)],
    [occurrence(0, 4, 5), occurrence(1, 0, 1)],
    [occurrence(0, 2, 2)],
    [occurrence(0, 2, 1)],
    [occurrence(0, 2, 3)],  # Whitespace-only selection.
    [occurrence(0, 0, 999)],
    [occurrence(0, -1, 1)],
    [occurrence(0, True, 1)],
    [occurrence(0, 0.5, 1)],
    [occurrence("private-poem-marker", 0, 1)],
])
def test_invalid_occurrences_are_rejected_before_model_load_without_echoing_text(spans, capsys):
    text = "ab cd private-poem-marker"
    extractor = SpacyCandidateExtractor()
    extractor._load = lambda: pytest.fail("Invalid occurrences must be rejected before model loading.")

    response = client_for(extractor).post(
        "/v1/poems/tag", json={"text": text, "occurrences": spans},
    )

    assert response.status_code == 422
    assert "private-poem-marker" not in response.text
    assert response.json()["detail"]["code"] in {"invalid_request", "invalid_poem_occurrences"}
    captured = capsys.readouterr()
    assert "private-poem-marker" not in captured.out + captured.err


@pytest.mark.parametrize("body", [
    {"text": "private-poem-marker" * MAX_POEM_CHARACTERS, "occurrences": []},
    {"text": "private-poem-marker", "occurrences": [occurrence(0, 0, 1)] * (MAX_POEM_OCCURRENCES + 1)},
    {"text": {"private-poem-marker": "invalid type"}, "occurrences": []},
])
def test_request_limits_and_types_are_private(body):
    response = client_for(SpacyCandidateExtractor()).post("/v1/poems/tag", json=body)

    assert response.status_code == 422
    assert "private-poem-marker" not in response.text


def test_empty_poem_has_no_tags_and_does_not_load_a_model():
    extractor = SpacyCandidateExtractor()
    extractor._load = lambda: pytest.fail("An empty occurrence list requires no model.")

    response = client_for(extractor).post("/v1/poems/tag", json={"text": "", "occurrences": []})

    assert response.status_code == 200
    assert response.json() == {"occurrences": [], "model": "en_core_web_sm"}


def test_missing_model_reports_actionable_safe_error(monkeypatch, capsys):
    def unavailable(_model):
        raise OSError("private-poem-marker could not be loaded")

    monkeypatch.setattr(spacy, "load", unavailable)
    response = client_for(SpacyCandidateExtractor()).post(
        "/v1/poems/tag",
        json={"text": "private-poem-marker", "occurrences": [occurrence(0, 0, 19)]},
    )

    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "pos_model_missing"
    assert "private-poem-marker" not in response.text
    captured = capsys.readouterr()
    assert "private-poem-marker" not in captured.out + captured.err


def test_failed_analysis_does_not_expose_private_text(capsys):
    def exploding_pipeline(text):
        raise RuntimeError(text)

    response = client_for(SpacyCandidateExtractor(exploding_pipeline)).post(
        "/v1/poems/tag",
        json={"text": "private-poem-marker", "occurrences": [occurrence(0, 0, 19)]},
    )

    assert response.status_code == 500
    assert response.json()["detail"]["code"] == "pos_failed"
    assert "private-poem-marker" not in response.text
    captured = capsys.readouterr()
    assert "private-poem-marker" not in captured.out + captured.err


def test_direct_extractor_calls_validate_before_loading():
    extractor = SpacyCandidateExtractor()
    extractor._load = lambda: pytest.fail("Validation must precede model loading.")

    with pytest.raises(WispError, match="sequential identifiers"):
        extractor.tag_poem("word", [occurrence(5, 0, 4)])


def test_sentence_boundaries_use_exact_source_offsets_for_each_paragraph():
    nlp = spacy.blank("en")
    nlp.add_pipe("sentencizer")
    extractor = SpacyCandidateExtractor(nlp)
    texts = ["One.  Two!\nThree?", "Solo sentence"]

    boundaries = extractor.sentence_boundaries(texts)

    assert len(boundaries[0]) == 3
    assert boundaries[0][0] == (0, 4)
    assert boundaries[0][-1][1] == len(texts[0])
    assert boundaries[1] == [(0, 13)]
    assert [
        [text[start:end].strip() for start, end in paragraph_boundaries]
        for text, paragraph_boundaries in zip(texts, boundaries, strict=True)
    ] == [["One.", "Two!", "Three?"], ["Solo sentence"]]


def test_sentence_boundaries_require_an_annotating_pipeline():
    extractor = SpacyCandidateExtractor(spacy.blank("en"))

    with pytest.raises(WispError) as error:
        extractor.sentence_boundaries(["Invented sentence."])

    assert error.value.code == "sentence_boundaries_missing"
