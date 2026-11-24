import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Facets } from '../../../src/api/types';
import { buildFacets } from '../../../src/mock/facets';
import {
  MAX_CATEGORIES,
  assignCategoryColours,
  categoryInk,
  foldCategories,
  sourceColour,
  type CategoryEntry,
} from '../../../src/features/observe/lib/palette';
import {
  fieldColour,
  fieldOfColour,
  sanitiseColourBy,
} from '../../../src/features/observe/lib/colourBy';
import {
  EACH_YEAR,
  buildScheme,
  dimmedPoints,
  eachYearFields,
  neutralColours,
  pointColoursOf,
} from '../../../src/features/observe/filters/colourScheme';
import { normaliseMap } from '../../../src/features/observe/lib/mapData';
import { resetObserveStore, useObserveStore } from '../../../src/features/observe/store';

const entry = (
  value: string,
  count: number,
  role: CategoryEntry['role'] = 'value',
): CategoryEntry => ({
  value,
  label: value,
  role,
  count,
});

describe('colour choice', () => {
  it('names a field and reads it back', () => {
    expect(fieldColour('meta:year')).toBe('field:meta:year');
    expect(fieldOfColour('field:meta:year')).toBe('meta:year');
    expect(fieldOfColour('rank')).toBeNull();
    expect(fieldOfColour('source')).toBeNull();
  });
  it('accepts only what it knows', () => {
    expect(sanitiseColourBy('source')).toBe('source');
    expect(sanitiseColourBy('field:authors')).toBe('field:authors');
    expect(sanitiseColourBy('field:')).toBe('rank');
    expect(sanitiseColourBy('region')).toBe('region');
    expect(sanitiseColourBy('regions')).toBe('rank');
    expect(sanitiseColourBy(7, 'source')).toBe('source');
  });
});

describe('palette assignment and Other folding', () => {
  it('gives each value an ink in order, and neutral greys to Other and Not set', () => {
    const entries = [
      entry('a', 9),
      entry('b', 5),
      entry('__other__', 2, 'other'),
      entry('__missing__', 1, 'missing'),
    ];
    const folded = foldCategories(entries);
    expect(folded.map((e) => e.value)).toEqual(['a', 'b', '__other__', '__missing__']);
    const colours = assignCategoryColours(folded, { other: '#111111', missing: '#222222' });
    expect(colours.get('a')).toBe(categoryInk(0));
    expect(colours.get('b')).toBe(categoryInk(1));
    expect(colours.get('__other__')).toBe('#111111');
    expect(colours.get('__missing__')).toBe('#222222');
    expect(categoryInk(0)).toBe(sourceColour(0));
  });

  it('twelve values keep a colour each', () => {
    const twelve = Array.from({ length: 12 }, (_, i) => entry(`v${i}`, 12 - i));
    const folded = foldCategories(twelve);
    expect(folded).toHaveLength(12);
    expect(folded.some((e) => e.role === 'other')).toBe(false);
    expect(new Set(assignCategoryColours(folded, neutralColours('light')).values()).size).toBe(12);
  });

  it('more than twelve: the top eleven plus Other, with the rest counted into it', () => {
    const many = Array.from({ length: 15 }, (_, i) => entry(`v${i}`, 100 - i));
    const folded = foldCategories([...many, entry('__missing__', 4, 'missing')]);
    expect(folded).toHaveLength(MAX_CATEGORIES + 1);
    expect(folded.filter((e) => e.role === 'value').map((e) => e.value)).toEqual(
      many.slice(0, 11).map((e) => e.value),
    );
    const other = folded.find((e) => e.role === 'other')!;
    expect(other.label).toBe('Other');
    expect(other.count).toBe(many.slice(11).reduce((n, e) => n + e.count, 0));
    expect(folded[folded.length - 1]!.role).toBe('missing');
  });

  it('adds to an Other the engine already made, and keeps small values that outrank nothing', () => {
    const folded = foldCategories([entry('a', 3), entry('__other__', 7, 'other')]);
    expect(folded.find((e) => e.role === 'other')!.count).toBe(7);
    expect(folded.map((e) => e.value)).toEqual(['a', '__other__']);
  });
});

const FACETS: Facets = buildFacets('db1', [
  { id: 'a', title: 'A', authors: [], tags: [], metadata: { year: '1974' }, chunk_count: 2 },
  { id: 'b', title: 'B', authors: [], tags: [], metadata: { year: '1978' }, chunk_count: 3 },
  { id: 'c', title: 'C', authors: [], tags: [], metadata: { year: '1985' }, chunk_count: 1 },
  { id: 'd', title: 'D', authors: [], tags: [], metadata: {}, chunk_count: 1 },
]) as Facets;

const MAP = normaliseMap({
  db_id: 'db1',
  chunk_count: 7,
  model: 'm',
  cached: false,
  points: ['a', 'a', 'b', 'b', 'b', 'c', 'd'].map((sid, i) => ({
    chunk_id: `c${i}`,
    x: i,
    y: 0,
    z: 0,
    source_id: sid,
    seq: i,
  })),
});

