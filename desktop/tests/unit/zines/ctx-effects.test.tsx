// W8: the Effects sheet of a Context frame. What it writes (the frame's block.effects, as the sheet does) shows in the
// frame, over the composition's own effects, and a control that cannot show in the frame (the source-passage style in a
// frame that lists replaced words, the changed-word style in one that lists passages) is shown off, with the reason.
import { QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import {
  LIGHT_CONTEXT,
  MARK_DEFAULTS,
  PASSAGE_DEFAULTS,
  TEXT_DEFAULTS,
  applyPreset,
  allPresets,
  effectsPayload,
} from '../../../src/features/compose/effects';
import { EffectsEditor } from '../../../src/features/compose/ui/EffectsEditor';
import type { EffectsEditorProps } from '../../../src/features/compose/ui/EffectsEditor';
import { ContextShell } from '../../../src/features/zines/render/ContextBody';
import { RenderEnvContext, makeEnv } from '../../../src/features/zines/render/env';
import { PagesContext } from '../../../src/features/zines/render/linked';
import { contextUnused } from '../../../src/features/zines/studio/ContextControls';
import { newCompContextFrame, newCompositionFrame } from '../../../src/features/zines/model';
import type { CompositionFrame, ContextView } from '../../../src/features/zines/model';
import { directMockApi } from '../../contract/helpers';
import '../ui/dom';

const env = makeEnv({ zineId: 'z', pageW: 148, pageH: 210, mode: 'view' });
const box = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };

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
    if (!tok.is_word || done >= 4) continue;
    const r = engine.handle('POST', `/v2/variants/${v.id}/cycle`, {
      expected_revision: v.revision,
      char_start: tok.char_start,
      char_end: tok.char_end,
      group_id: v.group_id,
      direction: 'next',
    });
    if (r.status === 200) done += 1;
  }
  // the composition wears the Riso preset, as in the sample zine
  const riso = allPresets().find((p) => p.id === 'riso')!;
  const comp: CompositionFrame = {
    ...newCompositionFrame(box),
    id: 'c',
    variant_id: v.id,
    revision: null,
    block: { effects: effectsPayload(applyPreset(riso)) } as CompositionFrame['block'],
  };
  const tree = (host: ReturnType<typeof newCompContextFrame>, kind: ContextView) => (
    <ApiProvider api={api} queryClient={client}>
      <RenderEnvContext.Provider value={env}>
        <PagesContext.Provider value={null}>
          <div style={{ position: 'relative' }}>
            <ContextShell
              host={host}
              comp={comp}
              view={kind}
              align={false}
              place="same"
              display={host}
              env={env}
            />
          </div>
        </PagesContext.Provider>
      </RenderEnvContext.Provider>
    </ApiProvider>
  );
  const client = new QueryClient();
  return { comp, tree };
}

describe('a Context frame draws what its Effects sheet writes', () => {
  it('the frame own block.effects win over the composition, and a change redraws the frame', async () => {
    const t = setup();
    const base = { ...newCompContextFrame(box, 'c', 'replaced'), id: 'x' };
    const withStyle = (style: string, colour: string) =>
      ({
        ...base,
        // what the sheet writes: the whole config in block.effects
        block: {
          effects: effectsPayload({
            preset: null,
            marks: { ...MARK_DEFAULTS[style as 'underline'], color: colour },
            passages: PASSAGE_DEFAULTS,
            text: TEXT_DEFAULTS,
          }),
        },
      }) as typeof base;
    const { container, rerender } = render(t.tree(withStyle('underline', '#ff48b0'), 'replaced'));
    await waitFor(() => expect(container.querySelector('.zc-was .fx-mark')).not.toBeNull());
    // not the composition's riso overprint
    expect(container.querySelector('.zc-was .fx-mark')!.className).toContain('fx-mark--underline');
    const colourOf = () => container.querySelector('.zc-was')!.innerHTML;
    const first = colourOf();
    rerender(t.tree(withStyle('rounded', '#0078bf'), 'replaced'));
    await waitFor(() =>
      expect(container.querySelector('.zc-was .fx-mark')!.className).toContain('fx-mark--rounded'),
    );
    // the colour changed as well, on the same frame
    expect(colourOf()).not.toBe(first);
  });
});

describe('the Effects sheet shows off what a Context frame does not draw', () => {
  const props = (unused: EffectsEditorProps['unused']) => ({
    config: {
      preset: null,
      marks: MARK_DEFAULTS.block,
      passages: PASSAGE_DEFAULTS,
      text: TEXT_DEFAULTS,
    },
    onChange: () => undefined,
    block: { font: 'serif', size: 18, leading: 1.5, tracking: 0, align: 'left' } as never,
    onBlockChange: () => undefined,
    context: LIGHT_CONTEXT,
    sample: {
      text: 'The lantern hums over the pale harbour.',
      marks: [{ start: 4, end: 11, original: 'lamp', current: 'lantern', index: 0 }],
    },
    passageSample: { text: 'A lantern hums over the pale harbour.', spans: [{ start: 2, end: 9 }] },
    unused,
  });
  const open = () => {
    const all: Record<string, boolean> = {};
    for (const id of ['highlight', 'text', 'experimental', 'layout', 'passages', 'passage-box'])
      all[id] = true;
    localStorage.setItem('speculate.effects.sections', JSON.stringify(all));
  };

  it('replaced view: the Context tab (source passages) and spacing and indent are off, with the reason', async () => {
    open();
    const { container } = render(<EffectsEditor {...props(contextUnused('replaced'))} />);
    // the Composition tab: spacing and indent are off, the weight and the word highlight are on
    const text = container.querySelector('[data-section="text"]')!;
    expect(
      within(text as HTMLElement).getByRole('spinbutton', { name: /Word spacing/ }),
    ).toHaveProperty('disabled', true);
    expect(
      within(text as HTMLElement).getByRole('spinbutton', { name: /Paragraph spacing/ }),
    ).toHaveProperty('disabled', true);
    expect(within(text as HTMLElement).getByRole('spinbutton', { name: /Weight/ })).toHaveProperty(
      'disabled',
      false,
    );
    expect(container.querySelector('[data-section="highlight"] fieldset')).toBeNull();
    // the Context tab
    screen.getByRole('tab', { name: /Context/ }).click();
    await waitFor(() =>
      expect(container.querySelector('[data-section="passages"]')).not.toBeNull(),
    );
    expect(container.querySelector('[data-section="passages"] fieldset[disabled]')).not.toBeNull();
    expect(container.querySelector('[data-testid="fx-inert-note"]')!.textContent).toMatch(
      /lists the replaced words/,
    );
  });

  it('passages view: the changed-word sections are off', () => {
    open();
    const { container } = render(<EffectsEditor {...props(contextUnused('passages'))} />);
    for (const id of ['highlight', 'experimental', 'layout'])
      expect(
        container.querySelector(`[data-section="${id}"] fieldset[disabled]`),
        id,
      ).not.toBeNull();
    expect(container.querySelector('[data-section="text"] fieldset')).toBeNull();
  });

  it('an editor with nothing unused has no disabled section', () => {
    open();
    const { container } = render(<EffectsEditor {...props({})} />);
    expect(container.querySelector('fieldset[disabled]')).toBeNull();
  });
});
