import { expect, test } from '@playwright/test';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { launch, tmp } from './helpers';

const require = createRequire(import.meta.url);
const EXPECTED_API = [
  'appInfo',
  'copyDiagnostics',
  'engineStatus',
  'getTheme',
  'log',
  'logsFolder',
  'onEngineStatus',
  'onFilesDropped',
  'onOpenFiles',
  'onThemeChanged',
  'openFiles',
  'openPath',
  'pastedPictures',
  'pathKinds',
  'printZine',
  'restartEngine',
  'runMenuCommand',
  'samplePath',
  'saveFile',
  'setThemeSource',
  'setTitle',
  'setTitleBarColors',
  'setZoomFactor',
  'showInFolder',
  'version',
];

test('the built app launches hidden, loads the shell and quits by itself', async () => {
  const { app, page } = await launch();
  expect(await page.title()).toMatch(/Speculate$/);
  expect(
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isVisible()),
  ).toBe(false);
  expect(page.url()).toBe('speculate-app://app/index.html');
  await app.close();
});

test('the menu bar never auto-shows on Alt (Alt+drag copies in the studio)', async () => {
  const { app } = await launch();
  const bar = await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!;
    return { auto: w.autoHideMenuBar, visible: w.isMenuBarVisible() };
  });
  if (process.platform !== 'darwin') expect(bar).toEqual({ auto: false, visible: false });
  await app.close();
});

test('window.speculate exposes exactly the typed API and no Node', async () => {
  const { app, page } = await launch();
  const probe = await page.evaluate(() => ({
    keys: Object.keys(window.speculate ?? {}).sort(),
    require: typeof (globalThis as { require?: unknown }).require,
    process: typeof (globalThis as { process?: unknown }).process,
    buffer: typeof (globalThis as { Buffer?: unknown }).Buffer,
    ipc: typeof (globalThis as { ipcRenderer?: unknown }).ipcRenderer,
  }));
  expect(probe.keys).toEqual(EXPECTED_API);
  expect(probe).toMatchObject({
    require: 'undefined',
    process: 'undefined',
    buffer: 'undefined',
    ipc: 'undefined',
  });
  await app.close();
});

test('webPreferences, navigation, new windows, remote requests and the CSP header are locked down', async () => {
  const { app, page } = await launch();
  const prefs = await app.evaluate(({ BrowserWindow }) => {
    // Not in Electron's typings, but present at runtime: the preferences the window actually got.
    const wc = BrowserWindow.getAllWindows()[0]!.webContents as unknown as {
      getLastWebPreferences(): {
        contextIsolation: boolean;
        sandbox: boolean;
        nodeIntegration: boolean;
        webSecurity: boolean;
      };
    };
    const p = wc.getLastWebPreferences();
    return {
      contextIsolation: p.contextIsolation,
      sandbox: p.sandbox,
      nodeIntegration: p.nodeIntegration,
      webSecurity: p.webSecurity,
    };
  });
  expect(prefs).toEqual({
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    webSecurity: true,
  });

  const csp = await page.evaluate(async () =>
    (await fetch(location.href)).headers.get('content-security-policy'),
  );
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain("script-src 'self';");
  expect(csp).not.toMatch(/https?:/);

  // window.open and navigation are refused.
  expect(await page.evaluate(() => window.open('https://example.com') === null)).toBe(true);
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
  await page.evaluate(() => {
    window.location.href = 'https://example.com/';
  });
  await page.waitForTimeout(400);
  expect(page.url()).toBe('speculate-app://app/index.html');

  // Remote requests are cancelled (and the CSP forbids them anyway).
  const remote = await page.evaluate(async () => {
    try {
      await fetch('https://example.com/');
      return 'ok';
    } catch {
      return 'blocked';
    }
  });
  expect(remote).toBe('blocked');

  // The app protocol serves only dist/.
  const escape = await page.evaluate(
    async () => (await fetch('speculate-app://app/..%2f..%2fpackage.json')).status,
  );
  expect([403, 404]).toContain(escape);
  await app.close();
});

test('the API bridge serves /v2 and refuses everything else', async () => {
  const { app, page } = await launch();
  const ok = await page.evaluate(async () => {
    const res = await fetch('speculate-api://engine/v2/models');
    return { status: res.status, body: (await res.json()) as { healthy: boolean } };
  });
  expect(ok.status).toBe(200);
  expect(ok.body.healthy).toBe(true);
  for (const url of [
    'speculate-api://engine/v1/health',
    'speculate-api://engine/health',
    'speculate-api://engine/',
    'speculate-api://other/v2/models',
    'speculate-api://engine/v2/%2e%2e/v1/shutdown',
  ]) {
    const status = await page.evaluate(async (u) => {
      try {
        return (await fetch(u)).status;
      } catch {
        return -1;
      }
    }, url);
    expect(status, url).toBe(403);
  }
  await app.close();
});

