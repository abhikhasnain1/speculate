// @vitest-environment node
// F53 (a/an and singular/plural around a swap) and F54 (the change count counts changed words, not clicks).
// The A_AN and PLURAL tables are the same as engine/tests/v2/test_grammar.py: the engine and the renderer carry the same
// rules, so change them together.
import { describe, expect, it } from 'vitest';
import { directMockApi } from '../../contract/helpers';
import { unwrap } from '../../../src/api/client';
import { changedWordCount } from '../../../src/lib/changedWords';
import {
  articleFix,
  articleFor,
  isPlural,
  lastWord,
  leadLength,
  sameNumber,
  takesAn,
} from '../../../src/lib/grammar';

const A_AN: [string, boolean][] = [
  ['apple', true],
  ['craft', false],
  ['earth', true],
  ['year', false],
  ['hour', true],
  ['honest', true],
  ['house', false],
  ['university', false],
  ['unicorn', false],
  ['uninformed', true],
  ['umbrella', true],
  ['one', false],
  ['onerous', true],
  ['once', false],
  ['European', false],
  ['FBI', true],
  ['UN', false],
  ['MP', true],
  ['owl', true],
  ['Ocean', true],
  ['\u201cstorm\u201d', false],
  ['x-ray', true],
  ['user', false],
];
const PLURAL: [string, boolean][] = [
  ['notes', true],
  ['note', false],
  ['housewives', true],
  ['housewife', false],
  ['glass', false],
  ['grass', false],
  ['bus', false],
  ['gas', false],
  ['news', false],
  ['series', false],
  ['men', true],
  ['children', true],
  ['child', false],
  ['ideas', true],
  ['photos', true],
  ['chaos', false],
  ['is', false],
  ['us', false],
  ['Years', true],
  ['year', false],
  ['virus', false],
  ['analysis', false],
  ['rocks', true],
];

describe('a or an', () => {
  it.each(A_AN)('%s: an is %s', (word, an) => expect(takesAn(word)).toBe(an));

  it('keeps the capitals of the article it replaces', () => {
    expect(articleFor('apple', 'a')).toBe('an');
    expect(articleFor('craft', 'an')).toBe('a');
    expect(articleFor('craft', 'An')).toBe('A');
    expect(articleFor('apple', 'A')).toBe('An');
    expect(articleFor('apple', 'AN')).toBe('AN');
    expect(articleFor('craft', 'AN')).toBe('A');
  });

  it('looks only at the word right before', () => {
    const text = 'She ate an apple, a pear and  an  owl.';
    expect(articleFix(text, text.indexOf('apple'), 'craft')).toEqual({
      start: 8,
      end: 10,
      article: 'a',
    });
    expect(articleFix(text, text.indexOf('apple'), 'orange')).toBeNull();
    const pear = text.indexOf('a pear');
    expect(articleFix(text, text.indexOf('pear'), 'olive')).toEqual({
      start: pear,
      end: pear + 1,
      article: 'an',
    });
    expect(articleFix('banana split', 7, 'apple')).toBeNull(); // "a" inside a word is not an article
    expect(articleFix('an apple', 0, 'x')).toBeNull();
  });
});

describe('singular and plural', () => {
  it.each(PLURAL)('%s: plural is %s', (word, plural) => expect(isPlural(word)).toBe(plural));

  it('prefers the number of the original, but never leaves nothing', () => {
    const forms = ['dome', 'domes', 'ship', 'ships'].map((form) => ({ form }));
    expect(sameNumber(forms, 'notes', 'NOUN').map((f) => f.form)).toEqual(['domes', 'ships']);
    expect(sameNumber(forms, 'note', 'NOUN').map((f) => f.form)).toEqual(['dome', 'ship']);
    const singular = [{ form: 'dome' }, { form: 'ship' }];
    expect(sameNumber(singular, 'notes', 'NOUN')).toEqual(singular);
    expect(sameNumber(forms, 'notes', 'VERB')).toEqual(forms);
  });
});

describe('words of a change', () => {
  it('the last word is the one the swap is about', () => {
    expect(lastWord('craft')).toBe('craft');
    expect(lastWord('an apple')).toBe('apple');
    expect(leadLength('an apple')).toBe(3);
    expect(leadLength('apple')).toBe(0);
  });
});

