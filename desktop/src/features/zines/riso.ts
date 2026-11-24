// Riso colour model: {ink, tint} <-> screen colour. Ports ink_rgb and nearest_ink from engine/wisp_slice/v2/riso.py so
// the frontend (preview, pickers) and the engine (conversion when riso is switched on) agree exactly.
import type { Colour, InkColour, RisoInkInfo } from './model';
import { DEFAULT_PAPER, isInk } from './model';
import { EFFECT_COLOUR_KEYS as COMPOSE_EFFECT_COLOUR_KEYS } from '../compose/effects/types';

/** Offline copy of the engine catalogue (GET /v2/zines/riso-inks is authoritative). */
export const RISO_CATALOGUE: readonly RisoInkInfo[] = [
  ['black', 'Black', '#000000'],
  ['burgundy', 'Burgundy', '#914E72'],
  ['blue', 'Blue', '#0078BF'],
  ['green', 'Green', '#00A95C'],
  ['medium_blue', 'Medium Blue', '#3255A4'],
  ['bright_red', 'Bright Red', '#F15060'],
  ['federal_blue', 'Federal Blue', '#3D5588'],
  ['purple', 'Purple', '#765BA7'],
  ['teal', 'Teal', '#00838A'],
  ['flat_gold', 'Flat Gold', '#BB8B41'],
  ['hunter_green', 'Hunter Green', '#407060'],
  ['red', 'Red', '#FF665E'],
  ['brown', 'Brown', '#925F52'],
  ['yellow', 'Yellow', '#FFE800'],
  ['marine_red', 'Marine Red', '#D2515E'],
  ['orange', 'Orange', '#FF6C2F'],
  ['fluorescent_pink', 'Fluorescent Pink', '#FF48B0'],
  ['light_gray', 'Light Gray', '#88898A'],
  ['sunflower', 'Sunflower', '#FFB511'],
  ['aqua', 'Aqua', '#5EC8E5'],
  ['fluorescent_orange', 'Fluorescent Orange', '#FF7477'],
  ['mint', 'Mint', '#82D8D5'],
].map(([id, name, hex]) => ({ id: id!, name: name!, hex: hex!, approx: true }));

export const FLUORESCENT = new Set(['fluorescent_pink', 'fluorescent_orange']);

export type Catalogue = ReadonlyMap<string, RisoInkInfo>;
export function catalogueMap(list: readonly RisoInkInfo[] = RISO_CATALOGUE): Catalogue {
  return new Map(list.map((i) => [i.id, i]));
}
const DEFAULT_CAT = catalogueMap();

