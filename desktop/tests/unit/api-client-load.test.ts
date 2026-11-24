// @vitest-environment node
// F06/F30: the engine answers a plain 503 when more than 32 requests are in flight, so the client never sends that many
// writes at once, and retries a request the engine refused for load.
import { describe, expect, it } from 'vitest';
import { createApi } from '../../src/api';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('ApiClient load', () => {
  it('never has more than a few writes in flight, however many are started', async () => {
    let inFlight = 0;
    let peak = 0;
    const api = createApi({
      baseUrl: '',
      fetch: async () => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 2));
        inFlight -= 1;
        return json(200, { project: {} });
      },
    });
    const results = await Promise.all(
      Array.from({ length: 84 }, (_, i) => api.patchSource(`src_${i}`, { title: 'T' })),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(peak).toBeLessThanOrEqual(8);
  });

  it('retries a bare 503 from the engine (refused for load) and then succeeds', async () => {
    let calls = 0;
    const api = createApi({
      baseUrl: '',
      fetch: async () => {
        calls += 1;
        return calls < 3
          ? new Response('Service Unavailable', {
              status: 503,
              headers: { 'content-type': 'text/plain' },
            })
          : json(200, { sources: [] });
      },
    });
    const r = await api.listSources();
    expect(r.ok).toBe(true);
    expect(calls).toBe(3);
  });

  it('does not retry a JSON 503 such as "the engine is not ready"', async () => {
    let calls = 0;
    const api = createApi({
      baseUrl: '',
      fetch: async () => {
        calls += 1;
        return json(503, {
          error: { code: 'engine_unavailable', message: 'not ready', details: null },
        });
      },
    });
    const r = await api.listSources();
    expect(r.ok).toBe(false);
    expect(calls).toBe(1);
  });
});
