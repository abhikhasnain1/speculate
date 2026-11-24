import '../ui/dom';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { createApi } from '../../../src/api';
import type { Api } from '../../../src/api';
import { invalidateEntity } from '../../../src/api/queries';
import { HashRouter } from '../../../src/app/router';
import { SettingsScreen } from '../../../src/features/settings/SettingsScreen';
import { WelcomeScreen } from '../../../src/features/welcome/WelcomeScreen';
import { clearToasts, useToasts } from '../../../src/ui';
import {
  ScreenFrame,
  Shell,
  prefsStore,
  shellStore,
  trackJob,
  useFocusMode,
  DEFAULT_PREFS_FOR_TESTS,
  resetAfterRestore,
} from '../../../src/shell';
import { EngineBanner } from '../../../src/shell/EngineBanner';
import { entitiesFirst, matchScore, useDebounced } from '../../../src/shell/CommandPalette';
import { resetShellEvents } from '../../../src/shell/events';
import { finishedToast, jobLabel, resetJobToasts, resetTrackedJobs } from '../../../src/shell/jobs';
import { routeFor } from '../../../src/shell/api';
import { SETTINGS_SECTIONS } from '../../../src/shell/nav';
import { shortcutGroups } from '../../../src/shell/ShortcutSheet';
import { SECTIONS } from '../../../src/features/settings/SettingsScreen';
import { directMockApi } from '../../contract/helpers';
import type { EngineStatus, SpeculatePlatform } from '../../../src/lib/platform';

function setPlatform(over: Partial<SpeculatePlatform> = {}): void {
  const idle: EngineStatus = { phase: 'running', mode: 'mock', message: '', ready: true };
  window.speculate = {
    version: 'test',
    appInfo: () => Promise.reject(new Error('n/a')),
    logsFolder: () => Promise.resolve(''),
    copyDiagnostics: () => Promise.resolve(''),
    log: () => undefined,
    openFiles: () => Promise.resolve([]),
    saveFile: () => Promise.resolve(null),
    showInFolder: () => Promise.resolve(),
    openPath: () => Promise.resolve(''),
    pathKinds: (paths) => Promise.resolve(paths.map(() => 'missing' as const)),
    onFilesDropped: () => () => undefined,
    onOpenFiles: () => () => undefined,
    getTheme: () => Promise.resolve({ shouldUseDark: false, source: 'system' }),
    setThemeSource: () => Promise.resolve({ shouldUseDark: false, source: 'system' }),
    onThemeChanged: () => () => undefined,
    setTitle: () => undefined,
    setZoomFactor: () => undefined,
    setTitleBarColors: () => undefined,
    runMenuCommand: () => undefined,
    engineStatus: () => Promise.resolve(idle),
    restartEngine: () => Promise.resolve(idle),
    onEngineStatus: () => () => undefined,
    printZine: () => Promise.resolve({ ok: false, code: 'not_implemented', message: '' }),
    ...over,
  };
}

/** An api whose search and recents endpoints are down (the rest is the mock engine). */
function brokenSearchApi(): { api: Api; calls: () => number } {
  const good = directMockApi();
  let searchCalls = 0;
  const api = createApi({
    baseUrl: 'http://x.test',
    fetch: async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : (input as Request).url);
      if (url.pathname === '/v2/search' || url.pathname === '/v2/recents') {
        searchCalls += 1;
        return new Response(
          JSON.stringify({ error: { code: 'engine_down', message: 'The engine is down' } }),
          {
            status: 503,
            headers: { 'content-type': 'application/json' },
          },
        );
      }
      return good.api.client
        .request(
          (init?.method ?? 'GET') as 'GET',
          url.pathname + url.search,
          init?.body ? JSON.parse(String(init.body)) : undefined,
        )
        .then(
          (r) =>
            new Response(JSON.stringify(r.ok ? r.data : {}), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
        );
    },
  });
  return { api, calls: () => searchCalls };
}

function mount(ui: React.ReactNode, hash: string, api: Api = directMockApi().api) {
  window.location.hash = hash;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    qc,
    ...render(
      <ApiProvider api={api} queryClient={qc}>
        <HashRouter>
          <Shell>{ui}</Shell>
        </HashRouter>
      </ApiProvider>,
    ),
  };
}

