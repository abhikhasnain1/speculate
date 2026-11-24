import type { LabelConfidenceLevel, LabelScoresOut, SavedLabel } from '../../../api/types';
import type { PointColours } from './colourBy';
import { mix } from './palette';

/**
 * Saved labels in Observe (3B), the pure part: how a label's score is shown (percentile bands that colour the map, a
 * threshold that filters it), what the examples add up to, and how sure the label is. The scoring itself is the
 * engine's (the mean of the examples minus the mean of the counter-examples, as a percentile within the database).
 * A score is a ranking, never a probability, and every word here says so.
 */

/** Which label is on the map, and the lowest percentile that still counts (0: nothing is filtered out). */
export interface ActiveLabel {
  id: string;
  threshold: number;
}

/** What the person was working with, as far as it can be trusted from storage. */
export function sanitiseActiveLabel(raw: unknown): ActiveLabel | null {
  const r = raw as Partial<ActiveLabel> | null;
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || r.id === '') return null;
  const t = Number(r.threshold);
  return {
    id: r.id.slice(0, 100),
    threshold: Number.isFinite(t) ? Math.min(Math.max(Math.round(t), 0), 99) : 0,
  };
}

export interface LabelBand {
  /** The lowest percentile in the band. */
  from: number;
  /** Short words for the legend. */
  name: string;
  /** How much of the label's colour the band takes (0: the quiet colour, 1: all of it). */
  strength: number;
}

/**
 * Percentile bands, not a probability: a band says "this passage ranks in the top tenth", nothing more. The top bands are
 * narrow on purpose, because the interesting passages of a label are the few that score highest.
 */
export const LABEL_BANDS: readonly LabelBand[] = [
  { from: 0, name: 'Lower half', strength: 0.14 },
  { from: 50, name: 'Upper half', strength: 0.36 },
  { from: 75, name: 'Top quarter', strength: 0.58 },
  { from: 90, name: 'Top tenth', strength: 0.8 },
  { from: 97, name: 'Top 3 %', strength: 1 },
];

/** The band of a percentile; -1 for a passage that is not scored (licence and front-matter text). */
export function bandOf(percentile: number | null | undefined): number {
  if (percentile == null || !Number.isFinite(percentile)) return -1;
  let band = 0;
  for (let i = 0; i < LABEL_BANDS.length; i++) if (percentile >= LABEL_BANDS[i]!.from) band = i;
  return band;
}

/**
 * The colour of each band: the first colour of the chosen map palette, mixed from the quiet colour (for the lower half) up
 * to the full colour (the top 3 %). Using the palette keeps the label in the colours the person chose for the map.
 */
export function bandColours(base: string, quiet: string): string[] {
  return LABEL_BANDS.map((b) => mix(quiet, base, b.strength));
}

/** The colour of every point of the map from its percentile. */
export function labelPointColours(
  percentile: readonly (number | null)[],
  colours: readonly string[],
  missing: string,
): PointColours {
  return (i) => {
    const b = bandOf(percentile[i]);
    return b < 0 ? missing : (colours[b] ?? missing);
  };
}

/**
 * Which points a threshold filters out: 1 for a passage under it (or not scored), 0 for the rest. Null with no threshold,
 * so nothing is dimmed.
 */
export function thresholdDim(
  percentile: readonly (number | null)[] | undefined,
  threshold: number,
): Uint8Array | null {
  if (!percentile || threshold <= 0) return null;
  const out = new Uint8Array(percentile.length);
  for (let i = 0; i < out.length; i++) {
    const p = percentile[i];
    out[i] = p == null || p < threshold ? 1 : 0;
  }
  return out;
}

/** Two dimming sets together: a point is dimmed when either one dims it. */
export function mergeDim(a: Uint8Array | null, b: Uint8Array | null): Uint8Array | null {
  if (!a) return b;
  if (!b) return a;
  const n = Math.max(a.length, b.length);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = a[i] || b[i] ? 1 : 0;
  return out;
}

/** How many passages score at or above the threshold. */
export function passesThreshold(
  percentile: readonly (number | null)[] | undefined,
  threshold: number,
): number {
  if (!percentile) return 0;
  let n = 0;
  for (const p of percentile) if (p != null && p >= threshold) n++;
  return n;
}

/** How many passages sit in each band (the legend's counts). */
export function bandCounts(percentile: readonly (number | null)[] | undefined): number[] {
  const out = LABEL_BANDS.map(() => 0);
  for (const p of percentile ?? []) {
    const b = bandOf(p);
    if (b >= 0) out[b]! += 1;
  }
  return out;
}

export const ordinal = (n: number): string => {
  const k = Math.round(n);
  const tail = k % 100;
  const suffix =
    tail >= 11 && tail <= 13
      ? 'th'
      : (({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[k % 10] ?? 'th');
  return `${k}${suffix}`;
};

/** "92nd percentile": where a passage ranks among the passages of the database. */
export const percentileText = (p: number): string => `${ordinal(p)} percentile`;

const many = (n: number, one: string, other: string): string => `${n} ${n === 1 ? one : other}`;

/** The counts of a label in words: "3 examples, 2 counter-examples". */
export function evidenceText(
  label: Pick<SavedLabel, 'like_count' | 'unlike_count' | 'seed'>,
): string {
  const parts: string[] = [];
  if (label.like_count > 0 || !label.seed)
    parts.push(many(label.like_count, 'example', 'examples'));
  if (label.unlike_count > 0 || !label.seed)
    parts.push(many(label.unlike_count, 'counter-example', 'counter-examples'));
  if (label.seed) parts.push(seedText(label.seed));
  return parts.join(', ');
}

/** What a seed stood for, said plainly: it describes books, not passages. */
export function seedText(seed: NonNullable<SavedLabel['seed']>): string {
  const books = many(seed.like_source_count, 'book', 'books');
  return `learned from ${books} tagged “${seed.label || seed.value}”`;
}

export const SEED_NOTE =
  'A book tag describes the book, not every passage in it, so most passages of a tagged book will still score low.';

export const CONFIDENCE_TITLE: Record<LabelConfidenceLevel, string> = {
  few: 'Few examples: a rough ranking',
  some: 'A fair ranking',
  many: 'A steady ranking',
  book: 'Learned from book tags',
};

/** True when the label has no counter-examples and was not started from books: the engine asks for some. */
export const wantsCounterExamples = (s: Pick<LabelScoresOut, 'counts'>): boolean =>
  s.counts.unlike === 0 && s.counts.seed_unlike_passages === 0;

/** The passage ids a label already holds, so a row can say "already an example". */
export function sideOf(
  label: Pick<SavedLabel, 'like' | 'unlike'>,
  id: string,
): 'like' | 'unlike' | null {
  if (label.like?.includes(id)) return 'like';
  if (label.unlike?.includes(id)) return 'unlike';
  return null;
}

/**
 * A label's lists after one passage is put on a side (or taken off both): a passage is on one side only. Returns null when
 * nothing would change.
 */
export function withExample(
  label: Pick<SavedLabel, 'like' | 'unlike'>,
  id: string,
  side: 'like' | 'unlike' | null,
): { like: string[]; unlike: string[] } | null {
  const like = (label.like ?? []).filter((x) => x !== id);
  const unlike = (label.unlike ?? []).filter((x) => x !== id);
  if (side === 'like') like.push(id);
  if (side === 'unlike') unlike.push(id);
  const same =
    like.length === (label.like ?? []).length &&
    unlike.length === (label.unlike ?? []).length &&
    like.every((x) => label.like?.includes(x)) &&
    unlike.every((x) => label.unlike?.includes(x));
  return same ? null : { like, unlike };
}
