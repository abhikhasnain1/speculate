import type {
  MapGrouping,
  QuerySpec,
  RegionItem,
  RegionLevelName,
  RegionsOut,
} from '../../../api/types';
import { sourceColour } from './palette';

/**
 * Regions of the 2D layout, prepared for drawing: positions and outlines normalised into [-1, 1] (one scale for both
 * axes, so the shapes keep their proportions), the regions by id, and the colour order. Pure, so the label placement,
 * the level switch and the hit test can be tested without a browser.
 */
export interface RegionOutline {
  region: number;
  density: number;
  closed: boolean;
  /** Flat x, y in normalised coordinates (y up, like the data). */
  xy: Float32Array;
}

export interface RegionView {
  n: number;
  /** The 2D layout, normalised: flat x, y per passage in map order. */
  pos: Float32Array;
  pointFine: Int32Array;
  pointCoarse: Int32Array;
  regions: RegionItem[];
  byId: Map<number, RegionItem>;
  outlines: Record<RegionLevelName, RegionOutline[]>;
  /** Coarse region id -> its colour order (largest first), for colouring points by region. */
  colourOrder: Map<number, number>;
  /** The mapping from layout coordinates: x' = (x - cx) / half. */
  cx: number;
  cy: number;
  half: number;
}

export function prepareRegions(data: RegionsOut | undefined): RegionView | null {
  if (!data || data.status !== 'ready' || data.points2d.length < 2) return null;
  const n = Math.floor(data.points2d.length / 2);
  let lox = Infinity,
    loy = Infinity,
    hix = -Infinity,
    hiy = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = data.points2d[i * 2]!,
      y = data.points2d[i * 2 + 1]!;
    if (x < lox) lox = x;
    if (x > hix) hix = x;
    if (y < loy) loy = y;
    if (y > hiy) hiy = y;
  }
  const cx = (lox + hix) / 2,
    cy = (loy + hiy) / 2;
  const half = Math.max(hix - lox, hiy - loy, 1e-6) / 2;
  const pos = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    pos[i * 2] = (data.points2d[i * 2]! - cx) / half;
    pos[i * 2 + 1] = (data.points2d[i * 2 + 1]! - cy) / half;
  }
  const outlines: Record<RegionLevelName, RegionOutline[]> = { coarse: [], fine: [] };
  for (const lv of data.levels) {
    outlines[lv.level] = lv.contours.map((c) => {
      const xy = new Float32Array(c.points.length * 2);
      c.points.forEach((p, k) => {
        xy[k * 2] = (p[0] - cx) / half;
        xy[k * 2 + 1] = (p[1] - cy) / half;
      });
      return { region: c.region, density: c.density, closed: c.closed, xy };
    });
  }
  const byId = new Map(data.regions.map((r) => [r.id, r]));
  const coarse = data.regions.filter((r) => r.level === 'coarse').sort((a, b) => b.size - a.size);
  return {
    n,
    pos,
    pointFine: Int32Array.from(data.point_region.slice(0, n)),
    pointCoarse: Int32Array.from(data.point_region_coarse.slice(0, n)),
    regions: data.regions,
    byId,
    outlines,
    colourOrder: new Map(coarse.map((r, k) => [r.id, k])),
    cx,
    cy,
    half,
  };
}

/** A region's centre in the normalised 2D space. */
export function centreOf(view: RegionView, r: RegionItem): [number, number] {
  return [(r.center2[0] - view.cx) / view.half, (r.center2[1] - view.cy) / view.half];
}

export const regionName = (r: RegionItem): string => r.label || `Region ${r.id + 1}`;

/** Zoom (1 = the whole map fits) from which the fine regions are shown instead of the coarse ones. */
export const FINE_ZOOM = 2.2;

/** Coarse labels and outlines when zoomed out, fine ones when zoomed in. */
export function levelForZoom(zoom: number, fineFrom = FINE_ZOOM): RegionLevelName {
  return zoom >= fineFrom ? 'fine' : 'coarse';
}

/** Colour of a region's points: the source inks, in order of region size; grey for a passage outside every region. */
export function regionColour(
  view: RegionView | null,
  coarseId: number,
  none: string,
  palette?: readonly string[],
): string {
  const k = view?.colourOrder.get(coarseId);
  return k === undefined ? none : sourceColour(k, palette);
}

/** The region colours as the map views take them: the colour of point `i` (an index in map order). */
export function regionPointColours(
  view: RegionView,
  none: string,
  palette?: readonly string[],
): (i: number) => string {
  return (i) => regionColour(view, view.pointCoarse[i] ?? -1, none, palette);
}

// ---------------------------------------------------------------------------------------------- label placement
export interface RegionLabelIn {
  id: number;
  /** Screen position of the region's centre, px. */
  x: number;
  y: number;
  text: string;
  size: number;
}
export interface RegionLabelOut extends RegionLabelIn {
  /** The box the text occupies, px. */
  box: { x: number; y: number; w: number; h: number };
}

export const LABEL_H = 20;
export const LABEL_CHAR_W = 7.2;
export const LABEL_PAD = 12;

/**
 * The labels that fit: the largest regions first, each centred on its region (nudged back inside the view when its
 * centre is near an edge) and dropped when it would overlap a label already placed or a blocked rectangle. A region
 * whose centre is well outside the view gets no label.
 */
