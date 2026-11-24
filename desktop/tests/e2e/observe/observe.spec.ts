import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import path from 'node:path';
import { launch, open, overlapReport, startDev, useTheme, type DevServer } from './harness';
import { port, shotsDir } from '../../../scripts/test-env.mjs';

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

async function dbId(page: Page, title = 'Weather and Water'): Promise<string> {
  return page.evaluate(async (t) => {
    const r = await fetch('/v2/databases');
    const j = (await r.json()) as { databases: { id: string; title: string }[] };
    return j.databases.find((d) => d.title === t)!.id;
  }, title);
}

async function ask(page: Page, text: string) {
  const input = page.getByTestId('query-input');
  await input.fill(text);
  await input.press('Enter');
  await expect(page.getByTestId('passage-card').first()).toBeVisible();
}

interface CanvasStats {
  /** Pixels with any alpha. */
  any: number;
  /** Clearly opaque pixels (alpha above one half): points, never the faint connecting lines. */
  opaque: number;
  /** A hash of the drawn image, to see that it changed. */
  hash: number;
}

/** Reads the 3D canvas back into a 2D one and counts its pixels. */
async function canvasStats(page: Page): Promise<CanvasStats> {
  return page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="map-3d"] canvas')!;
    const t = document.createElement('canvas');
    t.width = c.width;
    t.height = c.height;
    const ctx = t.getContext('2d')!;
    ctx.drawImage(c, 0, 0);
    const d = ctx.getImageData(0, 0, t.width, t.height).data;
    let any = 0,
      opaque = 0,
      hash = 0;
    for (let i = 3; i < d.length; i += 4) {
      if (d[i]! > 0) any++;
      if (d[i]! > 127) opaque++;
      hash = (hash * 31 + d[i]! + d[i - 1]! * 3) | 0;
    }
    return { any, opaque, hash };
  });
}

/** Alpha (0..255) of the 3D canvas at a page position. */
async function alphaAt(page: Page, x: number, y: number): Promise<number> {
  return page.evaluate(
    ([px, py]) => {
      const c = document.querySelector<HTMLCanvasElement>('[data-testid="map-3d"] canvas')!;
      const r = c.getBoundingClientRect();
      const t = document.createElement('canvas');
      t.width = c.width;
      t.height = c.height;
      const ctx = t.getContext('2d')!;
      ctx.drawImage(c, 0, 0);
      const sx = Math.round(((px! - r.left) / r.width) * c.width);
      const sy = Math.round(((py! - r.top) / r.height) * c.height);
      return ctx.getImageData(sx, sy, 1, 1).data[3]!;
    },
    [x, y],
  );
}

async function drag(page: Page, dx: number, dy: number) {
  const box = (await page.getByTestId('map-3d').boundingBox())!;
  const x = box.x + box.width * 0.5;
  const y = box.y + box.height * 0.8;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(200);
}

async function webgl(page: Page): Promise<boolean> {
  return (await page.getByTestId('map-3d').count()) > 0;
}

