import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contrast } from '../../../src/ui/color';
import { lightTokens, nightTokens } from '../../../src/ui/tokens';
import {
  MARKER_TEXT,
  RANK_RAMP,
  markerTextColour,
  rampAt,
  rankColour,
  sourceColour,
  type MarkerTheme,
} from '../../../src/features/observe/lib/palette';
import { markerRadius, placeMarkers } from '../../../src/features/observe/lib/markers';

const THEMES: [MarkerTheme, Record<string, string>][] = [
  ['light', lightTokens],
  ['night', nightTokens],
];
/** Every colour a result marker can be filled with: all rank steps (and 41 in between), and the twelve source inks. */
function fills(theme: MarkerTheme): { name: string; hex: string }[] {
  const out: { name: string; hex: string }[] = [];
  for (let i = 0; i <= 40; i++) out.push({ name: `rank ramp ${i}/40`, hex: rampAt(i / 40, theme) });
  RANK_RAMP[theme].forEach((hex, i) => out.push({ name: `rank stop ${i + 1}`, hex }));
  for (let n = 1; n <= 30; n++)
    out.push({ name: `rank ${n} of 30`, hex: rankColour(n, 30, theme) });
  for (let lane = 0; lane < 12; lane++)
    out.push({ name: `source ${lane}`, hex: sourceColour(lane) });
  return out;
}

describe('result marker contrast, both themes', () => {
  for (const [theme, tk] of THEMES) {
    it(`every rank number reads at 4.5:1 or better on its own marker (${theme})`, () => {
      for (const f of fills(theme)) {
        const text = markerTextColour(f.hex);
        expect(contrast(text, f.hex), `${f.name} ${f.hex} with ${text}`).toBeGreaterThanOrEqual(
          4.5,
        );
      }
    });
    it(`the ring around a marker and the selection ring are 3:1 or better on every surface (${theme})`, () => {
      for (const surface of [tk.sheet!, tk.bg!, tk.sunken!]) {
        expect(contrast(tk.ink!, surface), `ink ring on ${surface}`).toBeGreaterThanOrEqual(3);
        expect(contrast(tk.focus!, surface), `selection ring on ${surface}`).toBeGreaterThanOrEqual(
          3,
        );
        expect(
          contrast(tk['ink-2']!, surface),
          `neighbour lines on ${surface}`,
        ).toBeGreaterThanOrEqual(3);
      }
    });
    it(`the best result stands out from the surface more than the last one (${theme})`, () => {
      const best = rankColour(1, 10, theme);
      const last = rankColour(10, 10, theme);
      expect(contrast(best, tk.sheet!)).toBeGreaterThan(contrast(last, tk.sheet!));
    });
    it(`the least prominent rank step still clears 2:1 on the surface (${theme}, ordinal ramp rule)`, () => {
      for (const hex of RANK_RAMP[theme])
        expect(contrast(hex, tk.sheet!)).toBeGreaterThanOrEqual(2);
    });
  }

  it('the number colour is only ever black or white', () => {
    for (const [theme] of THEMES)
      for (const f of fills(theme))
        expect([MARKER_TEXT.dark, MARKER_TEXT.light]).toContain(markerTextColour(f.hex));
  });

  it('the ramp in observe.css is the same as the one in the code', () => {
    const css = readFileSync('src/features/observe/observe.css', 'utf8');
    for (const [theme] of THEMES) {
      const block =
        theme === 'light'
          ? /:root\s*\{[^}]*--obs-rank-1[^}]*\}/
          : /\[data-theme='night'\][^{]*\{[^}]*--obs-rank-1[^}]*\}/;
      const m = block.exec(css);
      expect(m, `css block for ${theme}`).not.toBeNull();
      RANK_RAMP[theme].forEach((hex, i) =>
        expect(m![0]!.toLowerCase()).toContain(`--obs-rank-${i + 1}: ${hex}`),
      );
    }
  });
});

describe('marker layout', () => {
  it('size falls with rank, and a plain dot is smaller than any numbered marker', () => {
    expect(markerRadius(1, 10, true)).toBeGreaterThan(markerRadius(10, 10, true));
    expect(markerRadius(10, 10, true)).toBeGreaterThan(markerRadius(1, 10, false));
  });
  it('markers closer than the gap lose the worse number, so numbers never overprint', () => {
    const out = placeMarkers([
      { key: 'a', rank: 1, x: 100, y: 100 },
      { key: 'b', rank: 2, x: 108, y: 100 },
      { key: 'c', rank: 3, x: 200, y: 100 },
    ]);
    const lab = Object.fromEntries(out.map((m) => [m.key, m.label]));
    expect(lab).toEqual({ a: true, b: false, c: true });
  });
});