describe('changed words', () => {
  it('counts words that differ, not steps', () => {
    expect(changedWordCount('the grey sea rolled', 'the grey sea rolled')).toBe(0);
    expect(changedWordCount('the grey sea rolled', 'the blue sea rolled')).toBe(1);
    expect(changedWordCount('the grey sea rolled', 'a blue sea rolled')).toBe(2);
    expect(changedWordCount('the grey sea', 'the grey and blue sea')).toBe(2);
    expect(changedWordCount('the grey sea', 'the sea')).toBe(1);
    expect(changedWordCount('the sea.', 'the sea!')).toBe(0);
  });
});

describe('swaps through the mock engine', () => {
  const text = 'There was an orchard here, an old one.';
  async function setup() {
    const { api } = directMockApi();
    const t = unwrap(await api.createText({ title: 'Owl', text })).text;
    const v = unwrap(await api.createVariant(t.id, {})).variant;
    const owl = unwrap(await api.tagVariant(v.id)).tokens.find((k) => k.text === 'orchard')!;
    return { api, t, v, owl };
  }

  it('fixes the article in the same change, and one Undo takes both back', async () => {
    const { api, v, owl } = await setup();
    const group_id = 'grp_mock_rain';
    const r = unwrap(
      await api.cycleVariant(v.id, {
        expected_revision: 0,
        char_start: owl.char_start,
        char_end: owl.char_end,
        group_id,
        direction: 'next',
      }),
    );
    const word = r.candidate.form;
    const article = takesAn(word) ? 'an' : 'a';
    expect(r.variant.current_text).toBe(`There was ${article} ${word} here, an old one.`);
    if (article === 'a') {
      expect(r.change.before).toBe('an orchard');
      expect(r.change.after).toBe(`a ${word}`);
      const mark = r.variant.marks[0]!;
      expect([mark.original, mark.current]).toEqual(['orchard', word]);
      expect(r.variant.current_text.slice(mark.start, mark.end)).toBe(word);
    }
    const undone = unwrap(await api.undoVariant(v.id));
    expect(undone.variant.current_text).toBe(text);
  });

  it('cycling on keeps every article right, and the last stop restores the original', async () => {
    const { api, v, owl } = await setup();
    let span: [number, number] = [owl.char_start, owl.char_end];
    let revision = 0;
    for (let i = 0; i < 40; i++) {
      const r = unwrap(
        await api.cycleVariant(v.id, {
          expected_revision: revision,
          char_start: span[0],
          char_end: span[1],
          group_id: 'grp_mock_rain',
          direction: 'next',
        }),
      );
      revision = r.revision;
      const mark = r.variant.marks[0];
      const word = mark ? mark.current : 'orchard';
      const start = mark ? mark.start : text.indexOf('orchard');
      span = [start, start + word.length];
      expect(r.variant.current_text).toBe(
        `There was ${takesAn(word) ? 'an' : 'a'} ${word} here, an old one.`,
      );
      if (r.change.kind === 'revert') {
        expect(r.variant.current_text).toBe(text);
        return;
      }
    }
    throw new Error('the cycle never came back to the original');
  });

  it('counts changed words: five clicks on one word are one change', async () => {
    const { api, v, owl } = await setup();
    expect(v.change_count).toBe(0);
    let span: [number, number] = [owl.char_start, owl.char_end];
    let revision = 0;
    for (let i = 0; i < 4; i++) {
      const r = unwrap(
        await api.cycleVariant(v.id, {
          expected_revision: revision,
          char_start: span[0],
          char_end: span[1],
          group_id: 'grp_mock_rain',
          direction: 'next',
        }),
      );
      revision = r.revision;
      const mark = r.variant.marks[0]!;
      span = [mark.start, mark.end];
      // the word, and the article when that changed too
      expect(r.variant.change_count).toBeLessThanOrEqual(2);
      expect(r.variant.change_count).toBeGreaterThanOrEqual(1);
    }
    const first = r0(await api.getVariant(v.id));
    expect(first.change_count).toBe(changedWordCount(text, first.current_text));
  });
});

function r0<T>(r: { ok: true; data: { variant: T } } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error('failed');
  return r.data.variant;
}
