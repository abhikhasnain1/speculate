// @vitest-environment node
// F10: a screen that loads while the engine is still starting waits and retries by itself, and never settles on an error.
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../src/api/client';
import { createQueryClient, isEngineWait } from '../../src/api/provider';

const waiting = () =>
  new ApiError({
    code: 'engine_unavailable',
    message: 'The local engine is not ready.',
    details: null,
    status: 503,
  });

describe('waiting for the engine at launch', () => {
  it('treats the bridge 503 and an unreachable engine as "still starting"', () => {
    expect(isEngineWait(waiting())).toBe(true);
    expect(
      isEngineWait(
        new ApiError({ code: 'engine_unavailable', message: 'x', details: null, status: 0 }),
      ),
    ).toBe(true);
    expect(
      isEngineWait(
        new ApiError({ code: 'invalid_request', message: 'x', details: null, status: 422 }),
      ),
    ).toBe(false);
  });

  it('keeps retrying every second instead of failing after a few seconds', () => {
    const opts = createQueryClient().getDefaultOptions().queries!;
    const retry = opts.retry as (n: number, e: Error) => boolean;
    const delay = opts.retryDelay as (n: number, e: Error) => number;
    expect(retry(2, waiting())).toBe(true);
    expect(retry(60, waiting())).toBe(true);
    expect(delay(5, waiting())).toBe(1000);
    // other failures keep the old policy: two retries, none for client errors
    expect(retry(2, new Error('boom'))).toBe(false);
    expect(retry(0, new ApiError({ code: 'c', message: 'm', details: null, status: 404 }))).toBe(
      false,
    );
  });

  it('a query loading before the engine is up resolves once it answers', async () => {
    vi.useFakeTimers();
    const qc = createQueryClient();
    let up = false;
    let calls = 0;
    const result = qc.fetchQuery({
      queryKey: ['texts'],
      queryFn: async () => {
        calls += 1;
        if (!up) throw waiting();
        return ['a poem'];
      },
    });
    await vi.advanceTimersByTimeAsync(6000); // well past the old three-try limit
    expect(calls).toBeGreaterThan(4);
    up = true;
    await vi.advanceTimersByTimeAsync(1500);
    await expect(result).resolves.toEqual(['a poem']);
    vi.useRealTimers();
  });
});
