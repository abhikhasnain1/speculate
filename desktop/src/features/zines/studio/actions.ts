// Studio actions: every command the keyboard, toolbars, menus and the command palette share. Each one is a single
// undoable commit on the document store.
import type { Box, Frame, Page, TextLike } from '../model';
import {
  byZ,
  legalBox,
  newCompContextFrame,
  newCompositionFrame,
  newContextFrame,
  newImageFrame,
  newShapeFrame,
  newTextFrame,
} from '../model';
import { relinkCopies } from '../contextLinks';
import * as ops from '../ops';
import { matchComposePages, withoutOwnLook } from '../matchCompose';
import type { AlignTo } from '../snap';
import { selectedFrames, useDoc, useView } from '../store';
import type { ShapeKind } from '../store';
import { blankPage, finishedSize, newId } from '../model';
import { toast } from '../../../ui';

const doc = () => useDoc.getState();

/** The composition a new Context frame describes: the selected one, else the only one on the page. */
function defaultLinkTarget(): string | null {
  const page = doc().pages[doc().pageIndex];
  const comps = page?.frames.filter((f) => f.type === 'composition') ?? [];
  const picked = comps.find((f) => doc().selection.includes(f.id));
  return (picked ?? (comps.length === 1 ? comps[0] : undefined))?.id ?? null;
}

export function currentPage(): Page | undefined {
  const s = doc();
  return s.pages[s.pageIndex];
}
function editPage(
  label: string,
  fn: (p: Page) => Page,
  opts?: { coalesce?: string; select?: string[] },
): void {
  const s = doc();
  const i = s.pageIndex;
  s.commit(
    label,
    (pages) => {
      const p = pages[i];
      if (!p) return pages;
      const n = fn(p);
      if (n === p) return pages;
      return pages.map((x, k) => (k === i ? n : x));
    },
    opts,
  );
}
function ids(): string[] {
  return doc().selection;
}
/** Locked frames are not editable by any command: a lock is a promise that nothing moves or changes. */
function isLocked(id: string): boolean {
  return !!currentPage()?.frames.find((f) => f.id === id)?.locked;
}
/** Like `editPage`, for a page named by id: the page may no longer be the current one (a picture finished uploading). */
function editPageById(
  pageId: string,
  label: string,
  fn: (p: Page) => Page,
  opts?: { select?: string[] },
): boolean {
  const s = doc();
  const i = s.pages.findIndex((p) => p.id === pageId);
  if (i < 0) return false;
  const before = s.pages;
  s.commit(
    label,
    (pages) => {
      const p = pages[i];
      if (!p) return pages;
      const n = fn(p);
      return n === p ? pages : pages.map((x, k) => (k === i ? n : x));
    },
    { select: opts?.select, pageIndex: s.pageIndex },
  );
  return doc().pages !== before;
}
function unlockedIds(): string[] {
  const page = currentPage();
  return selectedFrames(doc())
    .filter((f) => !f.locked)
    .map((f) => f.id)
    .filter((id) => page?.frames.some((f) => f.id === id));
}

/** Frames copied with Ctrl+C: kept for the session, so they paste onto any page of any zine. */
let frameClipboard: { frames: Frame[]; pageId: string; pastes: number; text: string } | null = null;
export function hasCopiedFrames(): boolean {
  return frameClipboard !== null && frameClipboard.frames.length > 0;
}
/** The plain-text form of the copied frames: what other apps get when you paste there, and how a paste here knows the clipboard is still ours. */
export function copiedFramesText(): string {
  return frameClipboard?.text ?? '';
}
function plainText(frames: readonly Frame[]): string {
  const words = frames.flatMap((f) => {
    if (f.type === 'text') return [f.delta?.text ?? ''];
    if (f.type === 'composition' || f.type === 'context' || f.type === 'comp_context')
      return [f.name];
    return [];
  });
  const text = words.filter((w) => w.trim()).join('\n\n');
  return text || frames.map((f) => f.name).join(', ');
}