test('chooser lists databases only, links recent groups, and one click opens a database', async () => {
  const { page, context, errors } = await open(browser, url('/observe'));
  await expect(page.getByRole('heading', { name: 'Observe', level: 1 })).toBeVisible();
  await expect(page.locator('.sp-row__title', { hasText: 'Weather and Water' })).toBeVisible();
  await expect(page.getByText(/Saved group/)).toHaveCount(0);
  await expect(
    page.getByTestId('recent-groups').getByRole('link', { name: /All groups/ }),
  ).toBeVisible();
  await page.locator('.sp-row__title', { hasText: 'Weather and Water' }).first().click();
  await expect(page.getByTestId('explorer')).toBeVisible();
  expect(page.url()).toMatch(/#\/observe\/edb_/);
  expect(errors).toEqual([]);
  await context.close();
});

test('3D map: renders (or says plainly why not), hovers, clicks to select, steps with the keyboard, resets', async () => {
  const { page, context, errors } = await open(browser, url('/observe'));
  const id = await dbId(page);
  await page.goto(url(`/observe/${id}`));
  await page.getByTestId('query-input').waitFor();
  await ask(page, 'rain');
  if (!(await webgl(page))) {
    // No WebGL in this browser: the message is shown, the 2D view still works.
    await expect(page.getByTestId('webgl-fallback')).toContainText('needs WebGL');
    await context.close();
    return;
  }
  const map = page.getByTestId('map-3d');
  await expect(map).toHaveAttribute('aria-roledescription', '3D map');
  await expect(map).toHaveAttribute('aria-label', /3D map of \d+ passages/);
  // The points themselves were drawn, not just the faint connecting lines
  await page.waitForTimeout(400);
  const first = await canvasStats(page);
  expect(first.any).toBeGreaterThan(50);
  expect(first.opaque).toBeGreaterThan(400);
  const markers = page.getByTestId('rank-marker');
  const byRank = (r: number) => page.locator(`[data-testid="rank-marker"][data-rank="${r}"]`);
  const best = byRank(1);
  await expect(markers).toHaveCount(10);
  // hover the best result: the card shows its source and score; click selects its card
  const box = (await best.locator('circle').boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(at.x - 30, at.y - 30);
  await page.mouse.move(at.x, at.y, { steps: 4 });
  await expect(page.getByTestId('hover-card')).toContainText('#1');
  await page.mouse.click(at.x, at.y);
  await expect(page.getByTestId('passage-card').first()).toHaveAttribute('aria-current', 'true');
  // the keyboard steps through results from the map as well as the list
  await map.focus();
  await page.keyboard.press(']');
  await expect(page.getByTestId('passage-card').nth(1)).toHaveAttribute('aria-current', 'true');
  // Dragging turns the whole space: the image changes, and each result marker stays on its drawn point
  const markerCentre = async (i: number) => {
    const b = (await byRank(i + 1)
      .locator('circle')
      .boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const still = await canvasStats(page);
  await drag(page, 140, 50);
  const moved = await canvasStats(page);
  expect(moved.hash).not.toBe(still.hash);
  expect(moved.opaque).toBeGreaterThan(400);
  for (let i = 0; i < 3; i++) {
    const c = await markerCentre(i);
    expect(await alphaAt(page, c.x, c.y), `marker ${i + 1} sits on a drawn point`).toBeGreaterThan(
      127,
    );
  }
  await page.getByRole('button', { name: 'Reset view' }).click();
  await page.waitForTimeout(700);
  // reset view
  const before = (await best.locator('circle').boundingBox())!;
  await map.focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(100);
  const turned = (await best.locator('circle').boundingBox())!;
  expect(Math.abs(turned.x - before.x) + Math.abs(turned.y - before.y)).toBeGreaterThan(1);
  await page.getByRole('button', { name: 'Reset view' }).click();
  await page.waitForTimeout(700);
  const after = (await best.locator('circle').boundingBox())!;
  expect(Math.abs(after.x - before.x)).toBeLessThan(2);
  expect(Math.abs(after.y - before.y)).toBeLessThan(2);
  expect(errors).toEqual([]);
  await context.close();
});

for (const theme of ['light', 'night'] as const) {
  test(`3D map before a query: the whole cloud is drawn and clearly visible (${theme})`, async () => {
    const { page, context } = await open(browser, url('/observe'), undefined, theme);
    await page.goto(url(`/observe/${await dbId(page)}`));
    await page.getByTestId('query-input').waitFor();
    if (!(await webgl(page))) {
      await context.close();
      return;
    }
    await page.waitForTimeout(600);
    const stats = await canvasStats(page);
    expect(stats.opaque).toBeGreaterThan(400);
    await context.close();
  });
}

test('colour by rank or source, with a legend that uses words', async () => {
  const { page, context } = await open(browser, url('/observe'));
  await page.goto(url(`/observe/${await dbId(page)}`));
  await ask(page, 'lantern');
  const legend = page.getByTestId('legend');
  await expect(legend).toContainText('1 best');
  await page.getByRole('combobox', { name: 'Colour by' }).click();
  await page.getByRole('option', { name: 'Colour: source', exact: true }).click();
  await expect(legend.locator('li').first()).toBeVisible();
  await expect(legend.locator('.sp-obs-legend__name').first()).not.toBeEmpty();
  await context.close();
});

test('Positions view: position in the source against score, one lane per source, sources without results hidden', async () => {
  const { page, context, errors } = await open(browser, url('/observe'));
  await page.goto(url(`/observe/${await dbId(page)}`));
  await page.getByRole('radio', { name: 'Positions' }).click();
  await ask(page, 'rain');
  await expect(page.getByTestId('map-2d')).toHaveAttribute(
    'aria-label',
    /Positions view: 10 results/,
  );
  const lanes = await page.getByTestId('lane').count();
  expect(lanes).toBeGreaterThan(0);
  // it explains itself: a title, a labelled scale and axis, source titles as lane labels, numbered pins
  await expect(page.getByText('Position in the source', { exact: true }).first()).toBeVisible();
  await expect(page.getByTestId('scale-caption')).toHaveText('Score');
  await expect(page.getByTestId('x-axis-label')).toHaveText('Position in the source');
  await expect(page.getByTestId('lane-title').first()).not.toBeEmpty();
  const pinRanks = await page.getByTestId('lane-hit').locator('text').allTextContents();
  expect(pinRanks.length).toBeGreaterThan(0);
  await page.getByRole('switch', { name: 'All passages' }).click();
  await expect(page.locator('.sp-obs-dots, .sp-obs-ticks')).toHaveCount(0);
  await page.getByRole('switch', { name: 'All passages' }).click();
  await page.getByRole('button', { name: 'How to move the view' }).click();
  await expect(page.getByTestId('view-hint')).toContainText('Ctrl and scroll');
  await page.keyboard.press('Escape');
  // labels are 14 px
  const size = await page
    .locator('.sp-obs-lane__title')
    .first()
    .evaluate((el) => getComputedStyle(el).fontSize);
  expect(size).toBe('14px');
  // hover card and click on a result
  const dot = page.getByTestId('lane-hit').first().locator('circle');
  await dot.scrollIntoViewIfNeeded();
  const b = (await dot.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await expect(page.getByTestId('hover-card')).toBeVisible();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await expect(page.locator('[data-testid="passage-card"][aria-current="true"]')).toHaveCount(1);
  // hide / show all sources
  const show = page.getByTestId('show-all-sources');
  if (await show.count()) {
    await show.click();
    expect(await page.getByTestId('lane').count()).toBeGreaterThan(lanes);
  }
  expect(errors).toEqual([]);
  await context.close();
});

test('passages: stepper changes the count, arrow keys move selection, actions only on hover or focus', async () => {
  const { page, context } = await open(browser, url('/observe'));
  await page.goto(url(`/observe/${await dbId(page)}`));
  await ask(page, 'rain');
  await page.getByRole('button', { name: 'More passages' }).click();
  await expect(page.getByTestId('result-count')).toHaveText('15 passages');
  const cards = page.getByTestId('passage-card');
  // the action icons fade in on hover, focus or selection (the card keeps its size: obs-ui.spec.ts measures it)
  const actions = cards.nth(3).getByTestId('card-actions');
  const opacity = () => actions.evaluate((el) => getComputedStyle(el).opacity);
  await page.mouse.move(2, 2);
  expect(await opacity()).toBe('0');
  await cards.nth(3).hover();
  await expect.poll(opacity).toBe('1');
  await cards.first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(cards.nth(1)).toBeFocused();
  await expect(cards.nth(1)).toHaveAttribute('aria-current', 'true');
  await page.keyboard.press('x');
  await expect(cards.nth(1)).toHaveClass(/excluded/);
  await context.close();
});

test('save group, then open it read-only; compare two queries and read the overlap', async () => {
  const { page, context, errors } = await open(browser, url('/observe'));
  await page.goto(url(`/observe/${await dbId(page)}`));
  await ask(page, 'harbour');
  await page.getByRole('button', { name: /Save group/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByPlaceholder('Name this group').fill('Harbour set');
  await dialog.getByRole('button', { name: 'Save group' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: /Pin to compare/ }).click();
  await ask(page, 'lantern');
  await page.getByRole('button', { name: /Pin to compare/ }).click();
  await page.getByRole('radio', { name: 'Compare' }).click();
  await expect(page.getByTestId('compare-cell')).toHaveCount(2);
  // overlap is off until asked for
  await expect(page.getByTestId('matrix')).toHaveCount(0);
  await page.getByRole('switch', { name: 'Show overlap' }).click();
  await page.getByRole('button', { name: 'Overlap table' }).click();
  await expect(page.getByTestId('matrix')).toBeVisible();
  await expect(page.getByTestId('overlap-summary')).toContainText(
    /Closest|All 2 cells|No two cells/,
  );
  await page.getByTestId('matrix-cell').first().hover();
  await expect(page.getByRole('tooltip')).toContainText('Jaccard');
  // add a third cell from the side panel
  await page
    .getByRole('dialog', { name: 'Overlap between cells' })
    .getByRole('button', { name: 'Close' })
    .click();
  await page.getByRole('button', { name: /^Add/ }).first().click();
  const d = page.getByRole('dialog', { name: 'Add to compare' });
  // the panel opens on "Current results"; this cell comes from a new query
  await d.getByRole('radio', { name: 'New query' }).click();
  await d.getByLabel('Query').fill('rain + storm');
  await d.getByRole('button', { name: 'Add cell' }).click();
  await expect(page.getByTestId('compare-cell')).toHaveCount(3);
  // the saved group opens read-only from the Groups page (the Observe start page lists databases only)
  await page.goto(url('/groups'));
  await page.locator('.sp-row__title', { hasText: 'Harbour set' }).first().dblclick();
  await expect(page.getByTestId('group-banner')).toContainText('read-only');
  await expect(page.getByTestId('query-input')).toHaveAttribute('readonly', '');
  expect(errors).toEqual([]);
  await context.close();
});

for (const theme of ['light', 'night'] as const) {
  test(`axe, overlap checks and screenshots (${theme})`, async () => {
    test.setTimeout(120_000);
    const SHOTS = shotsDir('observe');
    const sizes = [
      { width: 1180, height: 760 },
      { width: 1920, height: 1080 },
      { width: 2560, height: 1440 },
    ];
    const { page, context, errors } = await open(browser, url('/observe'), sizes[1]!, theme);
    await useTheme(page, theme);
    const id = await dbId(page);
    const states: { name: string; hash: string; prepare?: (p: Page) => Promise<void> }[] = [
      { name: 'chooser', hash: '/observe' },
      {
        name: 'explore-3d',
        hash: `/observe/${id}`,
        prepare: async (p) => {
          await ask(p, 'rain');
          await p.waitForTimeout(500);
        },
      },
      {
        name: 'explore-2d',
        hash: `/observe/${id}`,
        prepare: async (p) => {
          await p.getByRole('radio', { name: 'Positions' }).click();
          await ask(p, 'rain');
          await p.getByTestId('passage-card').nth(2).click();
        },
      },
      {
        name: 'compare',
        hash: `/observe/${id}?mode=compare`,
        prepare: async (p) => {
          // the board is remembered across reloads, so a later size only tops it up to three cells
          const have = await p.getByTestId('compare-cell').count();
          for (const q of ['rain', 'harbour', 'lantern'].slice(have)) {
            await p.getByRole('button', { name: /^Add/ }).first().click();
            const d = p.getByRole('dialog', { name: 'Add to compare' });
            await d.getByRole('radio', { name: 'New query' }).click();
            await d.getByLabel('Query').fill(q);
            await d.getByRole('button', { name: 'Add cell' }).click();
            await expect(d).toBeHidden();
          }
          await expect(p.getByTestId('compare-cell')).toHaveCount(3);
        },
      },
    ];
    for (const st of states) {
      for (const size of sizes) {
        await page.setViewportSize(size);
        await page.goto(url(st.hash));
        await page.reload();
        await useTheme(page, theme);
        if (st.name === 'chooser')
          await expect(
            page.locator('.sp-row__title', { hasText: 'Weather and Water' }),
          ).toBeVisible();
        else
          await page.getByTestId(st.hash.includes('compare') ? 'compare' : 'query-input').waitFor();
        await st.prepare?.(page);
        await page.waitForTimeout(250);
        const problems = await overlapReport(page);
        expect(problems, `${st.name} at ${size.width}x${size.height} (${theme})`).toEqual([]);
        if (size.width === 1920) {
          const res = await new AxeBuilder({ page }).include('.sp-screen').analyze();
          expect(
            res.violations.map((v) => `${v.id}: ${v.nodes[0]?.html.slice(0, 120)}`),
            `axe ${st.name} (${theme})`,
          ).toEqual([]);
          await page.screenshot({ path: path.join(SHOTS, `${st.name}-${theme}.png`) });
        }
      }
    }
    expect(errors).toEqual([]);
    await context.close();
  });
}

test('the explore action row stays on one line at 1100 and wider', async () => {
  const { page, context } = await open(browser, url('/observe'));
  for (const width of [1100, 1440]) {
    await page.setViewportSize({ width, height: 720 });
    await page.goto(url(`/observe/${await dbId(page)}`));
    await page.getByTestId('query-input').waitFor();
    const tops = await page
      .locator('.sp-obs-actions > *')
      .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(tops.length).toBe(4);
    expect(new Set(tops).size, `one row at ${width}`).toBe(1);
    const box = await page
      .locator('.sp-obs-actions')
      .evaluate((e) => e.scrollWidth <= e.clientWidth);
    expect(box).toBe(true);
    await expect(page.getByRole('button', { name: /Open in Compose/ })).toBeVisible();
  }
  await context.close();
});
