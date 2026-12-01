"""Local contextual poem tagging and candidate extraction from retrieved text."""

from __future__ import annotations

from collections import defaultdict
from typing import Any, Iterable

from .constants import MAX_CANDIDATES_PER_POS, POS_MODEL
from .errors import WispError

_UNIVERSAL_POS = {
    "ADJ", "ADP", "ADV", "AUX", "CCONJ", "DET", "INTJ", "NOUN", "NUM",
    "PART", "PRON", "PROPN", "SCONJ", "SYM", "VERB", "X",
}
_CANDIDATE_POS = _UNIVERSAL_POS - {"SYM", "X"}
MAX_POEM_CHARACTERS = 100_000
MAX_POEM_OCCURRENCES = 20_000


def _validate_poem_occurrences(text: str, occurrences: list[dict[str, int]]) -> None:
    """Validate codepoint offsets before loading a model or processing private text."""
    if not isinstance(text, str) or len(text) > MAX_POEM_CHARACTERS:
        raise WispError(
            "invalid_poem_text", "The poem exceeds the supported text limit.", status_code=422,
        )
    if not isinstance(occurrences, list) or len(occurrences) > MAX_POEM_OCCURRENCES:
        raise WispError(
            "invalid_poem_occurrences", "The poem occurrence list is invalid.", status_code=422,
        )
    previous_end = 0
    for index, occurrence in enumerate(occurrences):
        if not isinstance(occurrence, dict):
            valid = False
        else:
            occurrence_id = occurrence.get("occurrence")
            start = occurrence.get("start")
            end = occurrence.get("end")
            valid = (
                type(occurrence_id) is int
                and type(start) is int
                and type(end) is int
                and occurrence_id == index
                and previous_end <= start < end <= len(text)
                and bool(text[start:end].strip())
            )
        if not valid:
            raise WispError(
                "invalid_poem_occurrences",
                "Poem occurrences must have sequential identifiers and ordered, nonempty text spans.",
                status_code=422,
            )
        previous_end = occurrence["end"]


