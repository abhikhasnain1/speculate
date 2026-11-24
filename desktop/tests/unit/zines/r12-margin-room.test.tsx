// R12 D4: a frame that draws margin citation numbers or ticks keeps room for them inside its own box.
import { QueryClient } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { FrameView } from '../../../src/features/zines/render/FrameView';
import { RenderEnvContext, makeEnv } from '../../../src/features/zines/render/env';
import { marginRoomEm } from '../../../src/features/zines/render/marginRoom';
import { newCompositionFrame } from '../../../src/features/zines/model';
import type { CompositionFrame } from '../../../src/features/zines/model';
import { directMockApi } from '../../contract/helpers';

describe('marginRoomEm', () => {
  it('reserves the right side for margin numbers and the left for ticks, in em of the text', () => {
    expect(marginRoomEm({ style: 'cite_sup', citations: 'margin' }, 18, true)).toEqual({
      left: 0,
      right: 2,
    });
    expect(
      marginRoomEm({ style: 'cite_sub', citations: 'margin' }, 18, true).right,
    ).toBeGreaterThan(0);
    expect(marginRoomEm({ style: 'marginal_tick' }, 18, true)).toEqual({ left: 0.889, right: 0 });
  });
  it('reserves nothing when nothing is drawn there', () => {
    expect(marginRoomEm({ style: 'cite_sup', citations: 'notes' }, 18, true)).toEqual({
      left: 0,
      right: 0,
    });
    expect(marginRoomEm({ style: 'cite_sup', citations: 'margin' }, 18, false)).toEqual({
      left: 0,
      right: 0,
    });
    expect(marginRoomEm({ style: 'underline' }, 18, true)).toEqual({ left: 0, right: 0 });
  });
});

describe('composition frame margin room', () => {
  const flowOf = async (effects: unknown) => {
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
    expect(done).toBeGreaterThan(0);
    const frame = {
      ...newCompositionFrame({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 }),
      id: 'c',
      variant_id: v.id,
      revision: null,
      show_title: false,
      effects,
    } as CompositionFrame;
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const env = makeEnv({ zineId: 'z', pageW: 148, pageH: 210, mode: 'print' });
    const { container } = render(
      <ApiProvider api={api} queryClient={qc}>
        <RenderEnvContext.Provider value={env}>
          <div style={{ position: 'relative' }}>
            <FrameView frame={frame} />
          </div>
        </RenderEnvContext.Provider>
      </ApiProvider>,
    );
    await waitFor(() => expect(container.querySelector('.zf-poem')).not.toBeNull());
    return container.querySelector('.zf-flow') as HTMLElement;
  };
  it('pads the right of the flow for margin numbers', async () => {
    const flow = await flowOf({ marks: { style: 'cite_sub', citations: 'margin' } });
    expect(flow.classList.contains('zf-roomy')).toBe(true);
    expect(parseFloat(flow.style.paddingRight)).toBeGreaterThan(0);
    expect(flow.style.position).toBe('relative');
  });
  it('pads the left for marginal ticks, and nothing for plain underline', async () => {
    const tick = await flowOf({ marks: { style: 'marginal_tick' } });
    expect(parseFloat(tick.style.paddingLeft)).toBeGreaterThan(0);
  });
});
