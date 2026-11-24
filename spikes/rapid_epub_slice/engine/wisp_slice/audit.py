"""Sanitized local verification command for the bounded research slice.

This command is intentionally unsuitable as an end-user importer: it exists only
to gather structural evidence without printing paths, probes, or source passages.
"""

from __future__ import annotations

import argparse
import json
import sys
from typing import Any

from .constants import MAX_SENTENCES_PER_CHUNK, MAX_TOP_K
from .engine import WispEngine
from .errors import WispError


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Sanitized Wisp EPUB verification")
    parser.add_argument("epubs", nargs="+", help="local EPUB paths (never printed)")
    parser.add_argument(
        "--index-defaults",
        action="store_true",
        help="index the automatic section selections after inspecting",
    )
    parser.add_argument(
        "--probe",
        help="run a probe after indexing (the phrase and passage text are never printed)",
    )
    parser.add_argument("--top-k", type=int, default=5, choices=range(1, MAX_TOP_K + 1))
    parser.add_argument(
        "--sentences-per-chunk",
        type=int,
        default=0,
        choices=range(0, MAX_SENTENCES_PER_CHUNK + 1),
        help="0 preserves source paragraphs; positive values create sentence windows",
    )
    args = parser.parse_args(argv)
    if args.probe is not None and not args.index_defaults:
        parser.error("--probe requires --index-defaults")

    engine = WispEngine()
    report: dict[str, Any] = {"inspection_count": len(args.epubs), "inspections": []}
    book_ids: list[str] = []
    failures = False
    for source_number, path in enumerate(args.epubs, start=1):
        try:
            inspection = engine.inspect_book(path)
            safe = sanitize_inspection(source_number, inspection)
            if args.index_defaults:
                selected = [
                    section["id"]
                    for section in inspection["sections"]
                    if section["selected_by_default"]
                ]
                indexed = engine.index_book(
                    path,
                    selected,
                    str(inspection["book"]["inspection_id"]),
                    sentences_per_chunk=args.sentences_per_chunk,
                )
                safe["index"] = {
                    "paragraph_count": indexed["book"]["paragraph_count"],
                    "chunk_count": indexed["book"]["chunk_count"],
                    "sentence_count": indexed["book"]["sentence_count"],
                    "word_count": indexed["book"]["word_count"],
                    "selected_section_count": len(indexed["book"]["selected_section_ids"]),
                    "cache_hit": indexed["book"]["cache_hit"],
                    "model": indexed["book"]["model"],
                    "chunking": indexed["book"]["chunking"],
                }
                book_ids.append(indexed["book"]["book_id"])
            report["inspections"].append(safe)
        except WispError as exc:
            failures = True
            report["inspections"].append(
                {"source_number": source_number, "error": exc.as_detail()}
            )
        except Exception:
            failures = True
            report["inspections"].append(
                {
                    "source_number": source_number,
                    "error": {
                        "code": "unexpected_failure",
                        "message": "Inspection failed without emitting source details.",
                    },
                }
            )

    if args.probe is not None and book_ids and not failures:
        try:
            report["probe"] = sanitize_probe(engine.run_probe(book_ids, args.probe, args.top_k))
        except WispError as exc:
            failures = True
            report["probe"] = {"error": exc.as_detail()}
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 1 if failures else 0


def sanitize_inspection(source_number: int, inspection: dict[str, Any]) -> dict[str, Any]:
    sections = inspection["sections"]
    selected = [section for section in sections if section["selected_by_default"]]
    return {
        "source_number": source_number,
        "selection": {
            "section_count": len(sections),
            "selected_section_count": len(selected),
            "selected_paragraph_count": sum(int(section["paragraph_count"]) for section in selected),
            "selected_word_count": sum(int(section["word_count"]) for section in selected),
        },
        "sections": [
            {
                "section_number": index + 1,
                "spine_index": section["spine_index"],
                "word_count": section["word_count"],
                "paragraph_count": section["paragraph_count"],
                "selected_by_default": section["selected_by_default"],
                "confidence": section["confidence"],
            }
            for index, section in enumerate(sections)
        ],
    }


def sanitize_probe(result: dict[str, Any]) -> dict[str, Any]:
    return {
        "top_k": result["top_k"],
        "books": [
            {
                "source_number": source_number,
                "match_count": len(book["matches"]),
                "matches": [
                    {
                        "rank": match["rank"],
                        "score": match["score"],
                    }
                    for match in book["matches"]
                ],
            }
            for source_number, book in enumerate(result["books"], start=1)
        ],
        "candidate_counts_by_pos": {
            pos: len(candidates) for pos, candidates in result["candidates_by_pos"].items()
        },
    }


if __name__ == "__main__":
    sys.exit(main())
