import '../ui/dom';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { createApi } from '../../../src/api';
import { HashRouter } from '../../../src/app/router';
import { SettingsScreen } from '../../../src/features/settings/SettingsScreen';
import { Shell, prefsStore, shellStore, DEFAULT_PREFS_FOR_TESTS } from '../../../src/shell';
import { resetShellEvents } from '../../../src/shell/events';
import { directMockApi } from '../../contract/helpers';
import { expectNoA11yViolations } from '../ui/dom';
import { MOCK_DATA_FOLDER } from '../../../src/mock/ext/settings-data';
import type { EngineStatus, SpeculatePlatform } from '../../../src/lib/platform';

function setPlatform(over: Partial<SpeculatePlatform> = {}) {
  const idle: EngineStatus = { phase: 'running', mode: 'packaged', message: '', ready: true };
  const platform: SpeculatePlatform = {
    version: 'test',
    appInfo: () =>
      Promise.resolve({
        name: 'Speculate',
        version: '0.4.0',
        electron: '45',
        chrome: '1',
        node: '2',
        platform: 'win32',
        arch: 'x64',
        packaged: true,
        engineMode: 'packaged',
        logsFolder: 'C:/logs',
      }),
    logsFolder: () => Promise.resolve('C:/logs'),
    copyDiagnostics: () => Promise.resolve(''),
    log: () => undefined,
    openFiles: () => Promise.resolve([]),
    saveFile: () => Promise.resolve(null),
    showInFolder: () => Promise.resolve(),
    openPath: () => Promise.resolve(''),
    pathKinds: () => Promise.resolve([]),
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
  window.speculate = platform;
}

function mount(api = directMockApi().api) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <ApiProvider api={api} queryClient={qc}>
      <HashRouter>
        <Shell>
          <SettingsScreen />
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
  window.location.hash = '#/settings';
});
afterEach(() => {
  window.location.hash = '';
  delete (window as { speculate?: unknown }).speculate;
});

