import type {
  ContrastMode,
  LeaveOneOutWord,
  ThemeSpec,
  ThemeStability,
  ThemeWeak,
  ThemeWordItem,
  ThemeWordsOut,
} from '../../../api/types';

/**
 * Theme words (R11 package 3A): the pure rules behind the panel, so they can be tested without a browser.
 * A theme is "like this, not that": an anchor (typed phrases and/or the library's top passages for a search) and a
 * contrast. The engine does the scoring (engine/wisp_slice/v2/themes.py); this file turns what the person typed into a
 * theme, words the engine's numbers plainly, and places words along the axis strip.
 */

export type AnchorKind = 'search' | 'phrases' | 'both';
export const ANCHOR_KINDS: readonly AnchorKind[] = ['search', 'phrases', 'both'];
export const CONTRAST_MODES: readonly ContrastMode[] = ['default', 'phrases', 'library', 'none'];

export type WordListKey = 'best' | 'sounds_like' | 'used_where' | 'stands_out';
export const WORD_LISTS: readonly WordListKey[] = [
  'best',
  'sounds_like',
  'used_where',
  'stands_out',
];

/** The three routes, in plain words. Each answers a different question, so they are shown as different things. */
export const LIST_TITLES: Record<WordListKey, string> = {
  best: 'Most in this book',
  sounds_like: 'Sounds like the theme',
  used_where: 'Used where the theme is',
  stands_out: 'Stands out in the top passages',
};
/** The short names on the tabs; each list's full name heads it. */
export const LIST_TABS: Record<WordListKey, string> = {
  best: 'In this book',
  sounds_like: 'Sounds like',
  used_where: 'Used where',
  stands_out: 'Stands out',
};
export const LIST_NOTES: Record<WordListKey, string> = {
  best: 'Words this book uses that both sound like the theme and sit in its on-theme passages.',
  sounds_like:
    'Words whose meaning is close to the theme, whatever the book is about. The only list that finds words used once.',
  used_where:
    "Words that turn up in the passages closest to the theme. Each book's own average is set aside, so a book's words are its own.",
  stands_out:
    'Words the theme’s top passages use more than the rest of the library: the plain topic words and a book’s own coinages.',
};

export const CONTRAST_LABELS: Record<ContrastMode, string> = {
  default: 'Plain everyday writing',
  phrases: 'My own phrases',
  library: 'The library’s average',
  none: 'Nothing',
};
export const CONTRAST_NOTES: Record<ContrastMode, string> = {
  default:
    'Realist, everyday and pastoral writing. Scores are closeness to the theme minus closeness to this.',
  phrases: 'Describe what the theme is not, one phrase per line.',
  library:
    'The average passage of this database. A poor choice when the whole library is one genre: it would count the genre against the theme.',
  none: 'No contrast: raw closeness. Words that are close to everything (abstract or archaic words) will rise to the top.',
};

/** What the person is editing. */
export interface ThemeDraft {
  name: string;
  anchor: AnchorKind;
  phrasesText: string;
  searchText: string;
  contrast: ContrastMode;
  contrastText: string;
}

export const EMPTY_DRAFT: ThemeDraft = {
  name: '',
  anchor: 'search',
  phrasesText: '',
  searchText: '',
  contrast: 'default',
  contrastText: '',
};

/** One phrase per line (a semicolon also splits), trimmed, duplicates (any case) dropped. */
export function parsePhrases(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[\n;]+/)) {
    const p = raw.replace(/\s+/g, ' ').trim();
    if (p && !out.some((x) => x.toLowerCase() === p.toLowerCase())) out.push(p);
  }
  return out;
}

export const MAX_PHRASES = 40;
export const RECOMMENDED: readonly [number, number] = [8, 12];

/** What to say about the number of phrases typed: nothing when it is a good number. */
export function phraseAdvice(n: number): string {
  if (n === 0) return '';
  if (n === 1)
    return 'One phrase is a poor anchor: it finds words that look like it as much as words that mean it. Add more, or use the top passages of a search.';
  if (n < RECOMMENDED[0])
    return `${n} phrases. About ${RECOMMENDED[0]} to ${RECOMMENDED[1]}, worded differently, give a steadier list.`;
  if (n > MAX_PHRASES) return `At most ${MAX_PHRASES} phrases.`;
  return '';
}

export interface BuiltSpec {
  spec: Partial<ThemeSpec> | null;
  /** Why the theme cannot be searched for yet, or ''. */
  problem: string;
}

