// Pure logic for theme steering and the drift meter in Compose (R11 package 3C): what is chosen and remembered per text,
// what a swap or the candidate list sends the engine, and how the meter's numbers are put into words and into a bar.
// Nothing here talks to the engine or draws anything.
import type { DriftOut, SteerIn } from '../deps';

/** What the person chose to steer toward. A saved theme or label of the group's database, or phrases typed on the spot. */
export type SteerChoice =
  | { kind: 'theme'; id: string; name: string }
  | { kind: 'label'; id: string; name: string }
  | { kind: 'phrases'; phrases: string[]; name: string };

/** One text's steering: the choice (kept even while steering is off, so the meter can still measure toward it) and the switch. */
export interface SteerState {
  on: boolean;
  choice: SteerChoice | null;
}
export const NO_STEER: SteerState = { on: false, choice: null };

export const MAX_PHRASES = 12;
export const MAX_PHRASE_CHARS = 120;

/** Phrases from what was typed: one per line (or separated by semicolons), trimmed, no duplicates, a sensible number. */
export function phrasesFromText(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[\n;]+/)) {
    const p = raw.replace(/\s+/g, ' ').trim().slice(0, MAX_PHRASE_CHARS);
    const key = p.toLowerCase();
    if (!p || seen.has(key)) continue;
    seen.add(key);
    out.push(p);
    if (out.length === MAX_PHRASES) break;
  }
  return out;
}

/** A short name for typed phrases: the first one, and how many more. */
export function phrasesName(phrases: readonly string[]): string {
  const first = phrases[0] ?? 'your theme';
  const short = first.length > 28 ? `${first.slice(0, 27)}…` : first;
  return phrases.length > 1 ? `${short} +${phrases.length - 1}` : short;
}

export function choiceOf(kind: 'theme' | 'label', item: { id: string; name: string }): SteerChoice;
export function choiceOf(kind: 'phrases', item: { phrases: string[] }): SteerChoice;
export function choiceOf(
  kind: SteerChoice['kind'],
  item: { id?: string; name?: string; phrases?: string[] },
): SteerChoice {
  if (kind === 'phrases')
    return {
      kind,
      phrases: item.phrases ?? [],
      name: phrasesName(item.phrases ?? []),
    };
  return { kind, id: item.id ?? '', name: item.name ?? '' };
}

/** What a request carries to steer toward the choice; null when there is nothing to steer toward. */
export function steerOf(choice: SteerChoice | null | undefined): SteerIn | null {
  if (!choice) return null;
  if (choice.kind === 'theme') return { theme_id: choice.id };
  if (choice.kind === 'label') return { label_id: choice.id };
  return choice.phrases.length ? { phrases: choice.phrases } : null;
}

/** The steer a swap carries: only while steering is on. Off, a click is exactly what it was. */
export function activeSteer(state: SteerState): SteerIn | null {
  return state.on ? steerOf(state.choice) : null;
}

/** A stable text for query keys and "did the theme change". */
export function steerKey(steer: SteerIn | null): string {
  if (!steer) return '';
  if ('theme_id' in steer) return `t:${steer.theme_id}`;
  if ('label_id' in steer) return `l:${steer.label_id}`;
  return `p:${steer.phrases.join('|')}`;
}

/** The query suffix of a candidate-list request for a steer ("steer_phrases" repeats for each phrase). */
export function steerQuery(steer: SteerIn | null): string {
  if (!steer) return '';
  const parts: string[] = ['ranking=theme'];
  if ('theme_id' in steer) parts.push(`steer_theme_id=${encodeURIComponent(steer.theme_id)}`);
  else if ('label_id' in steer) parts.push(`steer_label_id=${encodeURIComponent(steer.label_id)}`);
  else for (const p of steer.phrases) parts.push(`steer_phrases=${encodeURIComponent(p)}`);
  if (steer.strength !== undefined) parts.push(`steer_strength=${steer.strength}`);
  return `&${parts.join('&')}`;
}

// ---------------------------------------------------------------------------------------------------------- remembering
// The choice is kept per text, in the browser's storage (a poem is worked toward one theme at a time; another text
// starts with steering off). It is a convenience, never state the engine needs: blocked storage means it lasts until the
// window closes.
const KEY = (textId: string) => `speculate.compose.steer.${textId}`;

export function readSteer(textId: string, storage?: Pick<Storage, 'getItem'>): SteerState {
  try {
    const raw = (storage ?? localStorage).getItem(KEY(textId));
    if (!raw) return NO_STEER;
    const v = JSON.parse(raw) as Partial<SteerState> | null;
    const c = v?.choice as Partial<SteerChoice> | null | undefined;
    let choice: SteerChoice | null = null;
    if (c && (c.kind === 'theme' || c.kind === 'label') && typeof c.id === 'string' && c.id)
      choice = { kind: c.kind, id: c.id, name: typeof c.name === 'string' ? c.name : '' };
    else if (c && c.kind === 'phrases' && Array.isArray(c.phrases)) {
      const phrases = c.phrases.filter((p): p is string => typeof p === 'string' && p.length > 0);
      if (phrases.length) choice = { kind: 'phrases', phrases, name: phrasesName(phrases) };
    }
    return { on: v?.on === true && choice !== null, choice };
  } catch {
    return NO_STEER;
  }
}

