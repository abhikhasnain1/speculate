// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createAppHandler, resolveAppFile } from '../../../electron/app-protocol';
import { buildCsp } from '../../../electron/csp';
import {
  SECURE_WEB_PREFERENCES,
  isAllowedNavigation,
  isAllowedRequest,
  isDevToolsShortcut,
  originOf,
} from '../../../electron/security';
import { canOpenPath, filePathsFromArgv, isLocalAbsolutePath } from '../../../electron/ipc/paths';
import { tempDir } from './helpers';

const root = path.resolve(__dirname, '..', '..', '..');
const mainSource = fs.readFileSync(path.join(root, 'electron', 'main.ts'), 'utf8');
const preloadSource = fs.readFileSync(path.join(root, 'electron', 'preload.ts'), 'utf8');

describe('webPreferences', () => {
  it('has the required security baseline', () => {
    expect(SECURE_WEB_PREFERENCES).toMatchObject({
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
    });
  });
  it('is the only webPreferences main.ts uses, with nothing overriding it', () => {
    expect(mainSource).toMatch(/webPreferences:\s*\{\s*\.\.\.SECURE_WEB_PREFERENCES,\s*preload:/);
    for (const forbidden of [
      'nodeIntegration: true',
      'contextIsolation: false',
      'sandbox: false',
      'webSecurity: false',
      'enableRemoteModule',
    ]) {
      expect(mainSource).not.toContain(forbidden);
    }
  });
  it('preload exposes functions through contextBridge only', () => {
    expect(preloadSource).toContain("contextBridge.exposeInMainWorld('speculate'");
    expect(preloadSource).not.toMatch(/exposeInMainWorld\('(?!speculate')/);
    expect(preloadSource).not.toContain('require(');
    expect(preloadSource).not.toMatch(/ipcRenderer\s*[,}]\s*$/m); // ipcRenderer itself is never handed to the page
  });
});

describe('Content-Security-Policy', () => {
  it('has no remote origins and no inline script in production', () => {
    const csp = buildCsp();
    expect(csp).not.toMatch(/https?:/);
    expect(csp).not.toMatch(/ws:/);
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self';");
    expect(csp).toContain("connect-src 'self' speculate-api:");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
  });
  it('the dev policy allows only the Vite dev server', () => {
    const csp = buildCsp({ devOrigin: 'http://localhost:5173' });
    expect(csp).toContain('http://localhost:5173');
    expect(csp).toContain('ws://localhost:5173');
    expect(csp).not.toMatch(/https:/);
    expect(csp).not.toContain('unsafe-eval');
  });
  it('is sent as a response header by the app protocol, not a meta tag', async () => {
    const dist = tempDir('speculate-dist-');
    fs.mkdirSync(path.join(dist, 'assets'));
    fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>x</title>');
    fs.writeFileSync(path.join(dist, 'assets', 'a.js'), 'console.log(1)');
    const csp = buildCsp();
    const handler = createAppHandler({ root: dist, csp });
    const html = await handler(new Request('speculate-app://app/index.html'));
    expect(html.status).toBe(200);
    expect(html.headers.get('content-security-policy')).toBe(csp);
    expect(html.headers.get('content-type')).toContain('text/html');
    expect(html.headers.get('x-content-type-options')).toBe('nosniff');
    const js = await handler(new Request('speculate-app://app/assets/a.js'));
    expect(js.headers.get('content-type')).toContain('text/javascript');
    expect(js.headers.get('content-security-policy')).toBe(csp);
    expect((await handler(new Request('speculate-app://app/'))).status).toBe(200);
    expect(fs.readFileSync(path.join(root, 'index.html'), 'utf8')).not.toContain('http-equiv');
  });
  it('the app protocol cannot read outside dist', async () => {
    const dist = tempDir('speculate-dist-');
    fs.writeFileSync(path.join(path.dirname(dist), 'secret.txt'), 'secret');
    const handler = createAppHandler({ root: dist, csp: buildCsp() });
    for (const url of [
      'speculate-app://app/%2e%2e/secret.txt',
      'speculate-app://app/..%5csecret.txt',
      'speculate-app://app/missing.js',
    ]) {
      const res = await handler(new Request(url));
      expect([403, 404]).toContain(res.status);
      expect(await res.text()).not.toBe('secret');
    }
    expect((await handler(new Request('speculate-app://app/x', { method: 'POST' }))).status).toBe(
      405,
    );
    expect(resolveAppFile(dist, '/../secret.txt')).toBeNull();
    expect(resolveAppFile(dist, '/a\\b')).toBeNull();
  });
});

