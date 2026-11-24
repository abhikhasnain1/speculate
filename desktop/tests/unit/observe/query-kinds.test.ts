// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { directMockApi } from '../../contract/helpers';
import { unwrap } from '../../../src/api/client';
import type { Hit, QuerySpec } from '../../../src/api/types';
import {
  bothSpec,
  contrastSpec,
  display,
  editState,
  examplesSpec,
  kindLabel,
  parseAny,
  queryWords,
  surpriseSpec,
  validate,
} from '../../../src/features/observe/lib/query';

describe('both: "sea & grief"', () => {
  it('parses & into a both query', () => {
    const a = parseAny('sea & grief');
    expect(a.ok && a.kind === 'both').toBe(true);
    expect(a.spec).toEqual({ kind: 'both', terms: ['sea', 'grief'] });
    expect(parseAny('a&b & c & d').spec).toEqual({ kind: 'both', terms: ['a', 'b', 'c', 'd'] });
  });
  it('refuses fewer than 2 or more than 4 terms and empty terms', () => {
    expect(parseAny('a & b & c & d & e').ok).toBe(false);
    expect(parseAny('sea &').ok).toBe(false);
    expect(parseAny('sea &').error).toMatch(/term/i);
    expect(validate(bothSpec(['only']))).not.toBe('');
  });
  it('keeps axis, arithmetic and plain text working', () => {
    expect(parseAny('calm <-> violent').kind).toBe('axis');
    expect(parseAny('calm <-> violent near sea').spec).toEqual({
      kind: 'axis',
      negative: 'calm',
      positive: 'violent',
      anchor: 'sea',
    });
    expect(parseAny('sea + storm - calm').kind).toBe('arithmetic');
    expect(parseAny('fog city').spec).toEqual({ kind: 'text', text: 'fog city' });
  });
});

describe('display strings match the engine', () => {
  it('shows each new kind', () => {
    expect(display(bothSpec(['sea', 'grief']))).toBe('sea & grief');
    expect(display(examplesSpec(['a', 'b', 'c'], ['d']))).toBe('like 3 passages, not 1');
    expect(display(examplesSpec(['a']))).toBe('like 1 passage');
    expect(display(contrastSpec(['s1']), { s1: 'Salt Atlas' })).toBe(
      'distinctive passages: Salt Atlas vs the rest',
    );
    expect(
      display(contrastSpec(['s1'], ['s2']), { s1: 'Salt Atlas', s2: 'The Lantern Archive' }),
    ).toBe('distinctive passages: Salt Atlas vs The Lantern Archive');
    expect(display(contrastSpec(['s1']))).toBe('distinctive passages: s1 vs the rest');
    expect(display(surpriseSpec('neighbours'))).toBe('outliers (compared with nearby passages)');
    expect(display(surpriseSpec('book', 'sea'))).toBe(
      'outliers (compared with the whole source) about "sea"',
    );
  });
  it('labels, editor state and highlight words accept every kind', () => {
    for (const k of ['both', 'examples', 'contrast', 'surprise'])
      expect(kindLabel(k)).not.toBe('Text');
    expect(editState(bothSpec(['sea', 'grief'])).text).toBe('sea & grief');
    expect(editState(surpriseSpec('book')).mode).toBe('surprise');
    expect(queryWords(bothSpec(['harbour', 'grief']))).toEqual(['harbour', 'grief']);
    expect(queryWords(examplesSpec(['a']))).toEqual([]);
    expect(queryWords(surpriseSpec('book', 'lantern'))).toEqual(['lantern']);
  });
  it('validates examples, contrast and surprise', () => {
    expect(validate(examplesSpec([]))).not.toBe('');
    expect(validate(examplesSpec(Array.from({ length: 21 }, (_, i) => `p${i}`)))).not.toBe('');
    expect(validate(examplesSpec(['a'], ['b']))).toBe('');
    expect(validate(contrastSpec([]))).not.toBe('');
    expect(validate(contrastSpec(['a'], ['a']))).not.toBe('');
    expect(validate({ kind: 'contrast', target: ['a'], against: [] })).not.toBe('');
    expect(validate(contrastSpec(['a'], ['b']))).toBe('');
    expect(validate(surpriseSpec('book'))).toBe('');
    expect(validate({ kind: 'surprise', scope: 'galaxy' } as unknown as QuerySpec)).not.toBe('');
  });
});

