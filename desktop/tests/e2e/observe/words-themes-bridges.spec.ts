import { expect, test, type Browser, type Page } from '@playwright/test';
import { launch, open, startDev, type DevServer } from './harness';
import { port } from '../../../scripts/test-env.mjs';

// Observe phase D against the mock: distinctive words for a region (click a word, get filtered results), the Theme
// trace bands in the Positions view, what a source filter leaves out of the regions, and the Bridges search. The mock's map
// holds 1,200 synthetic points here (?mockPoints) so a region is big enough for the "expected passages" rule.
let dev: DevServer;
let browser: Browser;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  dev = await startDev(port('observeWords'), true);
  browser = await launch();
});
test.afterAll(async () => {
  await browser?.close();
  dev?.stop();
});

async function explore(size = { width: 1440, height: 900 }, points = 1200) {
  const o = await open(browser, `${dev.url}/?mockPoints=${points}#/observe`, size);
  const id = await o.page.evaluate(async () => {
    const r = await fetch('/v2/databases');
    const j = (await r.json()) as { databases: { id: string; title: string }[] };
    return j.databases.find((d) => d.title === 'Weather and Water')!.id;
  });
  await o.page.evaluate((i) => (window.location.hash = `#/observe/${i}`), id);
  await o.page.getByTestId('query-input').waitFor();
  return { ...o, id };
}
const view = (page: Page, name: string) =>
  page.getByRole('radiogroup', { name: 'Map view' }).getByRole('radio', { name });

async function toOverview(page: Page): Promise<boolean> {
  await view(page, 'Overview').click();
  await expect(page.getByTestId('viewer')).toHaveAttribute('data-view', 'overview');
  if (await page.getByTestId('webgl-fallback').count()) return false;
  await expect(page.getByTestId('map-overview')).toBeVisible();
  return true;
}

test('a region, then its words, then a word: the results are filtered to passages that carry it', async () => {
  const { page, context, errors } = await explore();
  if (!(await toOverview(page))) {
    await context.close();
    return; // no WebGL here
  }
  await expect(page.getByTestId('distinctive-words')).toHaveCount(0); // nothing is selected yet
  await page.getByTestId('region-label').first().click();
  const section = page.getByTestId('distinctive-words');
  await expect(section).toBeVisible();
  await expect(section).toContainText('in the region');
  const words = page.getByTestId('kw-word');
  await expect(words.first()).toBeVisible();
  expect(await words.count()).toBeGreaterThanOrEqual(3);
  const word = (await words.first().getAttribute('data-word'))!;
  const before = await page.getByTestId('passage-card').count();
  await words.first().click();
  await expect(words.first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('filter-chip').filter({ hasText: word })).toBeVisible();
  // every card now carries the word, marked as required
  await expect(async () => {
    const texts = await page.getByTestId('card-passage').allTextContents();
    expect(texts.length).toBeGreaterThan(0);
    for (const t of texts) expect(t.toLowerCase()).toContain(word);
  }).toPass();
  expect(await page.getByTestId('passage-card').count()).toBeLessThanOrEqual(before);
  await expect(page.getByTestId('required-word').first()).toBeVisible();
  // the list is still about the region, not the narrowed set: the word is still there
  await expect(words.filter({ hasText: word })).toHaveCount(1);
  // Save as group takes the passages that carry the word
  await page.getByTestId('kw-save').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByPlaceholder('Name this group').fill('Words group');
  await dialog.getByRole('button', { name: 'Save group' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/Saved .Words group./)).toBeVisible();
  // clicking the word again lets go of it
  await words.first().click();
  await expect(words.first()).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('filter-chip')).toHaveCount(0);
  expect(errors).toEqual([]);
  await context.close();
});

test('before a search a quiet note says how to get words; a plain search then gets its own words', async () => {
  const { page, context, errors } = await explore();
  const note = page.getByTestId('kw-note');
  await expect(note).toHaveText(
    'Search, select a region, filter, or open a group to see its distinctive words.',
  );
  await expect(page.getByTestId('distinctive-words')).toHaveCount(0);
  await page.getByTestId('query-input').fill('rain');
  await page.getByTestId('query-input').press('Enter');
  await expect(page.getByTestId('passage-card').first()).toBeVisible();
  const section = page.getByTestId('distinctive-words');
  await expect(section).toContainText('in these search results');
  await expect(note).toHaveCount(0);
  const words = section.getByTestId('kw-word');
  await expect(words.first()).toBeVisible();
  // the words describe the results; picking one would search again over other passages, so they are shown only
  expect(await words.first().evaluate((el) => el.tagName)).toBe('SPAN');
  await expect(section.getByRole('button', { name: /^rain/ })).toHaveCount(0);
  await expect(page.getByTestId('kw-save')).toHaveCount(0);
  expect(errors).toEqual([]);
  await context.close();
});

