// A composition that was given a Context keeps the citation style Add context wrote on the frame itself; the Effects
// sheet's radios must still change how the words look (they write the layer that used to sit under that one).
import '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import { renderHook, act as rtlAct } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { blankPage, newCompositionFrame } from '../../../src/features/zines/model';
import type { CompositionFrame, ZineV2 } from '../../../src/features/zines/model';
import { useDoc } from '../../../src/features/zines/store';
import { addContextFor } from '../../../src/features/zines/studio/ContextControls';
import { useFrameEffects } from '../../../src/features/zines/studio/WordStyle';
import { resolveVariantConfig } from '../../../src/features/zines/render/variantEffects';
import { directMockApi } from '../../contract/helpers';

const frame = (): CompositionFrame => ({
  ...newCompositionFrame({ x: 0.1, y: 0.1, w: 0.4, h: 0.5 }),
  id: 'c1',
  variant_id: 'v1',
});
const now = () => useDoc.getState().pages[0]!.frames.find((f) => f.id === 'c1') as CompositionFrame;

describe('Word style on a composition that has a Context', () => {
  it('a different mark style chosen in the Effects sheet shows on the poem', () => {
    useDoc.getState().load({
      id: 'z',
      title: 't',
      description: '',
      format: 'reader',
      page_size: 'A6',
      custom_mm: null,
      revision: 0,
      version: 2,
      riso: { enabled: false, inks: [], paper: '#fff' },
      created_at: '',
      updated_at: '',
      page_count: 2,
      export_count: 0,
      finished_size_mm: { w_mm: 105, h_mm: 148 },
      pages: [{ ...blankPage('p0'), frames: [frame()] }, blankPage('p1')],
    } as unknown as ZineV2);
    addContextFor(now(), 'facing', { format: { block: { effects: {} } } } as never);
    expect((now().effects.marks as { style?: string }).style).toBe('cite_sup');
    useDoc.getState().select(['c1']);
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <ApiProvider
        api={directMockApi().api}
        queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        {children}
      </ApiProvider>
    );
    const { result } = renderHook(() => useFrameEffects(now(), undefined), { wrapper });
    rtlAct(() => {
      const cfg = result.current.config;
      result.current.write({ ...cfg, marks: { ...cfg.marks, style: 'underline' } }, 'Effects');
    });
    const f = now();
    expect(resolveVariantConfig(undefined, [f.block.effects, f.effects]).marks.style).toBe(
      'underline',
    );
  });
});
