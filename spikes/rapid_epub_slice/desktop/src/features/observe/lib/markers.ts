/** Layout of the numbered result markers over the 3D map. Pure, so the collision rule can be tested. */

export interface MarkerIn {
  key: string;
  rank: number;
  /** Screen position in px. */
  x: number;
  y: number;
}

export interface Marker extends MarkerIn {
  /** Whether the rank number is drawn. A marker that would sit under a better one becomes a plain dot. */
  label: boolean;
}

/** Radius in px of the best result's numbered marker, of the twentieth and later ones, and of a plain dot. */
export const MARKER_R_BEST = 10;
export const MARKER_R_LAST = 7.5;
export const MARKER_R_DOT = 4.5;

/**
 * Size is a second cue for rank, next to colour and the number: the best result is the biggest. A marker that lost its
 * number to a better neighbour is a small plain dot.
 */
export function markerRadius(rank: number, total: number, numbered: boolean): number {
  if (!numbered) return MARKER_R_DOT;
  const t = Math.min(Math.max((rank - 1) / Math.max(Math.min(total, 20) - 1, 1), 0), 1);
  return MARKER_R_BEST - (MARKER_R_BEST - MARKER_R_LAST) * t;
}

/** Closest two numbered markers may be, in px (a numbered disc is up to 20 px across, plus its 2 px gap ring). */
export const MARKER_GAP = 2 * MARKER_R_BEST;

/**
 * Greedy by rank: the best result always keeps its number, a later one keeps its number only when no
 * numbered marker is within `gap` px. The result is in draw order, worst first, so the best sits on top.
 */
export function placeMarkers(items: readonly MarkerIn[], gap = MARKER_GAP): Marker[] {
  const byRank = [...items].sort((a, b) => a.rank - b.rank);
  const shown: MarkerIn[] = [];
  const out: Marker[] = [];
  const limit = gap * gap;
  for (const m of byRank) {
    const clear = shown.every((s) => (s.x - m.x) ** 2 + (s.y - m.y) ** 2 >= limit);
    if (clear) shown.push(m);
    out.push({ ...m, label: clear });
  }
  return out.reverse();
}

export interface LabelIn {
  key: string;
  x: number;
  y: number;
  text: string;
}
export interface LabelOut extends LabelIn {
  /** Text anchor x and baseline-centre y. */
  tx: number;
  ty: number;
  anchor: 'start' | 'end';
}

/**
 * Short text labels beside points, nearest first: each goes to the right of its point, or to the left when that does
 * not fit, and is dropped when it would overlap a label already placed, a blocked rectangle or the edge of the view.
 */
export function placeLabels(
  items: readonly LabelIn[],
  width: number,
  height: number,
  blocked: readonly { x: number; y: number; w: number; h: number }[] = [],
  charW = 6.4,
): LabelOut[] {
  const rects = [...blocked];
  const out: LabelOut[] = [];
  const hit = (a: { x: number; y: number; w: number; h: number }) =>
    rects.some((b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h);
  for (const it of items) {
    const w = it.text.length * charW + 8;
    const h = 16;
    const options: [number, 'start' | 'end'][] = [
      [it.x + 11, 'start'],
      [it.x - 11, 'end'],
    ];
    for (const [tx, anchor] of options) {
      const r = { x: anchor === 'start' ? tx - 2 : tx - w + 2, y: it.y - h / 2, w, h };
      if (r.x < 4 || r.x + r.w > width - 4 || r.y < 4 || r.y + r.h > height - 4) continue;
      if (hit(r)) continue;
      rects.push(r);
      out.push({ ...it, tx, ty: it.y, anchor });
      break;
    }
  }
  return out;
}