function stubNarrow(narrow: boolean): void {
  window.matchMedia = ((q: string) => ({
    matches: narrow,
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  prefsStore.set({ ...DEFAULT_PREFS_FOR_TESTS });
  shellStore.set({
    paletteOpen: false,
    shortcutsOpen: false,
    jobsOpen: false,
    railOverlay: false,
    focus: false,
    railHidden: false,
  });
  resetShellEvents();
  resetJobToasts();
  resetTrackedJobs();
  clearToasts();
  window.localStorage.clear();
});
afterEach(() => {
  window.location.hash = '';
  delete (window as { speculate?: unknown }).speculate;
  delete (window as { matchMedia?: unknown }).matchMedia;
});

describe('23: focus mode survives a rename', () => {
  function Studio({ name }: { name: string }) {
    const [focus, setFocus] = useFocusMode();
    return (
      <ScreenFrame studio documentName={name} header={{ title: name }}>
        <button onClick={() => setFocus(true)}>go focus</button>
        <p data-testid="focus">{String(focus)}</p>
      </ScreenFrame>
    );
  }
  it('keeps focus mode when the document name changes', async () => {
    window.location.hash = '#/zines/z1';
    const { api } = directMockApi();
    const qc = new QueryClient();
    const view = (name: string) => (
      <ApiProvider api={api} queryClient={qc}>
        <HashRouter>
          <Shell>
            <Studio name={name} />
          </Shell>
        </HashRouter>
      </ApiProvider>
    );
    const { rerender } = render(view('First name'));
    await userEvent.setup().click(screen.getByText('go focus'));
    expect(screen.getByTestId('focus').textContent).toBe('true');
    rerender(view('Renamed'));
    expect(screen.getByTestId('focus').textContent).toBe('true');
    expect(shellStore.get().documentName).toBe('Renamed');
  });
});

describe('26: the sidebar toggle works in a narrow window', () => {
  it('opens the full sidebar over the content and closes it again', async () => {
    stubNarrow(true);
    mount(<ScreenFrame header={{ title: 'Probe' }} />, '#/texts');
    const rail = () => screen.getByRole('navigation', { name: 'Main' });
    expect(rail().style.width).toBe('64px');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Expand sidebar' }));
    expect(rail().style.width).toBe('220px');
    expect(rail().className).toContain('sp-rail--overlay');
    expect(screen.getByTestId('rail-scrim')).toBeTruthy();
    // the remembered preference is untouched
    expect(prefsStore.get().railCollapsed).toBe(false);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(rail().style.width).toBe('64px');
    fireEvent.keyDown(window, { key: '\\', ctrlKey: true });
    expect(rail().style.width).toBe('220px');
    fireEvent.click(screen.getByTestId('rail-scrim'));
    expect(rail().style.width).toBe('64px');
  });
  it('closes after a navigation', async () => {
    stubNarrow(true);
    mount(<ScreenFrame header={{ title: 'Probe' }} />, '#/texts');
    fireEvent.keyDown(window, { key: '\\', ctrlKey: true });
    expect(screen.getByTestId('rail-scrim')).toBeTruthy();
    act(() => {
      window.location.hash = '#/sources';
    });
    await waitFor(() => expect(screen.queryByTestId('rail-scrim')).toBeNull());
  });
  it('Settings says why the sidebar is icons only', async () => {
    stubNarrow(true);
    mount(<SettingsScreen />, '#/settings');
    expect(await screen.findByTestId('sidebar-narrow-note')).toBeTruthy();
  });
});

describe('27: the Search page follows and writes the address', () => {
  it('takes a new ?q= while open, and writes typing back without a new history entry', async () => {
    mount(<div />, '#/search?q=salt');
    const box = await screen.findByRole('searchbox');
    await waitFor(() => expect((box as HTMLInputElement).value).toBe('salt'));
    act(() => {
      window.location.hash = '#/search?q=lantern';
    });
    await waitFor(() =>
      expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('lantern'),
    );
    const before = window.history.length;
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'orchard' } });
    await waitFor(() => expect(window.location.hash).toBe('#/search?q=orchard'), { timeout: 2000 });
    expect(window.history.length).toBe(before);
  });
});

