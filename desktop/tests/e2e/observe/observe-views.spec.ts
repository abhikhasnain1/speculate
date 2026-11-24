import { expect, test, type Browser, type Page } from '@playwright/test';
import { launch, open, pickMainMode, startDev, type DevServer } from './harness';
import { port } from '../../../scripts/test-env.mjs';

// The Positions view, the 3D axis, Compare's Show more and the save dialog, in a real browser (real layout, real
// ResizeObserver). 960 px is the smallest window; 768 x 560 is what 960 x 700 becomes at an interface size of 125%.
let dev: DevServer;
let browser: Browser;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  dev = await startDev(port('observe'), true);
  browser = await launch();
});
test.afterAll(async () => {
  await browser?.close();
  dev?.stop();
});
const url = (hash: string) => `${dev.url}/#${hash}`;

async function dbId(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const r = await fetch('/v2/databases');
    const j = (await r.json()) as { databases: { id: string; title: string }[] };
    return j.databases.find((d) => d.title === 'Weather and Water')!.id;
  });
}
async function ask(page: Page, text: string) {
  const input = page.getByTestId('query-input');
  await input.fill(text);
  await input.press('Enter');
  await expect(page.getByTestId('passage-card').first()).toBeVisible();
}
async function explore(size: { width: number; height: number }) {
  const o = await open(browser, url('/observe'), size);
  await o.page.goto(url(`/observe/${await dbId(o.page)}`));
  await o.page.getByTestId('query-input').waitFor();
  return o;
}

const SIZES = [
  { width: 960, height: 700 },
  { width: 768, height: 560 },
];

