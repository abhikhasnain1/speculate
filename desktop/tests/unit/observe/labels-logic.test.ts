import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  LABEL_BANDS,
  bandColours,
  bandCounts,
  bandOf,
  evidenceText,
  labelPointColours,
  mergeDim,
  ordinal,
  passesThreshold,
  percentileText,
  sanitiseActiveLabel,
  seedText,
  sideOf,
  thresholdDim,
  wantsCounterExamples,
  withExample,
} from '../../../src/features/observe/lib/labels';
import { sanitiseColourBy } from '../../../src/features/observe/lib/colourBy';
import { DEFAULT_EXPLORER, sanitiseExplorer } from '../../../src/features/observe/lib/session';
import { resetObserveStore, useObserveStore } from '../../../src/features/observe/store';
import { paletteColours } from '../../../src/features/observe/lib/mapPalettes';

beforeEach(() => resetObserveStore());
afterEach(() => resetObserveStore());

describe('percentile bands', () => {
  it('put a percentile in a band, and an unscored passage in none', () => {
    expect(bandOf(0)).toBe(0);
    expect(bandOf(49.9)).toBe(0);
    expect(bandOf(50)).toBe(1);
    expect(bandOf(75)).toBe(2);
    expect(bandOf(90)).toBe(3);
    expect(bandOf(97)).toBe(4);
    expect(bandOf(100)).toBe(4);
    expect(bandOf(null)).toBe(-1);
    expect(bandOf(Number.NaN)).toBe(-1);
    expect(LABEL_BANDS.map((b) => b.from)).toEqual(
      [...LABEL_BANDS.map((b) => b.from)].sort((a, b) => a - b),
    );
  });

  it('colour from the quiet colour up to the palette colour, in both themes of every palette', () => {
    for (const theme of ['light', 'night'] as const) {
      for (const id of ['riso', 'safe', 'earth', 'strong']) {
        const base = paletteColours(id, theme)[0]!;
        const cols = bandColours(base, '#78716c');
        expect(cols).toHaveLength(LABEL_BANDS.length);
        expect(cols[cols.length - 1]).toBe(base.toLowerCase());
        expect(new Set(cols).size).toBe(cols.length);
      }
    }
  });

  it('colour every point, with a quiet colour for what is not scored', () => {
    const cols = bandColours('#0000ff', '#808080');
    const at = labelPointColours([0, 60, 99.5, null], cols, '#eeeeee');
    expect(at(0)).toBe(cols[0]);
    expect(at(1)).toBe(cols[1]);
    expect(at(2)).toBe(cols[4]);
    expect(at(3)).toBe('#eeeeee');
  });

  it('count the passages in each band', () => {
    expect(bandCounts([0, 10, 55, 80, 95, 99, null])).toEqual([2, 1, 1, 1, 1]);
    expect(bandCounts(undefined)).toEqual([0, 0, 0, 0, 0]);
  });
});

describe('the score threshold', () => {
  const pct = [10, 55, 80, null, 99];
  it('dims what is under it and what is not scored, and nothing at zero', () => {
    expect(thresholdDim(pct, 0)).toBeNull();
    expect(thresholdDim(undefined, 50)).toBeNull();
    expect([...thresholdDim(pct, 60)!]).toEqual([1, 1, 0, 1, 0]);
    expect(passesThreshold(pct, 60)).toBe(2);
    expect(passesThreshold(pct, 0)).toBe(4);
  });
  it('combines with the source filters: dimmed by either', () => {
    expect(mergeDim(null, null)).toBeNull();
    const a = Uint8Array.from([1, 0, 0]);
    expect(mergeDim(a, null)).toBe(a);
    expect([...mergeDim(a, Uint8Array.from([0, 0, 1]))!]).toEqual([1, 0, 1]);
  });
});

