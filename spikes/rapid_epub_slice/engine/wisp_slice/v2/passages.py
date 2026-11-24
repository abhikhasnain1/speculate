"""The passage preview: a book's passages as they would be embedded, before anything is embedded.

`build_preview` cuts a source the way a database would (same passage size, same cleanup suggestions, same saved or
drafted exclusions) and returns what the preview panel shows:

* `items`: the passages in reading order as numbered cards (with word counts and quiet flags), with a "gap" between
  them wherever text is left out, saying why (a marker, a ticked-off section, a single passage, a cleanup suggestion);
* `outline`: the book's sections with whether each is in, partly in or out, and the cleanup step's reason when it
  suggested leaving one out;
* `markers`: where the story starts and ends, if the creator set them;
* `exclusions`: the checked exclusions the preview applied (ready to be saved as they are), and the anchors that went stale.

Nothing here writes anything.
"""
from __future__ import annotations

from typing import Any

from ..embeddings import max_passage_chars
from ..epub import count_words
from . import exclusions as exclusions_mod
from .exclusions import resolve
from .extract import DEFAULT_MAX_PASSAGE_CHARS, Extracted, chunk_source
from .util import err

MAX_ITEMS = 40_000
SHORT_WORDS = 12
EXCERPT = 160


def _notes(text: str, words: int, split: bool) -> list[tuple[str, str]]:
    """Quiet flags for a passage that looks odd: (flag, plain-words note)."""
    out: list[tuple[str, str]] = []
    if words < SHORT_WORDS:
        out.append(("short", f"Very short: {words} {'word' if words == 1 else 'words'}."))
    letters = sum(1 for c in text if c.isalpha())
    if len(text) >= 20 and letters / len(text) < 0.55:
        out.append(("odd", "Mostly numbers or symbols, not sentences."))
    elif words >= 2 and letters >= 8 and text.strip().isupper():
        out.append(("odd", "All capitals: this may be a heading or a page header."))
    if split:
        out.append(("split", "Cut at a sentence end: the paragraph was longer than a passage can be."))
    return out


def _excerpt(text: str) -> str:
    flat = " ".join(text.split())
    return flat if len(flat) <= EXCERPT else flat[:EXCERPT - 1] + "…"


def _marker(anchor: dict | None, text: str, edge: str) -> dict | None:
    if not anchor:
        return None
    return {"offset": anchor[edge], "excerpt": _excerpt(text[anchor["start"]:anchor["end"]])}


def build_preview(library: Any, embedding: Any, source_id: str, payload: dict) -> dict:
    from .embedding import normalize_chunking  # noqa: PLC0415 - embedding imports this package's other modules

    row, extracted = library.verified_extraction(source_id)
    chunking = normalize_chunking(payload.get("chunking", {"mode": "paragraph"}))
    model = payload.get("model")
    provider = embedding.embedders.get(model) if isinstance(model, str) else None
    max_chars = (max_passage_chars(provider) if provider is not None else None) or DEFAULT_MAX_PASSAGE_CHARS
    saved = library.saved_exclusions(source_id)
    draft = payload["exclusions"] if "exclusions" in payload else saved
    resolution = resolve(extracted, draft)
    drafts = chunk_source(extracted, chunking, embedding.extractor, max_chars, resolution=resolution)
    if not drafts:
        raise err("nothing_left", "Everything would be left out. Keep some of the text.", 409, source_id=source_id)
    return _preview(row, extracted, chunking, resolution, drafts, saved)


def _preview(row: Any, extracted: Extracted, chunking: dict, resolution: Any, drafts: list, saved: dict) -> dict:
    text = extracted.text
    events: list[tuple[int, int, dict]] = []
    per_section: dict[int, int] = {}
    for number, d in enumerate(drafts, 1):
        words = count_words(d.text)
        notes = _notes(d.text, words, d.split)
        per_section[d.section] = per_section.get(d.section, 0) + 1
        events.append((d.char_start, 1, {"kind": "passage", "n": number, "start": d.char_start, "end": d.char_end, "words": words,
                                         "text": d.text, "section": d.section, "flags": [f for f, _ in notes],
                                         "notes": [n for _, n in notes], "split": d.split}))
    left_words = 0
    for a, b in resolution.ranges:
        piece = text[a:b]
        if not piece.strip():
            continue
        words = count_words(piece)
        left_words += words
        causes = [c.as_dict() for c in resolution.causes if c.start < b and c.end > a]
        events.append((a, 0, {"kind": "gap", "start": a, "end": b, "words": words, "excerpt": _excerpt(piece), "causes": causes}))
    events.sort(key=lambda e: (e[0], e[1]))
    items = [e[2] for e in events]
    truncated = len(items) > MAX_ITEMS
    outline = []
    put_back = {(c.start, c.end) for c in resolution.put_back if c.scope == "section"}
    for s in extracted.sections:
        length = max(1, s.char_end - s.char_start)
        covered = resolution.covers(s.char_start, s.char_end, quiet=True)
        state = "out" if covered >= length * 0.999 else "partly" if covered > 0 else "in"
        outline.append({"index": s.index, "label": s.label, "kind": s.kind, "start": s.char_start, "end": s.char_end,
                        "words": s.words, "paragraphs": s.paragraphs, "passages": per_section.get(s.index, 0), "state": state,
                        "suggested": ({"code": s.suggestion.code, "reason": s.suggestion.reason} if s.suggestion else None),
                        "put_back": (s.char_start, s.char_end) in put_back})
    clean = resolution.exclusions
    return {"source_id": row["id"], "title": row["title"], "format": extracted.format, "chunking": chunking,
            "total_words": sum(s.words for s in extracted.sections), "passage_count": len(drafts),
            "passage_words": sum(i["words"] for i in items if i["kind"] == "passage"), "left_out_words": left_words,
            "flagged": sum(1 for i in items if i["kind"] == "passage" and i["flags"]),
            "items": items[:MAX_ITEMS], "truncated": truncated, "outline": outline,
            "markers": {"start": _marker(clean["start"], text, "start"), "end": _marker(clean["end"], text, "end")},
            "exclusions": clean, "stale": resolution.stale,
            "changed": exclusions_mod.fingerprint(clean) != exclusions_mod.fingerprint(saved),
            "text_length": len(text)}


def save_exclusions(library: Any, source_id: str, payload: dict) -> dict:
    """Saves the exclusions with the source. The answer says which databases now differ from it."""
    if set(payload) - {"exclusions"}:
        raise err("invalid_request", "Only exclusions can be saved.", 422)
    saved = library.save_exclusions(source_id, payload.get("exclusions"))
    fingerprint = exclusions_mod.fingerprint(saved["exclusions"])
    rows = library.db.all(
        "SELECT e.id, e.title, m.exclusions_hash FROM db_member m JOIN embedding_db e ON e.id=m.db_id "
        "WHERE m.source_id=? AND e.deleted_at IS NULL ORDER BY e.created_at, e.rowid", (source_id,))
    return {"source_id": source_id, **saved, "has_exclusions": bool(fingerprint),
            "databases": [{"id": r["id"], "title": r["title"]} for r in rows if r["exclusions_hash"] != fingerprint]}