describe('navigation, requests and DevTools', () => {
  const allowed = ['speculate-app://app'];
  it('allows navigation inside the app origin only', () => {
    expect(isAllowedNavigation('speculate-app://app/index.html#/sources', allowed)).toBe(true);
    for (const url of [
      'https://example.com',
      'file:///C:/x.html',
      'speculate-api://engine/v2/models',
      'http://localhost:5173',
      'javascript:alert(1)',
    ])
      expect(isAllowedNavigation(url, allowed)).toBe(false);
    expect(
      isAllowedNavigation('http://localhost:5173/', [...allowed, 'http://localhost:5173']),
    ).toBe(true);
    expect(originOf('speculate-app://app/index.html')).toBe('speculate-app://app');
  });
  it('cancels every remote request', () => {
    expect(isAllowedRequest('speculate-app://app/assets/a.js')).toBe(true);
    expect(isAllowedRequest('speculate-api://engine/v2/models')).toBe(true);
    expect(isAllowedRequest('data:image/png;base64,AAAA')).toBe(true);
    for (const url of [
      'https://fonts.googleapis.com/css',
      'http://127.0.0.1:8765/v2/models',
      'ws://localhost:5173',
      'ftp://x',
      'file:///etc/passwd',
    ])
      expect(isAllowedRequest(url)).toBe(false);
    expect(isAllowedRequest('http://localhost:5173/src/main.tsx', 'http://localhost:5173')).toBe(
      true,
    );
    expect(isAllowedRequest('http://localhost:9999/x', 'http://localhost:5173')).toBe(false);
  });
  it('main.ts blocks window.open, navigation and the DevTools shortcut (packaged)', () => {
    const security = fs.readFileSync(path.join(root, 'electron', 'security.ts'), 'utf8');
    expect(security).toContain("action: 'deny'");
    expect(security).toContain("'will-navigate'");
    expect(security).toContain("'will-attach-webview'");
    expect(security).toMatch(
      /if \(packaged\) \{[\s\S]*before-input-event[\s\S]*isDevToolsShortcut/,
    );
    expect(mainSource).toContain('guardWindow(');
    expect(mainSource).toContain('installSessionGuards(');
    expect(mainSource).toContain('packaged,');
  });
  it('recognises the DevTools shortcuts', () => {
    expect(isDevToolsShortcut({ key: 'F12' })).toBe(true);
    expect(isDevToolsShortcut({ key: 'I', control: true, shift: true })).toBe(true);
    expect(isDevToolsShortcut({ key: 'i', meta: true, alt: true })).toBe(true);
    expect(isDevToolsShortcut({ key: 'c', control: true })).toBe(false);
    expect(isDevToolsShortcut({ key: 'r', control: true })).toBe(false);
  });
});

describe('platform path safety', () => {
  it('accepts only absolute local paths', () => {
    expect(isLocalAbsolutePath('C:\\Users\\a\\file.txt')).toBe(true);
    expect(isLocalAbsolutePath('/home/a/file.txt')).toBe(true);
    for (const bad of [
      'relative/file.txt',
      '\\\\server\\share\\x',
      '//server/share/x',
      'https://example.com/x',
      'file:///C:/x',
      '',
      'C:\\x\u0000y',
      42,
    ])
      expect(isLocalAbsolutePath(bad)).toBe(false);
  });
  it('openPath refuses programs and scripts but allows documents and folders', () => {
    const noDir = () => false;
    expect(canOpenPath('C:\\a\\notes.txt', noDir)).toBe(true);
    expect(canOpenPath('C:\\a\\book.pdf', noDir)).toBe(true);
    for (const bad of [
      'C:\\a\\x.exe',
      'C:\\a\\x.BAT',
      'C:\\a\\x.ps1',
      'C:\\a\\x.lnk',
      'C:\\a\\x.js',
    ])
      expect(canOpenPath(bad, noDir)).toBe(false);
    expect(canOpenPath('C:\\a\\folder.exe', () => true)).toBe(true);
  });
  it('picks existing absolute file arguments out of argv', () => {
    const exists = (p: string) => p.includes('exists');
    expect(
      filePathsFromArgv(
        [
          'exe',
          '--flag',
          'C:\\exists\\a.txt',
          'relative.txt',
          'C:\\gone\\b.txt',
          'C:\\exists\\a.txt',
        ],
        exists,
      ),
    ).toEqual(['C:\\exists\\a.txt']);
  });
});
