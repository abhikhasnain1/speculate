import type { Hit, QuerySpec } from '../../../api/types';
import { display } from './query';

/** `both` queries: each term's similarity, "sea 0.71 · grief 0.64". Empty for other kinds. */
export function termScoresText(
  hit: Pick<Hit, 'term_scores'>,
  spec: QuerySpec | null | undefined,
): string {
  if (spec?.kind !== 'both' || !hit.term_scores) return '';
  return spec.terms
    .map((t, i) =>
      hit.term_scores![i] === undefined ? '' : `${t} ${hit.term_scores![i]!.toFixed(2)}`,
    )
    .filter(Boolean)
    .join(' · ');
}

/** Bridges: "between harbour · lantern (53 %) and salt · window (40 %)". Empty for other kinds. */
export function bridgeText(
  hit: Pick<Hit, 'bridge'>,
  spec: QuerySpec | null | undefined,
  nameOf: (region: number) => string,
): string {
  if (spec?.kind !== 'bridge' || !hit.bridge) return '';
  const [a, b] = hit.bridge.regions;
  const [sa, sb] = hit.bridge.shares;
  const part = (id: number, share: number) => `${nameOf(id)} (${Math.round(share * 100)}%)`;
  return `between ${part(a, sa)} and ${part(b, sb)}`;
}

export function scoreText(hit: Pick<Hit, 'score' | 'axis_value'>): string {
  if (hit.axis_value !== undefined && hit.axis_value !== null)
    return `${hit.axis_value >= 0 ? '+' : '-'}${Math.abs(hit.axis_value).toFixed(4)}`;
  return hit.score.toFixed(4);
}

export function pageText(hit: Pick<Hit, 'page_start' | 'page_end'>): string {
  const a = hit.page_start;
  const b = hit.page_end;
  if (a === null || a === undefined) return '';
  if (b !== null && b !== undefined && b !== a) return `Pages ${a}\u2013${b}`;
  return `Page ${a}`;
}

export function firstWords(text: string, n = 14): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= n) return words.join(' ');
  return `${words.slice(0, n).join(' ')}\u2026`;
}

export function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

/** The value a hit is plotted and ranked by: the axis position for axis queries, else the similarity score. */
export function plotValue(hit: Pick<Hit, 'score' | 'axis_value'>): number {
  return hit.axis_value !== undefined && hit.axis_value !== null ? hit.axis_value : hit.score;
}

export interface AxisEnds {
  negative: string;
  positive: string;
}

/**
 * Where an axis value sits between the two ideas, in plain words: "95% toward calm", "40% toward violent", or
 * "midway" when it rounds to zero. The sign picks the idea, the size is the percentage (capped at 100).
 */
export function towardPole(value: number, poles: AxisEnds): string {
  const pct = Math.min(Math.round(Math.abs(value) * 100), 100);
  if (!Number.isFinite(value) || pct === 0) return 'midway';
  return `${pct}% toward ${value < 0 ? poles.negative : poles.positive}`;
}

/** The raw axis value, for a tooltip: "axis value −0.946". */
export function axisValueTitle(value: number): string {
  return `axis value ${value < 0 ? '\u2212' : ''}${Math.abs(value).toFixed(3)}`;
}

/** The score as shown on a card: for an axis query "95% toward calm", else the plain score. */
export function scoreLabel(hit: Pick<Hit, 'score' | 'axis_value'>, axis?: AxisEnds | null): string {
  if (!axis || hit.axis_value === undefined || hit.axis_value === null) return scoreText(hit);
  return towardPole(hit.axis_value, axis);
}

/** The score for a list row or tooltip: plain words for an axis query, the number otherwise. */
export function scoreFor(hit: Pick<Hit, 'score' | 'axis_value'>, spec?: QuerySpec | null): string {
  if (spec?.kind === 'axis')
    return scoreLabel(hit, { negative: spec.negative, positive: spec.positive });
  return scoreText(hit);
}

/** Older saved groups keep the engine's old `(near "sea")` wording: shown as `, about "sea"` like new ones. */
export function friendlyQuery(text: string): string {
  return text.replace(/\s*\(near\s+(["\u201c][^)]*["\u201d])\)/g, ', about $1');
}

export function displayQuery(
  spec: QuerySpec,
  sourceTitles: Readonly<Record<string, string>> = {},
): string {
  return display(spec, sourceTitles);
}

/** Where a passage sits in its source, in words: "Chapter 3 · Page 40 · 63% through the source". */
export function locationText(
  hit: Pick<Hit, 'page_start' | 'page_end' | 'position'> & { section_label?: string | null },
): string {
  const parts: string[] = [];
  if (hit.section_label) parts.push(hit.section_label);
  const pg = pageText(hit);
  if (pg) parts.push(pg);
  parts.push(`${Math.round(hit.position * 100)}% through the source`);
  return parts.join(' · ');
}

/** Below this best score a search by words found little that is close to what was asked. */
const WEAK_SCORE = 0.25;

/**
 * The notice under a search whose best result is not close to the words typed, or '' when there is nothing to say.
 * Only searches that score by closeness to a phrase get one: Distinctive passages, Outliers and Bridges rank by how
 * different a passage is, so a low number is normal there, and an axis has its own percentages.
 */
export function weakMatchNotice(kind: string | undefined, best: number): string {
  if (kind === 'axis' || kind === 'contrast' || kind === 'surprise' || kind === 'bridge') return '';
  return best < WEAK_SCORE
    ? `Weak matches: the best score is only ${best.toFixed(2)}. Try a broader word or phrase.`
    : '';
}
