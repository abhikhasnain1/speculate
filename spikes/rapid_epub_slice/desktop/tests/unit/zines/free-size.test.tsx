// Release polish R7: a font size is whatever is typed, from 1 to 999 pt with decimals, on text and composition frames,
// and for single words. Plus and minus step from the current value. Nothing snaps to a list of sizes.
import '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import { Editor } from '@tiptap/core';
import { act as rtlAct, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { createApi } from '../../../src/api';
import { createFormatExtensions } from '../../../src/ui';
import {
  blankPage,
  newCompositionFrame,
  newTextFrame,
  ptToU,
  uToPt,
} from '../../../src/features/zines/model';
import type { Frame, Page, TextFrame, ZineV2 } from '../../../src/features/zines/model';
import { makeEnv } from '../../../src/features/zines/render/env';
import { deltaToDoc, docToDelta, segmentStyle } from '../../../src/features/zines/render/richtext';
import { useDoc, useFits, useView } from '../../../src/features/zines/store';
import { ContextToolbar } from '../../../src/features/zines/studio/ContextToolbar';
import { useActiveEditor } from '../../../src/features/zines/studio/TextEditor';
import { MAX_PT, MIN_PT, stepPt } from '../../../src/features/zines/studio/fontSize';

const BOX = { x: 0.1, y: 0.1, w: 0.8, h: 0.3 };
const A6_W = 105;

const text = (id: string, over: Partial<TextFrame> = {}): TextFrame => ({
  ...newTextFrame(BOX, 'Hello brave world'),
  id,
  fit: 'fixed',
  size: ptToU(12, A6_W),
  ...over,
});
const composition = (id: string, over: Record<string, unknown> = {}): Frame =>
  ({
    ...newCompositionFrame(BOX),
    id,
    size: ptToU(12, A6_W),
    ...over,
  }) as Frame;
function load(frames: Frame[]) {
  const pg: Page = { ...blankPage('p0'), frames: frames.map((f, z) => ({ ...f, z })) };
  const zine = {
    id: 'zine_t',
    title: 'Test zine',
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
    finished_size_mm: { w_mm: A6_W, h_mm: 148 },
    pages: [pg],
  } as unknown as ZineV2;
  useDoc.getState().load(zine);
  useView.setState({ editingId: null, cropId: null, previewMode: 'none', tool: 'select' });
  useFits.setState({ info: {} });
  useActiveEditor.setState({ editor: null });
}
function wrap(ui: React.ReactNode) {
  const api = createApi({
    baseUrl: 'http://studio.test',
    fetch: async () =>
      new Response(JSON.stringify({ inks: [], max_inks: 3, default_paper: '#F7F3EA' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  });
  return (
    <ApiProvider
      api={api}
      queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui}
    </ApiProvider>
  );
}
function Scene({ children }: { children?: React.ReactNode }) {
  const pages = useDoc((s) => s.pages);
  return (
    <div className="studio-canvas">
      <div className="studio-desk">
        {pages.map((p, i) => (
          <div key={p.id} className="studio-page" data-page-index={i}>
            {p.frames.map((f) => (
              <div key={f.id} data-frame-id={f.id} />
            ))}
          </div>
        ))}
      </div>
      {children}
    </div>
  );
}
const realRect = Element.prototype.getBoundingClientRect;
beforeEach(() => {
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return this.hasAttribute('data-frame-id')
      ? ({ left: 10, top: 20, width: 300, height: 200, right: 310, bottom: 220 } as DOMRect)
      : realRect.call(this);
  };
});
afterEach(() => {
  Element.prototype.getBoundingClientRect = realRect;
});

const frame0 = () => useDoc.getState().pages[0]!.frames[0] as TextFrame;
const sizeBox = () =>
  screen.getByRole('textbox', { name: 'Font size in points' }) as HTMLInputElement;
const mount = () =>
  render(
    wrap(
      <Scene>
        <ContextToolbar />
      </Scene>,
    ),
  );

describe('free font sizes', () => {
  it('has no floor above 1 pt and no ceiling below 999 pt', () => {
    expect(MIN_PT).toBe(1);
    expect(MAX_PT).toBe(999);
  });

  it('plus and minus step by one point from wherever the size is, with no list of sizes', () => {
    expect(stepPt(12, 1)).toBe(13);
    expect(stepPt(7.3, 1)).toBeCloseTo(8.3, 9);
    expect(stepPt(7.3, -1)).toBeCloseTo(6.3, 9);
    expect(stepPt(1.4, -1)).toBe(1);
    expect(stepPt(1, -1)).toBe(1);
    expect(stepPt(998.5, 1)).toBe(999);
  });

  it.each([1, 2.5, 3.75, 100, 640, 999])('a text frame takes %s pt exactly', async (pt) => {
    const user = userEvent.setup();
    load([text('t1')]);
    useDoc.getState().select(['t1']);
    mount();
    const box = await waitFor(() => sizeBox());
    await user.clear(box);
    await user.type(box, `${pt}{Enter}`);
    expect(uToPt(frame0().size, A6_W)).toBeCloseTo(pt, 6);
    await waitFor(() => expect(sizeBox().value).toBe(String(pt)));
  });

  it('a value outside 1 to 999 lands on the nearest end', async () => {
    const user = userEvent.setup();
    load([text('t1')]);
    useDoc.getState().select(['t1']);
    mount();
    const box = await waitFor(() => sizeBox());
    await user.clear(box);
    await user.type(box, '0.2{Enter}');
    expect(uToPt(frame0().size, A6_W)).toBeCloseTo(1, 6);
    await user.clear(box);
    await user.type(box, '5000{Enter}');
    expect(uToPt(frame0().size, A6_W)).toBeCloseTo(999, 6);
  });

  it('a composition frame has the same size box, and takes a small size, undoably', async () => {
    const user = userEvent.setup();
    load([composition('c1')]);
    useDoc.getState().select(['c1']);
    mount();
    const box = await waitFor(() => sizeBox());
    expect(box.value).toBe('12');
    await user.clear(box);
    await user.type(box, '3.5{Enter}');
    const f = () => useDoc.getState().pages[0]!.frames[0]!;
    expect(uToPt((f() as TextFrame).size, A6_W)).toBeCloseTo(3.5, 6);
    rtlAct(() => useDoc.getState().undo());
    expect(uToPt((f() as TextFrame).size, A6_W)).toBeCloseTo(12, 6);
  });

  it('plus and minus on a composition frame step from the current value', async () => {
    const user = userEvent.setup();
    load([composition('c1', { size: ptToU(7.3, A6_W) })]);
    useDoc.getState().select(['c1']);
    mount();
    await user.click(await screen.findByRole('button', { name: 'Larger' }));
    expect(uToPt((useDoc.getState().pages[0]!.frames[0] as TextFrame).size, A6_W)).toBeCloseTo(
      8.3,
      6,
    );
    await user.click(screen.getByRole('button', { name: 'Smaller' }));
    await user.click(screen.getByRole('button', { name: 'Smaller' }));
    expect(uToPt((useDoc.getState().pages[0]!.frames[0] as TextFrame).size, A6_W)).toBeCloseTo(
      6.3,
      6,
    );
  });

  it('plus and minus work on an auto-fit frame: they switch it to fixed at the fitted size, then step', async () => {
    const user = userEvent.setup();
    load([text('t1', { fit: 'auto', size: ptToU(20, A6_W), max_size: ptToU(20, A6_W) })]);
    useFits.getState().report('t1', { size: ptToU(13.5, A6_W), overflow: false, auto: true });
    useDoc.getState().select(['t1']);
    mount();
    await user.click(await screen.findByRole('button', { name: 'Larger' }));
    expect(frame0().fit).toBe('fixed');
    expect(uToPt(frame0().size, A6_W)).toBeCloseTo(14.5, 6);
  });

  it('the frame size survives a save: nothing in the stored frame rounds it', () => {
    load([text('t1', { size: ptToU(7.35, A6_W) })]);
    const json = JSON.parse(JSON.stringify(useDoc.getState().pages));
    expect(uToPt(json[0].frames[0].size, A6_W)).toBeCloseTo(7.35, 9);
  });
});

describe('free word sizes', () => {
  const env = makeEnv({ zineId: 'z', pageW: A6_W, pageH: 148, mode: 'edit' });
  const toInk = (css: string) => css;

  it('a word size is an exact multiple of the frame size, and renders as that multiple', () => {
    const style = segmentStyle({ size_mult: 1.1667 }, env);
    expect(style.fontSize).toBe('1.1667em');
  });

  it('a size that is not a step is kept exactly through the editor and back', () => {
    const delta = { text: 'Hello brave', runs: [{ start: 0, end: 5, size_mult: 0.6125 }] };
    const doc = deltaToDoc(delta, {}, env);
    const back = docToDelta(doc, 16, toInk).delta;
    expect(back.runs).toEqual([{ start: 0, end: 5, size_mult: 0.6125 }]);
  });

  it('old zines keep their size steps: 1.25 em is still size step 1', () => {
    const delta = { text: 'Hello', runs: [{ start: 0, end: 5, size_step: 1 }] };
    const back = docToDelta(deltaToDoc(delta, {}, env), 16, toInk).delta;
    expect(back.runs).toEqual([{ start: 0, end: 5, size_step: 1 }]);
  });

  it('typing a size for selected words sets exactly that many points, and Larger steps one point', async () => {
    const user = userEvent.setup();
    const f = text('t1');
    load([f]);
    useDoc.getState().select(['t1']);
    const editor = new Editor({
      extensions: createFormatExtensions({ defaultFontSize: 16 }),
      content: deltaToDoc(f.delta, f.block, env) as never,
    });
    editor.commands.setTextSelection({ from: 1, to: 6 });
    useView.setState({ editingId: 't1' });
    useActiveEditor.setState({ editor });
    mount();
    const box = await waitFor(() => sizeBox());
    await user.clear(box);
    await user.type(box, '7.35{Enter}');
    await waitFor(() => expect(sizeBox().value).toBe('7.35'));
    const em = editor.getAttributes('textStyle').fontSize as string;
    expect(Number.parseFloat(em) * 12).toBeCloseTo(7.35, 3);
    await user.click(screen.getByRole('button', { name: 'Larger' }));
    const em2 = editor.getAttributes('textStyle').fontSize as string;
    expect(Number.parseFloat(em2) * 12).toBeCloseTo(8.35, 3);
    editor.destroy();
  });
});
