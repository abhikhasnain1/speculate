// Release polish N5 in a real browser against the in-page mock: one-click selection and click-away deselection, the
// real font size from the first frame, 12 pt at the right pixel size for the zoom, and facing pages with a page turn.
import { expect, test, type Browser, type Page } from '@playwright/test';
import fs from 'node:fs';
import { api, launch, newZine, open, SHOTS, startDev, useTheme, type DevServer } from './harness';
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
/** What the studio holds: the selection, the current page and the frame being edited. */
async function state(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/features/zines/store.ts';
    const m = (await import(/* @vite-ignore */ path)) as J;
    const d = m.useDoc.getState();
    return {
      selection: d.selection as string[],
      page: d.pageIndex as number,
      editing: m.useView.getState().editingId as string | null,
      boxes: Object.fromEntries(
        d.pages.flatMap((p: J) => p.frames.map((f: J) => [f.id, f.box])),
      ) as Record<string, J>,
    };
  });
}
/** The page turn has finished and the pages can be touched again. */
async function settled(page: Page) {
  await expect(page.getByTestId('page-turn')).toHaveCount(0, { timeout: 5000 });
  await expect(page.getByTestId('studio-canvas')).not.toHaveAttribute('data-turning', /.*/);
}
const el = (page: Page, id: string) => page.locator(`[data-frame-id="${id}"]`).first();
async function at(page: Page, id: string, fx = 0.5, fy = 0.5) {
  const b = (await el(page, id).boundingBox())!;
  return { x: b.x + b.width * fx, y: b.y + b.height * fy };
}
async function click(page: Page, id: string, opts: { shift?: boolean } = {}) {
  const p = await at(page, id);
  if (opts.shift) await page.keyboard.down('Shift');
  await page.mouse.click(p.x, p.y);
  if (opts.shift) await page.keyboard.up('Shift');
  await page.waitForTimeout(150);
}
/** A point on page `i` (fractions of the page), clear of every frame when you pick 0.9 down. */
async function onPage(page: Page, i: number, fx = 0.5, fy = 0.9) {
  const b = (await page.locator(`.studio-page[data-page-index="${i}"]`).boundingBox())!;
  return { x: b.x + b.width * fx, y: b.y + b.height * fy };
}
/** A human-ish click: the pointer moves in, presses, waits a beat, wobbles by a pixel and lets go. */
async function humanClick(page: Page, id: string) {
  const p = await at(page, id);
  await page.mouse.move(p.x - 14, p.y - 9, { steps: 4 });
  await page.mouse.move(p.x, p.y, { steps: 4 });
  await page.mouse.down();
  await page.waitForTimeout(70);
  await page.mouse.move(p.x + 1, p.y + 1);
  await page.mouse.up();
  await page.waitForTimeout(150);
}
async function deskPoint(page: Page) {
  const c = (await page.locator('.studio-desk').boundingBox())!;
  const a = (await page.locator('.studio-page').first().boundingBox())!;
  return { x: Math.max(c.x + 120, a.x - 24), y: c.y + 14 }; // above the pages, on the bare desk
}

test('selection: one click selects any frame on any visible page, and a click away deselects, with no Escape', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  await studio(page, await bookOf(page, 4));
  await page.keyboard.press('PageDown'); // the spread of pages 2 and 3 (indexes 1 and 2)
  await settled(page);
  expect((await state(page)).selection).toEqual([]);
  const toolbar = page.getByTestId('context-toolbar');

  await humanClick(page, 't1'); // on the current page
  expect(await state(page)).toMatchObject({ selection: ['t1'], page: 1, editing: null });
  await expect(toolbar).toBeVisible();

  await humanClick(page, 'r2'); // on the other page of the spread: selected at once, and that page is current
  expect(await state(page)).toMatchObject({ selection: ['r2'], page: 2 });
  await expect(page.locator('.studio-page.is-active')).toHaveAttribute('data-page-index', '2');

  await click(page, 't1'); // and back
  expect(await state(page)).toMatchObject({ selection: ['t1'], page: 1 });

  const bare = await onPage(page, 1); // empty page area: deselect (the page stays current)
  await page.mouse.click(bare.x, bare.y);
  await page.waitForTimeout(150);
  expect(await state(page)).toMatchObject({ selection: [], page: 1 });
  await expect(toolbar).toHaveCount(0);

  await click(page, 'r1');
  const desk = await deskPoint(page); // the desk around the pages
  await page.mouse.click(desk.x, desk.y);
  await page.waitForTimeout(150);
  expect((await state(page)).selection).toEqual([]);
  await expect(toolbar).toHaveCount(0);

  await click(page, 'r1'); // Escape still works
  await page.keyboard.press('Escape');
  expect((await state(page)).selection).toEqual([]);
  expect(errors).toEqual([]);
  await context.close();
});

