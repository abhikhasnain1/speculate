import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, shell } from 'electron';
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AppInfo,
  EngineStatus,
  LogLevel,
  OpenFilesOptions,
  PrintZineOptions,
  SaveFileOptions,
  ThemeState,
} from '../../src/lib/platform';
import { SAMPLE_ARCHIVE_FILE, SAMPLE_DIR, TITLE_BAR_HEIGHT } from '../../src/lib/platform';
import { isMenuCommand, isSafeColor } from '../menu';
import type { EngineSupervisor } from '../engine-supervisor';
import { originOf } from '../security';
import { tailFile, type Logger } from '../logger';
import type { PrintService } from '../print-service';
import { CH } from './channels';
import { canOpenPath, isLocalAbsolutePath } from './paths';
import { registerPrintIpc } from './print';

export interface PlatformContext {
  getWindow: () => BrowserWindow | null;
  supervisor: EngineSupervisor;
  mainLog: Logger;
  rendererLog: Logger;
  logsDir: string;
  trustedOrigins: readonly string[];
  print: PrintService;
  /** File paths waiting for the renderer to subscribe (launch arguments). */
  pendingFiles: string[];
}

const LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error'];

function themeState(): ThemeState {
  return { shouldUseDark: nativeTheme.shouldUseDarkColors, source: nativeTheme.themeSource };
}

function filters(list: OpenFilesOptions['filters']) {
  return (list ?? []).map((f) => ({
    name: String(f.name ?? ''),
    extensions: (f.extensions ?? []).map((e) => String(e).replace(/^\./, '')),
  }));
}

export function appInfo(ctx: PlatformContext): AppInfo {
  return {
    name: app.getName(),
    version: app.getVersion(),
    electron: process.versions.electron ?? '',
    chrome: process.versions.chrome ?? '',
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    packaged: app.isPackaged,
    engineMode: ctx.supervisor.status().mode,
    logsFolder: ctx.logsDir,
  };
}

export function diagnosticsText(ctx: PlatformContext): string {
  const info = appInfo(ctx);
  const status = ctx.supervisor.status();
  return [
    `Speculate ${info.version} (${info.packaged ? 'packaged' : 'source'})`,
    `Electron ${info.electron}, Chrome ${info.chrome}, Node ${info.node}`,
    `${info.platform} ${info.arch}`,
    `Engine: ${status.mode} / ${status.phase}${status.message ? ` - ${status.message}` : ''}`,
    `Workspace: ${status.workspaceIdentity ?? 'n/a'}`,
    `Logs: ${ctx.logsDir}`,
    '',
    '--- main.log (tail) ---',
    tailFile(ctx.mainLog.file),
    '',
    '--- renderer.log (tail) ---',
    tailFile(ctx.rendererLog.file),
  ].join('\n');
}

