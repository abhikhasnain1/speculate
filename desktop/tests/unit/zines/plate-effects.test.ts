// F72: in the riso separations the blue plate carried the pink highlights. A mark's colour (often the theme's default
// pink, never chosen) must go to the plate of its own ink; the other plates get a colour with no ink in it.
import { describe, expect, it } from 'vitest';
import { withAlpha } from '../../../src/features/compose/effects';
import { makeEnv } from '../../../src/features/zines/render/env';
import { inkHex } from '../../../src/features/zines/riso';
import type { Layer } from '../../../src/features/zines/render/env';
import { resolveVariantEffects } from '../../../src/features/zines/render/variantEffects';

const riso = { enabled: true, inks: ['federal_blue', 'fluorescent_pink'], paper: '#F7F3EA' };
const plate = (ink: string, kind: Layer['kind'] = 'separation') =>
  makeEnv({
    zineId: 'z',
    pageW: 69,
    pageH: 94.5,
    riso,
    layer: { ink, kind, inks: riso.inks, halftone: true },
  });
// a variant that never chose a mark colour: the engine's default highlight pink comes from the theme
const variant = { format: { block: {}, runs: [] }, mark_theme: 'block' } as never;
const alphaOf = (hex: string) => (hex.length === 9 ? parseInt(hex.slice(7), 16) : 255);

describe('effects drawn plate by plate', () => {
  it('the pink highlight is on the pink plate only', () => {
    const blue = resolveVariantEffects(plate('federal_blue'), variant, []);
    const pink = resolveVariantEffects(plate('fluorescent_pink'), variant, []);
    expect(alphaOf(blue.marks.color)).toBe(0);
    expect(alphaOf(pink.marks.color)).toBe(255);
    expect(pink.marks.color).toBe('#000000'); // a separation prints black
  });

  it('a mark the creator coloured in an ink goes to that ink', () => {
    const blueMark = [{ marks: { style: 'underline', color: { ink: 'federal_blue', tint: 100 } } }];
    expect(
      alphaOf(resolveVariantEffects(plate('federal_blue'), variant, blueMark).marks.color),
    ).toBe(255);
    expect(
      alphaOf(resolveVariantEffects(plate('fluorescent_pink'), variant, blueMark).marks.color),
    ).toBe(0);
  });

  it('the preview layers get the same split, in the ink colour', () => {
    const pink = resolveVariantEffects(plate('fluorescent_pink', 'preview'), variant, []);
    const blue = resolveVariantEffects(plate('federal_blue', 'preview'), variant, []);
    expect(alphaOf(pink.marks.color)).toBe(255);
    expect(pink.marks.color).not.toBe('#000000');
    expect(alphaOf(blue.marks.color)).toBe(0);
  });

  it('passages are split the same way', () => {
    const blue = resolveVariantEffects(plate('federal_blue'), variant, []);
    const pink = resolveVariantEffects(plate('fluorescent_pink'), variant, []);
    // the theme's default passage colour is a blue: it lands on exactly one plate
    expect([alphaOf(blue.passages.color), alphaOf(pink.passages.color)].sort()).toEqual([0, 255]);
  });

  it('drawn whole (the reader PDF), the colours are the inks of the zine', () => {
    const whole = makeEnv({ zineId: 'z', pageW: 69, pageH: 94.5, riso });
    expect(resolveVariantEffects(whole, variant, []).marks.color).toBe('#FF48B0');
    // Compose's orange ink bleed prints in the nearest ink, not in orange
    const orange = {
      format: { block: { effects: { marks: { style: 'ink_bleed', color: '#ff6c2f' } } }, runs: [] },
    };
    const c = resolveVariantEffects(whole, orange as never, []).marks.color.toUpperCase();
    expect(c).not.toBe('#FF6C2F');
    const pinkTints = Array.from({ length: 101 }, (_, t) =>
      inkHex('fluorescent_pink', t, riso.paper),
    );
    const blueTints = Array.from({ length: 101 }, (_, t) => inkHex('federal_blue', t, riso.paper));
    expect([...pinkTints, ...blueTints]).toContain(c);
  });

  it('outside a Riso zine nothing changes', () => {
    const plain = makeEnv({ zineId: 'z', pageW: 69, pageH: 94.5 });
    expect(resolveVariantEffects(plain, variant, []).marks.color).toBe('#ff48b0');
  });

  it('a plate without the ink gets no grain or shadow (no light screen under the words)', () => {
    const rough = [{ marks: { style: 'ink_bleed', color: '#ff48b0', grain: 0.6, shadow: 6 } }];
    const blue = resolveVariantEffects(plate('federal_blue'), variant, rough);
    const pink = resolveVariantEffects(plate('fluorescent_pink'), variant, rough);
    expect([blue.marks.grain, blue.marks.shadow]).toEqual([0, 0]);
    expect([pink.marks.grain, pink.marks.shadow]).toEqual([0.6, 6]);
  });

  it('a colour with no ink in it stays invisible when an alpha is applied', () => {
    expect(withAlpha('#ffffff00', 0.85)).toBe('#ffffff00');
    expect(withAlpha('#ff48b0', 0.5)).toBe('#ff48b080');
  });
});

describe('effects the creator coloured in an ink (after Apply inks)', () => {
  const pinkMark = [
    { marks: { style: 'cite_sup', color: { ink: 'fluorescent_pink', tint: 100 } } },
    { passages: { color: { ink: 'fluorescent_pink', tint: 100 } } },
  ];
  it('lands on its own plate, whichever ink comes first', () => {
    for (const kind of ['separation', 'preview'] as const) {
      const pink = resolveVariantEffects(plate('fluorescent_pink', kind), variant, pinkMark);
      const blue = resolveVariantEffects(plate('federal_blue', kind), variant, pinkMark);
      expect(alphaOf(pink.marks.color), `${kind} pink plate marks`).toBe(255);
      expect(alphaOf(blue.marks.color), `${kind} blue plate marks`).toBe(0);
      expect(alphaOf(pink.passages.color), `${kind} pink plate passages`).toBe(255);
      expect(alphaOf(blue.passages.color), `${kind} blue plate passages`).toBe(0);
    }
  });
});
