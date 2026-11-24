import { describe, expect, it } from 'vitest';
import type { Source } from '../../../src/api/types';
import {
  isEmptyEdit,
  knownKeys,
  knownValues,
  planBulkMetadata,
  similarKey,
  similarValue,
  summariseFields,
} from '../../../src/features/sources/bulkMetadata';

const s = (id: string, metadata: Record<string, string>): Source =>
  ({ id, title: id, metadata, authors: [], tags: [] }) as unknown as Source;

const ALL = [
  s('a', { year: '1974', region: 'UK' }),
  s('b', { year: '1978', region: 'UK' }),
  s('c', { region: 'France' }),
  s('d', {}),
];

describe('bulk metadata', () => {
  it('lists the keys and values in use, most used first', () => {
    expect(knownKeys(ALL)).toEqual(['region', 'year']);
    expect(knownValues(ALL, 'region')).toEqual(['UK', 'France']);
    expect(knownValues(ALL, 'nope')).toEqual([]);
  });

  it('points out a respelling of a value or key already in use', () => {
    expect(similarValue('U.K.', ['UK', 'France'])).toBe('UK');
    expect(similarValue('uk', ['UK'])).toBe('UK');
    expect(similarValue('UK', ['UK'])).toBeUndefined(); // exactly an existing value
    expect(similarValue('Spain', ['UK'])).toBeUndefined();
    expect(similarValue('', ['UK'])).toBeUndefined();
    expect(similarValue('Cafe', ['Caf\u00e9'])).toBe('Caf\u00e9');
    expect(similarKey('Region ', ['region'])).toBe('region');
    expect(similarKey('region', ['region'])).toBeUndefined();
  });

  it('sets a field on every source and leaves the others alone', () => {
    const plan = planBulkMetadata(ALL.slice(0, 3), {
      set: { region: 'UK', gender: 'f' },
      remove: [],
    });
    expect(plan.map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(plan[0]!.metadata).toEqual({ year: '1974', region: 'UK', gender: 'f' });
    expect(plan[2]!.metadata).toEqual({ region: 'UK', gender: 'f' });
  });

  it('skips a source the edit does not change', () => {
    const plan = planBulkMetadata(ALL.slice(0, 3), { set: { region: 'UK' }, remove: [] });
    expect(plan.map((p) => p.id)).toEqual(['c']);
  });

  it('removes a field from every source that has it', () => {
    const plan = planBulkMetadata(ALL, { set: {}, remove: ['year'] });
    expect(plan.map((p) => p.id)).toEqual(['a', 'b']);
    expect(plan[0]!.metadata).toEqual({ region: 'UK' });
    expect(isEmptyEdit({ set: {}, remove: [] })).toBe(true);
    expect(isEmptyEdit({ set: {}, remove: ['x'] })).toBe(false);
  });

  it('summarises the fields of a selection', () => {
    expect(summariseFields(ALL.slice(0, 3))).toEqual([
      { key: 'region', count: 3, values: ['UK', 'France'] },
      { key: 'year', count: 2, values: ['1974', '1978'] },
    ]);
  });
});