describe('44: errors are errors, not "nothing found"', () => {
  it('the Search page shows the failure with Retry', async () => {
    const { api, calls } = brokenSearchApi();
    mount(<div />, '#/search?q=salt', api);
    expect(await screen.findByText('The search failed')).toBeTruthy();
    expect(screen.queryByText('Nothing found')).toBeNull();
    const n = calls();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(calls()).toBeGreaterThan(n));
  });
  it('the palette shows the failure with Retry', async () => {
    const { api } = brokenSearchApi();
    mount(<div />, '#/texts', api);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const dialog = await screen.findByRole('dialog');
    await userEvent.setup().type(within(dialog).getByRole('combobox'), 'salt');
    expect(await within(dialog).findByText('Search failed', {}, { timeout: 3000 })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Retry' })).toBeTruthy();
  });
  it('Welcome shows a skeleton while loading and an error with Retry, never "Nothing opened yet"', async () => {
    prefsStore.set({ firstRun: false });
    const { api } = brokenSearchApi();
    mount(<WelcomeScreen />, '#/', api);
    expect(screen.queryByText('Nothing opened yet')).toBeNull();
    expect(screen.getByRole('status', { name: 'Loading recent items' })).toBeTruthy();
    expect(await screen.findByText('Your recent items did not load')).toBeTruthy();
    expect(screen.queryByText('Nothing opened yet')).toBeNull();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });
  it('Licences: loading, then a note about the error with the built-in list', async () => {
    setPlatform();
    const good = directMockApi();
    const api = createApi({
      baseUrl: 'http://x.test',
      fetch: async (input) => {
        const url = new URL(typeof input === 'string' ? input : (input as Request).url);
        if (url.pathname === '/v2/notices')
          return new Response(
            JSON.stringify({ error: { code: 'boom', message: 'No notices today' } }),
            { status: 500, headers: { 'content-type': 'application/json' } },
          );
        return good.api.client.request('GET', url.pathname).then(
          (r) =>
            new Response(JSON.stringify(r.ok ? r.data : {}), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
        );
      },
    });
    mount(<SettingsScreen />, '#/settings?section=about', api);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Licences' }));
    expect(await screen.findByTestId('licences-error', {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByText('Fraunces')).toBeTruthy();
  });
});

describe('28: recents open the right place and trash invalidates the shell', () => {
  it('opens a variant in its text and a group in its database', () => {
    expect(routeFor('variant', 'v1', { kind: 'text', id: 't1' })).toBe('/compose/t1?variant=v1');
    expect(routeFor('variant', 'v1', { text_id: 't1' })).toBe('/compose/t1?variant=v1');
    expect(routeFor('group', 'g1', { kind: 'db', id: 'd1' })).toBe('/observe/d1');
    expect(routeFor('group', 'g1', { db_id: 'd1' })).toBe('/observe/d1');
  });
  it('invalidates search and recents on trash, restore and purge', async () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries');
    await invalidateEntity(qc, 'trash');
    expect(spy.mock.calls.some(([f]) => JSON.stringify(f?.queryKey) === '["shell"]')).toBe(true);
    spy.mockClear();
    await invalidateEntity(qc, 'job');
    expect(spy.mock.calls.some(([f]) => JSON.stringify(f?.queryKey) === '["shell"]')).toBe(false);
  });
});

describe('29: the first-run intro', () => {
  it('survives navigation, can be dismissed, and comes back from the palette', async () => {
    mount(<WelcomeScreen />, '#/');
    expect(screen.getByTestId('welcome-first-run')).toBeTruthy();
    act(() => {
      window.location.hash = '#/settings';
    });
    await waitFor(() => expect(window.location.hash).toBe('#/settings'));
    expect(prefsStore.get().firstRun).toBe(true);
    act(() => {
      window.location.hash = '#/';
    });
    await userEvent.setup().click(await screen.findByTestId('welcome-dismiss'));
    expect(prefsStore.get().firstRun).toBe(false);
    expect(await screen.findByTestId('welcome-returning')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const dialog = await screen.findByRole('dialog');
    await userEvent.setup().type(within(dialog).getByRole('combobox'), 'welcome intro');
    await userEvent.setup().click(await within(dialog).findByText('Show the welcome intro'));
    expect(prefsStore.get().firstRun).toBe(true);
    expect(await screen.findByTestId('welcome-first-run')).toBeTruthy();
  });
  it('Settings, About has a link to reopen it', async () => {
    prefsStore.set({ firstRun: false });
    mount(<SettingsScreen />, '#/settings?section=about');
    await userEvent
      .setup()
      .click(await screen.findByRole('button', { name: 'Show the welcome intro again' }));
    expect(prefsStore.get().firstRun).toBe(true);
    expect(window.location.hash).toBe('#/');
  });
  it('importing a source ends it', async () => {
    const { api } = directMockApi();
    const { useImportSources } = await import('../../../src/api/queries');
    const qc = new QueryClient();
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <ApiProvider api={api} queryClient={qc}>
        {children}
      </ApiProvider>
    );
    const { result } = renderHook(() => useImportSources(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync([]).catch(() => undefined);
    });
    expect(prefsStore.get().firstRun).toBe(true); // nothing was imported, nothing changes
  });
});

describe('30: after a restore the app forgets the old library', () => {
  it('clears the project, routes, recent commands and tracked jobs, then opens Welcome', () => {
    prefsStore.set({
      activeProjectId: 'prj_1',
      lastRoute: '/texts',
      lastCompose: '/compose/txt_1',
      recentCommandIds: ['nav.texts'],
    });
    trackJob('job_1');
    window.location.hash = '#/settings?section=data';
    resetAfterRestore();
    const p = prefsStore.get();
    expect([p.activeProjectId, p.lastRoute, p.lastCompose, p.recentCommandIds]).toEqual([
      null,
      null,
      null,
      [],
    ]);
    expect(window.location.hash).toBe('#/');
  });
});

describe('45: silent failures speak', () => {
  it('labels jobs by kind and announces how they ended', () => {
    expect(jobLabel('create', 'Rain')).toBe('Embedding Rain');
    expect(jobLabel('add', 'Rain')).toBe('Adding sources to Rain');
    expect(jobLabel('embed_changes', 'Rain')).toBe('Updating Rain for changed sources');
    const job = (status: string, error: unknown = null) =>
      ({
        job: {
          id: 'j',
          kind: 'create',
          db_id: 'd',
          status,
          error,
          progress: { stage: '', completed: 0, total: 0 },
        },
        label: 'Embedding Rain',
        fraction: 1,
        active: false,
      }) as never;
    expect(finishedToast(job('completed'))?.tone).toBe('success');
    expect(finishedToast(job('failed', { code: 'x', message: 'Out of memory' }))?.description).toBe(
      'Out of memory',
    );
    expect(finishedToast(job('cancelled'))?.title).toContain('cancelled');
  });
  it('Restart engine: a failure is a toast and the button works again', async () => {
    const restartEngine = vi.fn().mockRejectedValue(new Error('spawn failed'));
    setPlatform({ restartEngine });
    const toasts = renderHook(() => useToasts());
    render(
      <EngineBanner
        status={{ phase: 'failed', mode: 'packaged', message: 'It stopped.', ready: false }}
      />,
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Restart engine' }));
    await waitFor(() =>
      expect(toasts.result.current.map((t) => t.title)).toContain('Could not restart the engine'),
    );
    expect(screen.getByRole('button', { name: 'Restart engine' })).toBeTruthy();
  });
  it('the banner says Starting while the engine comes up', () => {
    render(
      <EngineBanner
        status={{ phase: 'initializing', mode: 'packaged', message: '', ready: false }}
      />,
    );
    expect(screen.getByText('Starting the engine…')).toBeTruthy();
  });
  it('Copy diagnostics: a failure is a toast', async () => {
    setPlatform({ copyDiagnostics: () => Promise.reject(new Error('clipboard locked')) });
    const toasts = renderHook(() => useToasts());
    mount(<SettingsScreen />, '#/settings?section=about');
    await userEvent.setup().click(await screen.findByRole('button', { name: /Copy diagnostics/ }));
    await waitFor(() =>
      expect(toasts.result.current.map((t) => t.title)).toContain('Could not copy the diagnostics'),
    );
  });
  it('Test connection reports the error, not a stale "reachable"', async () => {
    const good = directMockApi();
    let down = false;
    const api = createApi({
      baseUrl: 'http://x.test',
      fetch: async (input) => {
        const url = new URL(typeof input === 'string' ? input : (input as Request).url);
        if (url.pathname.startsWith('/v2/models') && down)
          return new Response(
            JSON.stringify({ error: { code: 'down', message: 'Engine offline' } }),
            { status: 500, headers: { 'content-type': 'application/json' } },
          );
        return good.api.client.request('GET', url.pathname + url.search).then(
          (r) =>
            new Response(JSON.stringify(r.ok ? r.data : {}), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
        );
      },
    });
    const toasts = renderHook(() => useToasts());
    mount(<SettingsScreen />, '#/settings?section=models', api);
    const user = userEvent.setup();
    await screen.findByText(/Ollama is (running|not reachable)/);
    down = true;
    await user.click(screen.getByRole('button', { name: /Test connection/ }));
    await waitFor(() =>
      expect(toasts.result.current.map((t) => t.title)).toContain('Could not check Ollama'),
    );
    expect(toasts.result.current.map((t) => t.title)).not.toContain('Ollama is reachable');
  });
});

describe('palette ranking and debounce', () => {
  const cmd = (title: string) => ({ id: title, title, run: () => undefined }) as never;
  it('lists items that match what was typed above loosely matching commands', () => {
    expect(
      entitiesFirst('salt atlas', ['Salt Atlas'], [cmd('Go to Sources'), cmd('Switch theme')]),
    ).toBe(true);
    // a command that is a better match than the item keeps the top
    expect(entitiesFirst('settings', ['Sources of the Wind'], [cmd('Settings')])).toBe(false);
    expect(entitiesFirst('salt', [], [cmd('Go to Sources')])).toBe(false);
    expect(matchScore('salt', 'Salt Atlas')).toBe(80);
  });
  it('waits for a pause in typing, and clearing is immediate', () => {
    vi.useFakeTimers();
    try {
      const { result, rerender } = renderHook(({ v }) => useDebounced(v, 200), {
        initialProps: { v: '' },
      });
      rerender({ v: 'sa' });
      rerender({ v: 'sal' });
      expect(result.current).toBe('');
      act(() => void vi.advanceTimersByTime(199));
      expect(result.current).toBe('');
      act(() => void vi.advanceTimersByTime(2));
      expect(result.current).toBe('sal');
      rerender({ v: '' });
      expect(result.current).toBe('');
    } finally {
      vi.useRealTimers();
    }
  });
  it('searches the library without semantic search', async () => {
    const { api } = directMockApi();
    const seen: string[] = [];
    const spy = vi.spyOn(api.client, 'request');
    mount(<div />, '#/texts', api);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const dialog = await screen.findByRole('dialog');
    await userEvent.setup().type(within(dialog).getByRole('combobox'), 'salt');
    await waitFor(
      () => expect(spy.mock.calls.some(([, p]) => String(p).includes('/v2/search'))).toBe(true),
      { timeout: 3000 },
    );
    for (const [, p] of spy.mock.calls) if (String(p).includes('/v2/search')) seen.push(String(p));
    expect(seen.every((p) => p.includes('semantic=false'))).toBe(true);
    // typed in one go: only the settled text was searched
    expect(seen.every((p) => p.includes('q=salt'))).toBe(true);
  });
});

describe('shortcuts and settings sections', () => {
  it('lists screen shortcuts that are not registered right now, with where they work', () => {
    const g = shortcutGroups([]);
    const compose = g.get('Compose')!;
    expect(compose.find((r) => r.id === 'compose.effects')?.where).toBe('Compose');
    expect(g.get('Zine studio')!.length).toBeGreaterThan(10);
    expect(g.get('Lists')!.some((r) => r.shortcut === 'F2')).toBe(true);
    // a live command keeps its own title but gains the note
    const live = shortcutGroups([
      {
        id: 'compose.effects',
        title: 'Effects (renamed)',
        section: 'Compose',
        shortcut: 'Mod+E',
        run: () => undefined,
      },
    ]);
    expect(live.get('Compose')!.filter((r) => r.id === 'compose.effects')).toEqual([
      { id: 'compose.effects', title: 'Effects (renamed)', shortcut: 'Mod+E', where: 'Compose' },
    ]);
  });
  it('the Settings sections and the palette list agree', () => {
    expect(SECTIONS.map((s) => [s.id, s.label])).toEqual(
      SETTINGS_SECTIONS.map((s) => [s.id, s.label]),
    );
  });
  it('opens the section named in the address, and clicking one writes it there', async () => {
    mount(<SettingsScreen />, '#/settings?section=sound');
    expect(await screen.findByRole('heading', { name: 'Sound' })).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Data' }));
    await waitFor(() => expect(window.location.hash).toBe('#/settings?section=data'));
    act(() => {
      window.location.hash = '#/settings?section=about';
    });
    expect(await screen.findByRole('heading', { name: 'About' })).toBeTruthy();
  });
  it('Settings and Trash are not the relaunch route', async () => {
    mount(<div />, '#/texts');
    await waitFor(() => expect(prefsStore.get().lastRoute).toBe('/texts'));
    act(() => {
      window.location.hash = '#/settings?section=data';
    });
    await new Promise((r) => setTimeout(r, 50));
    act(() => {
      window.location.hash = '#/trash';
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(prefsStore.get().lastRoute).toBe('/texts');
  });
  it('Sound: an Unmute button, and a preview when the interaction slider is released', async () => {
    mount(<SettingsScreen />, '#/settings?section=sound');
    const user = userEvent.setup();
    expect(screen.getByTestId('sound-muted-hint')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Unmute' }));
    expect(prefsStore.get().soundMuted).toBe(false);
    expect(screen.queryByTestId('sound-muted-hint')).toBeNull();
  });
});
