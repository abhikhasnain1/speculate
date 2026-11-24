/**
 * Riso ink catalogue. The engine ships the authoritative copy at /v2/zines/riso-inks (RISO_INKS);
 * this is the frontend's offline default and must keep the same ids.
 *
 * `hex` is a screen approximation of the printed ink. `approx: true` marks hexes that are our best
 * estimate (inks the plan does not pin); the first nine are the plan's fixed set.
 */
export interface RisoInk {
  id: string;
  name: string;
  hex: string;
  approx: boolean;
}

export const RISO_INKS: readonly RisoInk[] = [
  { id: 'fluorescent_pink', name: 'Fluorescent Pink', hex: '#ff48b0', approx: false },
  { id: 'blue', name: 'Blue', hex: '#0078bf', approx: false },
  { id: 'yellow', name: 'Yellow', hex: '#ffe800', approx: false },
  { id: 'teal', name: 'Teal', hex: '#00838a', approx: false },
  { id: 'orange', name: 'Orange', hex: '#ff6c2f', approx: false },
  { id: 'green', name: 'Green', hex: '#00a95c', approx: false },
  { id: 'purple', name: 'Purple', hex: '#765ba7', approx: false },
  { id: 'burgundy', name: 'Burgundy', hex: '#914e72', approx: false },
  { id: 'black', name: 'Black', hex: '#1c1a17', approx: false },
  { id: 'bright_red', name: 'Bright Red', hex: '#f15060', approx: true },
  { id: 'red', name: 'Red', hex: '#ff665e', approx: true },
  { id: 'sunflower', name: 'Sunflower', hex: '#ffb511', approx: true },
  { id: 'medium_blue', name: 'Medium Blue', hex: '#3255a4', approx: true },
  { id: 'sky_blue', name: 'Sky Blue', hex: '#4982cf', approx: true },
  { id: 'aqua', name: 'Aqua', hex: '#5ec8e5', approx: true },
  { id: 'mint', name: 'Mint', hex: '#82d8d5', approx: true },
  { id: 'fluorescent_green', name: 'Fluorescent Green', hex: '#44d62c', approx: true },
  { id: 'violet', name: 'Violet', hex: '#9d7ad2', approx: true },
  { id: 'brown', name: 'Brown', hex: '#925f52', approx: true },
  { id: 'gray', name: 'Gray', hex: '#88898a', approx: true },
] as const;

export const RISO_INK_BY_ID: Readonly<Record<string, RisoInk>> = Object.fromEntries(
  RISO_INKS.map((i) => [i.id, i]),
);

export const RISO_PAPER = '#f7f3ea';

/** Default zine inks when riso mode is first switched on. */
export const DEFAULT_RISO_INKS: readonly string[] = ['fluorescent_pink', 'blue'];

export function risoInkHex(id: string): string | undefined {
  return RISO_INK_BY_ID[id]?.hex;
}