test('the shell talks to the mock engine through the bridge: the sources screen lists the seeded sources', async () => {
  const { app, page } = await launch();
  await page.evaluate(() => (window.location.hash = '#/sources'));
  await expect(page.getByTestId('source-count')).toHaveText('8');
  await expect(page.locator('.sp-row__title', { hasText: 'Salt Atlas' })).toHaveCount(1);
  await page.evaluate(() => (window.location.hash = '#/compose/txt_mock0018'));
  await expect(page).toHaveURL(/#\/compose\/txt_mock0018/);
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-mode', 'mock');
  await app.close();
});

test('platform IPC: app info, logs, diagnostics, theme, title, zoom, openPath and printZine', async () => {
  const { app, page, logDir } = await launch();
  const info = await page.evaluate(() => window.speculate!.appInfo());
  expect(info).toMatchObject({
    name: expect.any(String),
    packaged: false,
    engineMode: 'mock',
    platform: process.platform,
  });
  expect(info.electron).toMatch(/^\d+\./);
  expect(await page.evaluate(() => window.speculate!.logsFolder())).toBe(logDir);

  await page.evaluate(() => window.speculate!.log('error', 'e2e renderer line'));
  await expect
    .poll(
      () =>
        fs.existsSync(path.join(logDir, 'renderer.log')) &&
        fs.readFileSync(path.join(logDir, 'renderer.log'), 'utf8'),
    )
    .toContain('e2e renderer line');
  expect(fs.readFileSync(path.join(logDir, 'main.log'), 'utf8')).toContain('Speculate starting');

  const diagnostics = await page.evaluate(() => window.speculate!.copyDiagnostics());
  expect(diagnostics).toContain('Engine: mock');
  expect(diagnostics).toContain('--- main.log (tail) ---');
  expect(diagnostics).not.toMatch(/[0-9a-f]{64}/); // no tokens or nonces
  expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(diagnostics);

  const theme = await page.evaluate(() => window.speculate!.setThemeSource('dark'));
  expect(theme).toEqual({ shouldUseDark: true, source: 'dark' });
  expect(await page.evaluate(() => window.speculate!.getTheme())).toEqual(theme);
  await page.evaluate(() => window.speculate!.setThemeSource('system'));

  await page.evaluate(() => window.speculate!.setTitle('Speculate - Salt on the Windowsill'));
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getTitle()))
    .toBe('Speculate - Salt on the Windowsill');
  await page.evaluate(() => window.speculate!.setZoomFactor(1.25));
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]!.webContents.getZoomFactor(),
      ),
    )
    .toBeCloseTo(1.25, 2);
  await page.evaluate(() => window.speculate!.setZoomFactor(99));
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]!.webContents.getZoomFactor(),
      ),
    )
    .toBe(3);

  expect(
    await page.evaluate(() => window.speculate!.openPath('C:\\Windows\\System32\\cmd.exe')),
  ).toBe('That path cannot be opened.');
  expect(await page.evaluate(() => window.speculate!.openPath('relative/file.txt'))).toBe(
    'That path cannot be opened.',
  );
  expect(
    await page.evaluate(() => window.speculate!.printZine('zine_1', { kind: 'reader' })),
  ).toMatchObject({ ok: false, code: 'print_failed' });
  await app.close();
});

test('engine status events and restart (mock engine)', async () => {
  const { app, page } = await launch();
  const status = await page.evaluate(() => window.speculate!.engineStatus());
  expect(status).toMatchObject({ mode: 'mock', phase: 'running', ready: true });
  const phases = await page.evaluate(async () => {
    const seen: string[] = [];
    const off = window.speculate!.onEngineStatus((s) => seen.push(s.phase));
    const final = await window.speculate!.restartEngine();
    // Events and the invoke reply travel on different channels: give the last events a moment to land.
    for (let i = 0; i < 40 && seen.length < 3; i++) await new Promise((r) => setTimeout(r, 25));
    off();
    return { seen, final: final.phase };
  });
  expect(phases).toEqual({ seen: ['stopped', 'restarting', 'running'], final: 'running' });
  await app.close();
});

