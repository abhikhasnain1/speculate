// @vitest-environment node
// Theme words (3A): the rules behind the panel (what is typed becomes a theme, how numbers are put in words, what is
// remembered) and the placement of words along the axis strip (rows that never overlap, a few words per stretch).
import { describe, expect, it } from 'vitest';
import type { ThemeWeak, ThemeWordsOut } from '../../../src/api/types';
import { sanitiseExplorer } from '../../../src/features/observe/lib/session';
import {
  DEFAULT_THEME_SESSION,
  EMPTY_DRAFT,
  MAX_PHRASES,
  WORDS_BAND_PX,
  WORD_ROWS,
  axisWordX,
  clearWords,
  draftFromSpec,
  dropText,
  listsFor,
  parsePhrases,
  percentileText,
  phraseAdvice,
  placeAxisWords,
  sameSpec,
  sanitiseThemeSession,
  specFromDraft,
  stabilityText,
  themeTitle,
  usesText,
  weakMessage,
  type AxisWordIn,
  type PlaceOptions,
} from '../../../src/features/observe/lib/themeWords';

describe('what is typed becomes a theme', () => {
  it('splits phrases on lines, trims them and drops repeats in any case', () => {
    expect(parsePhrases('  a ray gun \n\nA RAY GUN\nspace;travel and  starships')).toEqual([
      'a ray gun',
      'space',
      'travel and starships',
    ]);
    expect(parsePhrases('')).toEqual([]);
  });

  it('advises on the number of phrases: one is poor, 8 to 12 is right', () => {
    expect(phraseAdvice(0)).toBe('');
    expect(phraseAdvice(1)).toMatch(/poor anchor/);
    expect(phraseAdvice(5)).toMatch(/8 to 12/);
    expect(phraseAdvice(10)).toBe('');
    expect(phraseAdvice(MAX_PHRASES + 1)).toMatch(/At most/);
  });

  it('builds the engine theme from the draft, and says what is missing', () => {
    expect(specFromDraft(EMPTY_DRAFT).problem).toMatch(/search for/);
    const search = specFromDraft({ ...EMPTY_DRAFT, searchText: '  science   fiction ' });
    expect(search.problem).toBe('');
    expect(search.spec).toEqual({
      phrases: [],
      search: { text: 'science fiction' },
      passage_ids: null,
      contrast: { mode: 'default', phrases: [] },
    });
    const phrases = specFromDraft({ ...EMPTY_DRAFT, anchor: 'phrases', phrasesText: 'a\nb' });
    expect(phrases.spec?.phrases).toEqual(['a', 'b']);
    expect(phrases.spec?.search).toBeNull();
    expect(specFromDraft({ ...EMPTY_DRAFT, anchor: 'phrases' }).problem).toMatch(
      /at least one phrase/,
    );
    const both = specFromDraft({
      ...EMPTY_DRAFT,
      anchor: 'both',
      searchText: 'x',
      phrasesText: 'y',
    });
    expect(both.spec?.phrases).toEqual(['y']);
    expect(both.spec?.search).toEqual({ text: 'x' });
    // a search typed earlier is not sent when the anchor is phrases only, and the other way round
    const only = specFromDraft({
      ...EMPTY_DRAFT,
      anchor: 'phrases',
      searchText: 'x',
      phrasesText: 'y',
    });
    expect(only.spec?.search).toBeNull();
    const onlySearch = specFromDraft({
      ...EMPTY_DRAFT,
      anchor: 'search',
      searchText: 'x',
      phrasesText: 'y',
    });
    expect(onlySearch.spec?.phrases).toEqual([]);
  });

  it('needs contrast phrases when the contrast is the person’s own', () => {
    const d = { ...EMPTY_DRAFT, searchText: 'x', contrast: 'phrases' as const };
    expect(specFromDraft(d).problem).toMatch(/contrast/);
    const ok = specFromDraft({ ...d, contrastText: 'tea\nbread' });
    expect(ok.spec?.contrast).toEqual({ mode: 'phrases', phrases: ['tea', 'bread'] });
    expect(specFromDraft({ ...d, contrast: 'none' }).spec?.contrast).toEqual({
      mode: 'none',
      phrases: [],
    });
  });

  it('turns a saved theme back into a draft and back again', () => {
    const built = specFromDraft({
      ...EMPTY_DRAFT,
      anchor: 'both',
      searchText: 'sea',
      phrasesText: 'wave\nship',
      contrast: 'library',
    }).spec!;
    const draft = draftFromSpec(built, 'Sea');
    expect(draft).toMatchObject({
      name: 'Sea',
      anchor: 'both',
      searchText: 'sea',
      contrast: 'library',
    });
    expect(specFromDraft(draft).spec).toEqual(built);
    expect(sameSpec(built, specFromDraft(draft).spec)).toBe(true);
    expect(sameSpec(built, null)).toBe(false);
    // the engine adds its defaults when it stores a theme: that is still the same theme
    expect(sameSpec(built, { ...built, search: { text: 'sea', top: 200 }, passage_ids: [] })).toBe(
      true,
    );
    expect(sameSpec(built, { ...built, search: { text: 'sea', top: 300 } })).toBe(false);
  });

  it('names a theme by its name, its search or its first phrase', () => {
    expect(themeTitle({ ...EMPTY_DRAFT, name: ' Sea ' })).toBe('Sea');
    expect(themeTitle({ ...EMPTY_DRAFT, searchText: 'science fiction' })).toBe('science fiction');
    expect(themeTitle({ ...EMPTY_DRAFT, anchor: 'phrases', phrasesText: 'a ray gun\nb' })).toBe(
      'a ray gun',
    );
    expect(themeTitle(EMPTY_DRAFT)).toBe('this theme');
    expect(themeTitle({ ...EMPTY_DRAFT, searchText: 'x'.repeat(50) }).length).toBeLessThanOrEqual(
      30,
    );
  });
});

