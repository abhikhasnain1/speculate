/**
 * Map appearance: the choices a person can make about how the 3D map and the Positions view look (rank gradient, axis
 * colours, marker shape, hover / selection / plain-point colours). Pure: the store persists it, `useMapStyle` resolves it
 * for the current theme, and every colour is checked here before it is trusted.
 */

import {
  DEFAULT_BACKGROUND,
  DEFAULT_PALETTE,
  backgroundColour,
  isBackgroundId,
  isPaletteId,
  paletteColours,
} from './mapPalettes';

export type MapTheme = 'light' | 'night';

export const MARKER_SHAPES = [
  'circle',
  'square',
  'diamond',
  'triangle',
  'hexagon',
  'ring',
] as const;
export type MarkerShape = (typeof MARKER_SHAPES)[number];

export const SHAPE_NAMES: Record<MarkerShape, string> = {
  circle: 'Circle',
  square: 'Square',
  diamond: 'Diamond',
  triangle: 'Triangle',
  hexagon: 'Hexagon',
  ring: 'Ring',
};

/**
 * A gradient runs from the best result to the last. Each theme has its own anchors (the best is the most prominent
 * against the surface: dark on light, pale on night); steps between anchors are mixed. A unit test holds every preset to
 * the ramp rules (ordered by prominence, the faintest step still 2:1 on the surface).
 */
export interface GradientPreset {
  id: string;
  name: string;
  light: readonly string[];
  night: readonly string[];
}

export const GRADIENT_PRESETS: readonly GradientPreset[] = [
  {
    id: 'blue',
    name: 'Blue',
    light: ['#0d366b', '#184f95', '#256abf', '#3987e5', '#6da7ec', '#86b6ef'],
    night: ['#cde2fb', '#9ec5f4', '#6da7ec', '#3987e5', '#256abf', '#184f95'],
  },
  {
    id: 'ember',
    name: 'Ember',
    light: ['#5a1a08', '#b8400d', '#ee8a5c'],
    night: ['#fde3d4', '#ee8a5c', '#a24216'],
  },
  {
    id: 'forest',
    name: 'Forest',
    light: ['#0f3d26', '#1f8a55', '#6bbf8e'],
    night: ['#d6f3e2', '#62c48d', '#22724a'],
  },
  {
    id: 'violet',
    name: 'Violet',
    light: ['#2d1068', '#6a3fcf', '#a68cf5'],
    night: ['#e8dfff', '#a68cf5', '#5e3cb0'],
  },
  {
    id: 'lagoon',
    name: 'Lagoon',
    light: ['#0b3b3a', '#12857e', '#62bfb4'],
    night: ['#d4f5f0', '#5cc6ba', '#18706a'],
  },
  {
    id: 'rose',
    name: 'Rose',
    light: ['#5a0f3c', '#be2a7c', '#ec88bd'],
    night: ['#fcdfee', '#ec88bd', '#9a2465'],
  },
  {
    id: 'sunrise',
    name: 'Sunrise',
    light: ['#3a1d78', '#b53a82', '#ee8a52'],
    night: ['#ffe2c6', '#e8638a', '#6d33b0'],
  },
  {
    id: 'graphite',
    name: 'Graphite',
    light: ['#1d1d20', '#66666e', '#a4a4ac'],
    night: ['#f2f2f5', '#a2a2aa', '#62626a'],
  },
];

export const DEFAULT_GRADIENT = 'violet';

/** The two ends of an axis: the low side and the high side. The middle is the theme's neutral. */
export interface AxisEnds {
  negative: string;
  positive: string;
}

export interface AxisPreset extends AxisEnds {
  id: string;
  name: string;
}

export const AXIS_PRESETS: readonly AxisPreset[] = [
  { id: 'teal-orange', name: 'Teal / orange', negative: '#00838a', positive: '#ff6c2f' },
  { id: 'blue-red', name: 'Blue / red', negative: '#2f6fd0', positive: '#d6453d' },
  { id: 'purple-green', name: 'Purple / green', negative: '#7a4fd6', positive: '#2e9a5b' },
  { id: 'indigo-gold', name: 'Indigo / gold', negative: '#4a56c9', positive: '#d99a00' },
  { id: 'magenta-teal', name: 'Magenta / teal', negative: '#c2267f', positive: '#17908a' },
];

