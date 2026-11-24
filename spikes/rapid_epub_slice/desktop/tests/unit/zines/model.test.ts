import { beforeEach, describe, expect, it } from 'vitest';
import {
  blankPage,
  finishedSize,
  newImageFrame,
  newShapeFrame,
  newTextFrame,
  plainSize,
  uToPt,
  ptToU,
  legalBox,
  isEmptyPage,
} from '../../../src/features/zines/model';
import type { Page, ZineV2 } from '../../../src/features/zines/model';
import * as ops from '../../../src/features/zines/ops';
import { useDoc } from '../../../src/features/zines/store';
import { act } from '../../../src/features/zines/studio/actions';
import {
  cropFromFocal,
  cropPlacement,
  cropZoom,
  imageLayers,
} from '../../../src/features/zines/render/image';
import { deltaToDoc, docToDelta, paragraphs } from '../../../src/features/zines/render/richtext';
import { makeEnv } from '../../../src/features/zines/render/env';
import { Slots, describeLayouts, expandLayout } from '../../../src/features/zines/layouts';

function zine(over: Partial<ZineV2> = {}): ZineV2 {
  return {
    id: 'z1',
    title: 'T',
    description: '',
    format: 'reader',
    page_size: 'A6',
    custom_mm: null,
    revision: 0,
    version: 2,
    riso: { enabled: false, inks: [], paper: '#F7F3EA' },
    created_at: '',
    updated_at: '',
    page_count: 1,
    export_count: 0,
    finished_size_mm: { w_mm: 105, h_mm: 148 },
    pages: [blankPage('p1')],
    ...over,
  };
}

describe('sizes in plain language', () => {
  it('describes a booklet and a reader zine', () => {
    expect(
      plainSize({
        format: 'mini8',
        page_size: 'A4',
        custom_mm: null,
        finished_size_mm: { w_mm: 69, h_mm: 94.5 },
        page_count: 8,
      }),
    ).toBe('Page 69 × 94.5 mm · prints on A4 · 8 pages');
    expect(
      plainSize({
        format: 'reader',
        page_size: 'A6',
        custom_mm: null,
        finished_size_mm: null,
        page_count: 1,
      }),
    ).toContain('Page 105 × 148 mm');
  });
  it('computes the panel size when the engine does not say', () => {
    const s = finishedSize({
      format: 'mini8',
      page_size: 'A4',
      custom_mm: null,
      finished_size_mm: null,
    });
    expect(s.w).toBeCloseTo(69, 2);
    expect(s.h).toBeCloseTo(94.5, 2);
  });
  it('converts u to points', () => {
    expect(ptToU(uToPt(3.4, 105), 105)).toBeCloseTo(3.4, 9);
    expect(uToPt(3.4, 105)).toBeCloseTo(10.12, 1);
  });
  it('keeps boxes legal', () => {
    expect(legalBox({ x: -1, y: 0.99, w: 0.001, h: 3 })).toEqual({
      x: -0.05,
      y: -0.05,
      w: 0.03,
      h: 1.1,
    });
  });
});

