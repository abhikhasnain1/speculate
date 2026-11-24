/**
 * TypeScript mirror of src/styles/tokens.css for canvas and three.js use.
 * tests/unit/ui/tokens.test.ts keeps the two in step and checks WCAG contrast.
 */

export const lightTokens = {
  bg: '#faf8f4',
  sheet: '#ffffff',
  sunken: '#f2efe9',
  ink: '#1c1a17',
  'ink-2': '#57534e',
  'ink-3': '#78716c',
  'ink-disabled': '#a8a29e',
  hairline: 'rgb(28 26 23 / 8%)',
  'hairline-strong': 'rgb(28 26 23 / 16%)',
  hover: 'rgb(28 26 23 / 5%)',
  pressed: 'rgb(28 26 23 / 9%)',
  scrim: 'rgb(28 26 23 / 38%)',
  accent: '#ff48b0',
  'accent-ink': '#1c1a17',
  'accent-text': '#c40f7e',
  'accent-soft': 'rgb(255 72 176 / 12%)',
  focus: '#e0278f',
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
  bg: '#161412',
  sheet: '#1f1c19',
  sunken: '#100e0d',
  ink: '#ede9e3',
  'ink-2': '#b4ada4',
  'ink-3': '#8e877e',
  'ink-disabled': '#5f5953',
  hairline: 'rgb(237 233 227 / 9%)',
  'hairline-strong': 'rgb(237 233 227 / 18%)',
  hover: 'rgb(237 233 227 / 6%)',
  pressed: 'rgb(237 233 227 / 10%)',
  scrim: 'rgb(0 0 0 / 55%)',
  accent: '#ff5fba',
  'accent-ink': '#1c1a17',
  'accent-text': '#ff7cc8',
  'accent-soft': 'rgb(255 95 186 / 16%)',
  focus: '#ff5fba',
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
  display: 'Fraunces',
  mono: 'JetBrains Mono',
} as const;

export const MOTION = { fastMs: 150, ms: 200 } as const;

export function cssVar(name: TokenName): string {
  return `var(--${name})`;
}