/** The theme the engine is asked about, from what is typed. */
export function specFromDraft(d: ThemeDraft): BuiltSpec {
  const phrases = d.anchor === 'search' ? [] : parsePhrases(d.phrasesText);
  const search = d.anchor === 'phrases' ? '' : d.searchText.replace(/\s+/g, ' ').trim();
  if (d.anchor !== 'phrases' && !search && phrases.length === 0)
    return { spec: null, problem: 'Type what to search for, or choose My phrases.' };
  if (d.anchor !== 'search' && phrases.length === 0 && !search)
    return { spec: null, problem: 'Type at least one phrase.' };
  if (phrases.length > MAX_PHRASES)
    return { spec: null, problem: `At most ${MAX_PHRASES} phrases.` };
  const contrastPhrases = d.contrast === 'phrases' ? parsePhrases(d.contrastText) : [];
  if (d.contrast === 'phrases' && contrastPhrases.length === 0)
    return { spec: null, problem: 'Type the contrast phrases, or choose another contrast.' };
  return {
    spec: {
      phrases,
      search: search ? { text: search } : null,
      passage_ids: null,
      contrast: { mode: d.contrast, phrases: contrastPhrases },
    },
    problem: '',
  };
}

/** The draft a saved or remembered theme was made from. */
export function draftFromSpec(spec: Partial<ThemeSpec>, name = ''): ThemeDraft {
  const phrases = spec.phrases ?? [];
  const search = spec.search?.text ?? '';
  const anchor: AnchorKind = search && phrases.length > 0 ? 'both' : search ? 'search' : 'phrases';
  const c = spec.contrast;
  return {
    name,
    anchor,
    phrasesText: phrases.join('\n'),
    searchText: search,
    contrast: c && CONTRAST_MODES.includes(c.mode) ? c.mode : 'default',
    contrastText: (c?.phrases ?? []).join('\n'),
  };
}

/** A short label for a theme that has no name yet: its search, or its first phrases. */
export function themeTitle(d: ThemeDraft): string {
  if (d.name.trim()) return d.name.trim();
  const search = d.searchText.replace(/\s+/g, ' ').trim();
  if (d.anchor !== 'phrases' && search)
    return search.length > 30 ? `${search.slice(0, 29)}…` : search;
  const first = parsePhrases(d.phrasesText)[0];
  return first ? (first.length > 30 ? `${first.slice(0, 29)}…` : first) : 'this theme';
}

/** A theme in the form the engine stores it, so a typed theme and a saved one can be compared. */
function normalised(s: Partial<ThemeSpec> | null) {
  if (!s) return null;
  return {
    phrases: s.phrases ?? [],
    search: s.search ? { text: s.search.text, top: s.search.top ?? 200 } : null,
    passage_ids: s.passage_ids && s.passage_ids.length > 0 ? s.passage_ids : null,
    contrast: { mode: s.contrast?.mode ?? 'default', phrases: s.contrast?.phrases ?? [] },
  };
}

/** Two specs mean the same theme (so a result on screen is still about what is typed). */
export function sameSpec(a: Partial<ThemeSpec> | null, b: Partial<ThemeSpec> | null): boolean {
  return JSON.stringify(normalised(a)) === JSON.stringify(normalised(b));
}

// ---------------------------------------------------------------------------------------------------------- words
/** "97th" style is easy to misread; say it as a share of the library's words. */
export function percentileText(p: number): string {
  const r = Math.round(p);
  if (r >= 99) return 'top 1 %';
  if (r >= 50) return `top ${Math.max(100 - r, 1)} %`;
  return `${r}th percentile`;
}
export function percentileTitle(p: number, what = 'words'): string {
  return `Higher than ${Math.round(p)} % of the library’s ${what}.`;
}

export function usesText(w: ThemeWordItem): string {
  const u = `${w.uses.toLocaleString()} ${w.uses === 1 ? 'use' : 'uses'}`;
  return `${u} in ${w.passages.toLocaleString()} ${w.passages === 1 ? 'passage' : 'passages'}`;
}

export function stabilityText(s: ThemeStability): string {
  if (s.agreement === null) return 'Wobbly.'; // the engine's note gives the reason
  const shared = s.shared ?? 0;
  const head = s.label === 'steady' ? 'Steady' : s.label === 'wobbly' ? 'Wobbly' : 'Fairly steady';
  return `${head}: two halves of the anchor agree on about ${shared} of the top 50 words.`;
}

/** The list to show first: a book's own best words when one book is chosen, else route 1. */
export function listsFor(
  out: ThemeWordsOut,
): { key: WordListKey; words: ThemeWordItem[]; available: boolean; reason?: string }[] {
  const lists = [
    ...(out.best_in_book ? [{ key: 'best' as const, ...out.best_in_book }] : []),
    { key: 'sounds_like' as const, ...out.lists.sounds_like },
    { key: 'used_where' as const, ...out.lists.used_where },
    { key: 'stands_out' as const, ...out.lists.stands_out },
  ];
  return lists.map((l) => ({
    key: l.key,
    words: l.words,
    available: l.available,
    reason: l.reason,
  }));
}

