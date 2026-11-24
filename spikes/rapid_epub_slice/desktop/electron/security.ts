import type { BrowserWindow, Session, WebContents } from 'electron';
import { API_SCHEME, APP_SCHEME } from '../src/lib/platform';

/** The only webPreferences the app ever uses. Asserted in tests/unit/electron/security.test.ts. */
export const SECURE_WEB_PREFERENCES = {
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
  experimentalFeatures: false,
  webviewTag: false,
  safeDialogs: true,
} as const;

export function originOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.origin === 'null' ? `${u.protocol}//${u.host}` : u.origin;
  } catch {
    return null;
  }
}

/** Navigation inside the window is allowed only to the app's own origin (or the dev server). */
export function isAllowedNavigation(url: string, allowedOrigins: readonly string[]): boolean {
  const origin = originOf(url);
  return origin !== null && allowedOrigins.includes(origin);
}

/** Network requests the renderer may make. Everything remote is cancelled. */
export function isAllowedRequest(url: string, devOrigin?: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if ([`${APP_SCHEME}:`, `${API_SCHEME}:`, 'data:', 'blob:'].includes(u.protocol)) return true;
  if (devOrigin) {
    const dev = new URL(devOrigin);
    if (['http:', 'ws:'].includes(u.protocol) && u.host === dev.host) return true;
    if (u.protocol === 'devtools:') return true;
  }
  return false;
}

export interface KeyInput {
  type?: string;
  key: string;
  control?: boolean;
  meta?: boolean;
  shift?: boolean;
  alt?: boolean;
}

/** F12, Ctrl/Cmd+Shift+I/J/C and Ctrl+Alt+I open DevTools. */
export function isDevToolsShortcut(input: KeyInput): boolean {
  const key = input.key.toLowerCase();
  if (key === 'f12') return true;
  const mod = Boolean(input.control || input.meta);
  if (mod && input.shift && ['i', 'j', 'c'].includes(key)) return true;
  if (mod && input.alt && key === 'i') return true;
  return false;
}

export interface GuardOptions {
  allowedOrigins: readonly string[];
  devOrigin?: string;
  packaged: boolean;
  onBlocked?: (what: string, url: string) => void;
}

/** Blocks navigation, new windows, webviews, permission prompts and (packaged) the DevTools shortcut. */
export function installWebContentsGuards(contents: WebContents, options: GuardOptions): void {
  const { allowedOrigins, packaged, onBlocked } = options;
  contents.setWindowOpenHandler(({ url }) => {
    onBlocked?.('window.open', url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigation(url, allowedOrigins)) {
      event.preventDefault();
      onBlocked?.('navigate', url);
    }
  });
  contents.on('will-redirect', (event, url) => {
    if (!isAllowedNavigation(url, allowedOrigins)) {
      event.preventDefault();
      onBlocked?.('redirect', url);
    }
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
  if (packaged) {
    contents.on('before-input-event', (event, input) => {
      if (isDevToolsShortcut(input)) event.preventDefault();
    });
    contents.on('devtools-opened', () => contents.closeDevTools());
  }
}

export function installSessionGuards(session: Session, options: GuardOptions): void {
  session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.setPermissionCheckHandler(() => false);
  session.webRequest.onBeforeRequest((details, callback) => {
    const ok = isAllowedRequest(details.url, options.devOrigin);
    if (!ok) options.onBlocked?.('request', details.url);
    callback({ cancel: !ok });
  });
}

export function guardWindow(win: BrowserWindow, options: GuardOptions): void {
  installWebContentsGuards(win.webContents, options);
}
