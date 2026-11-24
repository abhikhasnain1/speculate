// Magnetic snapping for the zine canvas: pure functions in millimetres, no DOM. Targets are page edges and centres,
// margins, guides, other frames' edges and centres, equal spacing and matching size. Holding Ctrl suspends snapping
// in the UI (the caller simply does not call these).

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Axis = 'x' | 'y';
export type SnapKind = 'page' | 'center' | 'margin' | 'guide' | 'edge' | 'gap' | 'size';

/** A line drawn across the page: `pos` on `axis`, spanning `from..to` on the other axis. */
export interface SnapLine {
  axis: Axis;
  pos: number;
  from: number;
  to: number;
  kind: SnapKind;
}
/** A distance label between two things (equal spacing, in mm). */
export interface GapMark {
  axis: Axis;
  /** Where the gap starts and ends along `axis`. */
  from: number;
  to: number;
  /** Position on the other axis where the marker is drawn. */
  at: number;
  label: string;
}
export interface SizeMark {
  axis: Axis;
  rect: Rect;
  label: string;
}
export interface SnapContext {
  page: { w: number; h: number };
  margins?: { left: number; right: number; top: number; bottom: number };
  guides?: { x: readonly number[]; y: readonly number[] };
  others: readonly Rect[];
  /** Snap distance in mm (6 screen px at the current zoom). */
  threshold: number;
}
export interface SnapResult {
  rect: Rect;
  dx: number;
  dy: number;
  lines: SnapLine[];
  gaps: GapMark[];
  sizes: SizeMark[];
  snappedX: boolean;
  snappedY: boolean;
}
export interface Handle {
  /** Which edges move. */
  left?: boolean;
  right?: boolean;
  top?: boolean;
  bottom?: boolean;
}

const EPS = 0.02;
const lo = (r: Rect, a: Axis) => (a === 'x' ? r.x : r.y);
const len = (r: Rect, a: Axis) => (a === 'x' ? r.w : r.h);
const hi = (r: Rect, a: Axis) => lo(r, a) + len(r, a);
const mid = (r: Rect, a: Axis) => lo(r, a) + len(r, a) / 2;
const other = (a: Axis): Axis => (a === 'x' ? 'y' : 'x');

interface Target {
  pos: number;
  kind: SnapKind;
  /** The rect the target belongs to, when it is a frame. */
  from?: Rect;
}

export function fmtMm(v: number): string {
  const r = Math.round(v * 10) / 10;
  return `${Number.isInteger(r) ? r : r.toFixed(1)} mm`;
}

function targets(axis: Axis, ctx: SnapContext): Target[] {
  const size = axis === 'x' ? ctx.page.w : ctx.page.h;
  const out: Target[] = [
    { pos: 0, kind: 'page' },
    { pos: size, kind: 'page' },
    { pos: size / 2, kind: 'center' },
  ];
  const m = ctx.margins;
  if (m) {
    const a = axis === 'x' ? [m.left, size - m.right] : [m.top, size - m.bottom];
    for (const p of a) out.push({ pos: p, kind: 'margin' });
  }
  for (const g of ctx.guides?.[axis] ?? []) out.push({ pos: g, kind: 'guide' });
  for (const o of ctx.others) {
    out.push({ pos: lo(o, axis), kind: 'edge', from: o });
    out.push({ pos: hi(o, axis), kind: 'edge', from: o });
    out.push({ pos: mid(o, axis), kind: 'center', from: o });
  }
  return out;
}

/** Others that overlap `r` across the other axis, sorted along `axis`. */
function neighbours(r: Rect, axis: Axis, others: readonly Rect[]): Rect[] {
  const c = other(axis);
  return others
    .filter((o) => lo(o, c) < hi(r, c) - EPS && hi(o, c) > lo(r, c) + EPS)
    .sort((a, b) => lo(a, axis) - lo(b, axis));
}

/** Positions (of the moving rect's low edge on `axis`) that give equal spacing, with the gap they produce. */
function gapCandidates(
  r: Rect,
  axis: Axis,
  others: readonly Rect[],
): { pos: number; gap: number }[] {
  const ns = neighbours(r, axis, others);
  const out: { pos: number; gap: number }[] = [];
  const l = len(r, axis);
  for (let i = 0; i + 1 < ns.length; i++) {
    const a = ns[i]!;
    const b = ns[i + 1]!;
    const g = lo(b, axis) - hi(a, axis);
    if (g >= l + 0.5) out.push({ pos: (hi(a, axis) + lo(b, axis) - l) / 2, gap: (g - l) / 2 }); // between
    if (g > 0.5) {
      out.push({ pos: hi(b, axis) + g, gap: g }); // continue the rhythm to the far side
      out.push({ pos: lo(a, axis) - g - l, gap: g }); // ...or the near side
    }
  }
  return out;
}

