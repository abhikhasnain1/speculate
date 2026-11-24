"""Writes impose.json: the engine's imposition geometry, for the frontend port (src/features/zines/impose.ts) to match.
Run from spikes/rapid_epub_slice/engine:  python ../desktop/tests/unit/zines/fixtures/gen_impose.py
"""
import json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[5] / "engine"))
from wisp_slice.v2.zines import impose
from wisp_slice.v2.zines.house import MM, PAPER_MM

out = {"papers": {}, "formats": {}, "booklet": {}}
for name, (w, h) in list(PAPER_MM.items()) + [("custom_300x200", (300.0, 200.0))]:
    geo = impose.geometry(w, h)
    out["papers"][name] = {"paper_mm": [w, h], "margin_mm": geo.margin / MM, "panel_w_mm": geo.panel_w / MM,
                            "panel_h_mm": geo.panel_h / MM}
for fmt in ("mini8", "two_sheet16"):
    specs = impose.sheet_specs(fmt)
    out["formats"][fmt] = [{"number": s.number, "total": s.total, "label": s.label,
                            "cells": {str(k): list(v) for k, v in s.cells.items()},
                            "instruction": impose.instruction(s)} for s in specs]
    out["booklet"][fmt] = impose.simulate_booklet(specs)
out["cut_columns"] = list(impose.CUT_COLUMNS)
out["min_panel_mm"] = impose.MIN_PANEL_MM
dest = Path(__file__).with_name("impose.json")
dest.write_text(json.dumps(out, indent=1))
print("wrote", dest)