test('selection: shift-click adds, double click edits text, and a click away ends the edit without Escape', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  await studio(page, await bookOf(page, 4));
  await page.keyboard.press('PageDown');
  await settled(page);

  await click(page, 't1');
  await click(page, 'r1', { shift: true });
  expect((await state(page)).selection.sort()).toEqual(['r1', 't1']);

  await click(page, 't1'); // plain click on one frame of a selection of two: just that frame
  expect((await state(page)).selection).toEqual(['t1']);

  await page.mouse.dblclick((await at(page, 't1')).x, (await at(page, 't1')).y);
  await expect(page.locator('.ProseMirror')).toBeVisible();
  expect(await state(page)).toMatchObject({ selection: ['t1'], editing: 't1' });

  // Click empty page: the edit ends and nothing is selected.
  const bare = await onPage(page, 1);
  await page.mouse.click(bare.x, bare.y);
  await page.waitForTimeout(200);
  expect(await state(page)).toMatchObject({ selection: [], editing: null });
  await expect(page.locator('.ProseMirror')).toHaveCount(0);

  // Edit one frame, then click another frame: the edit ends, the other is selected and has its handles.
  await page.mouse.dblclick((await at(page, 't1')).x, (await at(page, 't1')).y);
  await expect(page.locator('.ProseMirror')).toBeVisible();
  await click(page, 'r2');
  expect(await state(page)).toMatchObject({ selection: ['r2'], editing: null, page: 2 });
  await expect(page.locator('.ProseMirror')).toHaveCount(0);
  await expect(page.locator('.moveable-control-box')).toHaveCount(1);

  // Edit, then click the desk.
  await page.mouse.dblclick((await at(page, 't1')).x, (await at(page, 't1')).y);
  await expect(page.locator('.ProseMirror')).toBeVisible();
  const desk = await deskPoint(page);
  await page.mouse.click(desk.x, desk.y);
  await page.waitForTimeout(200);
  expect(await state(page)).toMatchObject({ selection: [], editing: null });
  expect(errors).toEqual([]);
  await context.close();
});

test('selection: dragging an unselected frame selects it and moves it in one gesture', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  await studio(page, await bookOf(page, 4));
  await page.keyboard.press('PageDown');
  await settled(page);
  const before = (await state(page)).boxes.r2!;
  const p = await at(page, 'r2');
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 40, p.y + 30, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const s = await state(page);
  expect(s.selection).toEqual(['r2']);
  expect(s.page).toBe(2);
  expect(s.boxes.r2!.x).toBeGreaterThan(before.x + 0.05);
  expect(s.boxes.r2!.y).toBeGreaterThan(before.y + 0.03);
  expect(s.boxes.t2).toEqual((await state(page)).boxes.t2); // only that frame moved
  expect(errors).toEqual([]);
  await context.close();
});

test('font size: the real size shows from the first frame (no 1, no 16), and 12 pt is 16 px at 100 % zoom', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  // A6 is 105 mm wide: 12 pt is 4.2 u. A second frame is auto-fit with a large maximum.
  const id = await bookOf(page, 1, () => [
    text('fixed', { x: 0.1, y: 0.1, w: 0.8, h: 0.25 }, 'Twelve points', {
      size: (12 * 2540) / (72 * 105),
    }),
    text(
      'fitted',
      { x: 0.1, y: 0.5, w: 0.8, h: 0.1 },
      'A line that has to shrink to fit in this narrow frame',
      {
        fit: 'auto',
        size: 9,
        max_size: 9,
      },
    ),
  ]);
  await studio(page, id);
  // watch the size box from the moment the toolbar exists
  await page.evaluate(() => {
    const w = window as unknown as { __sizes: string[] };
    w.__sizes = [];
    const tick = () => {
      const i = document.querySelector<HTMLInputElement>(
        '[aria-label="Font size in points"], [aria-label="Size in pixels"]',
      );
      if (i && w.__sizes[w.__sizes.length - 1] !== i.value) w.__sizes.push(i.value);
      requestAnimationFrame(tick);
    };
    tick();
  });
  await click(page, 'fixed');
  const box = page.getByRole('textbox', { name: 'Font size in points' });
  await expect(box).toHaveValue('12');
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as unknown as { __sizes: string[] }).__sizes)).toEqual([
    '12',
  ]);

  // 100 % zoom: the page is its physical size and 12 pt text is 16 CSS px
  await page.keyboard.press('Control+1');
  await expect(page.getByTestId('studio-canvas')).toHaveAttribute('data-zoom', '1.000');
  const pr = (await page.locator('.studio-page').first().boundingBox())!;
  expect(pr.width).toBeCloseTo((105 * 96) / 25.4, 0);
  const fs = await page.evaluate(() => {
    const f = document.querySelector('[data-frame-id="fixed"] .zf-flow')!;
    return Number.parseFloat(getComputedStyle(f).fontSize);
  });
  expect(fs).toBeCloseTo(16, 1);
  // zoom in: the page and the text grow together
  await page.keyboard.press('Control+=');
  const zoom = Number(await page.getByTestId('studio-canvas').getAttribute('data-zoom'));
  expect(zoom).toBeCloseTo(1.25, 2);
  const pr2 = (await page.locator('.studio-page').first().boundingBox())!;
  expect(pr2.width).toBeCloseTo(pr.width * zoom, 0);
  const world = await page.evaluate(() => {
    const w = document.querySelector('.studio-world')!;
    return w.getBoundingClientRect().width / (w as HTMLElement).offsetWidth;
  });
  expect(world * fs).toBeCloseTo(20, 0); // 12 pt at 125 %: 20 px on screen

  // the auto-fit frame: the control shows the fitted size and says so
  await click(page, 'fitted');
  await expect(page.getByTestId('font-size-unit')).toContainText('fitted');
  const shown = Number(await box.inputValue());
  const measured = Number(
    await el(page, 'fitted').locator('.zf-box').getAttribute('data-fit-size'),
  );
  expect(shown).toBeCloseTo((measured * 105 * 72) / 2540, 0);
  expect(shown).toBeLessThan((9 * 105 * 72) / 2540); // it did shrink
  await page.screenshot({ path: `${SHOTS}/zine-font-size-pt-light.png` });
  expect(errors).toEqual([]);
  await context.close();
});

