/* eslint-disable @typescript-eslint/no-explicit-any */
// Release polish R9, studio interaction: standard shortcuts from anywhere but a text field (13-14), Alt-drag leaves a
// visible copy at once (15), dragging a frame across the spine hands it to the other page (16), the font size stepper
// lines up (17) and the Export dialog shows the sheet with its cut marks (13).
import { expect, test, type Browser, type Page } from '@playwright/test';
import fs from 'node:fs';
import {
  api,
  launch,
  newZine,
  open,
  overlapReport,
  SHOTS,
  startDev,
  useTheme,
  type DevServer,
} from './harness';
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

type J = Record<string, any>;
const url = (hash: string) => `${dev.url}/#${hash}`;

const frame = (id: string, type: string, box: J, extra: J = {}): J => ({
  id,
  type,
  box,
  rotation: 0,
  z: 0,
  locked: false,
  hidden: false,
  opacity: 1,
  name: type === 'text' ? 'Text' : 'Rectangle',
  group: null,
  ...extra,
});
const text = (id: string, box: J, t: string): J =>
  frame(id, 'text', box, {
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
  });
const rect = (id: string, box: J): J =>
  frame(id, 'shape', box, { kind: 'rect', fill: '#222222', stroke: null, stroke_w: 0 });

async function bookOf(page: Page, n: number): Promise<string> {
  const id = await newZine(page, { title: 'Book' });
  const z = (await api<{ zine: J }>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  const pages = Array.from({ length: n }, (_, i) => ({
    ...z.pages[0],
    id: `pg_${i}`,
    frames: [
      text(`t${i}`, { x: 0.1, y: 0.08, w: 0.8, h: 0.2 }, `Text ${i}`),
      rect(`r${i}`, { x: 0.1, y: 0.5, w: 0.4, h: 0.2 }),
    ].map((f, k) => ({ ...f, z: k })),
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
async function state(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/features/zines/store.ts';
    const m = (await import(/* @vite-ignore */ path)) as J;
    const d = m.useDoc.getState();
    return {
      selection: d.selection as string[],
      page: d.pageIndex as number,
      undo: d.undoStack.length as number,
      pages: d.pages.map((p: J) => p.frames.map((f: J) => f.id)) as string[][],
      boxes: Object.fromEntries(
        d.pages.flatMap((p: J) => p.frames.map((f: J) => [f.id, f.box])),
      ) as Record<string, J>,
      texts: d.pages.flatMap((p: J) =>
        p.frames.filter((f: J) => f.type === 'text').map((f: J) => f.delta?.text),
      ) as string[],
    };
  });
}
async function settled(page: Page) {
  await expect(page.getByTestId('page-turn')).toHaveCount(0, { timeout: 5000 });
  await expect(page.getByTestId('studio-canvas')).not.toHaveAttribute('data-turning', /.*/);
}
const el = (page: Page, id: string) => page.locator(`[data-frame-id="${id}"]`).first();
async function at(page: Page, id: string, fx = 0.5, fy = 0.5) {
  const b = (await el(page, id).boundingBox())!;
  return { x: b.x + b.width * fx, y: b.y + b.height * fy };
}
async function click(page: Page, id: string) {
  const p = await at(page, id);
  await page.mouse.click(p.x, p.y);
  await page.waitForTimeout(150);
}
async function pagePoint(page: Page, i: number, fx: number, fy: number) {
  const b = (await page.locator(`.studio-page[data-page-index="${i}"]`).boundingBox())!;
  return { x: b.x + b.width * fx, y: b.y + b.height * fy };
}
const count = async (page: Page) => (await state(page)).pages.flat().length;

test('shortcuts: copy, cut, paste, duplicate and undo work after a click in the side panel or the header', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  await studio(page, await bookOf(page, 1));
  await click(page, 'r0');
  expect(await count(page)).toBe(2);

  // focus on a side panel tab
  await page.getByRole('tab', { name: 'Layers' }).click();
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await page.waitForTimeout(150);
  expect(await count(page)).toBe(3);

  // focus on a header button
  await page.getByRole('button', { name: 'Rulers' }).click();
  await page.keyboard.press('Control+d');
  await page.waitForTimeout(100);
  expect(await count(page)).toBe(4);
  await page.keyboard.press('Control+z');
  expect(await count(page)).toBe(3);
  await page.keyboard.press('Control+Shift+z');
  expect(await count(page)).toBe(4);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+y');
  expect(await count(page)).toBe(4);

  // cut: the frames leave the page and come back with paste
  const sel = (await state(page)).selection;
  expect(sel.length).toBe(1);
  await page.keyboard.press('Control+x');
  await page.waitForTimeout(100);
  expect(await count(page)).toBe(3);
  await page.keyboard.press('Control+v');
  await page.waitForTimeout(100);
  expect(await count(page)).toBe(4);

  // select all from the panel
  await page.getByRole('tab', { name: 'Inspector' }).click();
  await page.keyboard.press('Control+a');
  expect((await state(page)).selection.length).toBe(4);
  expect(errors).toEqual([]);
  await context.close();
});

test('shortcuts: in a number field they edit the field, and after Escape they act on the frames again', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  await studio(page, await bookOf(page, 1));
  await click(page, 'r0');
  const x = page.getByRole('spinbutton', { name: /^X/ }).first();
  await x.fill('12');
  await x.press('Tab'); // commits as one edit
  await page.waitForTimeout(100);
  const edited = await state(page);
  const before = edited.undo;
  await x.focus();
  await page.keyboard.press('Control+a'); // selects the digits, not the frames
  expect((await state(page)).selection).toEqual(['r0']);
  await page.keyboard.type('30');
  await page.keyboard.press('Control+z'); // undoes the typing inside the field
  expect((await state(page)).undo).toBe(before);
  await page.keyboard.press('Escape'); // leaves the field
  await expect(x).not.toBeFocused();
  await page.keyboard.press('Control+z'); // now it is the frames
  expect((await state(page)).undo).toBe(before - 1);
  expect(errors).toEqual([]);
  await context.close();
});

test('shortcuts: pasting text from another app makes a text frame', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  await studio(page, await bookOf(page, 1));
  await click(page, 'r0');
  await page.getByRole('tab', { name: 'Layers' }).click();
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text/plain', 'Hello from elsewhere');
    document.activeElement?.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  });
  await page.waitForTimeout(150);
  const s = await state(page);
  expect(s.texts).toContain('Hello from elsewhere');
  expect(s.selection.length).toBe(1);
  // a copy writes plain text for other apps
  const written = await page.evaluate(() => {
    const dt = new DataTransfer();
    document.activeElement?.dispatchEvent(
      new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }),
    );
    return dt.getData('text/plain');
  });
  expect(written).toContain('Hello from elsewhere');
  expect(errors).toEqual([]);
  await context.close();
});

