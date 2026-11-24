import path from 'node:path';

const EXECUTABLE_EXTENSIONS = new Set([
  '.exe',
  '.com',
  '.bat',
  '.cmd',
  '.msi',
  '.msp',
  '.scr',
  '.pif',
  '.ps1',
  '.psm1',
  '.vbs',
  '.vbe',
  '.js',
  '.jse',
  '.wsf',
  '.wsh',
  '.hta',
  '.cpl',
  '.lnk',
  '.url',
  '.scf',
  '.reg',
  '.dll',
  '.jar',
  '.appx',
  '.msix',
  '.application',
  '.gadget',
  '.inf',
  '.sh',
]);

/** Only absolute local paths (no UNC shares, no device paths, no URLs) are accepted from the renderer. */
export function isLocalAbsolutePath(p: unknown): p is string {
  if (typeof p !== 'string' || p.length === 0 || p.length > 32_767) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(p)) return false;
  if (/^[a-z][a-z0-9+.-]+:\/\//i.test(p)) return false;
  if (p.startsWith('\\\\') || p.startsWith('//')) return false;
  return path.win32.isAbsolute(p) || path.posix.isAbsolute(p);
}

export function isExecutableType(p: string): boolean {
  return EXECUTABLE_EXTENSIONS.has(path.extname(p).toLowerCase());
}

/** openPath is for documents and folders. Programs and scripts are refused. */
export function canOpenPath(p: unknown, isDirectory: (p: string) => boolean): p is string {
  if (!isLocalAbsolutePath(p)) return false;
  return isDirectory(p) || !isExecutableType(p);
}

export function filePathsFromArgv(
  argv: readonly string[],
  exists: (p: string) => boolean,
): string[] {
  const out: string[] = [];
  for (const arg of argv.slice(1)) {
    if (arg.startsWith('-') || !isLocalAbsolutePath(arg)) continue;
    if (exists(arg) && !out.includes(arg)) out.push(arg);
  }
  return out;
}
