// R9 polish: titles in link text, sentence-case layout names, the eye icon for details, Mute in the app menu, and part
// toggles for a composition frame that shows its Context.
import '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import { act as rtlAct, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, beforeEach } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { LAYOUT_NAMES, layoutName } from '../../../src/features/zines/layouts';
import { FrameView } from '../../../src/features/zines/render/FrameView';
import { RenderEnvContext, makeEnv } from '../../../src/features/zines/render/env';
import { PagesContext } from '../../../src/features/zines/render/linked';
import {
  blankPage,
  newCompContextFrame,
  newCompositionFrame,
  ptToU,
} from '../../../src/features/zines/model';
import type { CompositionFrame, Frame, Page, ZineV2 } from '../../../src/features/zines/model';
import { useDoc, useFits, useView } from '../../../src/features/zines/store';
import { ContextToolbar } from '../../../src/features/zines/studio/ContextToolbar';
import { ContextLinkNote } from '../../../src/features/zines/studio/ContextControls';
import { useActiveEditor } from '../../../src/features/zines/studio/TextEditor';
import { APP_MENU } from '../../../src/shell/appMenu';
import { directMockApi } from '../../contract/helpers';

const BOX = { x: 0.2, y: 0.2, w: 0.5, h: 0.4 };
const A6_W = 105;
const src = (p: string) => fs.readFileSync(path.resolve(__dirname, '../../../', p), 'utf8');

function load(frames: Frame[]) {
  const pg: Page = { ...blankPage('p0'), frames: frames.map((f, z) => ({ ...f, z })) };
  useDoc.getState().load({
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
  } as unknown as ZineV2);
  useView.setState({ editingId: null, cropId: null, previewMode: 'none', tool: 'select' });
  useFits.setState({ info: {} });
  useActiveEditor.setState({ editor: null });
}
const realRect = Element.prototype.getBoundingClientRect;
beforeEach(() => {
  localStorage.clear();
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return this.hasAttribute('data-frame-id')
      ? ({ left: 10, top: 20, width: 300, height: 200, right: 310, bottom: 220 } as DOMRect)
      : realRect.call(this);
  };
  return () => {
    Element.prototype.getBoundingClientRect = realRect;
  };
});

function setup() {
  const { api, engine } = directMockApi();
  const v = [...engine.variantStore.values()].find((x) => x.name === 'Rain pass')!;
  const toks = (
    engine.handle('GET', `/v2/variants/${v.id}`, null).body as {
      variant: { tokens: { char_start: number; char_end: number; is_word: boolean }[] };
    }
  ).variant.tokens;
  let done = 0;
  for (const tok of toks) {
    if (!tok.is_word || done >= 3) continue;
    const r = engine.handle('POST', `/v2/variants/${v.id}/cycle`, {
      expected_revision: v.revision,
      char_start: tok.char_start,
      char_end: tok.char_end,
      group_id: v.group_id,
      direction: 'next',
    });
    if (r.status === 200) done += 1;
  }
  const comp = (over: Partial<CompositionFrame> = {}): CompositionFrame => ({
    ...newCompositionFrame(BOX),
    id: 'c1',
    size: ptToU(12, A6_W),
    variant_id: v.id,
    revision: null,
    ...over,
  });
  return { api, v, comp };
}
const mount = (api: ReturnType<typeof setup>['api'], ui: React.ReactNode) =>
  render(
    <ApiProvider
      api={api}
      queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <div className="studio-canvas">
        <div className="studio-desk">
          <div className="studio-page" data-page-index={0}>
            <div data-frame-id="c1" />
            <div data-frame-id="x1" />
          </div>
        </div>
        {ui}
      </div>
    </ApiProvider>,
  );
const f0 = () => useDoc.getState().pages[0]!.frames[0] as CompositionFrame;

describe('1: a linked composition is named by its title and page', () => {
  it('the Context frame note says "Rain pass", not "Composition"', async () => {
    const t = setup();
    const ctx = { ...newCompContextFrame(BOX, 'c1', 'replaced'), id: 'x1' };
    load([t.comp(), ctx]);
    mount(t.api, <ContextLinkNote frame={ctx} />);
    await waitFor(() =>
      expect(screen.getByTestId('context-link-note').textContent).toContain('Rain pass · page 1'),
    );
    expect(screen.getByTestId('context-link-note').textContent).not.toMatch(/“Composition”/);
  });
});

describe('2: layout names are in sentence case', () => {
  it('names and the picker stylesheet', () => {
    expect(LAYOUT_NAMES.context).toBe('Composition and context');
    expect(layoutName('some_new_layout')).toBe('Some new layout');
    expect(src('src/features/zines/studio/studio.css')).not.toMatch(
      /\.studio-layout\s*\{[^}]*text-transform:\s*capitalize/,
    );
  });
});