describe('colour scheme for a field', () => {
  it('lists decades with their passage counts, and colours points by their source', () => {
    const scheme = buildScheme(FACETS, 'meta:year', 'light')!;
    expect(scheme.entries.map((e) => [e.label, e.count, e.sources])).toEqual([
      ['1970s', 5, 2],
      ['1980s', 1, 1],
      ['Not set', 1, 1],
    ]);
    const at = pointColoursOf(scheme, MAP);
    expect(at(0)).toBe(at(2)); // a and b are both 1970s
    expect(at(0)).not.toBe(at(5));
    expect(at(6)).toBe(neutralColours('light').missing);
    expect(buildScheme(FACETS, 'meta:nope', 'light')).toBeNull();
    expect(buildScheme(null, 'meta:year', 'light')).toBeNull();
  });

  it('a source with several values takes the colour of its first', () => {
    const f = buildFacets('db1', [
      { id: 'a', title: 'A', authors: ['Ana', 'Bo'], tags: [], metadata: {}, chunk_count: 1 },
      { id: 'b', title: 'B', authors: ['Bo'], tags: [], metadata: {}, chunk_count: 1 },
    ]) as Facets;
    const scheme = buildScheme(f, 'authors', 'night')!;
    expect(scheme.multi).toBe(true);
    expect(scheme.colourOfSource('a')).toBe(scheme.colourOfSource('b')); // Bo comes first: two sources
  });

  it('dims the points of sources the filter leaves out', () => {
    expect(dimmedPoints(MAP, null)).toBeNull();
    const dim = dimmedPoints(MAP, new Set(['a', 'c']))!;
    expect([...dim]).toEqual([0, 0, 1, 1, 1, 0, 1]);
  });
});

describe('colour choice per database', () => {
  beforeEach(() => resetObserveStore());
  afterEach(() => resetObserveStore());
  it('is remembered for each database on its own', () => {
    const s = useObserveStore.getState();
    s.setColourByFor('db1', 'field:meta:year');
    s.setColourByFor('db2', 'source');
    expect(useObserveStore.getState().colourByDb).toEqual({
      db1: 'field:meta:year',
      db2: 'source',
    });
    const saved = JSON.parse(window.localStorage.getItem('speculate.observe.v1')!);
    expect(saved.state.colourByDb.db1).toBe('field:meta:year');
  });
  it('a saved choice that makes no sense is read as rank', async () => {
    window.localStorage.setItem(
      'speculate.observe.v1',
      JSON.stringify({
        state: { colourBy: 'source', colourByDb: { db1: 'regions', db2: 'field:authors' } },
        version: 2,
      }),
    );
    await useObserveStore.persist.rehydrate();
    expect(useObserveStore.getState().colourByDb).toEqual({ db1: 'rank', db2: 'field:authors' });
    expect(useObserveStore.getState().colourBy).toBe('source');
  });
});

describe('time fields (F46, F42)', () => {
  /** Sixteen sources, one decade each, the big 1950s first and the rare decades last. */
  const decades = [
    1950, 1910, 1960, 1930, 1890, 1900, 2000, 1810, 1820, 1870, 1980, 1920, 1940, 1970, 1990, 1880,
  ];
  const facets = (): Facets => {
    const sorted = [...decades].sort((a, b) => a - b);
    const sources = decades.map((d, i) => ({
      id: `s${i}`,
      title: `Book ${i}`,
      authors: [],
      tags: [],
      metadata: { year: String(d + 3) },
      chunk_count: 1000 - 50 * i,
    }));
    return {
      db_id: 'db',
      source_count: sources.length,
      passage_count: sources.reduce((n, x) => n + x.chunk_count, 0),
      sources,
      fields: [
        {
          key: 'meta:year',
          label: 'year',
          kind: 'year',
          multi: false,
          set_count: sources.length,
          values: sorted.map((d) => {
            const own = sources.filter((x) => Math.floor(Number(x.metadata.year) / 10) * 10 === d);
            return {
              value: String(d),
              label: `${d}s`,
              role: 'value' as const,
              sources: own.length,
              passages: own.reduce((n, x) => n + x.chunk_count, 0),
              source_ids: own.map((x) => x.id),
            };
          }),
        },
      ],
    };
  };

  it('a decade field keeps time order and every decade, with no Other, even past twelve', () => {
    const scheme = buildScheme(facets(), 'meta:year', 'light')!;
    expect(scheme.entries.map((e) => e.label)).toEqual(
      [...decades].sort((a, b) => a - b).map((d) => `${d}s`),
    );
    expect(scheme.entries.some((e) => e.role === 'other')).toBe(false);
    // sixteen decades: a ramp, so every one has its own colour
    expect(new Set(scheme.entries.map((e) => e.colour)).size).toBe(16);
    expect(scheme.filterKey).toBe('meta:year');
  });

  it('offers each single year where there are two to twenty-four of them, oldest first', () => {
    const f = facets();
    expect(eachYearFields(f).map((x) => x.key)).toEqual(['meta:year']);
    const scheme = buildScheme(f, 'meta:year' + EACH_YEAR, 'light')!;
    expect(scheme.entries.map((e) => e.label)).toEqual(
      [...decades].sort((a, b) => a - b).map((d) => String(d + 3)),
    );
    expect(scheme.filterKey).toBeNull(); // single years are not a filter of their own
    expect(scheme.label).toBe('year (each year)');
    expect(scheme.colourOfSource('s0')).toBe(
      scheme.entries.find((e) => e.label === '1953')!.colour,
    );
    // one year only, or too many years: not offered
    const one = facets();
    for (const x of one.sources) x.metadata.year = '1954';
    expect(eachYearFields(one)).toHaveLength(0);
    const many = facets();
    many.sources.forEach((x, i) => (x.metadata.year = String(1900 + i)));
    expect(eachYearFields(many)).toHaveLength(1);
    const lots = facets();
    lots.sources = Array.from({ length: 30 }, (_, i) => ({
      ...lots.sources[0]!,
      id: `y${i}`,
      metadata: { year: String(1900 + i) },
    }));
    expect(eachYearFields(lots)).toHaveLength(0);
  });
});
