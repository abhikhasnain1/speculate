// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { unwrap } from '../../../src/api/client';
import { directMockApi } from '../../contract/helpers';
import { mustContainMatches } from '../../../src/mock/facets';
import { highlightWithRequired } from '../../../src/features/observe/lib/query';

describe('must contain: the mock follows the engine rules', () => {
  const m = (text: string, mode: string, passage: string) =>
    mustContainMatches(passage, { text, mode });
  it('whole words, any case, punctuation next to the word is fine', () => {
    expect(m('sea', 'word', 'The Sea, grey.')).toBe(true);
    expect(m('sea', 'word', 'seas')).toBe(false);
    expect(m('it', 'word', 'bit item')).toBe(false);
    expect(m('c++', 'word', 'I like C++ a lot')).toBe(true);
    expect(m("don't", 'word', 'Don\u2019t go')).toBe(true);
  });
  it('word needs every word in any order; phrase needs them in a row', () => {
    expect(m('storm sea', 'word', 'the sea and the storm')).toBe(true);
    expect(m('storm sea', 'phrase', 'the sea and the storm')).toBe(false);
    expect(m('sea  of', 'phrase', 'The sea\nof stars')).toBe(true);
  });
});

describe('must contain: marking the required word in a card', () => {
  it('marks exactly the whole word, and the query words around it', () => {
    const segs = highlightWithRequired(
      'A light, the lighthouse and lights.',
      ['lighthouse'],
      ['light'],
    );
    expect(segs.filter((s) => s.required).map((s) => s.text)).toEqual(['light']);
    expect(segs.some((s) => s.hit && !s.required && s.text === 'lighthouse')).toBe(true);
    expect(segs.map((s) => s.text).join('')).toBe('A light, the lighthouse and lights.');
  });
  it('marks a phrase across spaces and a curly apostrophe', () => {
    const segs = highlightWithRequired('They said Don\u2019t  go now', [], ["don't go"]);
    expect(segs.filter((s) => s.required).map((s) => s.text)).toEqual(['Don\u2019t  go']);
  });
  it('without required words it is the normal highlight', () => {
    expect(highlightWithRequired('plain', [], [])).toEqual([{ text: 'plain', hit: false }]);
  });
});

describe('mock: filters on queries', () => {
  it('only_sources, must_contain, unknown ids and no matches', async () => {
    const { api } = directMockApi();
    const dbs = unwrap(await api.listDatabases()).databases;
    const db = dbs.find((d) => d.title === 'Orchard Letters and Almanac')!;
    const facets = unwrap(await api.getFacets(db.id));
    expect(facets.sources).toHaveLength(2);
    const one = facets.sources[0]!.id;
    const base = { query: { kind: 'text', text: 'rain' } as const, top_n: 20, per_source: false };
    const r = unwrap(await api.queryDatabase(db.id, { ...base, only_sources: [one] }));
    expect(r.results.length).toBeGreaterThan(0);
    expect(r.results.every((h) => h.source_id === one)).toBe(true);
    expect(r.filters?.only_sources).toEqual([one]);
    const none = unwrap(await api.queryDatabase(db.id, { ...base, only_sources: [] }));
    expect(none.results).toEqual([]);
    const bad = await api.queryDatabase(db.id, { ...base, only_sources: ['src_nope'] });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.code).toBe('unknown_source');
    const gone = unwrap(
      await api.queryDatabase(db.id, { ...base, must_contain: { text: 'zzyzx', mode: 'word' } }),
    );
    expect(gone.results).toEqual([]);
    const badMust = await api.queryDatabase(db.id, {
      ...base,
      must_contain: { text: '', mode: 'word' },
    });
    expect(badMust.ok).toBe(false);
  });

  it('seed facets: a year key in decades, a region, and a source with two authors', async () => {
    const { api } = directMockApi();
    const dbs = unwrap(await api.listDatabases()).databases;
    const weather = dbs.find((d) => d.title === 'Weather and Water')!;
    const f = unwrap(await api.getFacets(weather.id));
    expect(f.fields.find((x) => x.key === 'meta:year')!.kind).toBe('year');
    expect(f.fields.find((x) => x.key === 'meta:region')).toBeDefined();
    const all = unwrap(await api.listSources()).sources;
    expect(all.some((s) => s.authors.length > 1)).toBe(true);
    expect(unwrap(await api.getFacets(weather.id)).fields[0]!.key).toBe('authors');
  });
});
