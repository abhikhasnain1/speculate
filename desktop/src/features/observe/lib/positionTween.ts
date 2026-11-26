/**
 * The 3D map's change of arrangement (Similar together to Group by theme and back): the same passages glide from
 * their old positions to the new ones instead of jumping.
 */

/** How long the glide takes, ms. */
export const POSITION_TWEEN_MS = 750;

/** Ease in and out, 0..1 to 0..1. */
export function easeInOut(t: number): number {
  const c = Math.min(Math.max(t, 0), 1);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

/** Positions part of the way from `from` to `to` (t in 0..1, already eased). */
export function blendPositions(
  from: ArrayLike<number>,
  to: ArrayLike<number>,
  t: number,
  out: Float64Array = new Float64Array(to.length),
): Float64Array {
  for (let i = 0; i < to.length; i++) out[i] = from[i]! + (to[i]! - from[i]!) * t;
  return out;
}

/** Whether two maps hold the same passages in the same order, so each point has an old and a new position. */
export function samePassages(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Whether two position arrays hold the same numbers. */
export function samePositions(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
