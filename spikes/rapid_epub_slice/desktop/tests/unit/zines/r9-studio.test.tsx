// Release polish R9, studio interaction: where frame shortcuts apply, cut and paste, the Edit menu's routing, and the
// geometry commit for a copy and for a drop on the facing page.
import '../ui/dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blankPage, newShapeFrame } from '../../../src/features/zines/model';
import type { Frame, Page, ZineV2 } from '../../../src/features/zines/model';
import { useDoc, useView } from '../../../src/features/zines/store';
import { act, commitGeometry, copiedFramesText } from '../../../src/features/zines/studio/actions';
import { framesOpen, hasFrames, idle, overlayOpen } from '../../../src/features/zines/studio/scope';
import { APP_MENU } from '../../../src/shell/appMenu';
import { registerCommands } from '../../../src/shell/commands';

const BOX = { x: 0.1, y: 0.1, w: 0.4, h: 0.3 };
function shape(id: string, group: string | null = null): Frame {
  return { ...newShapeFrame(BOX, 'rect', '#111111'), id, group };
}
function page(id: string, frames: Frame[]): Page {
  return { ...blankPage(id), frames: frames.map((f, z) => ({ ...f, z })) };
}
function load(pages: Page[]) {
  const zine = {
    id: 'zine_r9',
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
    page_count: pages.length,
    export_count: 0,
    finished_size_mm: { w_mm: 105, h_mm: 148 },
    pages,
  } as unknown as ZineV2;
  useDoc.getState().load(zine);
  useView.setState({ editingId: null, cropId: null, previewMode: 'none', tool: 'select' });
}
const frames = (i: number) => useDoc.getState().pages[i]!.frames.map((f) => f.id);

afterEach(() => {
  document.body.innerHTML = '';
});

describe('where frame shortcuts apply (14)', () => {
  beforeEach(() => {
    load([page('p1', [shape('a'), shape('b')])]);
    useDoc.getState().select(['a']);
  });

  it('the Layers list is part of the page, not a popup: it does not silence the shortcuts', () => {
    document.body.innerHTML = '<div class="studio-layers"><ul role="listbox"></ul></div>';
    expect(overlayOpen()).toBe(false);
    expect(framesOpen()).toBe(true);
    expect(hasFrames()).toBe(true);
  });

  it('a dialog or a menu still owns the keyboard', () => {
    document.body.innerHTML = '<div role="dialog"></div>';
    expect(overlayOpen()).toBe(true);
    expect(hasFrames()).toBe(false);
    document.body.innerHTML = '<div role="menu"></div>';
    expect(hasFrames()).toBe(false);
  });

  it('they work with focus on a button in the side panel, and not in a text field', () => {
    document.body.innerHTML =
      '<aside class="studio-side"><button id="b">Tab</button><input id="i" /></aside>';
    document.getElementById('b')!.focus();
    expect(hasFrames()).toBe(true);
    document.getElementById('i')!.focus();
    expect(idle()).toBe(false);
    expect(hasFrames()).toBe(false);
  });

  it('they wait while a preview is on screen or nothing is selected', () => {
    useView.setState({ previewMode: 'print' });
    expect(hasFrames()).toBe(false);
    useView.setState({ previewMode: 'none' });
    useDoc.getState().select([]);
    expect(hasFrames()).toBe(false);
  });
});

describe('cut and paste (14)', () => {
  beforeEach(() => {
    load([page('p1', [shape('a'), shape('b')])]);
  });

  it('cut takes the frames off the page and paste brings them back, in two undo entries', () => {
    useDoc.getState().select(['a']);
    expect(act.cut()).toBe(true);
    expect(frames(0)).toEqual(['b']);
    expect(act.pasteFrames()).toBe(true);
    expect(frames(0)).toHaveLength(2);
    useDoc.getState().undo();
    useDoc.getState().undo();
    expect(frames(0)).toEqual(['a', 'b']);
  });

  it('a copy keeps a plain-text form for other apps, and text from another app becomes a text frame', () => {
    useDoc.getState().select(['a']);
    act.copyFrames();
    expect(copiedFramesText()).toBe('Rectangle');
    const id = act.pasteText('  Hello\r\nworld  ');
    expect(id).toBeTruthy();
    const f = useDoc.getState().pages[0]!.frames.find((x) => x.id === id)!;
    expect(f.type).toBe('text');
    expect(f.type === 'text' && f.delta.text).toBe('Hello\nworld');
    expect(useDoc.getState().selection).toEqual([id]);
    expect(act.pasteText('   ')).toBeNull();
  });
});

