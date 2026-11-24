import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  EngineStatus,
  LogLevel,
  MenuCommandId,
  OpenFilesOptions,
  PrintZineOptions,
  SaveFileOptions,
  SpeculatePlatform,
  ThemeState,
  TitleBarColors,
  Unsubscribe,
} from '../src/lib/platform';
import { CH } from './ipc/channels';

// No Node or Electron objects are exposed: only plain functions that pass serialisable data over IPC.
function subscribe<T>(channel: string, callback: (value: T) => void): Unsubscribe {
  const listener = (_event: unknown, value: T) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const dropListeners = new Set<(paths: string[]) => void>();
window.addEventListener(
  'dragover',
  (event) => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  },
  true,
);
window.addEventListener(
  'drop',
  (event) => {
    const files = event.dataTransfer?.files;
    if (!files || files.length === 0) return;
    event.preventDefault();
    const paths = Array.from(files)
      .map((file) => webUtils.getPathForFile(file))
      .filter((p) => p.length > 0);
    if (paths.length > 0) for (const listener of dropListeners) listener(paths);
  },
  true,
);

const api: SpeculatePlatform = {
  version: '0.1.0',
  appInfo: () => ipcRenderer.invoke(CH.appInfo),
  logsFolder: () => ipcRenderer.invoke(CH.logsFolder),
  copyDiagnostics: () => ipcRenderer.invoke(CH.copyDiagnostics),
  log: (level: LogLevel, message: string) => ipcRenderer.send(CH.logWrite, level, String(message)),

  openFiles: (options?: OpenFilesOptions) => ipcRenderer.invoke(CH.openFiles, options ?? {}),
  saveFile: (options?: SaveFileOptions) => ipcRenderer.invoke(CH.saveFile, options ?? {}),
  showInFolder: (path: string) => ipcRenderer.invoke(CH.showInFolder, path),
  pathKinds: (paths: string[]) => ipcRenderer.invoke(CH.pathKinds, paths),
  openPath: (path: string) => ipcRenderer.invoke(CH.openPath, path),
  pastedPictures: () => ipcRenderer.invoke(CH.pastedPictures),
  onFilesDropped: (callback) => {
    dropListeners.add(callback);
    return () => dropListeners.delete(callback);
  },
  onOpenFiles: (callback) => {
    const off = subscribe<string[]>(CH.filesOpened, callback);
    ipcRenderer.send(CH.filesSubscribe); // main flushes launch arguments it was holding
    return off;
  },

  getTheme: () => ipcRenderer.invoke(CH.themeGet),
  setThemeSource: (source: ThemeState['source']) => ipcRenderer.invoke(CH.themeSetSource, source),
  onThemeChanged: (callback) => subscribe<ThemeState>(CH.themeChanged, callback),

  setTitle: (title: string) => ipcRenderer.send(CH.setTitle, String(title)),
  setZoomFactor: (factor: number) => ipcRenderer.send(CH.setZoom, Number(factor)),
  setTitleBarColors: (colors: TitleBarColors) =>
    ipcRenderer.send(CH.titleBar, String(colors.color), String(colors.symbolColor)),
  runMenuCommand: (id: MenuCommandId) => ipcRenderer.send(CH.menuRun, String(id)),

  engineStatus: () => ipcRenderer.invoke(CH.engineStatus),
  restartEngine: () => ipcRenderer.invoke(CH.engineRestart),
  onEngineStatus: (callback) => subscribe<EngineStatus>(CH.engineStatusChanged, callback),

  samplePath: () => ipcRenderer.invoke(CH.samplePath),
  printZine: (id: string, options: PrintZineOptions) =>
    ipcRenderer.invoke(CH.printZine, id, options),
};

contextBridge.exposeInMainWorld('speculate', api);