describe('words about a label', () => {
  it('say ordinals and percentiles plainly', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 90, 99].map(ordinal)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '22nd',
      '90th',
      '99th',
    ]);
    expect(percentileText(92)).toBe('92nd percentile');
  });
  it('say what the examples add up to, and what a seed stands for', () => {
    const base = { like_count: 1, unlike_count: 0, seed: null };
    expect(evidenceText(base)).toBe('1 example, 0 counter-examples');
    expect(evidenceText({ ...base, like_count: 3, unlike_count: 2 })).toBe(
      '3 examples, 2 counter-examples',
    );
    const seed = {
      field: 'tags',
      value: 'planetary romance',
      label: 'planetary romance',
      others_as_counter: true,
      like_source_count: 9,
      unlike_source_count: 70,
    };
    expect(evidenceText({ like_count: 0, unlike_count: 0, seed })).toBe(
      'learned from 9 books tagged \u201cplanetary romance\u201d',
    );
    expect(seedText({ ...seed, like_source_count: 1 })).toContain('1 book tagged');
  });
  it('ask for counter-examples when there are none', () => {
    const counts = { like: 3, unlike: 0, seed_like_passages: 0, seed_unlike_passages: 0 } as never;
    expect(wantsCounterExamples({ counts })).toBe(true);
    expect(wantsCounterExamples({ counts: { ...(counts as object), unlike: 1 } as never })).toBe(
      false,
    );
    expect(
      wantsCounterExamples({
        counts: { ...(counts as object), seed_unlike_passages: 40 } as never,
      }),
    ).toBe(false);
  });
});

describe('editing the examples', () => {
  const label = { like: ['a', 'b'], unlike: ['c'] };
  it('puts a passage on one side only', () => {
    expect(withExample(label, 'c', 'like')).toEqual({ like: ['a', 'b', 'c'], unlike: [] });
    expect(withExample(label, 'a', 'unlike')).toEqual({ like: ['b'], unlike: ['c', 'a'] });
    expect(withExample(label, 'd', 'unlike')).toEqual({ like: ['a', 'b'], unlike: ['c', 'd'] });
  });
  it('takes a passage off both sides, and reports no change when there is none', () => {
    expect(withExample(label, 'b', null)).toEqual({ like: ['a'], unlike: ['c'] });
    expect(withExample(label, 'a', 'like')).toBeNull();
    expect(withExample(label, 'zzz', null)).toBeNull();
  });
  it('says which side a passage is on', () => {
    expect(sideOf(label, 'a')).toBe('like');
    expect(sideOf(label, 'c')).toBe('unlike');
    expect(sideOf(label, 'x')).toBeNull();
  });
});

describe('the label in Observe state (kept per database)', () => {
  it('is cleaned when read from storage', () => {
    expect(sanitiseActiveLabel({ id: 'lbl_1', threshold: 40.4 })).toEqual({
      id: 'lbl_1',
      threshold: 40,
    });
    expect(sanitiseActiveLabel({ id: 'lbl_1', threshold: 5000 })).toEqual({
      id: 'lbl_1',
      threshold: 99,
    });
    expect(sanitiseActiveLabel({ id: 'lbl_1', threshold: -3 })).toEqual({
      id: 'lbl_1',
      threshold: 0,
    });
    expect(sanitiseActiveLabel({ id: 'lbl_1' })).toEqual({ id: 'lbl_1', threshold: 0 });
    expect(sanitiseActiveLabel({ id: '' })).toBeNull();
    expect(sanitiseActiveLabel({ id: 7 })).toBeNull();
    expect(sanitiseActiveLabel(null)).toBeNull();
  });
  it('is part of the explorer session and defaults to none', () => {
    expect(DEFAULT_EXPLORER.label).toBeNull();
    expect(sanitiseExplorer({ label: { id: 'lbl_9', threshold: 25 } })!.label).toEqual({
      id: 'lbl_9',
      threshold: 25,
    });
    expect(sanitiseExplorer({ label: 'nonsense' })!.label).toBeNull();
    expect(sanitiseExplorer({})!.label).toBeNull();
  });
  it('is saved with one database and not another', () => {
    const s = useObserveStore.getState();
    s.saveExplorer('db_a', { label: { id: 'lbl_a', threshold: 30 } });
    s.saveExplorer('db_b', { view: '2d' });
    const ex = useObserveStore.getState().explorers;
    expect(ex.db_a!.label).toEqual({ id: 'lbl_a', threshold: 30 });
    expect(ex.db_b!.label).toBeNull();
  });
  it('accepts "label" as a colour choice', () => {
    expect(sanitiseColourBy('label')).toBe('label');
    expect(sanitiseColourBy('nonsense')).toBe('rank');
  });
});
