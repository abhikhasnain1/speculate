import '../ui/dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  blankPage,
  isEmptyPage,
  newShapeFrame,
  newTextFrame,
} from '../../../src/features/zines/model';
import type { Frame, Page, ZineV2 } from '../../../src/features/zines/model';
import { useDoc, useView } from '../../../src/features/zines/store';
import { act } from '../../../src/features/zines/studio/actions';
import { Layers } from '../../../src/features/zines/studio/Layers';
import { Toaster, clearToasts } from '../../../src/ui';

const BOX = { x: 0.1, y: 0.1, w: 0.3, h: 0.2 };
const shape = (id: string, group: string | null = null): Frame => ({
  ...newShapeFrame(BOX, 'rect', '#111111'),
  id,
  group,
});
const page = (id: string, frames: Frame[]): Page => ({
  ...blankPage(id),
  frames: frames.map((f, z) => ({ ...f, z })),
});
function load(pages: Page[], id = 'zine_a') {
  const z = {
    id,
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
  useDoc.getState().load(z);
  useView.setState({ editingId: null, previewMode: 'none', tool: 'select' });
}

describe('copy and paste of frames', () => {
  beforeEach(() =>
    load([page('p1', [shape('a'), shape('b', 'g'), shape('c', 'g')]), page('p2', [])]),
  );

  it('pastes whole groups as new frames, onto another page, and into another zine', () => {
    useDoc.getState().select(['b']);
    expect(act.copyFrames()).toBe(true);
    useDoc.getState().setPage(1);
    expect(act.pasteFrames()).toBe(true);
    const pasted = useDoc.getState().pages[1]!.frames;
    expect(pasted).toHaveLength(2); // the group came whole
    expect(new Set(pasted.map((f) => f.group)).size).toBe(1);
    expect(pasted[0]!.group).not.toBe('g');
    expect(pasted.every((f) => !['a', 'b', 'c'].includes(f.id))).toBe(true);
    // the same place on a different page, a step off on the page it came from
    expect(pasted[0]!.box.x).toBeCloseTo(BOX.x, 5);
    load([page('q1', [])], 'zine_b'); // another zine, same session
    expect(act.pasteFrames()).toBe(true);
    expect(useDoc.getState().pages[0]!.frames).toHaveLength(2);
    useDoc.getState().undo();
    expect(useDoc.getState().pages[0]!.frames).toHaveLength(0);
  });
});

describe('deleting a page', () => {
  it('can be put back where it was', () => {
    load([page('p1', [shape('a')]), page('p2', [shape('b')]), page('p3', [])]);
    const gone = act.deletePage(1);
    expect(gone?.id).toBe('p2');
    act.deletePage(0); // something else happens after
    act.restorePage(gone!, 1);
    expect(useDoc.getState().pages.map((p) => p.id)).toEqual(['p3', 'p2']);
  });
});

describe('empty pages', () => {
  it('a text frame left empty is not content, a typed one is', () => {
    const blank = newTextFrame(BOX, '');
    expect(isEmptyPage(page('p', [blank]))).toBe(true);
    expect(isEmptyPage(page('p', [newTextFrame(BOX, 'hello')]))).toBe(false);
  });
});

describe('the layers list', () => {
  it('selects the whole group, and Alt+Arrow moves a layer', async () => {
    load([page('p1', [shape('a'), shape('b', 'g'), shape('c', 'g')])]);
    render(<Layers />);
    const rows = screen.getAllByRole('option');
    expect(rows.every((r) => r.tabIndex === 0)).toBe(true);
    await userEvent.click(rows.find((r) => r.getAttribute('data-layer-id') === 'b')!);
    expect(useDoc.getState().selection.sort()).toEqual(['b', 'c']);
    const top = screen.getAllByRole('option')[0]!;
    const topId = top.getAttribute('data-layer-id');
    top.focus();
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
    const order = screen.getAllByRole('option').map((r) => r.getAttribute('data-layer-id'));
    expect(order[0]).not.toBe(topId);
    expect(order[1]).toBe(topId);
  });
});

describe('the layers list eye', () => {
  it('hiding a layer says so with an Undo, and the eye is reachable by keyboard', async () => {
    clearToasts();
    load([page('p1', [{ ...shape('a'), name: 'Blue box' }])]);
    render(
      <>
        <Layers />
        <Toaster />
      </>,
    );
    const eye = screen.getByRole('button', { name: 'Hide Blue box' });
    // apart from the row's own click area
    expect(eye.closest('.studio-layer__acts')).not.toBeNull();
    eye.focus();
    await userEvent.keyboard('{Enter}');
    expect(useDoc.getState().pages[0]!.frames[0]!.hidden).toBe(true);
    // the row is not selected by that click, and the toast offers the way back
    expect(useDoc.getState().selection).toEqual([]);
    await userEvent.click(await screen.findByRole('button', { name: /undo/i }));
    expect(useDoc.getState().pages[0]!.frames[0]!.hidden).toBe(false);
  });
});