describe('numbers in plain words', () => {
  it('says percentiles as a share of the library, never as 100th', () => {
    expect(percentileText(100)).toBe('top 1 %');
    expect(percentileText(97.4)).toBe('top 3 %');
    expect(percentileText(50)).toBe('top 50 %');
    expect(percentileText(20)).toBe('20th percentile');
  });
  it('counts uses and passages with the right plural', () => {
    const w = {
      word: 'x',
      uses: 1,
      passages: 1,
      percentile: 1,
      score: 0,
      name: false,
      once: true,
      steady: null,
    };
    expect(usesText(w)).toBe('1 use in 1 passage');
    expect(usesText({ ...w, uses: 1204, passages: 7 })).toBe('1,204 uses in 7 passages');
  });
  it('words the stability mark with its number', () => {
    const s = { label: 'steady' as const, agreement: 0.31, shared: 24, draws: 80, note: 'n' };
    expect(stabilityText(s)).toMatch(/Steady.*about 24 of the top 50/);
    expect(stabilityText({ ...s, label: 'wobbly', agreement: null, shared: null })).toMatch(
      /^Wobbly/,
    );
  });
  it('does not say the one-phrase reason twice in the line the panel shows', () => {
    // The panel shows the stability text and the engine's note side by side; the note already gives the reason.
    const note =
      'One phrase cannot be re-sampled, and a single phrase is a poor anchor: add more phrases or use the top passages of a search.';
    const one = { label: 'wobbly' as const, agreement: null, shared: null, draws: 0, note };
    const line = `${stabilityText(one)} ${one.note}`;
    expect(line.match(/re-sampled/g)).toHaveLength(1);
  });
  it('writes drops with a sign', () => {
    expect(dropText(0.0123)).toBe('+0.012');
    expect(dropText(-0.004)).toBe('−0.004');
  });
});