test('Alt-drag: a copy is left at the original place as soon as the drag starts, and the copy is what moves', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  await studio(page, await bookOf(page, 1));
  await click(page, 'r0');
  const origin = (await el(page, 'r0').boundingBox())!;
  const p = await at(page, 'r0');
  const undo0 = (await state(page)).undo;
  await page.keyboard.down('Alt');
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 40, p.y + 60, { steps: 8 });
  // mid-drag: something stays where the frame was
  const ghost = page.locator('[data-copy-ghost]');
  await expect(ghost).toHaveCount(1);
  const g = (await ghost.boundingBox())!;
  expect(Math.abs(g.x - origin.x)).toBeLessThan(1.5);
  expect(Math.abs(g.y - origin.y)).toBeLessThan(1.5);
  const moving = (await page
    .locator('[data-frame-id]:not([data-copy-ghost])')
    .evaluateAll((els) => els.length)) as number;
  expect(moving).toBeGreaterThan(0);
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await page.waitForTimeout(200);
  const s = await state(page);
  expect(s.pages[0]!.length).toBe(3);
  expect(s.selection.length).toBe(1);
  expect(s.selection[0]).not.toBe('r0'); // the new copy is selected
  expect(s.boxes.r0).toEqual({ x: 0.1, y: 0.5, w: 0.4, h: 0.2 }); // the original has not moved
  expect(s.boxes[s.selection[0]!]!.y).toBeGreaterThan(0.55);
  expect(s.undo).toBe(undo0 + 1);
  await page.keyboard.press('Control+z');
  expect((await state(page)).pages[0]!.length).toBe(2);
  expect(errors).toEqual([]);
  await context.close();
});

test('Alt-drag: pressing and releasing Alt mid-drag switches between moving and copying', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  await studio(page, await bookOf(page, 1));
  await click(page, 'r0');
  const p = await at(page, 'r0');
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 30, p.y + 30, { steps: 6 });
  await expect(page.locator('[data-copy-ghost]')).toHaveCount(0);
  await page.keyboard.down('Alt');
  await expect(page.locator('[data-copy-ghost]')).toHaveCount(1);
  await page.keyboard.up('Alt');
  await expect(page.locator('[data-copy-ghost]')).toHaveCount(0);
  await page.mouse.up();
  await page.waitForTimeout(150);
  const s = await state(page);
  expect(s.pages[0]!.length).toBe(2); // plain move, no copy
  expect(s.boxes.r0!.y).toBeGreaterThan(0.52);
  expect(errors).toEqual([]);
  await context.close();
});