function bestDelta(cands: { d: number }[], thr: number): number | null {
  let best: number | null = null;
  for (const c of cands) {
    if (Math.abs(c.d) <= thr && (best === null || Math.abs(c.d) < Math.abs(best) - 1e-9))
      best = c.d;
  }
  return best;
}

function emptyResult(rect: Rect): SnapResult {
  return { rect, dx: 0, dy: 0, lines: [], gaps: [], sizes: [], snappedX: false, snappedY: false };
}

function collectLines(
  r: Rect,
  ctx: SnapContext,
  edgesOnly?: Partial<Record<Axis, number[]>>,
): SnapLine[] {
  const lines: SnapLine[] = [];
  for (const axis of ['x', 'y'] as Axis[]) {
    const c = other(axis);
    const pts = edgesOnly?.[axis] ?? [lo(r, axis), mid(r, axis), hi(r, axis)];
    for (const t of targets(axis, ctx)) {
      if (!pts.some((p) => Math.abs(p - t.pos) < EPS)) continue;
      let from = lo(r, c);
      let to = hi(r, c);
      if (t.from) {
        from = Math.min(from, lo(t.from, c));
        to = Math.max(to, hi(t.from, c));
      } else {
        from = 0;
        to = c === 'x' ? ctx.page.w : ctx.page.h;
      }
      lines.push({ axis, pos: t.pos, from, to, kind: t.kind });
    }
  }
  return lines;
}

function gapMarks(r: Rect, ctx: SnapContext): GapMark[] {
  const marks: GapMark[] = [];
  for (const axis of ['x', 'y'] as Axis[]) {
    const c = other(axis);
    const ns = neighbours(r, axis, ctx.others);
    const before = [...ns].reverse().find((o) => hi(o, axis) <= lo(r, axis) + EPS);
    const after = ns.find((o) => lo(o, axis) >= hi(r, axis) - EPS);
    const g1 = before ? lo(r, axis) - hi(before, axis) : null;
    const g2 = after ? lo(after, axis) - hi(r, axis) : null;
    const at = mid(r, c);
    if (before && after && g1 !== null && g2 !== null && Math.abs(g1 - g2) < EPS * 2 && g1 > 0.4) {
      marks.push({ axis, from: hi(before, axis), to: lo(r, axis), at, label: fmtMm(g1) });
      marks.push({ axis, from: hi(r, axis), to: lo(after, axis), at, label: fmtMm(g2) });
      continue;
    }
    // Same rhythm as an existing gap between two others?
    for (const [a, b] of [
      [before, ns[ns.indexOf(before as Rect) - 1]],
      [after, ns[ns.indexOf(after as Rect) + 1]],
    ] as const) {
      if (!a || !b) continue;
      const existing =
        Math.abs(lo(a, axis) - hi(b, axis)) < Math.abs(hi(a, axis) - lo(b, axis))
          ? lo(a, axis) - hi(b, axis)
          : lo(b, axis) - hi(a, axis);
      const mine = a === before ? g1 : g2;
      if (mine !== null && existing > 0.4 && Math.abs(existing - mine) < EPS * 2) {
        const [first, second] = lo(a, axis) < lo(b, axis) ? [a, b] : [b, a];
        marks.push({
          axis,
          from: hi(first, axis),
          to: lo(second, axis),
          at: mid(a, c),
          label: fmtMm(existing),
        });
        marks.push(
          a === before
            ? { axis, from: hi(before, axis), to: lo(r, axis), at, label: fmtMm(mine) }
            : { axis, from: hi(r, axis), to: lo(after as Rect, axis), at, label: fmtMm(mine) },
        );
      }
    }
  }
  return marks;
}

/** Snap a rectangle being moved. */
export function snapMove(rect: Rect, ctx: SnapContext): SnapResult {
  const res = emptyResult(rect);
  const d: Record<Axis, number | null> = { x: null, y: null };
  for (const axis of ['x', 'y'] as Axis[]) {
    const pts = [lo(rect, axis), mid(rect, axis), hi(rect, axis)];
    const cands: { d: number }[] = [];
    for (const t of targets(axis, ctx)) for (const p of pts) cands.push({ d: t.pos - p });
    for (const g of gapCandidates(rect, axis, ctx.others))
      cands.push({ d: g.pos - lo(rect, axis) });
    d[axis] = bestDelta(cands, ctx.threshold);
  }
  const out: Rect = { ...rect, x: rect.x + (d.x ?? 0), y: rect.y + (d.y ?? 0) };
  const snapped: SnapResult = {
    ...res,
    rect: out,
    dx: d.x ?? 0,
    dy: d.y ?? 0,
    snappedX: d.x !== null,
    snappedY: d.y !== null,
  };
  if (snapped.snappedX || snapped.snappedY) {
    snapped.lines = collectLines(out, ctx).filter((l) =>
      l.axis === 'x' ? snapped.snappedX : snapped.snappedY,
    );
    snapped.gaps = gapMarks(out, ctx);
  }
  return snapped;
}