describe('lists and weak matches', () => {
  const list = (words: string[]) => ({
    available: true,
    words: words.map((w) => ({
      word: w,
      uses: 1,
      passages: 1,
      percentile: 50,
      score: 1,
      name: false,
      once: false,
      steady: null,
    })),
  });
  const out = (best: boolean): ThemeWordsOut =>
    ({
      lists: { sounds_like: list(['a']), used_where: list(['b']), stands_out: list(['c']) },
      best_in_book: best ? list(['d']) : null,
    }) as unknown as ThemeWordsOut;
  it('leads with the book’s own words when a book is chosen', () => {
    expect(listsFor(out(false)).map((l) => l.key)).toEqual([
      'sounds_like',
      'used_where',
      'stands_out',
    ]);
    expect(listsFor(out(true)).map((l) => l.key)).toEqual([
      'best',
      'sounds_like',
      'used_where',
      'stands_out',
    ]);
  });
  it('keeps the reason a list is unavailable', () => {
    const o = out(false);
    o.lists.sounds_like = { available: false, words: [], reason: 'not yet' };
    expect(listsFor(o)[0]).toMatchObject({ available: false, reason: 'not yet' });
  });
  const weak: ThemeWeak = {
    strength: 0.09,
    middle: 0.09,
    strong: 0.13,
    relative: 0.02,
    rank: 40,
    of: 83,
    weak: true,
    reason: 'This book has little of the theme.',
  };
  it('says nothing much is there for a weak book, and nothing at all otherwise', () => {
    const m = weakMessage(weak, 'cyberpunk', 'Omnilingual');
    expect(m).toMatch(/^Nothing much in Omnilingual reads as cyberpunk\./);
    expect(m).toMatch(/rank 40 of 83/);
    expect(weakMessage({ ...weak, weak: false }, 'x', null)).toBe('');
    expect(weakMessage(null, 'x', null)).toBe('');
  });
  it('points out only words clearly above the noise, never names, at most five', () => {
    const w = (word: string, clear: boolean, name = false) => ({
      word,
      drop: 0.01,
      count: 1,
      spans: [[0, 1]] as [number, number][],
      name,
      clear,
    });
    const words = [
      w('a', true),
      w('b', false),
      w('c', true, true),
      ...'defgh'.split('').map((x) => w(x, true)),
    ];
    expect(clearWords(words).map((x) => x.word)).toEqual(['a', 'd', 'e', 'f', 'g']);
    expect(clearWords(words, 2)).toHaveLength(2);
  });
});

describe('what is remembered with the explorer', () => {
  it('checks every field of a remembered session', () => {
    expect(sanitiseThemeSession(null)).toEqual(DEFAULT_THEME_SESSION);
    expect(sanitiseThemeSession('x')).toEqual(DEFAULT_THEME_SESSION);
    const s = sanitiseThemeSession({
      panel: 'themes',
      draft: {
        name: 'Sea',
        anchor: 'nope',
        phrasesText: 5,
        searchText: 'sea',
        contrast: 'library',
        contrastText: '',
      },
      applied: { phrases: ['a', 7], search: { text: 'sea' }, contrast: { mode: 'x' } },
      appliedName: 'Sea',
      savedId: 'thm_1',
      scope: 'src_1',
      includeOnce: true,
      hideNames: 'yes',
      list: 'stands_out',
      axisWords: true,
    });
    expect(s).toMatchObject({
      panel: 'themes',
      scope: 'src_1',
      includeOnce: true,
      hideNames: false,
      list: 'stands_out',
      axisWords: true,
    });
    expect(s.draft).toMatchObject({
      name: 'Sea',
      anchor: 'search',
      phrasesText: '',
      searchText: 'sea',
      contrast: 'library',
    });
    expect(s.applied).toEqual({
      phrases: ['a'],
      search: { text: 'sea' },
      passage_ids: null,
      contrast: { mode: 'default', phrases: [] },
    });
    expect(
      sanitiseThemeSession({ applied: { phrases: [] }, list: 'bogus', panel: 'other' }),
    ).toMatchObject({ applied: null, list: 'sounds_like', panel: 'passages' });
  });
  it('lives in the explorer session, which falls back to the default panel', () => {
    expect(sanitiseExplorer({})?.themes).toEqual(DEFAULT_THEME_SESSION);
    expect(sanitiseExplorer({ themes: { panel: 'themes' } })?.themes.panel).toBe('themes');
  });
});

