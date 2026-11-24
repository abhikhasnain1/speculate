// Frames show the version of a poem they were placed at; `revision: null` follows the latest.
import { QueryClient } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { unwrap } from '../../../src/api/client';
import { ApiProvider } from '../../../src/api/provider';
import { FrameView } from '../../../src/features/zines/render/FrameView';
import { RenderEnvContext, makeEnv } from '../../../src/features/zines/render/env';
import type { RenderMode } from '../../../src/features/zines/render/env';
import { blankPage, newCompositionFrame } from '../../../src/features/zines/model';
import type { CompositionFrame, Frame, ZineV2 } from '../../../src/features/zines/model';
import { MatchCompose } from '../../../src/features/zines/studio/MatchCompose';
import { VersionNote } from '../../../src/features/zines/studio/VersionNote';
import { useDoc } from '../../../src/features/zines/store';
import { directMockApi } from '../../contract/helpers';

const BOX = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };

async function setup() {
  const { api, engine } = directMockApi();
  const v0 = [...engine.variantStore.values()].find((v) => v.current_text.length > 20)!;
  const first = v0.current_text.slice(0, 3);
  const before = v0.current_text.slice(0, 40);
  const edit = async (replacement: string) => {
    const now = unwrap(await api.getVariant(v0.id)).variant;
    return unwrap(
      await api.editVariant(v0.id, {
        expected_revision: now.revision,
        char_start: 0,
        char_end: 3,
        replacement,
      }),
    ).variant;
  };
  return { api, engine, id: v0.id, rev0: v0.revision, before, first, edit };
}

function wrap(
  api: ReturnType<typeof directMockApi>['api'],
  frame: Frame,
  mode: RenderMode = 'edit',
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const updates: [string, number][] = [];
  const env = makeEnv({
    zineId: 'z',
    pageW: 148,
    pageH: 210,
    mode,
    onUpdateRevision: (id, r) => updates.push([id, r]),
  });
  const ui = (
    <ApiProvider api={api} queryClient={queryClient}>
      <RenderEnvContext.Provider value={env}>
        <div style={{ position: 'relative' }}>
          <FrameView frame={frame} />
        </div>
      </RenderEnvContext.Provider>
    </ApiProvider>
  );
  return { ui, updates };
}

const frameAt = (variantId: string | null, revision: number | null): CompositionFrame => ({
  ...newCompositionFrame(BOX),
  id: 'comp',
  variant_id: variantId,
  revision,
  show_title: false,
});
const poem = (c: HTMLElement) => c.querySelector('.zf-poem')?.textContent ?? '';

describe('pinned zine frames', () => {
  it('draws the pinned revision after the variant changed, with no label over the text', async () => {
    const s = await setup();
    await s.edit('ZZZ');
    const { ui } = wrap(s.api, frameAt(s.id, s.rev0));
    const { container } = render(ui);
    await waitFor(() => expect(poem(container)).toContain(s.before.slice(0, 20)));
    expect(poem(container).startsWith('ZZZ')).toBe(false);
    // the page itself says nothing: the update lives in the toolbar and the inspector, never over the text
    expect(screen.queryByTestId('newer-version')).toBeNull();
    expect(container.querySelector('.zf-newer')).toBeNull();
  });

  it('a frame with no revision follows the latest and shows no badge', async () => {
    const s = await setup();
    await s.edit('ZZZ');
    const { ui } = wrap(s.api, frameAt(s.id, null));
    const { container } = render(ui);
    await waitFor(() => expect(poem(container).startsWith('ZZZ')).toBe(true));
    expect(screen.queryByTestId('newer-version')).toBeNull();
  });

  it('a frame at the current revision has no badge', async () => {
    const s = await setup();
    const now = (await s.edit('ZZZ')).revision;
    const { ui } = wrap(s.api, frameAt(s.id, now));
    const { container } = render(ui);
    await waitFor(() => expect(poem(container).startsWith('ZZZ')).toBe(true));
    expect(screen.queryByTestId('newer-version')).toBeNull();
  });

  it.each(['print', 'thumb', 'view'] as const)('never draws the badge in %s mode', async (mode) => {
    const s = await setup();
    await s.edit('ZZZ');
    const { ui } = wrap(s.api, frameAt(s.id, s.rev0), mode);
    const { container } = render(ui);
    await waitFor(() => expect(poem(container)).toContain(s.before.slice(0, 20)));
    expect(poem(container).startsWith('ZZZ')).toBe(false);
    expect(container.querySelector('.zf-newer')).toBeNull();
  });

  it('a revision the engine does not have shows a placeholder with an Update button', async () => {
    const s = await setup();
    const { ui, updates } = wrap(s.api, frameAt(s.id, 99));
    render(ui);
    expect(await screen.findByText('This version is no longer available')).toBeTruthy();
    act(() => screen.getByRole('button', { name: 'Use latest version' }).click());
    expect(updates).toEqual([['comp', s.rev0]]);
  });

  it('a deleted variant shows a placeholder and no Update button', async () => {
    const s = await setup();
    unwrap(await s.api.deleteVariant(s.id));
    const { ui } = wrap(s.api, frameAt(s.id, s.rev0));
    render(ui);
    expect((await screen.findByTestId('version-missing')).textContent).toContain('was deleted');
    expect(screen.queryByRole('button', { name: 'Use latest version' })).toBeNull();
  });

  it('print mode still says when a version is gone, so a page is never silently blank', async () => {
    const s = await setup();
    const { ui } = wrap(s.api, frameAt(s.id, 99), 'print');
    render(ui);
    expect(await screen.findByText('This version is no longer available')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Use latest version' })).toBeNull();
  });

  it('Match Compose is the one way to update a pinned frame to the latest revision, undoably', async () => {
    const s = await setup();
    const now = (await s.edit('ZZZ')).revision;
    const frame = frameAt(s.id, s.rev0);
    useDoc.setState({
      zine: { id: 'z', revision: 0 } as unknown as Omit<ZineV2, 'pages'>,
      pages: [{ ...blankPage('p1'), frames: [frame] }],
      pageIndex: 0,
      selection: [frame.id],
      undoStack: [],
      redoStack: [],
    });
    const view = render(
      <ApiProvider api={s.api} queryClient={new QueryClient()}>
        <VersionNote frame={frame} />
        <MatchCompose f={frame} />
      </ApiProvider>,
    );
    expect(await screen.findByText(/Showing version from/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Update to latest' })).toBeNull();
    act(() => screen.getByRole('button', { name: 'Match Compose' }).click());
    const stored = () => (useDoc.getState().pages[0]!.frames[0] as CompositionFrame).revision;
    expect(stored()).toBe(now);
    act(() => useDoc.getState().undo());
    expect(stored()).toBe(s.rev0);
    view.unmount();
  });
});