export const DEFAULT_AXIS = 'teal-orange';

/**
 * Hover and selection colours to pick from, besides "Default" (the theme's own ink and focus colours). Each reads at 3:1
 * or better on the light and the night surface (a unit test holds them to it).
 */
export const STATE_PRESETS: readonly { hex: string; name: string }[] = [
  { hex: '#d6453d', name: 'Red' },
  { hex: '#e0701c', name: 'Orange' },
  { hex: '#b58900', name: 'Gold' },
  { hex: '#2e9a5b', name: 'Green' },
  { hex: '#12857e', name: 'Teal' },
  { hex: '#3987e5', name: 'Blue' },
  { hex: '#8a5cf0', name: 'Violet' },
  { hex: '#e0278f', name: 'Magenta' },
];

export interface MapAppearance {
  /** A preset id, or 'custom' (then `customGradient`). */
  gradient: string;
  customGradient: { best: string; last: string };
  /** A preset id, or 'custom' (then `customAxis`). */
  axis: string;
  customAxis: AxisEnds;
  shape: MarkerShape;
  /** Hover ring colour; null follows the theme. */
  hover: string | null;
  /** Selection ring colour; null follows the theme's focus colour. */
  selected: string | null;
  /** Colour of the plain (every-passage) points; null follows the theme. */
  plain: string | null;
  /** The colours Colour by gives its categories (source, field, decade, region): a palette id (see mapPalettes.ts). */
  palette: string;
  /** What the map sits on: a background preset id; 'default' follows the theme. */
  background: string;
  /** Colour of the region outlines; null follows the theme (and the region colours when Colour by is map region). */
  outline: string | null;
}

