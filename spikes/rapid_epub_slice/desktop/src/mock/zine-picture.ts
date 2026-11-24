// A deterministic gradient "photograph" for zine picture derivatives (GET /v2/zines/assets/{id}); the mock holds no
// image bytes, so every asset id draws its own picture.
import type { MockResponse } from './engine';
import { encodePng } from './util';
import { RISO_CATALOGUE, hexRgb } from '../features/zines/riso';

function hashSeed(s: string): number {
  let h = 2166136261;
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h;
}

/** A deterministic gradient "photograph", or its derivative (mono, one ink with alpha, duotone, separation). */
export function picture(assetId: string, q: Record<string, string>): MockResponse['binary'] {
  const seed = hashSeed(assetId);
  const w = 240;
  const h = 320;
  const px = new Uint8Array(w * h * 4);
  const hue = seed % 360;
  const lum = (x: number, y: number): number => {
    const a = 0.5 + 0.5 * Math.sin((x / w) * 6 + (seed % 7));
    const b = 0.5 + 0.5 * Math.cos((y / h) * 5 + (seed % 5));
    const blob = Math.max(0, 1 - Math.hypot(x / w - 0.5, y / h - 0.45) * 2.2);
    return Math.min(1, 0.25 + 0.35 * a * b + 0.5 * blob);
  };
  const hsl = (l: number): [number, number, number] => {
    const s = 0.55;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const hp = hue / 60;
    const x = c * (1 - Math.abs((hp % 2) - 1));
    const [r, g, b] =
      hp < 1
        ? [c, x, 0]
        : hp < 2
          ? [x, c, 0]
          : hp < 3
            ? [0, c, x]
            : hp < 4
              ? [0, x, c]
              : hp < 5
                ? [x, 0, c]
                : [c, 0, x];
    const m = l - c / 2;
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  };
  const filter = q.filter ?? 'none';
  const sep = q.separate;
  const inkRgb = (id: string) => hexRgb(RISO_CATALOGUE.find((c) => c.id === id)?.hex ?? '#000000');
  const cell = Math.max(3, Number(q.cell ?? 8)) * 0.9;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const L = lum(x, y);
      const o = (y * w + x) * 4;
      let rgba: [number, number, number, number];
      if (sep) {
        const inks = (q.inks ?? sep).split(',');
        const mode = q.mode ?? 'halftone';
        let density = 1 - L;
        if (mode === 'duotone') density = inks[0] === sep ? 1 - L : L;
        if (mode === 'halftone') {
          const gx = (x % cell) / cell - 0.5;
          const gy = (y % cell) / cell - 0.5;
          density = Math.hypot(gx, gy) * 1.6 < density ? 1 : 0;
        }
        const v = Math.round(255 * (1 - density));
        rgba = [v, v, v, 255];
      } else if (filter === 'mono') {
        const v = Math.round(L * 255);
        rgba = [v, v, v, 255];
      } else if (filter.startsWith('riso:')) {
        const [r, g, b] = inkRgb(filter.slice(5));
        rgba = [r, g, b, Math.round((1 - L) * 255)];
      } else if (filter.startsWith('duotone:')) {
        const [a, b2] = filter.slice(8).split(',') as [string, string];
        const A = inkRgb(a);
        const B = inkRgb(b2);
        rgba = [
          Math.round(A[0] + (B[0] - A[0]) * L),
          Math.round(A[1] + (B[1] - A[1]) * L),
          Math.round(A[2] + (B[2] - A[2]) * L),
          255,
        ];
      } else {
        const [r, g, b] = hsl(L);
        rgba = [r, g, b, 255];
      }
      px.set(rgba, o);
    }
  return {
    bytes: encodePng(w, h, px),
    contentType: 'image/png',
    headers: { 'x-derivative': filter !== 'none' || sep ? 'created' : 'none' },
  };
}
