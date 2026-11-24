import type { QuerySpec } from '../../../api/types';
import { RISO_INK_BY_ID } from '../../../ui/riso';
import { cameraFromYawPitch, qRotate, type Camera, type Quat } from './camera3d';
import { mix } from './palette';

/** The two ends of the line a query measures along: an axis query's poles, or the plus and minus sides of arithmetic. */
export interface Poles {
  negative: string;
  positive: string;
}

/** Poles of a query that has a direction: an axis, or arithmetic with something added and something taken away. */
export function polesOf(spec: QuerySpec | null | undefined): Poles | null {
  if (!spec) return null;
  if (spec.kind === 'axis') return { negative: spec.negative, positive: spec.positive };
  if (spec.kind === 'arithmetic') {
    const add = spec.terms.filter((t) => (t.weight ?? 1) > 0).map((t) => t.text.trim());
    const take = spec.terms.filter((t) => (t.weight ?? 1) < 0).map((t) => t.text.trim());
    if (add.length > 0 && take.length > 0)
      return { negative: take.join(' + '), positive: add.join(' + ') };
  }
  return null;
}

export type Vec3 = [number, number, number];

export interface AxisLine {
  /** Where the low end of the axis sits in the map: the middle of the passages that score lowest on it. */
  negative: Vec3;
  /** The same for the high end. */
  positive: Vec3;
  /** The p05 and p95 of the values, the range the colours spread over. */
  lo: number;
  hi: number;
}

/**
 * Places an axis in the 3D map. The map's layout knows nothing about a query, so the two poles are put where the
 * passages that sit closest to each pole are: the centre of the lowest-scoring and of the highest-scoring `fraction`
 * of passages (at least three each). `values` has one number per point, in map order. Null when there is no line
 * to draw (too few points, or both ends in the same place).
 */
export function axisLine(
  pos: Float32Array,
  values: readonly number[] | undefined,
  fraction = 0.05,
): AxisLine | null {
  const n = pos.length / 3;
  if (!values || values.length !== n || n < 6) return null;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => values[a]! - values[b]!);
  const k = Math.min(Math.max(3, Math.floor(n * fraction)), Math.floor(n / 2));
  const centre = (idx: number[]): Vec3 => {
    const c: Vec3 = [0, 0, 0];
    for (const i of idx) for (let d = 0; d < 3; d++) c[d] = c[d]! + pos[i * 3 + d]!;
    return [c[0]! / idx.length, c[1]! / idx.length, c[2]! / idx.length];
  };
  const negative = centre(order.slice(0, k));
  const positive = centre(order.slice(n - k));
  const len = Math.hypot(
    positive[0] - negative[0],
    positive[1] - negative[1],
    positive[2] - negative[2],
  );
  if (len < 1e-3) return null;
  const at = (q: number) => values[order[Math.min(Math.max(Math.round(q * (n - 1)), 0), n - 1)]!]!;
  return { negative, positive, lo: at(0.05), hi: at(0.95) };
}

/** The line drawn a little past both centres, so the arrow reaches beyond the clusters it joins. */
export function extended(line: AxisLine, by = 0.12): { from: Vec3; to: Vec3 } {
  const d = line.positive.map((v, i) => v - line.negative[i]!);
  return {
    from: line.negative.map((v, i) => v - d[i]! * by) as Vec3,
    to: line.positive.map((v, i) => v + d[i]! * by) as Vec3,
  };
}

const NEG = RISO_INK_BY_ID['teal']!.hex;
const POS = RISO_INK_BY_ID['orange']!.hex;
export const AXIS_STOPS = { negative: NEG, positive: POS } as const;

/** Colour of a passage by where it falls on the axis: teal at the low end, the neutral in the middle, orange at the high end. */
export function axisTint(
  value: number,
  lo: number,
  hi: number,
  neutral: string,
  ends: { negative: string; positive: string } = AXIS_STOPS,
): string {
  const span = hi - lo;
  const t = span > 1e-9 ? Math.min(Math.max((value - lo) / span, 0), 1) : 0.5;
  return t < 0.5 ? mix(ends.negative, neutral, t * 2) : mix(neutral, ends.positive, (t - 0.5) * 2);
}

export function axisGradientCss(ends: { negative: string; positive: string } = AXIS_STOPS): string {
  return `linear-gradient(90deg, ${ends.negative}, var(--ink-3), ${ends.positive})`;
}

/** Where the map opens, and where Reset view returns: turned a little (about 30 degrees) and tilted (about 20), so all three directions show. */
export const HOME = { yaw: 0.52, pitch: -0.35, zoom: 0.78 } as const;

/** What the corner marker says when you hover it. */
export const GIZMO_HELP =
  'Broad spread: the main directions of difference between passages, 1 being the largest. They have no names; nearby passages are similar.';

/** Why there is no axis arrow in the "Similar together" arrangement, said where the arrow would be. */
export const AXIS_HIDDEN_HELP =
  'In "Similar together" passages are placed by what they are like, so an axis has no fixed direction and no arrow is drawn. The colours still show the axis; switch to "Broad spread" to see the arrow.';

export interface GizmoLine {
  /** "1", "2" or "3": the first is the direction passages differ most in. */
  label: string;
  /** Screen offset of the line's tip from the marker's centre, in px (y down). */
  dx: number;
  dy: number;
  /** Screen length of the line in px. */
  length: number;
}

/** The camera Reset view returns to: the map centred, turned and tilted as in HOME. */
export const HOME_CAM: Camera = cameraFromYawPitch(HOME.yaw, HOME.pitch, HOME.zoom);

/** The three main directions of the map as the camera (its orientation `q`) sees them. */
export function gizmoLines(q: Quat, len: number): GizmoLine[] {
  const dirs: [string, Vec3][] = [
    ['1', [1, 0, 0]],
    ['2', [0, 1, 0]],
    ['3', [0, 0, 1]],
  ];
  return dirs.map(([label, v]) => {
    const [x, y] = qRotate(q, v);
    return { label, dx: x * len, dy: -y * len, length: Math.hypot(x, y) * len };
  });
}
