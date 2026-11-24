// Studio UX fixes: text options on selection (C7), filling picture frames (C8), locked frames, first-run tips.
import '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import { act as rtlAct, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { createApi } from '../../../src/api';
import {
  blankPage,
  newImageFrame,
  newShapeFrame,
  newTextFrame,
} from '../../../src/features/zines/model';
import type { Frame, Page, TextFrame, ZineV2 } from '../../../src/features/zines/model';
import { useDoc, useFits, useView } from '../../../src/features/zines/store';
import { act } from '../../../src/features/zines/studio/actions';
import { CoachMarks, resetCoachMarks } from '../../../src/features/zines/studio/CoachMarks';
import { ContextToolbar } from '../../../src/features/zines/studio/ContextToolbar';
import { Inspector } from '../../../src/features/zines/studio/Inspector';
import { useAddPictures, useUploads } from '../../../src/features/zines/studio/images';
import { PictureOverlays, pictureTargetAt } from '../../../src/features/zines/studio/PictureFill';
import { handleDrop } from '../../../src/shell/DropOverlay';
import { resetShellEvents } from '../../../src/shell/events';
import { clearToasts, useToasts } from '../../../src/ui';

const BOX = { x: 0.1, y: 0.1, w: 0.8, h: 0.3 };

function text(id: string, body = 'Hello brave world'): TextFrame {
  return { ...newTextFrame(BOX, body), id, delta: { text: body, runs: [] } };
}
function pic(id: string, asset: string | null = null, locked = false): Frame {
  return { ...newImageFrame(BOX, asset), id, locked };
}
function page(id: string, frames: Frame[]): Page {
  return { ...blankPage(id), frames: frames.map((f, z) => ({ ...f, z })) };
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
    finished_size_mm: { w_mm: 105, h_mm: 148 },
    pages,
  };
}
function load(pages: Page[]) {
  useDoc.getState().load(zineOf(pages));
  useView.setState({ editingId: null, cropId: null, previewMode: 'none', tool: 'select' });
  useFits.setState({ info: {} });
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface Upload {
  path: string;
  resolve: (r: Response) => void;
}
/** An api whose uploads wait for the test: `uploads` lists what has been asked for. */
function fakeApi(mode: 'manual' | 'ok' = 'ok') {
  const uploads: Upload[] = [];
  let n = 0;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(new Request(input as string, init).url);
    if (url.pathname.endsWith('/riso-inks'))
      return json({ inks: [], max_inks: 3, default_paper: '#F7F3EA' });
    if (url.pathname.endsWith('/assets') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { path: string };
      const ok = () =>
        json({ asset: { sha256: `sha${++n}`, ext: 'png', width: 10, height: 10 } }, 201);
      if (mode === 'ok') return ok();
      return new Promise<Response>((resolve) =>
        uploads.push({ path: body.path, resolve: () => resolve(ok()) }),
      );
    }
    return json({});
  };
  return {
    uploads,
    api: createApi({ baseUrl: 'http://studio.test', fetch: fetchImpl }),
    failWith: (status: number, message: string) => {
      const orig = fetchImpl;
      return createApi({
        baseUrl: 'http://studio.test',
        fetch: (input, init) =>
          String(input).endsWith('/assets')
            ? Promise.resolve(json({ error: { code: 'bad', message } }, status))
            : orig(input, init),
      });
    },
  };
}
function wrap(ui: React.ReactNode, api = fakeApi().api) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <ApiProvider api={api} queryClient={queryClient}>
      {ui}
    </ApiProvider>
  );
}

/** The DOM the canvas would draw: one `.studio-page` per page with a `[data-frame-id]` per frame. */
function Scene({ children }: { children?: React.ReactNode }) {
  const pages = useDoc((s) => s.pages);
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div className="studio-canvas">
      <div ref={ref} className="studio-desk">
        {pages.map((p, i) => (
          <div key={p.id} className="studio-page" data-page-index={i}>
            {p.frames.map((f) => (
              <div key={f.id} data-frame-id={f.id} />
            ))}
          </div>
        ))}
        <PictureOverlays deskRef={ref} spread={[0]} />
      </div>
      {children}
    </div>
  );
}

