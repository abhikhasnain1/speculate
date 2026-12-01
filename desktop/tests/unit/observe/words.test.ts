// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  activePicks,
  isSearchResults,
  keywordSelection,
  mustFromPicks,
  NO_SELECTION_NOTE,
  selectionLabel,
  showWordsNote,
  togglePick,
} from '../../../src/features/observe/lib/words';
import { bridgeText } from '../../../src/features/observe/lib/format';
import { bridgeSpec, display, kindLabel, validate } from '../../../src/features/observe/lib/query';

const region = { id: 4, level: 'fine' as const };
const regionSpec = { kind: 'region' as const, level: 'fine' as const, region: 4 };
const text = { kind: 'text' as const, text: 'sea' };

describe('picked words (D1)', () => {
  it('picked words stand for a Must contain of every word, in any order', () => {
    expect(mustFromPicks([])).toBeNull();
    expect(mustFromPicks(['harbour', 'lantern'])).toEqual({
      text: 'harbour lantern',
      mode: 'word',
    });
  });

  it('picks hold only while the applied Must contain still says so', () => {
    const must = mustFromPicks(['harbour'])!;
    expect(activePicks(['harbour'], must)).toEqual(['harbour']);
    expect(activePicks(['harbour'], { text: 'harbour', mode: 'phrase' })).toEqual([]);
    expect(activePicks(['harbour'], { text: 'something else', mode: 'word' })).toEqual([]);
    expect(activePicks(['harbour'], null)).toEqual([]);
    expect(activePicks([], must)).toEqual([]);
  });

  it('toggling adds a word and removes it again', () => {
    expect(togglePick([], 'a')).toEqual(['a']);
    expect(togglePick(['a'], 'b')).toEqual(['a', 'b']);
    expect(togglePick(['a', 'b'], 'a')).toEqual(['b']);
  });
});

describe('what the passages panel asks about (D1)', () => {
  const none = { spec: null, region: null, only: undefined, must: null };

  it('nothing selected, nothing asked', () => {
    expect(keywordSelection(none)).toBeNull();
    expect(keywordSelection({ ...none, spec: text })).toBeNull();
  });

  it('a region query selects its region, narrowed by the filters', () => {
    expect(keywordSelection({ ...none, spec: regionSpec, region })).toEqual({
      region: { level: 'fine', region: 4 },
    });
    expect(
      keywordSelection({
        ...none,
        spec: regionSpec,
        region,
        only: ['s1'],
        must: { text: 'sea', mode: 'word' },
      }),
    ).toEqual({
      region: { level: 'fine', region: 4 },
      only_sources: ['s1'],
      must_contain: { text: 'sea', mode: 'word' },
    });
  });

  it('a region that is known but not the query on screen is not the selection', () => {
    expect(keywordSelection({ ...none, spec: text, region })).toBeNull();
  });

  it('filters alone are a selection', () => {
    expect(keywordSelection({ ...none, spec: text, only: ['a', 'b'] })).toEqual({
      only_sources: ['a', 'b'],
    });
    expect(keywordSelection({ ...none, must: { text: 'x', mode: 'phrase' } })).toEqual({
      must_contain: { text: 'x', mode: 'phrase' },
    });
  });

  it('an open group is the selection, whatever else is on', () => {
    expect(keywordSelection({ ...none, groupId: 'grp_1', only: ['a'] })).toEqual({
      group_id: 'grp_1',
    });
  });

  it('the label names the selection', () => {
    expect(selectionLabel({ ...none, groupId: 'g' }, '')).toBe('this saved group');
    expect(selectionLabel({ ...none, spec: regionSpec, region }, 'harbour')).toBe(
      'the region harbour',
    );
    expect(selectionLabel({ ...none, only: ['a'] }, '')).toBe('the filtered passages');
  });
});

