// R12 wiki-pass fixes in the zine studio: typing straight after a double click loses nothing.
import { expect, test, type Browser, type Page } from '@playwright/test';
import fs from 'node:fs';
import { api, launch, newZine, open, SHOTS, startDev, type DevServer } from './harness';
import { port } from '../../../scripts/test-env.mjs';

let dev: DevServer;
let browser: Browser;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  dev = await startDev(port('zines'), true);
  browser = await launch();
  fs.mkdirSync(SHOTS, { recursive: true });
});
test.afterAll(async () => {
  await browser?.close();
  dev?.stop();
});

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const url = (hash: string) => `${dev.url}/#${hash}`;

const text = (id: string, box: J, t: string, extra: J = {}): J => ({
  id,
  type: 'text',
  box,
  rotation: 0,
  z: 0,
  locked: false,
  hidden: false,
  opacity: 1,
  name: 'Text',
  group: null,
  delta: { text: t, runs: [] },
  fit: 'fixed',
  size: 4,
  min_size: null,
  max_size: null,
  valign: 'top',
  padding: 0,
  columns: 1,
  fill: null,
  stroke: null,
  stroke_w: 0,
  radius: 0,
  block: {},
  overflow: false,
  effects: {},
  ...extra,
});
const rect = (id: string, box: J, extra: J = {}): J => ({
  id,
  type: 'shape',
  kind: 'rect',
  box,
  rotation: 0,
  z: 0,
  locked: false,
  hidden: false,
  opacity: 1,
  name: 'Rectangle',
  group: null,
  fill: '#222222',
  stroke: null,
  stroke_w: 0,
  ...extra,
});

/** A reader zine of `n` A6 pages with one text frame `t<i>` and one rectangle `r<i>` on each. */
async function bookOf(page: Page, n: number, perPage?: (i: number) => J[]): Promise<string> {
  const id = await newZine(page, { title: 'Book' });
  const z = (await api<{ zine: J }>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  const pages = Array.from({ length: n }, (_, i) => ({
    ...z.pages[0],
    id: `pg_${i}`,
    frames: (
      perPage?.(i) ?? [
        text(`t${i}`, { x: 0.1, y: 0.08, w: 0.8, h: 0.2 }, `Text ${i}`),
        rect(`r${i}`, { x: 0.1, y: 0.5, w: 0.5, h: 0.2 }),
      ]
    ).map((f, k) => ({ ...f, z: k })),
  }));
  const r = await api(page, 'PATCH', `/v2/zines/${id}`, { expected_revision: z.revision, pages });
  expect(r.status).toBe(200);
  return id;
}
async function studio(page: Page, id: string) {
  await page.evaluate((i) => (window.location.hash = `#/zines/${i}`), id);
  await page.waitForSelector('[data-testid="studio-canvas"]');
  await page.waitForSelector('.studio-page .zp');
  await page.waitForTimeout(250);
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.count()) await skip.click();
}
const el = (page: Page, id: string) => page.locator(`[data-frame-id="${id}"]`).first();
async function at(page: Page, id: string, fx = 0.5, fy = 0.5) {
  const b = (await el(page, id).boundingBox())!;
  return { x: b.x + b.width * fx, y: b.y + b.height * fy };
}
for (const [label, start] of [
  ['an empty box', ''],
  ['a box with text', 'Heading'],
] as const) {
  test(`double click ${label} and type at once: every character arrives`, async () => {
    const { page, context, errors } = await open(browser, url('/zines'));
    await studio(
      page,
      await bookOf(page, 2, (i) => [text(`t${i}`, { x: 0.1, y: 0.08, w: 0.8, h: 0.2 }, start)]),
    );
    const p = await at(page, 't0');
    await page.mouse.dblclick(p.x, p.y);
    await page.keyboard.type('Colophon', { delay: 0 }); // no wait: the first keys used to land before the editor existed
    await expect(page.locator('.ProseMirror')).toBeVisible();
    await page.waitForTimeout(300);
    const got = (await page.locator('.ProseMirror').innerText()).replace(/\s+/g, '');
    expect(got).toBe(`${start}Colophon`);
    expect(errors).toEqual([]);
    await context.close();
  });
}
