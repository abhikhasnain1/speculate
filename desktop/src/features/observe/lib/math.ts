/**
 * Pure maths for Observe (port of sp_obs_math.gd): the 3D camera (identical to the point shader, see
 * components/MapView3D.tsx and lib/camera3d.ts), and the 2D lane layout. 3D coordinates are normalised points in [-1,1].
 * The 3D camera itself lives in camera3d.ts.
 */

/** Screen px per map unit and per unit of zoom, as a fraction of the view's short side. */
export const CAM_SCALE = 0.46;

// ------------------------------------------------------------------ 2D lanes
export interface Range {
  lo: number;
  hi: number;
}

/** Padded min..max of the retrieved scores (used when the engine gave no percentiles). */
export function scoreRange(scores: readonly number[]): Range {
  if (scores.length === 0) return { lo: 0, hi: 1 };
  let lo = Infinity,
    hi = -Infinity;
  for (const s of scores) {
    lo = Math.min(lo, s);
    hi = Math.max(hi, s);
  }
  if (hi - lo < 0.02) return { lo: lo - 0.05, hi: hi + 0.05 };
  const pad = (hi - lo) * 0.1;
  return { lo: lo - pad, hi: hi + pad };
}

export function laneHeight(nLanes: number, availHeight: number, minLane = 64): number {
  return Math.max(minLane, availHeight / Math.max(nLanes, 1));
}

/** 2D view geometry. `pan` is the left edge of the visible window in 0..1 position space; the window spans 1/zoom. */
export interface LaneGeometry {
  left: number;
  width: number;
  top: number;
  laneH: number;
  padT: number;
  padB: number;
  smin: number;
  smax: number;
  zoom: number;
  pan: number;
  scrollY: number;
}

export function map2d(
  position: number,
  score: number,
  lane: number,
  L: LaneGeometry,
): [number, number] {
  const x = L.left + (position - L.pan) * L.zoom * L.width;
  const top = L.top + lane * L.laneH - L.scrollY;
  const inner = L.laneH - L.padT - L.padB;
  const span = Math.max(L.smax - L.smin, 0.000001);
  const f = Math.min(Math.max((score - L.smin) / span, 0), 1);
  return [x, top + L.padT + (1 - f) * inner];
}

/** Which lane a y coordinate falls in (-1 outside). */
export function laneAt(y: number, nLanes: number, L: LaneGeometry): number {
  const rel = y - L.top + L.scrollY;
  const lane = Math.floor(rel / L.laneH);
  return rel >= 0 && lane >= 0 && lane < nLanes ? lane : -1;
}

/** The x pixel column a position lands in, used to cap faint ticks at one per pixel. */
export function xColumn(position: number, L: LaneGeometry): number {
  return Math.floor(L.left + (position - L.pan) * L.zoom * L.width);
}
