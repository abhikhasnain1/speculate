// Zines in a real browser against the in-page mock: library, studio gestures, snapping, crop, undo, autosave, layers,
// pages, riso, print preview, export dialog, accessibility, overlap checks and the screenshots for the report.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import fs from 'node:fs';
import {
  api,
  launch,
  newZine,
  open,
  overlapReport,
  pageRect,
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

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const url = (hash: string) => `${dev.url}/#${hash}`;

const text = (id: string, box: J, t = 'Text', extra: J = {}): J => ({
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
const image = (id: string, box: J, asset: string, extra: J = {}): J => ({
  id,
  type: 'image',
  box,
  rotation: 0,
  z: 0,
  locked: false,
  hidden: false,
  opacity: 1,
  name: 'Image',
  group: null,
  asset_id: asset,
  fit: 'cover',
  crop: null,
  focal: { x: 0.5, y: 0.5 },
  radius: 0,
  stroke: null,
  stroke_w: 0,
  filter: 'none',
  ...extra,
});

async function setPages(page: Page, id: string, frames: J[][]): Promise<void> {
  const z = (await api<{ zine: J }>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  const pages = frames.map((f, i) => ({
    ...z.pages[i],
    frames: f.map((fr, k) => ({ ...fr, z: k })),
  }));
  const r = await api(page, 'PATCH', `/v2/zines/${id}`, { expected_revision: z.revision, pages });
  expect(r.status).toBe(200);
}
async function asset(page: Page, id: string, name = 'orchard.png'): Promise<string> {
  const r = await api<{ asset: { sha256: string } }>(page, 'POST', `/v2/zines/${id}/assets`, {
    path: `C:/pics/${name}`,
  });
  return r.json.asset.sha256;
}
async function studio(page: Page, id: string) {
  await page.evaluate((i) => (window.location.hash = `#/zines/${i}`), id);
  await page.waitForSelector('[data-testid="studio-canvas"]');
  await page.waitForSelector('.studio-page.is-active .zp');
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.count()) await skip.click();
}
const frame = (page: Page, id: string) =>
  page.locator(`.studio-page.is-active [data-frame-id="${id}"]`);
/**
 * Click the middle of a frame with the real mouse. Once a frame is selected, Moveable's drag area (`.moveable-area`)
 * sits on top of it on purpose (that is what makes the frame draggable), so Playwright's actionability check
 * reports "intercepts pointer events". The pointer lands on that area exactly as a person's would.
 */
async function clickFrame(page: Page, id: string) {
  const b = await frame(page, id).boundingBox();
  if (!b) throw new Error(`frame ${id} is not visible`);
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
}
async function saved(page: Page) {
  await expect(page.getByTestId('save-state')).toHaveAttribute('data-state', 'saved', {
    timeout: 6000,
  });
}
async function zine(page: Page, id: string): Promise<J> {
  return (await api<{ zine: J }>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
}

test('library: covers from the renderer, badges, plain-language sizes, and the new zine flow creates a v2 zine', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  await expect(page.getByRole('heading', { name: 'Zines', level: 1 })).toBeVisible();
  await expect(page.locator('.zcard__title').first()).toBeVisible();
  await expect(page.getByText('Page 69 × 94.5 mm · prints on A4 · 8 pages')).toBeVisible();
  await expect(page.getByText('Draft').first()).toBeVisible();
  await expect(page.locator('.zcover').first()).toBeVisible();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS}/library-first-light.png` });
  await useTheme(page, 'night');
  await page.screenshot({ path: `${SHOTS}/library-first-night.png` });
  await useTheme(page, 'light');

  await page.getByRole('button', { name: 'New zine' }).click();
  const dialog = page.getByRole('dialog', { name: 'Start a new zine' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('new-zine-summary')).toContainText(
    'Page 69 × 94.5 mm · prints on A4 · 8 pages',
  );
  await dialog.getByRole('textbox', { name: 'Zine title' }).fill('Created in a test');
  await dialog.getByRole('radio', { name: 'Reader PDF' }).click();
  await expect(dialog.getByTestId('new-zine-summary')).toContainText('Page 148 × 210 mm');
  await dialog.getByRole('button', { name: 'Create zine' }).click();
  await expect(page).toHaveURL(/#\/zines\/zine_/);
  await page.waitForSelector('[data-testid="studio-canvas"]');
  const id = page.url().split('/zines/')[1]!;
  const z = await zine(page, id);
  expect(z.version).toBe(2);
  expect(z.pages).toHaveLength(1);
  expect(errors).toEqual([]);
  await context.close();
});

test('studio: tools draw frames, text auto-fits, undo and redo, one save after the debounce', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const id = await newZine(page, { title: 'Gestures' });
  await studio(page, id);
  await expect(page.getByTestId('ghost-actions')).toBeVisible();
  await expect(page.locator('.thumb__empty')).toBeVisible();
  const r = await pageRect(page);

  await page.keyboard.press('t');
  await page.mouse.move(r.x + r.width * 0.1, r.y + r.height * 0.08);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width * 0.9, r.y + r.height * 0.2, { steps: 6 });
  await page.mouse.up();
  // a drawn box is selected, not edited: Enter (or a double click) starts typing
  await page.keyboard.press('Enter');
  await expect(page.locator('.ProseMirror')).toBeFocused();
  await page.keyboard.type('Short');
  const box = page.locator('.studio-page.is-active .zf--text .zf-box');
  await expect(box).toHaveAttribute('data-fit', 'auto');
  const sizeShort = Number(await box.getAttribute('data-fit-size'));
  await page.keyboard.type(
    ' text grows into a much longer sentence about harbours, lanterns, salt, rain, orchards and the patient engine below the water line, which cannot possibly stay at the same size',
  );
  await expect
    .poll(async () => Number(await box.getAttribute('data-fit-size')))
    .toBeLessThan(sizeShort);
  await expect(box).toHaveAttribute('data-fit-overflow', 'false');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('ghost-actions')).toHaveCount(0);

  // the size box shows the measured size (in points, and says it is fitted); the badge switches to Fixed
  await page.locator('.studio-page.is-active .zf--text').click();
  const sizeBox = page.getByRole('textbox', { name: 'Font size in points' });
  await expect(sizeBox).toHaveValue(/^\d+(\.\d)?$/);
  await expect(page.getByTestId('font-size-unit')).toContainText('fitted');
  const badge = page.getByTestId('fit-badge');
  await expect(badge).toBeVisible();
  await badge.click();
  await page.getByRole('button', { name: /Switch to fixed/ }).click();
  await expect(page.getByTestId('font-size-unit')).not.toContainText('fitted');
  await expect(sizeBox).toBeVisible();

  // undo / redo: one entry per gesture
  const count = async () => await page.locator('.studio-page.is-active .zf').count();
  expect(await count()).toBe(1);
  await page.keyboard.press('r');
  await page.mouse.move(r.x + r.width * 0.2, r.y + r.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width * 0.5, r.y + r.height * 0.7, { steps: 6 });
  await page.mouse.up();
  expect(await count()).toBe(2);
  await page.keyboard.press('Control+z');
  expect(await count()).toBe(1);
  await page.keyboard.press('Control+Shift+z');
  expect(await count()).toBe(2);

  // saves are debounced: exactly one PATCH after a burst of edits
  const patches: string[] = [];
  page.on('request', (q) => q.method() === 'PATCH' && patches.push(q.url()));
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  await expect(page.getByTestId('save-state')).toHaveAttribute('data-state', 'dirty');
  await saved(page);
  expect(patches).toHaveLength(1);
  const z = await zine(page, id);
  expect(z.revision).toBeGreaterThan(0);
  expect(z.pages[0].frames).toHaveLength(2);
  expect(errors).toEqual([]);
  await context.close();
});

test('studio: dragging snaps to edges and equal spacing, with pink guides and labels, and never calls the engine mid-gesture', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const id = await newZine(page, { title: 'Snapping' });
  await setPages(page, id, [
    [
      text('a', { x: 0.1, y: 0.1, w: 0.4, h: 0.15 }, 'Anchor'),
      rect('left', { x: 0.1, y: 0.55, w: 0.2, h: 0.12 }),
      rect('right', { x: 0.7, y: 0.55, w: 0.2, h: 0.12 }),
      rect('mover', { x: 0.55, y: 0.8, w: 0.2, h: 0.12 }, { fill: '#e11d8a' }),
    ],
  ]);
  await studio(page, id);
  const r = await pageRect(page);
  const requests: string[] = [];
  page.on(
    'request',
    (q) =>
      q.url().includes('/v2/') && q.method() !== 'GET' && requests.push(`${q.method()} ${q.url()}`),
  );

  // edge snap: the mover's left edge comes within 4 px of the anchor's left edge
  const mover = frame(page, 'mover');
  const mb = (await mover.boundingBox())!;
  await page.mouse.move(mb.x + mb.width / 2, mb.y + mb.height / 2);
  await page.mouse.down();
  const targetLeft = r.x + 0.1 * r.width + 4;
  await page.mouse.move(targetLeft + mb.width / 2, mb.y + mb.height / 2, { steps: 12 });
  await expect(page.locator('.ov-snap--x').first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/studio-snapping-edge-light.png` });
  await page.mouse.up();
  expect(requests).toEqual([]); // no engine traffic during the gesture
  await saved(page);
  let z = await zine(page, id);
  expect(z.pages[0].frames.find((f: J) => f.id === 'mover').box.x).toBeCloseTo(0.1, 3);

  // equal spacing: between the two others, with the gap labels
  const mb2 = (await frame(page, 'mover').boundingBox())!;
  await page.mouse.move(mb2.x + mb2.width / 2, mb2.y + mb2.height / 2);
  await page.mouse.down();
  await page.mouse.move(r.x + 0.5 * r.width + 2, r.y + 0.61 * r.height, { steps: 14 });
  await page.waitForTimeout(300);
  await expect(page.locator('.ov-gap .ov-label').first()).toBeVisible();
  const labels = await page.locator('.ov-gap .ov-label').allTextContents();
  expect(labels.length).toBeGreaterThanOrEqual(2);
  expect(new Set(labels).size).toBe(1);
  await page.screenshot({ path: `${SHOTS}/studio-snapping-spacing-light.png` });
  await useTheme(page, 'night');
  await page.screenshot({ path: `${SHOTS}/studio-snapping-spacing-night.png` });
  await useTheme(page, 'light');
  await page.mouse.up();
  await saved(page);
  z = await zine(page, id);
  const m = z.pages[0].frames.find((f: J) => f.id === 'mover').box;
  expect(m.x).toBeCloseTo(0.4, 3); // (0.3 + 0.7 - 0.2) / 2

  // Ctrl suspends snapping
  const mb3 = (await frame(page, 'mover').boundingBox())!;
  await page.mouse.move(mb3.x + mb3.width / 2, mb3.y + mb3.height / 2);
  await page.keyboard.down('Control');
  await page.mouse.down();
  await page.mouse.move(mb3.x + mb3.width / 2 + 3, mb3.y + mb3.height / 2, { steps: 4 });
  await expect(page.locator('.ov-snap')).toHaveCount(0);
  await page.mouse.up();
  await page.keyboard.up('Control');
  expect(errors).toEqual([]);
  await context.close();
});

