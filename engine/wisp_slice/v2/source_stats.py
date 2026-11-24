"""What a source will give when embedded, worked out from its extracted text (not from its file size), and the
decisions the shared cleanup step recorded for it."""
from __future__ import annotations

import math

from ..embeddings import max_passage_chars
from ..epub import count_words
from ..textsplit import sentence_spans
from .cleanup import MIN_PASSAGE_WORDS, summarize
from .embedding import normalize_chunking, normalize_options
from .exclusions import kept_pieces, resolve
from .extract import DEFAULT_MAX_PASSAGE_CHARS, Extracted, chunk_source, passage_limit
from .util import err

MAX_SOURCES = 5000
MAX_LISTED_DECISIONS = 500


def _passages(extracted: Extracted, chunking: dict, max_chars: int, resolution) -> int:
    """Passages this source would make. Paragraph passages are counted exactly; sentence windows use a quick
    sentence count (the real cut uses spaCy), so they can differ by a few percent."""
    if chunking["mode"] == "paragraph":
        return len(chunk_source(extracted, chunking, None, max_chars, resolution=resolution))
    size = int(chunking["size"])
    total = 0
    for piece in kept_pieces(extracted, resolution):
        text = piece.paragraph.text
        windows = math.ceil(len(sentence_spans(text)) / size)
        total += max(windows, math.ceil(len(text) / passage_limit(text, max_chars)))
    return total


def estimate(library, embedding, payload: dict) -> dict:
    """Passage and word counts for some sources, for the embed sheet's review step."""
    ids = payload.get("source_ids")
    if not isinstance(ids, list) or len(ids) > MAX_SOURCES or any(not isinstance(i, str) for i in ids):
        raise err("invalid_request", "source_ids must be a list of source ids.", 422, field="source_ids")
    chunking = normalize_chunking(payload.get("chunking", {"mode": "paragraph"}))
    model = payload.get("model")
    provider = embedding.embedders.get(model) if isinstance(model, str) else None
    max_chars = (max_passage_chars(provider) if provider is not None else None) or DEFAULT_MAX_PASSAGE_CHARS
    rows, totals = [], {"words": 0, "passages": 0, "skipped": 0}
    for source_id in dict.fromkeys(ids):
        try:
            _, extracted = library.verified_extraction(source_id)
        except Exception as exc:  # a missing or changed file is reported, not fatal
            detail = exc.as_detail() if hasattr(exc, "as_detail") else {"code": "estimate_failed", "message": str(exc)}
            rows.append({"id": source_id, "words": 0, "passages": 0, "skipped": 0, "error": detail})
            continue
        resolution = resolve(extracted, library.saved_exclusions(source_id))
        pieces = kept_pieces(extracted, resolution)
        words = sum(count_words(p.paragraph.text) for p in pieces)
        passages = _passages(extracted, chunking, max_chars, resolution)
        kept_ids = {p.paragraph.id.partition("~")[0] for p in pieces}
        skipped = sum(1 for e in extracted.paragraphs if e.paragraph.id not in kept_ids)
        rows.append({"id": source_id, "words": words, "passages": passages, "skipped": skipped})
        totals["words"] += words
        totals["passages"] += passages
        totals["skipped"] += skipped
    options = normalize_options(payload.get("options"))
    passes = 2 if options["clustering"] else 1
    dimension = getattr(provider, "dimension", None)
    return {"sources": rows, **totals, "exact": chunking["mode"] == "paragraph", "embedding_passes": passes,
            "hide_names": options["hide_names"],
            "vector_bytes": totals["passages"] * int(dimension) * 4 * passes if dimension else None}


def cleanup_report(library, source_id: str) -> dict:
    """Everything the cleanup step suggests leaving out of this source, and why."""
    _, extracted = library.verified_extraction(source_id)
    decisions = extracted.decisions
    kept = sum(1 for e in extracted.paragraphs if e.skip is None and extracted.sections[e.section].suggestion is None)
    return {"source_id": source_id, "min_passage_words": MIN_PASSAGE_WORDS, "passages": len(extracted.paragraphs),
            "kept_passages": kept,
            "skipped_count": len(decisions), "counts": summarize(decisions),
            "skipped": [d.as_dict() for d in decisions[:MAX_LISTED_DECISIONS]],
            "has_more": len(decisions) > MAX_LISTED_DECISIONS}
