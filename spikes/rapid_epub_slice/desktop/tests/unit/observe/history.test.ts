import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { QuerySpec } from '../../../src/api/types';
import {
  HISTORY_MAX,
  agoText,
  groupHistory,
  historyKey,
  sanitiseHistory,
  upsertEntry,
  type HistoryEntry,
} from '../../../src/features/observe/lib/history';
import { resetHistoryStore, useHistoryStore } from '../../../src/features/observe/historyStore';

const text = (t: string): QuerySpec => ({ kind: 'text', text: t });

function entry(over: Partial<HistoryEntry> & { spec: QuerySpec }): HistoryEntry {
  const perSource = over.perSource ?? false;
  const diversify = over.diversify ?? false;
  return {
    id: `h-${Math.random().toString(36).slice(2)}`,
    key: historyKey(over.spec, perSource, diversify),
    topN: 10,
    perSource,
    diversify,
    display: `"${over.spec.kind}"`,
    dbId: 'db1',
    dbTitle: 'Weather',
    count: 10,
    at: 1000,
    pinned: false,
    ...over,
  };
}

describe('history key', () => {
  it('is the same for the same query whatever the order of its fields', () => {
    const a = historyKey(
      { kind: 'axis', negative: 'calm', positive: 'violent', anchor: 'sea' },
      false,
      false,
    );
    const b = historyKey(
      { anchor: 'sea', positive: 'violent', negative: 'calm', kind: 'axis' } as QuerySpec,
      false,
      false,
    );
    expect(a).toBe(b);
  });
  it('tells Per source and Spread out apart, but not the result count', () => {
    const s = text('fog');
    expect(historyKey(s, true, false)).not.toBe(historyKey(s, false, false));
    expect(historyKey(s, false, true)).not.toBe(historyKey(s, false, false));
  });
});

describe('upsertEntry', () => {
  it('puts a new query first', () => {
    const a = entry({ spec: text('a'), at: 1 });
    const b = entry({ spec: text('b'), at: 2 });
    expect(upsertEntry(upsertEntry([], a), b).map((e) => e.id)).toEqual([b.id, a.id]);
  });
  it('moves an identical query to the top instead of duplicating it, keeping its pin and taking the new count', () => {
    const a = entry({ spec: text('a'), at: 1, pinned: true, count: 3 });
    const b = entry({ spec: text('b'), at: 2 });
    const again = entry({ spec: text('a'), at: 3, count: 7 });
    const list = upsertEntry(upsertEntry([], a), b);
    const out = upsertEntry(list, again);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ id: a.id, at: 3, count: 7, pinned: true });
  });
  it('keeps 200, dropping the oldest unpinned first', () => {
    let list: HistoryEntry[] = [];
    const pinned = entry({ spec: text('keep me'), at: 0, pinned: true });
    list = upsertEntry(list, pinned);
    for (let i = 1; i <= HISTORY_MAX + 20; i++)
      list = upsertEntry(list, entry({ spec: text(`q${i}`), at: i }));
    expect(list).toHaveLength(HISTORY_MAX);
    expect(list.some((e) => e.id === pinned.id)).toBe(true);
    expect(list.some((e) => e.display && e.spec.kind === 'text' && e.spec.text === 'q1')).toBe(
      false,
    );
    expect(list[0]!.spec).toEqual(text(`q${HISTORY_MAX + 20}`));
  });
});

describe('groupHistory', () => {
  const list = [
    entry({ spec: text('old one'), at: 100, display: 'old one' }),
    entry({ spec: text('new two'), at: 5000, display: 'new two' }),
    entry({ spec: text('new one'), at: 6000, display: 'new one' }),
    entry({ spec: text('pinned'), at: 50, display: 'pinned', pinned: true }),
  ];
  it('splits this session from earlier, newest first, pinned apart', () => {
    const g = groupHistory(list, 1000, '');
    expect(g.pinned.map((e) => e.display)).toEqual(['pinned']);
    expect(g.session.map((e) => e.display)).toEqual(['new one', 'new two']);
    expect(g.earlier.map((e) => e.display)).toEqual(['old one']);
  });
  it('filters by the query text, the type and the database', () => {
    expect(groupHistory(list, 1000, 'two').session.map((e) => e.display)).toEqual(['new two']);
    expect(groupHistory(list, 1000, 'weather').earlier).toHaveLength(1);
    expect(groupHistory(list, 1000, 'nothing like it').session).toHaveLength(0);
  });
});

describe('sanitiseHistory', () => {
  it('drops entries that are not valid queries, and caps the list', () => {
    const good = entry({ spec: text('ok') });
    const out = sanitiseHistory({
      db1: [good, { nonsense: true }, { ...good, id: 'x', spec: { kind: 'text', text: '' } }],
      db2: 'not a list',
    });
    expect(out.db1!.map((e) => e.id)).toEqual([good.id]);
    expect(out.db2).toBeUndefined();
  });
});

describe('agoText', () => {
  const now = new Date(2026, 10, 18, 15, 0, 0).getTime();
  it('says just now, minutes, the time today, and the date otherwise', () => {
    expect(agoText(now - 20_000, now)).toBe('just now');
    expect(agoText(now - 5 * 60_000, now)).toBe('5 min ago');
    expect(agoText(new Date(2026, 10, 18, 9, 5).getTime(), now)).toMatch(/9:05|09:05/);
    expect(agoText(new Date(2026, 10, 3, 9, 5).getTime(), now)).toMatch(/3 Nov|Nov 3/);
  });
});

describe('history store: per database, and Back / Forward', () => {
  beforeEach(() => resetHistoryStore());
  afterEach(() => resetHistoryStore());
  const snap = (t: string) => ({ spec: text(t), topN: 10, perSource: false, diversify: false });

  it('keeps each database apart', () => {
    const s = useHistoryStore.getState();
    s.record('db1', entry({ spec: text('a') }));
    s.record('db2', entry({ spec: text('b'), dbId: 'db2' }));
    expect(useHistoryStore.getState().entries.db1).toHaveLength(1);
    expect(useHistoryStore.getState().entries.db2).toHaveLength(1);
  });
  it('pins and removes', () => {
    const e = entry({ spec: text('a') });
    useHistoryStore.getState().record('db1', e);
    useHistoryStore.getState().togglePin('db1', e.id);
    expect(useHistoryStore.getState().entries.db1![0]!.pinned).toBe(true);
    useHistoryStore.getState().remove('db1', e.id);
    expect(useHistoryStore.getState().entries.db1).toEqual([]);
  });
  it('goes back and forward through the queries visited, and a new query cuts off the forward ones', () => {
    const s = () => useHistoryStore.getState();
    s().visit('db1', snap('a'));
    s().visit('db1', snap('b'));
    s().visit('db1', snap('c'));
    expect(s().back('db1')?.spec).toEqual(text('b'));
    expect(s().back('db1')?.spec).toEqual(text('a'));
    expect(s().back('db1')).toBeNull();
    expect(s().forward('db1')?.spec).toEqual(text('b'));
    s().visit('db1', snap('d'));
    expect(s().forward('db1')).toBeNull();
    expect(s().back('db1')?.spec).toEqual(text('b'));
  });
  it('visiting the same query again replaces it (new options) rather than adding a step', () => {
    const s = () => useHistoryStore.getState();
    s().visit('db1', snap('a'));
    s().visit('db1', { ...snap('a'), topN: 30 });
    expect(s().nav.db1!.stack).toHaveLength(1);
    expect(s().nav.db1!.stack[0]!.topN).toBe(30);
  });
});
