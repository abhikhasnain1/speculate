// Pure page operations behind every studio command (arrange, group, duplicate, align...). No DOM, no store.
import type { Box, Frame, Page } from './model';
import { relinkCopies } from './contextLinks';
import { boxFromMm, boxToMm, byZ, legalBox, newId, normaliseZ, round } from './model';
import { align, distribute } from './snap';
import type { AlignTo, Rect } from './snap';

type Patch = Partial<Frame> | ((f: Frame) => Partial<Frame>);

export function withFrames(page: Page, frames: Frame[]): Page {
  return { ...page, frames: normaliseZ(frames) };
}

export function updateFrames(page: Page, ids: readonly string[], patch: Patch): Page {
  const set = new Set(ids);
  return {
    ...page,
    frames: page.frames.map((f) =>
      set.has(f.id) ? ({ ...f, ...(typeof patch === 'function' ? patch(f) : patch) } as Frame) : f,
    ),
  };
}

export function topZ(page: Page): number {
  return page.frames.reduce((m, f) => Math.max(m, f.z), -1);
}

export function addFrame(page: Page, frame: Frame): Page {
  return withFrames(page, [...page.frames, { ...frame, z: topZ(page) + 1 }]);
}

export function removeFrames(page: Page, ids: readonly string[]): Page {
  const set = new Set(ids);
  return withFrames(
    page,
    page.frames.filter((f) => !set.has(f.id)),
  );
}

/** Selection expanded to whole groups. */
export function expandGroups(page: Page, ids: readonly string[]): string[] {
  const groups = new Set(
    page.frames.filter((f) => ids.includes(f.id) && f.group).map((f) => f.group),
  );
  return page.frames
    .filter((f) => ids.includes(f.id) || (f.group && groups.has(f.group)))
    .map((f) => f.id);
}

export function duplicateFrames(
  page: Page,
  ids: readonly string[],
  offset = 0.03,
): { page: Page; ids: string[] } {
  const src = byZ(page.frames).filter((f) => ids.includes(f.id));
  const groupMap = new Map<string, string>();
  const idMap = new Map<string, string>();
  const made: Frame[] = src.map((f) => {
    let group = f.group;
    if (group) {
      if (!groupMap.has(group)) groupMap.set(group, newId('g'));
      group = groupMap.get(group)!;
    }
    const id = newId('f');
    idMap.set(f.id, id);
    return {
      ...structuredClone(f),
      id,
      group,
      box: legalBox({ ...f.box, x: f.box.x + offset, y: f.box.y + offset }),
      locked: false,
    };
  });
  const copies = relinkCopies(made, idMap);
  let next = page;
  for (const c of copies) next = addFrame(next, c);
  return { page: next, ids: copies.map((c) => c.id) };
}

/**
 * Frames copied from any page or zine, put on this page as new frames (new ids, groups kept together, unlocked) at the
 * top of the stack. `offset` moves them off the original, as a duplicate is.
 */
export function pasteFrames(
  page: Page,
  frames: readonly Frame[],
  offset = 0,
): { page: Page; ids: string[] } {
  const groupMap = new Map<string, string>();
  const idMap = new Map<string, string>();
  const made: Frame[] = byZ([...frames]).map((f) => {
    let group = f.group;
    if (group) {
      if (!groupMap.has(group)) groupMap.set(group, newId('g'));
      group = groupMap.get(group)!;
    }
    const id = newId('f');
    idMap.set(f.id, id);
    return {
      ...structuredClone(f),
      id,
      group,
      box: legalBox(
        { ...f.box, x: f.box.x + offset, y: f.box.y + offset },
        f.type === 'shape' && f.kind === 'line',
      ),
      locked: false,
    } as Frame;
  });
  const copies = relinkCopies(made, idMap);
  let next = page;
  for (const c of copies) next = addFrame(next, c);
  return { page: next, ids: copies.map((c) => c.id) };
}