test('studio: select, multi-select, group, align, distribute, arrange, duplicate, lock, hide and the context toolbar', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const id = await newZine(page, { title: 'Arrange' });
  await setPages(page, id, [
    [
      rect('a', { x: 0.1, y: 0.1, w: 0.2, h: 0.1 }),
      rect('b', { x: 0.4, y: 0.25, w: 0.15, h: 0.1 }),
      rect('c', { x: 0.8, y: 0.4, w: 0.1, h: 0.1 }),
    ],
  ]);
  await studio(page, id);
  await frame(page, 'a').click();
  await expect(page.getByTestId('context-toolbar')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('context-toolbar')).toHaveCount(0);
  await page.keyboard.press('Control+a');
  await expect(page.getByTestId('context-toolbar')).toBeVisible();
  await page.getByRole('button', { name: 'Alignment' }).click();
  await page
    .getByRole('dialog', { name: 'Alignment' })
    .getByRole('button', { name: 'Align left' })
    .click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Group', exact: true }).first().click();
  await saved(page);
  let z = await zine(page, id);
  const fr = z.pages[0].frames as J[];
  expect(new Set(fr.map((f) => f.box.x)).size).toBe(1);
  expect(new Set(fr.map((f) => f.group)).size).toBe(1);
  expect(fr[0]!.group).toBeTruthy();
  await page.keyboard.press('Control+Shift+g');
  await page.keyboard.press('Escape');
  await frame(page, 'a').click();
  await page.keyboard.press('Control+d');
  await expect(page.locator('.studio-page.is-active .zf')).toHaveCount(4);
  await page.keyboard.press('Control+Shift+}');
  await page.keyboard.press('Control+l');
  await page.getByRole('tab', { name: 'Layers' }).click();
  await expect(page.getByRole('option')).toHaveCount(4);
  await page
    .getByRole('button', { name: /^Hide Rectangle/ })
    .first()
    .click();
  await expect(page.locator('.studio-page.is-active .zf')).toHaveCount(3);
  await saved(page);
  z = await zine(page, id);
  expect(z.pages[0].frames.filter((f: J) => f.locked)).toHaveLength(1);
  expect(z.pages[0].frames.filter((f: J) => f.hidden)).toHaveLength(1);
  expect(z.pages[0].frames.map((f: J) => f.z).sort()).toEqual([0, 1, 2, 3]);
  expect(errors).toEqual([]);
  await context.close();
});

