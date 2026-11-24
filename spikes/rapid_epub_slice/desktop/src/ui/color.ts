/** Small colour helpers: parsing, compositing, WCAG contrast, tinting. */

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** Parse `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb(r g b / a%)` and `rgba(r, g, b, a)`. */
export function parseColor(input: string): Rgba {
  const s = input.trim().toLowerCase();
  if (s.startsWith('#')) {
    let h = s.slice(1);
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) throw new Error(`bad hex colour: ${input}`);
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
  }
  const m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (!m) throw new Error(`unsupported colour: ${input}`);
  const parts = (m[1] as string).split(/[\s,/]+/).filter(Boolean);
  const num = (p: string | undefined) => Number.parseFloat(p ?? '0');
  const alphaRaw = parts[3];
  let a = 1;
  if (alphaRaw !== undefined) a = alphaRaw.endsWith('%') ? num(alphaRaw) / 100 : num(alphaRaw);
  return { r: num(parts[0]), g: num(parts[1]), b: num(parts[2]), a };
}

export function toHex({ r, g, b }: Rgba): string {
  const h = (v: number) =>
    Math.round(Math.max(0, Math.min(255, v)))
      .toString(16)
      .padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** Composite `fg` over an opaque `bg`. */
export function over(fg: string, bg: string): Rgba {
  const f = parseColor(fg);
  const b = parseColor(bg);
  return {
    r: f.r * f.a + b.r * (1 - f.a),
    g: f.g * f.a + b.g * (1 - f.a),
    b: f.b * f.a + b.b * (1 - f.a),
    a: 1,
  };
}

/** WCAG 2.x relative luminance. */
export function luminance({ r, g, b }: Rgba): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio of `fg` on `bg` (a translucent fg is composited over bg first). */
export function contrast(fg: string, bg: string): number {
  const bgc = over(bg, '#ffffff');
  const l1 = luminance(over(fg, toHex(bgc)));
  const l2 = luminance(bgc);
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

/** Mix `ink` at `tint` percent (0-100) over `paper`. This is the screen simulation of a riso tint. */
export function tint(ink: string, percent: number, paper = '#f7f3ea'): string {
  const t = Math.max(0, Math.min(100, percent)) / 100;
  const i = parseColor(ink);
  const p = parseColor(paper);
  // Riso inks are translucent and multiply into the paper; multiply, then blend by tint.
  const mul = (a: number, b: number) => (a * b) / 255;
  const m = { r: mul(i.r, p.r), g: mul(i.g, p.g), b: mul(i.b, p.b), a: 1 };
  return toHex({
    r: p.r + (m.r - p.r) * t,
    g: p.g + (m.g - p.g) * t,
    b: p.b + (m.b - p.b) * t,
    a: 1,
  });
}