describe('the results of a search, and the note before anything is chosen', () => {
  const none = { spec: null, region: null, only: undefined, must: null };
  const ids = ['chk_2', 'chk_1', 'chk_9'];

  it('the results of every kind of search are the selection', () => {
    const specs = [
      text,
      { kind: 'arithmetic' as const, terms: [{ text: 'king', weight: 1 }] },
      { kind: 'axis' as const, negative: 'cold', positive: 'warm' },
      { kind: 'both' as const, terms: ['sea', 'fear'] },
      { kind: 'examples' as const, like: ['chk_1'] },
      { kind: 'contrast' as const, target: ['src_1'] },
      { kind: 'surprise' as const, scope: 'book' as const },
      { kind: 'bridge' as const },
    ];
    for (const spec of specs) {
      const sel = { ...none, spec, resultIds: ids };
      expect(keywordSelection(sel)).toEqual({ chunk_ids: ids });
      expect(isSearchResults(sel)).toBe(true);
      expect(selectionLabel(sel, '')).toBe('these search results');
    }
  });

  it('a group, a region and the filters come before the results', () => {
    const sel = { ...none, spec: text, resultIds: ids };
    expect(keywordSelection({ ...sel, groupId: 'g' })).toEqual({ group_id: 'g' });
    expect(keywordSelection({ ...sel, spec: regionSpec, region })).toEqual({
      region: { level: 'fine', region: 4 },
    });
    expect(keywordSelection({ ...sel, only: ['a'] })).toEqual({ only_sources: ['a'] });
    expect(keywordSelection({ ...sel, must: { text: 'x', mode: 'word' } })).toEqual({
      must_contain: { text: 'x', mode: 'word' },
    });
    for (const other of [
      { ...sel, groupId: 'g' },
      { ...sel, spec: regionSpec, region },
      { ...sel, only: ['a'] },
    ])
      expect(isSearchResults(other)).toBe(false);
  });

  it('a search with no results, or still loading, asks nothing', () => {
    expect(keywordSelection({ ...none, spec: text, resultIds: [] })).toBeNull();
    expect(keywordSelection({ ...none, spec: text })).toBeNull();
    expect(keywordSelection({ ...none, resultIds: ids })).toBeNull(); // the results of no query on screen
  });

  it('the note shows only while nothing is searched, selected, filtered or open', () => {
    expect(NO_SELECTION_NOTE).toBe(
      'Search, select a region, filter, or open a group to see its distinctive words.',
    );
    expect(showWordsNote(none)).toBe(true);
    expect(showWordsNote({ ...none, spec: text })).toBe(false);
    expect(showWordsNote({ ...none, spec: text, resultIds: ids })).toBe(false);
    expect(showWordsNote({ ...none, groupId: 'g' })).toBe(false);
    expect(showWordsNote({ ...none, only: ['a'] })).toBe(false);
    expect(showWordsNote({ ...none, must: { text: 'x', mode: 'word' } })).toBe(false);
  });
});

describe('Bridges queries (D5)', () => {
  it('a bridge spec names its level and, optionally, the two regions', () => {
    expect(bridgeSpec()).toEqual({ kind: 'bridge', level: 'fine' });
    expect(bridgeSpec('coarse', [1, 2], ['sea', 'city'])).toEqual({
      kind: 'bridge',
      level: 'coarse',
      between: [1, 2],
      labels: ['sea', 'city'],
    });
    expect(bridgeSpec('fine', null, ['a', 'b'])).toEqual({ kind: 'bridge', level: 'fine' });
  });

  it('is valid with no pair or two different regions, and the display matches the engine', () => {
    expect(validate(bridgeSpec())).toBe('');
    expect(validate(bridgeSpec('fine', [1, 2]))).toBe('');
    expect(validate(bridgeSpec('fine', [1, 1]))).not.toBe('');
    expect(validate(bridgeSpec('fine', [-1, 2]))).not.toBe('');
    expect(display(bridgeSpec())).toBe('bridges between regions');
    expect(display(bridgeSpec('fine', [3, 5]))).toBe('bridges between region 3 and region 5');
    expect(display(bridgeSpec('fine', [3, 5], ['sea', 'city']))).toBe(
      'bridges between sea and city',
    );
    expect(kindLabel('bridge')).toBe('Bridges');
  });

  it('a card says which two regions a passage sits between', () => {
    const name = (id: number) => `region-${id}`;
    const hit = {
      bridge: { regions: [1, 2] as [number, number], shares: [0.53, 0.4] as [number, number] },
    };
    expect(bridgeText(hit, bridgeSpec(), name)).toBe('between region-1 (53%) and region-2 (40%)');
    expect(bridgeText(hit, { kind: 'text', text: 'x' }, name)).toBe('');
    expect(bridgeText({}, bridgeSpec(), name)).toBe('');
  });
});