export function writeSteer(
  textId: string,
  state: SteerState,
  storage?: Pick<Storage, 'setItem' | 'removeItem'>,
): void {
  try {
    const s = storage ?? localStorage;
    if (!state.choice && !state.on) s.removeItem(KEY(textId));
    else s.setItem(KEY(textId), JSON.stringify(state));
  } catch {
    /* storage blocked: the choice lasts until the window closes */
  }
}

// ---------------------------------------------------------------------------------------------------------- the meter
export interface DriftBar {
  /** Everything is a fraction of the bar's width, 0 to 1. Zero (no change) is at `zero`. */
  zero: number;
  bandLeft: number;
  bandRight: number;
  marker: number;
  /** The marker is outside the noise band. */
  outside: boolean;
}

/**
 * Where the pieces of the meter sit on one plain bar: the noise band (what random swaps of the same size do, as the
 * average and two noise units either side), zero, and the poem's change. The scale is the biggest of them with room to
 * spare, so a clear movement and a flat reading both fit.
 */
export function driftBar(d: Pick<DriftOut, 'delta' | 'noise'>): DriftBar | null {
  if (d.delta === undefined || !d.noise) return null;
  const { low, high } = d.noise;
  const reach = Math.max(Math.abs(low), Math.abs(high), Math.abs(d.delta), 1e-9) * 1.15;
  const at = (v: number) => Math.min(1, Math.max(0, 0.5 + v / (2 * reach)));
  return {
    zero: 0.5,
    bandLeft: at(Math.min(low, high)),
    bandRight: at(Math.max(low, high)),
    marker: at(d.delta),
    outside: d.delta < Math.min(low, high) || d.delta > Math.max(low, high),
  };
}

export type DriftTone = 'toward' | 'away' | 'flat' | 'busy' | 'none' | 'failed';
export interface DriftReading {
  tone: DriftTone;
  /** The one sentence the panel leads with. */
  headline: string;
  /** What backs it up (the noise units, the number of random swap sets). */
  detail: string | null;
  /** A poem long enough that the signal is weaker. */
  caution: string | null;
}

const units = (n: number): string => (Math.abs(n) >= 10 ? n.toFixed(0) : n.toFixed(1));

/** The meter's result in plain words. It never shows a bare percentage: only the movement and what random swaps would do. */
export function driftReading(d: DriftOut | null | undefined, name: string): DriftReading {
  const theme = name ? `“${name}”` : 'the theme';
  if (!d)
    return {
      tone: 'busy',
      headline: 'Measuring…',
      detail: null,
      caution: null,
    };
  if (d.status === 'none')
    return {
      tone: 'none',
      headline: 'No swaps yet.',
      detail: `Swap a few words and the meter shows whether the poem moved toward ${theme}.`,
      caution: null,
    };
  if (d.status === 'failed')
    return {
      tone: 'failed',
      headline: 'The meter could not measure this version.',
      detail: d.error?.message ?? null,
      caution: null,
    };
  if (d.status === 'computing')
    return { tone: 'busy', headline: 'Measuring…', detail: null, caution: null };
  const caution = d.long
    ? 'The signal is weaker for long poems: a few swaps are hard to tell from chance.'
    : null;
  const trials = d.noise?.trials ?? 0;
  const against = trials
    ? `${units(Math.abs(d.units ?? 0))} noise units, against ${trials} random sets of the same ${d.swaps === 1 ? 'swap' : `${d.swaps} swaps`}.`
    : null;
  if (d.verdict === 'toward')
    return {
      tone: 'toward',
      headline: `Moved toward ${theme}: more than random swapping would explain.`,
      detail: against,
      caution,
    };
  if (d.verdict === 'away')
    return {
      tone: 'away',
      headline: `Moved away from ${theme}: more than random swapping would explain.`,
      detail: against,
      caution,
    };
  return {
    tone: 'flat',
    headline: 'No clear movement yet.',
    detail: `The change is within what random swaps of the same size do (under ${units(d.threshold)} noise units).`,
    caution,
  };
}

/** Whether a drift answer is still being worked on, so the panel should ask again. */
export function driftPending(d: DriftOut | null | undefined): boolean {
  return d?.status === 'computing';
}

/** How the swaps that did the most are shown: "grey → pale". */
export function moverLabel(m: { before: string; after: string }): string {
  return `${m.before} → ${m.after}`;
}