test('spread: a frame dragged across the spine stays visible and goes to the page its middle is on', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  await studio(page, await bookOf(page, 3));
  await page.keyboard.press('PageDown'); // pages 2 and 3 (indexes 1 and 2)
  await settled(page);
  await click(page, 'r1');
  const p = await at(page, 'r1');
  const target = await pagePoint(page, 2, 0.5, 0.85);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move((p.x + target.x) / 2, (p.y + target.y) / 2, { steps: 6 });
  await page.mouse.move(target.x, target.y, { steps: 6 });
  // while dragging: the page the frame comes from no longer clips it, and the page it will land on is marked
  const clip = await page
    .locator('.studio-page[data-page-index="1"] .zp')
    .evaluate((n) => getComputedStyle(n).overflow);
  expect(clip).toBe('visible');
  await expect(page.locator('.studio-page[data-page-index="2"]')).toHaveAttribute(
    'data-drop',
    'true',
  );
  await page.screenshot({ path: `${SHOTS}/r9-spread-drag.png` });
  const live = (await el(page, 'r1').boundingBox())!;
  const right = (await page.locator('.studio-page[data-page-index="2"]').boundingBox())!;
  expect(live.x).toBeGreaterThan(right.x); // drawn over the right page
  await page.mouse.up();
  await page.waitForTimeout(250);
  const s = await state(page);
  expect(s.pages[1]).not.toContain('r1');
  expect(s.pages[2]).toContain('r1');
  expect(s.selection).toEqual(['r1']);
  expect(s.page).toBe(2);
  expect(s.boxes.r1!.y).toBeGreaterThan(0.7);
  // one undo entry puts it back
  await page.keyboard.press('Control+z');
  const u = await state(page);
  expect(u.pages[1]).toContain('r1');
  expect(u.pages[2]).not.toContain('r1');
  await page.keyboard.press('Control+Shift+z');
  expect((await state(page)).pages[2]).toContain('r1');
  expect(errors).toEqual([]);
  await context.close();
});

test('spread: a frame that is only partly across the spine stays on its page and a group goes together', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  await studio(page, await bookOf(page, 3));
  await page.keyboard.press('PageDown');
  await settled(page);
  await click(page, 'r1');
  await page.keyboard.down('Shift');
  await click(page, 't1');
  await page.keyboard.up('Shift');
  expect((await state(page)).selection.sort()).toEqual(['r1', 't1']);
  const p = await at(page, 'r1');
  const rightPage = (await page.locator('.studio-page[data-page-index="2"]').boundingBox())!;
  // a small drag to the right: the middle of the pair is still on the left page
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 30, p.y + 10, { steps: 6 });
  await expect(page.locator('.studio-page[data-page-index="2"]')).not.toHaveAttribute(
    'data-drop',
    'true',
  );
  await page.mouse.up();
  await page.waitForTimeout(200);
  let s = await state(page);
  expect(s.pages[1]).toEqual(expect.arrayContaining(['r1', 't1']));
  // now both across
  const q = await at(page, 'r1');
  await page.mouse.move(q.x, q.y);
  await page.mouse.down();
  await page.mouse.move(rightPage.x + rightPage.width * 0.6, q.y, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  s = await state(page);
  expect(s.pages[2]).toEqual(expect.arrayContaining(['r1', 't1']));
  expect(s.selection.sort()).toEqual(['r1', 't1']);
  expect(errors).toEqual([]);
  await context.close();
});

test('font size stepper: minus, number and plus are one height and the number is centred', async () => {
  for (const theme of ['light', 'night'] as const) {
    const { page, context, errors } = await open(browser, url('/zines'), undefined, theme);
    await studio(page, await bookOf(page, 1));
    await click(page, 't0');
    const group = page.getByRole('group', { name: 'Font size' }).first();
    await expect(group).toBeVisible();
    const m = await group.evaluate((g) => {
      const box = (n: Element) => n.getBoundingClientRect();
      const btns = Array.from(g.querySelectorAll('button')).map(box);
      const input = g.querySelector('input')!;
      const field = input.closest('.studio-size__field') ?? input;
      return {
        btnH: btns.map((b) => Math.round(b.height)),
        inputH: Math.round(box(input).height),
        btnTop: btns.map((b) => Math.round(b.top)),
        inputTop: Math.round(box(field).top),
        fieldH: Math.round(box(field).height),
        align: getComputedStyle(input).textAlign,
      };
    });
    await group.screenshot({ path: `${SHOTS}/r9-size-${theme}.png` });
    expect(new Set([...m.btnH, m.fieldH]).size).toBe(1);
    expect(new Set([...m.btnTop, m.inputTop]).size).toBe(1);
    expect(m.align).toBe('center');
    expect(errors).toEqual([]);
    await context.close();
  }
});

