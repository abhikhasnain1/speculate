import { RISO_INK_BY_ID } from '../../../ui/riso';
import { contrast, parseColor } from '../../../ui/color';
import { lightTokens, nightTokens } from '../../../ui/tokens';

/**
 * Whole-map palettes (package 2C): the colours for the categories of "Colour by" (source, field, decade, region), and
 * the backgrounds the map can sit on. Pure data and checks: `appearance.ts` stores the choice, `useMapStyle` resolves it
 * for the theme that is showing, and a unit test holds every palette to the rules below in light and night.
 *
 * Rules (the unit test `map-palettes.test.ts`): every category colour of the checked palettes is 3:1 or better against
 * every background of its theme (the 3:1 of WCAG non-text contrast); a palette that claims to be colour-blind safe has
 * every pair of its colours at least {@link CVD_SAFE_MIN} apart (CIELAB distance) as seen with protanopia, deuteranopia
 * and tritanopia. The default palette is the riso inks the app has always used: they are not held to the contrast rule
 * (some are pale on white), which is why every colour on the map also has its name in the legend.
 */
export type PaletteTheme = 'light' | 'night';

export interface CategoryPalette {
  id: string;
  name: string;
  /** One plain sentence under the name. */
  note: string;
  /** Held to the 3:1 contrast rule against every background. The default riso inks are not. */
  checked: boolean;
  light: readonly string[];
  night: readonly string[];
}

