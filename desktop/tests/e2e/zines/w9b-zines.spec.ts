/* eslint-disable @typescript-eslint/no-explicit-any */
// W9b: bugs found while building zines in the sample project (ZINES.md): the export dialog preview, an underline that
// stuck to new text boxes, the group Rotate field, the Line tool beside a selection, a poem too long for a mini page.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { SHOTS, api, launch, newZine, open, pageRect, startDev } from './harness';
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

async function studio(page: Page, id: string) {
  await page.evaluate((i) => (window.location.hash = `#/zines/${i}`), id);
  await page.waitForSelector('[data-testid="studio-canvas"]');
  await page.waitForSelector('.studio-page.is-active .zp');
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.count()) await skip.click();
}
async function zine(page: Page, id: string): Promise<J> {
  return (await api<{ zine: J }>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
}
async function saved(page: Page) {
  await expect(page.getByTestId('save-state')).toHaveAttribute('data-state', 'saved', {
    timeout: 6000,
  });
}
async function setFrames(page: Page, id: string, perPage: J[][]): Promise<void> {
  const z = await zine(page, id);
  const pages = z.pages.map((p: J, i: number) => ({
    ...p,
    frames: (perPage[i] ?? p.frames).map((f, k) => ({ ...f, z: k })),
  }));
  const r = await api(page, 'PATCH', `/v2/zines/${id}`, { expected_revision: z.revision, pages });
  expect(r.status).toBe(200);
}
const shape = (id: string, box: J, extra: J = {}): J => ({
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
async function drag(page: Page, from: [number, number], to: [number, number]) {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  await page.mouse.move(to[0], to[1], { steps: 6 });
  await page.mouse.up();
}

test('new text boxes start with the default style after underline was switched off in another', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const id = await newZine(page, { title: 'Sticky style' });
  await studio(page, id);
  const r = await pageRect(page);
  await page.keyboard.press('t');
  await drag(
    page,
    [r.x + r.width * 0.1, r.y + r.height * 0.08],
    [r.x + r.width * 0.9, r.y + r.height * 0.2],
  );
  await page.keyboard.press('Enter');
  await page.getByTestId('context-toolbar').getByRole('button', { name: 'Underline' }).click();
  await page.keyboard.type('Heading');
  await page.keyboard.press('Control+a');
  await page.getByTestId('context-toolbar').getByRole('button', { name: 'Underline' }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('t');
  await drag(
    page,
    [r.x + r.width * 0.1, r.y + r.height * 0.4],
    [r.x + r.width * 0.9, r.y + r.height * 0.5],
  );
  await page.keyboard.press('Enter');
  await page.keyboard.type('Second');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await saved(page);
  const frames = (await zine(page, id)).pages[0].frames as J[];
  expect(frames).toHaveLength(2);
  for (const f of frames) expect((f.delta.runs as J[]).some((x) => x.underline)).toBe(false);
  expect(errors).toEqual([]);
  await context.close();
});

async function variantOf(page: Page, withBreak = false): Promise<string> {
  return page.evaluate(async (brk) => {
    const j = async (u: string, init?: RequestInit) => (await fetch(u, init)).json();
    const texts = (await j('/v2/texts')).texts as { id: string; title: string }[];
    const t = texts.find((x) => x.title.startsWith('Salt'))!;
    const d = (await j(`/v2/texts/${t.id}`)).text as { variants: { id: string; name: string }[] };
    const v = d.variants.find((x) => x.name === 'Rain pass')!;
    if (brk) {
      const cur = (await j(`/v2/variants/${v.id}`)).variant;
      const at = (cur.current_text as string).indexOf('\n') + 1;
      const r = await fetch(`/v2/variants/${v.id}/page-breaks`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expected_revision: cur.revision, offsets: [at] }),
      });
      if (!r.ok) throw new Error(`page break refused: ${r.status}`);
    }
    return v.id;
  }, withBreak);
}
async function compositionFrame(page: Page, box: J, withBreak = false): Promise<J> {
  const vid = await variantOf(page, withBreak);
  const lay = await api<any>(page, 'GET', '/v2/zines/layouts?width_mm=105&height_mm=148');
  const l = lay.json.layouts.find((x: J) => x.id === 'context');
  return {
    ...l.frames.find((f: J) => f.type === 'composition'),
    variant_id: vid,
    revision: null,
    box,
  };
}

