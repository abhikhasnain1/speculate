/**
 * The axis strip's beeswarm (package 2C): every passage is a dot at its score along a line, and dots that would overlap
 * are stacked to either side of the line. Pure, deterministic and free of randomness, so the placement can be tested.
 *
 * Two methods, chosen by how many dots there are:
 *   - `beeswarm` (exact): each dot keeps its own x. Dots are placed in order of x; each takes the offset nearest the
 *     line at which it clears every dot already placed (the candidates are the line itself and the spots just touching
 *     a placed neighbour). No two dots ever overlap. Cost grows with the crowding, so it is used up to EXACT_MAX dots.
 *   - `columnSwarm` (dense): x is snapped to columns one dot wide and each column stacks its dots to either side of
 *     the line in turn. Linear in the number of dots, and again no overlaps. It is what a dot histogram is, and the
 *     radius shrinks until the tallest column fits.
 * `layoutSwarm` picks between them and chooses the radius.
 */

/** Up to this many dots the exact beeswarm is used. */
export const EXACT_MAX = 1800;

export interface Swarm {
  /** Final x of each input dot (the input x for the exact method, the column centre for the dense one). */
  x: Float64Array;
  /** Offset of each input dot from the line, positive downward. */
  y: Float64Array;
  /** The dot radius the layout was made for. */
  r: number;
  mode: 'exact' | 'columns';
  /** Largest |y| + r: the half-height the swarm needs. */
  half: number;
}

/**
 * Exact beeswarm of dots of radius `r` at `xs` (same unit as `r`). Returns each dot's offset from the line, in input
 * order. Ties between the two sides go to the side with fewer dots so far, then downward, so the swarm stays balanced.
 */
export function beeswarm(xs: ArrayLike<number>, r: number): Float64Array {
  const n = xs.length;
  const out = new Float64Array(n);
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => xs[a]! - xs[b]! || a - b);
  const d = 2 * r;
  const d2 = d * d - 1e-9;
  const px: number[] = [];
  const py: number[] = [];
  let start = 0;
  let above = 0;
  let below = 0;
  for (const i of order) {
    const x = xs[i]!;
    while (start < px.length && x - px[start]! >= d) start++;
    const cands: number[] = [0];
    for (let k = start; k < px.length; k++) {
      const dx = x - px[k]!;
      const dy = Math.sqrt(Math.max(d * d - dx * dx, 0));
      cands.push(py[k]! + dy, py[k]! - dy);
    }
    // Nearest the line first; of two spots equally near, the side with fewer dots so far.
    const prefer = above <= below ? 1 : -1;
    cands.sort(
      (a, b) =>
        Math.abs(a) - Math.abs(b) ||
        (Math.sign(a) === prefer ? 0 : 1) - (Math.sign(b) === prefer ? 0 : 1),
    );
    let best = 0;
    for (const y of cands) {
      let clear = true;
      for (let k = start; k < px.length; k++) {
        const dx = x - px[k]!;
        const dy = y - py[k]!;
        if (dx * dx + dy * dy < d2) {
          clear = false;
          break;
        }
      }
      if (clear) {
        best = y;
        break;
      }
    }
    px.push(x);
    py.push(best);
    out[i] = best;
    if (best > 0) above++;
    else if (best < 0) below++;
  }
  return out;
}

/**
 * Dense layout: x snapped to columns of width 2r starting at `x0`, each column's dots stacked on both sides of the
 * line (the first on the line, then +2r, -2r, +4r ...). Returns snapped x and the offsets, in input order.
 */
export function columnSwarm(
  xs: ArrayLike<number>,
  r: number,
  x0 = 0,
): { x: Float64Array; y: Float64Array } {
  const n = xs.length;
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const d = 2 * r;
  const counts = new Map<number, number>();
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => xs[a]! - xs[b]! || a - b);
  for (const i of order) {
    const col = Math.floor((xs[i]! - x0) / d);
    const k = counts.get(col) ?? 0;
    counts.set(col, k + 1);
    x[i] = x0 + (col + 0.5) * d;
    const level = Math.ceil(k / 2);
    y[i] = k === 0 ? 0 : (k % 2 === 1 ? 1 : -1) * level * d;
  }
  return { x, y };
}

function halfHeight(y: Float64Array, r: number): number {
  let m = 0;
  for (let i = 0; i < y.length; i++) m = Math.max(m, Math.abs(y[i]!));
  return m + r;
}

export interface SwarmOptions {
  /** Room for the swarm either side of the line, px. */
  maxHalf: number;
  /** Largest and smallest dot radius, px. */
  rMax?: number;
  rMin?: number;
  /** The left edge of the line, px, so columns line up with it. */
  x0?: number;
}

/**
 * Lays out dots at `xs` (px). The radius starts at `rMax` and shrinks in steps until the swarm fits in `maxHalf`; at
 * `rMin` it is what it is (the caller can let it overflow or clip). Up to EXACT_MAX dots use the exact beeswarm.
 */
export function layoutSwarm(xs: ArrayLike<number>, opts: SwarmOptions): Swarm {
  const { maxHalf, rMax = 3.5, rMin = 0.75, x0 = 0 } = opts;
  const n = xs.length;
  const exact = n <= EXACT_MAX;
  let r = rMax;
  for (;;) {
    let out: Swarm;
    if (exact) {
      const y = beeswarm(xs, r);
      out = {
        x: Float64Array.from(xs as ArrayLike<number>),
        y,
        r,
        mode: 'exact',
        half: halfHeight(y, r),
      };
    } else {
      const c = columnSwarm(xs, r, x0);
      out = { ...c, r, mode: 'columns', half: halfHeight(c.y, r) };
    }
    if (out.half <= maxHalf || r <= rMin) return out;
    r = Math.max(rMin, r - (r > 2 ? 0.5 : 0.25));
  }
}

/** A uniform grid over dot positions, to find the dot nearest a pointer without looking at every dot. */
export class DotGrid {
  private readonly cell: number;
  private readonly cells = new Map<number, number[]>();
  private readonly xs: ArrayLike<number>;
  private readonly ys: ArrayLike<number>;

  constructor(xs: ArrayLike<number>, ys: ArrayLike<number>, cell = 16) {
    this.xs = xs;
    this.ys = ys;
    this.cell = cell;
    for (let i = 0; i < xs.length; i++) {
      const key = this.key(Math.floor(xs[i]! / cell), Math.floor(ys[i]! / cell));
      const list = this.cells.get(key);
      if (list) list.push(i);
      else this.cells.set(key, [i]);
    }
  }

  private key(cx: number, cy: number): number {
    return cx * 100003 + cy;
  }

  /** The index of the dot nearest (x, y) within `reach` px, or -1. Ties go to the lower index. */
  nearest(x: number, y: number, reach: number): number {
    const c = this.cell;
    const lo = Math.floor((x - reach) / c);
    const hi = Math.floor((x + reach) / c);
    const top = Math.floor((y - reach) / c);
    const bottom = Math.floor((y + reach) / c);
    let best = -1;
    let bestSq = reach * reach;
    for (let cx = lo; cx <= hi; cx++)
      for (let cy = top; cy <= bottom; cy++)
        for (const i of this.cells.get(this.key(cx, cy)) ?? []) {
          const dx = this.xs[i]! - x;
          const dy = this.ys[i]! - y;
          const d = dx * dx + dy * dy;
          if (d < bestSq || (d === bestSq && best >= 0 && i < best)) {
            bestSq = d;
            best = i;
          }
        }
    return best;
  }
}
