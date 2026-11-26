import { app, BrowserWindow, Menu, nativeTheme, protocol, screen, session } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { API_SCHEME, APP_ORIGIN, APP_SCHEME, TITLE_BAR_HEIGHT } from '../src/lib/platform';
import { createApiHandler } from './api-protocol';
import { createAppHandler } from './app-protocol';
import { buildCsp } from './csp';
import { EngineSupervisor, resolveEngineMode } from './engine-supervisor';
import { registerPlatformIpc } from './ipc';
import { buildMenuTemplate } from './menu';
import { CH } from './ipc/channels';
import { filePathsFromArgv } from './ipc/paths';
import { createLogger, defaultLogsDir } from './logger';
import { createPrintService } from './print-service';
import { SECURE_WEB_PREFERENCES, guardWindow, installSessionGuards, originOf } from './security';
import {
  readWindowState,
  recordWindowState,
  resolveWindowBounds,
  writeWindowState,
  MIN_SIZE,
  type DisplayInfo,
  type WindowStateFile,
} from './window-state';

const packaged = app.isPackaged;
const hidden = process.env.SPECULATE_HIDDEN === '1';
// Source checkouts only: a packaged build never reads these overrides.
const devUrl = !packaged ? process.env.VITE_DEV_SERVER_URL : undefined;
const devOrigin = devUrl ? (originOf(devUrl) ?? undefined) : undefined;
if (!packaged && process.env.SPECULATE_USER_DATA)
  app.setPath('userData', process.env.SPECULATE_USER_DATA);

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
  {
    scheme: API_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

const logsDir = defaultLogsDir(process.env, app.getPath('appData'));
const mainLog = createLogger({ dir: logsDir, name: 'main' });
const rendererLog = createLogger({ dir: logsDir, name: 'renderer' });
process.on('uncaughtException', (error) =>
  mainLog.error(`uncaughtException: ${error.stack ?? error.message}`),
);
process.on('unhandledRejection', (reason) =>
  mainLog.error(`unhandledRejection: ${String(reason)}`),
);

let mainWindow: BrowserWindow | null = null;
const isFile = (p: string) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};
const pendingFiles: string[] = filePathsFromArgv(process.argv, isFile);

const packageRoot =
  !packaged && process.env.SPECULATE_PACKAGE_ROOT
    ? process.env.SPECULATE_PACKAGE_ROOT
    : path.dirname(process.execPath);
const resolved = resolveEngineMode({ env: process.env, packaged, packageRoot });

function launchDataRoot(): string | undefined {
  const fromEnv = process.env.WISP_DATA_DIR;
  if (fromEnv) return fromEnv;
  try {
    const prefs = JSON.parse(
      fs.readFileSync(path.join(app.getPath('userData'), 'launch-preferences.json'), 'utf8'),
    ) as { workspace_folder?: unknown };
    return typeof prefs.workspace_folder === 'string' && prefs.workspace_folder
      ? prefs.workspace_folder
      : undefined;
  } catch {
    return undefined;
  }
}

const supervisor = new EngineSupervisor({
  mode: resolved.mode,
  packageRoot,
  // An invalid override is passed through so the supervisor reports it instead of attaching elsewhere.
  engineUrl: resolved.error ? process.env.SPECULATE_ENGINE_URL : resolved.engineUrl,
  dataRoot: launchDataRoot(),
  tempRoot: app.getPath('temp'),
  appVersion: app.isPackaged ? app.getVersion() : undefined,
  parentPid: process.pid,
  logger: mainLog,
});

function displays(): { all: DisplayInfo[]; primary: DisplayInfo } {
  const map = (d: Electron.Display): DisplayInfo => ({
    id: d.id,
    bounds: d.bounds,
    workArea: d.workArea,
    scaleFactor: d.scaleFactor,
  });
  return { all: screen.getAllDisplays().map(map), primary: map(screen.getPrimaryDisplay()) };
}

/**
 * Windows and Linux: no native menu bar and no native title. The renderer draws the title bar (search, Menu button)
 * and the system still draws Minimize, Maximize and Close over its right end. The colours start from the system theme
 * and the renderer updates them when the app theme changes. macOS keeps its own frame and menu bar.
 */
function customTitleBar(): Electron.BrowserWindowConstructorOptions {
  if (process.platform === 'darwin') return {};
  const dark = nativeTheme.shouldUseDarkColors;
  return {
    // Never auto-hide: auto-hide shows the menu bar on a bare Alt press, and Alt is a drag modifier here (Alt+drag copies).
    // The bar stays hidden (setMenuBarVisibility below) and the menu's accelerators keep working.
    autoHideMenuBar: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: dark ? '#1f1c19' : '#ffffff',
      symbolColor: dark ? '#ede9e3' : '#1c1a17',
      height: TITLE_BAR_HEIGHT,
    },
  };
}