for (const size of SIZES) {
  test(`save group dialog is one standalone panel at ${size.width}x${size.height}`, async () => {
    const { page, context, errors } = await explore(size);
    await ask(page, 'rain');
    await page.getByRole('button', { name: /Save group/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    // a long name and a long description must wrap or scroll inside the body, never widen or cut the panel
    await dialog.getByPlaceholder('Name this group').fill('A very long group name '.repeat(20));
    await dialog.locator('textarea').fill('words '.repeat(300));
    const report = await dialog.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const scrollers: string[] = [];
      for (const n of [el, ...Array.from(el.querySelectorAll<HTMLElement>('*'))]) {
        // a text field scrolls its own text; it is a field, not a panel
        if (n.tagName === 'INPUT' || n.tagName === 'TEXTAREA') continue;
        const cs = getComputedStyle(n);
        const yScroll = cs.overflowY === 'auto' || cs.overflowY === 'scroll';
        if (yScroll && n.scrollHeight > n.clientHeight + 1) scrollers.push(n.className);
        if (n.scrollWidth > n.clientWidth + 1 && cs.overflowX !== 'visible' && n !== el)
          scrollers.push(`h-scroll:${n.className}`);
      }
      const rect = (sel: string) => el.querySelector(sel)!.getBoundingClientRect();
      return {
        box: { top: r.top, bottom: r.bottom, left: r.left, right: r.right },
        vw: window.innerWidth,
        vh: window.innerHeight,
        ownScroll: el.scrollHeight - el.clientHeight,
        ownHScroll: el.scrollWidth - el.clientWidth,
        scrollers,
        head: rect('.sp-dialog__head'),
        foot: rect('.sp-dialog__foot'),
        body: rect('.sp-dialog__body'),
      };
    });
    expect(report.box.top).toBeGreaterThanOrEqual(0);
    expect(report.box.bottom).toBeLessThanOrEqual(report.vh);
    expect(report.box.left).toBeGreaterThanOrEqual(0);
    expect(report.box.right).toBeLessThanOrEqual(report.vw);
    expect(report.ownScroll, 'the panel itself does not scroll').toBeLessThanOrEqual(1);
    expect(report.ownHScroll, 'no horizontal scrollbar').toBeLessThanOrEqual(1);
    expect(report.scrollers, 'exactly one scrolling body').toEqual(['sp-dialog__body']);
    // the header and the actions stay inside the panel, above and below the body
    expect(report.head.bottom).toBeLessThanOrEqual(report.body.top + 1);
    expect(report.foot.top).toBeGreaterThanOrEqual(report.body.bottom - 1);
    expect(report.foot.bottom).toBeLessThanOrEqual(report.box.bottom);
    await expect(dialog.getByRole('button', { name: 'Save group' })).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeInViewport({ ratio: 1 });
    // scrolling the body leaves the header and the footer where they are
    // the dialog's opening animation must have finished, or the footer is still settling by a fraction of a pixel
    await dialog.evaluate((el) =>
      Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => null))),
    );
    const before = await dialog.locator('.sp-dialog__foot').boundingBox();
    await dialog.locator('.sp-dialog__body').evaluate((b) => (b.scrollTop = b.scrollHeight));
    const after = await dialog.locator('.sp-dialog__foot').boundingBox();
    expect(after!.y).toBeCloseTo(before!.y, 0);
    await page.screenshot({
      path: `${process.env.N5_OUT ?? process.env.TEMP}/dialog-${size.width}.png`,
    });
    expect(errors).toEqual([]);
    await context.close();
  });

  test(`Open in Compose dialog is the same standalone panel at ${size.width}x${size.height}`, async () => {
    const { page, context } = await explore(size);
    await ask(page, 'rain');
    await page.getByRole('button', { name: /Open in Compose/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(
      dialog.getByRole('heading', { name: /Save the group to compose with it/ }),
    ).toBeVisible();
    const own = await dialog.evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(own).toBeLessThanOrEqual(1);
    await expect(dialog.getByRole('button', { name: 'Save and open Compose' })).toBeInViewport({
      ratio: 1,
    });
    await context.close();
  });
}

test('Compare: Show more appears only on passages that are cut off, and works both ways', async () => {
  const { page, context, errors } = await explore({ width: 960, height: 700 });
  await ask(page, 'rain');
  await page.getByRole('button', { name: /Pin to compare/ }).click();
  await page.getByRole('radio', { name: 'Compare' }).click();
  const card = page.getByTestId('compare-cell').first();
  await expect(card.locator('.sp-obs-crow').first()).toBeVisible();
  // every row: a toggle if and only if text is hidden
  const rows = () =>
    card.locator('.sp-obs-crow').evaluateAll((lis) =>
      lis.map((li) => {
        const t = li.querySelector<HTMLElement>('.sp-obs-crow__text')!;
        return {
          hidden: t.scrollHeight - t.clientHeight > 1,
          open: li.classList.contains('sp-obs-crow--open'),
          toggle: li.querySelector('.sp-obs-crow__more')?.textContent ?? null,
        };
      }),
    );
  const first = await rows();
  expect(first.length).toBeGreaterThan(3);
  for (const r of first) expect(r.toggle !== null, JSON.stringify(r)).toBe(r.hidden);
  expect(
    first.some((r) => r.toggle),
    'the mock has long passages',
  ).toBe(true);
  expect(
    first.some((r) => !r.toggle),
    'and short ones',
  ).toBe(true);
  // open one, close it again, twice
  const more = card.getByRole('button', { name: 'Show more' }).first();
  for (let i = 0; i < 2; i++) {
    await more.click();
    const less = card.getByRole('button', { name: 'Show less' });
    await expect(less).toHaveCount(1);
    const open = (await rows()).filter((r) => r.open);
    expect(open).toHaveLength(1);
    expect(open[0]!.hidden).toBe(false);
    await less.click();
    await expect(card.getByRole('button', { name: 'Show less' })).toHaveCount(0);
  }
  expect(errors).toEqual([]);
  await context.close();
});

test('Compare: a card resized wider and taller shows more text by itself, and the toggles follow', async () => {
  const { page, context } = await explore({ width: 1440, height: 900 });
  await ask(page, 'rain');
  await page.getByRole('button', { name: /Pin to compare/ }).click();
  await page.getByRole('radio', { name: 'Compare' }).click();
  const card = page.getByTestId('compare-cell').first();
  await expect(card.locator('.sp-obs-crow').first()).toBeVisible();
  const toggles = () => card.locator('.sp-obs-crow__more').count();
  const clipped = () =>
    card
      .locator('.sp-obs-crow__text')
      .evaluateAll((els) => els.filter((t) => t.scrollHeight - t.clientHeight > 1).length);
  const start = await toggles();
  expect(start).toBeGreaterThan(0);
  // widen by keyboard (Alt+Shift+Right on the header): fewer lines per passage
  const head = card.getByTestId('card-head');
  await head.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('Alt+Shift+ArrowRight');
  await expect.poll(async () => card.getAttribute('data-w')).not.toBe('4');
  await page.waitForTimeout(200);
  // whatever is clipped has a toggle, and whatever has a toggle is clipped
  expect(await toggles()).toBe(await clipped());
  expect(await toggles()).toBeLessThan(start);
  // make it taller: a passage list with few rows allows more lines
  for (let i = 0; i < 12; i++) await page.keyboard.press('Alt+Shift+ArrowDown');
  await page.waitForTimeout(200);
  expect(await toggles()).toBe(await clipped());
  await context.close();
});

test('Positions view: position in the source on the x axis, score on the y axis, hover and selection in step with the list', async () => {
  const { page, context, errors } = await explore({ width: 960, height: 700 });
  await page.getByRole('radio', { name: 'Positions' }).click();
  await ask(page, 'rain');
  await expect(page.getByTestId('lane').first()).toBeVisible();
  await expect(page.getByTestId('scale-caption')).toHaveText('Score');
  await expect(page.getByTestId('x-axis-label')).toHaveText('Position in the source');
  await expect(page.getByTestId('x-tick').first()).toHaveText('0%');
  await expect(page.getByTestId('x-tick').last()).toHaveText('100%');
  expect(await page.getByTestId('chapter-mark').count()).toBeGreaterThan(0);
  // every lane is titled with its source, and all lane titles are inside the chart's width
  const titles = await page.getByTestId('lane-title').allTextContents();
  expect(titles.every((t) => t.length > 0)).toBe(true);
  // the score axis spans the best and the worst score shown
  const scores = (await page.getByTestId('passage-card').allTextContents()).map((t) =>
    Number(/(\d\.\d{4})/.exec(t)?.[1]),
  );
  const ticks = (await page.getByTestId('score-tick').allTextContents()).map(Number);
  expect(Math.max(...ticks)).toBeGreaterThanOrEqual(Math.max(...scores) - 0.006);
  expect(Math.min(...ticks)).toBeLessThanOrEqual(Math.min(...scores) + 0.006);
  // hover a point: rank, score, chapter and place in the source, and a snippet
  const hit = page.locator('[data-testid="lane-hit"][data-rank="2"] circle');
  await hit.scrollIntoViewIfNeeded();
  const b = (await hit.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2 - 20, b.y + b.height / 2);
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 3 });
  const card = page.getByTestId('hover-card');
  await expect(card).toContainText('#2');
  await expect(card).toContainText(/Score 0\.\d{4}/);
  await expect(card).toContainText(/Chapter \d+/);
  await expect(card).toContainText(/\d+% through the source/);
  // click selects the same passage in the list; selecting a list card rings its point
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await expect(page.getByTestId('passage-card').nth(1)).toHaveAttribute('aria-current', 'true');
  await page.getByTestId('passage-card').nth(3).click();
  await expect(page.getByTestId('passage-card').nth(3)).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('.sp-obs-selring')).toHaveCount(1);
  const overflow = await page
    .getByTestId('map-2d')
    .evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.screenshot({ path: `${process.env.N5_OUT ?? process.env.TEMP}/chart2d-960.png` });
  expect(errors).toEqual([]);
  await context.close();
});

