import { RISO_INK_BY_ID } from '../../../ui/riso';
import { contrast } from '../../../ui/color';

/** Observe colours: riso inks for sources, a one-hue ordered ramp for rank. Always paired with a label or a number. */

const SOURCE_INKS = [
  'blue',
  'fluorescent_pink',
  'teal',
  'orange',
  'purple',
  'green',
  'burgundy',
  'sky_blue',
  'brown',
  'sunflower',
  'medium_blue',
  'bright_red',
] as const;

/** The default category colours: the twelve riso inks, in the order sources take them. */
export const DEFAULT_CATEGORY_COLOURS: readonly string[] = SOURCE_INKS.map(
  (id) => RISO_INK_BY_ID[id]!.hex,
);

/**
 * The colour of category slot `lane`. `colours` is the chosen map palette (Map appearance); without it the riso inks
 * the app has always used. Slots past the end of the palette start over (see {@link sourceLap} for the second cue).
 */
export function sourceColour(
  lane: number,
  colours: readonly string[] = DEFAULT_CATEGORY_COLOURS,
): string {
  const n = colours.length;
  return colours[((lane % n) + n) % n]!;
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function mix(a: string, b: string, t: number): string {
  const x = hexToRgb(a),
    y = hexToRgb(b);
  const c = (i: number) => Math.round(x[i]! + (y[i]! - x[i]!) * Math.min(Math.max(t, 0), 1));
  return `#${[0, 1, 2].map((i) => c(i).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Rank colour: one hue (blue), ordered by lightness, best first. The best result is the most prominent against the
 * surface (darkest on the light theme, lightest on night), the last the least; the number on top and the ring around
 * the marker carry the rest. The steps are the documented blue ramp (dataviz palette: ordinal use, so the step nearest
 * the surface still clears 2:1). Kept in step with the --obs-rank-N properties in observe.css (a unit test checks).
 */
export const RANK_RAMP = {
  light: ['#0d366b', '#184f95', '#256abf', '#3987e5', '#6da7ec', '#86b6ef'],
  night: ['#cde2fb', '#9ec5f4', '#6da7ec', '#3987e5', '#256abf', '#184f95'],
} as const;

export type MarkerTheme = keyof typeof RANK_RAMP;

/**
 * t = 0 for the best rank to t = 1 for the last. `stops` is the chosen gradient (Map appearance, best first); without
 * it the built-in blue ramp of the theme is used.
 */
export function rampAt(
  t: number,
  theme: MarkerTheme = 'light',
  stops: readonly string[] = RANK_RAMP[theme],
): string {
  const c = Math.min(Math.max(t, 0), 1) * (stops.length - 1);
  const i = Math.min(Math.floor(c), stops.length - 2);
  return mix(stops[i]!, stops[i + 1]!, c - i);
}

/**
 * The same ramp as a CSS colour that follows the theme (the --obs-rank-N properties), for places that style with CSS
 * and do not know the theme, like the passage list bars.
 */
export function rampColour(t: number): string {
  const c = Math.min(Math.max(t, 0), 1) * (RANK_RAMP.light.length - 1);
  const i = Math.min(Math.floor(c), RANK_RAMP.light.length - 2);
  const frac = Math.round((c - i) * 100);
  return `color-mix(in srgb, var(--obs-rank-${i + 1}) ${100 - frac}%, var(--obs-rank-${i + 2}))`;
}

export function rankColour(
  rank: number,
  total: number,
  theme: MarkerTheme = 'light',
  stops?: readonly string[],
): string {
  return rampAt(total <= 1 ? 0 : (rank - 1) / (total - 1), theme, stops);
}

export function rankGradientCss(
  theme: MarkerTheme = 'light',
  stops: readonly string[] = RANK_RAMP[theme],
): string {
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

/** The two colours a number can be drawn in. Pure black and white: whichever suits the fill is at least 4.58:1. */
export const MARKER_TEXT = { dark: '#000000', light: '#ffffff' } as const;

/** The number colour for a marker fill: the better of black and white (4.5:1 or more for any fill). */
export function markerTextColour(fill: string): string {
  return contrast(MARKER_TEXT.light, fill) >= contrast(MARKER_TEXT.dark, fill)
    ? MARKER_TEXT.light
    : MARKER_TEXT.dark;
}

export function hexToRgb01(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex);
  return [r / 255, g / 255, b / 255];
}

/** Shared-passage colours for Compare (slot per passage that appears in several cells). */
export const SHARED_INKS = [
  'purple',
  'blue',
  'orange',
  'fluorescent_pink',
  'teal',
  'green',
] as const;
export function sharedColour(slot: number): string {
  return RISO_INK_BY_ID[SHARED_INKS[slot % SHARED_INKS.length]!]!.hex;
}

/**
 * The twelve inks repeat after twelve sources. The second cue for source `lane` is its lap (0 for the first twelve,
 * 1 for the next twelve, ...): the legend draws a different stripe pattern for each lap, and the title is always in the
 * hover card and the legend list.
 */
export function sourceLap(lane: number, size: number = SOURCE_INKS.length): number {
  return Math.floor(Math.max(lane, 0) / Math.max(size, 1));
}

/** CSS background for a legend swatch: the ink, with diagonal stripes of the page colour from the second lap on. */
export function sourceSwatchCss(
  lane: number,
  colours: readonly string[] = DEFAULT_CATEGORY_COLOURS,
): string {
  const ink = sourceColour(lane, colours);
  const lap = sourceLap(lane, colours.length);
  if (lap === 0) return ink;
  const gap = 2 + lap;
  return `repeating-linear-gradient(${lap % 2 ? 45 : 135}deg, ${ink} 0 3px, var(--sheet) 3px ${3 + gap}px)`;
}

// ---------------------------------------------------------------------------------------------- categories (colour by field)

/** How many values get a colour of their own: more than this and the rest fold into "Other". */
export const MAX_CATEGORIES = 12;

/** The colour slots for the values of a field. Twelve distinct inks (the same ones sources use), then neutrals. */
export function categoryInk(
  slot: number,
  colours: readonly string[] = DEFAULT_CATEGORY_COLOURS,
): string {
  return sourceColour(slot, colours);
}

/** One value of a categorical field as the legend and the map see it. */
export interface CategoryEntry {
  value: string;
  label: string;
  role: 'value' | 'other' | 'missing';
  /** Passages carrying the value (what the legend counts). */
  count: number;
}

/**
 * At most {@link MAX_CATEGORIES} entries with a colour of their own: more than that and the smallest fold into one
 * "Other" (the top 11 plus Other). "Not set" always stays its own entry, last. Ties keep their order.
 */
export function foldCategories(
  entries: readonly CategoryEntry[],
  max: number = MAX_CATEGORIES,
): CategoryEntry[] {
  const values = entries.filter((e) => e.role === 'value');
  const other = entries.find((e) => e.role === 'other');
  const missing = entries.find((e) => e.role === 'missing');
  const room = max - (other || values.length > max ? 1 : 0);
  const ranked = values
    .map((e, i) => ({ e, i }))
    .sort((a, b) => b.e.count - a.e.count || a.i - b.i);
  const keep = new Set(ranked.slice(0, room).map((x) => x.e.value));
  const kept = values.filter((e) => keep.has(e.value));
  const folded = values.filter((e) => !keep.has(e.value));
  const out: CategoryEntry[] = [...kept];
  const otherCount = (other?.count ?? 0) + folded.reduce((n, e) => n + e.count, 0);
  if (other || folded.length > 0)
    out.push({
      value: other?.value ?? '__other__',
      label: 'Other',
      role: 'other',
      count: otherCount,
    });
  if (missing) out.push(missing);
  return out;
}

/** The colour of each entry of {@link foldCategories}: inks in order, neutral grey for Other, a lighter grey for Not set. */
export function assignCategoryColours(
  entries: readonly CategoryEntry[],
  neutral: { other: string; missing: string },
  colours: readonly string[] = DEFAULT_CATEGORY_COLOURS,
): Map<string, string> {
  const out = new Map<string, string>();
  let slot = 0;
  for (const e of entries) {
    if (e.role === 'value') out.set(e.value, categoryInk(slot++, colours));
    else out.set(e.value, e.role === 'other' ? neutral.other : neutral.missing);
  }
  return out;
}