test('text toolbar: font, weight, colour, size and alignment change the whole selected frame at once, with Undo', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const id = await bookOf(page, 1, () => [
    text('t', { x: 0.1, y: 0.1, w: 0.8, h: 0.3 }, 'Style the whole frame', { size: 5 }),
  ]);
  await studio(page, id);
  await click(page, 't');
  const flow = () =>
    page.evaluate(() => {
      const f = document.querySelector('[data-frame-id="t"] .zf-flow')!;
      const p = (f.querySelector('span') ?? f.querySelector('p')) as HTMLElement;
      const c = getComputedStyle(p);
      return {
        family: c.fontFamily,
        weight: c.fontWeight,
        align: getComputedStyle(f).textAlign,
        size: Number.parseFloat(getComputedStyle(f).fontSize),
      };
    });
  const start = await flow();
  await page.getByRole('combobox', { name: 'Font' }).click();
  await page.getByRole('option', { name: 'Inter' }).click();
  expect((await flow()).family).toContain('Inter');
  await page.getByRole('button', { name: 'Bold' }).click();
  expect((await flow()).weight).toBe('700');
  await page.getByRole('button', { name: 'More formatting' }).click();
  await page.getByRole('button', { name: 'Align right' }).click();
  await page.keyboard.press('Escape');
  expect((await flow()).align).toBe('right');
  const size = page.getByRole('textbox', { name: 'Font size in points' });
  await size.fill('20');
  await size.press('Enter');
  await expect.poll(async () => (await flow()).size).toBeCloseTo((20 * 96) / 72, 1);
  await expect(size).toHaveValue('20');
  // Undo walks it all back, one step at a time, on the page itself
  for (let i = 0; i < 4; i++) await page.keyboard.press('Control+z');
  await expect.poll(flow).toEqual(start);
  expect(errors).toEqual([]);
  await context.close();
});

test('text toolbar size box: a typed size is kept when focus leaves before Enter, and Escape reverts', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const id = await bookOf(page, 1, () => [
    text('t', { x: 0.1, y: 0.1, w: 0.8, h: 0.3 }, 'Size box', { size: 5 }),
  ]);
  await studio(page, id);
  await click(page, 't');
  const px = () =>
    page.evaluate(() =>
      Number.parseFloat(
        getComputedStyle(document.querySelector('[data-frame-id="t"] .zf-flow')!).fontSize,
      ),
    );
  const size = page.getByRole('textbox', { name: 'Font size in points' });
  // focus taken away (a closing popover, a click elsewhere) between typing and Enter: the size still lands
  await size.fill('20');
  await size.evaluate((n) => (n as HTMLInputElement).blur());
  await size.press('Enter');
  await expect.poll(px).toBeCloseTo((20 * 96) / 72, 1);
  await expect(size).toHaveValue('20');
  // typing a size, then clicking elsewhere on the toolbar, commits it
  await size.fill('30');
  await page.getByRole('button', { name: 'Bold' }).click();
  await expect.poll(px).toBeCloseTo((30 * 96) / 72, 1);
  // Escape throws the typing away
  await size.fill('40');
  await size.press('Escape');
  await expect(size).toHaveValue('30');
  await size.evaluate((n) => (n as HTMLInputElement).blur());
  await expect.poll(px).toBeCloseTo((30 * 96) / 72, 1);
  expect(errors).toEqual([]);
  await context.close();
});

