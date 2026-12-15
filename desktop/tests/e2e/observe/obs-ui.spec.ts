import { expect, test, type Browser, type Page } from '@playwright/test';
import { launch, open, overlapReport, pickMoreMode, startDev, type DevServer } from './harness';
import { port } from '../../../scripts/test-env.mjs';

// Observe in a real browser: cards that do not move when you hover them, Show context, names that are never cut off,
// the save icon, and getting back to earlier queries.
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

async function openDb(page: Page, title = 'Weather and Water') {
  const id = await page.evaluate(async (t) => {
    const r = await fetch('/v2/databases');
    const j = (await r.json()) as { databases: { id: string; title: string }[] };
    return j.databases.find((d) => d.title === t)!.id;
  }, title);
  await page.goto(url(`/observe/${id}`));
  await page.getByTestId('query-input').waitFor();
  return id;
}

async function ask(page: Page, text: string) {
  const input = page.getByTestId('query-input');
  await input.fill(text);
  await input.press('Enter');
  await expect(page.getByTestId('pills')).toContainText(`"${text}"`);
  await expect(page.getByTestId('passage-card').first()).toBeVisible();
}

test('a card never changes size or position when hovered, selected or focused; the icons only fade in', async () => {
  const { page, context } = await open(browser, url('/observe'), { width: 1440, height: 900 });
  await openDb(page);
  await ask(page, 'rain');
  const cards = page.getByTestId('passage-card');
  const metrics = async (i: number) =>
    cards.nth(i).evaluate((el) => {
      const r = el.getBoundingClientRect();
      const spot = el.querySelector<HTMLElement>('[data-testid="card-actions"]')!;
      return {
        h: r.height,
        top: r.top,
        w: r.width,
        listH: el.closest('ul')!.getBoundingClientRect().height,
        op: getComputedStyle(spot).opacity,
      };
    });
  // rest: nothing shows
  await page.mouse.move(2, 2);
  const rest = await metrics(1);
  expect(rest.op).toBe('0');
  // hover
  await cards.nth(1).hover();
  await expect.poll(async () => (await metrics(1)).op).toBe('1');
  const hovered = await metrics(1);
  expect(hovered.h).toBe(rest.h);
  expect(hovered.listH).toBe(rest.listH);
  expect(hovered.w).toBe(rest.w);
  // the icons are inside the card, and none sits over the title line
  const geo = await cards.nth(1).evaluate((el) => {
    const c = el.getBoundingClientRect();
    const title = el.querySelector('.sp-obs-card__title')!.getBoundingClientRect();
    return Array.from(el.querySelectorAll('[data-testid="card-actions"] button')).map((b) => {
      const r = b.getBoundingClientRect();
      return {
        inside: r.left >= c.left && r.right <= c.right && r.top >= c.top && r.bottom <= c.bottom,
        overTitle:
          r.left < title.right &&
          r.right > title.left &&
          r.top < title.bottom &&
          r.bottom > title.top,
      };
    });
  });
  expect(geo).toHaveLength(6);
  for (const g of geo) {
    expect(g.inside).toBe(true);
    expect(g.overTitle).toBe(false);
  }
  // select by click, then leave: the card is selected and its icons stay, with no change of size
  await cards.nth(1).click({ position: { x: 40, y: 40 } });
  await page.mouse.move(2, 2);
  const selected = await metrics(1);
  expect(selected.h).toBe(rest.h);
  expect(selected.op).toBe('1');
  // keyboard focus on another card shows its icons
  await cards.nth(2).focus();
  await expect.poll(async () => (await metrics(2)).op).toBe('1');
  expect((await metrics(2)).h).toBeGreaterThan(0);
  // every icon has a name and a tooltip
  const btn = cards.nth(2).getByRole('button', { name: 'Locate on the map' });
  await btn.hover();
  await expect(page.getByRole('tooltip').first()).toContainText('Locate on the map');
  await context.close();
});

