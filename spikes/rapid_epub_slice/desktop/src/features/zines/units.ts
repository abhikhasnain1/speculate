// The unit chain, in one place. A page is laid out in millimetres at a physical size: at 100 % zoom one CSS millimetre
// is 96 / 25.4 screen pixels, which is what a printer's 72 pt per inch comes to as well. Text sizes are stored in u
// (1 % of the page width) so a page scales as a whole; the studio shows and edits them in points.

/** Screen pixels in one millimetre at 100 % zoom (CSS reference pixel: 96 per inch). */
export const PX_PER_MM = 96 / 25.4;
/** Screen pixels in one typographic point at 100 % zoom. */
export const PX_PER_PT = 96 / 72;

export { ptToU, uToPt } from './model';

/** The pixel size a `pt` text has on screen at `zoom` (1 = 100 %). */
export function ptToPx(pt: number, zoom = 1): number {
  return pt * PX_PER_PT * zoom;
}
/** The on-screen width or height in pixels of `mm` of page at `zoom`. */
export function mmToPx(mm: number, zoom = 1): number {
  return mm * PX_PER_MM * zoom;
}
/**
 * A size in points shown to a person. Whole numbers stay whole ("12"); a size typed with two decimals shows both
 * ("7.35"); anything else (a fitted size, say) is rounded to one ("11.9").
 */
export function formatPt(pt: number): string {
  const two = Math.round(pt * 100) / 100;
  if (Math.abs(pt - two) < 1e-3) return String(two); // a word size is kept to 5 decimals of a multiple of the frame's
  const r = Math.round(pt * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}
