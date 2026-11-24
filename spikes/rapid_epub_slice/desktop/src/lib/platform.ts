// Types and constants shared by the Electron main process, the preload script and the renderer.
// Keep this file free of runtime imports: preload is bundled for a sandboxed context.

/** Scheme that proxies `/v2/*` to the loopback engine (Bearer token added in main). */
export const API_SCHEME = 'speculate-api';
export const API_ORIGIN = `${API_SCHEME}://engine`;
/** Scheme that serves the built renderer (so the CSP can be a response header). */
export const APP_SCHEME = 'speculate-app';
export const APP_ORIGIN = `${APP_SCHEME}://app`;

/** The sample project that ships with the installer: `<resources>/sample/<file>` (see packaging notes). */
export const SAMPLE_DIR = 'sample';
export const SAMPLE_ARCHIVE_FILE = 'whats-in-a-sci-fi-poem.speculate';

export type EngineMode = 'packaged' | 'development' | 'external' | 'mock';
export type EnginePhase =
  | 'idle'
  | 'verifying'
  | 'waiting'
  | 'checking'
  | 'initializing'
  | 'running'
  | 'restarting'
  | 'stopping'
  | 'stopped'
  | 'failed';

export interface EngineStatus {
  phase: EnginePhase;
  mode: EngineMode;
  /** User-facing message for the current phase (the failure reason when `failed`). */
  message: string;
  /** True once the engine answered the handshake and `/v2` requests can be served. */
  ready: boolean;
  /** Loopback URL without the token. Absent until the handshake completes. */
  baseUrl?: string;
  workspaceIdentity?: string;
}

export interface AppInfo {
  name: string;
  version: string;
  electron: string;
  chrome: string;
  node: string;
  platform: string;
  arch: string;
  packaged: boolean;
  engineMode: EngineMode;
  logsFolder: string;
}

export interface FileFilter {
  name: string;
  extensions: string[];
}

export interface OpenFilesOptions {
  title?: string;
  filters?: FileFilter[];
  multiple?: boolean;
  /** Pick folders instead of files. */
  directory?: boolean;
  defaultPath?: string;
}

export interface SaveFileOptions {
  title?: string;
  defaultPath?: string;
  filters?: FileFilter[];
}

export interface ThemeState {
  shouldUseDark: boolean;
  source: 'system' | 'light' | 'dark';
}

/** Height (CSS px) of the custom title bar; the native window controls are drawn at the same height. */
export const TITLE_BAR_HEIGHT = 40;

/** Commands the renderer's Menu button may run in the main process (see electron/menu.ts). */
export type MenuCommandId =
  | 'undo'
  | 'redo'
  | 'cut'
  | 'copy'
  | 'paste'
  | 'selectAll'
  | 'reload'
  | 'forceReload'
  | 'toggleDevTools'
  | 'toggleFullScreen'
  | 'minimize'
  | 'close'
  | 'quit';

/** Colours of the native window controls (Minimize, Maximize, Close), from the theme tokens. */
export interface TitleBarColors {
  color: string;
  symbolColor: string;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface PrintZineOptions {
  kind: 'reader' | 'imposed';
  paper?: string | { w_mm: number; h_mm: number };
  /** Destination chosen by the caller; main never invents one. */
  outputPath?: string;
}

export type PrintZineResult =
  | { ok: true; path: string }
  | { ok: false; code: 'not_implemented' | 'print_failed'; message: string };

/** What `pathKinds` found at a path. */
export type PathKind = 'file' | 'folder' | 'missing';

export type Unsubscribe = () => void;

/** The whole surface exposed on `window.speculate` by the preload script. */
export interface SpeculatePlatform {
  readonly version: string;
  /** Small, serialisable facts about the app. */
  appInfo(): Promise<AppInfo>;
  logsFolder(): Promise<string>;
  /** Copies a diagnostics report (versions, engine status, recent log tail) to the clipboard. */
  copyDiagnostics(): Promise<string>;
  /** Forward a renderer log line to the main-process log files. */
  log(level: LogLevel, message: string): void;

  openFiles(options?: OpenFilesOptions): Promise<string[]>;
  saveFile(options?: SaveFileOptions): Promise<string | null>;
  showInFolder(path: string): Promise<void>;
  /** What each path is on disk. Paths that cannot be read come back as `missing`. */
  pathKinds(paths: string[]): Promise<PathKind[]>;
  /** Resolves to an error message, or '' on success. Executable file types are refused. */
  openPath(path: string): Promise<string>;
  /** The picture on the system clipboard, saved as a PNG in the temp folder: its path, or none when there is no picture. */
  pastedPictures?(): Promise<string[]>;
  /** Paths of files dragged onto the window (resolved with webUtils.getPathForFile). */
  onFilesDropped(callback: (paths: string[]) => void): Unsubscribe;
  /** File arguments of a second launch, or of this one before the renderer subscribed. */
  onOpenFiles(callback: (paths: string[]) => void): Unsubscribe;

  getTheme(): Promise<ThemeState>;
  setThemeSource(source: ThemeState['source']): Promise<ThemeState>;
  onThemeChanged(callback: (state: ThemeState) => void): Unsubscribe;

  setTitle(title: string): void;
  setZoomFactor(factor: number): void;
  /** Colour the native window controls to match the theme. */
  setTitleBarColors(colors: TitleBarColors): void;
  /** Run a command of the (hidden) native menu: edit, reload, full screen, minimise, close, quit. */
  runMenuCommand(id: MenuCommandId): void;

  engineStatus(): Promise<EngineStatus>;
  restartEngine(): Promise<EngineStatus>;
  onEngineStatus(callback: (status: EngineStatus) => void): Unsubscribe;

  /** Path of the bundled sample project archive, or null when this build does not carry it. */
  samplePath?(): Promise<string | null>;

  /** Implemented by S7 (PrintService). Until then resolves with `not_implemented`. */
  printZine(id: string, options: PrintZineOptions): Promise<PrintZineResult>;
}

declare global {
  interface Window {
    speculate?: SpeculatePlatform;
  }
}