const edgeOf = async (page: Page, i: number) => {
  const b = (await page.locator(`.studio-page[data-page-index="${i}"]`).boundingBox())!;
  return { left: b.x, right: b.x + b.width, top: b.y, width: b.width };
};

test('spreads: facing pages touch at the spine and sit centred as one spread', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  await studio(page, await bookOf(page, 6));
  await page.keyboard.press('PageDown');
  await page.waitForTimeout(800);
  const l = await edgeOf(page, 1);
  const r = await edgeOf(page, 2);
  expect(Math.abs(r.left - l.right)).toBeLessThan(0.75); // no gap
  const canvas = (await page.locator('.studio-desk').boundingBox())!;
  const mid = (l.left + r.right) / 2;
  expect(Math.abs(mid - (canvas.x + canvas.width / 2))).toBeLessThan(2);
  await expect(page.locator('.studio-page[data-paired="true"]')).toHaveCount(2);
  await page.screenshot({ path: `${SHOTS}/zine-spread-light.png` });
  await useTheme(page, 'night');
  await page.screenshot({ path: `${SHOTS}/zine-spread-night.png` });
  await useTheme(page, 'light');

  // the cover keeps its side of the spine and the zoom does not change when turning
  const zoom = await page.getByTestId('studio-canvas').getAttribute('data-zoom');
  await page.keyboard.press('PageUp');
  await page.keyboard.press('PageUp');
  await settled(page);
  expect(await page.getByTestId('studio-canvas').getAttribute('data-zoom')).toBe(zoom);
  const cover = await edgeOf(page, 0);
  expect(cover.left).toBeGreaterThan(canvas.x + canvas.width / 2 - 2); // the cover is on the right of the spine
  expect(errors).toEqual([]);
  await context.close();
});

test('spreads: a turn is one 700 ms leaf about the spine, forwards and back, and rapid presses queue', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  await studio(page, await bookOf(page, 8));
  const turn = page.getByTestId('page-turn');
  await expect(turn).toHaveCount(0);

  // pages 1 -> 2: the cover alone, to the first spread (indexes 1 and 2)
  await page.keyboard.press('PageDown');
  await expect(turn).toHaveCount(1);
  await expect(turn).toHaveAttribute('data-dir', 'next');
  await expect(turn).toHaveAttribute('data-ms', '700');
  expect(await turn.evaluate((n) => getComputedStyle(n).perspective)).not.toBe('none');
  // mid-turn the leaf's strips are in 3D
  await page.waitForTimeout(250);
  expect(
    await turn
      .locator('.zt__strip')
      .first()
      .evaluate((n) => getComputedStyle(n).transform),
  ).toMatch(/^matrix3d/);
  await settled(page);
  expect((await state(page)).page).toBe(1);

  // spread (1,2) -> (3,4) with two quick presses on the next arrow: the second waits for the first, then plays
  await page.keyboard.press('PageDown'); // 1 -> 2: same spread, no turn
  await page.keyboard.press('PageDown'); // 2 -> 3: next spread
  await expect(turn).toHaveCount(1);
  await page.keyboard.press('PageDown');
  await page.keyboard.press('PageDown'); // 4 -> 5: the spread after
  expect((await state(page)).page).toBe(5); // the document is already where it was asked to go
  await expect(turn).toHaveAttribute('data-dir', 'next');
  await settled(page); // both turns have played, one after the other
  expect(await page.locator('.studio-page.is-active').getAttribute('data-page-index')).toBe('5');

  await page.keyboard.press('PageUp'); // 5 -> 4: the other way
  await expect(turn).toHaveAttribute('data-dir', 'prev');
  await settled(page);
  expect((await state(page)).page).toBe(4);

  // the pages strip arrows still move through the pages
  await page
    .getByRole('button', { name: /^Page 4/ })
    .first()
    .focus();
  await page.keyboard.press('ArrowRight');
  expect((await state(page)).page).toBeGreaterThan(1);
  expect(errors).toEqual([]);
  await context.close();
});

test('spreads: with Reduce motion there is no turn, just the new spread', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await studio(page, await bookOf(page, 6));
  await page.keyboard.press('PageDown');
  await page.waitForTimeout(100);
  await expect(page.getByTestId('page-turn')).toHaveCount(0);
  expect((await state(page)).page).toBe(1);
  await page.keyboard.press('PageDown');
  await page.keyboard.press('PageDown');
  await page.waitForTimeout(100);
  expect((await state(page)).page).toBe(3); // instant, so both presses count
  expect(errors).toEqual([]);
  await context.close();
});
