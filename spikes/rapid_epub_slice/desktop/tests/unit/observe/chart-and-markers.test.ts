import { describe, expect, it } from 'vitest';
import {
  heightMeaning,
  hitsRankedTowardNegative,
  rankedTowardNegative,
  scaleCaption,
  scaleTicks,
  shortLabel,
  positionTicks,
} from '../../../src/features/observe/lib/chart2d';
import { locationText } from '../../../src/features/observe/lib/format';
import { placeMarkers } from '../../../src/features/observe/lib/markers';
import {
  centreOnCentroid,
  normaliseMap,
  syntheticMap,
} from '../../../src/features/observe/lib/mapData';

describe('scale wording', () => {
  const axis = { negative: 'calm', positive: 'violent' };
  it('names the score for a similarity query and the two ends for an axis query', () => {
    expect(scaleCaption(null)).toBe('Score');
    expect(scaleCaption(axis)).toBe('calm → violent');
  });
  it('describes what higher means for screen readers', () => {
    expect(heightMeaning(null)).toBe('higher is a better match');
    expect(heightMeaning(axis)).toBe('higher is closer to violent, lower is closer to calm');
  });
  it('ticks are the real values, top to bottom', () => {
    expect(scaleTicks(0.4, 0.8).map((t) => t.label)).toEqual(['0.80', '0.60', '0.40']);
    expect(scaleTicks(-1, 1).map((t) => t.label)).toEqual(['1.00', '0.00', '-1.00']);
  });
  it('reads which pole the ranking runs toward from the data, not from the labels', () => {
    expect(rankedTowardNegative([-0.946, -0.9, -0.2, 0.4])).toBe(true);
    expect(rankedTowardNegative([0.8, 0.5, -0.1])).toBe(false);
    expect(rankedTowardNegative([0.3])).toBe(false);
    expect(rankedTowardNegative([])).toBe(false);
    expect(rankedTowardNegative([0.2, 0.2])).toBe(false);
  });
  it('puts the pole the results are ranked toward on top', () => {
    expect(scaleCaption(axis, true)).toBe('violent → calm');
    expect(scaleCaption(axis, false)).toBe('calm → violent');
    expect(heightMeaning(axis, true)).toBe('higher is closer to calm, lower is closer to violent');
    expect(heightMeaning(axis, false)).toBe('higher is closer to violent, lower is closer to calm');
  });
  it('flipped ticks are the real positions: most negative on top', () => {
    // plotted values are the negated positions: -0.5..0.9 plotted is 0.9..-0.5 real
    expect(scaleTicks(-0.5, 0.9, true).map((t) => t.label)).toEqual(['-0.90', '-0.20', '0.50']);
    expect(scaleTicks(-1, 1, true).map((t) => t.label)).toEqual(['-1.00', '0.00', '1.00']);
  });
  it('shortLabel leaves short text alone', () => {
    expect(shortLabel(' sea ', 9)).toBe('sea');
  });
});

describe('placeMarkers', () => {
  it('numbers every marker that has room', () => {
    const out = placeMarkers([
      { key: 'a', rank: 1, x: 0, y: 0 },
      { key: 'b', rank: 2, x: 100, y: 0 },
    ]);
    expect(out.every((m) => m.label)).toBe(true);
  });
  it('drops the number of a worse marker that would sit under a better one', () => {
    const out = placeMarkers([
      { key: 'worse', rank: 5, x: 4, y: 3 },
      { key: 'best', rank: 1, x: 0, y: 0 },
      { key: 'apart', rank: 3, x: 60, y: 0 },
    ]);
    const by = Object.fromEntries(out.map((m) => [m.key, m.label]));
    expect(by).toEqual({ worse: false, best: true, apart: true });
  });
  it('draws the best marker last, so it ends up on top', () => {
    const out = placeMarkers([
      { key: 'b', rank: 2, x: 0, y: 0 },
      { key: 'a', rank: 1, x: 50, y: 0 },
      { key: 'c', rank: 3, x: 90, y: 0 },
    ]);
    expect(out.map((m) => m.rank)).toEqual([3, 2, 1]);
  });
  it('a hidden label does not block a third marker', () => {
    const out = placeMarkers(
      [
        { key: '1', rank: 1, x: 0, y: 0 },
        { key: '2', rank: 2, x: 10, y: 0 },
        { key: '3', rank: 3, x: 25, y: 0 },
      ],
      18,
    );
    const by = Object.fromEntries(out.map((m) => [m.key, m.label]));
    expect(by).toEqual({ '1': true, '2': false, '3': true });
  });
});

describe('centreOnCentroid', () => {
  it('moves the centroid of the cloud to the origin without touching anything else', () => {
    const map = normaliseMap(syntheticMap(60, 2));
    const c = centreOnCentroid(map);
    const mean = [0, 0, 0];
    for (let i = 0; i < map.ids.length; i++)
      for (let k = 0; k < 3; k++) mean[k]! += c.pos[i * 3 + k]! / map.ids.length;
    for (const v of mean) expect(Math.abs(v)).toBeLessThan(1e-4);
    expect(c.ids).toBe(map.ids);
    expect(c.position).toBe(map.position);
  });
});

describe('positionTicks', () => {
  it('marks the whole book every quarter', () => {
    expect(positionTicks(0, 1).map((t) => t.label)).toEqual(['0%', '25%', '50%', '75%', '100%']);
  });
  it('gets finer as the chart zooms in, and stays inside the window', () => {
    const t = positionTicks(0.4, 4);
    expect(t.length).toBeGreaterThanOrEqual(3);
    for (const k of t) {
      expect(k.pos).toBeGreaterThanOrEqual(0.4 - 1e-9);
      expect(k.pos).toBeLessThanOrEqual(0.65 + 1e-9);
    }
    expect(t.map((k) => k.label)).toContain('50%');
  });
  it('never runs past the end of the book', () => {
    const t = positionTicks(0.9, 10);
    expect(Math.max(...t.map((k) => k.pos))).toBeLessThanOrEqual(1);
  });
});

describe('locationText', () => {
  it('says chapter, page and how far into the book', () => {
    expect(
      locationText({ section_label: 'Chapter 3', page_start: 40, page_end: 41, position: 0.634 }),
    ).toBe('Chapter 3 · Pages 40–41 · 63% through the source');
  });
  it('falls back to the position alone', () => {
    expect(locationText({ page_start: null, page_end: null, position: 0 })).toBe(
      '0% through the source',
    );
  });
});

describe('hitsRankedTowardNegative with per-source results', () => {
  const h = (source_id: string, v: number) => ({ source_id, score: v, axis_value: v });
  it('compares within each book, not the first book against the last', () => {
    // Two books, each ranked toward the positive pole; book B's last hit is higher than book A's first.
    const hits = [h('a', 0.9), h('a', 0.1), h('b', 0.99), h('b', 0.97)];
    expect(rankedTowardNegative(hits.map((x) => x.axis_value))).toBe(true); // the old reading: wrong
    expect(hitsRankedTowardNegative(hits)).toBe(false);
  });
  it('still sees a ranking toward the negative pole', () => {
    expect(hitsRankedTowardNegative([h('a', -0.9), h('a', -0.2), h('b', -0.8), h('b', 0.1)])).toBe(
      true,
    );
  });
});