export type ReorderHow = 'forward' | 'backward' | 'front' | 'back';
export function reorder(page: Page, ids: readonly string[], how: ReorderHow): Page {
  const list = byZ(page.frames);
  const sel = new Set(ids);
  let out = list.slice();
  if (how === 'front')
    out = [...list.filter((f) => !sel.has(f.id)), ...list.filter((f) => sel.has(f.id))];
  else if (how === 'back')
    out = [...list.filter((f) => sel.has(f.id)), ...list.filter((f) => !sel.has(f.id))];
  else if (how === 'forward') {
    for (let i = out.length - 2; i >= 0; i--) {
      if (sel.has(out[i]!.id) && !sel.has(out[i + 1]!.id))
        [out[i], out[i + 1]] = [out[i + 1]!, out[i]!];
    }
  } else {
    for (let i = 1; i < out.length; i++) {
      if (sel.has(out[i]!.id) && !sel.has(out[i - 1]!.id))
        [out[i], out[i - 1]] = [out[i - 1]!, out[i]!];
    }
  }
  return { ...page, frames: out.map((f, z) => ({ ...f, z })) };
}

/** Move one frame to a position in the z list (0 = back). Used by drag in the layers panel. */
export function moveToIndex(page: Page, id: string, index: number): Page {
  const list = byZ(page.frames);
  const from = list.findIndex((f) => f.id === id);
  if (from < 0) return page;
  const [item] = list.splice(from, 1);
  list.splice(Math.max(0, Math.min(list.length, index)), 0, item!);
  return { ...page, frames: list.map((f, z) => ({ ...f, z })) };
}

export function groupFrames(page: Page, ids: readonly string[], groupId = newId('g')): Page {
  if (ids.length < 2) return page;
  return updateFrames(page, ids, { group: groupId });
}
export function ungroupFrames(page: Page, ids: readonly string[]): Page {
  const groups = new Set(
    page.frames.filter((f) => ids.includes(f.id) && f.group).map((f) => f.group),
  );
  return {
    ...page,
    frames: page.frames.map((f) => (f.group && groups.has(f.group) ? { ...f, group: null } : f)),
  };
}

function boxesOf(page: Page, ids: readonly string[]) {
  return page.frames.filter((f) => ids.includes(f.id));
}
function withBoxes(page: Page, boxes: Map<string, Box>): Page {
  return {
    ...page,
    frames: page.frames.map((f) => {
      const b = boxes.get(f.id);
      return b ? ({ ...f, box: legalBox(b, f.type === 'shape' && f.kind === 'line') } as Frame) : f;
    }),
  };
}

export function alignFrames(page: Page, ids: readonly string[], to: AlignTo): Page {
  const frames = boxesOf(page, ids);
  if (!frames.length) return page;
  const out = align(
    frames.map((f) => f.box),
    to,
    { w: 1, h: 1 },
  );
  return withBoxes(page, new Map(frames.map((f, i) => [f.id, out[i]!])));
}
export function distributeFrames(page: Page, ids: readonly string[], axis: 'x' | 'y'): Page {
  const frames = boxesOf(page, ids);
  if (frames.length < 3) return page;
  const out = distribute(
    frames.map((f) => f.box),
    axis,
  );
  return withBoxes(page, new Map(frames.map((f, i) => [f.id, out[i]!])));
}
export function matchSize(
  page: Page,
  ids: readonly string[],
  how: 'w' | 'h' | 'both',
  referenceId?: string,
): Page {
  const frames = boxesOf(page, ids);
  const ref = frames.find((f) => f.id === referenceId) ?? frames[frames.length - 1];
  if (!ref || frames.length < 2) return page;
  return withBoxes(
    page,
    new Map(
      frames.map((f) => [
        f.id,
        { ...f.box, w: how === 'h' ? f.box.w : ref.box.w, h: how === 'w' ? f.box.h : ref.box.h },
      ]),
    ),
  );
}
export function setBoxes(page: Page, boxes: ReadonlyMap<string, Box>): Page {
  return withBoxes(page, new Map(boxes));
}
export function nudge(page: Page, ids: readonly string[], dx: number, dy: number): Page {
  return withBoxes(
    page,
    new Map(
      boxesOf(page, ids)
        .filter((f) => !f.locked)
        .map((f) => [f.id, { ...f.box, x: round(f.box.x + dx), y: round(f.box.y + dy) }]),
    ),
  );
}