test('Show context: a little before, the marked passage, a little after, in that order, without moving the rest of the list', async () => {
  const { page, context } = await open(browser, url('/observe'), { width: 1440, height: 900 });
  await openDb(page);
  await ask(page, 'rain');
  const card = page.getByTestId('passage-card').nth(1);
  await card.hover();
  await card.getByRole('button', { name: 'Show context' }).click();
  const before = card.getByTestId('context-before');
  const own = card.getByTestId('card-passage');
  const after = card.getByTestId('context-after');
  await expect(before).toBeVisible();
  await expect(after).toBeVisible();
  const y = async (l: ReturnType<typeof card.locator>) => (await l.boundingBox())!.y;
  expect(await y(before)).toBeLessThan(await y(own));
  expect(await y(own)).toBeLessThan(await y(after));
  await expect(own).toHaveAttribute('data-marked', 'true');
  // both sides have words, not just a placeholder (the second passage of a source has a neighbour on each side)
  await expect(before.locator('.sp-obs-card__ctxtext')).not.toHaveText(/^Loading/);
  await expect(after.locator('.sp-obs-card__ctxtext')).not.toHaveText(/^Loading/);
  expect((await before.innerText()).length).toBeGreaterThan(20);
  expect((await after.innerText()).length).toBeGreaterThan(20);
  await context.close();
});

test('names in the pickers wrap and are never cut: the database list, the saved-group list, the source list', async () => {
  const { page, context } = await open(browser, url('/observe'), { width: 960, height: 720 });
  await openDb(page, 'Orchard Letters and Almanac');
  // database picker
  await page.getByRole('combobox', { name: 'Database or saved group' }).click();
  const cut = async () =>
    page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"] span'))
        .filter((e) => e.scrollWidth > e.clientWidth + 1)
        .map((e) => e.textContent),
    );
  await expect(page.getByRole('option').first()).toBeVisible();
  expect(await cut()).toEqual([]);
  await page.keyboard.press('Escape');
  // saved-group picker in Like these, not those
  await pickMoreMode(page, 'Like these, not those');
  const groups = page.getByRole('combobox', { name: 'Use a saved group as examples' });
  if (await groups.count()) {
    await groups.click();
    await expect(page.getByRole('option').first()).toBeVisible();
    expect(await cut()).toEqual([]);
    await page.keyboard.press('Escape');
  }
  // the source list in Distinctive passages
  await pickMoreMode(page, 'Distinctive passages');
  const clipped = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('.sp-obs-qm-books .sp-obs-check span'))
      .filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1)
      .map((e) => e.textContent),
  );
  expect(clipped).toEqual([]);
  await context.close();
});

test('the save icon at the top of the passages panel opens the save dialog', async () => {
  const { page, context } = await open(browser, url('/observe'), { width: 1440, height: 900 });
  await openDb(page);
  const save = page.getByRole('button', { name: 'Save as paragraph group' });
  await expect(save).toBeVisible();
  await expect(save).toHaveAttribute('aria-disabled', 'true'); // nothing to save yet
  await ask(page, 'rain');
  await expect(save).not.toHaveAttribute('aria-disabled', 'true');
  await save.hover();
  await expect(page.getByRole('tooltip').first()).toContainText('Save as paragraph group');
  await save.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await context.close();
});

test('Back, Forward, Alt+arrows and the History list bring earlier queries back without retyping', async () => {
  const { page, context } = await open(browser, url('/observe'), { width: 1440, height: 900 });
  await openDb(page);
  await ask(page, 'rain');
  await ask(page, 'harbour');
  await page.getByTestId('history-back').click();
  await expect(page.getByTestId('pills')).toContainText('"rain"');
  await expect(page.getByTestId('query-input')).toHaveValue('rain');
  await page.getByTestId('history-forward').click();
  await expect(page.getByTestId('pills')).toContainText('"harbour"');
  // keys: not while typing
  await page.getByTestId('query-input').focus();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(page.getByTestId('pills')).toContainText('"harbour"');
  await page.getByTestId('passages-panel').click({ position: { x: 5, y: 5 } });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(page.getByTestId('pills')).toContainText('"rain"');
  // the list
  await page.getByTestId('history-open').click();
  const panel = page.getByTestId('history-panel');
  await expect(panel.getByRole('region', { name: 'This session' })).toBeVisible();
  await expect(panel.getByTestId('history-query')).toHaveText(['"rain"', '"harbour"']);
  await panel
    .getByTestId('history-row')
    .filter({ hasText: 'harbour' })
    .getByRole('button', { name: /Run it again/ })
    .click();
  await expect(page.getByTestId('pills')).toContainText('"harbour"');
  await expect(panel).toHaveCount(0);
  // remembered: after a reload the same queries are under Earlier
  await page.reload();
  await page.getByTestId('query-input').waitFor();
  await page.getByTestId('history-open').click();
  const again = page.getByTestId('history-panel');
  await expect(again.getByRole('region', { name: 'Earlier' })).toBeVisible();
  await expect(again.getByTestId('history-query')).toHaveText(['"harbour"', '"rain"']);
  await again
    .getByTestId('history-row')
    .filter({ hasText: 'rain' })
    .getByRole('button', { name: /Run it again/ })
    .click();
  await expect(page.getByTestId('pills')).toContainText('"rain"');
  await expect(page.getByTestId('passage-card').first()).toBeVisible();
  await context.close();
});