/** The line that replaces a list when a book has little of the theme. Empty when the match is fine. */
export function weakMessage(weak: ThemeWeak | null, theme: string, book: string | null): string {
  if (!weak || !weak.weak) return '';
  const where = book ? `in ${book}` : 'here';
  return `Nothing much ${where} reads as ${theme}. ${weak.reason} Its best passages rank ${weak.rank} of ${weak.of} books for this theme; the words below are the closest it has, not a match.`;
}

/** Leave-one-out: the words to point out (above the noise floor), at most five, never names. */
export function clearWords(words: readonly LeaveOneOutWord[], max = 5): LeaveOneOutWord[] {
  return words.filter((w) => w.clear && !w.name).slice(0, max);
}

export function dropText(drop: number): string {
  const v = Math.round(drop * 1000) / 1000;
  return `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(3)}`;
}

// ---------------------------------------------------------------------------------------------------- the session
/** What one database's Theme words panel was showing; kept with the explorer's state (Observe remembers where you were). */
export interface ThemeSession {
  /** Which panel the right column shows. */
  panel: 'passages' | 'themes';
  draft: ThemeDraft;
  /** The theme the lists were last asked about (so coming back shows them again), and the saved theme it is, if any. */
  applied: Partial<ThemeSpec> | null;
  appliedName: string;
  savedId: string;
  /** '' is the whole library; otherwise a source id. */
  scope: string;
  includeOnce: boolean;
  hideNames: boolean;
  list: WordListKey;
  /** Words along the axis strip. */
  axisWords: boolean;
}

export const DEFAULT_THEME_SESSION: ThemeSession = {
  panel: 'passages',
  draft: EMPTY_DRAFT,
  applied: null,
  appliedName: '',
  savedId: '',
  scope: '',
  includeOnce: false,
  hideNames: false,
  list: 'sounds_like',
  axisWords: false,
};

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');

function sanitiseSpec(raw: unknown): Partial<ThemeSpec> | null {
  const r = raw as Partial<ThemeSpec> | null;
  if (!r || typeof r !== 'object') return null;
  const phrases = Array.isArray(r.phrases)
    ? r.phrases
        .filter((p): p is string => typeof p === 'string')
        .slice(0, MAX_PHRASES)
        .map((p) => p.slice(0, 300))
    : [];
  const search =
    r.search &&
    typeof r.search === 'object' &&
    typeof r.search.text === 'string' &&
    r.search.text.trim()
      ? { text: r.search.text.slice(0, 300) }
      : null;
  if (phrases.length === 0 && !search) return null;
  const c = r.contrast;
  const mode: ContrastMode = c && CONTRAST_MODES.includes(c.mode) ? c.mode : 'default';
  const cp = Array.isArray(c?.phrases)
    ? c.phrases.filter((p): p is string => typeof p === 'string').slice(0, MAX_PHRASES)
    : [];
  if (mode === 'phrases' && cp.length === 0) return null;
  return {
    phrases,
    search,
    passage_ids: null,
    contrast: { mode, phrases: mode === 'phrases' ? cp : [] },
  };
}

/** A remembered session, each field checked (it comes out of localStorage). */
export function sanitiseThemeSession(raw: unknown): ThemeSession {
  const r = raw as Partial<ThemeSession> | null;
  if (!r || typeof r !== 'object') return DEFAULT_THEME_SESSION;
  const d = (r.draft ?? {}) as Partial<ThemeDraft>;
  const draft: ThemeDraft = {
    name: str(d.name, 120),
    anchor: ANCHOR_KINDS.includes(d.anchor as AnchorKind) ? (d.anchor as AnchorKind) : 'search',
    phrasesText: str(d.phrasesText, 12000),
    searchText: str(d.searchText, 300),
    contrast: CONTRAST_MODES.includes(d.contrast as ContrastMode)
      ? (d.contrast as ContrastMode)
      : 'default',
    contrastText: str(d.contrastText, 12000),
  };
  return {
    panel: r.panel === 'themes' ? 'themes' : 'passages',
    draft,
    applied: sanitiseSpec(r.applied),
    appliedName: str(r.appliedName, 120),
    savedId: str(r.savedId, 80),
    scope: str(r.scope, 80),
    includeOnce: r.includeOnce === true,
    hideNames: r.hideNames === true,
    list: WORD_LISTS.includes(r.list as WordListKey) ? (r.list as WordListKey) : 'sounds_like',
    axisWords: r.axisWords === true,
  };
}

