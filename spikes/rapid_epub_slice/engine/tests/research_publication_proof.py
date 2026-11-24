"""Render invented research proofs only into an explicitly selected external root.

Run: python -m tests.research_publication_proof --output-root <external-temp-folder>
Optionally compare a saved prior publishing.py via --baseline-renderer <path>.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
from pathlib import Path

from wisp_slice import publishing
from wisp_slice.publishing import PAGE_SIZES, PublicationStore, render_publication
from wisp_slice.research_figures import freeze_figure
from wisp_slice.workspace import WorkspaceStore
from .test_publishing import _segmented_poem
from .test_research_figures import figure_options, invented_experiment


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-root", type=Path, required=True)
    parser.add_argument("--baseline-renderer", type=Path)
    args = parser.parse_args()
    output = args.output_root.resolve()
    repo = Path(__file__).resolve().parents[4]
    if output == repo or output.is_relative_to(repo):
        parser.error("Proofs require an external temporary root, never a Git workspace.")
    output.mkdir(parents=True, exist_ok=False)
    workspace = WorkspaceStore(output / "private")
    poem = _segmented_poem(workspace, "sun and moon\n  star stays\n", {0: ("star", 1), 2: ("moon", 0)})
    publications = PublicationStore(workspace)
    experiment = invented_experiment()
    options = figure_options() + [
        {"kind": "constellation", "dimensions": 3, "yaw": .8, "pitch": .3, "caption": "Invented orbit proof."},
        {"kind": "telescope", "query_indices": [0], "telescope": {"context_id": "context-invented", "reference": {"fixed": True},
            "versions": [{"label": label, "score": score, "segments": [{"paragraph_id": "paragraph-invented", "start": 0, "end": length}],
                          "text": "Invented private context."} for label, score, length in (("Sentence", .42, 18), ("Paragraph", .61, 60), ("Expanded", .36, 180))]}},
        {"kind": "trail", "trail": {"poem_id": poem["poem_id"], "poem_revision": 1,
            "rows": [{"occurrence": 0, "selected_text": "star", "history_status": "unavailable", "candidate": {"text": "star"}, "retrievals": []}]}}]
    figures = [freeze_figure(experiment, option) for option in options]
    summary = []
    prior = None
    if args.baseline_renderer:
        spec = importlib.util.spec_from_file_location("wisp_slice._baseline_proof", args.baseline_renderer)
        prior = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(prior)
        prior._font_paths = publishing._font_paths
    for size in PAGE_SIZES:
        record = publications.create(title="Research signals", page_size=size, poems=[{"poem_id": poem["poem_id"], "revision": 1}])
        if prior is not None:
            for template in ("wisp-signal-print-v1", "wisp-signal-print-v2"):
                comparison = {**record, "template": template}
                assert render_publication(comparison) == prior.render_publication(comparison), (size, template)
        zine = publications.create(title="Research signals", page_size=size,
                                  poems=[{"poem_id": poem["poem_id"], "revision": 1}], figures=figures)
        reader, imposed, manifest = render_publication(zine)
        assert (reader, imposed, manifest) == render_publication(zine)
        (output / f"{size}-reader.pdf").write_bytes(reader)
        (output / f"{size}-print.pdf").write_bytes(imposed)
        (output / f"{size}-manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), "utf-8")
        summary.append({"size": size, "reader_pages": manifest["reader_pages"], "imposed_sides": manifest["sheets"] * 2,
                        "figures": len(figures), "legacy_v1_v2_equal": prior is not None})
    (output / "proof-summary.json").write_text(json.dumps(summary, indent=2), "utf-8")
    print(json.dumps(summary))


if __name__ == "__main__":
    main()
