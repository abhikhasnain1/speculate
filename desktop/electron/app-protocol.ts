// speculate-app://app/... serves the built renderer from dist/ so the CSP can be a real response header.
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.txt': 'text/plain; charset=utf-8',
};

/** Maps a URL path to a file inside root, or null when it would escape root. */
export function resolveAppFile(root: string, pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\\]/.test(decoded)) return null;
  const rel = decoded === '/' || decoded === '' ? 'index.html' : decoded.replace(/^\/+/, '');
  if (rel.split('/').some((seg) => seg === '..')) return null;
  const abs = path.resolve(root, rel);
  const base = path.resolve(root);
  return abs === base || abs.startsWith(base + path.sep) ? abs : null;
}

export interface AppHandlerOptions {
  root: string;
  csp: string;
}

export function createAppHandler({
  root,
  csp,
}: AppHandlerOptions): (request: Request) => Promise<Response> {
  const security: Record<string, string> = {
    'content-security-policy': csp,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cache-control': 'no-store',
  };
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'GET' && request.method !== 'HEAD')
      return new Response('Method not allowed', { status: 405, headers: security });
    const file = resolveAppFile(root, new URL(request.url).pathname);
    if (!file) return new Response('Forbidden', { status: 403, headers: security });
    try {
      const stat = await fs.promises.stat(file);
      if (!stat.isFile()) throw new Error('not a file');
      const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
      const headers = { ...security, 'content-type': type, 'content-length': String(stat.size) };
      if (request.method === 'HEAD') return new Response(null, { status: 200, headers });
      const stream = Readable.toWeb(fs.createReadStream(file)) as unknown as ReadableStream;
      return new Response(stream, { status: 200, headers });
    } catch {
      return new Response('Not found', { status: 404, headers: security });
    }
  };
}