// ---------------------------------------------------------------------------------------- words on the axis strip
export interface AxisWordIn {
  word: string;
  /** The word's score on the axis (the engine's value). */
  value: number;
  uses: number;
  name?: boolean;
}
export interface PlacedWord {
  word: string;
  /** Centre of the label, in px from the left of the strip. */
  x: number;
  /** Where the word's own dot is on the line (differs from `x` only when a label is nudged aside). */
  at: number;
  /** 0 is the row nearest the line. */
  row: number;
  /** The label's width in px. */
  w: number;
  uses: number;
  name: boolean;
}
export interface PlaceOptions {
  /** The span of the library's words on this axis, as the engine reports it. */
  lo: number;
  hi: number;
  /** Where that span falls on the strip's own scale (the passages' axis scores), and how the strip maps a score to px. */
  strip: { lo: number; hi: number };
  xOfScore(v: number): number;
  /** The drawable range along the line. */
  minX: number;
  maxX: number;
  rows: number;
  /** Words kept per region of the line before packing (the most-used win). */
  perRegion: number;
  regionPx: number;
  /** Space between two labels. */
  gap: number;
  /** Width of a label; the default is an estimate from the length. */
  measure?(word: string): number;
}

export const LABEL_PX_PER_CHAR = 6.6;
export const LABEL_PAD = 10;
export const WORD_ROW_PX = 18;
export const WORD_ROWS = 3;
/** Room reserved above the swarm for the words along the line. */
export const WORDS_BAND_PX = WORD_ROWS * WORD_ROW_PX + 14;

/** A word's x on the strip: the engine's span maps onto the span of the passages' scores, so the words and the dots share one line. */
export function axisWordX(
  value: number,
  o: Pick<PlaceOptions, 'lo' | 'hi' | 'strip' | 'xOfScore'>,
): number {
  const t = o.hi - o.lo > 1e-9 ? Math.min(Math.max((value - o.lo) / (o.hi - o.lo), 0), 1) : 0.5;
  return o.xOfScore(o.strip.lo + t * (o.strip.hi - o.strip.lo));
}

/**
 * Places words along the line so every label can be read: words outside the drawn range are left out, each stretch of the
 * line (`regionPx` wide) keeps its `perRegion` most-used words, and the survivors are packed into `rows` rows so no two
 * labels overlap (a word that fits in no row is left out). Words never move off their score: a label is centred on its
 * dot, and one that would overlap goes to the next row. Pure and deterministic.
 */
export function placeAxisWords(
  words: readonly AxisWordIn[],
  o: PlaceOptions,
): { placed: PlacedWord[]; hidden: number } {
  const width = o.measure ?? ((w: string) => w.length * LABEL_PX_PER_CHAR + LABEL_PAD);
  const seen = new Set<string>();
  const inView = words
    .map((w) => ({ ...w, at: axisWordX(w.value, o) }))
    .filter(
      (w) => w.at >= o.minX && w.at <= o.maxX && !seen.has(w.word) && (seen.add(w.word), true),
    );
  const regionOf = (x: number) => Math.floor((x - o.minX) / Math.max(o.regionPx, 1));
  const byRegion = new Map<number, typeof inView>();
  for (const w of inView)
    byRegion.set(regionOf(w.at), [...(byRegion.get(regionOf(w.at)) ?? []), w]);
  const kept = [...byRegion.values()].flatMap((list) =>
    [...list].sort((a, b) => b.uses - a.uses || (a.word < b.word ? -1 : 1)).slice(0, o.perRegion),
  );
  // Most-used words claim a row first, so the common words are the ones that are always readable.
  kept.sort((a, b) => b.uses - a.uses || (a.word < b.word ? -1 : 1));
  const rowsTaken: [number, number][][] = Array.from({ length: o.rows }, () => []);
  const placed: PlacedWord[] = [];
  for (const w of kept) {
    const lw = width(w.word);
    const x = Math.min(Math.max(w.at, o.minX + lw / 2), o.maxX - lw / 2);
    const l = x - lw / 2;
    const r = x + lw / 2;
    for (let row = 0; row < o.rows; row++) {
      if (rowsTaken[row]!.every(([a, b]) => r + o.gap <= a || l - o.gap >= b)) {
        rowsTaken[row]!.push([l, r]);
        placed.push({ word: w.word, x, at: w.at, row, w: lw, uses: w.uses, name: Boolean(w.name) });
        break;
      }
    }
  }
  placed.sort((a, b) => a.at - b.at || (a.word < b.word ? -1 : 1));
  return { placed, hidden: inView.length - placed.length };
}
