import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { QuerySpec } from '../../../src/api/types';
import {
  HISTORY_MAX,
  historyKey,
  sanitiseHistory,
  upsertEntry,
  type HistoryEntry,
} from '../../../src/features/observe/lib/history';
import {
  HISTORY_STORE_KEY,
  resetHistoryStore,
  useHistoryStore,
} from '../../../src/features/observe/historyStore';

const text = (t: string): QuerySpec => ({ kind: 'text', text: t });

function entry(over: Partial<HistoryEntry> & { spec: QuerySpec }): HistoryEntry {
  return {
    id: `h-${Math.random().toString(36).slice(2)}`,
    key: historyKey(over.spec, false, false, over.filters, over.must),
    topN: 10,
    perSource: false,
    diversify: false,
    display: '"x"',
    dbId: 'db1',
    dbTitle: 'Weather',
    count: 5,
    at: 1000,
    pinned: false,
    ...over,
  };
}

describe('history keys with filters', () => {
  it('without filters the key is what it was before filters existed', () => {
    expect(historyKey(text('sea'), false, false)).toBe(
      '[{"kind":"text","text":"sea"},false,false]',
    );
    expect(historyKey(text('sea'), false, false, {}, null)).toBe(
      historyKey(text('sea'), false, false),
    );
  });

  it('the same words under other filters are another query', () => {
    const plain = historyKey(text('sea'), false, false);
    const f70 = historyKey(text('sea'), false, false, { 'meta:year': ['1970'] }, null);
    const f80 = historyKey(text('sea'), false, false, { 'meta:year': ['1980'] }, null);
    const must = historyKey(text('sea'), false, false, undefined, { text: 'storm', mode: 'word' });
    expect(new Set([plain, f70, f80, must]).size).toBe(4);
  });

  it('is the same whatever order the filters were chosen in', () => {
    const a = historyKey(text('s'), false, false, { a: ['1'], b: ['2'] }, null);
    const b = historyKey(text('s'), false, false, { b: ['2'], a: ['1'] }, null);
    expect(a).toBe(b);
  });

  it('keeps the same query under different filters as separate entries, and a repeat as one', () => {
    let list: HistoryEntry[] = [];
    list = upsertEntry(list, entry({ spec: text('sea') }));
    list = upsertEntry(list, entry({ spec: text('sea'), filters: { authors: ['Ana'] } }));
    list = upsertEntry(list, entry({ spec: text('sea'), filters: { authors: ['Ana'] } }));
    expect(list).toHaveLength(2);
    expect(list.length).toBeLessThanOrEqual(HISTORY_MAX);
  });
});

describe('history round trip', () => {
  it('keeps filters and Must contain through a save and a load', () => {
    const e = entry({
      spec: text('sea'),
      filters: { 'meta:year': ['1970', '1980'], authors: ['Ana'] },
      must: { text: 'storm', mode: 'phrase' },
    });
    const back = sanitiseHistory(JSON.parse(JSON.stringify({ db1: [e] })))['db1']![0]!;
    expect(back.filters).toEqual({ authors: ['Ana'], 'meta:year': ['1970', '1980'] });
    expect(back.must).toEqual({ text: 'storm', mode: 'phrase' });
    expect(back.key).toBe(e.key);
  });

  it('loads an entry from before filters existed, as it was', () => {
    const old = {
      id: 'h1',
      key: '[{"kind":"text","text":"sea"},false,false]',
      spec: text('sea'),
      topN: 7,
      perSource: true,
      diversify: false,
      display: '"sea"',
      dbId: 'db1',
      dbTitle: 'Weather',
      count: 3,
      at: 5,
      pinned: true,
    };
    const [e] = sanitiseHistory({ db1: [old] })['db1']!;
    expect(e).toMatchObject({ id: 'h1', topN: 7, perSource: true, pinned: true });
    expect(e!.filters).toBeUndefined();
    expect(e!.must).toBeUndefined();
    expect(e!.key).toBe(historyKey(text('sea'), true, false));
  });

  it('drops a damaged filters or must field without losing the entry', () => {
    const bad = entry({ spec: text('sea') }) as unknown as Record<string, unknown>;
    bad.filters = ['nope'];
    bad.must = { text: 5, mode: 'word' };
    const [e] = sanitiseHistory({ db1: [bad] })['db1']!;
    expect(e).toBeDefined();
    expect(e!.filters).toBeUndefined();
    expect(e!.must).toBeUndefined();
    const odd = entry({ spec: text('sea') }) as unknown as Record<string, unknown>;
    odd.filters = { authors: [1, 'Ana'], empty: [] };
    odd.must = { text: '  sea  ', mode: 'weird' };
    const [o] = sanitiseHistory({ db1: [odd] })['db1']!;
    expect(o!.filters).toEqual({ authors: ['Ana'] });
    expect(o!.must).toEqual({ text: 'sea', mode: 'word' });
  });
});

describe('history store', () => {
  beforeEach(() => resetHistoryStore());
  afterEach(() => resetHistoryStore());

  it('Back and Forward restore the filters of each step', () => {
    const s = useHistoryStore.getState();
    const base = { spec: text('sea'), topN: 10, perSource: false, diversify: false };
    s.visit('db1', base);
    s.visit('db1', { ...base, filters: { authors: ['Ana'] } });
    s.visit('db1', {
      ...base,
      filters: { authors: ['Ana'] },
      must: { text: 'storm', mode: 'word' },
    });
    expect(useHistoryStore.getState().nav['db1']!.stack).toHaveLength(3);
    const back = useHistoryStore.getState().back('db1')!;
    expect(back.filters).toEqual({ authors: ['Ana'] });
    expect(back.must).toBeUndefined();
    const first = useHistoryStore.getState().back('db1')!;
    expect(first.filters).toBeUndefined();
    const fwd = useHistoryStore.getState().forward('db1')!;
    expect(fwd.filters).toEqual({ authors: ['Ana'] });
  });

  it('loads a version 1 save and writes version 2', async () => {
    const v1 = {
      state: {
        entries: {
          db1: [
            {
              id: 'h1',
              key: 'old',
              spec: text('sea'),
              topN: 10,
              perSource: false,
              diversify: false,
              display: '"sea"',
              dbId: 'db1',
              dbTitle: 'Weather',
              count: 3,
              at: 5,
              pinned: false,
            },
          ],
        },
      },
      version: 1,
    };
    window.localStorage.setItem(HISTORY_STORE_KEY, JSON.stringify(v1));
    await useHistoryStore.persist.rehydrate();
    const e = useHistoryStore.getState().entries['db1']![0]!;
    expect(e.id).toBe('h1');
    expect(e.key).toBe(historyKey(text('sea'), false, false));
    useHistoryStore
      .getState()
      .record('db1', entry({ spec: text('x'), must: { text: 'a', mode: 'word' } }));
    const saved = JSON.parse(window.localStorage.getItem(HISTORY_STORE_KEY)!);
    expect(saved.version).toBe(2);
    expect(saved.state.entries.db1[0].must).toEqual({ text: 'a', mode: 'word' });
  });
});
