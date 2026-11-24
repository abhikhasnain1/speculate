// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  ApiClient,
  ApiError,
  RevisionConflictError,
  normaliseError,
  qs,
  unwrap,
} from '../../src/api/client';
import { createApi } from '../../src/api';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('error normalisation (SpResult.from_response)', () => {
  it('reads the engine error envelope', () => {
    expect(
      normaliseError(422, {
        error: { code: 'invalid_request', message: 'bad', details: { field: 'x' } },
      }),
    ).toEqual({
      code: 'invalid_request',
      message: 'bad',
      details: { field: 'x' },
      status: 422,
    });
  });
  it('reads the legacy detail object and detail string', () => {
    expect(normaliseError(409, { detail: { code: 'c', message: 'm', context: { a: 1 } } })).toEqual(
      { code: 'c', message: 'm', details: { a: 1 }, status: 409 },
    );
    expect(normaliseError(500, { detail: 'plain' })).toMatchObject({
      code: 'http_500',
      message: 'plain',
    });
  });
  it('falls back to http_<status>, and engine_unavailable for status 0', () => {
    expect(normaliseError(502, null)).toMatchObject({
      code: 'http_502',
      message: 'The request failed.',
      details: null,
    });
    expect(normaliseError(0, null).code).toBe('engine_unavailable');
  });
});

describe('ApiClient', () => {
  it('sends JSON, parses results and drops empty query values', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const api = createApi({
      baseUrl: 'speculate-api://engine/',
      fetch: async (url, init) => {
        calls.push({ url: String(url), init });
        return json(201, { source: { id: 's' } });
      },
    });
    const r = await api.patchSource('src_1', { title: 'T' });
    expect(r).toEqual({ ok: true, status: 201, data: { source: { id: 's' } } });
    expect(calls[0]!.url).toBe('speculate-api://engine/v2/sources/src_1');
    expect(calls[0]!.init!.method).toBe('PATCH');
    expect(calls[0]!.init!.body).toBe('{"title":"T"}');
    await api.listSources('', 'sea');
    expect(calls[1]!.url).toBe('speculate-api://engine/v2/sources?tag=sea');
    expect(qs({ a: '', b: null, c: 0, d: 'x y' })).toBe('?c=0&d=x%20y');
  });

  it('sends DELETE with a body for project items', async () => {
    let body: unknown;
    const api = createApi({
      baseUrl: '',
      fetch: async (_u, init) => ((body = init?.body), json(200, { project: {} })),
    });
    await api.removeProjectItem('prj', 'db', 'edb');
    expect(body).toBe('{"item_kind":"db","item_id":"edb"}');
  });

  it('returns a normalised failure with status, and unwrap throws ApiError', async () => {
    const api = createApi({
      baseUrl: '',
      fetch: async () =>
        json(404, {
          error: { code: 'source_not_found', message: 'No such source.', details: { id: 'x' } },
        }),
    });
    const r = await api.getSource('x');
    expect(r).toEqual({
      ok: false,
      status: 404,
      error: {
        code: 'source_not_found',
        message: 'No such source.',
        details: { id: 'x' },
        status: 404,
      },
    });
    expect(() => unwrap(r)).toThrow(ApiError);
  });

  it('turns stale_revision into a RevisionConflictError carrying the current revision', async () => {
    const api = createApi({
      baseUrl: '',
      fetch: async () =>
        json(409, {
          error: { code: 'stale_revision', message: 'changed', details: { current_revision: 7 } },
        }),
    });
    try {
      unwrap(
        await api.editVariant('var_1', {
          expected_revision: 1,
          char_start: 0,
          char_end: 1,
          replacement: 'x',
        }),
      );
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(RevisionConflictError);
      expect((e as RevisionConflictError).currentRevision).toBe(7);
    }
  });

  it('reports an unreachable engine as engine_unavailable with status 0', async () => {
    const client = new ApiClient({
      baseUrl: '',
      fetch: async () => Promise.reject(new TypeError('fetch failed')),
    });
    const r = await client.request('GET', '/v2/models');
    expect(r).toMatchObject({
      ok: false,
      status: 0,
      error: { code: 'engine_unavailable', status: 0 },
    });
  });

  it('propagates aborts instead of hiding them', async () => {
    const client = new ApiClient({
      baseUrl: '',
      fetch: async () =>
        Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
    });
    await expect(client.request('GET', '/v2/models')).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('defaults to speculate-api://engine in Electron and same-origin in a browser', async () => {
    const { defaultBaseUrl } = await import('../../src/api/client');
    expect(defaultBaseUrl()).toBe('');
    (globalThis as { window?: unknown }).window = { speculate: {} };
    expect(defaultBaseUrl()).toBe('speculate-api://engine');
    delete (globalThis as { window?: unknown }).window;
  });
});
