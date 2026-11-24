import { expect, test, type Browser, type Page } from '@playwright/test';
import { launch, open, startDev, type DevServer } from './harness';
import { port } from '../../../scripts/test-env.mjs';

let dev: DevServer;
let browser: Browser;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  dev = await startDev(port('observeFilters'), true);
  browser = await launch();
});
test.afterAll(async () => {
  await browser?.close();
  dev?.stop();
});

const url = (hash: string) => `${dev.url}/#${hash}`;
const cards = (page: Page) => page.getByTestId('passage-card');
const bar = (page: Page, field: string, value: string) =>
  page.locator(`[data-testid="facet-bar"][data-field="${field}"][data-value="${value}"]`);

/** A database of the first four mock sources (1962, 1974, 1978 and 1985), made through the mock like the app does. */
async function makeDb(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const post = (p: string, b: unknown) =>
      fetch(p, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(b),
      });
    const r = await post('/v2/databases', {
      title: 'Four sources',
      model: 'nomic-embed-text',
      chunking: { mode: 'paragraph' },
      source_ids: ['src_mock0001', 'src_mock0002', 'src_mock0003', 'src_mock0004'],
    });
    const j = (await r.json()) as { job: { id: string }; database: { id: string } };
    for (let i = 0; i < 100; i++) {
      const s = (await (await fetch(`/v2/jobs/${j.job.id}`)).json()) as { job: { status: string } };
      if (s.job.status === 'completed') break;
      await new Promise((x) => setTimeout(x, 100));
    }
    return j.database.id;
  });
}

/** The mock lives in the page, so a reload would lose the database: change the route instead. */
async function openDb(page: Page, db: string) {
  // The app keeps the list of databases for 5 s before it asks again; the new one is in the next list.
  await page.waitForTimeout(5300);
  await page.evaluate((h) => (window.location.hash = h), `#/observe/${db}`);
  await page.waitForSelector('[data-testid="query-bar"]');
}

async function ask(page: Page, text: string) {
  await page.getByTestId('query-input').fill(text);
  await page.getByTestId('query-input').press('Enter');
  await expect(cards(page).first()).toBeVisible();
}

test('click a bar: the map dims and the next query returns only matching sources', async () => {
  const { page, context, errors } = await open(browser, url('/trash'), {
    width: 1440,
    height: 900,
  });
  const db = await makeDb(page);
  await openDb(page, db);
  await expect(page.getByTestId('query-bar')).toBeVisible();
  await page.getByTestId('filters-toggle').click();
  await expect(bar(page, 'meta:year', '1970')).toBeVisible();
  await ask(page, 'rain');
  const before = await cards(page).count();
  await bar(page, 'meta:year', '1970').click();
  await expect(page.getByTestId('filter-chip')).toHaveText(/year: 1970s/);
  await expect(page.getByTestId('filters-summary')).toContainText('match');
  // Salt Atlas (1974) and Letters from the Orchard (1978) are the 1970s; the others are left out
  await expect(async () => {
    const titles = await page.locator('.sp-obs-card__title').allTextContents();
    expect(titles.length).toBeGreaterThan(0);
    for (const t of titles) expect(t).toMatch(/Salt Atlas|Letters from the Orchard/);
  }).toPass();
  expect(before).toBeGreaterThan(0);
  // the Positions view dims the lanes of the sources left out
  await page.getByRole('radio', { name: 'Positions' }).click();
  await page.getByTestId('show-all-sources').click();
  await expect(page.locator('[data-testid="lane"][data-dim="true"]')).toHaveCount(2);
  // Back restores the unfiltered query
  await page.getByRole('button', { name: 'Back' }).first().click();
  await expect(page.getByTestId('filter-chip')).toHaveCount(0);
  await page.getByRole('button', { name: 'Forward' }).first().click();
  await expect(page.getByTestId('filter-chip')).toHaveCount(1);
  // clearing the chip lifts the filter
  await page.getByRole('button', { name: /Remove filter year/ }).click();
  await expect(page.getByTestId('filter-chip')).toHaveCount(0);
  expect(errors).toEqual([]);
  await context.close();
});

