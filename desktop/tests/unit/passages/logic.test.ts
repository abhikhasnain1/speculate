import { describe, expect, it } from 'vitest';
import type { Exclusions, PassageCause, PassageGap, PassageSection } from '../../../src/api/types';
import {
  EMPTY_EXCLUSIONS,
  clearMarker,
  describeCounts,
  includeCause,
  includeLabel,
  isEmptyExclusions,
  itemAtOrAfter,
  leaveOutPassage,
  primaryCauses,
  sameExclusions,
  sectionTick,
  setEnd,
  setStart,
  sizeChoices,
  sizeValue,
  stepIndex,
  toggleSection,
} from '../../../src/features/passages/logic';

const section = (over: Partial<PassageSection> = {}): PassageSection => ({
  index: 0,
  label: 'Chapter one',
  kind: 'chapter',
  start: 100,
  end: 400,
  words: 50,
  paragraphs: 3,
  passages: 3,
  state: 'in',
  suggested: null,
  put_back: false,
  ...over,
});
const cause = (over: Partial<PassageCause>): PassageCause => ({
  kind: 'suggestion',
  reason: 'Looks like a copyright page.',
  start: 0,
  end: 80,
  code: 'section_front',
  scope: 'section',
  label: 'Copyright',
  ...over,
});

describe('markers', () => {
  it('start and end are text positions, set and cleared one at a time', () => {
    let e = setStart(EMPTY_EXCLUSIONS, { start: 120, end: 300 });
    e = setEnd(e, { start: 900, end: 1000 });
    expect(e.start).toEqual({ start: 120, end: 300 });
    expect(e.end).toEqual({ start: 900, end: 1000 });
    e = clearMarker(e, 'start');
    expect(e.start).toBeNull();
    expect(e.end).not.toBeNull();
    expect(EMPTY_EXCLUSIONS.start).toBeNull(); // nothing is changed in place
  });
});

describe('single passages', () => {
  it('are left out by the text they cover, once', () => {
    let e = leaveOutPassage(EMPTY_EXCLUSIONS, { start: 10, end: 60 });
    e = leaveOutPassage(e, { start: 10, end: 60 });
    e = leaveOutPassage(e, { start: 5, end: 9 });
    expect(e.passages).toEqual([
      { start: 5, end: 9, include: false },
      { start: 10, end: 60, include: false },
    ]);
  });
});

describe('section ticks', () => {
  it('unticking a normal section leaves it out, and ticking it again forgets the choice', () => {
    const s = section();
    const off = toggleSection(EMPTY_EXCLUSIONS, s);
    expect(off.sections).toEqual([{ start: 100, end: 400, include: false }]);
    const on = toggleSection(off, section({ state: 'out' }));
    expect(on.sections).toEqual([]);
  });

  it('a suggestion starts unticked, and ticking it back is remembered as putting it back', () => {
    const s = section({
      state: 'out',
      suggested: { code: 'section_front', reason: 'Looks like a copyright page.' },
    });
    expect(sectionTick(EMPTY_EXCLUSIONS, s)).toEqual({ checked: false, indeterminate: false });
    const back = toggleSection(EMPTY_EXCLUSIONS, s);
    expect(back.sections).toEqual([{ start: 100, end: 400, include: true }]);
    // unticking it again goes back to the suggestion, not to a choice of its own
    const again = toggleSection(
      back,
      section({ state: 'in', suggested: s.suggested, put_back: true }),
    );
    expect(again.sections).toEqual([]);
  });

  it('a section left out by a marker cannot be ticked, and says why', () => {
    const tick = sectionTick(EMPTY_EXCLUSIONS, section({ state: 'out' }));
    expect(tick.disabledReason).toMatch(/marker/);
    expect(toggleSection(EMPTY_EXCLUSIONS, section({ state: 'out' }))).toEqual(EMPTY_EXCLUSIONS);
  });

  it('a section that is partly left out shows as mixed and a click leaves all of it out', () => {
    const s = section({ state: 'partly' });
    expect(sectionTick(EMPTY_EXCLUSIONS, s)).toMatchObject({ checked: false, indeterminate: true });
    expect(toggleSection(EMPTY_EXCLUSIONS, s).sections[0]).toMatchObject({ include: false });
  });
});

