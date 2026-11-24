"""Imposition: where each finished page sits on the sheet, the cut/fold/crop marks, and a fold simulation
that reads the booklet back out of the panel positions and rotations (used by the tests as the proof).

Sheet (landscape, front side only), panels (row, column), row 0 = top, rotation in degrees:

    top row     5v  4v  3v  2v      (rotated 180)
    bottom row  6   7   8   1

* Solid CUT along the horizontal centre between the two middle panels (columns 1 and 2).
* Dashed FOLD on every other panel boundary (all three verticals; the centre horizontal at the two outer columns).
* Page 1 (front cover) is bottom right. Fold the sheet in half along the centre horizontal, push the two ends
  together so the cut opens into a cross, and flatten into a booklet. No glue, no staples.

two_sheet16: two such sheets. Sheet 1 (outer) carries pages 1-4 and 13-16, sheet 2 (inner) pages 5-12; sheet 2
nests inside sheet 1.
"""
from __future__ import annotations

from dataclasses import dataclass

from ...errors import WispError
from .fonts import Fonts
from .house import COLORS, MM
from .ops import CircleOp, LineOp, RectOp, TextOp

MINI8_CELLS: dict[int, tuple[int, int, int]] = {
    1: (1, 3, 0), 2: (0, 3, 180), 3: (0, 2, 180), 4: (0, 1, 180),
    5: (0, 0, 180), 6: (1, 0, 0), 7: (1, 1, 0), 8: (1, 2, 0),
}
CUT_COLUMNS = (1, 2)
COVER_CELL = (1, 3)
MIN_PANEL_MM = 25.0


@dataclass(frozen=True)
class SheetSpec:
    number: int                      # 1-based
    total: int
    label: str                       # printed in the instruction strip
    cells: dict[int, tuple[int, int, int]]   # finished page number (1-based) -> (row, col, rotation)


def sheet_specs(fmt: str) -> list[SheetSpec]:
    if fmt == "mini8":
        return [SheetSpec(1, 1, "8-page mini zine", dict(MINI8_CELLS))]
    if fmt == "two_sheet16":
        outer = {(local if local <= 4 else local + 8): cell for local, cell in MINI8_CELLS.items()}
        inner = {local + 4: cell for local, cell in MINI8_CELLS.items()}
        return [SheetSpec(1, 2, "Sheet 1 of 2 \u2014 outer", outer), SheetSpec(2, 2, "Sheet 2 of 2 \u2014 inner", inner)]
    raise WispError("zine_format_not_imposable", "Only mini8 and two_sheet16 zines are imposed.", status_code=422,
                    context={"format": fmt})


@dataclass(frozen=True)
class Geometry:
    W: float
    H: float
    margin: float
    panel_w: float
    panel_h: float

    def panel_origin(self, row: int, col: int) -> tuple[float, float]:
        return self.margin + col * self.panel_w, self.H - self.margin - (row + 1) * self.panel_h


def geometry(paper_w_mm: float, paper_h_mm: float) -> Geometry:
    margin_mm = min(16.0, max(9.0, 0.05 * paper_h_mm))
    pw = (paper_w_mm - 2 * margin_mm) / 4
    ph = (paper_h_mm - 2 * margin_mm) / 2
    if pw < MIN_PANEL_MM or ph < MIN_PANEL_MM:
        raise WispError("paper_too_small", f"Each panel would be {pw:.0f} x {ph:.0f} mm; the minimum is {MIN_PANEL_MM:.0f} mm.",
                        status_code=422, context={"panel_w_mm": round(pw, 1), "panel_h_mm": round(ph, 1)})
    return Geometry(paper_w_mm * MM, paper_h_mm * MM, margin_mm * MM, pw * MM, ph * MM)


def instruction(spec: SheetSpec) -> str:
    text = f"{spec.label} \u00b7 CUT the solid line \u00b7 FOLD on the dashed lines \u00b7 fold in half, push the ends together, flatten"
    if spec.total == 2:
        text += " \u00b7 nest sheet 2 inside sheet 1" if spec.number == 1 else " \u00b7 nest inside sheet 1"
    return text


# --------------------------------------------------------------------------------------------- the marks
def scissors(x: float, y: float, s: float) -> list:
    """Scissors glyph pointing right, handles at x, centred on y. s = overall length in points."""
    ink = COLORS["ink"]
    hr = 0.17 * s
    ops: list = [RectOp(x - 0.9 * hr, y - 0.62 * s * 0.5, s * 1.05, 0.62 * s, fill=COLORS["white"], role="scissors_halo")]
    for sign in (1, -1):
        hx, hy = x + hr, y + sign * 0.2 * s
        ops.append(CircleOp(hx, hy, hr, stroke=ink, lw=0.7, role="scissors_handle"))
        ops.append(LineOp(hx + hr * 0.7, hy - sign * hr * 0.5, x + s, y - sign * 0.1 * s, 0.7, ink, role="scissors_blade"))
    return ops