test('studio: crop mode, filters, and the fit options on a picture', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const id = await newZine(page, { title: 'Crop' });
  const sha = await asset(page, id);
  await setPages(page, id, [
    [
      image('pic', { x: 0.1, y: 0.2, w: 0.8, h: 0.4 }, sha),
      text('cap', { x: 0.1, y: 0.7, w: 0.8, h: 0.1 }, 'Caption'),
    ],
  ]);
  await studio(page, id);
  await frame(page, 'pic').dblclick();
  await expect(page.getByTestId('crop-mode')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/studio-crop-mode-light.png` });
  await useTheme(page, 'night');
  await page.screenshot({ path: `${SHOTS}/studio-crop-mode-night.png` });
  await useTheme(page, 'light');
  const stage = page.locator('.studio-crop__stage');
  const sb = (await stage.boundingBox())!;
  await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
  await page.mouse.down();
  await page.mouse.move(sb.x + sb.width / 2 + 30, sb.y + sb.height / 2 + 10, { steps: 5 });
  await page.mouse.up();
  await page.mouse.wheel(0, -300);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByTestId('crop-mode')).toHaveCount(0);
  await saved(page);
  const f = (await zine(page, id)).pages[0].frames.find((x: J) => x.id === 'pic');
  expect(f.fit).toBe('crop');
  expect(f.crop).toMatchObject({ x: expect.any(Number), w: expect.any(Number) });
  expect(f.crop.w).toBeLessThan(1);
  // one undo entry for the whole crop gesture
  await page.keyboard.press('Control+z');
  await expect
    .poll(
      async () =>
        (await zine(page, id).catch(() => ({ pages: [{ frames: [] }] }))).pages[0].frames.find(
          (x: J) => x.id === 'pic',
        )?.fit ?? 'x',
      { timeout: 6000 },
    )
    .toBe('cover');

  // filters
  await clickFrame(page, 'pic');
  await page.getByRole('button', { name: 'Picture filter' }).click();
  await expect(page.getByRole('button', { name: 'Filter: Greyscale' })).toBeVisible();
  await page.getByRole('button', { name: 'Filter: Greyscale' }).click();
  await saved(page);
  expect((await zine(page, id)).pages[0].frames.find((x: J) => x.id === 'pic').filter).toBe('mono');
  expect(errors).toEqual([]);
  await context.close();
});

test('studio: pages strip, layouts, empty placeholders, export warning and the cover rule', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const id = await newZine(page, { title: 'Pages' });
  await studio(page, id);
  await page.getByRole('button', { name: 'Add page' }).click();
  await expect(page.locator('.studio-strip__item')).toHaveCount(2);
  await expect(page.locator('.thumb__empty')).toHaveCount(2);
  await page.getByRole('button', { name: 'Use a layout' }).first().click();
  await page.getByRole('menuitem', { name: 'cover' }).click();
  await expect(page.locator('.studio-page.is-active .zf--shape')).toHaveCount(1); // the rule line
  await expect(page.locator('.studio-page.is-active .zf--text')).toHaveCount(2);
  await expect(page.locator('.thumb__empty')).toHaveCount(1);
  // export warns about the empty page
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByTestId('empty-warning')).toContainText('1 empty page');
  await page.screenshot({ path: `${SHOTS}/export-dialog-light.png` });
  await useTheme(page, 'night');
  await page.screenshot({ path: `${SHOTS}/export-dialog-night.png` });
  await useTheme(page, 'light');
  await page
    .getByRole('dialog', { name: 'Export' })
    .getByRole('button', { name: 'Close' })
    .first()
    .click();
  // drag the blank first page onto the second: the cover comes first
  const items = page.locator('.studio-strip__item');
  await items.nth(0).dragTo(items.nth(1));
  await saved(page);
  const z = await zine(page, id);
  expect(z.pages).toHaveLength(2);
  expect(z.pages[0].origin).toBe('cover'); // the blank page moved behind it
  // fixed formats cannot add pages
  const fixed = await newZine(page, { title: 'Fixed', format: 'mini8', page_size: 'A4' });
  await studio(page, fixed);
  await expect(page.getByRole('button', { name: 'Add page' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  expect(errors).toEqual([]);
  await context.close();
});

test('studio: riso mode converts colours to inks, shows ink + tint controls, and previews overprint', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const id = await newZine(page, { title: 'Riso' });
  await setPages(page, id, [
    [
      text('t', { x: 0.1, y: 0.1, w: 0.8, h: 0.15 }, 'Pink words', {
        block: { color: '#ff48b0', font: 'sans' },
        size: 7,
      }),
      rect('r', { x: 0.1, y: 0.4, w: 0.5, h: 0.3 }, { fill: '#0078bf' }),
      rect('o', { x: 0.3, y: 0.5, w: 0.5, h: 0.3 }, { fill: '#ff48b0' }),
    ],
  ]);
  await studio(page, id);
  await page.getByRole('tab', { name: 'Inks' }).click();
  await page.getByRole('switch', { name: /Print with Riso/ }).click();
  await page.getByRole('button', { name: 'Turn on Riso' }).click(); // the confirmation
  await expect(page.getByTestId('riso-report')).toContainText('moved to the nearest ink');
  const z = await zine(page, id);
  expect(z.riso.enabled).toBe(true);
  expect(z.pages[0].frames.find((f: J) => f.id === 'r').fill).toMatchObject({
    ink: expect.any(String),
    tint: expect.any(Number),
  });
  // colour controls are now ink + tint
  await frame(page, 'r').click({ position: { x: 6, y: 6 } });
  await page.getByRole('button', { name: 'Colour', exact: true }).click();
  await expect(page.getByRole('slider', { name: /tint/i }).first()).toBeAttached();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Riso preview', exact: true }).click();
  await expect(page.locator('[data-riso-preview]').first()).toBeVisible();
  await expect(page.locator('.zr__layer')).toHaveCount(2); // one layer per ink
  // the pages strip carries the grain too, from one shared filter definition
  await expect(page.getByTestId('thumb-grain').first()).toBeAttached();
  await expect(page.locator('#zr-grain-thumb')).toHaveCount(1);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/studio-riso-preview-light.png` });
  await useTheme(page, 'night');
  await page.screenshot({ path: `${SHOTS}/studio-riso-preview-night.png` });
  await useTheme(page, 'light');
  // preview never changes the zine
  await saved(page);
  const before = (await zine(page, id)).revision;
  await page.keyboard.press('Alt+r');
  await page.waitForTimeout(1200);
  expect((await zine(page, id)).revision).toBe(before);
  // a free colour is refused by the engine rules
  const bad = await api<J>(page, 'PATCH', `/v2/zines/${id}`, {
    expected_revision: before,
    pages: [
      {
        ...z.pages[0],
        frames: [rect('x', { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, { fill: '#00ff00' })],
      },
    ],
  });
  expect(bad.status).toBe(422);
  expect(errors).toEqual([]);
  await context.close();
});