describe('words along the axis strip', () => {
  const opts = (over: Partial<PlaceOptions> = {}): PlaceOptions => ({
    lo: 0,
    hi: 1,
    strip: { lo: -1, hi: 1 },
    xOfScore: (v) => 20 + ((v + 1) / 2) * 800,
    minX: 20,
    maxX: 820,
    rows: WORD_ROWS,
    perRegion: 3,
    regionPx: 150,
    gap: 6,
    ...over,
  });
  const word = (w: string, value: number, uses = 10): AxisWordIn => ({ word: w, value, uses });

  it('maps the engine’s span of words onto the span of the passages’ scores', () => {
    const o = opts();
    expect(axisWordX(0, o)).toBe(20);
    expect(axisWordX(1, o)).toBe(820);
    expect(axisWordX(0.5, o)).toBe(420);
    expect(axisWordX(-4, o)).toBe(20);
    expect(axisWordX(9, o)).toBe(820);
  });

  it('puts words along the line in the order of their score', () => {
    const { placed } = placeAxisWords([word('c', 0.9), word('a', 0.1), word('b', 0.5)], opts());
    expect(placed.map((p) => p.word)).toEqual(['a', 'b', 'c']);
    expect(placed.every((p) => p.x >= 20 && p.x <= 820)).toBe(true);
  });

  it('never lets two labels in one row overlap, moving a crowded word to the next row', () => {
    const crowded = Array.from({ length: 12 }, (_, i) =>
      word(`word${String.fromCharCode(97 + i)}`, 0.5 + i * 0.002, 100 - i),
    );
    const { placed, hidden } = placeAxisWords(crowded, opts({ perRegion: 12 }));
    expect(placed.length + hidden).toBe(12);
    for (const a of placed)
      for (const b of placed)
        if (a !== b && a.row === b.row)
          expect(a.x + a.w / 2 + 6 <= b.x - b.w / 2 || b.x + b.w / 2 + 6 <= a.x - a.w / 2).toBe(
            true,
          );
    expect(Math.max(...placed.map((p) => p.row))).toBeLessThan(WORD_ROWS);
    expect(placed.some((p) => p.row > 0)).toBe(true);
  });

  it('leaves out what does not fit rather than drawing over it, and counts it', () => {
    const many = Array.from({ length: 40 }, (_, i) => word(`longerword${i}`, 0.5, 50 - i));
    const { placed, hidden } = placeAxisWords(many, opts({ perRegion: 40 }));
    expect(placed.length).toBeLessThanOrEqual(WORD_ROWS * 4);
    expect(hidden).toBe(40 - placed.length);
    expect(hidden).toBeGreaterThan(0);
  });

  it('keeps the most-used words of each stretch of the line', () => {
    const inRegion = [
      word('rare', 0.5, 1),
      word('mid', 0.502, 5),
      word('common', 0.504, 50),
      word('often', 0.506, 20),
      word('also', 0.508, 9),
    ];
    const { placed } = placeAxisWords(inRegion, opts({ perRegion: 2 }));
    expect(placed.map((p) => p.word).sort()).toEqual(['common', 'often']);
  });

  it('draws only what is in view when the strip is zoomed, and a word once', () => {
    const o = opts({ xOfScore: (v) => 20 + ((v + 1) / 2) * 8000 });
    const { placed } = placeAxisWords([word('near', 0.0), word('far', 1), word('near', 0.0)], o);
    expect(placed.map((p) => p.word)).toEqual(['near']);
  });

  it('keeps a label at the edge inside the drawn range', () => {
    const { placed } = placeAxisWords([word('edgeword', 0.0), word('farend', 1.0)], opts());
    for (const p of placed) {
      expect(p.x - p.w / 2).toBeGreaterThanOrEqual(20 - 1e-9);
      expect(p.x + p.w / 2).toBeLessThanOrEqual(820 + 1e-9);
    }
    expect(placed.find((p) => p.word === 'edgeword')!.at).toBe(20);
  });

  it('reserves a band tall enough for its rows', () => {
    expect(WORDS_BAND_PX).toBeGreaterThanOrEqual(WORD_ROWS * 18);
  });
});