export function hexRgb(hex: string): [number, number, number] {
  let v = hex.trim().replace('#', '');
  if (v.length === 3) v = [...v].map((c) => c + c).join('');
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}
export function rgbHex(r: number, g: number, b: number): string {
  const h = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`.toUpperCase();
}

/** Screen colour of an ink at a tint on paper: a linear blend, the same preview approximation as the engine. */
/** Python's round(): halves go to the even neighbour, so the port gives the engine's exact colours. */
export function pyRound(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  if (Math.abs(d - 0.5) < 1e-12) return f % 2 === 0 ? f : f + 1;
  return Math.round(x);
}

export function inkRgb(
  ink: string,
  tint: number,
  paper = DEFAULT_PAPER,
  cat: Catalogue = DEFAULT_CAT,
): [number, number, number] {
  const info = cat.get(ink);
  const [r, g, b] = hexRgb(info?.hex ?? '#000000');
  const [pr, pg, pb] = hexRgb(paper);
  const t = Math.max(0, Math.min(1, tint / 100));
  const mix = (p: number, c: number) => pyRound(p + (c - p) * t);
  return [mix(pr, r), mix(pg, g), mix(pb, b)];
}
export function inkHex(
  ink: string,
  tint: number,
  paper = DEFAULT_PAPER,
  cat: Catalogue = DEFAULT_CAT,
): string {
  const [r, g, b] = inkRgb(ink, tint, paper, cat);
  return rgbHex(r, g, b);
}

/** Nearest {ink, tint} (5 % steps) for a hex colour among `inks`; minimum RGB distance on paper, lowest tint wins ties. */
export function nearestInk(
  colour: string,
  inks: readonly string[],
  paper = DEFAULT_PAPER,
  cat: Catalogue = DEFAULT_CAT,
): InkColour {
  const target = hexRgb(colour);
  let best: { d: number; ink: string; tint: number } | null = null;
  for (const ink of inks) {
    for (let tint = 0; tint <= 100; tint += 5) {
      const [r, g, b] = inkRgb(ink, tint, paper, cat);
      const d = (r - target[0]) ** 2 + (g - target[1]) ** 2 + (b - target[2]) ** 2;
      if (best === null || d < best.d - 1e-9) best = { d, ink, tint };
    }
  }
  return best ? { ink: best.ink, tint: best.tint } : { ink: inks[0] ?? 'black', tint: 100 };
}

/** Convert any colour into the zine's ink set (colours already inside are returned unchanged). */
export function toInkColour(
  c: Colour,
  inks: readonly string[],
  paper = DEFAULT_PAPER,
  cat: Catalogue = DEFAULT_CAT,
): InkColour {
  if (isInk(c)) {
    if (inks.includes(c.ink)) return c;
    return nearestInk(inkHex(c.ink, c.tint, paper, cat), inks, paper, cat);
  }
  return nearestInk(c, inks, paper, cat);
}

export interface ColourEnv {
  riso: boolean;
  paper: string;
  cat: Catalogue;
}
export const FREE_ENV: ColourEnv = { riso: false, paper: DEFAULT_PAPER, cat: DEFAULT_CAT };

/** CSS colour for a stored colour. Ink colours resolve through the catalogue on the zine paper. */
export function cssColour(
  c: Colour | null | undefined,
  env: ColourEnv = FREE_ENV,
  fallback = 'currentColor',
): string {
  if (c === null || c === undefined) return fallback;
  if (isInk(c)) return inkHex(c.ink, c.tint, env.paper, env.cat);
  return c;
}

/** Snap a tint to the 5 % steps the pickers offer. */
export function snapTint(t: number): number {
  return Math.max(0, Math.min(100, Math.round(t / 5) * 5));
}

/** Short human text for an ink colour ("Blue 70 %"). */
export function describeColour(c: Colour | null | undefined, cat: Catalogue = DEFAULT_CAT): string {
  if (c === null || c === undefined) return 'None';
  if (isInk(c)) return `${cat.get(c.ink)?.name ?? c.ink} ${c.tint}%`;
  return c.toUpperCase();
}

/** Deterministic misregistration offsets (mm) per ink: 0.1-0.4 mm, fixed per zine so the preview never jitters. */
export function misregistration(
  zineId: string,
  inks: readonly string[],
  amount = 1,
): { x: number; y: number }[] {
  return inks.map((ink, idx) => {
    if (idx === 0) return { x: 0, y: 0 };
    let h = 2166136261;
    for (const ch of `${zineId}:${ink}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    const a = ((h & 0xffff) / 0xffff) * Math.PI * 2;
    const m = 0.1 + (((h >>> 16) & 0xff) / 0xff) * 0.3;
    return {
      x: Math.abs(amount) < 1e-9 ? 0 : Math.cos(a) * m * amount,
      y: Math.abs(amount) < 1e-9 ? 0 : Math.sin(a) * m * amount,
    };
  });
}

const EFFECT_COLOUR_KEYS = new Set<string>(COMPOSE_EFFECT_COLOUR_KEYS);
/** Effects presets are written in free colours; in a riso zine they are remapped to the zine's inks (and tints). */
export function remapEffects<T>(
  value: T,
  inks: readonly string[],
  paper = DEFAULT_PAPER,
  cat: Catalogue = DEFAULT_CAT,
): T {
  if (Array.isArray(value)) return value.map((v) => remapEffects(v, inks, paper, cat)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (EFFECT_COLOUR_KEYS.has(k) && typeof v === 'string' && /^#[0-9a-f]{3,6}$/i.test(v))
        out[k] = nearestInk(v, inks, paper, cat);
      else out[k] = remapEffects(v, inks, paper, cat);
    }
    return out as T;
  }
  return value;
}
