// Work-loss and saving bugs in the zine studio: reopening, conflicts, export after a failed save, riso conversion,
// shortcut scope, layouts, duplicated pages, Alt-drag, text-editor undo, Inspector fields and double-clicked duplicates.
import '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import { act as rtlAct, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { createApi } from '../../../src/api';
import { useZineEndpoints as useEndpoints } from '../../../src/features/zines/api';
import { useDuplicateZine } from '../../../src/features/zines/library/useDuplicateZine';
import { blankPage, newShapeFrame, newTextFrame } from '../../../src/features/zines/model';
import type { Frame, Page, ZineV2 } from '../../../src/features/zines/model';
import * as ops from '../../../src/features/zines/ops';
import { useDoc, useView } from '../../../src/features/zines/store';
import { act, commitGeometry } from '../../../src/features/zines/studio/actions';
import {
  flushSave,
  keepMine,
  reloadLatest,
  useAutosave,
} from '../../../src/features/zines/studio/autosave';
import { ExportDialog } from '../../../src/features/zines/studio/ExportDialog';
import { useFreshZine } from '../../../src/features/zines/studio/freshness';
import { Inspector } from '../../../src/features/zines/studio/Inspector';
import {
  LayoutConfirm,
  requestLayout,
  useLayoutAsk,
} from '../../../src/features/zines/studio/LayoutConfirm';
import { RisoPanel } from '../../../src/features/zines/studio/RisoPanel';
import { free, hasSelection, idle, overlayOpen } from '../../../src/features/zines/studio/scope';
import { clearToasts, useToasts } from '../../../src/ui';

const BOX = { x: 0.1, y: 0.1, w: 0.4, h: 0.3 };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function shape(id: string, group: string | null = null): Frame {
  return { ...newShapeFrame(BOX, 'rect', '#111111'), id, group };
}
function page(id: string, frames: Frame[]): Page {
  return { ...blankPage(id), frames: frames.map((f, z) => ({ ...f, z })) };
}
function zineOf(pages: Page[], over: Partial<ZineV2> = {}): ZineV2 {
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
    ...over,
  };
}
function load(pages: Page[], over: Partial<ZineV2> = {}) {
  useDoc.getState().load(zineOf(pages, over));
  useView.setState({ editingId: null, cropId: null, previewMode: 'none', tool: 'select' });
}

/** A tiny engine: one zine, revision-checked PATCH, and a count of what was asked of it. */
function engine(initial: ZineV2) {
  const state = {
    zine: initial,
    patches: [] as Record<string, unknown>[],
    creates: 0,
    failPatch: null as null | { status: number; message: string },
    hold: null as null | Promise<void>,
  };
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(new Request(input as string, init).url);
    const method = init?.method ?? 'GET';
    if (url.pathname.endsWith('/riso-inks'))
      return json({ inks: [], max_inks: 3, default_paper: '#F7F3EA' });
    if (method === 'GET' && url.pathname.startsWith('/v2/zines/'))
      return json({ zine: structuredClone(state.zine) });
    if (method === 'POST' && url.pathname === '/v2/zines') {
      state.creates += 1;
      await Promise.resolve();
      return json({ zine: { ...state.zine, id: `copy_${state.creates}` } }, 201);
    }
    if (method === 'PATCH') {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      state.patches.push(body);
      if (state.hold) await state.hold;
      if (state.failPatch)
        return json(
          { error: { code: 'boom', message: state.failPatch.message } },
          state.failPatch.status,
        );
      if (body.expected_revision !== state.zine.revision)
        return json(
          {
            error: {
              code: 'stale_revision',
              message: 'changed',
              details: { current_revision: state.zine.revision },
            },
          },
          409,
        );
      state.zine = {
        ...state.zine,
        ...(body.pages ? { pages: body.pages as Page[] } : {}),
        ...(body.title ? { title: body.title as string } : {}),
        ...(body.riso ? { riso: { ...state.zine.riso, ...(body.riso as object) } } : {}),
        revision: state.zine.revision + 1,
      };
      return json({
        zine: {
          ...structuredClone(state.zine),
          riso_report: { changed_count: 2, changes: [] },
        },
      });
    }
    return json({});
  };
  return { state, api: createApi({ baseUrl: 'http://studio.test', fetch: fetchImpl }) };
}
function wrap(api: ReturnType<typeof createApi>) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: React.ReactNode }) => (
    <ApiProvider api={api} queryClient={queryClient}>
      {children}
    </ApiProvider>
  );
}