test('a second launch focuses the first window and forwards its file arguments', async () => {
  const userData = tmp('speculate-e2e-user-');
  const logDir = tmp('speculate-e2e-logs-');
  const { app, page } = await launch({}, { userData, logDir });
  await page.evaluate(() => {
    (window as unknown as { opened: string[] }).opened = [];
    window.speculate!.onOpenFiles((paths) =>
      (window as unknown as { opened: string[] }).opened.push(...paths),
    );
  });
  const file = path.join(tmp('speculate-e2e-file-'), 'poem.txt');
  fs.writeFileSync(file, 'x');
  const exe = require('electron') as string;
  const second = spawn(exe, [process.cwd(), file], {
    env: {
      ...process.env,
      SPECULATE_HIDDEN: '1',
      SPECULATE_MOCK: '1',
      SPECULATE_USER_DATA: userData,
      SPECULATE_LOG_DIR: logDir,
    },
    stdio: 'ignore',
    windowsHide: true,
  });
  const code = await new Promise<number | null>((resolve) => second.once('exit', resolve));
  expect(code).toBe(0);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { opened: string[] }).opened))
    .toEqual([file]);
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
  await app.close();
});

test('window bounds persist per display and are restored on the next launch', async () => {
  const userData = tmp('speculate-e2e-user-');
  const first = await launch({}, { userData });
  await first.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.setBounds({ x: 40, y: 50, width: 1111, height: 777 }),
  );
  await first.app.close();
  const stateFile = path.join(userData, 'window-state.json');
  expect(fs.existsSync(stateFile)).toBe(true);
  const second = await launch({}, { userData });
  const b = await second.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.getBounds(),
  );
  expect(b).toMatchObject({ width: 1111, height: 777 });
  await second.app.close();
});

test('the window has no native menu bar: a custom title bar, the Menu button, and the accelerators stay registered', async () => {
  const { app, page } = await launch();
  const win = await app.evaluate(({ BrowserWindow, Menu }) => {
    const w = BrowserWindow.getAllWindows()[0]!;
    const menu = Menu.getApplicationMenu();
    return {
      menuBarVisible: w.isMenuBarVisible(),
      top: menu?.items.map((i) => i.label) ?? [],
      accelerators: menu
        ? menu.items.flatMap(
            (i) => i.submenu?.items.map((s) => `${s.role ?? s.label}:${s.accelerator ?? ''}`) ?? [],
          )
        : [],
    };
  });
  if (process.platform !== 'darwin') expect(win.menuBarVisible).toBe(false);
  expect(win.top.length).toBeGreaterThanOrEqual(4);
  // the hidden menu still carries Reload, Close, Quit and the Edit roles: that is what keeps Ctrl+R, Ctrl+C... working
  expect(win.accelerators.join(' ').toLowerCase()).toContain('reload');
  expect(win.accelerators.join(' ').toLowerCase()).toContain('copy');
  expect(win.accelerators.join(' ').toLowerCase()).not.toContain('zoomin');
  // the title bar is in the page, with the search trigger and the Menu button
  await expect(page.getByTestId('titlebar')).toBeVisible();
  if (process.platform !== 'darwin') {
    // the system draws its window controls over the right end of the bar, and the page reserves that space
    expect(
      await page.evaluate(
        () =>
          (navigator as { windowControlsOverlay?: { visible: boolean } }).windowControlsOverlay
            ?.visible,
      ),
    ).toBe(true);
    await expect(page.getByTestId('titlebar')).toHaveAttribute('data-overlay', 'true');
    const room = await page.evaluate(() => {
      const bar = document.querySelector<HTMLElement>('[data-testid=titlebar]')!;
      const menu = document.querySelector<HTMLElement>('[data-testid=app-menu]')!;
      return {
        barRight: bar.getBoundingClientRect().right,
        menuRight: menu.getBoundingClientRect().right,
      };
    });
    expect(room.barRight - room.menuRight).toBeGreaterThan(60); // the Minimize, Maximize and Close buttons
  }
  await expect(page.getByTestId('titlebar-search')).toContainText('Ctrl');
  await page.getByTestId('app-menu').click();
  await expect(page.getByRole('menuitem', { name: /Minimize/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Toggle developer tools/ })).toBeVisible(); // a source run
  // commands go to the main process: Minimize really minimises
  await page.getByRole('menuitem', { name: /Minimize/ }).click();
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isMinimized()),
    )
    .toBe(true);
  await app.close();
});
