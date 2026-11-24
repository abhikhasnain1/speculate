// B1: a placed composition starts out looking exactly like it did in Compose. The variant's format (marks, passages, text
// settings, block font, leading, alignment, colour, runs) is the base layer; the frame's own studio edits sit on top.
import { QueryClient } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import {
  MARK_DEFAULTS,
  TEXT_DEFAULTS,
  allPresets,
  applyPreset,
} from '../../../src/features/compose/effects';
import { FrameView } from '../../../src/features/zines/render/FrameView';
import { RenderEnvContext, makeEnv } from '../../../src/features/zines/render/env';
import {
  effectsOrigin,
  mergeEffects,
  resolveVariantBlock,
  resolveVariantEffects,
  variantRuns,
} from '../../../src/features/zines/render/variantEffects';
import { newCompositionFrame } from '../../../src/features/zines/model';
import { directMockApi } from '../../contract/helpers';

const env = makeEnv({ zineId: 'z', pageW: 148, pageH: 210, mode: 'view' });
const box = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
const fmt = (block: Record<string, unknown>, runs: unknown[] = []) =>
  ({ format: { block, runs } }) as { format: never };

describe('layering the variant base with the frame', () => {
  it('the variant effects are the base when the frame has none', () => {
    const v = {
      ...fmt({
        effects: { preset: 'x', marks: { style: 'riso_overprint', color: '#00aa00', padX: 0.2 } },
      }),
      mark_theme: 'underline',
    };
    const cfg = resolveVariantEffects(env, v, [{}, {}]);
    expect(cfg.marks.style).toBe('riso_overprint');
    expect(cfg.marks.color).toBe('#00aa00');
    expect(cfg.marks.padX).toBe(0.2);
    expect(cfg.preset).toBe('x');
  });
  it('a frame edit wins key by key and clears the preset', () => {
    const v = fmt({ effects: { preset: 'x', marks: { style: 'block', color: '#00aa00' } } });
    const cfg = resolveVariantEffects(env, v, [{ marks: { color: '#ff0000' } }]);
    expect(cfg.marks.style).toBe('block');
    expect(cfg.marks.color).toBe('#ff0000');
    expect(cfg.preset).toBeNull();
  });
  it('a full payload from the studio replaces the base', () => {
    const p = applyPreset(allPresets()[1]!);
    const v = fmt({ effects: { marks: { style: 'strike_ghost' } } });
    const cfg = resolveVariantEffects(env, v, [
      { preset: p.preset, marks: p.marks, passages: p.passages, text: p.text },
    ]);
    expect(cfg.marks).toEqual(p.marks);
    expect(cfg.preset).toBe(p.preset);
  });
  it('no format at all falls back to the variant themes, as before', () => {
    const cfg = resolveVariantEffects(env, { mark_theme: 'block' } as never, []);
    expect(cfg.marks.style).toBe('block');
    expect(mergeEffects(undefined, {}, null)).toEqual({});
  });
  it('block settings: variant first, the frame on top, the engine default colour is not a choice', () => {
    const v = fmt({
      font: 'display',
      leading: 1.8,
      tracking: 0.02,
      align: 'center',
      color: '#1C1A17',
      size: 20,
    });
    expect(resolveVariantBlock(v, {})).toMatchObject({
      font: 'display',
      leading: 1.8,
      align: 'center',
    });
    expect(resolveVariantBlock(v, {}).color).toBeUndefined();
    expect(resolveVariantBlock(fmt({ color: '#aa0000' }), {}).color).toBe('#aa0000');
    expect(resolveVariantBlock(v, { font: 'mono' }).font).toBe('mono');
  });
  it('origin and runs', () => {
    const base = fmt({ effects: { marks: { style: 'block' } } }, [
      { start: 0, end: 3, bold: true },
    ]);
    expect(effectsOrigin(base, [{}])).toBe('compose');
    expect(effectsOrigin(base, [{ marks: { color: '#fff' } }])).toBe('custom');
    expect(effectsOrigin(fmt({}), [])).toBe('default');
    expect(variantRuns(base)).toHaveLength(1);
  });
});

function setup(block: Record<string, unknown>, runs: unknown[] = []) {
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
  const f = engine.handle('POST', `/v2/variants/${v.id}/format`, {
    expected_revision: v.revision,
    block,
    runs_set: runs,
  });
  if (f.status !== 200) throw new Error(`format failed ${f.status} ${JSON.stringify(f.body)}`);
  const frame = { ...newCompositionFrame(box), id: 'c', variant_id: v.id, revision: null };
  const draw = (fr = frame) =>
    render(
      <ApiProvider api={api} queryClient={new QueryClient()}>
        <RenderEnvContext.Provider value={env}>
          <div style={{ position: 'relative' }}>
            <FrameView frame={fr} />
          </div>
        </RenderEnvContext.Provider>
      </ApiProvider>,
    );
  return { draw, frame };
}

describe('a composition frame wears the Compose effects', () => {
  it('draws the stored style, colour and text settings with no frame effects', async () => {
    const t = setup({
      font: 'mono',
      leading: 1.9,
      effects: {
        preset: null,
        marks: { ...MARK_DEFAULTS.block, style: 'block', color: '#12ab34' },
        passages: {},
        text: { ...TEXT_DEFAULTS, wordSpacing: 0.3 },
      },
    });
    const { container } = t.draw();
    await waitFor(() => expect(container.querySelectorAll('.fx-mark').length).toBeGreaterThan(0));
    expect(container.querySelector('.fx-mark')?.className).toContain('fx-mark--block');
    expect(container.querySelector('.fx-mark')?.className).not.toContain('fx-mark--underline');
    const flow = container.querySelector('.zf-flow') as HTMLElement;
    expect(flow.style.fontFamily).toContain('JetBrains Mono');
    expect(flow.style.lineHeight.startsWith('1.9') || Number(flow.style.lineHeight) >= 1.9).toBe(
      true,
    );
  });
  it('the frame own effects still win', async () => {
    const t = setup({ effects: { marks: { ...MARK_DEFAULTS.block, style: 'block' } } });
    const frame = {
      ...t.frame,
      block: { effects: { preset: null, marks: { ...MARK_DEFAULTS.rounded, style: 'rounded' } } },
    } as never;
    const { container } = t.draw(frame);
    await waitFor(() => expect(container.querySelectorAll('.fx-mark').length).toBeGreaterThan(0));
    expect(container.querySelector('.fx-mark')?.className).toContain('fx-mark--rounded');
  });
  it('draws the format runs', async () => {
    const t = setup({}, [{ start: 0, end: 4, bold: true }]);
    const { container } = t.draw();
    await waitFor(() => expect(container.querySelector('.zf-poem')).not.toBeNull());
    await waitFor(() =>
      expect(container.querySelector('.zf-poem span[style*="font-weight"]')).not.toBeNull(),
    );
  });
});