export const act = {
  /** Header and menu Undo/Redo close a text editor first: it would otherwise write its old text back on the next key. */
  undo() {
    useView.getState().set({ editingId: null });
    doc().undo();
  },
  redo() {
    useView.getState().set({ editingId: null });
    doc().redo();
  },
  update(
    patch: Partial<Frame> | ((f: Frame) => Partial<Frame>),
    label = 'Edit',
    coalesce?: string,
    target?: string[],
  ) {
    const t = (target ?? ids()).filter((id) => !isLocked(id));
    if (!t.length) return;
    editPage(label, (p) => ops.updateFrames(p, t, patch), {
      coalesce: coalesce ? `${coalesce}:${t.join(',')}` : undefined,
    });
  },
  /**
   * Match Compose: the frame shows its composition as Compose does now (latest revision, no effects or text look of its
   * own). One undoable step, across pages when linked Context frames sit elsewhere. `latest`: variant id to newest revision.
   */
  matchCompose(frameId: string, latest: ReadonlyMap<string, number>) {
    if (isLocked(frameId)) return;
    doc().commit('Match Compose', (pages) => matchComposePages(pages, frameId, latest));
  },
  setBoxes(boxes: Map<string, Box>, label = 'Move', coalesce?: string) {
    const free = new Map([...boxes].filter(([id]) => !isLocked(id)));
    if (!free.size) return;
    editPage(label, (p) => ops.setBoxes(p, free), { coalesce });
  },
  nudge(dx: number, dy: number) {
    const u = unlockedIds();
    if (!u.length) return;
    editPage('Nudge', (p) => ops.nudge(p, u, dx, dy), { coalesce: 'nudge' });
  },
  remove() {
    const sel = ids().filter((id) => !currentPage()?.frames.find((f) => f.id === id)?.locked);
    if (!sel.length) return;
    editPage('Delete', (p) => ops.removeFrames(p, sel), { select: [] });
  },
  /** Take one frame off the page by id (the selection is not involved). A locked frame stays: unlock it first. */
  removeFrame(id: string) {
    if (isLocked(id)) {
      toast({ title: 'That frame is locked. Unlock it in the layers list to remove it.' });
      return;
    }
    editPage('Delete', (p) => ops.removeFrames(p, [id]), {
      select: doc().selection.filter((x) => x !== id),
    });
  },
  duplicate() {
    const sel = ids();
    if (!sel.length) return;
    let created: string[] = [];
    const s = doc();
    s.commit('Duplicate', (pages) => {
      const p = pages[s.pageIndex];
      if (!p) return pages;
      const r = ops.duplicateFrames(p, ops.expandGroups(p, sel));
      created = r.ids;
      return pages.map((x, k) => (k === s.pageIndex ? r.page : x));
    });
    if (created.length) doc().select(created);
  },
  /** Copy the selected frames (whole groups) for pasting on this or any other page, or in another zine. */
  copyFrames(): boolean {
    const page = currentPage();
    if (!page) return false;
    const sel = ops.expandGroups(page, ids());
    const frames = page.frames.filter((f) => sel.includes(f.id));
    if (!frames.length) return false;
    frameClipboard = {
      frames: structuredClone(frames),
      pageId: page.id,
      pastes: 0,
      text: plainText(frames),
    };
    return true;
  },
  /** Cut: copy the selected frames, then take them off the page. Locked frames are copied but stay. */
  cut(): boolean {
    if (!act.copyFrames()) return false;
    act.remove();
    return true;
  },
  /** Text from another app becomes a text frame in the middle of the page. */
  pasteText(text: string): string | null {
    const t = text.replace(/\r\n?/g, '\n').trim();
    if (!t) return null;
    const lines = t.split('\n').length;
    const h = Math.min(0.6, 0.08 + lines * 0.045);
    const frame = newTextFrame(legalBox({ x: 0.1, y: 0.5 - h / 2, w: 0.8, h }), t);
    act.add(frame);
    return frame.id;
  },
  /** Paste the copied frames onto the current page. On the page they came from each paste steps off a little. */
  pasteFrames(): boolean {
    const clip = frameClipboard;
    const s = doc();
    const page = s.pages[s.pageIndex];
    if (!clip || !page) return false;
    const samePage = clip.pageId === page.id;
    clip.pastes += 1;
    const offset = samePage ? 0.03 * clip.pastes : 0.03 * (clip.pastes - 1);
    let created: string[] = [];
    s.commit('Paste', (pages) => {
      const p = pages[s.pageIndex];
      if (!p) return pages;
      const r = ops.pasteFrames(p, clip.frames, offset);
      created = r.ids;
      return pages.map((x, k) => (k === s.pageIndex ? r.page : x));
    });
    if (created.length) doc().select(created);
    return created.length > 0;
  },
  reorder(how: ops.ReorderHow) {
    const sel = ids();
    if (!sel.length) return;
    editPage(
      how === 'front'
        ? 'Bring to front'
        : how === 'back'
          ? 'Send to back'
          : how === 'forward'
            ? 'Bring forward'
            : 'Send backward',
      (p) => ops.reorder(p, sel, how),
    );
  },
  group() {
    const sel = ids();
    if (sel.length < 2) return;
    editPage('Group', (p) => ops.groupFrames(p, sel));
  },
  ungroup() {
    editPage('Ungroup', (p) => ops.ungroupFrames(p, ids()));
  },
  align(to: AlignTo) {
    const sel = unlockedIds();
    if (!sel.length) return;
    editPage('Align', (p) => ops.alignFrames(p, sel, to));
  },
  distribute(axis: 'x' | 'y') {
    const sel = unlockedIds();
    if (sel.length < 3) return;
    editPage('Distribute', (p) => ops.distributeFrames(p, sel, axis));
  },
  matchSize(how: 'w' | 'h' | 'both') {
    const sel = unlockedIds();
    if (sel.length < 2) return;
    editPage('Match size', (p) => ops.matchSize(p, sel, how));
  },
  lock(on: boolean, target?: string[]) {
    const t = target ?? ids();
    if (!t.length) return;
    editPage(on ? 'Lock' : 'Unlock', (p) => ops.updateFrames(p, t, { locked: on }));
  },
  /** Turn the selected frames together by this many degrees about the middle of the group (the group's rotate handle, typed). */
  rotateSelection(degrees: number) {
    const zine = doc().zine;
    if (!zine || !ids().length) return;
    const size = finishedSize(zine);
    editPage('Rotate', (p) => ops.rotateFrames(p, ids(), degrees, size), {
      coalesce: `rot:${ids().join(',')}`,
    });
  },
  hide(on: boolean, target?: string[]) {
    const t = target ?? ids();
    if (!t.length) return;
    editPage(on ? 'Hide' : 'Show', (p) => ops.updateFrames(p, t, { hidden: on }), {
      select: on ? doc().selection.filter((x) => !t.includes(x)) : undefined,
    });
  },
  rename(id: string, name: string) {
    editPage('Rename', (p) => ops.updateFrames(p, [id], { name }));
  },
  moveLayer(id: string, index: number) {
    editPage('Reorder layers', (p) => ops.moveToIndex(p, id, index));
  },
  setGuides(axis: 'x' | 'y', list: number[]) {
    editPage('Guides', (p) => ({
      ...p,
      guides: {
        ...p.guides,
        [axis]: [...new Set(list.map((v) => Math.round(v * 10000) / 10000))].sort((a, b) => a - b),
      },
    }));
  },
  setBackground(patch: Partial<Page['background']>) {
    editPage('Page background', (p) => ({ ...p, background: { ...p.background, ...patch } }));
  },
  add(frame: Frame, select = true) {
    editPage(`Add ${frame.name.toLowerCase()}`, (p) => ops.addFrame(p, frame), {
      select: select ? [frame.id] : undefined,
    });
  },
  create(
    tool: 'text' | 'composition' | 'context' | 'comp_context' | 'image' | 'shape',
    box: Box,
    shape: ShapeKind = 'rect',
    ink?: string,
  ): Frame {
    const b = legalBox(box, tool === 'shape' && shape === 'line');
    const riso = doc().zine?.riso;
    const colour = riso?.enabled && riso.inks[0] ? { ink: riso.inks[0], tint: 100 } : '#111111';
    const frame: Frame =
      tool === 'text'
        ? newTextFrame(b)
        : tool === 'composition'
          ? newCompositionFrame(b)
          : tool === 'context'
            ? newContextFrame(b)
            : tool === 'comp_context'
              ? newCompContextFrame(b, defaultLinkTarget())
              : tool === 'image'
                ? newImageFrame(b, null)
                : newShapeFrame(b, shape, ink ? { ink, tint: 100 } : colour);
    act.add(frame);
    return frame;
  },
  /**
   * Add pictures to a page, one frame each, stacked down the page (or, with `at`, centred on that point, as fractions of
   * the page). `pageId` is the page the user meant when they started: it may not be the current one any more.
   */
  addImages(assetIds: string[], opts: { pageId?: string; at?: { x: number; y: number } } = {}) {
    const pageId = opts.pageId ?? currentPage()?.id;
    if (!pageId || !assetIds.length) return;
    const created: string[] = [];
    const done = editPageById(pageId, 'Add pictures', (p) => {
      let next = p;
      assetIds.forEach((asset, i) => {
        const n = assetIds.length;
        const box = opts.at
          ? { x: opts.at.x - 0.25 + i * 0.03, y: opts.at.y - 0.2 + i * 0.03, w: 0.5, h: 0.4 }
          : { x: 0.08, y: 0.09 + (i * 0.82) / n, w: 0.84, h: Math.min(0.5, 0.78 / n) };
        const f = newImageFrame(legalBox(box), asset);
        created.push(f.id);
        next = ops.addFrame(next, f);
      });
      return next;
    });
    if (done && currentPage()?.id === pageId) doc().select(created);
  },
  /** Put a picture in an existing picture frame (empty or not). Locked frames are left alone. */
  setImageAsset(frameId: string, assetId: string, pageId?: string): boolean {
    const id =
      pageId ?? doc().pages.find((p) => p.frames.some((f) => f.id === frameId))?.id ?? undefined;
    if (!id) return false;
    return editPageById(id, 'Set picture', (p) =>
      p.frames.some((f) => f.id === frameId && !f.locked && f.type === 'image')
        ? ops.updateFrames(p, [frameId], {
            asset_id: assetId,
            crop: null,
            fit: 'cover',
          } as Partial<Frame>)
        : p,
    );
  },
  /** Take the picture out of a frame and keep the frame. */
  removePicture(frameId: string) {
    if (isLocked(frameId)) return;
    editPage('Remove picture', (p) =>
      ops.updateFrames(p, [frameId], { asset_id: null, crop: null } as Partial<Frame>),
    );
  },
  copyStyle(): Record<string, unknown> | null {
    const f = selectedFrames(doc())[0];
    return f ? ops.copyStyle(f) : null;
  },
  pasteStyle(style: Record<string, unknown>) {
    const sel = unlockedIds();
    if (sel.length) editPage('Paste style', (p) => ops.pasteStyle(p, sel, style));
  },
  addPage(index?: number, layoutFrames?: Frame[], origin = 'blank') {
    const s = doc();
    const fmt = s.zine?.format;
    if (fmt !== 'reader') return false;
    const page: Page = {
      ...blankPage(),
      origin,
      frames: (layoutFrames ?? []).map((f, z) => ({ ...f, id: newId('f'), z })),
    };
    const at = index ?? s.pages.length;
    s.commit('Add page', (pages) => [...pages.slice(0, at), page, ...pages.slice(at)], {
      pageIndex: at,
      select: [],
    });
    return true;
  },
  applyLayout(frames: Frame[], origin: string, pageIndex?: number) {
    const s = doc();
    const i = pageIndex ?? s.pageIndex;
    const ids = new Map<string, string>();
    s.commit(
      'Apply layout',
      (pages) => {
        const old = pages[i];
        if (!old) return pages;
        const next: Page = {
          ...old,
          origin,
          // new ids, with a Context frame still pointing at the composition it came with
          frames: relinkCopies(
            frames.map((f, z) => {
              const id = newId('f');
              ids.set(f.id, id);
              const copy = { ...structuredClone(f), id, z } as Frame;
              // a composition (and what describes it) enters the page as Compose has it
              return f.type === 'composition' || f.type === 'comp_context' || f.type === 'context'
                ? (withoutOwnLook(copy as TextLike) as Frame)
                : copy;
            }),
            ids,
          ),
        };
        return pages.map((x, k) => (k === i ? next : x));
      },
      { select: [], pageIndex: i },
    );
  },
  /** Delete a page. Returns the page that was removed (so it can be put back), or null when nothing was deleted. */
  deletePage(index: number): Page | null {
    const s = doc();
    const gone = s.pages[index];
    if (s.zine?.format !== 'reader' || s.pages.length <= 1 || !gone) return null;
    s.commit('Delete page', (pages) => pages.filter((_, k) => k !== index), {
      pageIndex: Math.max(0, index - 1),
      select: [],
    });
    return gone;
  },
  /** Put a deleted page back where it was, as the Undo of a delete does, whatever was done in between. */
  restorePage(page: Page, index: number) {
    const s = doc();
    if (s.zine?.format !== 'reader' || s.pages.some((p) => p.id === page.id)) return;
    const at = Math.max(0, Math.min(s.pages.length, index));
    s.commit('Restore page', (pages) => [...pages.slice(0, at), page, ...pages.slice(at)], {
      pageIndex: at,
      select: [],
    });
  },
  duplicatePage(index: number) {
    const s = doc();
    if (s.zine?.format !== 'reader') return;
    s.commit(
      'Duplicate page',
      (pages) => {
        const src = pages[index];
        if (!src) return pages;
        return [...pages.slice(0, index + 1), ops.duplicatePage(src), ...pages.slice(index + 1)];
      },
      { pageIndex: index + 1, select: [] },
    );
  },
  movePage(from: number, to: number) {
    const s = doc();
    if (from === to) return;
    s.commit('Move page', (pages) => ops.moveItem(pages, from, to), { pageIndex: to, select: [] });
  },
  selectAll() {
    const p = currentPage();
    if (p) doc().select(p.frames.filter((f) => !f.hidden).map((f) => f.id));
  },
  cycle(dir: 1 | -1) {
    const p = currentPage();
    if (!p) return;
    const list = byZ(p.frames).filter((f) => !f.hidden);
    if (!list.length) return;
    const sel = doc().selection[0];
    const i = list.findIndex((f) => f.id === sel);
    const next = list[(i + dir + list.length) % list.length]!;
    doc().select([next.id]);
  },
  tool(t: ReturnType<typeof useView.getState>['tool']) {
    // A drawing tool starts with nothing selected: the selection's handles would otherwise take the first press of a
    // drag that starts near them, and the frame would be resized instead of the new one drawn.
    if (t !== 'select' && t !== 'hand') doc().select([]);
    useView.getState().set({ tool: t, editingId: null, cropId: null });
  },
};

