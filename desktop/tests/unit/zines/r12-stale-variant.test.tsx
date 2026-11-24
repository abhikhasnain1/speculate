// R12 D3: a Compose save refreshes the zine's copy of the variant (the zine reads the same cache entry Compose writes).
import { QueryClient } from '@tanstack/react-query';
import { act, render, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { unwrap } from '../../../src/api/client';
import { ApiProvider } from '../../../src/api/provider';
import { qk } from '../../../src/api/queries/keys';
import { FrameView } from '../../../src/features/zines/render/FrameView';
import { RenderEnvContext, makeEnv } from '../../../src/features/zines/render/env';
import { newCompositionFrame } from '../../../src/features/zines/model';
import { directMockApi } from '../../contract/helpers';

describe('zine copy of a variant', () => {
  it('shows a Compose save at once, without waiting for the stale time', async () => {
    const { api, engine } = directMockApi();
    const v0 = [...engine.variantStore.values()].find((v) => v.current_text.length > 20)!;
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const env = makeEnv({ zineId: 'z', pageW: 148, pageH: 210, mode: 'edit' });
    const frame = {
      ...newCompositionFrame({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 }),
      id: 'c',
      variant_id: v0.id,
      revision: null,
      show_title: false,
    };
    const { container } = render(
      <ApiProvider api={api} queryClient={qc}>
        <RenderEnvContext.Provider value={env}>
          <div style={{ position: 'relative' }}>
            <FrameView frame={frame} />
          </div>
        </RenderEnvContext.Provider>
      </ApiProvider>,
    );
    const poem = () => container.querySelector('.zf-poem')?.textContent ?? '';
    await waitFor(() => expect(poem()).toContain(v0.current_text.slice(0, 10)));
    // what Compose does after a save: it writes the new variant into the shared cache
    const now = unwrap(await api.getVariant(v0.id)).variant;
    const saved = unwrap(
      await api.editVariant(v0.id, {
        expected_revision: now.revision,
        char_start: 0,
        char_end: 3,
        replacement: 'ZZZ',
      }),
    ).variant;
    act(() => {
      qc.setQueryData(qk.variants.detail(v0.id), saved);
    });
    await waitFor(() => expect(poem().startsWith('ZZZ')).toBe(true));
  });
});
