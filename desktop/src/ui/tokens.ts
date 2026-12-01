/**
 * TypeScript mirror of src/styles/tokens.css for canvas and three.js use.
 * tests/unit/ui/tokens.test.ts keeps the two in step and checks WCAG contrast.
 */

export const lightTokens = {
  bg: '#f2f0ea',
  sheet: '#fbfaf6',
  sunken: '#e5e2d9',
  ink: '#0b0b0f',
  'ink-2': '#3a3a44',
  'ink-3': '#5e5e69',
  'ink-disabled': '#9a9aa3',
  hairline: 'rgb(11 11 15 / 14%)',
  'hairline-strong': 'rgb(11 11 15 / 36%)',
  hover: 'rgb(11 11 15 / 5%)',
  pressed: 'rgb(11 11 15 / 10%)',
  scrim: 'rgb(11 11 15 / 42%)',
  accent: '#5b32d6',
  'accent-ink': '#fbfaf6',
  'accent-text': '#5b32d6',
  'accent-soft': 'rgb(91 50 214 / 12%)',
  focus: '#5b32d6',
  highlight: '#c6ff3d',
  'highlight-ink': '#0b0b0f',
  'mark-bg': '#c6ff3d',
  'mark-ink': '#0b0b0f',
  cta: '#0b0b0f',
  'cta-ink': '#c6ff3d',
  meter: '#0b0b0f',
  success: '#1f7a4d',
  'success-bg': '#e4f3ea',
  'success-fg': '#14532d',
  warning: '#b45309',
  'warning-bg': '#fef1d6',
  'warning-fg': '#7a3e05',
  danger: '#c62828',
  'danger-bg': '#fde8e6',
  'danger-fg': '#8e1b1b',
  'danger-on': '#ffffff',
  info: '#0b6aa8',
  'info-bg': '#e3f0f9',
  'info-fg': '#0b4f80',
} as const;

export type TokenName = keyof typeof lightTokens;

export const nightTokens: Record<TokenName, string> = {
  bg: '#0b0b0f',
  sheet: '#121219',
  sunken: '#07070a',
  ink: '#f2f0ea',
  'ink-2': '#b9b9c6',
  'ink-3': '#8f8f9d',
  'ink-disabled': '#5a5a66',
  hairline: 'rgb(242 240 234 / 13%)',
  'hairline-strong': 'rgb(242 240 234 / 30%)',
  hover: 'rgb(242 240 234 / 6%)',
  pressed: 'rgb(242 240 234 / 11%)',
  scrim: 'rgb(0 0 0 / 62%)',
  accent: '#a78bfa',
  'accent-ink': '#0b0b0f',
  'accent-text': '#a78bfa',
  'accent-soft': 'rgb(167 139 250 / 16%)',
  focus: '#c6ff3d',
  highlight: '#c6ff3d',
  'highlight-ink': '#0b0b0f',
  'mark-bg': 'rgb(0 0 0 / 0%)',
  'mark-ink': '#c6ff3d',
  cta: '#c6ff3d',
  'cta-ink': '#0b0b0f',
  meter: '#c6ff3d',
  success: '#4cc38a',
  'success-bg': '#14301f',
  'success-fg': '#8fe0b7',
  warning: '#f0a54b',
  'warning-bg': '#36260f',
  'warning-fg': '#f6c987',
  danger: '#ff7a70',
  'danger-bg': '#3a1815',
  'danger-fg': '#ffaaa3',
  'danger-on': '#1c1a17',
  info: '#5fb4ec',
  'info-bg': '#12293a',
  'info-fg': '#9dd2f6',
};

export const tokens: Record<'light' | 'night', Record<TokenName, string>> = {
  light: lightTokens,
  night: nightTokens,
};

/** Effect palettes: three swatches each, plus the CSS variable prefix (`--fx-<id>-1..3`). */
export interface EffectPalette {
  id: string;
  name: string;
  colors: readonly [string, string, string];
}

export const EFFECT_PALETTES: readonly EffectPalette[] = [
  { id: 'riso', name: 'Riso', colors: ['#ff48b0', '#0078bf', '#ffe800'] },
  { id: 'ink', name: 'Ink', colors: ['#1c1a17', '#914e72', '#00838a'] },
  { id: 'botanical', name: 'Botanical', colors: ['#00a95c', '#00838a', '#c8962e'] },
  { id: 'neon-night', name: 'Neon night', colors: ['#ff48b0', '#ffe800', '#00e5ff'] },
  { id: 'archive', name: 'Archive', colors: ['#8b5e3c', '#475569', '#b91c1c'] },
] as const;

/** Type scale in px. */
export const TYPE_SCALE = [12, 13, 14, 16, 18, 22, 28, 36, 48] as const;

export const FONT_FAMILIES = {
  ui: 'Inter',
  read: 'Newsreader',
  display: 'Archivo Black',
  mono: 'JetBrains Mono',
} as const;

/** Data colours for categories on the map, in order (--data-night / --data-light): violet and lime lead. */
export const DATA_COLOURS: Record<'light' | 'night', readonly string[]> = {
  light: ['#5b32d6', '#5e8a00', '#0b0b0f', '#00808a', '#c2185b', '#b25e00', '#1f4fd8', '#0e7a4b'],
  night: ['#a78bfa', '#c6ff3d', '#f2f0ea', '#5ce1e6', '#ff5caa', '#ffb547', '#5c8dff', '#3ddc97'],
};

export const MOTION = { fastMs: 150, ms: 200 } as const;

export function cssVar(name: TokenName): string {
  return `var(--${name})`;
}