test('studio: print preview shows the imposed sheet with cut and fold lines in both themes', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const id = await newZine(page, { title: 'Booklet', format: 'mini8', page_size: 'A4' });
  await setPages(
    page,
    id,
    Array.from({ length: 8 }, (_, i) => [
      text(`t${i}`, { x: 0.2, y: 0.35, w: 0.6, h: 0.3 }, `Page ${i + 1}`, {
        size: 12,
        block: { align: 'center' },
      }),
    ]),
  );
  await studio(page, id);
  await page.getByRole('button', { name: 'Print preview' }).click();
  await expect(page.getByTestId('print-sheet')).toBeVisible();
  await expect(page.locator('.preview__panel')).toHaveCount(8);
  await expect(page.locator('.mk--cut')).toHaveCount(1);
  await expect(page.locator('.mk--fold')).toHaveCount(5);
  const rot = await page
    .locator('.preview__panel')
    .evaluateAll((els) =>
      els.map((e) => [e.getAttribute('data-page'), e.getAttribute('data-rot')]),
    );
  expect(
    rot
      .filter((r) => r[1] === '180')
      .map((r) => r[0])
      .sort(),
  ).toEqual(['2', '3', '4', '5']);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/print-preview-light.png` });
  await useTheme(page, 'night');
  await page.screenshot({ path: `${SHOTS}/print-preview-night.png` });
  expect(errors).toEqual([]);
  await context.close();
});

test('studio screenshots in both themes, axe, overlap checks at three sizes, rulers and guides', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const id = await newZine(page, { title: 'Orchard Letters' });
  const sha = await asset(page, id);
  await setPages(page, id, [
    [
      text('title', { x: 0.08, y: 0.07, w: 0.84, h: 0.14 }, 'Orchard Letters', {
        fit: 'auto',
        size: 9,
        block: { font: 'display' },
        delta: { text: 'Orchard Letters', runs: [{ start: 0, end: 15, bold: true }] },
      }),
      image('pic', { x: 0.08, y: 0.26, w: 0.84, h: 0.34 }, sha),
      text(
        'body',
        { x: 0.08, y: 0.65, w: 0.84, h: 0.26 },
        'Notes from the orchard, set small. The grey harbour keeps a patient lantern above the quiet water.',
        { fit: 'auto', size: 4 },
      ),
    ],
  ]);
  await studio(page, id);
  await frame(page, 'pic').click();
  await page.keyboard.press('Control+r');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/studio-light.png` });
  await useTheme(page, 'night');
  await page.screenshot({ path: `${SHOTS}/studio-night.png` });
  await useTheme(page, 'light');

  // axe on library and studio
  for (const hash of ['/zines', `/zines/${id}`]) {
    await page.evaluate((h) => (window.location.hash = `#${h}`), hash);
    await page.waitForTimeout(700);
    const r = await new AxeBuilder({ page }).disableRules(['color-contrast']).analyze();
    expect(
      r.violations.map((v) => `${v.id}: ${v.nodes[0]?.html.slice(0, 80)}`),
      hash,
    ).toEqual([]);
  }
  // overlap checks at three sizes
  for (const vp of [
    { width: 1180, height: 760 },
    { width: 1920, height: 1080 },
    { width: 2560, height: 1440 },
  ]) {
    await page.setViewportSize(vp);
    await page.waitForTimeout(500);
    const problems = await overlapReport(page, '.studio');
    expect(problems, `${vp.width}x${vp.height}`).toEqual([]);
  }
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(800); // the canvas re-fits after a resize

  // rulers: dragging from a ruler places a guide that is saved on the page
  await expect(page.locator('.studio-ruler--h')).toBeVisible(); // switched on with Ctrl+R above
  const r = await pageRect(page);
  const ruler = (await page.locator('.studio-ruler--v').boundingBox())!;
  await page.mouse.move(ruler.x + 8, ruler.y + 200);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width / 2, ruler.y + 200, { steps: 6 });
  await expect(page.locator('.ov-guide.is-live')).toBeVisible();
  await page.mouse.up();
  await saved(page);
  await expect.poll(async () => (await zine(page, id)).pages[0].guides.x.length).toBe(1);
  expect(errors).toEqual([]);
  await context.close();
});

