/* eslint-disable @typescript-eslint/no-explicit-any */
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
const base = (id: string, type: string, box: J, extra: J = {}): J => ({
  id,
  type,
  box,
  rotation: 0,
  z: 0,
  locked: false,
  hidden: false,
  opacity: 1,
  name: type,
  group: null,
  ...extra,
});
const textOpts: J = {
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
};
const comp = (id: string, box: J, variant: string, extra: J = {}): J =>
  base(id, 'composition', box, {
    ...textOpts,
    name: 'Composition',
    variant_id: variant,
    revision: null,
    page: 0,
    show_marks: true,
    show_title: false,
    replaced_words: false,
    shows: 'composition',
    context_view: 'replaced',
    size: 3.6,
    ...extra,
  });
const SEA =
  'The old harbour keeps a patient lantern above the quiet water. Gulls cry over the cold sea. Salt wind carries a song across the bay. The road runs through the orchard and the marsh.';
async function composed(page: Page) {
  const groups = await api<J>(page, 'GET', '/v2/groups');
  const g = groups.json.groups[0];
  const t = await api<J>(page, 'POST', '/v2/texts', { title: 'Harbour', text: SEA });
  const v = await api<J>(page, 'POST', `/v2/texts/${t.json.text.id}/variants`, { group_id: g.id });
  let variant = v.json.variant;
  for (let i = 0; i < 40; i++) {
    const words = [...(variant.current_text as string).matchAll(/[A-Za-z]+/g)];
    const w = words[i];
    if (!w) break;
    const r = await api<J>(page, 'POST', `/v2/variants/${variant.id}/cycle`, {
      group_id: g.id,
      direction: 'next',
      char_start: w.index,
      char_end: (w.index as number) + w[0].length,
      expected_revision: variant.revision,
    });
    if (r.status === 200) variant = r.json.variant;
  }
  return variant.id as string;
}

async function studioWith(page: Page, frames: (i: number) => J[], n = 3) {
  const id = await newZine(page, { title: 'Fixes' });
  const z = (await api<{ zine: J }>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  const pages = Array.from({ length: n }, (_, i) => ({
    ...z.pages[0],
    id: `pg_${i}`,
    frames: frames(i).map((f, k) => ({ ...f, z: k })),
  }));
  await api(page, 'PATCH', `/v2/zines/${id}`, { expected_revision: z.revision, pages });
  await page.evaluate((i) => (window.location.hash = `#/zines/${i}`), id);
  await page.waitForSelector('.studio-page .zp');
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.count()) await skip.click();
  await page.evaluate(async () => {
    const p = '/src/features/zines/store.ts';
    const m: any = await import(/* @vite-ignore */ p);
    m.useDoc.getState().setPage(1);
  });
  await page.waitForTimeout(1000);
}

test('Adding a Context that makes the poem overflow says so and offers Fit text', async () => {
  const { page, context } = await open(browser, `${dev.url}/#/zines`, { width: 1440, height: 900 });
  const variantId = await composed(page);
  // a frame the poem fills exactly as it is: numbering its changed words (Add context) takes it past the bottom
  await studioWith(page, (i) =>
    i === 1 ? [comp('c1', { x: 0.1, y: 0.1, w: 0.8, h: 0.2 }, variantId)] : [],
  );
  const box = page.locator('[data-frame-id="c1"] .zf-box').first();
  await expect(box).toHaveAttribute('data-fit-overflow', 'false');
  await page.evaluate(async () => {
    const a = '/src/features/zines/store.ts';
    const b = '/src/features/zines/studio/ContextControls.tsx';
    const s: any = await import(/* @vite-ignore */ a);
    const c: any = await import(/* @vite-ignore */ b);
    c.addContextFor(s.useDoc.getState().pages[1].frames[0], 'facing');
  });
  await expect(box).toHaveAttribute('data-fit-overflow', 'true');
  await expect(page.getByText('The poem no longer fits its frame')).toBeVisible();
  await page.getByRole('button', { name: 'Fit text' }).click();
  await page.waitForTimeout(800);
  await expect(box).toHaveAttribute('data-fit-overflow', 'false');
  await context.close();
});

const textFrame = (id: string, box: J, t: string, runs: J[], extra: J = {}): J =>
  base(id, 'text', box, {
    delta: { text: t, runs },
    ...textOpts,
    name: 'Text',
    size: 4.2,
    ...extra,
  });

/** What the first text frame of the open page holds now. */
const deltaNow = (page: Page) =>
  page.evaluate(async () => {
    const p = '/src/features/zines/store.ts';
    const m: any = await import(/* @vite-ignore */ p);
    const d = m.useDoc.getState();
    return d.pages[d.pageIndex].frames.find((f: any) => f.type === 'text').delta as J;
  });

for (const wait of [0, 1500]) {
  test(`Ctrl+A then typing keeps the formatting of the replaced text (${wait ? 'after the editor settles' : 'at once'})`, async () => {
    const { page, context } = await open(browser, `${dev.url}/#/zines`, {
      width: 1440,
      height: 900,
    });
    const runs = [
      {
        start: 0,
        end: 17,
        bold: true,
        italic: true,
        color: '#aa2200',
        font: 'mono',
        size_mult: 1.5,
      },
    ];
    await studioWith(page, (i) =>
      i === 1
        ? [textFrame('t', { x: 0.1, y: 0.1, w: 0.8, h: 0.3 }, 'Hello brave world!!', runs)]
        : [],
    );
    const b = (await page.locator('.studio-page [data-frame-id="t"]').boundingBox())!;
    await page.mouse.dblclick(b.x + 12, b.y + 12);
    await expect(page.locator('.ProseMirror')).toBeFocused();
    await page.waitForTimeout(wait);
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Quiet');
    await expect(page.locator('.ProseMirror')).toHaveText('Quiet');
    await page.waitForTimeout(600);
    const d = await deltaNow(page);
    expect(d.text).toBe('Quiet');
    expect(d.runs).toEqual([
      expect.objectContaining({
        start: 0,
        end: 5,
        bold: true,
        italic: true,
        color: '#aa2200',
        font: 'mono',
        size_mult: 1.5,
      }),
    ]);
    await context.close();
  });
}

test('The Layers eye shows only on the hovered row, and hiding offers Undo', async () => {
  const { page, context } = await open(browser, `${dev.url}/#/zines`, { width: 1440, height: 900 });
  const rect = (id: string, y: number): J =>
    base(
      id,
      'shape',
      { x: 0.1, y, w: 0.3, h: 0.1 },
      { kind: 'rect', fill: '#222222', stroke: null, stroke_w: 0, name: id },
    );
  await studioWith(page, (i) => (i === 1 ? [rect('One', 0.1), rect('Two', 0.4)] : []));
  await page.getByRole('tab', { name: /Layers/ }).click();
  const eye = (name: string) => page.getByRole('button', { name: `Hide ${name}` });
  const opacity = (name: string) => eye(name).evaluate((e) => getComputedStyle(e).opacity);
  await expect(eye('One')).toHaveCount(1);
  expect(await opacity('One')).toBe('0');
  await page.locator('[data-layer-id="One"]').hover();
  await expect.poll(() => opacity('One')).toBe('1');
  expect(await opacity('Two')).toBe('0');
  await eye('One').click();
  await expect(page.getByText('One hidden.')).toBeVisible();
  await page
    .getByText('One hidden.')
    .locator('xpath=ancestor::*[.//button[normalize-space()="Undo"]][1]')
    .getByRole('button', { name: 'Undo' })
    .click();
  await expect(eye('One')).toHaveCount(1);
  await context.close();
});
