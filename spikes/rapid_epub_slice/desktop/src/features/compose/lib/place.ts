// Where the word panel sits: under the current word's line, or over it when there is no room under, and always on
// screen. It never covers the line of the word it belongs to.

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Placement {
  left: number;
  top: number;
  side: 'below' | 'above';
}

export const PANEL_GAP = 10;
const EDGE = 8;

/**
 * `anchor` is the current word's rectangle and `bounds` the visible part of the sheet (both in viewport pixels),
 * `view` the window. The room is the sheet's visible area first, then the whole window; when neither holds the panel,
 * the side with more room wins and the panel is pulled onto the window (the only case where it can cover the line).
 */
export function placePanel(args: {
  anchor: Box;
  size: { w: number; h: number };
  bounds: Box;
  view: { w: number; h: number };
  gap?: number;
}): Placement {
  const { anchor, size, bounds, view } = args;
  const gap = args.gap ?? PANEL_GAP;
  const win: Box = { left: 0, top: 0, right: view.w, bottom: view.h };
  const room = (b: Box) => ({
    below: Math.min(b.bottom, win.bottom - EDGE) - anchor.bottom - gap,
    above: anchor.top - gap - Math.max(b.top, win.top + EDGE),
  });
  let side: 'below' | 'above' | null = null;
  for (const b of [bounds, win]) {
    const r = room(b);
    if (r.below >= size.h) {
      side = 'below';
      break;
    }
    if (r.above >= size.h) {
      side = 'above';
      break;
    }
  }
  if (!side) {
    const r = room(win);
    side = r.below >= r.above ? 'below' : 'above';
  }
  let top = side === 'below' ? anchor.bottom + gap : anchor.top - gap - size.h;
  top = Math.max(EDGE, Math.min(top, view.h - size.h - EDGE));
  const maxLeft = Math.max(EDGE, view.w - size.w - EDGE);
  const left = Math.max(EDGE, Math.min(anchor.left, maxLeft));
  return { left, top, side };
}

/** True when the word is scrolled out of the visible part of the sheet (the panel waits for it to come back). */
export function outOfView(anchor: Box, bounds: Box): boolean {
  return anchor.bottom < bounds.top || anchor.top > bounds.bottom;
}