export function placeRegionLabels<T extends RegionLabelIn = RegionLabelIn>(
  items: readonly T[],
  width: number,
  height: number,
  blocked: readonly { x: number; y: number; w: number; h: number }[] = [],
): (T & { box: RegionLabelOut['box'] })[] {
  const rects = [...blocked];
  const out: (T & { box: RegionLabelOut['box'] })[] = [];
  const hit = (a: { x: number; y: number; w: number; h: number }) =>
    rects.some((b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h);
  const sorted = [...items].sort((a, b) => b.size - a.size || a.id - b.id);
  for (const it of sorted) {
    if (it.x < -20 || it.x > width + 20 || it.y < -20 || it.y > height + 20) continue;
    const w = Math.min(it.text.length * LABEL_CHAR_W + LABEL_PAD, Math.max(width - 8, 0));
    const x = Math.min(Math.max(it.x - w / 2, 4), Math.max(width - w - 4, 4));
    const y = Math.min(Math.max(it.y - LABEL_H / 2, 4), Math.max(height - LABEL_H - 4, 4));
    const box = { x, y, w, h: LABEL_H };
    if (hit(box)) continue;
    rects.push(box);
    out.push({ ...it, box });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------- hit test and selection
/** Even-odd test of a point against all the closed outlines of one region (holes count). */
function insideOutlines(outlines: readonly RegionOutline[], x: number, y: number): boolean {
  let inside = false;
  for (const o of outlines) {
    const xy = o.xy;
    const m = xy.length / 2;
    for (let i = 0, j = m - 1; i < m; j = i++) {
      const xi = xy[i * 2]!,
        yi = xy[i * 2 + 1]!,
        xj = xy[j * 2]!,
        yj = xy[j * 2 + 1]!;
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** The region at a point in normalised coordinates at this level, or -1. Uses the outer outline of each region. */
export function regionAt(view: RegionView, level: RegionLevelName, x: number, y: number): number {
  const byRegion = new Map<number, RegionOutline[]>();
  for (const o of view.outlines[level]) {
    if (o.density !== 0) continue;
    const list = byRegion.get(o.region);
    if (list) list.push(o);
    else byRegion.set(o.region, [o]);
  }
  let best = -1;
  let bestSize = Infinity;
  for (const [id, list] of byRegion) {
    if (!insideOutlines(list, x, y)) continue;
    const size = view.byId.get(id)?.size ?? Infinity;
    if (size < bestSize) {
      best = id;
      bestSize = size;
    }
  }
  return best;
}

/** Indices (map order) of the passages in a region. */
export function membersOf(view: RegionView, region: RegionItem): number[] {
  const arr = region.level === 'fine' ? view.pointFine : view.pointCoarse;
  const out: number[] = [];
  for (let i = 0; i < arr.length; i++) if (arr[i] === region.id) out.push(i);
  return out;
}

/** The query that selects a region's passages (the engine ranks them most central first). */
export function regionSpec(r: RegionItem): QuerySpec {
  return { kind: 'region', level: r.level, region: r.id, ...(r.label ? { label: r.label } : {}) };
}

/**
 * The query as the engine should read it: a region or bridge query names region ids, and those belong to one
 * arrangement. In "Group by theme" the spec says so (`grouping: 'theme'`); in the default arrangement it says nothing.
 * Every other kind is returned as it is.
 */
export function withGrouping(spec: QuerySpec, grouping: MapGrouping): QuerySpec;
export function withGrouping(spec: QuerySpec | null, grouping: MapGrouping): QuerySpec | null;
export function withGrouping(spec: QuerySpec | null, grouping: MapGrouping): QuerySpec | null {
  if (!spec || (spec.kind !== 'region' && spec.kind !== 'bridge')) return spec;
  const rest: Record<string, unknown> = { ...spec };
  delete rest.grouping;
  return (grouping === 'theme' ? { ...rest, grouping: 'theme' } : rest) as QuerySpec;
}

/** The region a spec selects, when it is a region query. */
export function selectedRegion(
  spec: QuerySpec | null | undefined,
  view: RegionView | null,
): RegionItem | null {
  if (!spec || spec.kind !== 'region' || !view) return null;
  const r = view.byId.get(spec.region);
  return r && r.level === spec.level ? r : null;
}

// ---------------------------------------------------------------------------------------------- 3D centres
/**
 * Where each region's label sits on the 3D map: the mean of its members' positions in the layout on screen, whichever
 * it is (the similarity layout or the broad spread), so the label is always over its own dots.
 * `pos` is flat x, y, z; `region` is one id per point.
 */
export function regionCentres3D(
  pos: ArrayLike<number>,
  region: ArrayLike<number>,
): Map<number, [number, number, number]> {
  const sums = new Map<number, [number, number, number, number]>();
  const n = Math.min(region.length, Math.floor(pos.length / 3));
  for (let i = 0; i < n; i++) {
    const id = region[i]!;
    if (id < 0) continue;
    let s = sums.get(id);
    if (!s) sums.set(id, (s = [0, 0, 0, 0]));
    s[0] += pos[i * 3]!;
    s[1] += pos[i * 3 + 1]!;
    s[2] += pos[i * 3 + 2]!;
    s[3] += 1;
  }
  const out = new Map<number, [number, number, number]>();
  for (const [id, s] of sums) out.set(id, [s[0] / s[3], s[1] / s[3], s[2] / s[3]]);
  return out;
}
