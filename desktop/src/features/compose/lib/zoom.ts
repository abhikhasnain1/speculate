// The sheet's zoom. The sheet is laid out at its zoom (CSS `zoom`), never scaled as a bitmap, so text stays sharp.

export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 8;
/** The steps of the zoom buttons and Ctrl+plus / Ctrl+minus. */
export const ZOOM_STEPS = [
  0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6, 8,
] as const;

export function clampZoom(z: number): number {
  if (!Number.isFinite(z)) return 1;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 1000) / 1000));
}

/** The next step above (dir 1) or below (dir -1) the current zoom. */
export function stepZoom(current: number, dir: 1 | -1): number {
  const eps = 0.0005;
  if (dir === 1) return ZOOM_STEPS.find((s) => s > current + eps) ?? ZOOM_MAX;
  for (let i = ZOOM_STEPS.length - 1; i >= 0; i--) {
    const s = ZOOM_STEPS[i] as number;
    if (s < current - eps) return s;
  }
  return ZOOM_MIN;
}

/** The zoom factor of one wheel event with Ctrl held (or a trackpad pinch, which arrives the same way). */
export function wheelFactor(deltaY: number, deltaMode = 0): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  const capped = Math.max(-240, Math.min(240, px));
  return Math.exp(-capped * 0.0022);
}

/** "150", "150%" and "1.5x" all mean 150 %. Returns the zoom factor, or null when the text is not a number. */
export function parseZoomInput(text: string): number | null {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*(%|x|×)?\s*$/i.exec(text);
  if (!m) return null;
  const n = Number((m[1] as string).replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0) return null;
  const factor = m[2] && m[2] !== '%' ? n : n / 100;
  return clampZoom(factor);
}

export function formatZoom(z: number): string {
  return `${Math.round(z * 100)}%`;
}

/**
 * The scroll offset that keeps the point under the pointer still while the zoom changes. `unit` is the point on the
 * sheet in unzoomed units, `anchor` where it must stay on screen, `sheetLeft`/`sheetTop` where the sheet now starts.
 */
export function scrollForAnchor(args: {
  scroll: number;
  sheetStart: number;
  unit: number;
  zoom: number;
  anchor: number;
}): number {
  const wanted = args.anchor - args.unit * args.zoom;
  return args.scroll + (args.sheetStart - wanted);
}

/** The zoom at which a sheet of `sheetUnits` (unzoomed) fills `available` pixels. */
export function fitZoom(available: number, sheetUnits: number): number {
  if (!(available > 0) || !(sheetUnits > 0)) return 1;
  return clampZoom(available / sheetUnits);
}
