// F73: a composition frame is headed with the poem's title and its poet, never the variant's name ("Variant 1").
import { QueryClient } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { FrameView } from '../../../src/features/zines/render/FrameView';
import { RenderEnvContext, makeEnv } from '../../../src/features/zines/render/env';
import { newCompositionFrame } from '../../../src/features/zines/model';
import { directMockApi } from '../../contract/helpers';

const env = makeEnv({ zineId: 'z', pageW: 148, pageH: 210, mode: 'view' });
const box = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };

function setup(authors: string[]) {
  const { api, engine } = directMockApi();
  const v = [...engine.variantStore.values()].find((x) => x.name === 'Rain pass')!;
  const text = (
    engine.handle('GET', `/v2/texts/${v.text_id}`, null).body as {
      text: { title: string };
    }
  ).text;
  const stored = engine.texts.find((x) => x.id === v.text_id)!;
  stored.authors = authors;
  const draw = (over: Record<string, unknown> = {}) =>
    render(
      <ApiProvider api={api} queryClient={new QueryClient()}>
        <RenderEnvContext.Provider value={env}>
          <div style={{ position: 'relative' }}>
            <FrameView
              frame={{
                ...newCompositionFrame(box),
                id: 'c',
                variant_id: v.id,
                revision: null,
                ...over,
              }}
            />
          </div>
        </RenderEnvContext.Provider>
      </ApiProvider>,
    );
  return { draw, title: text.title, variantName: v.name };
}

describe('the heading of a poem in a zine', () => {
  it('is the poem title with its poet under it', async () => {
    const t = setup(['William Blake']);
    const { container } = t.draw();
    await waitFor(() => expect(container.querySelector('.zf-title')?.textContent).toBe(t.title));
    expect(container.querySelector('.zf-title')?.textContent).not.toBe(t.variantName);
    expect(container.querySelector('[data-meta="author"]')?.textContent).toBe('William Blake');
  });

  it('leaves the poet line out when the poem has none', async () => {
    const t = setup([]);
    const { container } = t.draw();
    await waitFor(() => expect(container.querySelector('.zf-title')?.textContent).toBe(t.title));
    expect(container.querySelector('[data-meta="author"]')).toBeNull();
  });

  it('a new composition frame shows the poet by default', () => {
    expect(newCompositionFrame(box).show_author).toBe(true);
  });

  it('a frame with Title switched off shows no heading', async () => {
    const t = setup(['William Blake']);
    const { container } = t.draw({ show_title: false });
    await waitFor(() => expect(container.querySelector('[data-meta="author"]')).not.toBeNull());
    expect(container.querySelector('.zf-title')).toBeNull();
  });
});
