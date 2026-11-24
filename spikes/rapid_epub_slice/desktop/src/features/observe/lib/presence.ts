import type { RegionItem, RegionLevelName } from '../../../api/types';
import type { RegionView } from './regions';

/**
 * What is missing under a filter (Observe phase D3). With source filters on, a region whose passages mostly fall
 * outside them is worth naming: either nothing of it is left ("not present") or far less than its size would lead you
 * to expect ("less than usual"). The expectation is the share of the database the region holds: if the filters had
 * nothing to do with themes, the passages left would fall in each region in proportion to its size.
 *
 * Small numbers must not flag noise: a region is only judged when about {@link MIN_EXPECTED} of the passages left
 * would be expected in it. A smaller region that happens to have none is greyed, not called absent.
 */
export const MIN_EXPECTED = 10;
/** "Less than usual": at most this share of what was expected... */
export const LESS_RATIO = 0.5;
/** ...and at least this many standard deviations below it (Poisson-like spread), so luck at low counts does not count. */
export const LESS_Z = -2;

export type Presence = 'present' | 'less' | 'absent';

export interface RegionPresence {
  id: number;
  level: RegionLevelName;
  /** Passages in the region. */
  size: number;
  /** Passages of the region that pass the filters. */
  matches: number;
  /** Matches expected if the filters ignored regions: matches overall x size / passages in the database. */
  expected: number;
  status: Presence;
  /** True when no passage of the region passes (shown greyed, whether or not it is judged). */
  empty: boolean;
}

/** Matches expected in a region of `size` passages, when `matching` of `total` passages pass the filters. */
export function expectedMatches(size: number, total: number, matching: number): number {
  return total > 0 ? (matching * size) / total : 0;
}

/** The verdict for one region. `total` is every passage in the database, `matching` those that pass the filters. */
export function judge(
  size: number,
  matches: number,
  total: number,
  matching: number,
): { status: Presence; expected: number } {
  const expected = expectedMatches(size, total, matching);
  if (expected < MIN_EXPECTED) return { status: 'present', expected };
  if (matches === 0) return { status: 'absent', expected };
  const p = size / total;
  const z = (matches - expected) / Math.sqrt(expected * (1 - Math.min(p, 1)) || 1);
  return matches <= LESS_RATIO * expected && z <= LESS_Z
    ? { status: 'less', expected }
    : { status: 'present', expected };
}

/**
 * Every region's presence under the filters. `dim[i]` is 1 for a passage the filters leave out (as the maps dim them);
 * null means no filter, so nothing is missing and the result is empty.
 */
export function regionPresence(
  view: Pick<RegionView, 'pointFine' | 'pointCoarse' | 'regions'>,
  dim: ArrayLike<number> | null,
): RegionPresence[] {
  if (!dim) return [];
  const total = view.pointFine.length;
  let matching = 0;
  for (let i = 0; i < total; i++) if (!dim[i]) matching++;
  const counts = new Map<number, number>();
  for (const arr of [view.pointFine, view.pointCoarse])
    for (let i = 0; i < arr.length; i++) {
      const id = arr[i]!;
      if (id >= 0 && !dim[i]) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  return view.regions.map((r: RegionItem) => {
    const matches = counts.get(r.id) ?? 0;
    const { status, expected } = judge(r.size, matches, total, matching);
    return {
      id: r.id,
      level: r.level,
      size: r.size,
      matches,
      expected,
      status,
      empty: matches === 0 && r.size > 0 && matching > 0,
    };
  });
}

/** The regions to list: the ones judged absent or less than usual, absent first, then the largest. */
export function missingRegions(list: readonly RegionPresence[]): RegionPresence[] {
  return list
    .filter((r) => r.status !== 'present')
    .sort(
      (a, b) =>
        Number(b.status === 'absent') - Number(a.status === 'absent') ||
        b.size - a.size ||
        a.id - b.id,
    );
}
