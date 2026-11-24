/* eslint-disable @typescript-eslint/no-explicit-any */
// R9 polish: the real engine saves and reloads a composition frame's `context_display` (its Context part switches), and
// refuses a bad one. The mock validates the same way; this is the check against the engine itself.
import { expect, test } from '@playwright/test';
import { startFakeEngine } from '../../../scripts/engine-harness.mjs';

test('real engine: a composition that shows its Context keeps its part switches', async () => {
  test.setTimeout(180_000);
  const engine = await startFakeEngine();
  try {
    const call = async (method: string, path: string, body?: unknown) => {
      const r = await fetch(`${engine.url}${path}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: r.status, json: (await r.json()) as any };
    };
    const made = await call('POST', '/v2/zines', {
      title: 'Parts',
      format: 'reader',
      page_size: 'A6',
      version: 2,
    });
    expect(made.status).toBe(201);
    const z = made.json.zine;
    const frame = (over: Record<string, unknown>) => ({
      id: 'c1',
      type: 'composition',
      box: { x: 0.1, y: 0.1, w: 0.5, h: 0.4 },
      ...over,
    });
    const save = (rev: number, f: unknown) =>
      call('PATCH', `/v2/zines/${z.id}`, {
        expected_revision: rev,
        pages: z.pages.map((p: any, i: number) => ({ ...p, frames: i === 1 ? [f] : [] })),
      });
    const shown = { show_arrow: true, show_replacement: true, show_number: 'auto' };
    const ok = await save(z.revision, frame({ shows: 'context', context_display: shown }));
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    const back = (await call('GET', `/v2/zines/${z.id}`)).json.zine;
    expect(back.pages[1].frames[0].context_display).toEqual(shown);
    const bad = await save(back.revision, frame({ context_display: { show_arrow: 'yes' } }));
    expect(bad.status).toBe(422);
    const unknown = await save(back.revision, frame({ context_display: { colour: true } }));
    expect(unknown.status).toBe(422);
  } finally {
    engine.stop();
  }
});