describe('page operations', () => {
  const a = newTextFrame({ x: 0.1, y: 0.1, w: 0.3, h: 0.1 });
  const b = newImageFrame({ x: 0.5, y: 0.3, w: 0.3, h: 0.2 }, null);
  const c = newShapeFrame({ x: 0.2, y: 0.6, w: 0.2, h: 0.1 }, 'rect', '#111111');
  let page: Page = blankPage('p');
  beforeEach(() => {
    page = [a, b, c].reduce((p, f) => ops.addFrame(p, f), blankPage('p'));
  });
  it('keeps z contiguous', () => {
    expect(page.frames.map((f) => f.z)).toEqual([0, 1, 2]);
    expect(ops.removeFrames(page, [b.id]).frames.map((f) => f.z)).toEqual([0, 1]);
  });
  it('reorders', () => {
    const z = (p: Page) => Object.fromEntries(p.frames.map((f) => [f.id, f.z]));
    expect(z(ops.reorder(page, [a.id], 'front'))[a.id]).toBe(2);
    expect(z(ops.reorder(page, [c.id], 'back'))[c.id]).toBe(0);
    expect(z(ops.reorder(page, [a.id], 'forward'))[a.id]).toBe(1);
    expect(z(ops.reorder(page, [c.id], 'backward'))[c.id]).toBe(1);
  });
  it('groups, ungroups and expands a selection to its group', () => {
    const g = ops.groupFrames(page, [a.id, b.id], 'g1');
    expect(ops.expandGroups(g, [a.id]).sort()).toEqual([a.id, b.id].sort());
    expect(ops.ungroupFrames(g, [a.id]).frames.every((f) => f.group === null)).toBe(true);
  });
  it('duplicates with new ids on top', () => {
    const r = ops.duplicateFrames(page, [a.id]);
    expect(r.page.frames).toHaveLength(4);
    expect(r.ids[0]).not.toBe(a.id);
    expect(r.page.frames.find((f) => f.id === r.ids[0])!.z).toBe(3);
  });
  it('aligns, distributes and matches size', () => {
    expect(
      ops
        .alignFrames(page, [a.id, b.id], 'left')
        .frames.filter((f) => f.id !== c.id)
        .map((f) => f.box.x),
    ).toEqual([0.1, 0.1]);
    expect(
      ops.matchSize(page, [a.id, b.id], 'w', b.id).frames.find((f) => f.id === a.id)!.box.w,
    ).toBe(b.box.w);
    const d = ops.distributeFrames(page, [a.id, b.id, c.id], 'y');
    expect(d.frames.find((f) => f.id === b.id)!.box.y).toBeGreaterThan(0.1);
  });
  it('copies and pastes style only', () => {
    const styled = ops.updateFrames(page, [a.id], { fill: '#ff0000', opacity: 0.5 } as never);
    const s = ops.copyStyle(styled.frames.find((f) => f.id === a.id)!);
    const pasted = ops.pasteStyle(page, [c.id], s);
    const target = pasted.frames.find((f) => f.id === c.id)!;
    expect(target.opacity).toBe(0.5);
    expect(target.box).toEqual(c.box);
  });
  it('reports empty pages', () => {
    expect(isEmptyPage(blankPage())).toBe(true);
    expect(isEmptyPage(page)).toBe(false);
  });
});

describe('command stack', () => {
  beforeEach(() => useDoc.getState().load(zine()));
  it('one undo entry per command, redo restores', () => {
    const f = act.create('text', { x: 0.1, y: 0.1, w: 0.5, h: 0.2 });
    expect(useDoc.getState().pages[0]!.frames).toHaveLength(1);
    expect(useDoc.getState().selection).toEqual([f.id]);
    act.update({ opacity: 0.4 } as never, 'Opacity');
    expect(useDoc.getState().undoStack).toHaveLength(2);
    useDoc.getState().undo();
    expect(useDoc.getState().pages[0]!.frames[0]!.opacity).toBe(1);
    useDoc.getState().undo();
    expect(useDoc.getState().pages[0]!.frames).toHaveLength(0);
    useDoc.getState().redo();
    useDoc.getState().redo();
    expect(useDoc.getState().pages[0]!.frames[0]!.opacity).toBe(0.4);
  });
  it('coalesces repeated nudges and slider drags', () => {
    act.create('text', { x: 0.3, y: 0.3, w: 0.3, h: 0.2 });
    const before = useDoc.getState().undoStack.length;
    for (let i = 0; i < 10; i++) act.nudge(0.01, 0);
    expect(useDoc.getState().undoStack.length).toBe(before + 1);
    expect(useDoc.getState().pages[0]!.frames[0]!.box.x).toBeCloseTo(0.4, 5);
    useDoc.getState().undo();
    expect(useDoc.getState().pages[0]!.frames[0]!.box.x).toBeCloseTo(0.3, 5);
  });
  it('a new command clears redo, and the document is marked dirty', () => {
    act.create('shape', { x: 0.1, y: 0.1, w: 0.2, h: 0.2 });
    useDoc.getState().undo();
    expect(useDoc.getState().redoStack).toHaveLength(1);
    act.create('shape', { x: 0.1, y: 0.1, w: 0.2, h: 0.2 });
    expect(useDoc.getState().redoStack).toHaveLength(0);
    expect(useDoc.getState().saveState).toBe('dirty');
  });
  it('locked frames do not move or delete', () => {
    const f = act.create('text', { x: 0.3, y: 0.3, w: 0.3, h: 0.2 });
    act.lock(true);
    act.nudge(0.1, 0);
    act.remove();
    const now = useDoc.getState().pages[0]!.frames.find((x) => x.id === f.id)!;
    expect(now.box.x).toBe(0.3);
  });
  it('adds pages only to reader zines', () => {
    expect(act.addPage()).toBe(true);
    expect(useDoc.getState().pages).toHaveLength(2);
    useDoc
      .getState()
      .load(
        zine({ format: 'mini8', pages: Array.from({ length: 8 }, (_, i) => blankPage(`p${i}`)) }),
      );
    expect(act.addPage()).toBe(false);
  });
});