test('export: a large preview of the sheet with its cut marks sits beside the options and follows them', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const id = await newZine(page, { title: 'Booklet', format: 'mini8', page_size: 'A4' });
  const z = (await api<{ zine: J }>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  const pages = Array.from({ length: 8 }, (_, i) => ({
    ...z.pages[0],
    id: `pg_${i}`,
    frames: [text(`t${i}`, { x: 0.2, y: 0.35, w: 0.6, h: 0.3 }, `Page ${i + 1}`)],
  }));
  await api(page, 'PATCH', `/v2/zines/${id}`, { expected_revision: z.revision, pages });
  await studio(page, id);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const dialog = page.getByTestId('export-dialog');
  await expect(dialog).toBeVisible();
  const sheet = page.getByTestId('print-sheet');
  await expect(sheet).toBeVisible();
  // large: the sheet is bigger than a thumbnail, and sits beside the options, not under them
  const sb = (await sheet.boundingBox())!;
  const ob = (await page.locator('.export__options').boundingBox())!;
  expect(sb.width).toBeGreaterThan(400);
  expect(sb.x).toBeGreaterThan(ob.x + ob.width - 1);
  await expect(page.locator('.preview__panel')).toHaveCount(8);
  await expect(page.locator('.mk--cut')).toHaveCount(1);
  await expect(page.locator('.mk--fold')).toHaveCount(5);
  await page.screenshot({ path: `${SHOTS}/r9-export-light.png` });
  // the marks switch drives the preview
  await page.getByRole('switch', { name: /Cut, fold and registration marks/ }).click();
  await expect(page.getByTestId('print-marks')).toHaveCount(0);
  await expect(page.locator('.mk--cut')).toHaveCount(0);
  await page.getByRole('switch', { name: /Cut, fold and registration marks/ }).click();
  await expect(page.locator('.mk--cut')).toHaveCount(1);
  // the format drives it too: a reader PDF is not imposed
  await page.getByRole('radio', { name: 'Reader PDF' }).click();
  await expect(page.getByTestId('print-reader')).toBeVisible();
  await expect(page.getByTestId('print-sheet')).toHaveCount(0);
  await page.getByRole('radio', { name: 'Booklet sheet' }).click();
  await expect(page.getByTestId('print-sheet')).toBeVisible();
  await useTheme(page, 'night');
  await page.screenshot({ path: `${SHOTS}/r9-export-night.png` });
  expect(errors).toEqual([]);
  await context.close();
});

test('screens: the studio with a text frame and the Export dialog, light and night, 1440, 1100 and 960 wide, no overlaps', async () => {
  test.setTimeout(180_000);
  for (const size of [
    { width: 1440, height: 900 },
    { width: 1100, height: 720 },
    { width: 960, height: 640 },
  ]) {
    for (const theme of ['light', 'night'] as const) {
      const tag = `${size.width}-${theme}`;
      const { page, context, errors } = await open(browser, url('/zines'), size, theme);
      const id = await newZine(page, { title: 'Booklet', format: 'mini8', page_size: 'A4' });
      const z = (await api<{ zine: J }>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
      const pages = Array.from({ length: 8 }, (_, i) => ({
        ...z.pages[0],
        id: `pg_${i}`,
        frames: [text(`t${i}`, { x: 0.2, y: 0.35, w: 0.6, h: 0.3 }, `Page ${i + 1}`)],
      }));
      await api(page, 'PATCH', `/v2/zines/${id}`, { expected_revision: z.revision, pages });
      await studio(page, id);
      if (size.width >= 1100) await click(page, 't0');
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${SHOTS}/r9-studio-${tag}.png` });
      expect(await overlapReport(page, '[data-testid="studio"]')).toEqual([]);
      await page.getByRole('button', { name: 'Export', exact: true }).click();
      await expect(page.getByTestId('print-sheet')).toBeVisible();
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${SHOTS}/r9-export-${tag}.png` });
      expect(await overlapReport(page, '[data-testid="export-dialog"]')).toEqual([]);
      const sb = (await page.getByTestId('print-sheet').boundingBox())!;
      const pb = (await page.locator('.export__pane').boundingBox())!;
      expect(sb.x).toBeGreaterThanOrEqual(pb.x - 1);
      expect(sb.x + sb.width).toBeLessThanOrEqual(pb.x + pb.width + 1);
      expect(sb.y + sb.height).toBeLessThanOrEqual(pb.y + pb.height + 1);
      expect(errors).toEqual([]);
      await context.close();
    }
  }
});
