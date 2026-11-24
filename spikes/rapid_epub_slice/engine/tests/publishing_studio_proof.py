"""Optional actual-PDF proof using invented text only; outputs outside the repository.

Run with ``python -m tests.publishing_studio_proof``. The emitted preview folders
contain every reader page; reader/print artifacts are the exact reviewed bytes.
"""
import json
from pathlib import Path
import tempfile

from wisp_slice.workspace import WorkspaceStore
from wisp_slice.publishing_studio import PublishingStudio
from .test_publishing import _segmented_poem, poem


def main():
    root = Path(tempfile.mkdtemp(prefix="WispPublishingProof-"))
    workspace = WorkspaceStore(root)
    marked = _segmented_poem(workspace, "star stays\n\n  river returns  ", {0: ("relay", 0), 2: ("harbor", 1)})
    for segment in marked["occurrences"]:
        if segment.get("text") in ("relay", "harbor"):
            segment["candidate"] = {"text": segment["text"], "pos": "NOUN", "provenance": [
                {"book_title": "Invented river book", "section_label": "Harbor lights", "source": {"page_index": 2},
                 "passage_id": "passage-invented", "origin": "browse"}]}
    marked = workspace.create_poem(name=marked["name"], authors=marked["authors"], metadata={}, original_text=marked["original_text"],
                                   transformed_text=marked["transformed_text"], occurrences=marked["occurrences"], provenance={}, session_payload={})
    tall = poem(workspace, title="Returning lines", text="\n".join(f"  River {index:03d} returns  " for index in range(1, 91)))
    studio = PublishingStudio(workspace)
    editions = []
    for key, saved, settings in (("signal", marked, {"theme": "signal", "text_mode": "comparison"}),
                                 ("print", tall, {"theme": "print", "orientation": "landscape", "columns": 2, "margin_points": 24})):
        draft = studio.save("draft", {"name": key + " proof", "expected_revision": 0, "idempotency_key": key + "-save",
                    "definition": {"title": "Night readings", "page_size": "A5", "poems": [{"poem_id": saved["poem_id"], "revision": 1}],
                      "settings": settings, "editorial": {"subtitle": "A composed edition", "creator": "Invented Poet", "date": "2026",
                        "edition": "First edition", "introduction": "Two versions of a small invented poem.\n\nThis edition keeps the original and transformed lines intact.",
                        "colophon": "Prepared as an invented fixture for page inspection.", "include_provenance": True}}})
        frozen = studio.freeze(draft["draft_id"], {"expected_revision": 1, "idempotency_key": key + "-preview"})
        preview = studio.preview(frozen["zine_id"], frozen["definition_sha256"])
        exported = studio.export(preview["zine_id"], preview["preview_sha256"])
        assert exported["files"]["reader"]["sha256"] == preview["reader_sha256"]
        editions.append({"mode": key, "pages": preview["reader_pages"], "preview_sha256": preview["preview_sha256"],
                         "preview_dir": str(root / "publications" / "previews" / preview["zine_id"]),
                         "reader": str(studio.publications.artifact_path(preview["zine_id"], "reader")),
                         "print": str(studio.publications.artifact_path(preview["zine_id"], "print"))})
    report = {"workspace": str(root), "editions": editions}
    (root / "publishing-proof.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report))


if __name__ == "__main__":
    main()