export const DEFAULT_APPEARANCE: MapAppearance = {
  gradient: DEFAULT_GRADIENT,
  customGradient: { best: '#0d366b', last: '#86b6ef' },
  axis: DEFAULT_AXIS,
  customAxis: { negative: '#00838a', positive: '#ff6c2f' },
  shape: 'circle',
  hover: null,
  selected: null,
  plain: null,
  palette: DEFAULT_PALETTE,
  background: DEFAULT_BACKGROUND,
  outline: null,
};

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** `#rgb` or `#rrggbb` (any case) as lower-case `#rrggbb`; null for anything else. */
export function cleanHex(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const m = HEX.exec(v.trim());
  if (!m) return null;
  let h = m[1]!.toLowerCase();
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  return `#${h}`;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** Whatever was stored is checked before it is trusted: unknown ids, shapes and colours fall back to the defaults. */
export function sanitiseAppearance(raw: unknown): MapAppearance {
  const d = DEFAULT_APPEARANCE;
  if (!isObj(raw))
    return { ...d, customGradient: { ...d.customGradient }, customAxis: { ...d.customAxis } };
  const gradient =
    raw.gradient === 'custom' || GRADIENT_PRESETS.some((p) => p.id === raw.gradient)
      ? (raw.gradient as string)
      : d.gradient;
  const axis =
    raw.axis === 'custom' || AXIS_PRESETS.some((p) => p.id === raw.axis)
      ? (raw.axis as string)
      : d.axis;
  const cg = isObj(raw.customGradient) ? raw.customGradient : {};
  const ca = isObj(raw.customAxis) ? raw.customAxis : {};
  const state = (v: unknown) => (v === null || v === undefined ? null : cleanHex(v));
  return {
    gradient,
    customGradient: {
      best: cleanHex(cg.best) ?? d.customGradient.best,
      last: cleanHex(cg.last) ?? d.customGradient.last,
    },
    axis,
    customAxis: {
      negative: cleanHex(ca.negative) ?? d.customAxis.negative,
      positive: cleanHex(ca.positive) ?? d.customAxis.positive,
    },
    shape: (MARKER_SHAPES as readonly unknown[]).includes(raw.shape)
      ? (raw.shape as MarkerShape)
      : d.shape,
    hover: state(raw.hover),
    selected: state(raw.selected),
    plain: state(raw.plain),
    palette: isPaletteId(raw.palette) ? raw.palette : d.palette,
    background: isBackgroundId(raw.background) ? raw.background : d.background,
    outline: state(raw.outline),
  };
}

export function isDefaultAppearance(a: MapAppearance): boolean {
  return JSON.stringify(sanitiseAppearance(a)) === JSON.stringify(DEFAULT_APPEARANCE);
}

function channel(hex: string, i: number): number {
  return parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
}

function mixHex(a: string, b: string, t: number): string {
  const c = (i: number) =>
    Math.round(channel(a, i) + (channel(b, i) - channel(a, i)) * Math.min(Math.max(t, 0), 1));
  return `#${[0, 1, 2].map((i) => c(i).toString(16).padStart(2, '0')).join('')}`;
}

/** `n` evenly spaced colours along the anchors (first and last anchors are the ends). */
export function sampleStops(anchors: readonly string[], n: number): string[] {
  if (anchors.length === 0) return [];
  if (anchors.length === 1 || n <= 1)
    return Array.from({ length: Math.max(n, 1) }, () => anchors[0]!);
  const out: string[] = [];
  for (let k = 0; k < n; k++) {
    const c = (k / (n - 1)) * (anchors.length - 1);
    const i = Math.min(Math.floor(c), anchors.length - 2);
    out.push(mixHex(anchors[i]!, anchors[i + 1]!, c - i));
  }
  return out;
}

/** Steps in the --obs-rank-N properties, and in the legend bar. */
export const RAMP_STEPS = 6;

/** The anchors of the chosen gradient in a theme. A custom gradient is the same in both themes. */
export function gradientAnchors(a: MapAppearance, theme: MapTheme): readonly string[] {
  if (a.gradient === 'custom') return [a.customGradient.best, a.customGradient.last];
  const p = GRADIENT_PRESETS.find((x) => x.id === a.gradient) ?? GRADIENT_PRESETS[0]!;
  return p[theme];
}

export function axisEnds(a: MapAppearance): AxisEnds {
  if (a.axis === 'custom') return { ...a.customAxis };
  const p = AXIS_PRESETS.find((x) => x.id === a.axis) ?? AXIS_PRESETS[0]!;
  return { negative: p.negative, positive: p.positive };
}

export interface MapStyle {
  theme: MapTheme;
  appearance: MapAppearance;
  /** The rank gradient in this theme, best first (always RAMP_STEPS colours). */
  stops: readonly string[];
  axis: AxisEnds;
  shape: MarkerShape;
  hover: string | null;
  selected: string | null;
  plain: string | null;
  /** The category colours of the chosen palette in this theme, in the order categories take them. */
  categories: readonly string[];
  /** The colour behind the map, or null for the theme's own surface. */
  background: string | null;
  outline: string | null;
  /**
   * Inline CSS custom properties for the Observe root: --obs-rank-N, and --obs-hover / --obs-sel / --obs-plain /
   * --obs-bg / --obs-outline when set.
   */
  cssVars: Record<string, string>;
}

export function resolveStyle(raw: MapAppearance, theme: MapTheme): MapStyle {
  const a = sanitiseAppearance(raw);
  const stops = sampleStops(gradientAnchors(a, theme), RAMP_STEPS);
  const cssVars: Record<string, string> = {};
  stops.forEach((hex, i) => (cssVars[`--obs-rank-${i + 1}`] = hex));
  if (a.hover) cssVars['--obs-hover'] = a.hover;
  if (a.selected) cssVars['--obs-sel'] = a.selected;
  if (a.plain) cssVars['--obs-plain'] = a.plain;
  const background = backgroundColour(a.background, theme);
  if (background) cssVars['--obs-bg'] = background;
  if (a.outline) cssVars['--obs-outline'] = a.outline;
  return {
    theme,
    appearance: a,
    stops,
    axis: axisEnds(a),
    shape: a.shape,
    hover: a.hover,
    selected: a.selected,
    plain: a.plain,
    categories: paletteColours(a.palette, theme),
    background,
    outline: a.outline,
    cssVars,
  };
}

// ---------------------------------------------------------------------------------------------- what each setting colours

/** What the map is showing, as far as it decides whether a colour setting is visible. */
export interface AppearanceContext {
  view: '3d' | '2d' | 'overview' | 'axis';
  /** A search has run and its results are on the map. */
  hasResults: boolean;
  /** The search is an axis (A \u2194 B) or arithmetic one: it has two ends the 3D map can tint toward. */
  axisSearch: boolean;
  /** What "Colour by" is set to when it is anything but rank ("source", "gender", ...); null for rank. */
  colourLabel: string | null;
  /** Colour by is the map regions (the Overview then colours the outlines the same way). */
  regionColours?: boolean;
}

/** One setting of the Appearance panel in plain words: what it colours, and whether it shows right now and why not. */
export interface AppearanceNote {
  what: string;
  state: string;
  /** True when the setting is visible on the map now. */
  showing: boolean;
}

const overridden = (c: AppearanceContext, what: string): string =>
  `Not showing now: Colour by is set to ${c.colourLabel}, which ${what}. Set it to rank to see this.`;

/** The Result gradient colours the numbered result markers by rank, and only while Colour by is rank. */
export function gradientNote(c: AppearanceContext): AppearanceNote {
  const what = 'Colours the search results by rank, from the best to the last.';
  if (!c.hasResults) return { what, state: 'Run a search to see it.', showing: false };
  if (c.colourLabel)
    return { what, state: overridden(c, 'takes over the result colours'), showing: false };
  return { what, state: 'Showing on the current results.', showing: true };
}

/** Axis colours tint the 3D map between the two ends of an axis search; nothing else uses them. */
export function axisNote(c: AppearanceContext): AppearanceNote {
  const what =
    'Tints the 3D map and the axis strip between the two ends of an Axis search (calm \u2194 violent).';
  if (!c.axisSearch)
    return {
      what,
      state: 'Run an Axis search to see it. Other searches do not use these colours.',
      showing: false,
    };
  if (c.view !== '3d' && c.view !== 'axis')
    return {
      what,
      state:
        'Not showing now: it is drawn on the 3D map and the axis strip. Switch to 3D or the axis strip to see it.',
      showing: false,
    };
  if (c.colourLabel)
    return { what, state: overridden(c, 'takes over the point colours'), showing: false };
  return { what, state: 'Showing on the current axis search.', showing: true };
}

/** The marker shape is the shape of the numbered result markers. */
export function shapeNote(c: AppearanceContext): AppearanceNote {
  const what = 'The shape of the numbered markers on the search results.';
  return c.hasResults
    ? { what, state: 'Showing on the current results.', showing: true }
    : { what, state: 'Run a search to see it.', showing: false };
}

/** Plain points are every passage that is not a result; a Colour by setting colours them instead. */
export function pointsNote(c: AppearanceContext): AppearanceNote {
  const what =
    'Plain points are the passages that are not results. The rings show when you point at or pick a passage.';
  return c.colourLabel
    ? { what, state: overridden(c, 'colours the points instead'), showing: false }
    : { what, state: 'Showing on the map.', showing: true };
}

/** The palette colours the categories of Colour by; with Colour by on rank there are no categories to colour. */
export function paletteNote(c: AppearanceContext): AppearanceNote {
  const what = 'Colours the groups of "Colour by": sources, a field, a decade or the map regions.';
  return c.colourLabel
    ? { what, state: `Showing: Colour by is ${c.colourLabel}.`, showing: true }
    : {
        what,
        state:
          'Not showing now: Colour by is rank. Set it to source, a field or map region to see it.',
        showing: false,
      };
}

/** The background is behind every view. */
export function backgroundNote(): AppearanceNote {
  return {
    what: 'The colour behind the map, in the 3D map, the Positions view and the Overview.',
    state: 'Showing on the map.',
    showing: true,
  };
}

/** The outline colour is drawn on the region outlines of the Overview, unless Colour by is the map regions. */
export function outlineNote(c: AppearanceContext): AppearanceNote {
  const what = 'The line around each region in the Overview.';
  if (c.view !== 'overview')
    return {
      what,
      state: 'Not showing now: it is drawn in the Overview. Switch to it to see it.',
      showing: false,
    };
  if (c.regionColours)
    return {
      what,
      state:
        'Not showing now: Colour by is map region, which colours the outlines. Set it to something else to see this.',
      showing: false,
    };
  return { what, state: 'Showing in the Overview.', showing: true };
}