describe('putting back what a cause left out', () => {
  const draft: Exclusions = {
    start: { start: 500, end: 600 },
    end: { start: 900, end: 950 },
    sections: [{ start: 100, end: 400, include: false }],
    passages: [{ start: 620, end: 700, include: false }],
  };
  it('clears a marker', () => {
    expect(includeCause(draft, cause({ kind: 'start' })).start).toBeNull();
    expect(includeCause(draft, cause({ kind: 'end' })).end).toBeNull();
  });
  it('undoes your own choice for the section or the passage', () => {
    expect(includeCause(draft, cause({ kind: 'section', start: 100, end: 400 })).sections).toEqual(
      [],
    );
    expect(includeCause(draft, cause({ kind: 'passage', start: 640, end: 660 })).passages).toEqual(
      [],
    );
  });
  it('ticks a suggestion back on', () => {
    const e = includeCause(EMPTY_EXCLUSIONS, cause({ start: 0, end: 80 }));
    expect(e.sections).toEqual([{ start: 0, end: 80, include: true }]);
    const p = includeCause(
      EMPTY_EXCLUSIONS,
      cause({ scope: 'passage', start: 20, end: 30, code: 'too_short' }),
    );
    expect(p.passages).toEqual([{ start: 20, end: 30, include: true }]);
  });
  it('names the button for what it does', () => {
    expect(includeLabel(cause({ kind: 'start' }))).toBe('Remove marker');
    expect(includeLabel(cause({}))).toBe('Include again');
  });
});

describe('what a left-out stretch is shown with', () => {
  const gap = (causes: PassageCause[]): PassageGap => ({
    kind: 'gap',
    start: 0,
    end: 200,
    words: 30,
    excerpt: 'x',
    causes,
  });
  it('the causes that cover all of it decide, markers first', () => {
    const g = gap([
      cause({ kind: 'suggestion', start: 10, end: 40 }),
      cause({ kind: 'section', start: 0, end: 200 }),
      cause({ kind: 'start', start: 0, end: 200 }),
    ]);
    expect(primaryCauses(g).map((c) => c.kind)).toEqual(['start', 'section']);
  });
  it('with no single cause covering it, every cause is shown', () => {
    const g = gap([cause({ start: 0, end: 90 }), cause({ start: 100, end: 200, kind: 'passage' })]);
    expect(primaryCauses(g).map((c) => c.kind)).toEqual(['passage', 'suggestion']);
  });
});

describe('comparing drafts', () => {
  it('fingerprints and probes do not matter, order does not matter', () => {
    const a: Exclusions = {
      ...EMPTY_EXCLUSIONS,
      start: { start: 1, end: 5, hash: 'abc', probe: 'x' },
      passages: [
        { start: 1, end: 2, include: false, hash: 'h' },
        { start: 3, end: 4, include: false },
      ],
    };
    const b: Exclusions = {
      ...EMPTY_EXCLUSIONS,
      start: { start: 1, end: 5 },
      passages: [
        { start: 3, end: 4, include: false },
        { start: 1, end: 2, include: false },
      ],
    };
    expect(sameExclusions(a, b)).toBe(true);
    expect(sameExclusions(a, EMPTY_EXCLUSIONS)).toBe(false);
    expect(isEmptyExclusions(EMPTY_EXCLUSIONS)).toBe(true);
    expect(isEmptyExclusions(a)).toBe(false);
  });
});

describe('passage sizes', () => {
  it('offer a paragraph and 2, 3 or 5 sentences, and any other size already in use', () => {
    expect(sizeChoices({ mode: 'paragraph' }).map((c) => c.label)).toEqual([
      'Paragraph',
      '2 sentences',
      '3 sentences',
      '5 sentences',
    ]);
    expect(sizeChoices({ mode: 'sentences', size: 4 }).map((c) => c.value)).toEqual([
      'p',
      's2',
      's3',
      's5',
      's4',
    ]);
    expect(sizeChoices({ mode: 'sentences', size: 1 }).at(-1)?.label).toBe('1 sentence');
    expect(sizeValue({ mode: 'paragraph' })).toBe('p');
    expect(sizeValue({ mode: 'sentences', size: 3 })).toBe('s3');
  });
});

describe('counting and moving', () => {
  it('says passages, words, what is left out and what looks odd', () => {
    expect(
      describeCounts({
        passage_count: 412,
        passage_words: 38210,
        flagged: 5,
        items: [{ kind: 'gap' }, { kind: 'gap' }] as never,
      }),
    ).toBe('412 passages · 38,210 words · 2 left out · 5 look odd or short');
    expect(describeCounts({ passage_count: 1, passage_words: 1, flagged: 0, items: [] })).toBe(
      '1 passage · 1 word',
    );
  });
  it('finds the item at a place in the text, and steps without leaving the list', () => {
    const items = [
      { kind: 'passage', start: 0, end: 50 },
      { kind: 'gap', start: 50, end: 90 },
      { kind: 'passage', start: 90, end: 200 },
    ] as never[];
    expect(itemAtOrAfter(items, 0)).toBe(0);
    expect(itemAtOrAfter(items, 50)).toBe(1);
    expect(itemAtOrAfter(items, 120)).toBe(2);
    expect(itemAtOrAfter(items, 9999)).toBe(2);
    expect(stepIndex(0, -1, 3)).toBe(0);
    expect(stepIndex(2, 1, 3)).toBe(2);
    expect(stepIndex(1, 1, 3)).toBe(2);
    expect(stepIndex(0, 1, 0)).toBe(-1);
  });
});
