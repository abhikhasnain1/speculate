import { describe, expect, it } from 'vitest';
import type { Facets } from '../../../src/api/types';
import { buildFacets } from '../../../src/mock/facets';
import {
  NO_FILTERS,
  allChips,
  barsFor,
  chipsOf,
  chunkCountsOf,
  cleanFilters,
  clearField,
  effectiveFilters,
  isActive,
  matchingSources,
  mustChip,
  onlySources,
  passagesIn,
  requiredWords,
  restrictionNote,
  sameFilters,
  summaryText,
  toggleValue,
  valueCount,
} from '../../../src/features/observe/filters/algebra';

const src = (
  id: string,
  authors: string[],
  tags: string[],
  metadata: Record<string, string>,
  chunk_count = 10,
) => ({ id, title: id.toUpperCase(), authors, tags, metadata, chunk_count });

/** Five sources: two decades, two regions, one with two authors, one with nothing set. */
const FACETS: Facets = buildFacets('db1', [
  src('a', ['Ana'], ['sea'], { year: '1974', region: 'UK' }, 10),
  src('b', ['Ana', 'Bo'], ['city'], { year: '1978', region: 'France' }, 20),
  src('c', ['Cy'], ['sea', 'city'], { year: '1985', region: 'UK' }, 30),
  src('d', ['Di'], [], { year: '1986', region: 'UK' }, 40),
  src('e', [], [], {}, 50),
]) as Facets;

const field = (key: string) => FACETS.fields.find((f) => f.key === key)!;

