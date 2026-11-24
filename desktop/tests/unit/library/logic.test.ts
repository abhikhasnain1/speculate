import { describe, expect, it } from 'vitest';
import { moveTo, ordered, setPinned, step } from '../../../src/features/databases/order';
import {
  OLLAMA_DOWN,
  chunkingLabel,
  describeEstimate,
  validateEmbed,
} from '../../../src/features/embed/plan';
import type { EmbedPlan } from '../../../src/features/embed/plan';
import { exportName, toMarkdown } from '../../../src/features/texts/export';
import { relativeTime, splitAuthors } from '../../../src/features/library/format';
import { matchesQuery, sortBy } from '../../../src/features/library/controls';

const db = (id: string, pinned: boolean, sort_order: number) => ({ id, pinned, sort_order });

describe('database order (pinned first, manual)', () => {
  const list = [db('a', false, 2), db('b', true, 0), db('c', false, 1), db('d', true, 1)];
  it('puts pinned databases above the rest, each group by sort_order', () => {
    expect(ordered(list).map((d) => d.id)).toEqual(['b', 'd', 'c', 'a']);
  });
  it('drags within a group and reports only what changed', () => {
    const changes = moveTo(list, 'a', 'c', false);
    expect(ordered(list).map((d) => d.id)).toEqual(['b', 'd', 'c', 'a']);
    // a goes before c: the order becomes b, d, a, c; only c moved (sort_order is numbered across the whole list)
    expect(changes?.map((c) => `${c.id}:${c.sort_order}`)).toEqual(['c:3']);
  });
  it('refuses to mix pinned and unpinned', () => {
    expect(moveTo(list, 'a', 'b', false)).toBeNull();
    expect(step(list, 'd', 1)).toBeNull();
    expect(step(list, 'b', -1)).toBeNull();
  });
  it('steps up and down inside a group', () => {
    expect(step(list, 'a', -1)?.map((c) => c.id)).toEqual(['c']);
  });
  it('a newly pinned database goes to the top; unpinning goes to the top of the rest', () => {
    const pinned = setPinned(list, 'a', true);
    expect(pinned.find((c) => c.id === 'a')).toMatchObject({ sort_order: 0, pinned: true });
    const unpinned = setPinned(list, 'b', false);
    const after = list.map((d) => ({ ...d, ...(unpinned.find((c) => c.id === d.id) ?? {}) }));
    expect(ordered(after).map((d) => d.id)).toEqual(['d', 'b', 'c', 'a']);
    expect(unpinned.find((c) => c.id === 'b')?.pinned).toBe(false);
  });
});

