// @vitest-environment node
// The mock's keywords and Bridges, in the engine's shapes (the engine's own behaviour is tested in pytest).
import { describe, expect, it } from 'vitest';
import type { KeywordsOut, QueryRun, RegionsOut } from '../../../src/api/types';
import { keynessWords, tokens } from '../../../src/mock/keywords';
import { directMockApi } from '../../contract/helpers';

async function setup() {
  const { api } = directMockApi();
  const list = (await api.listDatabases()) as unknown as {
    data: { databases: { id: string; title: string }[] };
  };
  const dbId = list.data.databases.find((d) => d.title === 'Weather and Water')!.id;
  const regions = ((await api.getRegions(dbId)) as unknown as { data: RegionsOut }).data;
  const keywords = async (body: Record<string, unknown>) =>
    (await api.getKeywords(dbId, body as never)) as unknown as {
      data: KeywordsOut;
      error?: { code: string };
      status: number;
    };
  const query = async (q: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    (await api.queryDatabase(dbId, {
      query: q,
      top_n: 20,
      per_source: false,
      ...extra,
    } as never)) as unknown as { data: QueryRun; error?: { code: string } };
  return { api, dbId, regions, keywords, query };
}

describe('the mock’s distinctive words', () => {
  it('each fine region has words of its own, most distinctive first', async () => {
    const { regions, keywords } = await setup();
    const seen = new Set<string>();
    for (const r of regions.regions.filter((x) => x.level === 'fine')) {
      const out = (await keywords({ region: { level: 'fine', region: r.id } })).data;
      expect(out.selection).toMatchObject({ kind: 'region', passages: r.size });
      expect(out.words.length).toBeGreaterThan(0);
      const scores = out.words.map((w) => w.score);
      expect(scores).toEqual([...scores].sort((a, b) => b - a));
      expect(out.words[0]).toEqual(
        expect.objectContaining({ word: expect.any(String), count: expect.any(Number) }),
      );
      seen.add(out.words[0]!.word);
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it('filters, groups and passages are selections; nothing selected is an error', async () => {
    const { api, dbId, regions, keywords, query } = await setup();
    const run = (await query({ kind: 'text', text: 'sea' }, { top_n: 6 })).data;
    const one = run.results[0]!.source_id;
    expect((await keywords({ only_sources: [one] })).data.selection.kind).toBe('filters');
    expect((await keywords({ only_sources: [] })).data).toMatchObject({
      words: [],
      selection: { passages: 0 },
    });
    const ids = run.results.map((h) => h.chunk_id);
    expect((await keywords({ chunk_ids: ids })).data.selection).toMatchObject({
      kind: 'chunks',
      passages: ids.length,
    });
    const g = (await api.createGroup({
      name: 'G',
      db_id: dbId,
      query: { kind: 'text', text: 'sea' },
      top_n: 4,
    } as never)) as unknown as { data: { group: { id: string } } };
    expect((await keywords({ group_id: g.data.group.id })).data.selection).toMatchObject({
      kind: 'group',
      passages: 4,
    });
    const fine = regions.regions.find((r) => r.level === 'fine')!;
    const narrowed = await keywords({
      region: { level: 'fine', region: fine.id },
      only_sources: [one],
    });
    expect(narrowed.data.selection.passages).toBeLessThanOrEqual(fine.size);
    for (const [body, code] of [
      [{}, 'invalid_selection'],
      [{ group_id: 'grp_nope' }, 'group_not_found'],
      [{ chunk_ids: ['nope'] }, 'unknown_passage'],
      [{ region: { level: 'fine', region: 999 } }, 'unknown_region'],
      [{ chunk_ids: ids, only_sources: [one] }, 'invalid_selection'],
      [{ only_sources: [one], limit: 500 }, 'invalid_request'],
    ] as [Record<string, unknown>, string][])
      expect((await keywords(body)).error?.code, JSON.stringify(body)).toBe(code);
  });

  it('keyness: planted words win, filler never does, and a lone passage is a small selection', () => {
    const texts = [
      ...Array.from({ length: 6 }, () => 'zeppelin dirigible river morning window'),
      ...Array.from({ length: 24 }, () => 'river morning window letter garden'),
    ];
    const rows = texts.map((_, i) => i < 6);
    const out = keynessWords(texts, rows, 10);
    expect(
      out.words
        .map((w) => w.word)
        .slice(0, 2)
        .sort(),
    ).toEqual(['dirigible', 'zeppelin']);
    expect(out.words.some((w) => w.word === 'river')).toBe(false);
    const lone = keynessWords(
      texts,
      texts.map((_, i) => i === 0),
      10,
    );
    expect(lone.words.map((w) => w.word)).toContain('zeppelin');
    expect(tokens('The Lanterns and the HARBOUR')).toEqual(['lantern', 'harbour']);
  });
});

describe('the mock’s Bridges', () => {
  it('returns the passages planted between two regions, best bridge first', async () => {
    const { query } = await setup();
    const run = (await query({ kind: 'bridge' })).data;
    expect(run.display).toBe('bridges between regions');
    expect(run.results.length).toBeGreaterThanOrEqual(3);
    const scores = run.results.map((h) => h.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(scores.every((s) => s >= 0.3)).toBe(true);
    const pair = new Set(run.results.map((h) => [...h.bridge!.regions].sort().join('-')));
    expect(pair.size).toBe(1);
    expect(run.results[0]!.bridge!.shares[0]).toBeGreaterThanOrEqual(
      run.results[0]!.bridge!.shares[1],
    );
  });

  it('between two chosen regions: only that pair, in either order; another pair has none', async () => {
    const { regions, query } = await setup();
    const all = (await query({ kind: 'bridge' })).data.results;
    const [a, b] = all[0]!.bridge!.regions;
    const both = (await query({ kind: 'bridge', between: [b, a], labels: ['sea', 'city'] })).data;
    expect(both.display).toBe('bridges between sea and city');
    expect(both.results.map((h) => h.chunk_id)).toEqual(all.map((h) => h.chunk_id));
    const other = regions.regions.find((r) => r.level === 'fine' && r.id !== a && r.id !== b)!;
    expect((await query({ kind: 'bridge', between: [a, other.id] })).data.results).toEqual([]);
  });

  it('respects only_sources and must_contain, and reports bad requests like the engine', async () => {
    const { query } = await setup();
    const all = (await query({ kind: 'bridge' })).data.results;
    const source = all[0]!.source_id;
    const only = (await query({ kind: 'bridge' }, { only_sources: [source] })).data;
    expect(only.results.every((h) => h.source_id === source)).toBe(true);
    expect(only.results).toHaveLength(all.filter((h) => h.source_id === source).length);
    expect((await query({ kind: 'bridge' }, { only_sources: [] })).data.results).toEqual([]);
    const word = all[0]!.text.split(/\W+/).find((w) => w.length > 4)!;
    const must = (await query({ kind: 'bridge' }, { must_contain: { text: word, mode: 'word' } }))
      .data;
    expect(must.results.every((h) => h.text.toLowerCase().includes(word.toLowerCase()))).toBe(true);
    for (const [q, code] of [
      [{ kind: 'bridge', level: 'huge' }, 'invalid_query'],
      [{ kind: 'bridge', between: [1, 1] }, 'invalid_query'],
      [{ kind: 'bridge', between: [1, 2], labels: ['a'] }, 'invalid_query'],
      [{ kind: 'bridge', between: [998, 999] }, 'unknown_region'],
      [{ kind: 'bridge', other: 1 }, 'invalid_request'],
    ] as [Record<string, unknown>, string][])
      expect((await query(q)).error?.code, JSON.stringify(q)).toBe(code);
  });

  it('a region’s example is its central passage with a PageRank', async () => {
    const { regions } = await setup();
    for (const r of regions.regions) expect(r.example.pagerank).toBeGreaterThan(0);
  });
});
