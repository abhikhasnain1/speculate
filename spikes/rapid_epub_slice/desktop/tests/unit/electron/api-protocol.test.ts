// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiHandler, isV2Path } from '../../../electron/api-protocol';
import type { EngineEndpoint } from '../../../electron/engine-supervisor';

const TOKEN = 'a'.repeat(64);
const APP = 'speculate-app://app';
let server: http.Server;
let baseUrl = '';
const seen: { method?: string; url?: string; headers: http.IncomingHttpHeaders; body: string }[] =
  [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      if (req.url === '/v2/pdf') {
        res.writeHead(200, {
          'content-type': 'application/pdf',
          'content-disposition': 'attachment; filename="z.pdf"',
          'set-cookie': 'sid=1',
          'x-zine-revision': '3',
          'x-secret': 'nope',
        });
        // Streamed in two chunks to prove nothing buffers the whole body.
        res.write(Buffer.from('%PDF-1.4 '));
        setTimeout(() => res.end(Buffer.from([0x00, 0xff, 0x10])), 20);
        return;
      }
      if (req.url === '/v2/error') {
        res.writeHead(409, { 'content-type': 'application/json' });
        return res.end(
          JSON.stringify({
            error: { code: 'stale_revision', message: 'x', details: { current_revision: 2 } },
          }),
        );
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

function handler(
  endpoint: EngineEndpoint | null = { baseUrl, token: TOKEN },
  refused: string[] = [],
) {
  return createApiHandler({
    getEndpoint: () => endpoint,
    allowedOrigins: [APP],
    onRefused: (reason) => refused.push(reason),
  });
}
const req = (url: string, init?: RequestInit) => new Request(url, init);

describe('speculate-api:// bridge', () => {
  it('proxies /v2 with the Bearer token injected and the request body intact', async () => {
    seen.length = 0;
    const res = await handler()(
      req('speculate-api://engine/v2/sources?q=sea%20salt', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ paths: ['a'] }),
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const upstream = seen.at(-1)!;
    expect(upstream.method).toBe('POST');
    expect(upstream.url).toBe('/v2/sources?q=sea%20salt');
    expect(upstream.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(upstream.body).toBe('{"paths":["a"]}');
  });

  it('never forwards the renderer-supplied Authorization, Origin, Cookie or Referer', async () => {
    seen.length = 0;
    await handler()(
      req('speculate-api://engine/v2/models', {
        headers: {
          authorization: 'Bearer stolen',
          origin: APP,
          cookie: 'x=1',
          referer: APP + '/',
          'x-evil': '1',
        },
      }),
    );
    const h = seen.at(-1)!.headers;
    expect(h.authorization).toBe(`Bearer ${TOKEN}`);
    expect(h.origin).toBeUndefined();
    expect(h.cookie).toBeUndefined();
    expect(h.referer).toBeUndefined();
    expect(h['x-evil']).toBeUndefined();
  });

  it('streams binary responses (PDF) and keeps only safe headers', async () => {
    const res = await handler()(req('speculate-api://engine/v2/pdf'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toContain('z.pdf');
    expect(res.headers.get('x-zine-revision')).toBe('3');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(res.headers.get('x-secret')).toBeNull();
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(Array.from(bytes.slice(-3))).toEqual([0x00, 0xff, 0x10]);
    expect(new TextDecoder().decode(bytes.slice(0, 8))).toBe('%PDF-1.4');
  });

  it('passes engine errors through unchanged', async () => {
    const res = await handler()(req('speculate-api://engine/v2/error'));
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe('stale_revision');
  });

  it.each([
    ['speculate-api://engine/v1/health', 'path'],
    ['speculate-api://engine/health', 'path'],
    ['speculate-api://engine/', 'path'],
    ['speculate-api://engine/v2evil', 'path'],
    ['speculate-api://engine/v2/%2e%2e/v1/shutdown', 'path'],
    ['speculate-api://engine/v2/a%2fb', 'path'],
    ['speculate-api://engine/v2/a%5cb', 'path'],
    ['speculate-api://other/v2/models', 'host'],
    ['speculate-api://engine:8765/v2/models', 'host'],
    ['https://example.com/v2/models', 'host'],
  ])('refuses %s', async (url, reason) => {
    seen.length = 0;
    const refused: string[] = [];
    const res = await handler(undefined, refused)(req(url));
    expect(res.status).toBe(403);
    expect(refused).toEqual([reason]);
    expect(seen).toHaveLength(0);
  });

  it('refuses unsupported methods', async () => {
    const res = await handler()(req('speculate-api://engine/v2/models', { method: 'PURGE' }));
    expect([403, 405]).toContain(res.status);
  });

  it('refuses a non-loopback endpoint even if the supervisor were tricked into one', async () => {
    seen.length = 0;
    const res = await handler({ baseUrl: 'http://evil.example:8765', token: TOKEN })(
      req('speculate-api://engine/v2/models'),
    );
    expect(res.status).toBe(403);
    expect(seen).toHaveLength(0);
  });

  it('answers 503 engine_unavailable while no engine is ready, and 502 when it cannot be reached', async () => {
    const down = await handler(null)(req('speculate-api://engine/v2/models'));
    expect(down.status).toBe(503);
    expect((await down.json()).error.code).toBe('engine_unavailable');
    const dead = await handler({ baseUrl: 'http://127.0.0.1:1', token: TOKEN })(
      req('speculate-api://engine/v2/models'),
    );
    expect(dead.status).toBe(502);
  });

  it('answers CORS preflight only for the app origin', async () => {
    const ok = await handler()(
      req('speculate-api://engine/v2/sources', { method: 'OPTIONS', headers: { origin: APP } }),
    );
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-origin')).toBe(APP);
    const other = await handler()(
      req('speculate-api://engine/v2/sources', {
        method: 'OPTIONS',
        headers: { origin: 'https://evil.example' },
      }),
    );
    expect(other.status).toBe(403);
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
    const get = await handler()(
      req('speculate-api://engine/v2/models', { headers: { origin: 'https://evil.example' } }),
    );
    expect(get.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('isV2Path accepts only clean /v2 paths', () => {
    expect(isV2Path('/v2/sources')).toBe(true);
    expect(isV2Path('/v2')).toBe(true);
    for (const bad of ['/v1/x', '/v2x', '/v2/../x', '/v2/%2e%2e/x', '/v2/a\\b', '/v2/%00'])
      expect(isV2Path(bad)).toBe(false);
  });
});