test('bulk metadata edit on three sources shows in the charts', async () => {
  const { page, context, errors } = await open(browser, url('/trash'), {
    width: 1440,
    height: 900,
  });
  const db = await makeDb(page);
  await page.evaluate(() => (window.location.hash = '#/sources'));
  await page.waitForSelector('[data-testid="screen-sources"]');
  const row = (t: string) => page.locator('[role=gridcell]').filter({ hasText: t }).first();
  await row('The Lantern Archive').click({ position: { x: 120, y: 20 } });
  for (const t of ['Salt Atlas', 'Letters from the Orchard'])
    await row(t).click({ position: { x: 120, y: 20 }, modifiers: ['Control'] });
  await page.getByTestId('bulk-meta-open').click();
  await page.getByLabel('New field 1: name').fill('gender');
  await page.getByLabel('New field 1: value').fill('women');
  await page.getByTestId('bulk-meta-apply').click();
  await expect(page.getByTestId('bulk-meta')).toHaveCount(0);
  await openDb(page, db);
  await page.getByTestId('filters-toggle').click();
  await expect(bar(page, 'meta:gender', 'women')).toBeVisible();
  await expect(bar(page, 'meta:gender', 'women')).toHaveAccessibleName(
    /women: \d+ passages? of \d+/,
  );
  await expect(bar(page, 'meta:gender', '__missing__')).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});

test('must contain: results carry the word, it is marked, and it is a chip', async () => {
  const { page, context, errors } = await open(browser, url('/trash'), {
    width: 1440,
    height: 900,
  });
  const db = await makeDb(page);
  await openDb(page, db);
  await expect(page.getByTestId('query-bar')).toBeVisible();
  await ask(page, 'rain');
  // inline when the query bar is wide, behind a button when it is narrow
  if (await page.getByTestId('must-open').count()) await page.getByTestId('must-open').click();
  await page.getByTestId('must-input').fill('lantern');
  await page.getByTestId('must-input').press('Enter');
  await expect(page.getByTestId('filter-chip')).toHaveText(/Contains .lantern./);
  await expect(page.getByTestId('required-word').first()).toBeVisible();
  await expect(async () => {
    const texts = await page.locator('.sp-obs-card__text').allTextContents();
    expect(texts.length).toBeGreaterThan(0);
    for (const t of texts) expect(t.toLowerCase()).toContain('lantern');
  }).toPass();
  // a word no passage has: an empty state that says why, not an error
  await page.getByTestId('must-input').fill('zeppelin');
  await page.getByTestId('must-input').press('Enter');
  await expect(page.getByText('No passages matched.')).toBeVisible();
  await expect(page.getByTestId('query-error')).toHaveCount(0);
  expect(errors).toEqual([]);
  await context.close();
});

test('colour by decade, then click a legend value to filter by it', async () => {
  const { page, context, errors } = await open(browser, url('/trash'), {
    width: 1440,
    height: 900,
  });
  const db = await makeDb(page);
  await openDb(page, db);
  await ask(page, 'rain');
  await page.getByRole('combobox', { name: 'Colour by' }).click();
  await page.getByRole('option', { name: 'Colour: year' }).click();
  const legend = page.getByTestId('field-legend');
  await expect(legend).toBeVisible();
  await expect(legend.getByTestId('legend-value')).toHaveCount(3);
  await legend.locator('[data-value="1980"]').click();
  await expect(page.getByTestId('filter-chip')).toHaveText(/year: 1980s/);
  await expect(legend.locator('[data-value="1980"]')).toHaveAttribute('aria-pressed', 'true');
  // the choice is remembered for this database
  await page.evaluate(() => (window.location.hash = '#/trash'));
  await openDb(page, db);
  await ask(page, 'rain');
  await expect(page.getByTestId('field-legend')).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});

test('colouring by a field with no query still shows what the colours mean', async () => {
  const { page, context, errors } = await open(browser, url('/trash'), {
    width: 1440,
    height: 900,
  });
  const db = await makeDb(page);
  await openDb(page, db);
  // no search has been run: every passage is a dot, tinted by its source's year
  await page.getByRole('combobox', { name: 'Colour by' }).click();
  await page.getByRole('option', { name: 'Colour: year' }).click();
  const legend = page.getByTestId('field-legend');
  await expect(legend).toBeVisible();
  await expect(legend.getByTestId('legend-value')).toHaveCount(3);
  expect(errors).toEqual([]);
  await context.close();
});