/** Style copy/paste: everything except identity, geometry and content. */
const STYLE_KEYS = [
  'opacity',
  'fill',
  'stroke',
  'stroke_w',
  'radius',
  'valign',
  'padding',
  'columns',
  'block',
  'effects',
  'filter',
  'fit',
] as const;
export function copyStyle(f: Frame): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of STYLE_KEYS)
    if (k in f) out[k] = structuredClone((f as unknown as Record<string, unknown>)[k]);
  return out;
}
export function pasteStyle(
  page: Page,
  ids: readonly string[],
  style: Record<string, unknown>,
): Page {
  return updateFrames(page, ids, (f) => {
    const patch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(style)) if (k in f) patch[k] = structuredClone(v);
    return patch as Partial<Frame>;
  });
}

/** Pages: reorder, duplicate, insert. Page and frame ids stay unique. */
export function duplicatePage(page: Page): Page {
  const copy = structuredClone(page);
  const groups = new Map<string, string>();
  const idMap = new Map<string, string>();
  const made = copy.frames.map((f) => {
    let group = f.group;
    if (group) {
      if (!groups.has(group)) groups.set(group, newId('g'));
      group = groups.get(group)!;
    }
    const id = newId('f');
    idMap.set(f.id, id);
    return { ...f, id, group };
  });
  return { ...copy, id: newId('pg'), frames: relinkCopies(made, idMap) };
}
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const out = list.slice();
  const [item] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(out.length, to)), 0, item as T);
  return out;
}

/** The box of a rotated frame's outline, in mm: what a group of frames is measured by. */
export function outlineMm(f: Frame, pageMm: { w: number; h: number }): Rect {
  const b = boxToMm(f.box, pageMm);
  const r = ((f.rotation || 0) * Math.PI) / 180;
  if (!r) return b;
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const w = Math.abs(b.w * Math.cos(r)) + Math.abs(b.h * Math.sin(r));
  const h = Math.abs(b.w * Math.sin(r)) + Math.abs(b.h * Math.cos(r));
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}
/** The bounding box of several frames, in mm. */
export function unionMm(frames: readonly Frame[], pageMm: { w: number; h: number }): Rect {
  const o = frames.map((f) => outlineMm(f, pageMm));
  const x0 = Math.min(...o.map((b) => b.x));
  const y0 = Math.min(...o.map((b) => b.y));
  const x1 = Math.max(...o.map((b) => b.x + b.w));
  const y1 = Math.max(...o.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** An angle as the equivalent one in (-180, 180]: 190 becomes -170. */
function wrap180(n: number): number {
  const r = ((n % 360) + 360) % 360;
  return r > 180 ? r - 360 : r;
}

/**
 * Turn several frames together by the given angle about the middle of their bounding box (what dragging the group's rotate
 * handle does): each frame's own middle moves round that point and the frame turns with it. Locked frames stay put.
 */
export function rotateFrames(
  page: Page,
  ids: readonly string[],
  degrees: number,
  pageMm: { w: number; h: number },
): Page {
  const set = new Set(ids);
  const moving = page.frames.filter((f) => set.has(f.id) && !f.locked);
  if (!moving.length || !degrees) return page;
  const u = unionMm(moving, pageMm);
  const cx = u.x + u.w / 2;
  const cy = u.y + u.h / 2;
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const next = new Map<string, Frame>();
  for (const f of moving) {
    const b = boxToMm(f.box, pageMm);
    const vx = b.x + b.w / 2 - cx;
    const vy = b.y + b.h / 2 - cy;
    const nx = cx + vx * cos - vy * sin;
    const ny = cy + vx * sin + vy * cos;
    next.set(f.id, {
      ...f,
      box: boxFromMm({ x: nx - b.w / 2, y: ny - b.h / 2, w: b.w, h: b.h }, pageMm),
      rotation: Math.round(wrap180((f.rotation || 0) + degrees) * 10) / 10,
    } as Frame);
  }
  return { ...page, frames: page.frames.map((f) => next.get(f.id) ?? f) };
}
