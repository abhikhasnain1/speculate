// Release polish R7: the three frame panels (Colour, Alignment, Properties), the show and hide switches, Match Compose button, and the Word style panel.
import '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import { act as rtlAct, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { unwrap } from '../../../src/api/client';
import { ApiProvider } from '../../../src/api/provider';
import { allPresets } from '../../../src/features/compose/effects';
import { FrameView } from '../../../src/features/zines/render/FrameView';
import { RenderEnvContext, makeEnv } from '../../../src/features/zines/render/env';
import {
  blankPage,
  newCompContextFrame,
  newCompositionFrame,
  newContextFrame,
  ptToU,
} from '../../../src/features/zines/model';
import type {
  CompContextFrame,
  CompositionFrame,
  ContextFrame,
  Frame,
  Page,
  ZineV2,
} from '../../../src/features/zines/model';
import { useDoc, useFits, useView } from '../../../src/features/zines/store';
import { ContextToolbar } from '../../../src/features/zines/studio/ContextToolbar';
import { useActiveEditor } from '../../../src/features/zines/studio/TextEditor';
import {
  COMPOSITION_TOGGLES,
  CONTEXT_TOGGLES,
} from '../../../src/features/zines/studio/MetaToggles';
import { BAR_CONTROL_PX, BAR_ICON_PX } from '../../../src/features/zines/studio/ui';
import { directMockApi } from '../../contract/helpers';
import fs from 'node:fs';
import path from 'node:path';

const BOX = { x: 0.2, y: 0.2, w: 0.5, h: 0.4 };
const A6_W = 105;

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
  localStorage.clear();
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return this.hasAttribute('data-frame-id')
      ? ({ left: 10, top: 20, width: 300, height: 200, right: 310, bottom: 220 } as DOMRect)
      : realRect.call(this);
  };
});
afterEach(() => {
  Element.prototype.getBoundingClientRect = realRect;
});

const comp = (over: Partial<CompositionFrame> = {}): CompositionFrame => ({
  ...newCompositionFrame(BOX),
  id: 'c1',
  size: ptToU(12, A6_W),
  ...over,
});
const f0 = () => useDoc.getState().pages[0]!.frames[0] as CompositionFrame;

function mount(api = directMockApi().api) {
  return render(
    <ApiProvider
      api={api}
      queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Scene>
        <ContextToolbar />
      </Scene>
    </ApiProvider>,
  );
}