class SpacyCandidateExtractor:
    model_name = POS_MODEL

    def __init__(self, nlp: Any | None = None) -> None:
        self._nlp = nlp

    def available(self) -> bool:
        if self._nlp is not None:
            return True
        try:
            import spacy

            return bool(spacy.util.is_package(self.model_name))
        except Exception:
            return False

    def tag_poem(self, text: str, occurrences: list[dict[str, int]]) -> dict[str, object]:
        """Tag each supplied occurrence in the context of the complete original poem.

        Offsets are Unicode codepoints, matching Godot String and Python str.
        Expansion aligns compounds and contractions with spaCy's token boundaries;
        the grammatical root determines the category of a multi-token selection.
        """
        _validate_poem_occurrences(text, occurrences)
        if not occurrences:
            return {"occurrences": [], "model": self.model_name}
        nlp = self._load()
        try:
            document = nlp(text)
            tagged: list[dict[str, object]] = []
            for occurrence in occurrences:
                span = document.char_span(
                    occurrence["start"], occurrence["end"], alignment_mode="expand",
                )
                pos = "X"
                tag = ""
                lemma = ""
                morph: dict[str, str] = {}
                if span is not None and any(not token.is_space and not token.is_punct for token in span):
                    root = span.root
                    root_pos = str(root.pos_).upper()
                    if root_pos in _UNIVERSAL_POS:
                        pos = root_pos
                    tag = str(getattr(root, "tag_", "") or "")
                    lemma = str(getattr(root, "lemma_", "") or root.text)
                    morph = _morph_dict(root)
                tagged.append(
                    {
                        **occurrence,
                        "pos": pos,
                        "tag": tag,
                        "lemma": lemma,
                        "morph": morph,
                    }
                )
        except WispError:
            raise
        except Exception as exc:
            raise WispError(
                "pos_failed", "Contextual poem part-of-speech analysis failed.", status_code=500,
            ) from exc
        return {"occurrences": tagged, "model": self.model_name}

    def sentence_boundaries(self, texts: list[str]) -> list[list[tuple[int, int]]]:
        """Return exact Unicode-codepoint sentence spans for each source paragraph."""
        if not texts:
            return []
        nlp = self._load()
        results: list[list[tuple[int, int]]] = []
        try:
            documents: Iterable[Any] = nlp.pipe(texts, batch_size=16)
            for text, document in zip(texts, documents, strict=True):
                has_annotation = getattr(document, "has_annotation", None)
                if callable(has_annotation) and not document.has_annotation("SENT_START"):
                    raise WispError(
                        "sentence_boundaries_missing",
                        "The configured spaCy pipeline does not provide sentence boundaries.",
                        status_code=503,
                    )
                spans = [
                    (int(sentence.start_char), int(sentence.end_char))
                    for sentence in document.sents
                    if int(sentence.end_char) > int(sentence.start_char)
                ]
                results.append(spans or [(0, len(text))])
        except WispError:
            raise
        except Exception as exc:
            raise WispError(
                "sentence_segmentation_failed",
                "Sentence boundary analysis failed without exposing source text.",
                status_code=500,
            ) from exc
        if len(results) != len(texts):
            raise WispError(
                "sentence_boundary_mismatch",
                "Sentence analysis did not return one result for every source paragraph.",
                status_code=500,
            )
        return results

    def sentence_model_identity(self) -> str:
        nlp = self._load()
        metadata = getattr(nlp, "meta", {}) or {}
        version = str(metadata.get("version", "")).strip() if isinstance(metadata, dict) else ""
        return f"{self.model_name}@{version}" if version else self.model_name

    def candidates(
        self, matches: list[dict[str, Any]], *, limit: int | None = MAX_CANDIDATES_PER_POS,
    ) -> dict[str, list[dict[str, Any]]]:
        """Source-observed forms per part of speech, best passage first, then the commoner form.

        `limit` keeps the first forms of each part of speech (the v1 engine's cap). Compose (v2) passes None: every
        word of every passage of the group is a candidate, so a word from a lower-ranked passage is never cut.
        """
        if not matches:
            return {}
        nlp = self._load()
        # Keep one flattened candidate per exact source-observed form while making
        # its lemma/POS/morphology family explicit. Wisp never fabricates an
        # inflected surface form and presents it as sourced corpus language.
        aggregates: dict[tuple[str, str, str, str], dict[str, Any]] = {}
        provenance_keys: dict[
            tuple[str, str, str, str], set[tuple[object, ...]]
        ] = defaultdict(set)
        texts = [str(match["text"]) for match in matches]
        try:
            documents: Iterable[Any] = nlp.pipe(texts, batch_size=16)
            for match, document in zip(matches, documents, strict=True):
                for token in document:
                    pos = str(token.pos_).upper()
                    text = str(token.text).strip()
                    lemma = str(token.lemma_ or token.text).strip().casefold()
                    morph = _morph_dict(token)
                    morphology = _morph_string(token, morph)
                    if (
                        pos not in _CANDIDATE_POS
                        or bool(getattr(token, "is_space", False))
                        or bool(getattr(token, "is_punct", False))
                        or not any(character.isalnum() for character in text)
                        or not lemma
                    ):
                        continue
                    key = (pos, lemma, morphology, text)
                    record = aggregates.setdefault(
                        key,
                        {
                            "text": text,
                            "lemma": lemma,
                            "pos": pos,
                            "morphology": morphology,
                            "morph": morph,
                            "family": {
                                "lemma": lemma,
                                "pos": pos,
                                "morphology": morphology,
                                "morph": morph,
                            },
                            "count": 0,
                            "best_score": float(match["score"]) if match.get("score") is not None else float("-inf"),
                            "provenance": [],
                        },
                    )
                    record["count"] += 1
                    if match.get("score") is not None:
                        record["best_score"] = max(float(record["best_score"]), float(match["score"]))
                    source = match.get("source", {})
                    token_start = getattr(token, "idx", None)
                    token_end = (
                        int(token_start) + len(str(token.text))
                        if type(token_start) is int
                        else None
                    )
                    provenance = {
                        "book_id": match["book_id"],
                        "paragraph_id": match["paragraph_id"],
                        "chunk_id": match.get("chunk_id", match["paragraph_id"]),
                        "section_id": match["section_id"],
                    }
                    # Browsing is an observed source selection, not a ranked
                    # retrieval. Never fabricate a score for its vocabulary.
                    for field in ("rank", "score", "passage_id", "experiment_id", "query_experiment_id", "probe_id", "origin"):
                        if field in match:
                            provenance[field] = match[field]
                    if type(token_start) is int and token_end is not None:
                        parent_start = int(source.get("paragraph_char_start", 0))
                        provenance.update(
                            {
                                "chunk_char_start": token_start,
                                "chunk_char_end": token_end,
                                "paragraph_char_start": parent_start + token_start,
                                "paragraph_char_end": parent_start + token_end,
                            }
                        )
                    provenance_key = tuple(provenance.values())
                    if provenance_key not in provenance_keys[key]:
                        provenance_keys[key].add(provenance_key)
                        record["provenance"].append(provenance)
        except WispError:
            raise
        except Exception as exc:
            raise WispError("pos_failed", "Part-of-speech candidate extraction failed.", status_code=500) from exc

        grouped: dict[str, list[dict[str, Any]]] = {}
        for pos in sorted(_CANDIDATE_POS):
            values = [
                record
                for (record_pos, _lemma, _morphology, _text), record in aggregates.items()
                if record_pos == pos
            ]
            values.sort(
                key=lambda value: (
                    -float(value["best_score"]),
                    -int(value["count"]),
                    str(value["lemma"]),
                    str(value["morphology"]),
                    str(value["text"]).casefold(),
                    str(value["text"]),
                )
            )
            for value in values:
                value.pop("best_score", None)
            if values:
                grouped[pos] = values if limit is None else values[:limit]
        return grouped

    def _load(self) -> Any:
        if self._nlp is not None:
            return self._nlp
        try:
            import spacy

            self._nlp = spacy.load(self.model_name)
        except Exception as exc:
            raise WispError(
                "pos_model_missing",
                f"The required local spaCy model {self.model_name} is unavailable.",
                status_code=503,
            ) from exc
        return self._nlp


def _morph_dict(token: Any) -> dict[str, str]:
    value = getattr(token, "morph", None)
    to_dict = getattr(value, "to_dict", None)
    if callable(to_dict):
        raw = to_dict()
        if isinstance(raw, dict):
            return {str(key): str(raw_value) for key, raw_value in sorted(raw.items())}
    text = str(value or "").strip()
    parsed: dict[str, str] = {}
    for feature in text.split("|") if text else []:
        key, separator, feature_value = feature.partition("=")
        if separator and key and feature_value:
            parsed[key] = feature_value
    return dict(sorted(parsed.items()))


def _morph_string(token: Any, morph: dict[str, str]) -> str:
    value = str(getattr(token, "morph", "") or "").strip()
    if value:
        return value
    return "|".join(f"{key}={feature_value}" for key, feature_value in morph.items())