describe('mock engine runs the new kinds', () => {
  const setup = async () => {
    const { api } = directMockApi();
    const db = unwrap(await api.listDatabases()).databases.find((d) => d.id === 'edb_mock0011')!;
    const run = async (
      query: QuerySpec,
      extra: { top_n?: number; per_source?: boolean; diversify?: boolean } = {},
    ) => unwrap(await api.queryDatabase(db.id, { query, top_n: 10, per_source: false, ...extra }));
    const bad = async (query: unknown, extra: Record<string, unknown> = {}) =>
      await api.queryDatabase(db.id, { query, top_n: 5, per_source: false, ...extra } as never);
    return { api, db, run, bad };
  };

  it('axis ranks toward the positive pole, like the engine', async () => {
    const { run } = await setup();
    const out = await run({ kind: 'axis', negative: 'calm', positive: 'violent' }, { top_n: 20 });
    const vals = out.results.map((r) => r.axis_value!);
    expect(vals).toEqual([...vals].sort((a, b) => b - a));
    expect(out.results[0]!.score).toBe(out.results[0]!.axis_value);
    expect(out.results[0]!.axis_value).toBeGreaterThan(0.5);
    expect(out.score_max).toBeCloseTo(vals[0]!, 6);
  });

  it('both: the score is the minimum of term_scores', async () => {
    const { run } = await setup();
    const out = await run(bothSpec(['sea', 'grief', 'salt']), { top_n: 15 });
    expect(out.display).toBe('sea & grief & salt');
    for (const h of out.results) {
      expect(h.term_scores).toHaveLength(3);
      expect(h.score).toBeCloseTo(Math.min(...h.term_scores!), 8);
    }
    const scores = out.results.map((h) => h.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(out.diversify).toBe(false);
  });

  it('examples: leaves the example passages out and rejects unknown ids', async () => {
    const { run, bad } = await setup();
    const plain = await run({ kind: 'text', text: 'rain' }, { top_n: 6 });
    const ids = plain.results.map((h) => h.chunk_id);
    const out = await run(examplesSpec(ids.slice(0, 3), ids.slice(3, 4)), { top_n: 100 });
    expect(out.display).toBe('like 3 passages, not 1');
    expect(out.results.some((h) => ids.slice(0, 4).includes(h.chunk_id))).toBe(false);
    const nope = await bad({ kind: 'examples', like: ['chk_nope'] });
    expect(nope.ok).toBe(false);
    expect(!nope.ok && nope.error.code).toBe('unknown_passage');
    expect((await bad({ kind: 'examples', like: [] })).ok).toBe(false);
  });

  it('contrast: only target passages, titles in the display, invalid combinations refused', async () => {
    const { run, bad } = await setup();
    const [a, b] = (await run({ kind: 'text', text: 'rain' })).sources.map((x) => x.source_id);
    const rest = await run(contrastSpec([a!]), { top_n: 50 });
    expect(rest.display).toMatch(/ vs the rest$/);
    expect(rest.results.length).toBeGreaterThan(0);
    expect(rest.results.every((h: Hit) => h.source_id === a)).toBe(true);
    const against = await run(contrastSpec([a!], [b!]), { top_n: 50 });
    expect(against.display).toMatch(/ vs .+/);
    expect(against.display).not.toMatch(/the rest/);
    for (const query of [
      { kind: 'contrast', target: [] },
      { kind: 'contrast', target: [a], against: [] },
      { kind: 'contrast', target: [a], against: [a] },
    ]) {
      const r = await bad(query);
      expect(!r.ok && r.error.code).toBe('invalid_contrast');
    }
  });

  it('surprise: ordered by oddness, near narrows, bad scope refused', async () => {
    const { run, bad } = await setup();
    for (const scope of ['neighbours', 'book'] as const) {
      const out = await run(surpriseSpec(scope), { top_n: 20 });
      expect(out.display).toBe(
        `outliers (${scope === 'book' ? 'compared with the whole source' : 'compared with nearby passages'})`,
      );
      const s = out.results.map((h) => h.score);
      expect(s.length).toBeGreaterThan(0);
      expect(s).toEqual([...s].sort((x, y) => y - x));
      expect(JSON.stringify(out.results)).toBe(
        JSON.stringify((await run(surpriseSpec(scope), { top_n: 20 })).results),
      );
    }
    const near = await run(surpriseSpec('book', 'sea'), { top_n: 5 });
    expect(near.display).toBe('outliers (compared with the whole source) about "sea"');
    expect(near.results.length).toBe(5);
    const r = await bad({ kind: 'surprise', scope: 'galaxy' });
    expect(!r.ok && r.error.code).toBe('invalid_query');
  });

  it('diversify drops repeated text from the top and works per source', async () => {
    const { run, bad } = await setup();
    const query: QuerySpec = { kind: 'text', text: 'rain' };
    const plain = await run(query, { top_n: 12 });
    const div = await run(query, { top_n: 12, diversify: true });
    expect(div.diversify).toBe(true);
    expect(div.results.map((h) => h.rank)).toEqual(div.results.map((_, i) => i + 1));
    const repeats = (hits: Hit[]) => hits.length - new Set(hits.map((h) => h.text)).size;
    expect(repeats(plain.results)).toBeGreaterThan(0); // the mock's passages repeat, so the plain top does too
    expect(repeats(div.results)).toBeLessThan(repeats(plain.results));
    expect(div.results[0]!.chunk_id).toBe(plain.results[0]!.chunk_id);
    const per = await run(query, { top_n: 4, per_source: true, diversify: true });
    expect(per.results.length).toBeGreaterThan(4);
    for (const sid of new Set(per.results.map((h) => h.source_id))) {
      const mine = per.results.filter((h) => h.source_id === sid);
      expect(mine.map((h) => h.rank)).toEqual(mine.map((_, i) => i + 1));
    }
    const r = await bad(query, { diversify: 'yes' });
    expect(!r.ok && r.error.code).toBe('invalid_request');
  });

  it('groups saved from new kinds keep their spec and display', async () => {
    const { api, db } = await setup();
    const spec = surpriseSpec('neighbours');
    const g = unwrap(
      await api.createGroup({
        name: 'Odd ones',
        db_id: db.id,
        query: spec,
        top_n: 4,
        diversify: true,
      }),
    ).group;
    expect(g.query).toEqual(spec);
    expect(g.query_text).toBe('outliers (compared with nearby passages)');
    expect(unwrap(await api.getGroup(g.id)).group.members).toHaveLength(4);
    expect(unwrap(await api.listGroups(db.id)).groups.some((x) => x.id === g.id)).toBe(true);
  });
});
