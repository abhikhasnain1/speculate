/**
 * The Compare board: cards on a grid of COLS columns and rows of ROW_UNITS. All positions and sizes are in grid units,
 * so the layout snaps, survives a resize of the window, and is easy to test. Pure functions, no UI.
 */

export const COLS = 12;
export const MIN_W = 3;
export const MIN_H = 4;
export const DEFAULT_W = 4;
export const DEFAULT_H = 10;
/** A collapsed card shows only its header and takes one row. */
export const COLLAPSED_H = 1;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  collapsed: boolean;
}

export type Layout<K extends string | number = number> = ReadonlyMap<K, Box>;

export function effectiveH(b: Pick<Box, 'h' | 'collapsed'>): number {
  return b.collapsed ? COLLAPSED_H : b.h;
}

export function overlaps(a: Box, b: Box): boolean {
  return (
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + effectiveH(b) && b.y < a.y + effectiveH(a)
  );
}

/** Keeps a box inside the board and above the minimum size. */
export function clampBox(b: Box): Box {
  const w = Math.min(Math.max(Math.round(b.w), MIN_W), COLS);
  const h = Math.max(Math.round(b.h), MIN_H);
  const x = Math.min(Math.max(Math.round(b.x), 0), COLS - w);
  const y = Math.max(Math.round(b.y), 0);
  return { x, y, w, h, collapsed: b.collapsed };
}

/**
 * Makes room: `anchor` stays exactly where it is and every other card that would overlap something already placed
 * moves down until it fits. Cards are visited top to bottom, so the order on the board is kept.
 */
export function resolve<K extends string | number>(boxes: Map<K, Box>, anchor?: K): Map<K, Box> {
  const out = new Map<K, Box>();
  const placed: Box[] = [];
  if (anchor !== undefined && boxes.has(anchor)) {
    const a = boxes.get(anchor)!;
    out.set(anchor, a);
    placed.push(a);
  }
  const rest = [...boxes.entries()]
    .filter(([k]) => k !== anchor)
    .sort((p, q) => p[1].y - q[1].y || p[1].x - q[1].x);
  for (const [k, b] of rest) {
    let box = b;
    for (;;) {
      const hit = placed.find((p) => overlaps(box, p));
      if (!hit) break;
      box = { ...box, y: hit.y + effectiveH(hit) };
    }
    out.set(k, box);
    placed.push(box);
  }
  // keep the caller's key order
  const ordered = new Map<K, Box>();
  for (const k of boxes.keys()) ordered.set(k, out.get(k)!);
  return ordered;
}

/** The first free spot for a new card, scanning rows from the top. */
export function firstFree(boxes: Iterable<Box>, w = DEFAULT_W, h = DEFAULT_H): Box {
  const list = [...boxes];
  const bottom = list.reduce((m, b) => Math.max(m, b.y + effectiveH(b)), 0);
  for (let y = 0; y <= bottom; y++)
    for (let x = 0; x + w <= COLS; x++) {
      const box: Box = { x, y, w, h, collapsed: false };
      if (!list.some((b) => overlaps(box, b))) return box;
    }
  return { x: 0, y: bottom, w, h, collapsed: false };
}

/** Moves one card and pushes the others aside. */
export function moveTo<K extends string | number>(
  layout: Map<K, Box>,
  id: K,
  x: number,
  y: number,
): Map<K, Box> {
  const b = layout.get(id);
  if (!b) return layout;
  const next = new Map(layout);
  next.set(id, clampBox({ ...b, x, y }));
  return resolve(next, id);
}

/** Resizes one card (its top-left corner stays) and pushes the others aside. */
export function resizeTo<K extends string | number>(
  layout: Map<K, Box>,
  id: K,
  w: number,
  h: number,
): Map<K, Box> {
  const b = layout.get(id);
  if (!b) return layout;
  const next = new Map(layout);
  next.set(id, clampBox({ ...b, w, h }));
  return resolve(next, id);
}

export function setCollapsed<K extends string | number>(
  layout: Map<K, Box>,
  id: K,
  collapsed: boolean,
): Map<K, Box> {
  const b = layout.get(id);
  if (!b || b.collapsed === collapsed) return layout;
  const next = new Map(layout);
  next.set(id, { ...b, collapsed });
  return resolve(next, id);
}

/** Lays every card out again in reading order, three to a row. */
export function tidy<K extends string | number>(keys: readonly K[]): Map<K, Box> {
  const out = new Map<K, Box>();
  const perRow = Math.floor(COLS / DEFAULT_W);
  keys.forEach((k, i) => {
    out.set(k, {
      x: (i % perRow) * DEFAULT_W,
      y: Math.floor(i / perRow) * DEFAULT_H,
      w: DEFAULT_W,
      h: DEFAULT_H,
      collapsed: false,
    });
  });
  return out;
}

/** Board height in rows. */
export function rowsUsed(boxes: Iterable<Box>): number {
  let m = 0;
  for (const b of boxes) m = Math.max(m, b.y + effectiveH(b));
  return m;
}

/** A pixel distance on the board as whole grid units. */
export function unitsFor(px: number, unitPx: number): number {
  return unitPx > 0 ? Math.round(px / unitPx) : 0;
}

export function describeBox(b: Box): string {
  return `column ${b.x + 1}, row ${b.y + 1}, ${b.w} wide, ${effectiveH(b)} tall`;
}