function createWindow(): BrowserWindow {
  const stateFile = path.join(app.getPath('userData'), 'window-state.json');
  let state: WindowStateFile | null = readWindowState(stateFile);
  const { all, primary } = displays();
  const bounds = resolveWindowBounds(state, all, primary);
  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    show: false,
    title: 'Speculate',
    backgroundColor: '#14120f',
    ...customTitleBar(),
    webPreferences: { ...SECURE_WEB_PREFERENCES, preload: path.join(__dirname, 'preload.cjs') },
  });
  if (process.platform !== 'darwin') win.setMenuBarVisibility(false);
  // maximize() also shows the window, so a hidden run (SPECULATE_HIDDEN=1) must not restore a maximized state.
  if (bounds.maximized && !hidden) win.maximize();
  if (!hidden) win.once('ready-to-show', () => win.show());

  let timer: NodeJS.Timeout | null = null;
  const save = () => {
    if (win.isDestroyed() || win.isMinimized()) return;
    state = recordWindowState(
      state,
      {
        bounds: win.isMaximized() ? win.getNormalBounds() : win.getBounds(),
        maximized: win.isMaximized(),
      },
      displays().all,
    );
    writeWindowState(stateFile, state);
  };
  const saveSoon = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(save, 400);
  };
  win.on('resize', saveSoon);
  win.on('move', saveSoon);
  win.on('maximize', save);
  win.on('unmaximize', save);
  win.on('close', save);
  win.on('closed', () => {
    mainWindow = null;
  });

  const allowedOrigins = [APP_ORIGIN, ...(devOrigin ? [devOrigin] : [])];
  guardWindow(win, {
    allowedOrigins,
    devOrigin,
    packaged,
    onBlocked: (what, url) => mainLog.warn(`blocked ${what}: ${url}`),
  });
  win.webContents.on('console-message', (event) => {
    const e = event as unknown as { level?: string; message?: string };
    if (e.level === 'warning' || e.level === 'error')
      rendererLog.log(e.level === 'error' ? 'error' : 'warn', e.message ?? '', 'console');
  });
  win.webContents.on('render-process-gone', (_e, details) =>
    mainLog.error(`renderer gone: ${details.reason}`),
  );
  void win.loadURL(devUrl ?? `${APP_ORIGIN}/index.html`);
  return win;
}

function focusMainWindow(): void {
  const win = mainWindow;
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

async function startMockIfNeeded(): Promise<void> {
  if (resolved.mode !== 'mock') return;
  const { startMockServer } = await import('../src/mock/node');
  startMockServer();
  mainLog.info('mock engine active (MSW in the main process)');
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    focusMainWindow();
    const files = filePathsFromArgv(argv, isFile);
    if (files.length > 0) mainWindow?.webContents.send(CH.filesOpened, files);
  });

  void app.whenReady().then(async () => {
    mainLog.info(
      `Speculate starting (${packaged ? 'packaged' : 'source'}, engine ${resolved.mode})`,
    );
    if (resolved.error) mainLog.error(resolved.error);

    const csp = buildCsp({ devOrigin });
    protocol.handle(
      APP_SCHEME,
      createAppHandler({ root: path.join(__dirname, '..', 'dist'), csp }),
    );
    protocol.handle(
      API_SCHEME,
      createApiHandler({
        getEndpoint: () => supervisor.endpoint(),
        allowedOrigins: [APP_ORIGIN, ...(devOrigin ? [devOrigin] : [])],
        fetchImpl: (...args) => globalThis.fetch(...args),
        onRefused: (reason, url) => mainLog.warn(`api bridge refused (${reason}): ${url}`),
        onError: (error, url) =>
          mainLog.warn(
            `api bridge could not reach the engine for ${url}: ${String((error as Error)?.cause ?? error)}`,
          ),
      }),
    );

    if (devOrigin) {
      session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
        const headers = { ...details.responseHeaders };
        if (originOf(details.url) === devOrigin) headers['Content-Security-Policy'] = [csp];
        callback({ responseHeaders: headers });
      });
    }
    installSessionGuards(session.defaultSession, {
      allowedOrigins: [APP_ORIGIN],
      devOrigin,
      packaged,
      onBlocked: (what, url) => mainLog.warn(`blocked ${what}: ${url}`),
    });

    Menu.setApplicationMenu(
      Menu.buildFromTemplate(buildMenuTemplate({ packaged, mac: process.platform === 'darwin' })),
    );
    await startMockIfNeeded();
    void supervisor.start();

    mainWindow = createWindow();
    registerPlatformIpc({
      getWindow: () => mainWindow,
      supervisor,
      mainLog,
      rendererLog,
      logsDir,
      trustedOrigins: [APP_ORIGIN, ...(devOrigin ? [devOrigin] : [])],
      print: createPrintService(),
      pendingFiles,
    });
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
    });
  });

  let stopping = false;
  app.on('before-quit', (event) => {
    if (stopping) return;
    stopping = true;
    event.preventDefault();
    mainLog.info('quitting: stopping the engine');
    void supervisor.shutdown().finally(() => app.quit());
  });
  app.on('window-all-closed', () => app.quit());
}