export function registerPlatformIpc(ctx: PlatformContext): void {
  // Only pages served by the app itself (or the dev server) may call these handlers.
  const trusted = (event: IpcMainInvokeEvent | IpcMainEvent): boolean => {
    const url = event.senderFrame?.url ?? '';
    const ok = ctx.trustedOrigins.includes(originOf(url) ?? '');
    if (!ok) ctx.mainLog.warn(`ipc refused from untrusted frame: ${url}`);
    return ok;
  };
  const handle = <A extends unknown[], R>(
    channel: string,
    fn: (event: IpcMainInvokeEvent, ...args: A) => R | Promise<R>,
  ) => {
    ipcMain.handle(channel, (event, ...args) => {
      if (!trusted(event)) throw new Error('Untrusted sender');
      return fn(event, ...(args as A));
    });
  };

  handle(CH.appInfo, () => appInfo(ctx));
  handle(CH.logsFolder, () => ctx.logsDir);
  handle(CH.copyDiagnostics, () => {
    const text = diagnosticsText(ctx);
    clipboard.writeText(text);
    return text;
  });
  ipcMain.on(CH.logWrite, (event, level: unknown, message: unknown) => {
    if (!trusted(event)) return;
    const l = LEVELS.includes(level as LogLevel) ? (level as LogLevel) : 'info';
    ctx.rendererLog.log(l, String(message ?? ''), 'renderer');
  });

  handle(CH.openFiles, async (_e, options?: OpenFilesOptions) => {
    const win = ctx.getWindow();
    const o = options ?? {};
    const properties: Array<'openFile' | 'openDirectory' | 'multiSelections'> = [
      o.directory ? 'openDirectory' : 'openFile',
    ];
    if (o.multiple) properties.push('multiSelections');
    const dialogOptions = {
      title: typeof o.title === 'string' ? o.title : undefined,
      defaultPath: isLocalAbsolutePath(o.defaultPath) ? o.defaultPath : undefined,
      filters: o.directory ? undefined : filters(o.filters),
      properties,
    };
    const result = win
      ? await dialog.showOpenDialog(win, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);
    return result.canceled ? [] : result.filePaths;
  });
  handle(CH.saveFile, async (_e, options?: SaveFileOptions) => {
    const win = ctx.getWindow();
    const o = options ?? {};
    const dialogOptions = {
      title: typeof o.title === 'string' ? o.title : undefined,
      defaultPath: typeof o.defaultPath === 'string' ? o.defaultPath : undefined,
      filters: filters(o.filters),
    };
    const result = win
      ? await dialog.showSaveDialog(win, dialogOptions)
      : await dialog.showSaveDialog(dialogOptions);
    return result.canceled || !result.filePath ? null : result.filePath;
  });
  handle(CH.showInFolder, (_e, target: unknown) => {
    if (!isLocalAbsolutePath(target)) throw new Error('A local absolute path is required.');
    shell.showItemInFolder(target);
  });
  handle(CH.pathKinds, (_e, targets: unknown) => {
    if (!Array.isArray(targets) || targets.length > 5000)
      throw new Error('A list of paths is required.');
    return targets.map((t): 'file' | 'folder' | 'missing' => {
      if (!isLocalAbsolutePath(t)) return 'missing';
      try {
        const st = fs.statSync(t);
        return st.isDirectory() ? 'folder' : 'file';
      } catch {
        return 'missing';
      }
    });
  });
  handle(CH.openPath, async (_e, target: unknown) => {
    const isDir = (p: string) => {
      try {
        return fs.statSync(p).isDirectory();
      } catch {
        return false;
      }
    };
    if (!canOpenPath(target, isDir)) return 'That path cannot be opened.';
    return shell.openPath(target);
  });

  handle(CH.pastedPictures, async () => {
    // A picture on the clipboard (a screenshot, "Copy image" in a browser) has no file of its own: save it as a PNG.
    const out: string[] = [];
    for (const item of await clipboard.read()) {
      if (!item.types.includes('image/png')) continue;
      const blob = await item.getType('image/png');
      const file = path.join(
        app.getPath('temp'),
        `speculate-pasted-${Date.now()}-${out.length}.png`,
      );
      fs.writeFileSync(file, Buffer.from(await blob.arrayBuffer()));
      out.push(file);
    }
    return out;
  });

  handle(CH.themeGet, () => themeState());
  handle(CH.themeSetSource, (_e, source: unknown) => {
    if (source === 'system' || source === 'light' || source === 'dark')
      nativeTheme.themeSource = source;
    return themeState();
  });
  nativeTheme.on('updated', () => ctx.getWindow()?.webContents.send(CH.themeChanged, themeState()));

  ipcMain.on(CH.setTitle, (event, title: unknown) => {
    if (!trusted(event) || typeof title !== 'string') return;
    ctx.getWindow()?.setTitle(title.slice(0, 200));
  });
  ipcMain.on(CH.setZoom, (event, factor: unknown) => {
    if (!trusted(event) || typeof factor !== 'number' || !Number.isFinite(factor)) return;
    ctx.getWindow()?.webContents.setZoomFactor(Math.min(3, Math.max(0.5, factor)));
  });

  ipcMain.on(CH.titleBar, (event, color: unknown, symbolColor: unknown) => {
    if (!trusted(event) || !isSafeColor(color) || !isSafeColor(symbolColor)) return;
    try {
      // Windows and Linux only: the window has no overlay on macOS.
      ctx.getWindow()?.setTitleBarOverlay({ color, symbolColor, height: TITLE_BAR_HEIGHT });
    } catch {
      /* no overlay on this platform */
    }
  });
  ipcMain.on(CH.menuRun, (event, id: unknown) => {
    const win = ctx.getWindow();
    if (!trusted(event) || !win || !isMenuCommand(id)) return;
    const wc = win.webContents;
    switch (id) {
      case 'undo':
      case 'redo':
      case 'cut':
      case 'copy':
      case 'paste':
      case 'selectAll':
        wc[id]();
        break;
      case 'reload':
        wc.reload();
        break;
      case 'forceReload':
        wc.reloadIgnoringCache();
        break;
      case 'toggleDevTools':
        if (!app.isPackaged) wc.toggleDevTools();
        break;
      case 'toggleFullScreen':
        win.setFullScreen(!win.isFullScreen());
        break;
      case 'minimize':
        win.minimize();
        break;
      case 'close':
        win.close();
        break;
      case 'quit':
        app.quit();
        break;
    }
  });

  handle(CH.engineStatus, () => ctx.supervisor.status());
  handle(CH.engineRestart, () => ctx.supervisor.restart());
  ctx.supervisor.on('status', (status: EngineStatus) =>
    ctx.getWindow()?.webContents.send(CH.engineStatusChanged, status),
  );

  ipcMain.on(CH.filesSubscribe, (event) => {
    if (!trusted(event)) return;
    if (ctx.pendingFiles.length > 0) {
      event.sender.send(CH.filesOpened, ctx.pendingFiles.splice(0));
    }
  });

  // The bundled sample project: <resources>/sample/ when installed, <app>/sample/ from source. SPECULATE_SAMPLE_DIR
  // overrides the folder (tests, odd layouts). Null when the file is not there; the Welcome card then says so.
  handle(CH.samplePath, () => {
    const dir =
      process.env['SPECULATE_SAMPLE_DIR'] ||
      path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), SAMPLE_DIR);
    const file = path.join(dir, SAMPLE_ARCHIVE_FILE);
    return fs.existsSync(file) ? file : null;
  });

  handle(CH.printZine, (_e, id: unknown, options: unknown) => {
    if (typeof id !== 'string' || !options || typeof options !== 'object')
      throw new Error('printZine needs a zine id and options.');
    return ctx.print.printZine(id, options as PrintZineOptions);
  });
  registerPrintIpc(ctx);
}
