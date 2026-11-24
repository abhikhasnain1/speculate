"""Hide names (3D): neutral words in place of names, for the text an embedder reads, never for the text anyone sees.

People and places can be themes too, so this is an option chosen when a database is built, never the default. spaCy's
named-entity recogniser (`en_core_web_sm`, already bundled) finds names of people, peoples, organisations, places,
buildings and events, and each is replaced by a small neutral phrase chosen by its label (`REPLACEMENTS`). Only the text
sent to the embedder changes: passages are stored and shown as written.

Two grammar rules keep the result readable:
* a name that follows "the", "a" or "an" takes that word with it, so "the Thames" becomes "a place", never
  "the a place" (and "the Doctor" becomes "someone");
* the replacement starts with a capital letter when the words it replaces began a sentence.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Iterable

# entity label -> the neutral phrase. "a/an" is written out here, so an agreement is never computed from the new word.
REPLACEMENTS = {
    "PERSON": "someone",
    "NORP": "a group",            # nationalities, religious and political groups ("the Martians")
    "ORG": "an organisation",
    "GPE": "a place",             # countries, cities, states
    "LOC": "a place",             # mountains, rivers, seas, regions
    "FAC": "a building",          # buildings, bridges, airports
    "EVENT": "an event",
}
# What is not replaced, on purpose: dates, numbers, money and quantities carry no name; works of art and products are
# named things people quote, and are left to the model.
_BEFORE = re.compile(r"(?:^|(?<=\s))(the|a|an)\s+$", re.IGNORECASE)
_SENTENCE_END = re.compile(r"""(?:^|[.!?…]["'”’)\]]*\s+|\n\s*)$""")


@dataclass(frozen=True)
class Span:
    start: int
    end: int
    label: str


def article_for(phrase: str) -> bool:
    """Whether the replacement carries its own article ("a place", "an event")."""
    return phrase.startswith(("a ", "an "))


def hide_spans(text: str, spans: Iterable[Span]) -> str:
    """`text` with each span replaced by its neutral phrase. Spans must not overlap; unknown labels are left alone."""
    out = text
    for span in sorted(spans, key=lambda s: s.start, reverse=True):
        phrase = REPLACEMENTS.get(span.label)
        if phrase is None or not 0 <= span.start < span.end <= len(text):
            continue
        start = span.start
        before = _BEFORE.search(text[:start])
        if before is not None:
            start = before.start()
        if _SENTENCE_END.search(text[:start]) is not None or text[:start].strip() == "":
            phrase = phrase[0].upper() + phrase[1:]
        out = out[:start] + phrase + out[span.end:]
    return out


class NameHider:
    """Replaces names in passages using the engine's spaCy pipeline (only the entity recogniser runs)."""

    # Parts of the pipeline the recogniser does not need. Named explicitly so a pipeline without one still works.
    SKIP = ("parser", "tagger", "attribute_ruler", "lemmatizer", "senter")

    def __init__(self, extractor: Any) -> None:
        self._extractor = extractor

    def _nlp(self) -> Any:
        load = getattr(self._extractor, "_load", None)
        return load() if callable(load) else self._extractor

    def hide(self, texts: list[str]) -> list[str]:
        if not texts:
            return []
        nlp = self._nlp()
        skip = [name for name in self.SKIP if name in nlp.pipe_names]
        out: list[str] = []
        for text, doc in zip(texts, nlp.pipe(texts, batch_size=32, disable=skip), strict=True):
            out.append(hide_spans(text, [Span(e.start_char, e.end_char, e.label_) for e in doc.ents]))
        return out
