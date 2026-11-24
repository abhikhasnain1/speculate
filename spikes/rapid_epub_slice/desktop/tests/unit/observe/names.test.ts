import { describe, expect, it } from 'vitest';
import type { Database, Group } from '../../../src/api/types';
import { defaultGroupName, groupMeta, shortQuery } from '../../../src/features/observe/lib/names';
import { parseAny } from '../../../src/features/observe/lib/query';

describe('default group names', () => {
  it('uses the first five words of a long query, with an ellipsis', () => {
    const paragraph =
      'The harbour lights went out one by one while the fog rolled over the water and the gulls fell silent.';
    const name = defaultGroupName({ kind: 'text', text: paragraph });
    expect(name).toBe('The harbour lights went out…');
    expect(name.length).toBeLessThan(40);
  });
  it('keeps a short query as it is, without the quote marks', () => {
    expect(defaultGroupName({ kind: 'text', text: 'rain' })).toBe('rain');
    expect(defaultGroupName({ kind: 'axis', negative: 'calm', positive: 'violent' })).toBe(
      'calm ↔ violent',
    );
  });
  it('after Find related it says what it is related to', () => {
    const spec = { kind: 'text', text: 'a whole paragraph '.repeat(30) } as const;
    expect(defaultGroupName(spec, { title: 'Salt Atlas', rank: 3 })).toBe(
      'Related to Salt Atlas #3',
    );
  });
  it('never returns an empty name, and caps very long single words', () => {
    expect(defaultGroupName({ kind: 'text', text: '   ' })).toBe('Untitled group');
    expect(shortQuery('x'.repeat(200)).length).toBeLessThanOrEqual(48);
  });
  it('describes a saved group as database, shortened query and passage count', () => {
    const db = { id: 'd1', title: 'Weather and Water' } as Database;
    const g = {
      db_id: 'd1',
      query_text: 'word '.repeat(80),
      member_count: 12,
    } as Group;
    const meta = groupMeta(g, [db]);
    expect(meta.startsWith('Weather and Water · word word')).toBe(true);
    expect(meta.endsWith('· 12 passages')).toBe(true);
    expect(meta.length).toBeLessThan(100);
  });
});

describe('axis queries without the arrow key', () => {
  it.each(['calm <-> violent', 'calm <=> violent', 'calm ↔ violent', 'calm<->violent'])(
    'reads %s as an axis',
    (text) => {
      const a = parseAny(text);
      expect(a.ok).toBe(true);
      expect(a.spec).toEqual({ kind: 'axis', negative: 'calm', positive: 'violent' });
    },
  );
  it('keeps the near anchor, and reports a missing end', () => {
    expect(parseAny('calm <-> violent (near "sea")').spec).toMatchObject({ anchor: 'sea' });
    expect(parseAny('calm <->').ok).toBe(false);
  });
});
