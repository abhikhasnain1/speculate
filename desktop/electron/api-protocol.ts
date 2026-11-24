// speculate-api://engine/v2/... -> http://127.0.0.1:<port>/v2/... with the Bearer token added here.
// The token never reaches the renderer; only /v2 on a loopback engine is reachable through this bridge.
import { API_SCHEME } from '../src/lib/platform';
import type { EngineEndpoint } from './engine-supervisor';
import { isLoopbackUrl } from './engine-supervisor';

export const API_HOST = 'engine';
const ALLOWED_METHODS = new Set(['GET', 'POST', 'PATCH', 'PUT', 'DELETE']);
/** Request headers copied through. Origin, Cookie, Referer, Host and any Authorization are dropped. */
const FORWARD_REQUEST_HEADERS = ['accept', 'content-type', 'if-none-match', 'range'];
/** Response headers copied back (set-cookie and friends are not). */
const FORWARD_RESPONSE_HEADERS = [
  'content-type',
  'content-length',
  'content-disposition',
  'content-range',
  'accept-ranges',
  'etag',
  'last-modified',
];

export interface ApiHandlerOptions {
  getEndpoint: () => EngineEndpoint | null;
  /** Origins allowed to call the bridge from a page (CORS). */
  allowedOrigins: readonly string[];
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  onRefused?: (reason: string, url: string) => void;
  /** Called when the engine could not be reached (network error or timeout). */
  onError?: (error: unknown, url: string) => void;
}

function json(
  status: number,
  code: string,
  message: string,
  extra: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify({ error: { code, message, details: null } }), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra },
  });
}

/** `/v2` or `/v2/...` with no traversal, backslashes, encoded separators or control characters. */
export function isV2Path(pathname: string): boolean {
  if (pathname !== '/v2' && !pathname.startsWith('/v2/')) return false;
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\\]/.test(decoded) || /%2f|%5c/i.test(pathname)) return false;
  return !decoded.split('/').some((seg) => seg === '..' || seg === '.');
}

export function createApiHandler(
  options: ApiHandlerOptions,
): (request: Request) => Promise<Response> {
  const { getEndpoint, allowedOrigins, timeoutMs = 120_000, onRefused } = options;

  return async (request: Request): Promise<Response> => {
    const refuse = (status: number, code: string, message: string, reason: string, extra = {}) => {
      onRefused?.(reason, request.url);
      return json(status, code, message, extra);
    };
    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      return refuse(400, 'bad_request', 'Malformed URL.', 'malformed');
    }
    const origin = request.headers.get('origin');
    const cors: Record<string, string> = {};
    if (origin && allowedOrigins.includes(origin)) {
      cors['access-control-allow-origin'] = origin;
      cors['access-control-expose-headers'] = '*';
      cors.vary = 'Origin';
    }
    if (
      url.protocol !== `${API_SCHEME}:` ||
      url.hostname !== API_HOST ||
      url.username ||
      url.password ||
      url.port
    )
      return refuse(
        403,
        'forbidden',
        'Only the Speculate engine API can be reached here.',
        'host',
        cors,
      );
    if (!isV2Path(url.pathname))
      return refuse(403, 'forbidden', 'Only /v2 endpoints can be reached here.', 'path', cors);

    const method = request.method.toUpperCase();
    if (method === 'OPTIONS') {
      if (!origin || !allowedOrigins.includes(origin))
        return refuse(403, 'forbidden', 'Origin not allowed.', 'cors-origin');
      return new Response(null, {
        status: 204,
        headers: {
          ...cors,
          'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE',
          'access-control-allow-headers': 'content-type, accept',
          'access-control-max-age': '600',
        },
      });
    }
    if (!ALLOWED_METHODS.has(method))
      return refuse(405, 'method_not_allowed', 'That method is not supported.', 'method', cors);

    const endpoint = getEndpoint();
    if (!endpoint) return json(503, 'engine_unavailable', 'The local engine is not ready.', cors);
    if (!isLoopbackUrl(endpoint.baseUrl))
      return refuse(
        403,
        'forbidden',
        'The engine endpoint is not a loopback address.',
        'non-loopback',
        cors,
      );

    const target = `${endpoint.baseUrl.replace(/\/+$/, '')}${url.pathname}${url.search}`;
    const headers = new Headers();
    for (const name of FORWARD_REQUEST_HEADERS) {
      const value = request.headers.get(name);
      if (value !== null) headers.set(name, value);
    }
    if (endpoint.token) headers.set('authorization', `Bearer ${endpoint.token}`);

    let body: ArrayBuffer | undefined;
    if (method !== 'GET' && method !== 'DELETE') body = await request.arrayBuffer();
    else if (request.body) body = await request.arrayBuffer();
    if (body && body.byteLength === 0) body = undefined;

    try {
      const f =
        options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));
      const upstream = await f(target, {
        method,
        headers,
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
      const out = new Headers(cors);
      for (const [name, value] of upstream.headers) {
        const lower = name.toLowerCase();
        if (
          FORWARD_RESPONSE_HEADERS.includes(lower) ||
          lower.startsWith('x-zine-') ||
          lower.startsWith('x-speculate-')
        )
          out.set(name, value);
      }
      out.set('cache-control', 'no-store');
      out.set('x-content-type-options', 'nosniff');
      // Binary bodies (PDF, PNG) stream straight through.
      return new Response(
        upstream.status === 204 || upstream.status === 304 ? null : upstream.body,
        {
          status: upstream.status,
          headers: out,
        },
      );
    } catch (error) {
      options.onError?.(error, request.url);
      return json(502, 'engine_unavailable', 'Speculate could not reach its local engine.', cors);
    }
  };
}