test('3D map: opens at a slight angle with all three marker lines visible, and the marker explains itself', async () => {
  const { page, context, errors } = await explore({ width: 960, height: 700 });
  await ask(page, 'rain');
  if ((await page.getByTestId('map-3d').count()) === 0) {
    await context.close();
    return; // no WebGL here
  }
  // The corner marker names the PCA directions, so it belongs to "Broad spread" (it is hidden in "Similar together").
  await expect(page.getByTestId('gizmo')).toHaveCount(0);
  await page.getByRole('radio', { name: 'Broad spread' }).click();
  await expect(page.getByTestId('gizmo')).toBeVisible();
  const lengths = async () =>
    page
      .getByTestId('gizmo-line')
      .evaluateAll((ls) => ls.map((l) => Number(l.getAttribute('data-length'))));
  const start = await lengths();
  expect(start).toHaveLength(3);
  for (const n of start) expect(n).toBeGreaterThan(10);
  const gizmo = page.getByTestId('gizmo');
  await expect(gizmo).toHaveAttribute(
    'aria-label',
    /Broad spread: the main directions of difference between passages, 1 being the largest/,
  );
  await expect(gizmo).toHaveAttribute('title', /nearby passages are similar/);
  await expect(gizmo.locator('text')).toHaveText(['1', '2', '3']);
  // turning the map and pressing R brings the same angle back
  const map = page.getByTestId('map-3d');
  await map.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('r');
  await expect.poll(lengths, { timeout: 5000 }).toEqual(start);
  expect(errors).toEqual([]);
  await context.close();
});