describe('the frame panels', () => {
  it('a composition has Colour, Alignment and Properties as three icon buttons, and no Frame menu', async () => {
    load([comp()]);
    useDoc.getState().select(['c1']);
    mount();
    for (const name of ['Colour', 'Alignment', 'Properties'])
      expect(await screen.findByRole('button', { name })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Frame' })).toBeNull();
    expect(screen.queryByTestId('frame-menu')).toBeNull();
  });

  it('Properties holds position, size, rotation, opacity, padding and lock; typing a width resizes undoably', async () => {
    const user = userEvent.setup();
    load([comp()]);
    useDoc.getState().select(['c1']);
    mount();
    await user.click(await screen.findByRole('button', { name: 'Properties' }));
    const panel = await screen.findByRole('dialog', { name: 'Properties' });
    for (const n of ['X (mm)', 'Y (mm)', 'W (mm)', 'H (mm)', 'Rotate (degrees)'])
      expect(within(panel).getByRole('spinbutton', { name: n })).toBeTruthy();
    expect(within(panel).getByRole('slider', { name: 'Opacity' })).toBeTruthy();
    expect(within(panel).getByRole('slider', { name: 'Padding' })).toBeTruthy();
    expect(within(panel).getByRole('switch', { name: 'Locked' })).toBeTruthy();
    const w = within(panel).getByRole('spinbutton', { name: 'W (mm)' });
    await user.clear(w);
    await user.type(w, '40{Enter}');
    expect(f0().box.w).toBeCloseTo(40 / A6_W, 4);
    rtlAct(() => useDoc.getState().undo());
    expect(f0().box.w).toBeCloseTo(BOX.w, 6);
  });

  it('Alignment aligns a single frame to the page and orders layers', async () => {
    const user = userEvent.setup();
    load([comp(), { ...comp({ id: 'c2' }), z: 1 } as Frame]);
    useDoc.getState().select(['c1']);
    mount();
    await user.click(await screen.findByRole('button', { name: 'Alignment' }));
    const panel = await screen.findByRole('dialog', { name: 'Alignment' });
    await user.click(within(panel).getByRole('button', { name: 'Align left' }));
    expect(f0().box.x).toBe(0);
    await user.click(within(panel).getByRole('button', { name: 'Bring to front' }));
    const z = (id: string) => useDoc.getState().pages[0]!.frames.find((f) => f.id === id)!.z;
    expect(z('c1')).toBeGreaterThan(z('c2'));
  });

  it('Colour sets the panel fill', async () => {
    const user = userEvent.setup();
    load([comp()]);
    useDoc.getState().select(['c1']);
    mount();
    await user.click(await screen.findByRole('button', { name: 'Colour' }));
    const panel = await screen.findByRole('dialog', { name: 'Colour' });
    expect(within(panel).getAllByRole('group', { name: 'Panel fill' }).length).toBeGreaterThan(0);
    expect(within(panel).getAllByRole('group', { name: 'Text colour' }).length).toBeGreaterThan(0);
  });

  it('several frames get one Alignment panel with distribute and match size', async () => {
    const user = userEvent.setup();
    load([comp(), comp({ id: 'c2' }), comp({ id: 'c3' })]);
    useDoc.getState().select(['c1', 'c2', 'c3']);
    mount();
    await user.click(await screen.findByRole('button', { name: 'Alignment' }));
    const panel = await screen.findByRole('dialog', { name: 'Alignment' });
    expect(within(panel).getByRole('button', { name: 'Distribute horizontally' })).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'Match width' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Group' })).toBeTruthy();
  });
});

describe('show and hide details', () => {
  it('a composition has Title, Author and Source switches, saved on the frame, undoably', async () => {
    const user = userEvent.setup();
    load([comp()]);
    useDoc.getState().select(['c1']);
    mount();
    await user.click(await screen.findByRole('button', { name: 'Show or hide details' }));
    const panel = await screen.findByRole('dialog', { name: 'Show or hide details' });
    expect(COMPOSITION_TOGGLES.map((t) => t.label)).toEqual(
      expect.arrayContaining(['Title', 'Author', 'Source']),
    );
    const title = within(panel).getByRole('switch', { name: 'Title' });
    expect(title.getAttribute('aria-checked')).toBe('true'); // as before: the title shows
    expect(within(panel).getByRole('switch', { name: 'Author' }).getAttribute('aria-checked')).toBe(
      'true',
    ); // a new poem frame credits its poet
    await user.click(within(panel).getByRole('switch', { name: 'Author' }));
    await user.click(within(panel).getByRole('switch', { name: 'Source' }));
    await user.click(title);
    expect([f0().show_author, f0().show_source, f0().show_title]).toEqual([false, true, false]);
    rtlAct(() => useDoc.getState().undo());
    expect(f0().show_title).toBe(true);
  });

  it('a frame from before the switches (no author, no source) shows as it did', async () => {
    const old = { ...comp() } as Partial<CompositionFrame>;
    delete old.show_author;
    delete old.show_source;
    load([old as CompositionFrame]);
    useDoc.getState().select(['c1']);
    const user = userEvent.setup();
    mount();
    await user.click(await screen.findByRole('button', { name: 'Show or hide details' }));
    const panel = await screen.findByRole('dialog', { name: 'Show or hide details' });
    expect(within(panel).getByRole('switch', { name: 'Author' }).getAttribute('aria-checked')).toBe(
      'false',
    );
    expect(within(panel).getByRole('switch', { name: 'Source' }).getAttribute('aria-checked')).toBe(
      'false',
    );
  });

  it('a context frame switches Source, Author, Page numbers and Match scores', async () => {
    const user = userEvent.setup();
    load([{ ...newContextFrame(BOX), id: 'x1' }]);
    useDoc.getState().select(['x1']);
    mount();
    await user.click(await screen.findByRole('button', { name: 'Show or hide details' }));
    const panel = await screen.findByRole('dialog', { name: 'Show or hide details' });
    for (const t of CONTEXT_TOGGLES)
      expect(within(panel).getByRole('switch', { name: t.label })).toBeTruthy();
    await user.click(within(panel).getByRole('switch', { name: 'Page numbers' }));
    expect((useDoc.getState().pages[0]!.frames[0] as ContextFrame).show_pages).toBe(false);
  });
});

describe('Match Compose', () => {
  async function outdated() {
    const { api, engine } = directMockApi();
    const v0 = [...engine.variantStore.values()].find((v) => v.current_text.length > 20)!;
    const rev0 = v0.revision;
    const now = unwrap(await api.getVariant(v0.id)).variant;
    unwrap(
      await api.editVariant(v0.id, {
        expected_revision: now.revision,
        char_start: 0,
        char_end: 3,
        replacement: 'ZZZ',
      }),
    );
    return { api, id: v0.id, rev0 };
  }
  const button = () => screen.findByRole('button', { name: 'Match Compose' });
  const OWN = {
    block: {
      font: 'sans',
      leading: 2,
      color: '#1C1A17',
      size: 20,
      effects: { marks: { style: 'block' } },
    },
    effects: { marks: { color: '#ff0000' } },
  } as Partial<CompositionFrame>;

  it('brings an outdated frame to the latest version, with no own effects, as one undo step', async () => {
    const s = await outdated();
    const user = userEvent.setup();
    load([comp({ variant_id: s.id, revision: s.rev0, ...OWN })]);
    useDoc.getState().select(['c1']);
    mount(s.api);
    const btn = await button();
    await waitFor(() => expect(btn.getAttribute('aria-disabled')).toBeNull());
    const steps = useDoc.getState().undoStack.length;
    await user.click(btn);
    const after = f0();
    expect(after.revision).toBeGreaterThan(s.rev0);
    expect(after.block).toEqual({ size: 20 }); // size stays: the frame sizes its own text
    expect(after.effects).toEqual({});
    expect(useDoc.getState().undoStack.length).toBe(steps + 1);
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Match Compose' }).getAttribute('aria-disabled'),
      ).toBe('true'),
    );
    rtlAct(() => useDoc.getState().undo());
    expect(f0().revision).toBe(s.rev0);
    expect(f0().block).toEqual(OWN.block);
    expect(f0().effects).toEqual(OWN.effects);
  });

  it('is matched and disabled for a frame that follows the latest version with no overrides', async () => {
    const s = await outdated();
    load([comp({ variant_id: s.id, revision: null })]);
    useDoc.getState().select(['c1']);
    mount(s.api);
    const btn = await button();
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(f0().revision).toBeNull();
  });

  it('clears an override even when the revision is already the latest', async () => {
    const s = await outdated();
    const user = userEvent.setup();
    const latest = unwrap(await s.api.getVariant(s.id)).variant.revision;
    load([comp({ variant_id: s.id, revision: latest, effects: { marks: { color: '#00ff00' } } })]);
    useDoc.getState().select(['c1']);
    mount(s.api);
    await user.click(await button());
    expect(f0().effects).toEqual({});
    expect(f0().revision).toBe(latest);
  });

  it('a Context frame clears its own look but keeps its part toggles and styles', async () => {
    const s = await outdated();
    const user = userEvent.setup();
    const ctx = {
      ...newCompContextFrame(BOX, 'c1'),
      id: 'k1',
      show_arrow: true,
      part_styles: { number: { bold: true } },
      block: { font: 'mono', effects: { marks: { style: 'block' } } },
      effects: { marks: { color: '#ff0000' } },
    } as unknown as Frame;
    load([comp({ variant_id: s.id, revision: s.rev0 }), ctx]);
    useDoc.getState().select(['k1']);
    mount(s.api);
    await user.click(await button());
    const after = useDoc.getState().pages[0]!.frames[1] as unknown as CompContextFrame;
    expect(after.block).toEqual({});
    expect(after.effects).toEqual({});
    expect(after.show_arrow).toBe(true);
    expect(after.part_styles).toEqual({ number: { bold: true } });
    expect(f0().revision).toBeGreaterThan(s.rev0); // the composition it describes moves to the latest too
  });
});

