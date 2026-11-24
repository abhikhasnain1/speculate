// Typed fetch core for /v2. In Electron the base is speculate-api://engine (the main process adds the token);
// in a plain browser it is same-origin, answered by MSW (mock mode) or the Vite proxy (dev engine).
import { API_ORIGIN } from '../lib/platform';
import type { ApiErrorInfo } from './types';

export type ApiResult<T> =
  { ok: true; status: number; data: T } | { ok: false; status: number; error: ApiErrorInfo };

export class ApiError extends Error implements ApiErrorInfo {
  readonly code: string;
  readonly details: unknown;
  readonly status: number;
  constructor(info: ApiErrorInfo) {
    super(info.message);
    this.name = 'ApiError';
    this.code = info.code;
    this.details = info.details;
    this.status = info.status;
  }
}

/** 409 stale_revision: the variant or zine changed since it was loaded. */
export class RevisionConflictError extends ApiError {
  readonly currentRevision: number | null;
  constructor(info: ApiErrorInfo) {
    super(info);
    this.name = 'RevisionConflictError';
    const d = info.details as { current_revision?: unknown } | null;
    this.currentRevision = typeof d?.current_revision === 'number' ? d.current_revision : null;
  }
}

export const STALE_REVISION = 'stale_revision';

export function toApiError(info: ApiErrorInfo): ApiError {
  return info.code === STALE_REVISION ? new RevisionConflictError(info) : new ApiError(info);
}

export function isRevisionConflict(error: unknown): error is RevisionConflictError {
  return error instanceof RevisionConflictError;
}

/** Port of SpResult.from_response: understands {"error": {...}} and the legacy {"detail": ...}. */
export function normaliseError(status: number, payload: unknown): ApiErrorInfo {
  const d = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  let code = status > 0 ? `http_${status}` : 'engine_unavailable';
  let message = 'The request failed.';
  let details: unknown = null;
  const err = d.error;
  if (err && typeof err === 'object') {
    const e = err as Record<string, unknown>;
    code = String(e.code ?? code);
    message = String(e.message ?? message);
    details = e.details ?? null;
  } else if ('detail' in d) {
    const detail = d.detail;
    if (detail && typeof detail === 'object') {
      const dd = detail as Record<string, unknown>;
      code = String(dd.code ?? code);
      message = String(dd.message ?? message);
      details = dd.details ?? dd.context ?? null;
    } else {
      message = String(detail);
    }
  }
  return { code, message, details, status };
}

/** Throws the normalised error (a RevisionConflictError for stale revisions); returns the data otherwise. */
export function unwrap<T>(result: ApiResult<T>): T {
  if (result.ok) return result.data;
  throw toApiError(result.error);
}

export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === undefined || String(v) === '') continue;
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return parts.length === 0 ? '' : `?${parts.join('&')}`;
}

export function defaultBaseUrl(): string {
  return typeof window !== 'undefined' && window.speculate ? API_ORIGIN : '';
}

export interface ApiClientOptions {
  baseUrl?: string;
  fetch?: typeof fetch;
}

export interface RequestInitLite {
  signal?: AbortSignal;
}

/**
 * The engine answers a plain-text 503 when more than 32 requests are in flight (uvicorn's concurrency limit), before the
 * request reaches the app, so it is always safe to send it again. Writes are also capped, so a loop over 84 items
 * cannot trip that limit in the first place.
 */
const MAX_WRITES_IN_FLIGHT = 6;
const MAX_LOAD_RETRIES = 4;

/** A 503 that is not one of the app's own JSON errors. */
function isRefusedForLoad(res: Response): boolean {
  return res.status === 503 && !(res.headers.get('content-type') ?? '').includes('json');
}

export class ApiClient {
  readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private writes = 0;
  private readonly queue: (() => void)[] = [];

  constructor(options: ApiClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? defaultBaseUrl()).replace(/\/+$/, '');
    this.fetchImpl = options.fetch ?? ((...args) => globalThis.fetch(...args));
  }

  private async send(
    method: string,
    path: string,
    body: unknown,
    init?: RequestInitLite,
  ): Promise<Response | null> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    let payload: string | undefined;
    if (body !== undefined && body !== null) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const write = method !== 'GET';
    if (write) await this.enter();
    try {
      for (let attempt = 0; ; attempt += 1) {
        const res = await this.fetchOnce(method, path, headers, payload, init);
        if (res && isRefusedForLoad(res) && attempt < MAX_LOAD_RETRIES) {
          await new Promise((r) => setTimeout(r, 120 * (attempt + 1)));
          continue;
        }
        return res;
      }
    } finally {
      if (write) this.leave();
    }
  }

  private async fetchOnce(
    method: string,
    path: string,
    headers: Record<string, string>,
    payload: string | undefined,
    init?: RequestInitLite,
  ): Promise<Response | null> {
    try {
      return await this.fetchImpl(this.baseUrl + path, {
        method,
        headers,
        body: payload,
        signal: init?.signal,
      });
    } catch (error) {
      if ((error as { name?: string } | null)?.name === 'AbortError') throw error;
      return null;
    }
  }

  private enter(): Promise<void> {
    if (this.writes < MAX_WRITES_IN_FLIGHT) {
      this.writes += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.queue.push(resolve));
  }

  private leave(): void {
    const next = this.queue.shift();
    if (next) next();
    else this.writes -= 1;
  }

  private static unavailable<T>(): ApiResult<T> {
    return {
      ok: false,
      status: 0,
      error: {
        code: 'engine_unavailable',
        message: 'The local engine is not connected.',
        details: null,
        status: 0,
      },
    };
  }

  /** JSON request. Never throws for HTTP errors: inspect `ok` or pass the result to `unwrap`. */
  async request<T>(
    method: string,
    path: string,
    body?: unknown,
    init?: RequestInitLite,
  ): Promise<ApiResult<T>> {
    const res = await this.send(method, path, body, init);
    if (!res) return ApiClient.unavailable<T>();
    let payload: unknown = null;
    const text = await res.text();
    if (text.length > 0) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = null;
      }
    }
    if (res.ok) return { ok: true, status: res.status, data: (payload ?? {}) as T };
    return { ok: false, status: res.status, error: normaliseError(res.status, payload) };
  }

  /** Binary request (PNG preview, PDF). Success returns the Blob and the response headers. */
  async requestBlob(
    method: string,
    path: string,
    body?: unknown,
    init?: RequestInitLite,
  ): Promise<ApiResult<{ blob: Blob; headers: Headers }>> {
    const res = await this.send(method, path, body, init);
    if (!res) return ApiClient.unavailable();
    if (res.ok)
      return {
        ok: true,
        status: res.status,
        data: { blob: await res.blob(), headers: res.headers },
      };
    const payload: unknown = await res.json().catch(() => null);
    return { ok: false, status: res.status, error: normaliseError(res.status, payload) };
  }
}
