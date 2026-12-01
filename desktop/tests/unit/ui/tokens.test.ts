import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrast, over, parseColor } from '../../../src/ui/color';
import { lightTokens, nightTokens, EFFECT_PALETTES, TYPE_SCALE } from '../../../src/ui/tokens';
import type { TokenName } from '../../../src/ui/tokens';
import { RISO_INKS } from '../../../src/ui/riso';

const css = readFileSync(join(process.cwd(), 'src/styles/tokens.css'), 'utf8');

function block(selectorStart: string): Record<string, string> {
  const start = css.indexOf(selectorStart);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  const out: Record<string, string> = {};
  for (const m of css.slice(open + 1, close).matchAll(/--([a-z0-9-]+):\s*([^;]+);/g))
    out[m[1] as string] = (m[2] as string).trim();
  return out;
}

const canon = (v: string) => {
  const c = parseColor(v);
  return `${c.r},${c.g},${c.b},${Math.round(c.a * 1000) / 1000}`;
};

describe('tokens.css mirrors tokens.ts', () => {
  const light = block(":root,\n[data-theme='light']");
  const night = block("[data-theme='night']");
  it.each(Object.keys(lightTokens) as TokenName[])('%s', (name) => {
    expect(canon(light[name] as string)).toBe(canon(lightTokens[name]));
    expect(canon(night[name] as string)).toBe(canon(nightTokens[name]));
  });
  it('defines every token in both themes and nothing extra in TS', () => {
    expect(Object.keys(nightTokens).sort()).toEqual(Object.keys(lightTokens).sort());
    for (const n of Object.keys(lightTokens)) {
      expect(light[n], `light --${n}`).toBeDefined();
      expect(night[n], `night --${n}`).toBeDefined();
    }
  });
  it('exposes the riso inks and effect palettes as CSS variables', () => {
    const consts = block(':root {\n  /* riso ink catalogue');
    for (const ink of RISO_INKS.slice(0, 9)) {
      expect(consts[`riso-${ink.id.replace(/_/g, '-')}`], ink.id).toBeDefined();
    }
    for (const p of EFFECT_PALETTES) {
      p.colors.forEach((c, i) => {
        expect(consts[`fx-${p.id}-${i + 1}`], `${p.id}-${i + 1}`).toBe(c);
      });
    }
  });
  it('has the plan type scale', () => {
    expect([...TYPE_SCALE]).toEqual([12, 13, 14, 16, 18, 22, 28, 36, 48]);
  });
});

/** [foreground token, background token, minimum ratio]. 4.5 for text, 3 for UI graphics. */
const TEXT = 4.5;
const GRAPHIC = 3;
const PAIRS: ReadonlyArray<[TokenName, TokenName, number]> = [
  ['ink', 'bg', TEXT],
  ['ink', 'sheet', TEXT],
  ['ink', 'sunken', TEXT],
  ['ink-2', 'bg', TEXT],
  ['ink-2', 'sheet', TEXT],
  ['ink-2', 'sunken', TEXT],
  ['ink-3', 'bg', TEXT],
  ['ink-3', 'sheet', TEXT],
  ['accent-text', 'bg', TEXT],
  ['accent-text', 'sheet', TEXT],
  ['accent-ink', 'accent', TEXT],
  ['danger-on', 'danger', TEXT],
  ['danger', 'bg', TEXT],
  ['danger', 'sheet', TEXT],
  ['success-fg', 'success-bg', TEXT],
  ['warning-fg', 'warning-bg', TEXT],
  ['danger-fg', 'danger-bg', TEXT],
  ['info-fg', 'info-bg', TEXT],
  ['success', 'bg', GRAPHIC],
  ['warning', 'bg', GRAPHIC],
  ['info', 'bg', GRAPHIC],
  ['focus', 'bg', GRAPHIC],
  ['focus', 'sheet', GRAPHIC],
  ['accent', 'bg', 1.5], // fills carry a label; the accent is never the only cue
  ['hairline-strong', 'sheet', 1.2],
  ['cta-ink', 'cta', TEXT],
  ['mark-ink', 'bg', TEXT],
  ['mark-ink', 'sheet', TEXT],
  ['meter', 'bg', GRAPHIC],
  ['meter', 'sheet', GRAPHIC],
];

describe.each([
  ['light', lightTokens],
  ['night', nightTokens],
] as const)('WCAG contrast: %s', (_name, t) => {
  it.each(PAIRS)('%s on %s >= %s', (fg, bg, min) => {
    const ratio = contrast(t[fg], t[bg]);
    expect(ratio, `${fg} on ${bg} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(min);
  });
  it('ink on the selected-row wash and accent badge stays readable', () => {
    for (const ground of [t.bg, t.sheet]) {
      const wash = over(t['accent-soft'], ground);
      const hex = `#${[wash.r, wash.g, wash.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
      expect(contrast(t.ink, hex)).toBeGreaterThanOrEqual(TEXT);
      expect(contrast(t['ink-2'], hex)).toBeGreaterThanOrEqual(TEXT);
    }
  });
  it('a marked word on its fill stays readable', () => {
    const ground = over(t['mark-bg'], t.sheet);
    const hex = `#${[ground.r, ground.g, ground.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
    expect(contrast(t['mark-ink'], hex)).toBeGreaterThanOrEqual(TEXT);
  });
  it('nothing that carries meaning is lighter than #78716C on paper (light theme)', () => {
    if (_name === 'light')
      expect(contrast(t['ink-3'], t.bg)).toBeGreaterThanOrEqual(
        contrast('#78716c', '#faf8f4') - 0.01,
      );
  });
});

describe('contrast helper', () => {
  it('matches known WCAG values', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 1);
  });
});