beforeEach(() => {
  clearToasts();
  useDoc.getState().reset();
  useLayoutAsk.getState().set(null);
});
afterEach(() => {
  delete (window as unknown as { speculate?: unknown }).speculate;
  delete (window as unknown as { __zineExportPath?: unknown }).__zineExportPath;
});

describe('reopening a zine (7)', () => {
  const onEngine = (rev: number, pages: Page[]) => zineOf(pages, { id: 'zine_t', revision: rev });

  it('loads the engine copy when the engine has a newer revision and nothing is unsaved', () => {
    load([page('p1', [])], { revision: 3 });
    const fresh = onEngine(4, [page('p1', []), page('p2', [shape('s')])]);
    renderHook(() => useFreshZine(fresh));
    expect(useDoc.getState().pages).toHaveLength(2);
    expect(useDoc.getState().zine?.revision).toBe(4);
  });
  it('keeps unsaved work: a newer engine copy never replaces a dirty document', () => {
    load([page('p1', [])], { revision: 3 });
    act.create('shape', BOX);
    renderHook(() => useFreshZine(onEngine(4, [page('p1', []), page('p2', [])])));
    expect(useDoc.getState().pages).toHaveLength(1);
    expect(useDoc.getState().pages[0]!.frames).toHaveLength(1);
  });
  it('ignores an engine copy that is not newer, and loads when nothing is open', () => {
    load([page('p1', [shape('s')])], { revision: 3 });
    renderHook(() => useFreshZine(onEngine(3, [page('p1', [])])));
    expect(useDoc.getState().pages[0]!.frames).toHaveLength(1);
    useDoc.getState().reset();
    renderHook(() => useFreshZine(onEngine(3, [page('p1', [])])));
    expect(useDoc.getState().zine?.id).toBe('zine_t');
  });
  it('forgets the zine after leaving the studio once it is saved, but keeps an unsaved one', async () => {
    const { api, state } = engine(zineOf([page('p1', [])]));
    load([page('p1', [])]);
    const first = renderHook(() => useAutosave(), { wrapper: wrap(api) });
    first.unmount();
    await waitFor(() => expect(useDoc.getState().zine).toBeNull());

    load([page('p1', [])]);
    state.failPatch = { status: 500, message: 'down' };
    const second = renderHook(() => useAutosave(), { wrapper: wrap(api) });
    act.create('shape', BOX);
    second.unmount();
    await waitFor(() => expect(state.patches.length).toBeGreaterThan(0));
    await rtlAct(async () => {
      await Promise.resolve();
    });
    expect(useDoc.getState().zine?.id).toBe('zine_t');
    expect(useDoc.getState().pages[0]!.frames).toHaveLength(1);
  });
});