test('studio: keyboard shortcuts, tools, zoom and pan', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const id = await newZine(page, { title: 'Keys' });
  await setPages(page, id, [
    [rect('a', { x: 0.1, y: 0.1, w: 0.2, h: 0.1 }), rect('b', { x: 0.5, y: 0.5, w: 0.2, h: 0.1 })],
  ]);
  await studio(page, id);
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await saved(page);
  const first = (await zine(page, id)).pages[0].frames[0];
  expect(first.box.x).toBeGreaterThan(0.1);
  await page.keyboard.press('Delete');
  await expect(page.locator('.studio-page.is-active .zf')).toHaveCount(1);
  for (const [k, name] of [
    ['v', 'Select'],
    ['t', 'Text'],
    ['c', 'Composition'],
    ['p', 'Paragraph group'],
    ['x', 'Context'],
    ['i', 'Picture'],
    ['h', 'Hand'],
  ] as const) {
    await page.keyboard.press(k);
    await expect(page.getByRole('button', { name }).first()).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  }
  await page.keyboard.press('v');
  // zoom: ctrl+wheel zooms, Ctrl+1 is 100 %, Ctrl+0 fits
  const canvas = page.getByTestId('studio-canvas');
  const fitZoom = Number(await canvas.getAttribute('data-zoom'));
  const b = (await canvas.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -300);
  await page.keyboard.up('Control');
  await expect
    .poll(async () => Number(await canvas.getAttribute('data-zoom')))
    .toBeGreaterThan(fitZoom);
  await page.keyboard.press('Control+1');
  await expect(canvas).toHaveAttribute('data-zoom', '1.000');
  await page.keyboard.press('Control+0');
  await expect
    .poll(async () => Number(await canvas.getAttribute('data-zoom')))
    .toBeCloseTo(fitZoom, 2);
  // space + drag pans
  const pan0 = await canvas.getAttribute('data-pan');
  await page.keyboard.down(' ');
  await page.mouse.move(b.x + 300, b.y + 300);
  await page.mouse.down();
  await page.mouse.move(b.x + 380, b.y + 340, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up(' ');
  expect(await canvas.getAttribute('data-pan')).not.toBe(pan0);
  expect(errors).toEqual([]);
  await context.close();
});