def sheet_marks(geo: Geometry, spec: SheetSpec, fonts: Fonts) -> list:
    W, H, m, pw, ph = geo.W, geo.H, geo.margin, geo.panel_w, geo.panel_h
    left, right, bottom, top = m, W - m, m, H - m
    mid = H / 2
    ops: list = []
    fold = dict(lw=0.5, color=COLORS["g500"], dash=(3.0, 2.5), role="fold")
    for c in (1, 2, 3):                     # every vertical panel boundary, full height
        x = m + c * pw
        ops.append(LineOp(x, bottom, x, top, **fold))
    ops.append(LineOp(left, mid, m + pw, mid, **fold))              # centre horizontal: fold at the outer columns...
    ops.append(LineOp(m + 3 * pw, mid, right, mid, **fold))
    ops.append(LineOp(m + pw, mid, m + 3 * pw, mid, 0.9, COLORS["ink"], role="cut"))   # ...solid cut between the middle two
    s = min(3.6 * MM, 0.42 * m)
    ops += scissors(m + pw + 1.6 * MM, mid, s)
    # alignment ticks for the folds, in the margin
    tick = 0.28 * m
    for c in (1, 2, 3):
        x = m + c * pw
        ops.append(LineOp(x, top + 0.12 * m, x, top + 0.12 * m + tick, 0.5, COLORS["g500"], role="fold_tick"))
        ops.append(LineOp(x, bottom - 0.12 * m, x, bottom - 0.12 * m - tick, 0.5, COLORS["g500"], role="fold_tick"))
    for y in (mid,):
        ops.append(LineOp(left - 0.12 * m, y, left - 0.12 * m - tick, y, 0.5, COLORS["g500"], role="fold_tick"))
        ops.append(LineOp(right + 0.12 * m, y, right + 0.12 * m + tick, y, 0.5, COLORS["g500"], role="fold_tick"))
    # corner crop marks
    gap, length = 0.1 * m, 0.38 * m
    for cx, cy, dx, dy in ((left, top, -1, 1), (right, top, 1, 1), (left, bottom, -1, -1), (right, bottom, 1, -1)):
        ops.append(LineOp(cx + dx * gap, cy, cx + dx * (gap + length), cy, 0.5, COLORS["ink"], role="crop"))
        ops.append(LineOp(cx, cy + dy * gap, cx, cy + dy * (gap + length), 0.5, COLORS["ink"], role="crop"))
    # one-line instruction strip in the bottom margin
    text = instruction(spec)
    avail = W - 3.8 * m
    size = 8.0
    face = fonts.regular
    while fonts.width(text, face, size) > avail and size > 4.5:
        size -= 0.25
    if fonts.width(text, face, size) > avail:
        raise WispError("zine_strip_overflow", "The paper is too small for the instruction strip.", status_code=422,
                        context={"sheet": spec.number})
    fonts_ok = fonts.unsupported(text)
    if fonts_ok is not None:
        raise WispError("zine_unsupported_glyph", "The instruction strip cannot be drawn.", status_code=422)
    ops.append(TextOp(W / 2, 0.3 * m - 0.3 * size, text, face, size, COLORS["g700"], "c", role="strip"))
    return ops


# ------------------------------------------------------------------------------- fold simulation (proof)
def simulate_sheet(cells: dict[int, tuple[int, int, int]]) -> list[int]:
    """Read one folded sheet as a booklet, using only panel positions and rotations.

    The panel grid is 4 columns x 2 rows with a cut between the middle two panels of the centre line. The creases
    that remain are: the centre horizontal at the outer columns and the centre vertical (a leaf hinge: the two
    panels end up back to back), and the two outer verticals (a spread gutter: the panels end up facing, left to
    right in their own upright frames). Reading starts at the cover cell and alternates leaf, spread, leaf...
    """
    by_cell = {(r, c): p for p, (r, c, _) in cells.items()}
    for page, (r, c, rotation) in cells.items():
        # the top half folds over onto the bottom half, so a top-row panel must be printed upside down to read upright
        if rotation != (180 if r == 0 else 0):
            raise ValueError(f"page {page} would read upside down after folding")
    leaf: dict[int, int] = {}
    spread: dict[int, int] = {}
    for (r, c), p in by_cell.items():
        if r == 0 and c not in CUT_COLUMNS:
            q = by_cell[(1, c)]
            leaf[p], leaf[q] = q, p
        if (r, c + 1) in by_cell:
            q = by_cell[(r, c + 1)]
            if (c, c + 1) == CUT_COLUMNS:
                leaf[p], leaf[q] = q, p
            else:
                first, second = (p, q) if cells[p][2] == 0 else (q, p)     # rotated 180: the higher column reads first
                spread[first] = second
    order = [by_cell[COVER_CELL]]
    while True:
        partner = leaf[order[-1]]
        if partner in order:
            break
        order.append(partner)
        following = spread.get(partner)
        if following is None or following in order:
            break
        order.append(following)
    return order


def simulate_booklet(specs: list[SheetSpec]) -> list[int]:
    """Whole booklet reading order; a nested inner sheet opens at the middle of the outer sheet's reading order."""
    orders = [simulate_sheet(spec.cells) for spec in specs]
    merged = orders[-1]
    for outer in reversed(orders[:-1]):
        half = len(outer) // 2
        merged = outer[:half] + merged + outer[half:]
    return merged