test('Alt+arrows on a focused Compare cell move the cell, and the page-level Back and Forward leave that key alone', async () => {
  const { page, context } = await open(browser, url('/observe'), { width: 1440, height: 900 });
  await openDb(page);
  await ask(page, 'rain');
  await ask(page, 'harbour');
  await page.getByRole('button', { name: /Pin to compare/ }).click();
  await page.getByRole('radio', { name: 'Compare' }).click();
  const cell = page.getByTestId('compare-cell').first();
  await expect(cell).toBeVisible();
  await page.locator('[data-testid="compare"] [tabindex="0"]').first().focus();
  // what a window-level listener (as Back and Forward is) sees of each key after the cell has handled it
  await page.evaluate(() => {
    const w = window as unknown as { __seen: boolean[] };
    w.__seen = [];
    window.addEventListener(
      'keydown',
      (e) => e.altKey && e.key.startsWith('Arrow') && w.__seen.push(e.defaultPrevented),
    );
  });
  const before = (await cell.boundingBox())!;
  await page.keyboard.press('Alt+ArrowRight');
  await page.keyboard.press('Alt+ArrowDown');
  await page.waitForTimeout(250);
  const after = (await cell.boundingBox())!;
  expect(after.x !== before.x || after.y !== before.y, 'the cell moved').toBe(true);
  expect(await page.evaluate(() => (window as unknown as { __seen: boolean[] }).__seen)).toEqual([
    true,
    true,
  ]);
  await context.close();
});

test('screens: no overlaps with the new controls, at 960 and 1440', async () => {
  for (const [w, h] of [
    [960, 720],
    [1440, 900],
  ] as const) {
    const { page, context } = await open(browser, url('/observe'), { width: w, height: h });
    await openDb(page);
    await ask(page, 'rain');
    expect(await overlapReport(page)).toEqual([]);
    await pickMoreMode(page, 'Like these, not those');
    expect(await overlapReport(page)).toEqual([]);
    await context.close();
  }
});

test('Compare rows: Like and Not like are icons that fade in, and the row never changes size', async () => {
  const { page, context } = await open(browser, url('/observe'), { width: 1440, height: 900 });
  await openDb(page);
  await ask(page, 'harbour');
  await page.getByRole('button', { name: /Pin to compare/ }).click();
  await page.getByRole('radio', { name: 'Compare' }).click();
  await expect(page.getByTestId('compare-cell')).toHaveCount(1);
  const row = page.locator('.sp-obs-crow').nth(1);
  const metrics = () =>
    row.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const likes = el.querySelector<HTMLElement>('.sp-obs-crow__likes')!;
      return { h: r.height, w: r.width, op: getComputedStyle(likes).opacity };
    });
  await page.mouse.move(2, 2);
  const rest = await metrics();
  expect(rest.op).toBe('0');
  await row.hover();
  await expect.poll(async () => (await metrics()).op).toBe('1');
  const hovered = await metrics();
  expect(hovered.h).toBe(rest.h);
  expect(hovered.w).toBe(rest.w);
  await row.getByRole('button', { name: /#\d/ }).click();
  await page.mouse.move(2, 2);
  const selected = await metrics();
  expect(selected.h).toBe(rest.h);
  expect(selected.op).toBe('1');
  await expect(row.getByRole('button', { name: 'Like', exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Not like' })).toBeVisible();
  expect(await overlapReport(page)).toEqual([]);
  await context.close();
});

test('Compare: a query shows in full on its card at a common width (up to two lines)', async () => {
  const { page, context } = await open(browser, url('/observe'), { width: 1600, height: 900 });
  await openDb(page);
  const queries = [
    'a city in ruins under a dead sun',
    'the calm of a still night at sea',
    'a voyage beyond the atmosphere',
  ];
  for (const q of queries) {
    await ask(page, q);
    await page.getByRole('button', { name: /Pin to compare/ }).click();
  }
  await page.getByRole('radio', { name: 'Compare' }).click();
  const titles = page.locator('[data-testid="compare-cell"] [data-role="query"]');
  await expect(titles).toHaveCount(3);
  for (const t of await titles.all()) {
    const cut = await t.evaluate(
      (el) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1,
    );
    expect(cut, `${await t.textContent()} is not cut off`).toBe(false);
  }
  await context.close();
});
