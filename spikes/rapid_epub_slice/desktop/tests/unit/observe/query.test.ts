import { describe, expect, it } from 'vitest';
import {
  analyze,
  arithmeticSpec,
  axisSpec,
  display,
  editState,
  highlightSegments,
  looksArithmetic,
  parseAny,
  queryWords,
  signature,
  termsToText,
  textSpec,
  validate,
} from '../../../src/features/observe/lib/query';

// Ported from godot/speculate/tests/observe/test_observe_query.gd.
describe('text', () => {
  it('a phrase is a text query', () => {
    const a = analyze('fog city');
    expect(a.ok && a.kind === 'text').toBe(true);
    expect(a.spec).toEqual({ kind: 'text', text: 'fog city' });
  });
  it('a hyphen inside a word is not a minus', () => {
    expect(analyze('well-known harbour').kind).toBe('text');
  });
  it('a stray plus is not a valid expression', () => {
    const a = analyze('C++');
    expect(a.kind === 'text' || !a.ok).toBe(true);
  });
  it('empty text is refused', () => {
    expect(analyze('   ').ok).toBe(false);
  });
});

describe('arithmetic detection', () => {
  it('a + b - c is detected as arithmetic with signs', () => {
    const a = analyze('sea + storm - calm');
    expect(a.ok && a.kind === 'arithmetic' && a.detected).toBe(true);
    expect(a.spec).toEqual({
      kind: 'arithmetic',
      terms: [
        { text: 'sea', weight: 1 },
        { text: 'storm', weight: 1 },
        { text: 'calm', weight: -1 },
      ],
    });
  });
  it('operators without spaces work for +', () => {
    expect(analyze('sea+storm').kind).toBe('arithmetic');
  });
  it('the unicode minus works', () => {
    const a = analyze('sea + storm \u2212 calm');
    expect(a.spec?.kind === 'arithmetic' && a.spec.terms[2]?.weight).toBe(-1);
  });
  it('a leading minus', () => {
    expect(analyze('-calm + sea').spec).toEqual({
      kind: 'arithmetic',
      terms: [
        { text: 'calm', weight: -1 },
        { text: 'sea', weight: 1 },
      ],
    });
  });
  it('weights with * and \u00d7', () => {
    expect(analyze('2*sea + 0.5 \u00d7 storm - calm').spec).toEqual({
      kind: 'arithmetic',
      terms: [
        { text: 'sea', weight: 2 },
        { text: 'storm', weight: 0.5 },
        { text: 'calm', weight: -1 },
      ],
    });
  });
  it('a trailing operator, two operators and more than eight terms are errors', () => {
    expect(analyze('sea + ').ok).toBe(false);
    expect(analyze('sea + + storm').ok).toBe(false);
    expect(analyze('a + b + c + d + e + f + g + h + i').ok).toBe(false);
  });
  it('arithmetic mode accepts a single term', () => {
    const a = analyze('sea', 'arithmetic');
    expect(a.ok && a.kind === 'arithmetic' && !a.detected).toBe(true);
  });
  it('looksArithmetic ignores hyphenated words', () => {
    expect(looksArithmetic('well-known')).toBe(false);
    expect(looksArithmetic('a + b')).toBe(true);
  });
});

describe('axis', () => {
  it('parses the display form with an anchor', () => {
    const ax = parseAny('calm \u2194 violent, about "sea"');
    expect(ax.ok && ax.kind === 'axis').toBe(true);
    expect(ax.spec).toEqual({ kind: 'axis', negative: 'calm', positive: 'violent', anchor: 'sea' });
  });
  it('without an anchor there is no anchor key', () => {
    const ax = parseAny('calm \u2194 violent');
    expect(ax.ok && ax.spec && 'anchor' in ax.spec).toBe(false);
  });
  it('needs both ends', () => {
    expect(parseAny('calm \u2194').ok).toBe(false);
    expect(axisSpec('a', 'b', '').kind).toBe('axis');
  });
});

describe('validation, display and the editor round trip', () => {
  it('refuses a zero weight', () => {
    expect(validate({ kind: 'arithmetic', terms: [{ text: 'a', weight: 0 }] })).toBe(
      "A term's weight cannot be zero.",
    );
  });
  it('displays like the engine', () => {
    expect(display(textSpec('fog city'))).toBe('"fog city"');
    expect(
      display(
        arithmeticSpec([
          { text: 'scifi' },
          { text: 'gorilla' },
          { text: 'Philippines', weight: -1 },
        ]),
      ),
    ).toBe('scifi + gorilla \u2212 Philippines');
    expect(
      display(
        arithmeticSpec([
          { text: 'sea', weight: 2 },
          { text: 'calm', weight: -0.5 },
        ]),
      ),
    ).toBe('2 \u00d7 sea \u2212 0.5 \u00d7 calm');
    expect(display(axisSpec('calm', 'violent', 'sea'))).toBe('calm \u2194 violent, about "sea"');
  });
  it('the edit text parses back', () => {
    const st = editState(arithmeticSpec([{ text: 'sea' }, { text: 'calm', weight: -1 }]));
    expect(st.mode).toBe('arithmetic');
    const back = analyze(st.text, 'arithmetic');
    expect(back.spec?.kind === 'arithmetic' && back.spec.terms.length).toBe(2);
    expect(termsToText(st.terms)).toBe('sea \u2212 calm');
  });
  it('signatures are stable and change with N', () => {
    expect(signature('db', textSpec('a'), 10, false)).toBe(
      signature('db', textSpec('a'), 10, false),
    );
    expect(signature('db', textSpec('a'), 10, false)).not.toBe(
      signature('db', textSpec('a'), 11, false),
    );
  });
});

describe('matching words', () => {
  it('text query words', () => {
    const w = queryWords(textSpec('fog, city'));
    expect(w).toContain('fog');
    expect(w).toContain('city');
  });
  it('only positive arithmetic terms are emphasised', () => {
    const w = queryWords(arithmeticSpec([{ text: 'sea storm' }, { text: 'calm', weight: -1 }]));
    expect(w).toEqual(expect.arrayContaining(['sea', 'storm']));
    expect(w).not.toContain('calm');
  });
  it('whole words (and simple forms) are matched, others are not', () => {
    const segs = highlightSegments('The fog crept over the foggy city [x]', ['fog', 'city']);
    const hits = segs.filter((s) => s.hit).map((s) => s.text);
    expect(hits).toEqual(expect.arrayContaining(['fog', 'city']));
    expect(segs.some((s) => !s.hit && s.text.includes('crept'))).toBe(true);
    expect(segs.map((s) => s.text).join('')).toBe('The fog crept over the foggy city [x]');
  });
  it('matches a plural from a stem', () => {
    expect(
      highlightSegments('storms gather', ['storm']).some((s) => s.hit && s.text === 'storms'),
    ).toBe(true);
  });
});

describe('about and near both read as the anchor', () => {
  it.each([
    'calm <-> violent about "sea"',
    'calm <-> violent, about "sea"',
    'calm <-> violent near sea',
    'calm <-> violent (near "sea")',
  ])('%s', (t) => {
    expect(parseAny(t).spec).toEqual({
      kind: 'axis',
      negative: 'calm',
      positive: 'violent',
      anchor: 'sea',
    });
  });
});
