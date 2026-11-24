// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { RegionItem } from '../../../src/api/types';
import {
  LESS_RATIO,
  MIN_EXPECTED,
  expectedMatches,
  judge,
  missingRegions,
  regionPresence,
} from '../../../src/features/observe/lib/presence';
import { presenceNote, presenceOf } from '../../../src/features/observe/components/MapViewOverview';

describe('what is missing under a filter (D3)', () => {
  it('the expectation is the region’s share of the database times the matches', () => {
    expect(expectedMatches(200, 1000, 500)).toBe(100);
    expect(expectedMatches(0, 1000, 500)).toBe(0);
    expect(expectedMatches(10, 0, 0)).toBe(0);
  });

  it('a region with nothing left is absent when about ten matches were expected', () => {
    expect(judge(200, 0, 1000, 500)).toMatchObject({ status: 'absent', expected: 100 });
    expect(judge(100, 0, 1000, 100).status).toBe('absent'); // expected exactly MIN_EXPECTED
    expect(MIN_EXPECTED).toBe(10);
  });

  it('small numbers do not flag noise: under ten expected, even zero is not absent', () => {
    expect(judge(100, 0, 1000, 99).status).toBe('present'); // expected 9.9
    expect(judge(5, 0, 1000, 1000).status).toBe('present');
    expect(judge(12, 0, 120, 60).status).toBe('present'); // expected 6
    expect(judge(30, 1, 600, 120).status).toBe('present'); // expected 6, one match: still fine
  });

  it('far below the expected share is “less than usual”, near it is present', () => {
    expect(judge(200, 20, 1000, 500)).toMatchObject({ status: 'less', expected: 100 });
    expect(judge(200, 50, 1000, 500).status).toBe('less'); // exactly the ratio, and well beyond two deviations
    expect(judge(200, 60, 1000, 500).status).toBe('present'); // 60 % of the expectation
    expect(judge(200, 100, 1000, 500).status).toBe('present');
    expect(judge(200, 400, 1000, 500).status).toBe('present'); // more than expected is never flagged
    expect(LESS_RATIO).toBe(0.5);
  });

  it('chance at modest numbers is not “less than usual” (ratio alone is not enough)', () => {
    // expected 10, got 5: half, but only 1.6 deviations out: luck, not a pattern
    expect(judge(100, 5, 1000, 100).status).toBe('present');
    // expected 10, got 2: clearly low
    expect(judge(100, 2, 1000, 100).status).toBe('less');
  });

  it('a region that is the whole database cannot be judged against itself', () => {
    expect(judge(1000, 400, 1000, 400).status).toBe('present');
  });

  const region = (id: number, level: 'coarse' | 'fine', size: number): RegionItem =>
    ({ id, level, size, label: `r${id}`, parent: null }) as unknown as RegionItem;

  // 400 passages: region 0 (coarse) holds 0-199, region 1 (coarse) 200-379, and 380-399 are in none.
  const view = {
    regions: [region(0, 'coarse', 200), region(1, 'coarse', 180), region(2, 'fine', 200)],
    pointFine: Int32Array.from({ length: 400 }, (_, i) => (i < 200 ? 2 : -1)),
    pointCoarse: Int32Array.from({ length: 400 }, (_, i) => (i < 200 ? 0 : i < 380 ? 1 : -1)),
  };

  it('no filter, no verdicts', () => {
    expect(regionPresence(view, null)).toEqual([]);
  });

  it('a filter that keeps only region 1’s passages leaves region 0 absent and region 1 present', () => {
    const dim = Uint8Array.from({ length: 400 }, (_, i) => (i >= 200 && i < 380 ? 0 : 1));
    const list = regionPresence(view, dim);
    const by = new Map(list.map((p) => [p.id, p]));
    expect(by.get(0)).toMatchObject({ status: 'absent', matches: 0, empty: true });
    expect(by.get(1)).toMatchObject({ status: 'present', matches: 180, empty: false });
    expect(by.get(2)).toMatchObject({ status: 'absent', matches: 0 });
    expect(by.get(0)!.expected).toBeCloseTo((180 * 200) / 400);
  });

  it('a mild filter thins a region without removing it', () => {
    // keep every passage of region 1, and 10 of region 0's 200
    const dim = Uint8Array.from({ length: 400 }, (_, i) =>
      i < 10 || (i >= 200 && i < 380) ? 0 : 1,
    );
    const by = new Map(regionPresence(view, dim).map((p) => [p.id, p]));
    expect(by.get(0)).toMatchObject({ status: 'less', matches: 10, empty: false });
    expect(by.get(1)!.status).toBe('present');
  });

  it('a filter that keeps nothing flags nothing (every region is simply greyed by the filter itself)', () => {
    const dim = new Uint8Array(400).fill(1);
    const list = regionPresence(view, dim);
    expect(list.every((p) => p.status === 'present' && !p.empty)).toBe(true);
  });

  it('missingRegions lists absent regions first, then the largest', () => {
    const list = [
      { id: 1, level: 'coarse', size: 50, matches: 1, expected: 30, status: 'less', empty: false },
      { id: 2, level: 'coarse', size: 40, matches: 0, expected: 25, status: 'absent', empty: true },
      { id: 3, level: 'coarse', size: 90, matches: 2, expected: 60, status: 'less', empty: false },
      {
        id: 4,
        level: 'coarse',
        size: 70,
        matches: 40,
        expected: 40,
        status: 'present',
        empty: false,
      },
    ] as const;
    expect(missingRegions(list).map((p) => p.id)).toEqual([2, 3, 1]);
  });

  it('the Overview label says what is missing and greys what is empty', () => {
    const absent = { status: 'absent', empty: true } as never;
    const less = { status: 'less', empty: false } as never;
    const small = { status: 'present', empty: true } as never;
    const fine = { status: 'present', empty: false } as never;
    expect(presenceNote(absent)).toBe(' · not present');
    expect(presenceNote(less)).toBe(' · less than usual');
    expect(presenceNote(small)).toBe('');
    expect(presenceNote(undefined)).toBe('');
    expect([absent, less, small, fine, undefined].map((p) => presenceOf(p))).toEqual([
      'absent',
      'less',
      'empty',
      undefined,
      undefined,
    ]);
  });
});