test('Compose "Add to zine": the picker lists zines and puts the composition on a page', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const variants = (await api<{ texts: { id: string }[] }>(page, 'GET', '/v2/texts')).json.texts;
  const t = (
    await api<{ text: { variants: { id: string }[] } }>(page, 'GET', `/v2/texts/${variants[0]!.id}`)
  ).json.text;
  const vid = t.variants[0]!.id;
  const id = await newZine(page, { title: 'Destination' });
  await page.evaluate((v) => (window.location.hash = `#/zines?addVariant=${v}`), vid);
  await expect(page.getByTestId('add-to-zine')).toBeVisible();
  await page.getByRole('button', { name: /Destination/ }).click();
  await expect(page).toHaveURL(new RegExp(`#/zines/${id}`));
  await page.waitForSelector('[data-testid="studio-canvas"]');
  const z = await zine(page, id);
  const placed = z.pages[0].frames.find((f: J) => f.type === 'composition' && f.variant_id === vid);
  expect(placed).toBeTruthy();
  // placed frames are pinned to the version that was added, not left to follow the latest
  expect(typeof placed.revision).toBe('number');
  expect(errors).toEqual([]);
  await context.close();
});

test('menus open from the keyboard: Shift+F10 and the Menu key on a zine card, a page thumbnail and a selected frame', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const menu = page.getByRole('menu');
  // Opens the menu of the focused item from the keyboard, closes it, and checks focus went back to the item (Radix
  // restores it on a zero-delay timer after the menu unmounts, so wait for it rather than racing the next key).
  const viaKey = async (key: string, item: ReturnType<typeof page.locator>) => {
    await expect(item).toBeFocused();
    await page.keyboard.press(key);
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(item).toBeFocused();
  };
  // a zine card in the library
  const card = page.locator('.zcard').first();
  await card.focus();
  await viaKey('Shift+F10', card);
  await viaKey('ContextMenu', card);

  const id = await newZine(page, { title: 'Menus' });
  await setPages(page, id, [[text('a', { x: 0.1, y: 0.1, w: 0.8, h: 0.2 }, 'Hello')]]);
  await studio(page, id);
  // a page thumbnail
  const thumb = page.locator('.studio-strip__btn').first();
  await thumb.focus();
  await viaKey('Shift+F10', thumb);
  await viaKey('ContextMenu', thumb);
  // the selected frame, with nothing focused: its quick menu
  await clickFrame(page, 'a');
  await page.keyboard.press('Shift+F10');
  await expect(menu.getByRole('menuitem', { name: /Duplicate/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  expect(errors).toEqual([]);
  await context.close();
});

const composition = (id: string, box: J, variant: string, revision: number | null): J => {
  const { delta: _delta, ...rest } = text(id, box, '', { name: 'Composition' });
  void _delta;
  return {
    ...rest,
    type: 'composition',
    variant_id: variant,
    revision,
    page: 0,
    show_marks: false,
    show_title: false,
    replaced_words: false,
  };
};

test('pinned versions: a frame keeps its poem, says a newer one exists, updates (undoably), and prints the pinned text', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const texts = (await api<{ texts: { id: string }[] }>(page, 'GET', '/v2/texts')).json.texts;
  const detail = (
    await api<{ text: { variants: { id: string }[] } }>(page, 'GET', `/v2/texts/${texts[0]!.id}`)
  ).json.text;
  const vid = detail.variants[0]!.id;
  const v0 = (await api<{ variant: J }>(page, 'GET', `/v2/variants/${vid}`)).json.variant;
  const oldStart = String(v0.current_text).slice(0, 24);
  const edited = await api<{ variant: J }>(page, 'POST', `/v2/variants/${vid}/edit`, {
    expected_revision: v0.revision,
    char_start: 0,
    char_end: 3,
    replacement: 'Zzz',
  });
  expect(edited.status).toBe(200);
  const latest = edited.json.variant.revision as number;
  expect(latest).toBeGreaterThan(v0.revision);

  const id = await newZine(page, { title: 'Pinned' });
  await setPages(page, id, [
    [
      composition('old', { x: 0.1, y: 0.05, w: 0.8, h: 0.4 }, vid, v0.revision),
      composition('live', { x: 0.1, y: 0.5, w: 0.8, h: 0.4 }, vid, null),
    ],
  ]);
  await studio(page, id);
  const poem = (f: string) => frame(page, f).locator('.zf-poem');
  await expect(poem('old')).toContainText(oldStart);
  await expect(poem('live')).toContainText('Zzz');
  // nothing is written over the page: no "Newer version" label on the frame, in the studio or the thumbnails
  await expect(frame(page, 'old').getByTestId('newer-version')).toHaveCount(0);
  await expect(page.locator('.zf-newer')).toHaveCount(0);

  // the inspector says which version is shown; Match Compose in the toolbar is the one way to update it
  await clickFrame(page, 'old');
  const note = page.getByTestId('version-note');
  await expect(note).toContainText('Showing version from');
  await expect(page.getByTestId('match-compose')).toHaveAttribute('data-matched', 'false');
  await page.screenshot({ path: `${SHOTS}/studio-pinned-version-light.png` });
  await expect(note.getByRole('button')).toHaveCount(0);
  await page.getByTestId('match-compose').click();
  await expect(poem('old')).toContainText('Zzz');
  await expect(page.getByTestId('version-note')).toHaveCount(0);
  await expect(page.getByTestId('match-compose')).toHaveAttribute('data-matched', 'true');
  await saved(page);
  expect((await zine(page, id)).pages[0].frames.find((f: J) => f.id === 'old').revision).toBe(
    latest,
  );
  // one undo entry
  await page.keyboard.press('Control+z');
  await expect(poem('old')).toContainText(oldStart);
  await expect(page.getByTestId('match-compose')).toHaveAttribute('data-matched', 'false');
  await page.keyboard.press('Control+z'); // nothing left to undo: the frame stays pinned
  await expect(poem('old')).toContainText(oldStart);
  await saved(page);

  // a revision the engine does not have: a clear placeholder with a way out, never a blank frame
  const id2 = await newZine(page, { title: 'Pinned gone' });
  await setPages(page, id2, [[composition('gone', { x: 0.1, y: 0.1, w: 0.8, h: 0.4 }, vid, 999)]]);
  await studio(page, id2);
  await expect(frame(page, 'gone').getByTestId('version-missing')).toContainText(
    'This version is no longer available',
  );
  await frame(page, 'gone').getByRole('button', { name: 'Use latest version' }).click();
  await expect(frame(page, 'gone').locator('.zf-poem')).toContainText('Zzz');
  await saved(page);

  // print route: the same renderer, pinned text, no studio badge
  await setPages(page, id, [
    [composition('old', { x: 0.1, y: 0.05, w: 0.8, h: 0.4 }, vid, v0.revision)],
  ]);
  await page.evaluate((i) => (window.location.hash = `#/print/zine/${i}`), id);
  await page.waitForSelector('[data-testid="print-zine"] .zf-poem');
  await expect(page.locator('.print-page .zf-poem').first()).toContainText(oldStart);
  await expect(page.locator('.zf-newer')).toHaveCount(0);
  expect(errors).toEqual([]);
  await context.close();
});

test('paragraph spacing and first-line indent reach a composition frame, in the studio and in the print route', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const texts = (await api<{ texts: { id: string }[] }>(page, 'GET', '/v2/texts')).json.texts;
  const detail = (
    await api<{ text: { variants: { id: string }[] } }>(page, 'GET', `/v2/texts/${texts[0]!.id}`)
  ).json.text;
  const vid = detail.variants[0]!.id;
  const id = await newZine(page, { title: 'Paragraph text' });
  const c = composition('p', { x: 0.1, y: 0.05, w: 0.8, h: 0.8 }, vid, null);
  await setPages(page, id, [
    [
      {
        ...c,
        block: { ...(c.block as J), effects: { text: { paragraphSpacing: 1.2, indent: 1.5 } } },
      },
    ],
  ]);
  const measure = (root: string) =>
    page.evaluate((r) => {
      const paras = Array.from(
        document.querySelectorAll(`${r} .zf-poem .fx-para`),
      ) as HTMLElement[];
      const cs = paras.map((p) => getComputedStyle(p));
      const fs = parseFloat(cs[0]!.fontSize);
      return {
        n: paras.length,
        gap: parseFloat(cs[0]!.marginBottom) / fs,
        indent: parseFloat(cs[0]!.textIndent) / fs,
      };
    }, root);
  await studio(page, id);
  await expect(frame(page, 'p').locator('.zf-poem .fx-para').first()).toBeVisible();
  const onScreen = await measure('.studio-page.is-active [data-frame-id="p"]');
  expect(onScreen.n).toBeGreaterThan(1);
  expect(onScreen.gap).toBeCloseTo(1.2, 1);
  expect(onScreen.indent).toBeCloseTo(1.5, 1);
  await page.evaluate((i) => (window.location.hash = `#/print/zine/${i}`), id);
  await page.waitForSelector('[data-testid="print-zine"] .zf-poem .fx-para');
  const printed = await measure('.print-page');
  expect(printed.n).toBe(onScreen.n);
  expect(printed.gap).toBeCloseTo(1.2, 1);
  expect(printed.indent).toBeCloseTo(1.5, 1);
  expect(errors).toEqual([]);
  await context.close();
});