export interface Geometry {
  box?: Box;
  rotation?: number;
}
/**
 * Commit the result of a drag, resize or rotate gesture as one undo entry.
 *
 * - `copy` (Alt-drag): the frames stay where they were and the moved ones are new copies, which end up selected.
 * - `to`: a drag that ended on the other page of the spread. The boxes in `map` are already in that page's own
 *   coordinates; the frames leave the page they came from and arrive on top of the page they were dropped on, still
 *   selected, and the page they were dropped on becomes the current one.
 */
export function commitGeometry(
  map: ReadonlyMap<string, Geometry>,
  label: string,
  opts: { copy?: boolean; to?: number } = {},
): string[] {
  const s = doc();
  const from = s.pageIndex;
  const to = opts.to ?? from;
  const moveOf = (f: Frame): Frame => {
    const g = map.get(f.id);
    if (!g) return f;
    return {
      ...f,
      ...(g.box ? { box: legalBox(g.box, f.type === 'shape' && f.kind === 'line') } : {}),
      ...(g.rotation !== undefined ? { rotation: Math.round(g.rotation * 10) / 10 } : {}),
    } as Frame;
  };
  let created: string[] = [];
  s.commit(
    label,
    (pages) => {
      const src = pages[from];
      const dst = pages[to];
      if (!src || !dst) return pages;
      if (!opts.copy && from === to)
        return pages.map((p, k) => (k === from ? { ...p, frames: p.frames.map(moveOf) } : p));
      const moved = byZ(src.frames)
        .filter((f) => map.has(f.id))
        .map(moveOf);
      if (opts.copy) {
        // Alt-drag: the originals stay, the frames that were dragged become new copies on the page they were dropped on.
        const r = ops.pasteFrames(dst, moved, 0);
        created = r.ids;
        return pages.map((p, k) => (k === to ? r.page : p));
      }
      let next = dst;
      for (const f of moved) next = ops.addFrame(next, f);
      const rest = ops.removeFrames(
        src,
        moved.map((f) => f.id),
      );
      return pages.map((p, k) => (k === from ? rest : k === to ? next : p));
    },
    opts.copy ? undefined : { select: [...map.keys()], pageIndex: to },
  );
  if (opts.copy && created.length) doc().select(created, to);
  return created;
}
