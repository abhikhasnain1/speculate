/* eslint-disable @typescript-eslint/no-explicit-any */
// F74: a frame whose text overflows offers Fit text. It shrinks the text to the largest size that fits, and says so
// plainly when even the smallest size does not.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { api, launch, newZine, open, startDev } from './harness';
import type { DevServer } from './harness';
import { port } from '../../../scripts/test-env.mjs';

let dev: DevServer;
let browser: Browser;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  dev = await startDev(port('zines'), true);
  browser = await launch();
});
test.afterAll(async () => {
  await browser?.close();
  dev?.stop();
});

type J = Record<string, any>;
const url = (hash: string) => `${dev.url}/#${hash}`;
const LONG =
  'If you were coming in the fall, I would brush the summer by with half a smile and half a spurn, as housewives do a fly. If I could see you in a year, I would wind the months in balls, and put them each in separate drawers, until their time befalls.';

const textFrame = (id: string, box: J, size: number, body: string): J => ({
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
  delta: { text: body, runs: [] },
  fit: 'fixed',
  size,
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
});

async function zineWith(page: Page, frames: J[]): Promise<string> {
  const id = await newZine(page, { title: 'Fit', format: 'mini8', page_size: 'A4' });
  const z = (await api<{ zine: J }>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  const pages = z.pages.map((p: J, i: number) => (i === 0 ? { ...p, frames } : p));
  const r = await api(page, 'PATCH', `/v2/zines/${id}`, { expected_revision: z.revision, pages });
  expect(r.status).toBe(200);
  await page.evaluate((i) => (window.location.hash = `#/zines/${i}`), id);
  await page.waitForSelector('.studio-page .zp');
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.count()) await skip.click();
  await page.waitForTimeout(500);
  return id;
}

test('Fit text shrinks overflowing text until it fits, and one undo brings the size back', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  await zineWith(page, [textFrame('t1', { x: 0.1, y: 0.1, w: 0.8, h: 0.3 }, 9, LONG)]);
  const box = page.locator('.studio-page [data-frame-id="t1"] .zf-box');
  await expect(box).toHaveAttribute('data-fit-overflow', 'true');
  const before = Number(await box.getAttribute('data-fit-size'));
  await page.locator('.studio-page [data-frame-id="t1"]').click({ position: { x: 8, y: 8 } });
  await page.getByTestId('fit-text').click();
  await expect(box).toHaveAttribute('data-fit-overflow', 'false');
  const after = Number(await box.getAttribute('data-fit-size'));
  expect(after).toBeLessThan(before);
  await expect(page.getByTestId('fit-text')).toHaveCount(0); // nothing left to fit
  await page.keyboard.press('Control+z');
  await expect(box).toHaveAttribute('data-fit-overflow', 'true');
  expect(errors).toEqual([]);
  await context.close();
});

test('Fit text says so when even the smallest size does not fit', async () => {
  const { page, context } = await open(browser, url('/zines'));
  await zineWith(page, [textFrame('t1', { x: 0.1, y: 0.1, w: 0.12, h: 0.05 }, 9, LONG.repeat(3))]);
  const box = page.locator('.studio-page [data-frame-id="t1"] .zf-box');
  await expect(box).toHaveAttribute('data-fit-overflow', 'true');
  await page.locator('.studio-page [data-frame-id="t1"]').click({ position: { x: 3, y: 3 } });
  await page.getByTestId('fit-text').click();
  await expect(page.getByText('The text does not fit, even this small')).toBeVisible();
  await expect(box).toHaveAttribute('data-fit-overflow', 'true'); // nothing was changed
  await context.close();
});
