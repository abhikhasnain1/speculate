import type { Page } from '@playwright/test';
import { shotsDir } from '../../../scripts/test-env.mjs';
export { launch, open, overlapReport, startDev, useTheme } from '../observe/harness';
export type { DevServer } from '../observe/harness';

/** Screenshot folder for the zine specs (scratch by default, the committed folder only with SPECULATE_UPDATE_SHOTS=1). */
export const SHOTS = shotsDir('zines');

export async function api<T = unknown>(
  page: Page,
  method: string,
  route: string,
  body?: unknown,
): Promise<{ status: number; json: T }> {
  return page.evaluate(
    async ({ method, route, body }) => {
      const r = await fetch(route, {
        method,
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: r.status, json: (await r.json()) as never };
    },
    { method, route, body },
  );
}

/** Creates a v2 zine through the (mock) API and returns its id. */
export async function newZine(page: Page, over: Record<string, unknown> = {}): Promise<string> {
  const r = await api<{ zine: { id: string } }>(page, 'POST', '/v2/zines', {
    title: 'Test zine',
    format: 'reader',
    page_size: 'A6',
    version: 2,
    ...over,
  });
  return r.json.zine.id;
}

/** Page rectangle (screen px) of the page element with this index. */
export async function pageRect(page: Page, index = 0) {
  const b = await page.locator(`.studio-page[data-page-index="${index}"]`).boundingBox();
  if (!b) throw new Error('page not found');
  return b;
}