const RISO_ORDER = [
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
const RISO = RISO_ORDER.map((id) => RISO_INK_BY_ID[id]!.hex);

export const DEFAULT_PALETTE = 'riso';

export const CATEGORY_PALETTES: readonly CategoryPalette[] = [
  {
    id: 'riso',
    name: 'Riso inks',
    note: 'The twelve inks of the zines. Bright and varied; a few are pale on white.',
    checked: false,
    light: RISO,
    night: RISO,
  },
  {
    id: 'safe',
    name: 'Easy to tell apart',
    note: 'Eight colours chosen to stay apart for the common kinds of colour blindness.',
    checked: true,
    light: ['#b67c06', '#153551', '#03766a', '#7a6b42', '#1179f9', '#992a04', '#e326b1', '#56101d'],
    night: ['#eca406', '#4addfa', '#04a65a', '#f2fda1', '#0664da', '#c63405', '#c33a89', '#dcb4b2'],
  },
  {
    id: 'earth',
    name: 'Earth',
    note: 'Eight muted, natural colours. Calm to look at, clear on the page.',
    checked: true,
    light: ['#9a4a1f', '#8a6d00', '#4f7a28', '#2d7d74', '#3a5f9a', '#7a4a96', '#a83f5f', '#6b6258'],
    night: ['#e0875a', '#d4b13c', '#93c25d', '#58bfb2', '#7fa3e0', '#b992db', '#e07a98', '#b8b0a4'],
  },
  {
    id: 'strong',
    name: 'Strong',
    note: 'Eight saturated colours with the most contrast against the page.',
    checked: true,
    light: ['#c4161c', '#0a52c6', '#0c7a3a', '#8a2fb0', '#a65200', '#006f8e', '#b01e6e', '#222222'],
    night: ['#ff6b6b', '#6aa6ff', '#4fd17f', '#c68bff', '#ffa24d', '#3ed6e8', '#ff7ac0', '#f2f2f2'],
  },
];

/** A palette by id; anything unknown is the default. */
export function paletteById(id: string | null | undefined): CategoryPalette {
  return CATEGORY_PALETTES.find((p) => p.id === id) ?? CATEGORY_PALETTES[0]!;
}

export const isPaletteId = (v: unknown): v is string =>
  typeof v === 'string' && CATEGORY_PALETTES.some((p) => p.id === v);

/** The colours of a palette in a theme, in the order categories take them. */
export function paletteColours(
  id: string | null | undefined,
  theme: PaletteTheme,
): readonly string[] {
  return paletteById(id)[theme];
}

// ---------------------------------------------------------------------------------------------- backgrounds
export interface BackgroundPreset {
  id: string;
  name: string;
  /** The colour behind the map in each theme. */
  light: string;
  night: string;
}

/** What "Default" means: the app's own surface. */
export const DEFAULT_BACKGROUND = 'default';

/**
 * Backgrounds are quiet, near-neutral surfaces, so every ink and every checked palette keeps its contrast on them.
 * Light and night each have their own colour for a preset (a "Dusk" that is pale in light and deep in night).
 */
export const BACKGROUND_PRESETS: readonly BackgroundPreset[] = [
  { id: DEFAULT_BACKGROUND, name: 'Default', light: lightTokens.sheet, night: nightTokens.sheet },
  { id: 'paper', name: 'Paper', light: '#faf8f4', night: '#161412' },
  { id: 'mist', name: 'Mist', light: '#eef2f6', night: '#0f1824' },
  { id: 'dusk', name: 'Dusk', light: '#f1edf5', night: '#14111f' },
];

export const isBackgroundId = (v: unknown): v is string =>
  typeof v === 'string' && BACKGROUND_PRESETS.some((b) => b.id === v);

/** The colour behind the map, or null for the default (the CSS then follows the theme itself). */
export function backgroundColour(
  id: string | null | undefined,
  theme: PaletteTheme,
): string | null {
  if (!id || id === DEFAULT_BACKGROUND) return null;
  return BACKGROUND_PRESETS.find((b) => b.id === id)?.[theme] ?? null;
}

/** Every colour the map can sit on in a theme (the default surface included). */
export function backgroundsOf(theme: PaletteTheme): string[] {
  return BACKGROUND_PRESETS.map((b) => b[theme]);
}

// ---------------------------------------------------------------------------------------------- colour-blind checks
/** CIELAB distance under which two colours are hard to tell apart at a glance; the safe palette stays above it. */
export const CVD_SAFE_MIN = 15;

export type Deficiency = 'protanopia' | 'deuteranopia' | 'tritanopia';
export const DEFICIENCIES: readonly Deficiency[] = ['protanopia', 'deuteranopia', 'tritanopia'];

/** Machado, Oliveira and Fernandes (2009), full severity, applied to linear RGB. */
const MACHADO: Record<Deficiency, readonly (readonly number[])[]> = {
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritanopia: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};

const toLinear = (v: number): number => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (v: number): number => {
  const c = Math.min(1, Math.max(0, v));
  return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
};

/** The colour as a reader with the deficiency sees it (as [r, g, b], 0 to 255). */
export function simulate(hex: string, kind: Deficiency | null): [number, number, number] {
  const { r, g, b } = parseColor(hex);
  if (!kind) return [r, g, b];
  const lin = [toLinear(r), toLinear(g), toLinear(b)];
  const m = MACHADO[kind];
  return m.map((row) => fromLinear(row[0]! * lin[0]! + row[1]! * lin[1]! + row[2]! * lin[2]!)) as [
    number,
    number,
    number,
  ];
}

function lab([r, g, b]: [number, number, number]): [number, number, number] {
  const [lr, lg, lb] = [toLinear(r), toLinear(g), toLinear(b)];
  const x = (0.4124 * lr + 0.3576 * lg + 0.1805 * lb) / 0.95047;
  const y = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
  const z = (0.0193 * lr + 0.1192 * lg + 0.9505 * lb) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

/** CIELAB distance between two colours as seen with `kind` (null: ordinary colour vision). */
export function colourDistance(a: string, b: string, kind: Deficiency | null = null): number {
  const [l1, a1, b1] = lab(simulate(a, kind));
  const [l2, a2, b2] = lab(simulate(b, kind));
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

/** The smallest distance between any two colours of the list, as seen with `kind`. */
export function minDistance(colours: readonly string[], kind: Deficiency | null = null): number {
  let m = Infinity;
  for (let i = 0; i < colours.length; i++)
    for (let j = i + 1; j < colours.length; j++)
      m = Math.min(m, colourDistance(colours[i]!, colours[j]!, kind));
  return m;
}

/** The smallest distance over ordinary vision and the three deficiencies: how well the colours stay apart for everyone. */
export function worstDistance(colours: readonly string[]): number {
  return Math.min(minDistance(colours), ...DEFICIENCIES.map((d) => minDistance(colours, d)));
}

/** Whether a colour list stays apart under every deficiency (the badge the panel shows is this, not a claim). */
export const isColourBlindSafe = (colours: readonly string[]): boolean =>
  worstDistance(colours) >= CVD_SAFE_MIN;

/** The lowest contrast ratio of a colour list against a set of surfaces. */
export function lowestContrast(colours: readonly string[], surfaces: readonly string[]): number {
  let m = Infinity;
  for (const c of colours) for (const s of surfaces) m = Math.min(m, contrast(c, s));
  return m;
}