describe('rich text', () => {
  const env = makeEnv({ zineId: 'z', pageW: 105, pageH: 148 });
  it('splits paragraphs and merges attributes', () => {
    const p = paragraphs({
      text: 'ab\ncd',
      runs: [
        { start: 0, end: 1, bold: true },
        { start: 0, end: 2, italic: true },
      ],
    });
    expect(p).toHaveLength(2);
    expect(p[0]![0]).toEqual({ text: 'a', attrs: { bold: true, italic: true } });
  });
  it('round-trips a delta through TipTap JSON', () => {
    const delta = {
      text: 'Hello world\nsecond',
      runs: [
        { start: 0, end: 5, bold: true },
        { start: 6, end: 11, italic: true, color: '#ff0000', size_step: 1 },
      ],
    };
    const doc = deltaToDoc(delta, { align: 'center' }, env);
    const back = docToDelta(doc, 16, (c) => c.toLowerCase());
    expect(back.delta.text).toBe(delta.text);
    expect(back.align).toBe('center');
    expect(back.delta.runs).toEqual([
      { start: 0, end: 5, bold: true },
      { start: 6, end: 11, italic: true, color: '#ff0000', size_step: 1 },
    ]);
  });
});

describe('pictures', () => {
  it('places a crop so it covers the frame', () => {
    const p = cropPlacement({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, 1000, 1000, 100, 100);
    expect(p.width).toBeCloseTo(200);
    expect(p.left).toBeCloseTo(-50);
  });
  it('builds a crop from a focal point and zoom, and reads the zoom back', () => {
    const c = cropFromFocal(2, { x: 0.5, y: 0.5 }, 2000, 1000, 100, 100);
    expect(c.w * 2000).toBeCloseTo(c.h * 1000, 5); // same aspect as the frame
    expect(cropZoom(c, 2000, 1000, 100, 100)).toBeCloseTo(2, 5);
    expect(cropFromFocal(4, { x: 0, y: 0 }, 1000, 1000, 100, 100).x).toBe(0);
  });
  it('assigns picture layers to inks', () => {
    expect(imageLayers('riso:blue', ['blue', 'yellow'])).toEqual([
      { ink: 'blue', mode: 'halftone', inks: ['blue', 'yellow'] },
    ]);
    expect(imageLayers('duotone:blue,yellow', ['blue', 'yellow']).map((l) => l.ink)).toEqual([
      'blue',
      'yellow',
    ]);
    expect(imageLayers('none', ['yellow', 'blue'])[0]!.ink).toBe('yellow');
  });
});

describe('layouts (ported from layouts.py)', () => {
  it('uses the house margins', () => {
    const s = new Slots(105, 148);
    expect(s.left).toBeCloseTo(8.4);
    expect(s.contentW).toBeCloseTo(88.2);
    const [text] = expandLayout('text', 105, 148);
    expect(text!.box.x).toBeCloseTo(0.08, 6);
    expect(text!.box.y).toBeCloseTo((9 * 1.05) / 148, 6);
  });
  it('stacks text, picture, text with the 46 % picture share', () => {
    const f = expandLayout('text_image', 105, 148);
    expect(f.map((x) => x.type)).toEqual(['text', 'image', 'text']);
    const content = new Slots(105, 148).contentH / 148;
    expect(f[1]!.box.h).toBeCloseTo(0.46 * content, 6);
  });
  it('describes eight layouts with frames inside the page', () => {
    const l = describeLayouts(74, 105);
    expect(l.map((x) => x.id)).toEqual([
      'blank',
      'cover',
      'text',
      'text_image',
      'image_full',
      'composition',
      'paragraph_group',
      'context',
    ]);
    for (const x of l)
      for (const fr of x.frames) expect(fr.box.x + fr.box.w).toBeLessThanOrEqual(1.0001);
  });
});