test('the section is named so it cannot be mistaken for the Distinctive passages search', async () => {
  const { page, context } = await explore();
  if (!(await toOverview(page))) {
    await context.close();
    return;
  }
  await page.getByTestId('region-label').first().click();
  const toggle = page
    .getByTestId('distinctive-words')
    .getByRole('button', { name: /Distinctive words/ });
  await expect(toggle).toHaveAttribute(
    'title',
    /not the same as the search for distinctive passages/i,
  );
  await page.getByTestId('more-modes').click();
  await expect(page.getByRole('menuitem', { name: 'Distinctive passages' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Distinctive words' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await context.close();
});

test('filters alone are a selection: words appear, and a word runs a search inside it', async () => {
  const { page, context, id } = await explore();
  const pick = await page.evaluate(async (db) => {
    const f = (await (await fetch(`/v2/databases/${db}/facets`)).json()) as {
      fields: { key: string; values: { value: string; sources: number }[] }[];
    };
    for (const field of f.fields)
      for (const v of field.values)
        if (v.sources === 1 && field.key.startsWith('meta:'))
          return { key: field.key, value: v.value };
    return null;
  }, id);
  expect(pick).not.toBeNull();
  await page.getByTestId('filters-toggle').click();
  await page
    .locator(`[data-testid="facet-bar"][data-field="${pick!.key}"][data-value="${pick!.value}"]`)
    .click();
  await expect(page.getByTestId('filter-chip').first()).toBeVisible();
  const words = page.getByTestId('kw-word');
  await expect(words.first()).toBeVisible();
  await expect(page.getByTestId('distinctive-words')).toContainText('filtered passages');
  const word = (await words.first().getAttribute('data-word'))!;
  await words.first().click(); // no query yet: the search is the word itself, inside the filtered sources
  await expect(page.getByTestId('passage-card').first()).toBeVisible();
  const texts = await page.getByTestId('card-passage').allTextContents();
  expect(texts.length).toBeGreaterThan(0);
  for (const t of texts) expect(t.toLowerCase()).toContain(word);
  await context.close();
});

test('Theme: pick a region and every lane gets a density band; chapter marks stay', async () => {
  const { page, context, errors } = await explore();
  await page.getByTestId('query-input').fill('rain');
  await page.getByTestId('query-input').press('Enter');
  await expect(page.getByTestId('passage-card').first()).toBeVisible();
  await view(page, 'Positions').click();
  await expect(page.getByTestId('map-2d')).toBeVisible();
  await expect(page.getByTestId('theme-band')).toHaveCount(0);
  const picker = page.getByRole('combobox', { name: 'Theme' });
  await expect(picker).toBeEnabled();
  await picker.click();
  await page.getByRole('option').nth(1).click(); // the first region after "none"
  const bands = page.getByTestId('theme-band');
  await expect(bands.first()).toBeAttached();
  expect(await bands.count()).toBe(await page.getByTestId('lane').count());
  const peaks = await bands.evaluateAll((els) =>
    els.map((e) => Number(e.getAttribute('data-peak'))),
  );
  expect(Math.max(...peaks)).toBeGreaterThan(0.5);
  await expect(page.getByTestId('chapter-mark').first()).toBeAttached();
  // pins are coloured by region too
  await page.getByRole('combobox', { name: 'Colour by' }).click();
  await page.getByRole('option', { name: 'Colour: map region', exact: true }).click();
  await expect(page.getByTestId('lane-hit').first()).toBeVisible();
  // and back to none
  await picker.click();
  await page.getByRole('option', { name: 'Theme: none' }).click();
  await expect(page.getByTestId('theme-band')).toHaveCount(0);
  expect(errors).toEqual([]);
  await context.close();
});

test('a filter greys the regions it leaves empty, names them, and lists them with a way to read them', async () => {
  const { page, context, id, errors } = await explore();
  const pick = await page.evaluate(async (db) => {
    const f = (await (await fetch(`/v2/databases/${db}/facets`)).json()) as {
      fields: { key: string; values: { value: string; sources: number }[] }[];
    };
    for (const field of f.fields)
      for (const v of field.values)
        if (v.sources === 1 && field.key.startsWith('meta:'))
          return { key: field.key, value: v.value };
    return null;
  }, id);
  await page.getByTestId('filters-toggle').click();
  await page
    .locator(`[data-testid="facet-bar"][data-field="${pick!.key}"][data-value="${pick!.value}"]`)
    .click();
  // the open panel floats over the top of the map: close it to reach the map
  await page.getByTestId('filters-toggle').click();
  const missing = page.getByTestId('missing-regions');
  await expect(missing).toBeVisible();
  await expect(missing).toContainText('Not present');
  const rows = page.getByTestId('missing-region');
  expect(await rows.count()).toBeGreaterThanOrEqual(1);
  if (await toOverview(page)) {
    // zoom in to the fine regions: their names carry "not present", and they are greyed
    const first = (await page.getByTestId('region-label').first().boundingBox())!;
    await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
    await page.mouse.wheel(0, -600);
    await expect(page.getByTestId('map-overview')).toHaveAttribute('data-level', 'fine');
    const absent = page.locator('[data-testid="region-label"][data-presence="absent"]');
    await expect(absent.first()).toBeVisible();
    await expect(absent.first()).toContainText('not present');
    // the zoomed view may show only some of the fine regions (it depends on the map's size), never more than the list names
    expect(await absent.count()).toBeLessThanOrEqual(
      await page
        .locator('[data-testid="missing-region"][data-level="fine"][data-status="absent"]')
        .count(),
    );
  }
  const name = (await rows.first().locator('.sp-obs-miss__name').textContent())!;
  await rows.first().getByTestId('missing-run').click();
  await expect(page.getByTestId('filter-chip')).toHaveCount(0); // the filter is gone
  await expect(page.getByText(`region: ${name}`).first()).toBeVisible();
  await expect(page.getByTestId('passage-card').first()).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});

test('with a small database nothing is flagged: too few passages are expected', async () => {
  const { page, context, id } = await explore({ width: 1440, height: 900 }, 0);
  const pick = await page.evaluate(async (db) => {
    const f = (await (await fetch(`/v2/databases/${db}/facets`)).json()) as {
      fields: { key: string; values: { value: string; sources: number }[] }[];
    };
    for (const field of f.fields)
      for (const v of field.values)
        if (v.sources === 1 && field.key.startsWith('meta:'))
          return { key: field.key, value: v.value };
    return null;
  }, id);
  await page.getByTestId('filters-toggle').click();
  await page
    .locator(`[data-testid="facet-bar"][data-field="${pick!.key}"][data-value="${pick!.value}"]`)
    .click();
  await expect(page.getByTestId('filter-chip').first()).toBeVisible();
  await expect(page.getByTestId('missing-regions')).toHaveCount(0);
  await context.close();
});

test('Bridges: a search under More returns the passages planted between two regions, best first', async () => {
  const { page, context, errors } = await explore();
  await page.getByTestId('more-modes').click();
  await page.getByRole('menuitem', { name: 'Bridges' }).click();
  await expect(page.getByTestId('bridge-panel')).toBeVisible();
  await expect(page.getByTestId('query-hint')).toContainText(/between two regions/i);
  await page.getByTestId('query-bar').getByRole('button', { name: 'Search' }).click();
  const cards = page.getByTestId('passage-card');
  await expect(cards.first()).toBeVisible();
  expect(await cards.count()).toBeGreaterThanOrEqual(3);
  await expect(page.getByTestId('term-scores').first()).toContainText(/between .* and .*%/);
  await expect(page.locator('.sp-obs-pills')).toContainText('bridges between regions');
  const scores = (await page.locator('.sp-obs-card__title').allTextContents()).map((t) =>
    Number(t.split('·').pop()),
  );
  expect(scores).toEqual([...scores].sort((a, b) => b - a));
  // pick the two regions the first card names: the same passages, and one region alone is not enough
  const note = (await page.getByTestId('term-scores').first().textContent())!;
  const [, one, two] = /^between (.+?) \(\d+%\) and (.+?) \(\d+%\)$/.exec(note.trim())!;
  const pick = async (label: string, name: string) => {
    await page.getByRole('combobox', { name: label }).click();
    await page.getByRole('option', { name: new RegExp(`^${name}`) }).click();
  };
  await pick('Between this region', one!);
  await page.getByTestId('query-bar').getByRole('button', { name: 'Search' }).click();
  await expect(page.getByTestId('query-message')).toContainText(/Pick both regions/);
  await pick('And this region', two!);
  await page.getByTestId('query-bar').getByRole('button', { name: 'Search' }).click();
  await expect(page.locator('.sp-obs-pills')).toContainText(`bridges between ${one} and ${two}`);
  await expect(page.getByTestId('passage-card')).toHaveCount(await cards.count());
  await expect(page.getByTestId('term-scores').first()).toContainText(`between ${one}`);
  expect(errors).toEqual([]);
  await context.close();
});

test('Bridges respect the filters: a source filter narrows what is ranked', async () => {
  const { page, context, id } = await explore();
  const pick = await page.evaluate(async (db) => {
    const f = (await (await fetch(`/v2/databases/${db}/facets`)).json()) as {
      fields: { key: string; values: { value: string; sources: number }[] }[];
    };
    for (const field of f.fields)
      for (const v of field.values)
        if (v.sources === 1 && field.key.startsWith('meta:'))
          return { key: field.key, value: v.value };
    return null;
  }, id);
  await page.getByTestId('more-modes').click();
  await page.getByRole('menuitem', { name: 'Bridges' }).click();
  await page.getByTestId('query-bar').getByRole('button', { name: 'Search' }).click();
  await expect(page.getByTestId('passage-card').first()).toBeVisible();
  const all = await page.getByTestId('passage-card').count();
  await page.getByTestId('filters-toggle').click();
  await page
    .locator(`[data-testid="facet-bar"][data-field="${pick!.key}"][data-value="${pick!.value}"]`)
    .click();
  await expect(page.getByTestId('filter-chip').first()).toBeVisible();
  await expect(async () => {
    const titles = new Set(
      await page
        .locator('.sp-obs-card__title')
        .allTextContents()
        .then((t) => t.map((x) => x.split('·')[1]?.trim())),
    );
    expect(titles.size).toBe(1);
    expect(await page.getByTestId('passage-card').count()).toBeLessThanOrEqual(all);
  }).toPass();
  await context.close();
});
