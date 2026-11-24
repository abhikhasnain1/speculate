// R10: composition frames match Compose. The scaled look in a frame, the pure Match Compose logic, the way a composition
// enters a zine, and the parity details (struck-through line height, Notes, no hyphens).
import { QueryClient } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { ApiProvider } from '../../../src/api/provider';
import { FrameView } from '../../../src/features/zines/render/FrameView';
import { RenderEnvContext, makeEnv } from '../../../src/features/zines/render/env';
import { expandLayout } from '../../../src/features/zines/layouts';
import {
  blankPage,
  newCompContextFrame,
  newCompositionFrame,
  newContextFrame,
} from '../../../src/features/zines/model';
import type { CompContextFrame, CompositionFrame, Page } from '../../../src/features/zines/model';
import {
  matchComposePages,
  matchesCompose,
  withoutOwnLook,
} from '../../../src/features/zines/matchCompose';
import { directMockApi } from '../../contract/helpers';

const BOX = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
const page = (frames: unknown[]): Page => ({ ...blankPage('p'), frames: frames as Page['frames'] });
const OWN = {
  block: { font: 'sans', size: 20, color: '#1C1A17', effects: { marks: { style: 'block' } } },
  effects: { marks: { color: '#f00' } },
};

describe('matchComposePages', () => {
  it('moves the frame and its linked Context frames, on any page, and clears the look', () => {
    const comp = {
      ...newCompositionFrame(BOX),
      id: 'c',
      variant_id: 'v',
      revision: 3,
      ...OWN,
    } as CompositionFrame;
    const ctx = {
      ...newCompContextFrame(BOX, 'c'),
      id: 'k',
      show_arrow: true,
      ...OWN,
    } as CompContextFrame;
    const group = { ...newContextFrame(BOX), id: 'g', variant_id: 'v', revision: 2 };
    const pages = [page([comp]), page([ctx, group])];
    const out = matchComposePages(pages, 'c', new Map([['v', 9]]));
    const c = out[0]!.frames[0] as CompositionFrame;
    expect(c.revision).toBe(9);
    expect(c.block).toEqual({ size: 20 });
    expect(c.effects).toEqual({});
    // the linked Context frame keeps its toggles; the unlinked group is left alone
    expect((out[1]!.frames[0] as CompContextFrame).show_arrow).toBe(true);
    expect((out[1]!.frames[1] as { revision: number }).revision).toBe(2);
    expect(matchesCompose(c, 9)).toBe(true);
    expect(matchesCompose({ ...c, revision: 3 }, 9)).toBe(false);
    expect(matchesCompose({ ...c, effects: { marks: { a: 1 } } } as never, 9)).toBe(false);
    // the input is not mutated
    expect((pages[0]!.frames[0] as CompositionFrame).revision).toBe(3);
  });
});

describe('a composition enters a zine as Compose has it', () => {
  it.each(['composition', 'context', 'paragraph_group'])(
    'the %s layout has no own look and no engine colour',
    (layout) => {
      for (const f of expandLayout(layout, 105, 148, { variant_id: 'v', revision: 4 })) {
        if (f.type === 'image' || f.type === 'shape') continue;
        expect(f.block).toEqual({});
        expect(f.effects).toEqual({});
      }
    },
  );
  it('withoutOwnLook drops effects and look keys but keeps size', () => {
    const f = withoutOwnLook({ ...newCompositionFrame(BOX), ...OWN } as CompositionFrame);
    expect(f.block).toEqual({ size: 20 });
    expect(f.effects).toEqual({});
  });
});

describe('composition text parity with Compose', () => {
  async function draw(effects: unknown) {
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
      block: { effects },
      runs_set: [],
    });
    expect(f.status).toBe(200);
    const env = makeEnv({ zineId: 'z', pageW: 148, pageH: 210, mode: 'view' });
    const frame = { ...newCompositionFrame(BOX), id: 'c', variant_id: v.id, revision: null };
    const r = render(
      <ApiProvider
        api={api}
        queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <RenderEnvContext.Provider value={env}>
          <div style={{ position: 'relative' }}>
            <FrameView frame={frame} />
          </div>
        </RenderEnvContext.Provider>
      </ApiProvider>,
    );
    await waitFor(() => expect(r.container.querySelector('.zf-poem')?.textContent).toBeTruthy());
    return r.container.querySelector<HTMLElement>('.zf-flow')!;
  }
  it('struck through gets 0.4 more line height', async () => {
    const plain = await draw({ marks: { style: 'underline' } });
    const ghost = await draw({ marks: { style: 'strike_ghost' } });
    const lh = (e: HTMLElement) => parseFloat(e.style.lineHeight);
    expect(lh(ghost) - lh(plain)).toBeCloseTo(0.4, 2);
  });
  it('Notes lists the changed words under the text', async () => {
    const flow = await draw({ marks: { style: 'cite_sup', citations: 'notes' } });
    expect(flow.querySelector('.zf-notes li')).not.toBeNull();
    const none = await draw({ marks: { style: 'cite_sup', citations: 'inline' } });
    expect(none.querySelector('.zf-notes')).toBeNull();
  });
  it('the zine sheet turns hyphens off for composition and Context text', () => {
    const css = fs.readFileSync(
      path.resolve(__dirname, '../../../src/features/zines/render/render.css'),
      'utf8',
    );
    expect(css).toMatch(/\.zf-flow\.zf-composition[^{]*\{[^}]*hyphens: manual/);
    expect(css).toMatch(/font-feature-settings: 'liga', 'kern'/);
  });
});