describe('autosave (8, 12)', () => {
  it('still saves changes that were unsaved when the studio opened again (12)', async () => {
    const { api, state } = engine(zineOf([page('p1', [])]));
    load([page('p1', [])]);
    act.create('shape', BOX); // dirty, then the studio was left and reopened
    renderHook(() => useAutosave(), { wrapper: wrap(api) });
    await flushSave();
    expect(state.patches).toHaveLength(1);
    expect(useDoc.getState().saveState).toBe('saved');
  });
  it('does not treat a zine opened after another one as saved when its version number repeats', async () => {
    const { api, state } = engine(zineOf([page('p1', [])]));
    load([page('p1', [])]);
    renderHook(() => useAutosave(), { wrapper: wrap(api) });
    for (let i = 0; i < 3; i++) act.create('shape', BOX);
    await flushSave();
    load([page('p9', [])], { revision: 1 });
    state.zine = { ...state.zine, revision: 1 };
    for (let i = 0; i < 3; i++) act.create('shape', BOX);
    await flushSave();
    expect(state.patches).toHaveLength(2);
  });

  async function conflict() {
    const { api, state } = engine(zineOf([page('p1', [])]));
    load([page('p1', [])]);
    const wrapper = wrap(api);
    const hook = renderHook(() => useAutosave(), { wrapper });
    const ep = renderHook(() => useEndpoints(), { wrapper }).result.current;
    act.create('shape', BOX);
    // someone else saves first
    state.zine = {
      ...state.zine,
      revision: 5,
      title: 'Renamed elsewhere',
      pages: [page('p1', []), page('p2', [])],
    };
    await flushSave();
    expect(useDoc.getState().saveState).toBe('conflict');
    return { api, state, ep, hook };
  }

  it('"Reload latest" drops the local copy, takes the engine copy and saving works again', async () => {
    const { state, ep } = await conflict();
    await reloadLatest(ep, 'zine_t');
    expect(useDoc.getState().saveState).toBe('saved');
    expect(useDoc.getState().pages).toHaveLength(2);
    expect(useDoc.getState().zine?.revision).toBe(5);
    act.create('shape', BOX);
    await flushSave();
    expect(state.patches.at(-1)?.expected_revision).toBe(5);
    expect(useDoc.getState().saveState).toBe('saved');
    expect(state.zine.revision).toBe(6);
  });
  it('"Keep mine" saves the local pages on top of the latest revision and saving works again', async () => {
    const { state, ep } = await conflict();
    await keepMine(ep, 'zine_t');
    expect(useDoc.getState().saveState).toBe('saved');
    expect(state.patches.at(-1)?.expected_revision).toBe(5);
    expect(state.zine.pages ?? []).toHaveLength(1); // the local pages won
    expect(state.zine.pages?.[0]!.frames).toHaveLength(1);
    expect(state.zine.title).toBe('Renamed elsewhere'); // their title stays
    act.create('shape', BOX);
    await flushSave();
    expect(state.zine.revision).toBe(7);
    expect(useDoc.getState().saveState).toBe('saved');
  });
});
describe('export after a failed save (9)', () => {
  it('stops with a message when the save did not go through, and prints nothing', async () => {
    const printZine = vi.fn(async () => ({ ok: true }));
    (window as unknown as { speculate: unknown }).speculate = { printZine, saveFile: vi.fn() };
    (window as unknown as { __zineExportPath: string }).__zineExportPath = 'C:/out.pdf';
    load([page('p1', [shape('s')])]);
    useDoc.getState().setSave('conflict', 'This zine was changed somewhere else.');
    render(<ExportDialog open onOpenChange={() => undefined} />, {
      wrapper: wrap(engine(zineOf([page('p1', [shape('s')])])).api),
    });
    await userEvent.click(screen.getByRole('button', { name: 'Export' }));
    const alert = await screen.findAllByRole('alert');
    expect(alert.map((a) => a.textContent).join(' ')).toContain('changed somewhere else');
    expect(printZine).not.toHaveBeenCalled();
    expect(screen.queryByTestId('export-done')).toBeNull();
  });
  it('prints when everything is saved', async () => {
    const printZine = vi.fn(async () => ({
      ok: true,
      path: 'C:/out.pdf',
      paths: ['C:/out.pdf'],
      sheets: 1,
      outputPages: 1,
    }));
    (window as unknown as { speculate: unknown }).speculate = { printZine, saveFile: vi.fn() };
    (window as unknown as { __zineExportPath: string }).__zineExportPath = 'C:/out.pdf';
    load([page('p1', [shape('s')])]);
    render(<ExportDialog open onOpenChange={() => undefined} />, {
      wrapper: wrap(engine(zineOf([page('p1', [shape('s')])])).api),
    });
    await userEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(printZine).toHaveBeenCalled());
  });
});