test('library: covers never overlap text in grid or list view, at three sizes in both themes', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  await page.waitForSelector('.zcover');
  const overlaps = () =>
    page.evaluate(() => {
      const rect = (e: Element) => e.getBoundingClientRect();
      const covers = Array.from(document.querySelectorAll('.zcover, .zcover img')).filter(
        (e) => rect(e).width > 0,
      );
      const texts = Array.from(
        document.querySelectorAll(
          '.zcard__title, .zcard__meta, .zcard__time, .sp-row__title, .sp-row__subtitle, .sp-badge',
        ),
      ).filter((e) => rect(e).width > 0);
      const bad: string[] = [];
      for (const t of texts) {
        const a = rect(t);
        for (const c of covers) {
          const b = rect(c);
          const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (w > 1 && h > 1) bad.push(`${(t.textContent ?? '').slice(0, 24)} under a cover`);
        }
        const vw = window.innerWidth;
        if (a.right > vw + 1 || a.left < -1)
          bad.push(`${(t.textContent ?? '').slice(0, 24)} leaves the viewport`);
      }
      return bad;
    });
  for (const view of ['Grid', 'List']) {
    await page.getByRole('radio', { name: view }).click();
    await page.waitForTimeout(500);
    for (const theme of ['light', 'night'] as const) {
      await useTheme(page, theme);
      for (const vp of [
        { width: 1180, height: 760 },
        { width: 1920, height: 1080 },
        { width: 2560, height: 1440 },
      ]) {
        await page.setViewportSize(vp);
        await page.waitForTimeout(400);
        expect(await overlaps(), `${view} ${theme} ${vp.width}x${vp.height}`).toEqual([]);
        expect(
          await overlapReport(page, '.lib-screen'),
          `${view} ${theme} ${vp.width}x${vp.height}`,
        ).toEqual([]);
      }
    }
  }
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.getByRole('radio', { name: 'Grid' }).click();
  await page.waitForTimeout(800);
  await useTheme(page, 'light');
  await page.screenshot({ path: `${SHOTS}/library-light.png` });
  await useTheme(page, 'night');
  await page.screenshot({ path: `${SHOTS}/library-night.png` });
  await useTheme(page, 'light');
  await page.getByRole('radio', { name: 'List' }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/library-list-light.png` });
  expect(errors).toEqual([]);
  await context.close();
});
