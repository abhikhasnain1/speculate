"""Writes riso.json from engine riso.py (ink_rgb and nearest_ink) for the frontend port. Run from spikes/rapid_epub_slice/engine."""
import json, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[5] / "engine"))
from wisp_slice.v2.riso import INK_IDS, ink_rgb, nearest_ink, DEFAULT_PAPER

out = {"rgb": [], "nearest": []}
for ink in INK_IDS:
    for tint in (0, 25, 35, 50, 65, 100):
        out["rgb"].append({"ink": ink, "tint": tint, "paper": DEFAULT_PAPER, "rgb": list(ink_rgb(ink, tint, DEFAULT_PAPER))})
for colour in ("#FF0000", "#00FF00", "#123456", "#F7F3EA", "#888888", "#FFE800", "#FFFFFF", "#000000", "#C0A0FF"):
    for inks in (["fluorescent_pink", "blue"], ["black"], ["yellow", "teal", "red"]):
        out["nearest"].append({"colour": colour, "inks": inks, "paper": DEFAULT_PAPER, "result": nearest_ink(colour, inks, DEFAULT_PAPER)})
Path(__file__).with_name("riso.json").write_text(json.dumps(out))
print("wrote riso.json", len(out["rgb"]), len(out["nearest"]))