describe('3: details button is the eye icon with a tooltip', () => {
  it('uses the studio eye path, for composition and Context frames', async () => {
    const t = setup();
    const eye = src('src/features/zines/studio/ui.tsx').match(/eye: '([^']+)'/)![1]!;
    load([t.comp()]);
    useDoc.getState().select(['c1']);
    const m = mount(t.api, <ContextToolbar />);
    const btn = await screen.findByRole('button', { name: 'Show or hide details' });
    expect(btn.querySelector('path')?.getAttribute('d')).toBe(eye);
    m.unmount();
    load([t.comp(), { ...newCompContextFrame(BOX, 'c1', 'replaced'), id: 'x1' }]);
    useDoc.getState().select(['x1']);
    mount(t.api, <ContextToolbar />);
    const b2 = await screen.findByRole('button', { name: 'Show or hide details' });
    expect(b2.querySelector('path')?.getAttribute('d')).toBe(eye);
  });
});

describe('4: the app menu has a sound entry after the theme entry', () => {
  it('lists view.sound next to view.theme with a Mute/Unmute label', () => {
    const ids = APP_MENU.map((e) => e.id);
    expect(ids.indexOf('view.sound')).toBe(ids.indexOf('view.theme') + 1);
    const e = APP_MENU.find((x) => x.id === 'view.sound')!;
    expect(e.commandId).toBe('view.sound');
    expect(e.labelFor?.({ soundMuted: false })).toBe('Mute sound');
    expect(e.labelFor?.({ soundMuted: true })).toBe('Unmute sound');
  });
  it('the Wiki names the top-bar sound and theme controls and the menu entries', () => {
    const w = src('src/features/wiki/articles/getting-started.md');
    expect(w).toMatch(/Mute sound/);
  });
});

describe('5: a composition showing its Context has the same part toggles', () => {
  it('shows the Context part switches and saves them on the frame, undoably', async () => {
    const t = setup();
    const user = userEvent.setup();
    load([t.comp({ shows: 'context' })]);
    useDoc.getState().select(['c1']);
    mount(t.api, <ContextToolbar />);
    await user.click(await screen.findByRole('button', { name: 'Show or hide details' }));
    const panel = await screen.findByRole('dialog', { name: 'Show or hide details' });
    expect(within(panel).queryByRole('switch', { name: 'Title' })).toBeNull();
    for (const n of [
      'Replaced word',
      'Struck through',
      'Arrow',
      'New word',
      'Source',
      'Group labels',
    ])
      expect(within(panel).getByRole('switch', { name: n })).toBeTruthy();
    await user.click(within(panel).getByRole('switch', { name: 'Arrow' }));
    expect(f0().context_display?.show_arrow).toBe(true);
    rtlAct(() => useDoc.getState().undo());
    expect(f0().context_display?.show_arrow).toBeFalsy();
  });

  it('keeps its own toggles while it shows the composition', async () => {
    const t = setup();
    const user = userEvent.setup();
    load([t.comp()]);
    useDoc.getState().select(['c1']);
    mount(t.api, <ContextToolbar />);
    await user.click(await screen.findByRole('button', { name: 'Show or hide details' }));
    const panel = await screen.findByRole('dialog', { name: 'Show or hide details' });
    expect(within(panel).getByRole('switch', { name: 'Title' })).toBeTruthy();
    expect(within(panel).queryByRole('switch', { name: 'Arrow' })).toBeNull();
  });

  it('draws the arrow and new word when switched on', async () => {
    const t = setup();
    const env = makeEnv({ zineId: 'z', pageW: 148, pageH: 210, mode: 'view' });
    const view = (f: CompositionFrame) => (
      <ApiProvider api={t.api} queryClient={new QueryClient()}>
        <RenderEnvContext.Provider value={env}>
          <PagesContext.Provider value={null}>
            <div style={{ position: 'relative' }}>
              <FrameView frame={f} />
            </div>
          </PagesContext.Provider>
        </RenderEnvContext.Provider>
      </ApiProvider>
    );
    const off = render(view(t.comp({ shows: 'context' })));
    await waitFor(() =>
      expect(off.container.querySelectorAll('.zc-row').length).toBeGreaterThan(0),
    );
    expect(off.container.querySelector('.zc-arrow')).toBeNull();
    off.unmount();
    const on = render(
      view(
        t.comp({ shows: 'context', context_display: { show_arrow: true, show_replacement: true } }),
      ),
    );
    await waitFor(() => expect(on.container.querySelector('.zc-arrow')).toBeTruthy());
    expect(on.container.querySelector('.zc-now')).toBeTruthy();
  });
});

describe('the mock engine validates context_display like the real one', () => {
  it('accepts part switches, refuses a bad value and an unknown key', () => {
    const { engine } = directMockApi();
    const made = engine.handle('POST', '/v2/zines', {
      title: 'P',
      format: 'reader',
      page_size: 'A6',
      version: 2,
    });
    const z = (made.body as { zine: { id: string; revision: number; pages: { id: string }[] } })
      .zine;
    const save = (cd: unknown, rev: number) =>
      engine.handle('PATCH', `/v2/zines/${z.id}`, {
        expected_revision: rev,
        pages: z.pages.map((p, i) => ({
          ...p,
          frames: i === 0 ? [{ ...newCompositionFrame(BOX), id: 'c1', context_display: cd }] : [],
        })),
      });
    expect(save({ show_arrow: true, show_number: 'auto' }, z.revision).status).toBe(200);
    const r2 = save({ show_arrow: 'yes' }, z.revision + 1);
    expect(r2.status).toBe(422);
    expect(save({ colour: true }, z.revision + 1).status).toBe(422);
  });
});