describe('filter algebra: values in a field combine with OR, fields with AND', () => {
  it('starts with no filter at all', () => {
    expect(isActive(NO_FILTERS)).toBe(false);
    expect(matchingSources(FACETS, NO_FILTERS)).toBeNull();
    expect(onlySources(FACETS, NO_FILTERS)).toBeUndefined();
  });

  it('OR within one field', () => {
    const f = { 'meta:year': ['1970', '1980'] };
    expect([...matchingSources(FACETS, f)!].sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(onlySources(FACETS, { 'meta:year': ['1970'] })).toEqual(['a', 'b']);
  });

  it('AND across fields', () => {
    const f = { 'meta:year': ['1980'], 'meta:region': ['UK'] };
    expect(onlySources(FACETS, f)).toEqual(['c', 'd']);
    expect(onlySources(FACETS, { ...f, authors: ['Cy'] })).toEqual(['c']);
  });

  it('a value nobody has leaves nothing, and the ids are sorted so equal filters make equal queries', () => {
    expect(onlySources(FACETS, { 'meta:region': ['Mars'] })).toEqual([]);
    expect(onlySources(FACETS, { authors: ['Di', 'Cy'] })).toEqual(['c', 'd']);
  });

  it('a multi-valued field puts a source in each of its values', () => {
    expect(onlySources(FACETS, { authors: ['Ana'] })).toEqual(['a', 'b']);
    expect(onlySources(FACETS, { tags: ['sea', 'city'] })).toEqual(['a', 'b', 'c']);
  });

  it('Not set is a value like any other', () => {
    expect(onlySources(FACETS, { authors: ['__missing__'] })).toEqual(['e']);
    expect(onlySources(FACETS, { 'meta:year': ['__missing__'] })).toEqual(['e']);
  });

  it('toggles and clears', () => {
    let f = toggleValue(NO_FILTERS, 'authors', 'Ana');
    f = toggleValue(f, 'authors', 'Bo');
    f = toggleValue(f, 'meta:region', 'UK');
    expect(f).toEqual({ authors: ['Ana', 'Bo'], 'meta:region': ['UK'] });
    expect(valueCount(f)).toBe(3);
    expect(toggleValue(f, 'authors', 'Ana').authors).toEqual(['Bo']);
    expect(clearField(f, 'authors')).toEqual({ 'meta:region': ['UK'] });
    expect(toggleValue({ authors: ['Ana'] }, 'authors', 'Ana')).toEqual({});
  });

  it('cleaning drops empty fields and repeats and puts the keys in order', () => {
    expect(cleanFilters({ b: ['x', 'x'], a: [], c: ['y'] })).toEqual({ b: ['x'], c: ['y'] });
    expect(Object.keys(cleanFilters({ z: ['1'], a: ['2'] }))).toEqual(['a', 'z']);
    expect(cleanFilters(null)).toEqual({});
    expect(cleanFilters({ a: 'nope' as never })).toEqual({});
  });

  it('drops what the facets no longer offer, so a stale filter cannot hide everything', () => {
    const stale = { 'meta:region': ['UK', 'Mars'], gone: ['x'], authors: ['Nobody'] };
    expect(effectiveFilters(FACETS, stale)).toEqual({ 'meta:region': ['UK'] });
    expect(effectiveFilters(null, stale)).toEqual(stale);
  });

  it('equal filters are equal whatever the order', () => {
    const a = { filters: { x: ['1'], y: ['2'] }, must: null };
    const b = { filters: { y: ['2'], x: ['1'] }, must: null };
    expect(sameFilters(a, b)).toBe(true);
    expect(sameFilters(a, { ...b, must: { text: 'sea', mode: 'word' } })).toBe(false);
  });
});

describe('bars: a faint total and a solid match', () => {
  const counts = chunkCountsOf(FACETS);
  it('without filters the match is the total', () => {
    const bars = barsFor(FACETS, NO_FILTERS, field('meta:region'), counts);
    const uk = bars.find((b) => b.label === 'UK')!;
    expect(uk).toMatchObject({
      total: 80,
      match: 80,
      sources: 3,
      matchSources: 3,
      selected: false,
    });
  });

  it("counts under the other fields' filters, and marks the field's own choice", () => {
    const f = { 'meta:year': ['1980'], 'meta:region': ['UK'] };
    const bars = barsFor(FACETS, f, field('meta:region'), counts);
    const france = bars.find((b) => b.label === 'France')!;
    const uk = bars.find((b) => b.label === 'UK')!;
    // 1980s sources: c (UK) and d (UK). France has none of them, but its total stays.
    expect(france).toMatchObject({ total: 20, match: 0, selected: false });
    expect(uk).toMatchObject({ total: 80, match: 70, selected: true });
  });

  it('shows the share of a selection in every bar', () => {
    const bars = barsFor(FACETS, NO_FILTERS, field('meta:region'), counts, ['a', 'a', 'b']);
    expect(bars.find((b) => b.label === 'UK')!.shared).toBe(2);
    expect(bars.find((b) => b.label === 'France')!.shared).toBe(1);
    expect(barsFor(FACETS, NO_FILTERS, field('authors'), counts)[0]!.shared).toBeUndefined();
  });

  it('counts passages in the matching sources', () => {
    expect(passagesIn(FACETS, new Set(['a', 'e']))).toBe(60);
    expect(passagesIn(FACETS, null)).toBe(150);
  });
});

describe('chips', () => {
  it('names a field and its values, and folds a long list', () => {
    expect(chipsOf(FACETS, { 'meta:year': ['1970'] }).map((c) => c.text)).toEqual(['year: 1970s']);
    expect(chipsOf(FACETS, { authors: ['Ana', 'Bo'] })[0]!.text).toBe('Author: Ana, Bo');
    const three = chipsOf(FACETS, { authors: ['Ana', 'Bo', 'Cy'] })[0]!;
    expect(three.text).toBe('Author: Ana, Bo +1');
    expect(three.full).toBe('Author: Ana, Bo, Cy');
  });

  it('adds Must contain after the fields', () => {
    expect(mustChip(null)).toBeNull();
    expect(mustChip({ text: 'sea', mode: 'word' })!.text).toBe('Contains \u201csea\u201d');
    expect(mustChip({ text: 'sea of', mode: 'phrase' })!.text).toBe('Phrase \u201csea of\u201d');
    const chips = allChips(FACETS, { authors: ['Ana'] }, { text: 'sea', mode: 'word' });
    expect(chips.map((c) => c.id)).toEqual(['field:authors', 'must']);
  });

  it('summarises for a tooltip: 1970s \u00b7 Ana \u00b7 +2', () => {
    const f = { 'meta:year': ['1970'], authors: ['Ana', 'Bo'], tags: ['sea'] };
    expect(summaryText(FACETS, f)).toBe('1970s \u00b7 Ana \u00b7 +2');
    expect(summaryText(FACETS, { authors: ['Ana'] })).toBe('Ana');
  });

  it('names what narrows a query for an empty state', () => {
    expect(restrictionNote(undefined, null)).toBe('');
    expect(restrictionNote(3, null)).toBe('the 3 sources left by the filters');
    expect(restrictionNote(1, { text: 'sea', mode: 'phrase' })).toBe(
      'the 1 source left by the filters and the phrase \u201csea\u201d',
    );
  });

  it('the words a card marks: each word, or the whole phrase', () => {
    expect(requiredWords({ text: 'Sea  Storm', mode: 'word' })).toEqual(['sea', 'storm']);
    expect(requiredWords({ text: 'Sea  Storm', mode: 'phrase' })).toEqual(['sea storm']);
    expect(requiredWords({ text: 'Don\u2019t', mode: 'word' })).toEqual(["don't"]);
    expect(requiredWords(null)).toEqual([]);
  });
});