describe('embed plan', () => {
  const base: EmbedPlan = {
    subject: 'sources',
    sourceIds: ['s1'],
    collectionId: '',
    target: 'new',
    existingDbId: '',
    title: 'My database',
    model: 'nomic-embed-text',
    mode: 'paragraph',
    size: 3,
    hideNames: false,
    clustering: false,
  };
  const ctx = { models: ['nomic-embed-text'], sourceDbIds: ['d1'] };
  it('refuses the clustering option for a model without the instruction, and says so', () => {
    const msgs = (p: Partial<EmbedPlan>, clusteringModels: string[]) =>
      validateEmbed({ ...base, ...p }, { ...ctx, clusteringModels }).map((e) => e.message);
    expect(msgs({ clustering: true }, ['nomic-embed-text'])).toEqual([]);
    expect(msgs({ clustering: true }, [])[0]).toMatch(/no clustering instruction/);
    expect(msgs({ clustering: false }, [])).toEqual([]);
    expect(validateEmbed({ ...base, clustering: true }, ctx)).toEqual([]); // list not known yet: not an error
  });
  it('accepts a complete plan', () => {
    expect(validateEmbed(base, ctx)).toEqual([]);
  });
  it('asks for texts, a name and a known model', () => {
    const msgs = (p: Partial<EmbedPlan>) =>
      validateEmbed({ ...base, ...p }, ctx).map((e) => e.message);
    expect(msgs({ sourceIds: [] })).toContain('Choose at least one source text.');
    expect(msgs({ subject: 'collection' })).toContain('Choose a collection to embed.');
    expect(msgs({ title: ' ' })).toContain('Give the new database a name.');
    expect(msgs({ model: 'ghost' })).toContain('The model “ghost” is not available in Ollama.');
    expect(msgs({ mode: 'sentences', size: 99 })).toContain(
      'Sentence windows must be between 1 and 50 sentences.',
    );
  });
  it('refuses, with the reason, while Ollama does not answer (also when adding to an existing database)', () => {
    const down = { ...ctx, healthy: false };
    expect(validateEmbed(base, down).map((e) => e.message)).toContain(OLLAMA_DOWN);
    expect(
      validateEmbed({ ...base, target: 'existing', existingDbId: 'd1' }, down).map(
        (e) => e.message,
      ),
    ).toEqual([OLLAMA_DOWN]);
    expect(validateEmbed(base, { ...ctx, healthy: true })).toEqual([]);
  });
  it('adds to an existing sources database only', () => {
    expect(validateEmbed({ ...base, target: 'existing', existingDbId: 'd1' }, ctx)).toEqual([]);
    expect(
      validateEmbed({ ...base, target: 'existing', existingDbId: 'nope' }, ctx).map((e) => e.step),
    ).toEqual([1]);
    expect(
      validateEmbed({ ...base, subject: 'collection', collectionId: 'c', target: 'existing' }, ctx),
    ).toHaveLength(1);
  });
  it('labels and estimates', () => {
    expect(chunkingLabel({ mode: 'paragraph' })).toBe('Paragraphs');
    expect(chunkingLabel({ mode: 'sentences', size: 4 })).toBe('4-sentence windows');
  });
  it('describes the estimate from words and passages, never from file size', () => {
    const base = { sources: [], words: 1670000, passages: 12143, skipped: 0, exact: true };
    expect(describeEstimate(base)).toBe('12,143 passages from 1,670,000 words');
    expect(describeEstimate({ ...base, exact: false })).toBe(
      'about 12,143 passages from 1,670,000 words',
    );
    expect(describeEstimate({ ...base, words: 1, passages: 1, skipped: 3 })).toBe(
      '1 passage from 1 word, leaving out 3 front matter, licence or very short passages',
    );
  });
});

describe('helpers', () => {
  it('formats exports', () => {
    expect(exportName('A/B: "C"?', 'md')).toBe('AB C.md');
    expect(toMarkdown('T', ['A', 'B'], 'x\r\ny')).toBe('# T\n\n*A, B*\n\nx\ny\n');
    expect(toMarkdown('T', [], 'x')).toBe('# T\n\nx\n');
  });
  it('relative time and authors', () => {
    const now = Date.parse('2026-11-16T12:00:00Z');
    expect(relativeTime('2026-11-16T11:58:00Z', now)).toBe('2 minutes ago');
    expect(relativeTime('2026-11-15T12:00:00Z', now)).toBe('yesterday');
    expect(splitAuthors('A, B;  C ,')).toEqual(['A', 'B', 'C']);
  });
  it('searches and sorts', () => {
    expect(matchesQuery('sea', 'Salt Atlas', ['Maps', 'Sea'])).toBe(true);
    expect(matchesQuery('zzz', 'Salt Atlas', ['Maps'])).toBe(false);
    expect(
      sortBy([{ n: 'b' }, { n: 'A' }, { n: 'c' }], (x) => x.n, 'desc').map((x) => x.n),
    ).toEqual(['c', 'b', 'A']);
    expect(sortBy([{ n: 10 }, { n: 2 }], (x) => x.n, 'asc').map((x) => x.n)).toEqual([2, 10]);
  });
});
