import type { RegionItem } from '../../../api/types';
import type { MapData } from './mapData';
import type { RegionView } from './regions';

/**
 * Theme trace (Observe phase D2): where one region's passages sit along each source, from 0 to 100 % of the text,
 * as a thin density band under each lane. Client side only: it needs `point_region` and each passage's position.
 *
 * The band is a kernel density of the region's passages divided by the density of every passage of the source:
 * "how much of what is here belongs to the theme", 0 to 1. A source whose passages all belong reads 1 along its whole
 * length; a lone passage gives a soft bump that fades out either side, so a single mention is not drawn as a block.
 */
export const BAND_BINS = 120;
/** Narrowest and widest kernel half-width, as a share of the source's length. */
export const MIN_HALF_WIDTH = 0.015;
export const MAX_HALF_WIDTH = 0.12;

/** The kernel's half-width for a source of `n` passages: about two passage spacings, within the limits. */
export function halfWidth(n: number): number {
  if (n <= 1) return MAX_HALF_WIDTH;
  return Math.min(MAX_HALF_WIDTH, Math.max(MIN_HALF_WIDTH, 2 / (n - 1)));
}

/**
 * The band of one source: `bins` values from 0 to 1, bin `k` centred on position `(k + 0.5) / bins`.
 * `positions` are the source's passages (0 to 1), `member[i]` says whether passage `i` belongs to the theme.
 * An empty source, or one without a member, is all zeros.
 */
export function themeBand(
  positions: ArrayLike<number>,
  member: ArrayLike<boolean | number>,
  bins = BAND_BINS,
): Float32Array {
  const out = new Float32Array(bins);
  const n = Math.min(positions.length, member.length);
  if (n === 0 || bins <= 0) return out;
  const h = halfWidth(n);
  const all = new Float64Array(bins);
  const mine = new Float64Array(bins);
  for (let i = 0; i < n; i++) {
    const p = Math.min(Math.max(Number(positions[i]), 0), 1);
    if (!Number.isFinite(p)) continue;
    const lo = Math.max(0, Math.floor((p - h) * bins));
    const hi = Math.min(bins - 1, Math.ceil((p + h) * bins));
    const isMine = Boolean(member[i]);
    for (let k = lo; k <= hi; k++) {
      const w = 1 - Math.abs((k + 0.5) / bins - p) / h;
      if (w <= 0) continue;
      all[k]! += w;
      if (isMine) mine[k]! += w;
    }
  }
  for (let k = 0; k < bins; k++) out[k] = Math.min(1, mine[k]! / Math.max(all[k]!, 1));
  return out;
}

export interface ThemeBand {
  /** The band's values (see {@link themeBand}). */
  values: Float32Array;
  /** How many of the source's passages belong to the theme. */
  members: number;
}

/** A band for every source of the map: the theme region's passages along each source. */
export function themeBands(
  map: Pick<MapData, 'sources' | 'sourceIdx' | 'position'>,
  view: Pick<RegionView, 'pointFine' | 'pointCoarse'>,
  region: Pick<RegionItem, 'id' | 'level'>,
  bins = BAND_BINS,
): Map<string, ThemeBand> {
  const of = region.level === 'fine' ? view.pointFine : view.pointCoarse;
  const positions: number[][] = map.sources.map(() => []);
  const member: boolean[][] = map.sources.map(() => []);
  const n = Math.min(of.length, map.sourceIdx.length);
  for (let i = 0; i < n; i++) {
    const lane = map.sourceIdx[i]!;
    positions[lane]?.push(map.position[i]!);
    member[lane]?.push(of[i] === region.id);
  }
  const out = new Map<string, ThemeBand>();
  map.sources.forEach((id, lane) => {
    out.set(id, {
      values: themeBand(positions[lane]!, member[lane]!, bins),
      members: member[lane]!.filter(Boolean).length,
    });
  });
  return out;
}