describe('Settings -> Data', () => {
  it('shows the data folder and reveals it in Explorer', async () => {
    const showInFolder = vi.fn().mockResolvedValue(undefined);
    setPlatform({ showInFolder });
    mount();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Data' }));
    expect(await screen.findByText(MOCK_DATA_FOLDER)).toBeTruthy();
    const folder = screen.getAllByRole('button', { name: /Show in Explorer/ })[0]!;
    await user.click(folder);
    expect(showInFolder).toHaveBeenCalledWith(MOCK_DATA_FOLDER);
  });

  it('while the zip is written the button says Backing up… and refuses a second click', async () => {
    const saveFile = vi.fn().mockResolvedValue('C:/Backups/lib.zip');
    setPlatform({ saveFile });
    const { api } = directMockApi();
    let finish: () => void = () => undefined;
    const real = api.client.request.bind(api.client);
    vi.spyOn(api.client, 'request').mockImplementation(async (method, path, body, opts) => {
      if (path === '/v2/data/backup') await new Promise<void>((r) => (finish = r));
      return real(method, path, body, opts);
    });
    mount(api);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Data' }));
    await screen.findByText(MOCK_DATA_FOLDER);
    await user.click(screen.getByRole('button', { name: /Back up to .zip/ }));
    const busy = await screen.findByRole('button', { name: 'Backing up…' });
    expect(busy.getAttribute('aria-busy') ?? busy.getAttribute('aria-disabled')).toBeTruthy();
    await user.click(busy);
    expect(saveFile).toHaveBeenCalledTimes(1);
    finish();
    expect((await screen.findAllByText('Backup saved')).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Back up to .zip/ })).toBeTruthy();
  });

  it('says plainly which source files a backup holds', async () => {
    setPlatform();
    mount();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Data' }));
    expect(
      await screen.findByText(
        /Books that were copied into the data folder, such as the sample's, are./,
      ),
    ).toBeTruthy();
  });

  it('backs up through the save dialog and restores only after a confirmation', async () => {
    const target = 'C:/Backups/lib.zip';
    const saveFile = vi.fn().mockResolvedValue(target);
    const openFiles = vi.fn().mockResolvedValue([target]);
    setPlatform({ saveFile, openFiles });
    const { api } = directMockApi();
    const post = vi.spyOn(api.client, 'request');
    mount(api);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Data' }));
    await screen.findByText(MOCK_DATA_FOLDER);

    await user.click(screen.getByRole('button', { name: /Back up to .zip/ }));
    await waitFor(() => expect(saveFile).toHaveBeenCalled());
    expect((await screen.findAllByText('Backup saved')).length).toBeGreaterThan(0);
    expect(post).toHaveBeenCalledWith('POST', '/v2/data/backup', { path: target, overwrite: true });

    await user.click(screen.getByRole('button', { name: /Restore from .zip/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Restore this backup?' });
    // nothing has been restored yet: only the dry run ran
    expect(
      post.mock.calls.filter(
        (c) => c[1] === '/v2/data/restore' && (c[2] as { confirm?: boolean }).confirm,
      ),
    ).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Replace my library' }));
    expect((await screen.findAllByText('Library restored')).length).toBeGreaterThan(0);
    expect(
      post.mock.calls.filter(
        (c) => c[1] === '/v2/data/restore' && (c[2] as { confirm?: boolean }).confirm,
      ),
    ).toHaveLength(1);
  });

  it('cancelling the confirmation restores nothing', async () => {
    const target = 'C:/Backups/lib2.zip';
    setPlatform({
      saveFile: vi.fn().mockResolvedValue(target),
      openFiles: vi.fn().mockResolvedValue([target]),
    });
    const { api } = directMockApi();
    const post = vi.spyOn(api.client, 'request');
    mount(api);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Data' }));
    await screen.findByText(MOCK_DATA_FOLDER);
    await user.click(screen.getByRole('button', { name: /Back up to .zip/ }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('POST', '/v2/data/backup', {
        path: target,
        overwrite: true,
      }),
    );
    await user.click(screen.getByRole('button', { name: /Restore from .zip/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Restore this backup?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(
      post.mock.calls.filter(
        (c) => c[1] === '/v2/data/restore' && (c[2] as { confirm?: boolean }).confirm,
      ),
    ).toHaveLength(0);
  });

  it('reports an engine refusal for a backup that cannot be restored', async () => {
    setPlatform({ openFiles: vi.fn().mockResolvedValue(['C:/Backups/unknown.zip']) });
    mount();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Data' }));
    await screen.findByText(MOCK_DATA_FOLDER);
    await user.click(screen.getByRole('button', { name: /Restore from .zip/ }));
    expect((await screen.findAllByText('That backup cannot be restored')).length).toBeGreaterThan(
      0,
    );
    expect(screen.queryByRole('dialog', { name: 'Restore this backup?' })).toBeNull();
  });

  it('disables backup and restore with a reason outside the desktop app', async () => {
    mount();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Data' }));
    for (const name of [/Back up to .zip/, /Restore from .zip/])
      expect(screen.getByRole('button', { name }).getAttribute('aria-disabled')).toBe('true');
  });

  it('has no accessibility violations', async () => {
    setPlatform({});
    mount();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Data' }));
    await screen.findByText(MOCK_DATA_FOLDER);
    await expectNoA11yViolations(document.body);
  });
});

describe('Settings -> About -> Licences', () => {
  function noticesApi() {
    const body = {
      available: true,
      build_id: 'speculate-release-test',
      generated_at: 'now',
      components: [
        {
          name: 'react',
          version: '19.0.0',
          license: 'MIT',
          ecosystem: 'npm',
          url: '',
          text_id: 't1',
        },
        {
          name: 'Inter',
          version: '',
          license: 'OFL-1.1',
          ecosystem: 'bundled',
          url: '',
          text_id: null,
        },
      ],
    };
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(typeof input === 'string' ? input : (input as Request).url);
      const ok = (b: unknown) =>
        new Response(JSON.stringify(b), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      if (url.pathname === '/v2/notices') return ok(body);
      if (url.pathname === '/v2/notices/t1') return ok({ id: 't1', text: 'MIT licence full text' });
      return directMockApi()
        .api.client.request('GET', url.pathname)
        .then((r) => ok(r.ok ? r.data : {}));
    };
    return createApi({ baseUrl: 'http://x.test', fetch: fetchImpl });
  }

  it('lists the generated notices and shows a licence text', async () => {
    setPlatform({});
    mount(noticesApi());
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'About' }));
    await user.click(screen.getByRole('button', { name: 'Licences' }));
    expect(await screen.findByText(/2 components in build speculate-release-test/)).toBeTruthy();
    expect(screen.getByText('react 19.0.0')).toBeTruthy();
    await user.type(screen.getByRole('searchbox', { name: 'Filter licences' }), 'inter');
    expect(screen.queryByText('react 19.0.0')).toBeNull();
    await user.clear(screen.getByRole('searchbox', { name: 'Filter licences' }));
    await user.click(screen.getByRole('button', { name: 'Read the licence' }));
    expect(await screen.findByText('MIT licence full text')).toBeTruthy();
  });

  it('falls back to the built-in list when the engine has no notices file', async () => {
    setPlatform({});
    mount();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'About' }));
    await user.click(screen.getByRole('button', { name: 'Licences' }));
    expect(await screen.findByText('Fraunces')).toBeTruthy();
    expect(screen.queryByTestId('licence-list')).toBeNull();
  });
});
