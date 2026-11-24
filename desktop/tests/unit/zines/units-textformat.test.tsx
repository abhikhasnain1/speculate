// Release polish N5: the unit chain (u -> pt -> px), the font size control that shows the real size, and whole-frame
// versus range formatting from the text toolbar.
import '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import { Editor } from '@tiptap/core';
import { act as rtlAct, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { createApi } from '../../../src/api';
import { createFormatExtensions } from '../../../src/ui';
import { blankPage, newTextFrame, ptToU, uToPt } from '../../../src/features/zines/model';
import type { Frame, Page, TextFrame, ZineV2 } from '../../../src/features/zines/model';
import { makeEnv, RenderEnvContext } from '../../../src/features/zines/render/env';
import { PageView } from '../../../src/features/zines/render/PageView';
import { deltaToDoc } from '../../../src/features/zines/render/richtext';
import { useDoc, useFits, useView } from '../../../src/features/zines/store';
import { ContextToolbar } from '../../../src/features/zines/studio/ContextToolbar';
import { useActiveEditor } from '../../../src/features/zines/studio/TextEditor';
import { PX_PER_MM, PX_PER_PT, formatPt, mmToPx, ptToPx } from '../../../src/features/zines/units';

const BOX = { x: 0.1, y: 0.1, w: 0.8, h: 0.3 };
const A6_W = 105;

function textFrame(id: string, over: Partial<TextFrame> = {}): TextFrame {
  return {
    ...newTextFrame(BOX, 'Hello brave world'),
    id,
    fit: 'fixed',
    size: ptToU(12, A6_W),
    ...over,
  };
}
function page(frames: Frame[]): Page {
  return { ...blankPage('p0'), frames: frames.map((f, z) => ({ ...f, z })) };
}
function zineOf(pages: Page[]): ZineV2 {
  return {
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
    page_count: pages.length,
    export_count: 0,
    finished_size_mm: { w_mm: A6_W, h_mm: 148 },
    pages,
  };
}
function load(frames: Frame[]) {
  useDoc.getState().load(zineOf([page(frames)]));
  useView.setState({ editingId: null, cropId: null, previewMode: 'none', tool: 'select' });
  useFits.setState({ info: {} });
  useActiveEditor.setState({ editor: null });
}
function wrap(ui: React.ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const api = createApi({
    baseUrl: 'http://studio.test',
    fetch: async () =>
      new Response(JSON.stringify({ inks: [], max_inks: 3, default_paper: '#F7F3EA' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  });
  return (
    <ApiProvider api={api} queryClient={queryClient}>
      {ui}
    </ApiProvider>
  );
}
/** The page elements the toolbar positions itself against, with a fixed rectangle for the frame. */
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

describe('units: u, pt, mm and px agree', () => {
  it('a 12 pt text is 16 CSS px at 100 % zoom and scales with the zoom', () => {
    expect(PX_PER_PT).toBeCloseTo(96 / 72, 10);
    expect(ptToPx(12)).toBeCloseTo(16, 10);
    expect(ptToPx(12, 1.5)).toBeCloseTo(24, 10);
    expect(ptToPx(12, 0.5)).toBeCloseTo(8, 10);
  });
  it('a page is its physical size at 100 % zoom: 105 mm is 396.85 px, 25.4 mm is 96 px', () => {
    expect(PX_PER_MM).toBeCloseTo(96 / 25.4, 10);
    expect(mmToPx(25.4)).toBeCloseTo(96, 10);
    expect(mmToPx(A6_W)).toBeCloseTo(396.85, 2);
    expect(mmToPx(A6_W, 2)).toBeCloseTo(793.7, 1);
  });
  it('u and pt convert both ways on any page width', () => {
    for (const w of [69, 105, 148, 210]) {
      expect(uToPt(ptToU(12, w), w)).toBeCloseTo(12, 9);
      // one u is 1 % of the page width: 105 mm page -> 1.05 mm -> 2.976 pt
      expect(uToPt(1, w)).toBeCloseTo(((w / 100) * 72) / 25.4, 9);
    }
  });
  it('formats sizes for people', () => {
    expect(formatPt(12)).toBe('12');
    expect(formatPt(11.904)).toBe('11.9');
    expect(formatPt(12.04)).toBe('12.04'); // typed with two decimals: shown in full
    expect(formatPt(11.9137)).toBe('11.9'); // a fitted size is rounded
  });
  it('renders a 12 pt frame at 16 px (at 100 %) on the page, whatever the page width', () => {
    for (const w of [69, 105, 210]) {
      const f = textFrame('t', { size: ptToU(12, w) });
      const env = makeEnv({ zineId: 'z', pageW: w, pageH: w * 1.4, mode: 'view' });
      const { container, unmount } = render(
        wrap(
          <RenderEnvContext.Provider value={env}>
            <PageView page={page([f])} env={env} />
          </RenderEnvContext.Provider>,
        ),
      );
      const flow = container.querySelector<HTMLElement>('.zf-flow')!;
      const mm = Number.parseFloat(flow.style.fontSize);
      expect(flow.style.fontSize.endsWith('mm')).toBe(true);
      expect(mmToPx(mm)).toBeCloseTo(16, 3); // at zoom 1
      expect(mmToPx(mm, 1.25)).toBeCloseTo(20, 3); // the studio's world is scaled by the zoom
      unmount();
    }
  });
});

describe('the font size control shows the real size, in points, from the first frame', () => {
  it('shows the frame size in pt at once: 12 pt, not a default of 16 and not an em factor', async () => {
    load([textFrame('t1')]);
    useDoc.getState().select(['t1']);
    render(
      wrap(
        <Scene>
          <ContextToolbar />
        </Scene>,
      ),
    );
    const box = await waitFor(() => sizeBox());
    expect(box.value).toBe('12');
    expect(box.getAttribute('aria-label')).toBe('Font size in points'); // the unit is in the name, not beside the digits
  });

  it('does not show an em factor (1, 2) for text with a size step', async () => {
    const f = textFrame('t1');
    f.delta = { text: f.delta.text, runs: [{ start: 0, end: f.delta.text.length, size_step: 1 }] };
    load([f]);
    useDoc.getState().select(['t1']);
    render(
      wrap(
        <Scene>
          <ContextToolbar />
        </Scene>,
      ),
    );
    const box = await waitFor(() => sizeBox());
    // the frame's size is 12 pt; the run is 1.25 x that, but the frame-wide control is the frame's own size
    expect(box.value).toBe('12');
  });

  it('shows the fitted size for an auto-fit frame and says so', async () => {
    load([textFrame('t1', { fit: 'auto', size: ptToU(20, A6_W), max_size: ptToU(20, A6_W) })]);
    useFits.getState().report('t1', { size: ptToU(13.5, A6_W), overflow: false, auto: true });
    useDoc.getState().select(['t1']);
    render(
      wrap(
        <Scene>
          <ContextToolbar />
        </Scene>,
      ),
    );
    const box = await waitFor(() => sizeBox());
    expect(box.value).toBe('13.5');
    expect(screen.getByText('fitted')).toBeTruthy();
  });

  it('follows the fit: when the measured size changes the control changes with it', async () => {
    load([textFrame('t1', { fit: 'auto', size: ptToU(20, A6_W), max_size: ptToU(20, A6_W) })]);
    useFits.getState().report('t1', { size: ptToU(20, A6_W), overflow: false, auto: true });
    useDoc.getState().select(['t1']);
    render(
      wrap(
        <Scene>
          <ContextToolbar />
        </Scene>,
      ),
    );
    await waitFor(() => expect(sizeBox().value).toBe('20'));
    rtlAct(() =>
      useFits.getState().report('t1', { size: ptToU(9, A6_W), overflow: false, auto: true }),
    );
    await waitFor(() => expect(sizeBox().value).toBe('9'));
  });

  it('typing a size sets that many points on the frame (fixed), undoably', async () => {
    const user = userEvent.setup();
    load([textFrame('t1', { fit: 'auto', size: ptToU(20, A6_W), max_size: ptToU(20, A6_W) })]);
    useDoc.getState().select(['t1']);
    render(
      wrap(
        <Scene>
          <ContextToolbar />
        </Scene>,
      ),
    );
    const box = await waitFor(() => sizeBox());
    const before = frame0().size;
    await user.clear(box);
    await user.type(box, '14{Enter}');
    expect(frame0().fit).toBe('fixed');
    expect(uToPt(frame0().size, A6_W)).toBeCloseTo(14, 6);
    rtlAct(() => useDoc.getState().undo());
    expect(frame0().size).toBeCloseTo(before, 9);
    expect(frame0().fit).toBe('auto');
  });

  it('Larger and Smaller step the frame size one point from where it is', async () => {
    const user = userEvent.setup();
    load([textFrame('t1')]);
    useDoc.getState().select(['t1']);
    render(
      wrap(
        <Scene>
          <ContextToolbar />
        </Scene>,
      ),
    );
    await user.click(await screen.findByRole('button', { name: 'Larger' }));
    expect(uToPt(frame0().size, A6_W)).toBeCloseTo(13, 6);
    await user.click(screen.getByRole('button', { name: 'Smaller' }));
    await user.click(screen.getByRole('button', { name: 'Smaller' }));
    expect(uToPt(frame0().size, A6_W)).toBeCloseTo(11, 6);
    await waitFor(() => expect(sizeBox().value).toBe('11'));
  });
});

describe('a selected text frame formats as a whole, at once, with Undo', () => {
  beforeEach(() => {
    load([textFrame('t1')]);
    useDoc.getState().select(['t1']);
  });

  it('font family', async () => {
    const user = userEvent.setup();
    render(
      wrap(
        <Scene>
          <ContextToolbar />
        </Scene>,
      ),
    );
    await user.click(await screen.findByRole('combobox', { name: 'Font' }));
    await user.click(await screen.findByRole('option', { name: 'Inter' }));
    expect(frame0().delta.runs).toEqual([{ start: 0, end: 17, font: 'sans' }]);
    rtlAct(() => useDoc.getState().undo());
    expect(frame0().delta.runs).toEqual([]);
  });

  it('weight and style', async () => {
    const user = userEvent.setup();
    render(
      wrap(
        <Scene>
          <ContextToolbar />
        </Scene>,
      ),
    );
    await user.click(await screen.findByRole('button', { name: 'Bold' }));
    expect(frame0().delta.runs).toEqual([{ start: 0, end: 17, bold: true }]);
    await user.click(screen.getByRole('button', { name: 'Italic' }));
    expect(frame0().delta.runs).toEqual([{ start: 0, end: 17, bold: true, italic: true }]);
  });

  it('alignment', async () => {
    const user = userEvent.setup();
    render(
      wrap(
        <Scene>
          <ContextToolbar />
        </Scene>,
      ),
    );
    await user.click(await screen.findByRole('button', { name: 'More formatting' }));
    await user.click(await screen.findByRole('button', { name: 'Align right' }));
    expect(frame0().block.align).toBe('right');
    rtlAct(() => useDoc.getState().undo());
    expect(frame0().block.align).toBeUndefined();
  });

  it('size, as the frame size', async () => {
    const user = userEvent.setup();
    render(
      wrap(
        <Scene>
          <ContextToolbar />
        </Scene>,
      ),
    );
    await user.click(await screen.findByRole('button', { name: 'Larger' }));
    expect(uToPt(frame0().size, A6_W)).toBeCloseTo(13, 6);
    rtlAct(() => useDoc.getState().undo());
    expect(uToPt(frame0().size, A6_W)).toBeCloseTo(12, 6);
  });

  it("shows the frame's own font in the Font control (a sans frame says Inter, not Newsreader)", async () => {
    load([textFrame('t1', { block: { font: 'sans' } })]);
    useDoc.getState().select(['t1']);
    render(
      wrap(
        <Scene>
          <ContextToolbar />
        </Scene>,
      ),
    );
    const font = await screen.findByRole('combobox', { name: 'Font' });
    expect(font.textContent).toContain('Inter');
  });
});

describe('while editing, formatting applies to the selected range only', () => {
  it('bold and a bigger size touch only the selected words; the control reads the effective size', async () => {
    const user = userEvent.setup();
    const f = textFrame('t1');
    load([f]);
    useDoc.getState().select(['t1']);
    const env = makeEnv({ zineId: 'z', pageW: A6_W, pageH: 148, mode: 'edit' });
    const editor = new Editor({
      extensions: createFormatExtensions({ defaultFontSize: 16 }),
      content: deltaToDoc(f.delta, f.block, env) as never,
    });
    editor.commands.setTextSelection({ from: 1, to: 6 }); // "Hello"
    useView.setState({ editingId: 't1' });
    useActiveEditor.setState({ editor });
    render(
      wrap(
        <Scene>
          <ContextToolbar />
        </Scene>,
      ),
    );
    await waitFor(() => expect(sizeBox().value).toBe('12'));
    await user.click(await screen.findByRole('button', { name: 'Bold' }));
    const marks = (from: number, to: number) => {
      const out: string[] = [];
      editor.state.doc.nodesBetween(from, to, (n) => {
        if (n.isText) out.push(`${n.text}:${n.marks.map((m) => m.type.name).join('+')}`);
      });
      return out;
    };
    expect(marks(1, 18)).toEqual(['Hello:bold', ' brave world:']);
    await user.click(screen.getByRole('button', { name: 'Larger' }));
    // one point up is 13 pt on a 12 pt frame: exactly 13/12 of it
    await waitFor(() => expect(sizeBox().value).toBe('13'));
    expect(editor.getAttributes('textStyle').fontSize).toBe('1.08333em');
    // the rest of the frame is untouched
    expect(frame0().size).toBeCloseTo(ptToU(12, A6_W), 9);
    editor.commands.setTextSelection({ from: 8, to: 12 });
    await waitFor(() => expect(sizeBox().value).toBe('12'));
    editor.destroy();
  });
});