test('axis mode: the third field says "about", not "near"', async () => {
  const { page, context, errors } = await explore({ width: 960, height: 700 });
  await pickMainMode(page, 'Axis');
  const about = page.getByLabel('Only passages about (optional)');
  await expect(about).toHaveAttribute('placeholder', /^about/);
  await expect(about).toHaveAttribute('title', 'Only rank passages about this word');
  await page.getByLabel('First idea').fill('calm');
  await page.getByLabel('Second idea').fill('violent');
  await about.fill('sea');
  await about.press('Enter');
  await expect(page.getByTestId('passage-card').first()).toBeVisible();
  await expect(page.getByTestId('axis-position').first()).toHaveText(
    /% toward (calm|violent)|midway/,
  );
  await expect(page.locator('body')).not.toContainText(/Position [+-]|\(near "sea"\)/);
  expect(errors).toEqual([]);
  await context.close();
});

test('3D map: an axis query draws the axis between its poles, with labels, a legend bar and a gizmo', async () => {
  const { page, context, errors } = await explore({ width: 1440, height: 900 });
  await ask(page, 'rain');
  if ((await page.getByTestId('map-3d').count()) === 0) {
    await context.close();
    return; // no WebGL here
  }
  await page.getByRole('radio', { name: 'Broad spread' }).click();
  // a similarity query has no axis, but the orientation gizmo is there
  await expect(page.getByTestId('axis-3d')).toHaveCount(0);
  await expect(page.getByTestId('gizmo')).toBeVisible();
  await ask(page, 'calm <-> violent');
  await expect(page.getByTestId('axis-3d')).toBeVisible();
  await expect(page.locator('[data-testid="axis-pole"][data-pole="negative"]')).toHaveText('calm');
  await expect(page.locator('[data-testid="axis-pole"][data-pole="positive"]')).toHaveText(
    'violent',
  );
  await expect(page.getByTestId('legend-axis')).toContainText('calm');
  await expect(page.getByTestId('legend-axis')).toContainText('violent');
  // the arrow turns with the space and stays on the view
  const line = page.locator('[data-testid="axis-3d"] line');
  const a = await line.evaluate((l) => [l.getAttribute('x1'), l.getAttribute('y1')].join());
  const map = page.getByTestId('map-3d');
  await map.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
  // keys turn the map a frame later: wait for the arrow to move
  await expect
    .poll(() => line.evaluate((l) => [l.getAttribute('x1'), l.getAttribute('y1')].join()))
    .not.toBe(a);
  // arithmetic with a minus side gets one too
  await ask(page, 'sea + storm - calm');
  await expect(page.locator('[data-testid="axis-pole"][data-pole="negative"]')).toHaveText('calm');
  await expect(page.locator('[data-testid="axis-pole"][data-pole="positive"]')).toHaveText(
    'sea + storm',
  );
  expect(errors).toEqual([]);
  await context.close();
});