describe('riso changes (10)', () => {
  const risoOn = () => screen.getByRole('switch', { name: /Print with Riso/ });

  it('asks first, blocks edits while the engine works, then replaces the pages and clears undo', async () => {
    const { api, state } = engine(zineOf([page('p1', [shape('s')])]));
    load([page('p1', [shape('s')])]);
    renderHook(() => useAutosave(), { wrapper: wrap(api) });
    act.create('shape', BOX); // saved by the flush before the conversion
    let release: () => void = () => undefined;
    state.hold = new Promise<void>((r) => (release = r));
    render(<RisoPanel />, { wrapper: wrap(api) });
    await userEvent.click(risoOn());
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('undo history is cleared');
    expect(state.patches).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Turn on Riso' }));
    await waitFor(() => expect(useDoc.getState().frozen).toBe(true));
    // an edit made now is refused: it would be overwritten by the answer
    const before = useDoc.getState().pages;
    act.create('shape', BOX);
    useDoc.getState().undo();
    expect(useDoc.getState().pages).toBe(before);
    release();
    await waitFor(() => expect(useDoc.getState().frozen).toBe(false));
    expect(state.patches.length).toBeGreaterThanOrEqual(2); // the save, then the conversion
    expect(state.patches.at(-1)?.riso).toMatchObject({ enabled: true });
    expect(useDoc.getState().undoStack).toHaveLength(0);
    expect(useDoc.getState().saveState).toBe('saved');
    expect(useDoc.getState().zine?.riso.enabled).toBe(true);
    // editing works again
    act.create('shape', BOX);
    expect(useDoc.getState().saveState).toBe('dirty');
  });
  it('does nothing when the question is cancelled', async () => {
    const { api, state } = engine(zineOf([page('p1', [])]));
    load([page('p1', [])]);
    render(<RisoPanel />, { wrapper: wrap(api) });
    await userEvent.click(risoOn());
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(state.patches).toHaveLength(0);
    expect(useDoc.getState().zine?.riso.enabled).toBe(false);
  });
  it('shows an error toast and unfreezes the document when the engine refuses', async () => {
    const { api, state } = engine(zineOf([page('p1', [])]));
    load([page('p1', [])]);
    const toasts = renderHook(() => useToasts());
    state.failPatch = { status: 500, message: 'engine down' };
    render(<RisoPanel />, { wrapper: wrap(api) });
    await userEvent.click(risoOn());
    await userEvent.click(await screen.findByRole('button', { name: 'Turn on Riso' }));
    await waitFor(() =>
      expect(toasts.result.current.some((t) => t.title === 'Could not change riso mode')).toBe(
        true,
      ),
    );
    expect(useDoc.getState().frozen).toBe(false);
    expect(useDoc.getState().zine?.riso.enabled).toBe(false);
  });
});

describe('shortcut scope (11, 20)', () => {
  function stage() {
    document.body.insertAdjacentHTML(
      'beforeend',
      `<div id="scope-stage"><div class="studio-main"><div class="studio-canvas"><button id="onCanvas">c</button></div></div>
      <aside class="studio-side"><button role="tab" id="tab">Riso</button><input id="field"></aside></div>`,
    );
    return {
      canvas: document.getElementById('onCanvas') as HTMLElement,
      tab: document.getElementById('tab') as HTMLElement,
      field: document.getElementById('field') as HTMLElement,
    };
  }
  beforeEach(() => {
    load([page('p1', [shape('s')])]);
    useDoc.getState().select(['s']);
  });
  afterEach(() => {
    document.getElementById('scope-stage')?.remove();
    document.querySelector('[role="dialog"]')?.remove();
  });

  it('applies on the canvas and on the page itself', () => {
    const { canvas } = stage();
    canvas.focus();
    expect(hasSelection()).toBe(true);
    (document.activeElement as HTMLElement).blur();
    expect(free()).toBe(true);
  });
  it('does not apply from a side-panel tab or a field (arrows, Delete, Ctrl+D)', () => {
    const { tab, field } = stage();
    tab.focus();
    expect(free()).toBe(false);
    expect(hasSelection()).toBe(false);
    field.focus();
    expect(free()).toBe(false);
  });
  it('does not apply behind a dialog or menu', () => {
    const { canvas } = stage();
    canvas.focus();
    document.body.insertAdjacentHTML('beforeend', '<div role="dialog"></div>');
    expect(overlayOpen()).toBe(true);
    expect(hasSelection()).toBe(false);
    expect(idle()).toBe(false);
  });
  it('frame commands wait while a print or riso preview is shown', () => {
    const { canvas } = stage();
    canvas.focus();
    for (const mode of ['print', 'riso'] as const) {
      useView.setState({ previewMode: mode });
      expect(hasSelection(), mode).toBe(false);
      expect(free(), mode).toBe(false);
    }
    useView.setState({ previewMode: 'none' });
    expect(hasSelection()).toBe(true);
  });
});

