import '../ui/dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { HashRouter } from '../../../src/app/router';
import {
  ScreenFrame,
  Shell,
  prefsStore,
  shellStore,
  DEFAULT_PREFS_FOR_TESTS,
} from '../../../src/shell';
import { NAV_GROUPS, NAV_PINNED } from '../../../src/shell/nav';
import {
  rememberSpaceRoute,
  rememberedRoute,
  resolveSpaceRoute,
  routeToRemember,
  targetOf,
} from '../../../src/shell/spaces';
import { resetShellEvents } from '../../../src/shell/events';
import { directMockApi } from '../../contract/helpers';

const item = (id: string) =>
  [...NAV_GROUPS.flatMap((g) => g.items), ...NAV_PINNED].find((i) => i.id === id)!;

function mount(hash: string) {
  window.location.hash = hash;
  const { api } = directMockApi();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <ApiProvider api={api} queryClient={qc}>
      <HashRouter>
        <Shell>
          <ScreenFrame header={{ title: 'Probe' }}>
            <div />
          </ScreenFrame>
        </Shell>
      </HashRouter>
    </ApiProvider>,
  );
}

beforeEach(() => {
  prefsStore.set({ ...DEFAULT_PREFS_FOR_TESTS });
  shellStore.set({ paletteOpen: false, shortcutsOpen: false, jobsOpen: false });
  resetShellEvents();
  window.localStorage.clear();
});
afterEach(() => {
  window.location.hash = '';
});

describe('space routes', () => {
  it('forget one-shot parameters but keep the filters and the open item', () => {
    expect(routeToRemember('/sources', new URLSearchParams('collection=c1&import=1&open=s2'))).toBe(
      '/sources?collection=c1',
    );
    expect(routeToRemember('/compose/t1', new URLSearchParams('variant=v1'))).toBe(
      '/compose/t1?variant=v1',
    );
    expect(routeToRemember('/zines/z1', new URLSearchParams('export=1'))).toBe('/zines/z1');
    expect(routeToRemember('/print/zine/z1', new URLSearchParams())).toBeNull();
  });

  it('finds what a route points at', () => {
    expect(targetOf('/compose/t1?variant=v1')).toEqual({ kind: 'text', id: 't1' });
    expect(targetOf('/zines/z1')).toEqual({ kind: 'zine', id: 'z1' });
    expect(targetOf('/observe/d1?view=map')).toEqual({ kind: 'db', id: 'd1' });
    expect(targetOf('/sources?collection=c1')).toEqual({ kind: 'collection', id: 'c1' });
    expect(targetOf('/texts')).toBeNull();
  });

  it('returns the remembered route when its item exists, else the space home', async () => {
    rememberSpaceRoute('/compose/t1', new URLSearchParams('variant=v1'));
    expect(rememberedRoute(item('compose'))).toBe('/compose/t1?variant=v1');
    expect(await resolveSpaceRoute(item('compose'), async () => true)).toBe(
      '/compose/t1?variant=v1',
    );
    expect(await resolveSpaceRoute(item('compose'), async () => false)).toBe('/compose');
    // forgotten once it is gone
    expect(rememberedRoute(item('compose'))).toBe('/compose');
    // an engine that cannot be reached is not a deleted item
    rememberSpaceRoute('/zines/z1', new URLSearchParams());
    expect(
      await resolveSpaceRoute(item('zines'), async () => {
        throw new Error('offline');
      }),
    ).toBe('/zines/z1');
  });
});

describe('rail and Ctrl+number', () => {
  it('goes back to the last route of a space, and to its home from inside it', async () => {
    mount('#/settings?section=sound');
    await waitFor(() => expect(rememberedRoute(item('settings'))).toBe('/settings?section=sound'));
    window.location.hash = '#/texts';
    await waitFor(() =>
      expect(screen.getByTestId('rail-texts').getAttribute('aria-current')).toBe('page'),
    );
    fireEvent.click(screen.getByTestId('rail-settings'));
    await waitFor(() => expect(window.location.hash).toBe('#/settings?section=sound'));
    // inside the space the same item is its way home
    fireEvent.click(screen.getByTestId('rail-settings'));
    await waitFor(() => expect(window.location.hash).toBe('#/settings'));
  });

  it('falls back to the home of a space whose remembered item no longer exists', async () => {
    mount('#/texts');
    prefsStore.set({ spaceRoutes: { compose: '/compose/t-does-not-exist' } });
    fireEvent.click(screen.getByTestId('rail-compose'));
    await waitFor(() => expect(window.location.hash).toBe('#/compose'));
  });

  it('goes to a remembered text that still exists', async () => {
    const { api } = directMockApi();
    const list = await api.listTexts('', '');
    const id = list.ok ? list.data.texts[0]?.id : undefined;
    expect(id).toBeTruthy();
    mount('#/texts');
    prefsStore.set({ spaceRoutes: { compose: `/compose/${id}` } });
    fireEvent.click(screen.getByTestId('rail-compose'));
    await waitFor(() => expect(window.location.hash).toBe(`#/compose/${id}`));
    fireEvent.keyDown(window, { key: '4', ctrlKey: true });
  });
});