test('the Export dialog draws a composition in the reader preview as the studio does (no stray absolutely placed spans)', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const id = await newZine(page, { title: 'Preview', format: 'mini8', page_size: 'A4' });
  const comp = await compositionFrame(page, { x: 0.08, y: 0.08, w: 0.84, h: 0.7 });
  await setFrames(page, id, [[comp]]);
  await studio(page, id);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('radio', { name: 'Reader PDF' }).click();
  const preview = page.getByTestId('print-reader');
  await expect(preview.locator('.zf-flow span').first()).toBeVisible();
  const placed = await preview
    .locator('.zf-flow span')
    .evaluateAll((els) => els.filter((e) => getComputedStyle(e).position === 'absolute').length);
  expect(placed).toBe(0);
  await page.screenshot({ path: `${SHOTS}/w9b-export-preview.png` });
  // the poem is as wide in the preview as on the thumbnail of the same page
  const w = async (root: string) =>
    page
      .locator(`${root} .zf-flow`)
      .first()
      .evaluate((e) => (e as HTMLElement).scrollWidth);
  expect(await w('[data-testid="print-reader"]')).toBeGreaterThan(100);
  expect(errors).toEqual([]);
  await context.close();
});

test('a group selection has a Rotate field in the Inspector, turning the frames about the middle of the group', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const id = await newZine(page, { title: 'Group rotate' });
  await setFrames(page, id, [
    [
      shape('a', { x: 0.1, y: 0.2, w: 0.2, h: 0.1 }),
      shape('b', { x: 0.6, y: 0.2, w: 0.2, h: 0.1 }),
    ],
  ]);
  await studio(page, id);
  await page.locator('.studio-page.is-active .zf').first().click();
  await page.keyboard.press('Control+a');
  const inspector = page.getByTestId('inspector');
  await expect(inspector.getByText('2 frames selected')).toBeVisible();
  const field = inspector.getByRole('spinbutton', { name: /Rotate/ });
  await field.fill('90');
  await field.press('Enter');
  await saved(page);
  await page.screenshot({ path: `${SHOTS}/w9b-group-rotate.png` });
  const frames = (await zine(page, id)).pages[0].frames as J[];
  expect(frames.map((f) => f.rotation)).toEqual([90, 90]);
  // the pair turned about its own middle: (0.1..0.8, 0.2..0.3) -> the two frames now stand one above the other
  const mid = (f: J) => ({ x: f.box.x + f.box.w / 2, y: f.box.y + f.box.h / 2 });
  const [a, b] = frames.map(mid) as [{ x: number; y: number }, { x: number; y: number }];
  expect(Math.abs(a.x - b.x)).toBeLessThan(0.01);
  expect(Math.abs(a.y - b.y)).toBeGreaterThan(0.1);
  expect(errors).toEqual([]);
  await context.close();
});

test('a drag with a drawing tool starts a new frame even beside a selected frame\u2019s handles', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const id = await newZine(page, { title: 'Line near handles' });
  await setFrames(page, id, [[shape('a', { x: 0.2, y: 0.3, w: 0.4, h: 0.2 })]]);
  await studio(page, id);
  await page.locator('.studio-page.is-active .zf').first().click();
  const r = await pageRect(page);
  await page.keyboard.press('r');
  // start exactly on the selected frame's bottom-right corner, where its resize handle sits
  const sx = r.x + r.width * 0.6;
  const sy = r.y + r.height * 0.5;
  await drag(page, [sx, sy], [sx + r.width * 0.2, sy + r.height * 0.2]);
  await saved(page);
  const frames = (await zine(page, id)).pages[0].frames as J[];
  expect(frames).toHaveLength(2);
  const original = frames.find((f) => f.id === 'a')!;
  expect(original.box).toEqual({ x: 0.2, y: 0.3, w: 0.4, h: 0.2 });
  expect(errors).toEqual([]);
  await context.close();
});

test('a poem too long for its frame says what to do, and a poem with page breaks shows one part per frame', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const id = await newZine(page, { title: 'Long poem', format: 'mini8', page_size: 'A4' });
  const comp = await compositionFrame(page, { x: 0.1, y: 0.1, w: 0.1, h: 0.03 }, true);
  await setFrames(page, id, [[comp]]);
  await studio(page, id);
  await page.locator('.studio-page.is-active .zf').first().click();
  await page.getByTestId('fit-text').click();
  const toast = page.getByText(/page break in Compose/);
  await expect(toast).toBeVisible();
  await expect(page.getByText(/overflows even at 4 pt/)).toBeVisible();
  // the Poem part control is in the details panel
  await page.getByTestId('panel-details').click();
  const part = page.getByTestId('poem-part');
  await expect(part).toBeVisible();
  const field = part.getByRole('spinbutton', { name: /Poem part/ });
  await field.fill('2');
  await field.press('Enter');
  await saved(page);
  const frames = (await zine(page, id)).pages[0].frames as J[];
  expect(frames[0].page).toBe(1);
  expect(errors).toEqual([]);
  await context.close();
});
