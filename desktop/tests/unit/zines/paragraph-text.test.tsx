// Paragraph spacing and first-line indent (the Effects drawer's Text section) reach zine composition frames, on screen
// and in the print route: a frame draws one block per line of the poem, and the shared stylesheet spaces and indents it.
import { QueryClient } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { MarkedText } from '../../../src/features/compose/effects';
import { MARK_DEFAULTS, TEXT_DEFAULTS } from '../../../src/features/compose/effects';
import { FrameView } from '../../../src/features/zines/render/FrameView';
import { RenderEnvContext, makeEnv } from '../../../src/features/zines/render/env';
import type { RenderMode } from '../../../src/features/zines/render/env';
import { newCompositionFrame } from '../../../src/features/zines/model';
import type { CompositionFrame } from '../../../src/features/zines/model';
import { directMockApi } from '../../contract/helpers';

const TEXT = { paragraphSpacing: 1.2, indent: 1.5 };

describe('MarkedText paragraphs', () => {
  const props = { effect: MARK_DEFAULTS.block, textEffect: { ...TEXT_DEFAULTS, ...TEXT } };
  it('draws one block per line and keeps the words', () => {
    const { container } = render(
      <MarkedText
        text={'one two\nthree\n\nfour'}
        marks={[{ start: 4, end: 7, original: 'x', current: 'two', index: 0 }]}
        paragraphs
        {...props}
      />,
    );
    const paras = [...container.querySelectorAll('.fx-para')];
    expect(paras.map((p) => p.textContent)).toEqual(['one two', 'three', '', 'four']);
    expect(paras[0]!.querySelector('.fx-mark')?.textContent).toBe('two');
    const scope = container.querySelector<HTMLElement>('.fx-scope')!;
    expect(scope.style.getPropertyValue('--fx-para-gap')).toBe('1.2em');
    expect(scope.style.getPropertyValue('--fx-indent')).toBe('1.5em');
  });
  it('is one pre-wrapped run when paragraphs is off', () => {
    const { container } = render(<MarkedText text={'one\ntwo'} marks={[]} {...props} />);
    expect(container.querySelector('.fx-para')).toBeNull();
    expect(container.textContent).toBe('one\ntwo');
  });
});

describe.each(['edit', 'print'] as const)('a composition frame in %s mode', (mode: RenderMode) => {
  it('is drawn paragraph by paragraph with the stored spacing and indent', async () => {
    const { api, engine } = directMockApi();
    const v = [...engine.variantStore.values()].find((x) => x.current_text.includes('\n'))!;
    const frame: CompositionFrame = {
      ...newCompositionFrame({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 }),
      id: 'c',
      variant_id: v.id,
      revision: null,
      show_title: false,
      block: { effects: { text: TEXT } } as CompositionFrame['block'],
    };
    const env = makeEnv({ zineId: 'z', pageW: 148, pageH: 210, mode });
    const { container } = render(
      <ApiProvider api={api} queryClient={new QueryClient()}>
        <RenderEnvContext.Provider value={env}>
          <div style={{ position: 'relative' }}>
            <FrameView frame={frame} />
          </div>
        </RenderEnvContext.Provider>
      </ApiProvider>,
    );
    await waitFor(() =>
      expect(container.querySelectorAll('.zf-poem .fx-para').length).toBeGreaterThan(1),
    );
    const scope = container.querySelector<HTMLElement>('.zf-poem .fx-scope')!;
    expect(scope.style.getPropertyValue('--fx-para-gap')).toBe('1.2em');
    expect(scope.style.getPropertyValue('--fx-indent')).toBe('1.5em');
  });
});
