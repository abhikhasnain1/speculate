// Contrasting ink. Text on a coloured fill must switch ink with the fill (review note: highlighted text kept light ink
// on yellow in night). Everything here is pure and works for both app themes and for a zine's own paper.
import { contrast, parseColor } from '../../../ui/color';
import type { RenderContext } from './types';

export const DARK_INK = '#1c1a17';
export const LIGHT_INK = '#ffffff';

function hex(n: number): string {
  return Math.round(Math.max(0, Math.min(255, n)))
    .toString(16)
    .padStart(2, '0');
}

/** `fill` drawn at `alpha` with the given blend over `ground`, as an opaque "#rrggbb". */
export function fillOnGround(
  fill: string,
  alpha: number,
  ground: string,
  blend: 'normal' | 'multiply' | 'screen' = 'normal',
): string {
  const f = parseColor(fill);
  const g = parseColor(ground);
  const a = Math.max(0, Math.min(1, alpha)) * f.a;
  const mix = (fc: number, gc: number) => {
    let blended = fc;
    if (blend === 'multiply') blended = (fc * gc) / 255;
    else if (blend === 'screen') blended = 255 - ((255 - fc) * (255 - gc)) / 255;
    return gc + (blended - gc) * a;
  };
  return `#${hex(mix(f.r, g.r))}${hex(mix(f.g, g.g))}${hex(mix(f.b, g.b))}`;
}

/** Whichever of the dark and light inks reads better on `background`. */
export function inkFor(background: string): string {
  return contrast(DARK_INK, background) >= contrast(LIGHT_INK, background) ? DARK_INK : LIGHT_INK;
}

/** Ink for text sitting on a translucent fill over the context's ground. */
export function inkOnFill(
  fill: string,
  alpha: number,
  ctx: RenderContext,
  blend: 'normal' | 'multiply' | 'screen' = 'normal',
): string {
  return inkFor(fillOnGround(fill, alpha, ctx.ground, blend));
}

/** CSS for a user highlight (the format bar's highlight colour): the background and an ink that stays readable. */
export function highlightStyle(fill: string): { backgroundColor: string; color: string } {
  let safe = fill;
  try {
    parseColor(fill);
  } catch {
    safe = '#ffe800';
  }
  return { backgroundColor: safe, color: inkFor(safe) };
}

/**
 * Hex colour with alpha, "#rrggbbaa". A colour that already carries an alpha keeps it (the two multiply), so a fully
 * transparent colour (an ink that is not on this plate) stays invisible. Falls back to the input when it is not a hex colour.
 */
export function withAlpha(colour: string, alpha: number): string {
  try {
    const c = parseColor(colour);
    return `#${hex(c.r)}${hex(c.g)}${hex(c.b)}${hex(Math.max(0, Math.min(1, alpha)) * c.a * 255)}`;
  } catch {
    return colour;
  }
}

const MIN_CONTRAST = 4.5;

/**
 * The alpha to draw `fill` at (at least `alpha`) so that the best ink on it reaches 4.5:1. A translucent fill over a
 * dark ground gets muddy; raising its alpha restores the colour and the contrast.
 */
export function legibleFill(
  fill: string,
  alpha: number,
  ctx: RenderContext,
  blend: 'normal' | 'multiply' | 'screen' = 'normal',
): { alpha: number; ink: string } {
  let a = Math.max(0, Math.min(1, alpha));
  for (;;) {
    const bg = fillOnGround(fill, a, ctx.ground, blend);
    const ink = inkFor(bg);
    if (contrast(ink, bg) >= MIN_CONTRAST || a >= 1) return { alpha: a, ink };
    a = Math.min(1, a + 0.05);
  }
}

/** A faded text colour that still reads: `colour` at `opacity` over `ground`, raised until it reaches 4.5:1. */
export function fadedColour(colour: string, opacity: number, ground: string): string {
  const target = contrast(colour, ground) >= MIN_CONTRAST ? colour : inkFor(ground);
  let t = Math.max(0, Math.min(1, opacity));
  for (;;) {
    const c = fillOnGround(target, t, ground);
    if (contrast(c, ground) >= MIN_CONTRAST || t >= 1) return c;
    t = Math.min(1, t + 0.05);
  }
}