/** Snap a rectangle being resized by dragging the edges named in `handle`. Matching another frame's size also snaps. */
export function snapResize(rect: Rect, handle: Handle, ctx: SnapContext, minSize = 1): SnapResult {
  const out: Rect = { ...rect };
  const moving: Record<Axis, ('lo' | 'hi')[]> = {
    x: [...(handle.left ? (['lo'] as const) : []), ...(handle.right ? (['hi'] as const) : [])],
    y: [...(handle.top ? (['lo'] as const) : []), ...(handle.bottom ? (['hi'] as const) : [])],
  };
  const res = emptyResult(out);
  const sizes: SizeMark[] = [];
  const edgePts: Partial<Record<Axis, number[]>> = {};
  for (const axis of ['x', 'y'] as Axis[]) {
    for (const which of moving[axis]) {
      const pos = which === 'lo' ? lo(out, axis) : hi(out, axis);
      const fixed = which === 'lo' ? hi(out, axis) : lo(out, axis);
      const cands: { d: number; size?: Rect }[] = targets(axis, ctx).map((t) => ({
        d: t.pos - pos,
      }));
      for (const o of ctx.others) {
        const want = len(o, axis);
        const target = which === 'lo' ? fixed - want : fixed + want;
        cands.push({ d: target - pos, size: o });
      }
      let best: { d: number; size?: Rect } | null = null;
      for (const c of cands) {
        if (Math.abs(c.d) <= ctx.threshold && (!best || Math.abs(c.d) < Math.abs(best.d) - 1e-9))
          best = c;
      }
      if (!best) continue;
      const next = pos + best.d;
      const newLen = which === 'lo' ? fixed - next : next - fixed;
      if (newLen < minSize) continue;
      if (axis === 'x') {
        if (which === 'lo') {
          out.x = next;
          out.w = fixed - next;
        } else out.w = next - fixed;
        res.snappedX = true;
      } else {
        if (which === 'lo') {
          out.y = next;
          out.h = fixed - next;
        } else out.h = next - fixed;
        res.snappedY = true;
      }
      if (best.size) sizes.push({ axis, rect: best.size, label: fmtMm(len(best.size, axis)) });
      else (edgePts[axis] ??= []).push(next);
    }
  }
  res.rect = out;
  res.dx = out.x - rect.x;
  res.dy = out.y - rect.y;
  res.sizes = sizes;
  res.lines = collectLines(out, ctx, {
    x: edgePts.x ?? [],
    y: edgePts.y ?? [],
  });
  return res;
}

/** Evenly distribute rects along an axis (first and last stay put). Returns new positions by index. */
export function distribute(rects: readonly Rect[], axis: Axis): Rect[] {
  if (rects.length < 3) return rects.map((r) => ({ ...r }));
  const order = rects.map((r, i) => i).sort((a, b) => lo(rects[a]!, axis) - lo(rects[b]!, axis));
  const first = rects[order[0]!]!;
  const last = rects[order[order.length - 1]!]!;
  const total = hi(last, axis) - lo(first, axis);
  const used = order.reduce((s, i) => s + len(rects[i]!, axis), 0);
  const gap = (total - used) / (order.length - 1);
  const out = rects.map((r) => ({ ...r }));
  let cursor = lo(first, axis);
  for (const i of order) {
    if (axis === 'x') out[i]!.x = cursor;
    else out[i]!.y = cursor;
    cursor += len(rects[i]!, axis) + gap;
  }
  return out;
}

export type AlignTo = 'left' | 'centre' | 'right' | 'top' | 'middle' | 'bottom';
/** Align rects to their common bounds (or to the page when only one rect). */
export function align(rects: readonly Rect[], to: AlignTo, page: { w: number; h: number }): Rect[] {
  const bounds =
    rects.length === 1
      ? { x: 0, y: 0, w: page.w, h: page.h }
      : {
          x: Math.min(...rects.map((r) => r.x)),
          y: Math.min(...rects.map((r) => r.y)),
          w: Math.max(...rects.map((r) => r.x + r.w)) - Math.min(...rects.map((r) => r.x)),
          h: Math.max(...rects.map((r) => r.y + r.h)) - Math.min(...rects.map((r) => r.y)),
        };
  return rects.map((r) => {
    const o = { ...r };
    if (to === 'left') o.x = bounds.x;
    if (to === 'centre') o.x = bounds.x + (bounds.w - r.w) / 2;
    if (to === 'right') o.x = bounds.x + bounds.w - r.w;
    if (to === 'top') o.y = bounds.y;
    if (to === 'middle') o.y = bounds.y + (bounds.h - r.h) / 2;
    if (to === 'bottom') o.y = bounds.y + bounds.h - r.h;
    return o;
  });
}