describe('the Edit menu goes to the screen in front (14)', () => {
  const entry = (id: string) => APP_MENU.find((e) => e.id === id)!;
  afterEach(() => {
    delete (window as { speculate?: unknown }).speculate;
  });

  it('Undo and Redo run the screen command with that chord', () => {
    const undo = vi.fn();
    const redo = vi.fn();
    const off = registerCommands('t', [
      { id: 'x.undo', title: 'Undo', shortcut: 'Mod+Z', run: undo },
      { id: 'x.redo', title: 'Redo', shortcut: 'Mod+Shift+Z', run: redo },
    ]);
    const runMenuCommand = vi.fn();
    (window as { speculate?: unknown }).speculate = { runMenuCommand };
    entry('undo').run!();
    entry('redo').run!();
    expect(undo).toHaveBeenCalledTimes(1);
    expect(redo).toHaveBeenCalledTimes(1);
    expect(runMenuCommand).not.toHaveBeenCalled();
    off();
  });

  it('with no such command (a text box has the focus) the focused field gets them', () => {
    const runMenuCommand = vi.fn();
    (window as { speculate?: unknown }).speculate = { runMenuCommand };
    entry('undo').run!();
    entry('selectAll').run!();
    expect(runMenuCommand).toHaveBeenCalledWith('undo');
    expect(runMenuCommand).toHaveBeenCalledWith('selectAll');
  });
});

describe('dragging across the spread (16) and Alt-drag (15)', () => {
  beforeEach(() => {
    load([page('p1', [shape('a'), shape('b')]), page('p2', [shape('c')])]);
    useDoc.getState().select(['a'], 0);
  });
  const dropped = new Map([['a', { box: { x: 0.6, y: 0.5, w: 0.4, h: 0.3 } }]]);

  it('moves the frames to the page they were dropped on, selected, as one undo entry', () => {
    commitGeometry(dropped, 'Move', { to: 1 });
    const s = useDoc.getState();
    expect(frames(0)).toEqual(['b']);
    expect(frames(1)).toEqual(['c', 'a']);
    expect(s.selection).toEqual(['a']);
    expect(s.pageIndex).toBe(1);
    expect(s.undoStack).toHaveLength(1);
    expect(s.pages[1]!.frames.find((f) => f.id === 'a')!.box.x).toBe(0.6);
    s.undo();
    const u = useDoc.getState();
    expect(frames(0)).toEqual(['a', 'b']);
    expect(frames(1)).toEqual(['c']);
    expect(u.pageIndex).toBe(0);
    expect(u.selection).toEqual(['a']);
    u.redo();
    expect(frames(1)).toEqual(['c', 'a']);
  });

  it('a group dropped on the other page stays a group, on top, in its order', () => {
    load([page('p1', [shape('a', 'g1'), shape('b', 'g1'), shape('z')]), page('p2', [shape('c')])]);
    useDoc.getState().select(['a', 'b'], 0);
    commitGeometry(
      new Map([
        ['a', { box: { x: 0.2, y: 0.2, w: 0.3, h: 0.3 } }],
        ['b', { box: { x: 0.5, y: 0.2, w: 0.3, h: 0.3 } }],
      ]),
      'Move',
      { to: 1 },
    );
    const moved = useDoc.getState().pages[1]!.frames;
    expect(moved.map((f) => f.id)).toEqual(['c', 'a', 'b']);
    expect(moved[1]!.group).toBe('g1');
    expect(moved[1]!.group).toBe(moved[2]!.group);
    expect(moved.map((f) => f.z)).toEqual([...moved.map((f) => f.z)].sort((x, y) => x - y));
  });

  it('an Alt-drop on the other page leaves the original and puts a selected copy there', () => {
    const made = commitGeometry(dropped, 'Move', { copy: true, to: 1 });
    const s = useDoc.getState();
    expect(frames(0)).toEqual(['a', 'b']);
    expect(frames(1)).toHaveLength(2);
    expect(made).toHaveLength(1);
    expect(s.selection).toEqual(made);
    expect(s.pageIndex).toBe(1);
    expect(s.undoStack).toHaveLength(1);
    s.undo();
    expect(frames(1)).toEqual(['c']);
  });

  it('a box dropped further out than a bleed is brought back inside the page', () => {
    commitGeometry(new Map([['a', { box: { x: 1.4, y: 0.5, w: 0.4, h: 0.3 } }]]), 'Move', {
      to: 1,
    });
    const box = useDoc.getState().pages[1]!.frames.find((f) => f.id === 'a')!.box;
    expect(box.x + box.w).toBeLessThanOrEqual(1.05 + 1e-9);
  });
});
