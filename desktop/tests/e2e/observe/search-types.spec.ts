import { expect, test, type Browser, type Page } from '@playwright/test';
import { launch, open, startDev, type DevServer } from './harness';
import { port } from '../../../scripts/test-env.mjs';

let dev: DevServer;
let browser: Browser;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  dev = await startDev(port('observeTypes'), true);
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
  await expect(page.getByTestId('query-bar')).toBeVisible();
  return id;
}

const cards = (page: Page) => page.getByTestId('passage-card');
const search = (page: Page) => page.getByRole('button', { name: 'Search', exact: true });
const ids = async (page: Page) =>
  cards(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-chunk-id')!));
const texts = async (page: Page) =>
  page.locator('.sp-obs-card__text').evaluateAll((els) => els.map((e) => e.textContent ?? ''));

async function pickMore(page: Page, name: string) {
  await page.getByTestId('more-modes').click();
  await page.getByRole('menuitem', { name }).click();
}
async function ask(page: Page, text: string) {
  await page.getByTestId('query-input').fill(text);
  await page.getByTestId('query-input').press('Enter');
  await expect(cards(page).first()).toBeVisible();
}

test('both: two terms, each card shows both scores, and sea & grief in Text routes there', async () => {
  const { page, context, errors } = await open(browser, url('/observe'), {
    width: 1440,
    height: 900,
  });
  await openDb(page);
  await page.getByRole('radio', { name: 'Both' }).click();
  await page.getByLabel('Term 1').fill('sea');
  await page.getByLabel('Term 2').fill('grief');
  await search(page).click();
  await expect(cards(page).first()).toBeVisible();
  await expect(page.getByTestId('term-scores').first()).toHaveText(
    /^sea \d\.\d\d · grief \d\.\d\d$/,
  );
  await expect(page.getByTestId('pills')).toContainText('sea & grief');
  // the plain Text box routes the same text to Both
  await page.getByRole('radio', { name: 'Text' }).click();
  await page.getByTestId('query-input').fill('rain & lantern');
  await page.getByTestId('query-input').press('Enter');
  await expect(page.getByRole('radio', { name: 'Both' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByLabel('Term 2')).toHaveValue('lantern');
  await expect(page.getByTestId('term-scores').first()).toContainText('rain');
  // too few terms is a message, not a search
  await page.getByLabel('Term 2').fill('');
  await search(page).click();
  await expect(page.getByTestId('query-message')).toHaveText('Use 2–4 terms.');
  expect(errors).toEqual([]);
  await context.close();
});

test('like these, not those: the examples never come back, and the tray edits', async () => {
  const { page, context, errors } = await open(browser, url('/observe'), {
    width: 1440,
    height: 900,
  });
  await openDb(page);
  await ask(page, 'harbour');
  const first = await ids(page);
  expect(first.length).toBeGreaterThan(4);
  const like = first.slice(0, 2);
  const unlike = first[4]!;
  for (const id of like) {
    await page.locator(`[data-chunk-id="${id}"]`).click();
    await page
      .locator(`[data-chunk-id="${id}"]`)
      .getByRole('button', { name: 'Like', exact: true })
      .click();
  }
  await page.locator(`[data-chunk-id="${unlike}"]`).click();
  await page
    .locator(`[data-chunk-id="${unlike}"]`)
    .getByRole('button', { name: 'Not like' })
    .click();
  // adding switched the bar to Like these
  await expect(page.getByTestId('examples-tray')).toBeVisible();
  await expect(page.getByTestId('tray-like-count')).toHaveText('Like (2 of 20)');
  await expect(page.getByTestId('tray-unlike-count')).toHaveText('Not like (1 of 20)');
  await expect(page.getByTestId('example-chip-like').first()).toHaveAttribute('title', /\n.+/);
  // remove and add back
  await page.getByRole('button', { name: 'Remove liked passage 2' }).click();
  await expect(page.getByTestId('tray-like-count')).toHaveText('Like (1 of 20)');
  await page.getByTestId('tray-run').click();
  await expect(page.getByTestId('pills')).toContainText('like 1 passage, not 1');
  await expect(cards(page).first()).toBeVisible();
  const second = await ids(page);
  expect(second.length).toBeGreaterThan(0);
  expect(second).not.toContain(like[0]);
  expect(second).not.toContain(unlike);
  // the engine's own message when nothing is chosen
  await page.getByTestId('tray-like-count').scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Remove liked passage 1' }).click();
  await search(page).click();
  await expect(page.getByTestId('query-message')).toHaveText('Pick 1–20 passages you like.');
  expect(errors).toEqual([]);
  await context.close();
});

test('contrast: only the chosen book comes back; overlap and empty choices say so', async () => {
  const { page, context, errors } = await open(browser, url('/observe'), {
    width: 1440,
    height: 900,
  });
  await openDb(page);
  await pickMore(page, 'Distinctive passages');
  await search(page).click();
  await expect(page.getByTestId('query-message')).toHaveText(
    'Choose the source or sources to find distinctive passages in.',
  );
  const panel = page.getByTestId('contrast-panel');
  const box = panel.getByRole('checkbox').first();
  const title = (await box.locator('xpath=following-sibling::span').textContent())!;
  await box.check();
  await search(page).click();
  await expect(cards(page).first()).toBeVisible();
  await expect(page.getByTestId('pills')).toContainText(
    `distinctive passages: ${title} vs the rest`,
  );
  const sources = await page
    .locator('.sp-obs-card__title')
    .evaluateAll((els) => els.map((e) => e.textContent ?? ''));
  expect(sources.length).toBeGreaterThan(0);
  for (const s of sources) expect(s).toContain(title);
  // against chosen books: the same book on both sides is refused
  await page.getByRole('radio', { name: 'Chosen sources' }).click();
  await search(page).click();
  await expect(page.getByTestId('query-message')).toHaveText('Choose what to contrast against.');
  await page
    .getByRole('group', { name: 'Against these sources' })
    .getByRole('checkbox')
    .first()
    .check();
  await search(page).click();
  await expect(page.getByTestId('query-message')).toHaveText(
    'A source cannot be on both sides of the comparison.',
  );
  expect(errors).toEqual([]);
  await context.close();
});

test('surprise: both scopes run, and about narrows it; saving keeps it and reopens read-only', async () => {
  const { page, context, errors } = await open(browser, url('/observe'), {
    width: 1440,
    height: 900,
  });
  const db = await openDb(page);
  await pickMore(page, 'Outliers');
  await search(page).click();
  await expect(cards(page).first()).toBeVisible();
  await expect(page.getByTestId('pills')).toContainText('outliers (compared with nearby passages)');
  await page.getByRole('radio', { name: 'Compared with the whole source' }).click();
  await page.getByLabel('Only passages about (optional)').fill('sea');
  await search(page).click();
  await expect(page.getByTestId('pills')).toContainText(
    'outliers (compared with the whole source) about "sea"',
  );
  // Spread out: saved as ranked now
  await page.getByRole('switch', { name: 'Spread out' }).click();
  await expect(cards(page).first()).toBeVisible();
  await page.getByRole('button', { name: /Save group/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('save-spread-note')).toHaveText(
    'Spread-out ordering is saved as ranked now.',
  );
  await dialog.getByPlaceholder('Name this group').fill('Odd ones');
  await dialog.getByRole('button', { name: 'Save group' }).click();
  await expect(dialog).toBeHidden();
  // Groups space shows the query in words
  await page.goto(url('/groups'));
  await page.locator('.sp-row__title', { hasText: 'Odd ones' }).first().click();
  await expect(page.getByTestId('group-query')).toHaveText(
    'outliers (compared with the whole source) about "sea"',
  );
  // reopening it: read-only banner, same passages, spread-out switch is not applicable
  await page.locator('.sp-row__title', { hasText: 'Odd ones' }).first().dblclick();
  await expect(page.getByTestId('group-banner')).toContainText('read-only');
  await expect(cards(page).first()).toBeVisible();
  await expect(page.getByTestId('pills')).toContainText(
    'outliers (compared with the whole source)',
  );
  await expect(page.getByRole('switch', { name: 'Spread out' })).toBeDisabled();
  expect(db).toBeTruthy();
  expect(errors).toEqual([]);
  await context.close();
});

test('spread out removes repeated text from the top; Compare and Add keep it', async () => {
  const { page, context, errors } = await open(browser, url('/observe'), {
    width: 1440,
    height: 900,
  });
  await openDb(page);
  await page.getByLabel('Passages to retrieve').fill('12');
  await page.getByLabel('Passages to retrieve').press('Enter');
  await ask(page, 'rain');
  await expect.poll(async () => (await texts(page)).length).toBe(12);
  const plain = await texts(page);
  const repeats = (t: string[]) => t.length - new Set(t).size;
  expect(repeats(plain)).toBeGreaterThan(0);
  await page.getByRole('switch', { name: 'Spread out' }).click();
  await expect.poll(async () => repeats(await texts(page))).toBeLessThan(repeats(plain));
  // pinned to Compare, the cell says it is spread out and Duplicate offers the switch
  await page.getByRole('button', { name: /Pin to compare/ }).click();
  await page.getByRole('radio', { name: 'Compare' }).click();
  await expect(page.getByTestId('compare-cell')).toHaveCount(1);
  await expect(page.locator('[data-role="spread"]')).toHaveText('Spread out');
  await page.getByRole('button', { name: 'Duplicate with one parameter changed' }).click();
  const d = page.getByRole('dialog', { name: 'Duplicate with changes' });
  await expect(d.getByRole('switch', { name: 'Spread out' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  expect(errors).toEqual([]);
  await context.close();
});

test('compare: a contrast cell is named by its books and duplicates read-only; Like adds to the tray', async () => {
  const { page, context, errors } = await open(browser, url('/observe'), {
    width: 1440,
    height: 900,
  });
  await openDb(page);
  await pickMore(page, 'Distinctive passages');
  const box = page.getByTestId('contrast-panel').getByRole('checkbox').first();
  const title = (await box.locator('xpath=following-sibling::span').textContent())!;
  await box.check();
  await search(page).click();
  await expect(cards(page).first()).toBeVisible();
  await page.getByRole('button', { name: /Pin to compare/ }).click();
  await page.getByRole('radio', { name: 'Compare' }).click();
  await expect(page.getByTestId('compare-cell')).toHaveCount(1);
  await expect(page.getByTestId('compare-cell').locator('[data-role="query"]')).toContainText(
    `distinctive passages: ${title} vs the rest`,
  );
  await page.getByRole('button', { name: 'Duplicate with one parameter changed' }).click();
  const d = page.getByRole('dialog', { name: 'Duplicate with changes' });
  await expect(d.getByTestId('add-fixed-query')).toContainText(
    `distinctive passages: ${title} vs the rest`,
  );
  await expect(d.getByLabel('Query')).toHaveCount(0);
  await d.getByRole('button', { name: 'Cancel' }).click();
  // Like on a Compare row
  await page.locator('.sp-obs-crow__main').first().click();
  await page.getByRole('button', { name: 'Like', exact: true }).first().click();
  await page.getByRole('radio', { name: 'Explore' }).click();
  await pickMore(page, 'Like these, not those');
  await expect(page.getByTestId('tray-like-count')).toHaveText('Like (1 of 20)');
  expect(errors).toEqual([]);
  await context.close();
});