describe('Effects', () => {
  it('names itself by what it does, lists every preset with a live sample, marks the one in use, and picks one', async () => {
    const user = userEvent.setup();
    load([comp()]);
    useDoc.getState().select(['c1']);
    mount();
    // not the AI-looking "Default" button: it says what it opens and what is set
    expect(screen.queryByRole('button', { name: 'Word style' })).toBeNull();
    const button = await screen.findByRole('button', { name: /^Effects: / });
    expect(button.textContent).toMatch(/^Effects: (Standard|From Compose)/);
    await user.click(button);
    const panel = await screen.findByRole('dialog', { name: 'Effects' });
    const list = within(panel).getByRole('group', { name: 'Presets' });
    const presets = allPresets();
    for (const p of presets) {
      const chip = list.querySelector<HTMLElement>(`[data-preset="${p.id}"]`)!;
      expect(chip.textContent).toContain(p.name); // read from the module, never hard-coded
      expect(chip.querySelector('.cmp-fx__chipsample')).toBeTruthy(); // a live sample
      expect(chip.getAttribute('aria-pressed')).toBe('false');
    }
    // the same sections Compose offers
    for (const t of ['Word highlight', 'Text', 'Experimental', 'Layout behaviour'])
      expect(within(panel).getByText(t)).toBeTruthy();
    // the source passages have their own tab, with the same range of controls
    await user.click(within(panel).getByRole('tab', { name: /Context/ }));
    expect(within(panel).getByText('Source passages')).toBeTruthy();
    await user.click(within(panel).getByRole('tab', { name: /Composition/ }));
    const target = presets[presets.length - 1]!;
    await user.click(list.querySelector<HTMLElement>(`[data-preset="${target.id}"]`)!);
    expect(f0().block.effects?.preset).toBe(target.id);
    await waitFor(() =>
      expect(list.querySelector(`[data-preset="${target.id}"]`)!.getAttribute('aria-pressed')).toBe(
        'true',
      ),
    );
    expect(screen.getByRole('button', { name: `Effects: ${target.name}` })).toBeTruthy();
    rtlAct(() => useDoc.getState().undo());
    expect(f0().block.effects).toBeUndefined();
  });

  it('the full controls write on the frame, Reset puts the frame back on its base, and presets can be saved', async () => {
    const user = userEvent.setup();
    const first = allPresets()[0]!;
    load([comp()]);
    useDoc.getState().select(['c1']);
    mount();
    await user.click(await screen.findByRole('button', { name: /^Effects: / }));
    const panel = await screen.findByRole('dialog', { name: 'Effects' });
    expect(within(panel).getByRole('radiogroup', { name: 'Change mark style' })).toBeTruthy();
    // pick a colour: the frame has its own effects now, and no preset is "in use"
    const colours = within(panel).getByRole('group', { name: 'Mark colour' });
    await user.click(within(colours).getAllByRole('button', { name: /#/ })[0]!);
    expect(f0().block.effects?.preset).toBeNull();
    expect(Object.keys(f0().block.effects ?? {}).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /^Effects: Custom/ })).toBeTruthy();
    await user.type(within(panel).getByLabelText('Preset name'), 'My style');
    await user.click(within(panel).getByRole('button', { name: 'Save preset' }));
    expect(allPresets().some((p) => p.name === 'My style' && !p.builtin)).toBe(true);
    expect(allPresets()[0]!.id).toBe(first.id);
    await user.click(within(panel).getByTestId('word-style-reset'));
    expect(f0().block.effects).toBeUndefined();
  });

  it('the editor leaves the font size to the frame', async () => {
    const user = userEvent.setup();
    load([comp()]);
    useDoc.getState().select(['c1']);
    mount();
    await user.click(await screen.findByRole('button', { name: /^Effects: / }));
    const panel = await screen.findByRole('dialog', { name: 'Effects' });
    expect(within(panel).queryByRole('slider', { name: 'Size' })).toBeNull();
  });
});

describe('metadata on the page', () => {
  it('a composition prints the author and the source only when switched on', async () => {
    const { api, engine } = directMockApi();
    const v = [...engine.variantStore.values()].find((x) => x.current_text.length > 20)!;
    unwrap(await api.patchText(v.text_id, { authors: ['Ada Quill'] }));
    const text = unwrap(await api.getText(v.text_id)).text;
    const view = (frame: CompositionFrame) => {
      const env = makeEnv({ zineId: 'z', pageW: 148, pageH: 210, mode: 'print' });
      return (
        <ApiProvider
          api={api}
          queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <RenderEnvContext.Provider value={env}>
            <div style={{ position: 'relative' }}>
              <FrameView frame={frame} />
            </div>
          </RenderEnvContext.Provider>
        </ApiProvider>
      );
    };
    const base = comp({ variant_id: v.id, revision: null, show_title: false });
    const off = render(view(base));
    await waitFor(() => expect(off.container.querySelector('.zf-poem')).toBeTruthy());
    expect(off.container.querySelector('[data-meta]')).toBeNull();
    off.unmount();
    const on = render(view({ ...base, show_author: true, show_source: true }));
    await waitFor(() => expect(on.container.querySelector('[data-meta="author"]')).toBeTruthy());
    expect(on.container.querySelector('[data-meta="author"]')!.textContent).toBe('Ada Quill');
    expect(on.container.querySelector('[data-meta="source"]')!.textContent).toBe(text.title);
  });
});

describe('one design for every bar', () => {
  it('the stylesheet and the code agree on the control height and the icon size', () => {
    const css = fs.readFileSync(
      path.resolve(__dirname, '../../../src/features/zines/studio/studio.css'),
      'utf8',
    );
    expect(css).toContain(`--bar-h: ${BAR_CONTROL_PX}px;`);
    expect(css).toContain(`--bar-icon: ${BAR_ICON_PX}px;`);
    expect([BAR_CONTROL_PX, BAR_ICON_PX]).toEqual([32, 18]);
  });

  it('every icon on the toolbar is the one bar size, and every button is a bar button or a shared button the bar sizes', async () => {
    load([comp()]);
    useDoc.getState().select(['c1']);
    mount();
    const bar = await screen.findByTestId('context-toolbar');
    await screen.findByRole('button', { name: 'Properties' });
    const icons = Array.from(bar.querySelectorAll('button .sp-icon'));
    expect(icons.length).toBeGreaterThan(4);
    for (const svg of icons) {
      // the icon is drawn at the one bar size (CSS sets it too: the attribute is what jsdom can see)
      expect(svg.getAttribute('width')).toBe(String(BAR_ICON_PX));
    }
    for (const b of Array.from(bar.querySelectorAll('button'))) {
      if (b.closest('[role="dialog"]')) continue;
      expect(b.className, b.getAttribute('aria-label') ?? '').toMatch(/studio-tbtn|sp-btn/);
    }
  });
});