const realRect = Element.prototype.getBoundingClientRect;
let frameWidth = 300;
beforeEach(() => {
  clearToasts();
  resetShellEvents();
  useUploads.setState({ frames: {}, pages: {} });
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return this.hasAttribute('data-frame-id')
      ? ({ left: 10, top: 20, width: frameWidth, height: 200, right: 310, bottom: 220 } as DOMRect)
      : realRect.call(this);
  };
});
afterEach(() => {
  Element.prototype.getBoundingClientRect = realRect;
  delete (window as unknown as { speculate?: unknown }).speculate;
  frameWidth = 300;
});

describe('text options on selection (C7)', () => {
  beforeEach(() => {
    load([page('p0', [text('t1')])]);
    useDoc.getState().select(['t1']);
  });

  it('shows the whole text toolbar as soon as a text frame is selected', async () => {
    render(
      wrap(
        <Scene>
          <ContextToolbar />
        </Scene>,
      ),
    );
    expect(await screen.findByRole('toolbar', { name: 'Text formatting' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Bold' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Italic' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Font' })).toBeTruthy();
    // the frame's panels are three icons, not one "Frame" menu
    for (const name of ['Colour', 'Alignment', 'Properties'])
      expect(screen.getByRole('button', { name })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Frame' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Edit text/ })).toBeNull();
    // one row: no wrapping, so it cannot spill over the page
    expect(screen.getByTestId('context-toolbar').className).toContain('studio-ctx');
  });

  it('formats the whole frame with no caret, as one undo entry', async () => {
    const user = userEvent.setup();
    render(
      wrap(
        <Scene>
          <ContextToolbar />
        </Scene>,
      ),
    );
    const before = useDoc.getState().undoStack.length;
    await user.click(await screen.findByRole('button', { name: 'Bold' }));
    const f = () => useDoc.getState().pages[0]!.frames[0] as TextFrame;
    expect(f().delta.runs).toEqual([{ start: 0, end: 17, bold: true }]);
    expect(useDoc.getState().undoStack.length).toBe(before + 1);
    // the words are still the same
    expect(f().delta.text).toBe('Hello brave world');
    rtlAct(() => useDoc.getState().undo());
    expect(f().delta.runs).toEqual([]);
    // after undo the toolbar formats from the restored text
    await user.click(await screen.findByRole('button', { name: 'Italic' }));
    expect(f().delta.runs).toEqual([{ start: 0, end: 17, italic: true }]);
  });

  it('aligns the whole frame from the folded "More formatting" group', async () => {
    const user = userEvent.setup();
    render(
      wrap(
        <Scene>
          <ContextToolbar />
        </Scene>,
      ),
    );
    await user.click(await screen.findByRole('button', { name: 'More formatting' }));
    await user.click(await screen.findByRole('button', { name: 'Align centre' }));
    expect((useDoc.getState().pages[0]!.frames[0] as TextFrame).block.align).toBe('center');
  });

  it('keeps the toolbar clear of the page: it is a fixed row, never floating over the frame', async () => {
    render(
      wrap(
        <Scene>
          <ContextToolbar />
        </Scene>,
      ),
    );
    const bar = await screen.findByTestId('context-toolbar');
    // no position of its own near the selection, and not one of the floating studio layers
    expect(bar.style.left).toBe('');
    expect(bar.style.top).toBe('');
    expect(bar.classList.contains('studio-float')).toBe(false);
  });

  it('does not format a locked frame: it offers Unlock instead', async () => {
    load([page('p0', [{ ...text('t1'), locked: true }])]);
    useDoc.getState().select(['t1']);
    const user = userEvent.setup();
    render(
      wrap(
        <Scene>
          <ContextToolbar />
        </Scene>,
      ),
    );
    expect(await screen.findByText('Locked')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Bold' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    expect(useDoc.getState().pages[0]!.frames[0]!.locked).toBe(false);
  });
});

describe('locked frames', () => {
  beforeEach(() => {
    load([page('p0', [pic('a', null, true), text('b'), newShapeFrame(BOX, 'rect', '#111111')])]);
  });

  it('are skipped by act.update and act.setBoxes, and the rest still change', () => {
    const doc = useDoc.getState();
    doc.select(['a', 'b']);
    const frames = () => useDoc.getState().pages[0]!.frames;
    const was = frames()[0]!.box;
    act.update({ opacity: 0.4 } as Partial<Frame>, 'Opacity');
    expect(frames()[0]!.opacity).toBe(1);
    expect(frames()[1]!.opacity).toBe(0.4);
    act.update({ opacity: 0.2 } as Partial<Frame>, 'Opacity', undefined, ['a']);
    expect(frames()[0]!.opacity).toBe(1);
    const undo = useDoc.getState().undoStack.length;
    act.setBoxes(new Map([['a', { x: 0.5, y: 0.5, w: 0.2, h: 0.2 }]]), 'Move');
    expect(frames()[0]!.box).toEqual(was);
    expect(useDoc.getState().undoStack.length).toBe(undo);
    act.setBoxes(new Map([['b', { x: 0.5, y: 0.5, w: 0.2, h: 0.2 }]]), 'Move');
    expect(frames()[1]!.box).toEqual({ x: 0.5, y: 0.5, w: 0.2, h: 0.2 });
    // unlocking is the one thing a locked frame accepts
    act.lock(false, ['a']);
    expect(frames()[0]!.locked).toBe(false);
  });

  it('disable the Inspector fields and say why', () => {
    useDoc.getState().select(['a']);
    render(wrap(<Inspector onRename={() => undefined} />));
    for (const name of ['X (mm)', 'Y (mm)', 'W (mm)', 'H (mm)', 'Rotate (degrees)'])
      expect((screen.getByRole('spinbutton', { name }) as HTMLInputElement).disabled, name).toBe(
        true,
      );
    expect(screen.getByTestId('locked-hint').textContent).toContain('Locked');
  });

  it('leave the Inspector editable when unlocked, with units next to X, Y, W and H', () => {
    useDoc.getState().select(['b']);
    render(wrap(<Inspector onRename={() => undefined} />));
    expect((screen.getByRole('spinbutton', { name: 'X (mm)' }) as HTMLInputElement).disabled).toBe(
      false,
    );
    expect(screen.queryByTestId('locked-hint')).toBeNull();
    expect(document.querySelectorAll('.studio-num__unit').length).toBe(5);
    expect(
      [...document.querySelectorAll('.studio-num__unit')].map((e) => e.textContent).slice(0, 4),
    ).toEqual(['mm', 'mm', 'mm', 'mm']);
  });
});

describe('filling picture frames (C8)', () => {
  const picks = (...paths: string[]) => {
    const openFiles = vi.fn(async () => paths);
    (window as unknown as { speculate: unknown }).speculate = { openFiles };
    return openFiles;
  };
  const frames = (i = 0) => useDoc.getState().pages[i]!.frames;

  it('shows "Choose picture…" in an empty frame, and it fills THAT frame', async () => {
    load([page('p0', [pic('empty'), pic('other')])]);
    const openFiles = picks('C:/p/sea.webp');
    const user = userEvent.setup();
    render(wrap(<Scene />));
    const buttons = await screen.findAllByRole('button', { name: 'Choose picture…' });
    expect(buttons).toHaveLength(2);
    await user.click(buttons[0]!);
    await waitFor(() => expect((frames()[0] as { asset_id: string | null }).asset_id).toBe('sha1'));
    expect(openFiles).toHaveBeenCalledWith(
      expect.objectContaining({
        multiple: false,
        filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
      }),
    );
    expect((frames()[1] as { asset_id: string | null }).asset_id).toBeNull();
    expect(frames()).toHaveLength(2);
    expect(useDoc.getState().undoStack.at(-1)!.label).toBe('Set picture');
    // the filled frame no longer asks
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'Choose picture…' })).toHaveLength(1),
    );
  });

  it('keeps the button usable in a tiny frame (an icon, focusable, with its name)', async () => {
    frameWidth = 40;
    load([page('p0', [pic('empty')])]);
    render(wrap(<Scene />));
    const b = await screen.findByRole('button', { name: 'Choose picture' });
    b.focus();
    expect(document.activeElement).toBe(b);
  });

  it('does not offer to fill a locked frame', async () => {
    load([page('p0', [pic('empty', null, true)])]);
    render(wrap(<Scene />));
    const b = await screen.findByRole('button', { name: /^Choose picture/ });
    expect(b.getAttribute('aria-disabled')).toBe('true');
  });

  it('shows a busy state on the frame while the picture uploads', async () => {
    load([page('p0', [pic('empty')])]);
    picks('C:/p/a.png');
    const fake = fakeApi('manual');
    const user = userEvent.setup();
    render(wrap(<Scene />, fake.api));
    await user.click(await screen.findByRole('button', { name: 'Choose picture…' }));
    expect(await screen.findByTestId('picture-busy')).toBeTruthy();
    rtlAct(() => fake.uploads[0]!.resolve(json({})));
    await waitFor(() => expect(screen.queryByTestId('picture-busy')).toBeNull());
    expect((frames()[0] as { asset_id: string | null }).asset_id).toBe('sha1');
  });

  it('Replace picture and Remove picture sit in the toolbar of a picture frame', async () => {
    load([page('p0', [pic('f', 'old')])]);
    useDoc.getState().select(['f']);
    const openFiles = picks('C:/p/new.gif');
    const user = userEvent.setup();
    render(
      wrap(
        <Scene>
          <ContextToolbar />
        </Scene>,
      ),
    );
    await user.click(await screen.findByRole('button', { name: 'Replace picture' }));
    await waitFor(() => expect((frames()[0] as { asset_id: string }).asset_id).toBe('sha1'));
    expect(openFiles).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Remove picture' }));
    expect((frames()[0] as { asset_id: string | null }).asset_id).toBeNull();
    expect(frames()).toHaveLength(1); // the frame stays
    expect(useDoc.getState().undoStack.at(-1)!.label).toBe('Remove picture');
    // an empty frame has nothing to remove, and "Choose" instead of "Replace"
    expect(screen.queryByRole('button', { name: 'Remove picture' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Choose picture' })).toBeTruthy();
  });

  it('puts the picture on the page the user chose, even if they switch page while it uploads', async () => {
    load([page('p0', [pic('f0')]), page('p1', [])]);
    const fake = fakeApi('manual');
    let add!: ReturnType<typeof useAddPictures>;
    function Probe() {
      add = useAddPictures();
      return null;
    }
    render(wrap(<Probe />, fake.api));
    // a new picture on page 1 ...
    const newOne = add(['C:/p/a.png']);
    // ... and a fill of the empty frame on it
    const fill = add(['C:/p/b.png'], 'f0');
    rtlAct(() => useDoc.getState().setPage(1));
    await waitFor(() => expect(fake.uploads).toHaveLength(2));
    rtlAct(() => fake.uploads.forEach((u) => u.resolve(json({}))));
    await rtlAct(async () => void (await Promise.all([newOne, fill])));
    expect(frames(0)).toHaveLength(2);
    expect((frames(0).find((f) => f.id === 'f0') as { asset_id: string }).asset_id).toBe('sha2');
    expect(frames(1)).toHaveLength(0);
    // the user is on page 2: nothing was selected over there
    expect(useDoc.getState().pageIndex).toBe(1);
    expect(useDoc.getState().selection).toEqual([]);
  });

  it('selects the new picture when the page is still the one showing', async () => {
    load([page('p0', [])]);
    let add!: ReturnType<typeof useAddPictures>;
    function Probe() {
      add = useAddPictures();
      return null;
    }
    render(wrap(<Probe />));
    await rtlAct(
      async () => void (await add(['C:/p/a.png', 'C:/p/b.jpg'], { at: { x: 0.5, y: 0.5 } })),
    );
    expect(frames()).toHaveLength(2);
    expect(useDoc.getState().selection).toHaveLength(2);
    expect(frames()[0]!.box.x).toBeCloseTo(0.25, 5); // centred on the drop point
  });

  it('says so when an upload fails, and when the engine cannot be reached', async () => {
    load([page('p0', [pic('f0')])]);
    const { failWith } = fakeApi();
    let add!: ReturnType<typeof useAddPictures>;
    function Probe() {
      add = useAddPictures();
      return null;
    }
    const toasts = renderHook(() => useToasts());
    const view = render(wrap(<Probe />, failWith(422, 'That image could not be decoded.')));
    await rtlAct(async () => void (await add(['C:/p/bad.png'], 'f0')));
    expect(toasts.result.current.map((t) => t.title)).toContain('Could not add that picture');
    expect(toasts.result.current.some((t) => t.description?.includes('could not be decoded'))).toBe(
      true,
    );
    expect((frames()[0] as { asset_id: string | null }).asset_id).toBeNull();
    view.unmount();
    // a thrown error (not just an error answer) is caught too
    clearToasts();
    const throwing = createApi({
      baseUrl: 'http://studio.test',
      fetch: () => Promise.reject(new Error('offline')),
    });
    throwing.client.request = () => Promise.reject(new Error('offline'));
    render(wrap(<Probe />, throwing));
    await rtlAct(async () => void (await add(['C:/p/a.png'], 'f0')));
    expect(toasts.result.current.some((t) => t.title === 'Could not add that picture')).toBe(true);
    expect(useUploads.getState().frames).toEqual({}); // and the busy state is cleared
  });

  it('finds the frame or page under the pointer for a drop', () => {
    load([page('p0', [pic('f0'), text('t0'), pic('lock', null, true)])]);
    document.body.innerHTML = `
      <div class="studio-page" data-page-index="0">
        <div data-frame-id="f0"></div><div data-frame-id="t0"></div><div data-frame-id="lock"></div>
      </div>`;
    const el = (id: string) => document.querySelector<HTMLElement>(`[data-frame-id="${id}"]`)!;
    const pageEl = document.querySelector<HTMLElement>('.studio-page')!;
    pageEl.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 400 }) as DOMRect;
    const under = (...els: Element[]) => {
      (document as unknown as { elementsFromPoint: unknown }).elementsFromPoint = () => els;
    };
    under(el('f0'), pageEl);
    expect(pictureTargetAt(100, 100)).toEqual({
      pageId: 'p0',
      frameId: 'f0',
      at: { x: 0.5, y: 0.25 },
    });
    under(el('t0'), el('f0'), pageEl); // a text frame on top: just a new picture at that point
    expect(pictureTargetAt(100, 100)).toEqual({ pageId: 'p0', at: { x: 0.5, y: 0.25 } });
    under(el('lock'), pageEl); // locked frames are not replaced
    expect(pictureTargetAt(100, 100)?.frameId).toBeUndefined();
    under(document.body); // off the page
    expect(pictureTargetAt(100, 100)).toBeUndefined();
  });

  it('explains when a drop on a zine holds no pictures, and skips the other files', () => {
    const toasts = renderHook(() => useToasts());
    rtlAct(() => handleDrop('/zines/zine_1', ['C:/notes.txt', 'C:/doc.pdf']));
    expect(toasts.result.current.map((t) => t.title)).toEqual(['Only pictures can be added']);
    clearToasts();
    rtlAct(() => handleDrop('/zines/zine_1', ['C:/a.webp', 'C:/b.svg']));
    expect(toasts.result.current.map((t) => t.title)).toEqual(['Some files were left out']);
  });
});

describe('first-run tips', () => {
  it('have real Next and Got it buttons that step through and finish', async () => {
    resetCoachMarks();
    const user = userEvent.setup();
    render(<CoachMarks />);
    const next = screen.getByRole('button', { name: 'Next' });
    expect(next.tagName).toBe('BUTTON');
    await user.click(next);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    const done = screen.getByRole('button', { name: 'Got it' });
    expect(done.tagName).toBe('BUTTON');
    await user.click(done);
    expect(screen.queryByTestId('coach-mark')).toBeNull();
    resetCoachMarks();
  });
});