describe('page layouts (32)', () => {
  const frames = [newTextFrame(BOX, 'Title')];
  beforeEach(() => {
    load([page('p1', [shape('a'), shape('b')])]);
  });

  it('asks before replacing a page that has content, says what goes, and applies on confirm', async () => {
    render(<LayoutConfirm />);
    requestLayout(frames, 'cover_page');
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('2 frames');
    expect(dialog.textContent).toContain('undo');
    expect(useDoc.getState().pages[0]!.frames.map((f) => f.id)).toEqual(['a', 'b']);
    await userEvent.click(screen.getByRole('button', { name: 'Replace page' }));
    expect(useDoc.getState().pages[0]!.frames).toHaveLength(1);
    useDoc.getState().undo();
    expect(useDoc.getState().pages[0]!.frames).toHaveLength(2);
  });
  it('changes nothing on cancel, and applies straight away to an empty page', async () => {
    render(<LayoutConfirm />);
    requestLayout(frames, 'cover_page');
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(useDoc.getState().pages[0]!.frames).toHaveLength(2);
    load([page('p1', [])]);
    requestLayout(frames, 'cover_page');
    expect(useDoc.getState().pages[0]!.frames).toHaveLength(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('duplicated pages (33)', () => {
  it('give every frame a new id and map groups to new groups', () => {
    const src = page('p1', [shape('a', 'g1'), shape('b', 'g1'), shape('c', 'g2'), shape('d')]);
    const copy = ops.duplicatePage(src);
    const oldIds = new Set(src.frames.map((f) => f.id));
    expect(copy.id).not.toBe(src.id);
    expect(copy.frames.every((f) => !oldIds.has(f.id))).toBe(true);
    expect(new Set(copy.frames.map((f) => f.id)).size).toBe(4);
    const [a, b, c, d] = copy.frames;
    expect(a!.group).not.toBe('g1');
    expect(a!.group).toBe(b!.group);
    expect(c!.group).not.toBe(a!.group);
    expect(c!.group).not.toBe('g2');
    expect(d!.group).toBeNull();
    expect(copy.frames.map((f) => f.z)).toEqual(src.frames.map((f) => f.z));
    expect(src.frames[0]!.id).toBe('a'); // the original is untouched
  });
  it('through the studio action, no two pages share a frame id', () => {
    load([page('p1', [shape('a'), shape('b')])]);
    act.duplicatePage(0);
    const ids = useDoc.getState().pages.flatMap((p) => p.frames.map((f) => f.id));
    expect(new Set(ids).size).toBe(4);
  });
});

describe('Alt-drag copies (34)', () => {
  beforeEach(() => {
    load([page('p1', [shape('a'), shape('b')])]);
  });
  const moved = new Map([['a', { box: { x: 0.5, y: 0.5, w: 0.4, h: 0.3 } }]]);

  it('leaves the original in place and moves a new copy, selected, as ONE undo entry', () => {
    const made = commitGeometry(moved, 'Move', { copy: true });
    const s = useDoc.getState();
    expect(s.undoStack).toHaveLength(1);
    expect(s.pages[0]!.frames).toHaveLength(3);
    const orig = s.pages[0]!.frames.find((f) => f.id === 'a')!;
    expect(orig.box).toEqual(BOX); // the original has not moved
    expect(made).toHaveLength(1);
    const copy = s.pages[0]!.frames.find((f) => f.id === made[0])!;
    expect(copy.box.x).toBe(0.5);
    expect(s.selection).toEqual(made);
    s.undo();
    expect(useDoc.getState().pages[0]!.frames.map((f) => f.id)).toEqual(['a', 'b']);
  });
  it('a plain drag makes no copy, and nothing is created before the commit', () => {
    expect(useDoc.getState().pages[0]!.frames).toHaveLength(2);
    commitGeometry(moved, 'Move');
    expect(useDoc.getState().pages[0]!.frames).toHaveLength(2);
  });
});

describe('header Undo and Redo while editing text (36)', () => {
  it('close the text editor first so it cannot write its old text back', () => {
    load([page('p1', [{ ...newTextFrame(BOX, 'Hello'), id: 't' }])]);
    useDoc.getState().select(['t']);
    act.update({ opacity: 0.5 } as Partial<Frame>, 'Opacity');
    useView.setState({ editingId: 't' });
    act.undo();
    expect(useView.getState().editingId).toBeNull();
    expect(useDoc.getState().pages[0]!.frames[0]!.opacity).toBe(1);
    useView.setState({ editingId: 't' });
    act.redo();
    expect(useView.getState().editingId).toBeNull();
    expect(useDoc.getState().pages[0]!.frames[0]!.opacity).toBe(0.5);
  });
});

describe('Inspector number fields (37)', () => {
  beforeEach(() => {
    load([page('p1', [shape('a')])]);
    useDoc.getState().select(['a']);
  });
  const field = (name: string) => screen.getByRole('spinbutton', { name }) as HTMLInputElement;

  it('tabbing through the fields changes nothing: no undo entries, still saved', async () => {
    render(<Inspector onRename={() => undefined} />, {
      wrapper: wrap(
        createApi({ baseUrl: 'http://studio.test', fetch: async () => new Response('{}') }),
      ),
    });
    await userEvent.click(field('X (mm)'));
    for (let i = 0; i < 5; i++) await userEvent.tab();
    expect(useDoc.getState().undoStack).toHaveLength(0);
    expect(useDoc.getState().saveState).toBe('saved');
  });
  it('commits a real change on blur', async () => {
    render(<Inspector onRename={() => undefined} />, {
      wrapper: wrap(
        createApi({ baseUrl: 'http://studio.test', fetch: async () => new Response('{}') }),
      ),
    });
    await userEvent.clear(field('X (mm)'));
    await userEvent.type(field('X (mm)'), '20');
    await userEvent.tab();
    expect(useDoc.getState().undoStack).toHaveLength(1);
    expect(useDoc.getState().saveState).toBe('dirty');
  });
  it('Escape cancels: the old number comes back and nothing is committed', async () => {
    render(<Inspector onRename={() => undefined} />, {
      wrapper: wrap(
        createApi({ baseUrl: 'http://studio.test', fetch: async () => new Response('{}') }),
      ),
    });
    const x = field('X (mm)');
    const was = x.value;
    await userEvent.clear(x);
    await userEvent.type(x, '33');
    await userEvent.keyboard('{Escape}');
    expect(x.value).toBe(was);
    expect(useDoc.getState().undoStack).toHaveLength(0);
    await userEvent.tab();
    expect(useDoc.getState().undoStack).toHaveLength(0);
  });
  it('rotation wraps instead of clamping: 190 becomes -170', async () => {
    render(<Inspector onRename={() => undefined} />, {
      wrapper: wrap(
        createApi({ baseUrl: 'http://studio.test', fetch: async () => new Response('{}') }),
      ),
    });
    const r = field('Rotate (degrees)');
    await userEvent.clear(r);
    await userEvent.type(r, '190');
    await userEvent.tab();
    expect(useDoc.getState().pages[0]!.frames[0]!.rotation).toBe(-170);
    await userEvent.clear(r);
    await userEvent.type(r, '-190');
    await userEvent.tab();
    expect(useDoc.getState().pages[0]!.frames[0]!.rotation).toBe(170);
  });
});

describe('Duplicate zine in the library (43)', () => {
  it('runs once for a double-click', async () => {
    const { api, state } = engine(zineOf([page('p1', [])]));
    const { result } = renderHook(() => useDuplicateZine(), { wrapper: wrap(api) });
    const z = state.zine;
    await rtlAct(async () => {
      await Promise.all([result.current(z), result.current(z)]);
    });
    expect(state.creates).toBe(1);
    await rtlAct(async () => {
      await result.current(z); // a later, deliberate duplicate still works
    });
    expect(state.creates).toBe(2);
  });
});
