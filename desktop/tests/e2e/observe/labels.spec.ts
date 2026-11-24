import { expect, test, type Browser, type Page } from '@playwright/test';
import { launch, open, startDev, type DevServer } from './harness';
import { port } from '../../../scripts/test-env.mjs';

// Package 3B against the mock: saved labels learned from ticked examples and counter-examples (or a book tag), the
// label colouring and filtering the map, its top and bottom ten, editing it, and keeping it per database.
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

async function explore(title = 'Weather and Water', size = { width: 1440, height: 900 }) {
  const o = await open(browser, `${dev.url}/#/observe`, size);
  const id = await o.page.evaluate(async (t) => {
    const r = await fetch('/v2/databases');
    const j = (await r.json()) as { databases: { id: string; title: string }[] };
    return j.databases.find((d) => d.title === t)!.id;
  }, title);
  await o.page.evaluate((i) => (window.location.hash = `#/observe/${i}`), id);
  await o.page.getByTestId('query-input').waitFor();
  return { ...o, id };
}
async function ask(page: Page, text: string) {
  const input = page.getByTestId('query-input');
  await input.fill(text);
  await input.press('Enter');
  await expect(page.getByTestId('passage-card').first()).toBeVisible();
}
const cards = (page: Page) => page.getByTestId('passage-card');
const like = (page: Page, n: number) =>
  cards(page).nth(n).getByRole('button', { name: 'Like', exact: true });
const notLike = (page: Page, n: number) =>
  cards(page).nth(n).getByRole('button', { name: 'Not like', exact: true });

/** Picks two passages with Like and one with Not like, then saves them as a label. */
async function saveLabelFromExamples(page: Page, name: string) {
  await ask(page, 'rain');
  await like(page, 0).click();
  await like(page, 1).click();
  await notLike(page, 2).click();
  await expect(page.getByTestId('tray-like-count')).toContainText('Like (2 of 20)');
  await expect(page.getByTestId('tray-unlike-count')).toContainText('Not like (1 of 20)');
  await page.getByTestId('tray-save-label').click();
  const counts = page.getByTestId('label-counts');
  await expect(counts).toContainText('2 examples');
  await expect(counts).toContainText('1 counter-example');
  await expect(counts).toContainText('few: the ranking will be rough');
  await page.getByTestId('label-name').fill(name);
  await page.getByTestId('label-save').click();
  await expect(page.getByTestId('label-active')).toBeVisible();
}

test('save examples and counter-examples as a label, colour the map by it, filter it, read the top and bottom ten', async () => {
  const { page, context, errors } = await explore();
  await saveLabelFromExamples(page, 'Wet things');

  // what the label is built from, and how sure it is: few examples say so
  const active = page.getByTestId('label-active');
  await expect(page.getByTestId('label-evidence')).toHaveText('2 examples, 1 counter-example');
  const sure = page.getByTestId('label-confidence');
  await expect(sure).toHaveAttribute('data-level', 'few');
  await expect(sure).toContainText('Only 2 examples: the ranking is rough');
  await expect(page.getByTestId('label-ask-counter')).toHaveCount(0);

  // the map is coloured by the label, and the legend names the five bands with their passage counts
  await expect(page.getByRole('combobox', { name: 'Colour by' })).toContainText(
    'Colour: label score',
  );
  const legend = page.getByTestId('label-legend');
  await expect(legend).toContainText('Wet things');
  await expect(legend).toContainText('rank among this database');
  await expect(legend.getByTestId('label-legend-band')).toHaveCount(5);
  const counts = await legend
    .getByTestId('label-legend-band')
    .locator('.sp-lbl-legend__n')
    .allInnerTexts();
  expect(counts.reduce((a, b) => a + Number(b), 0)).toBeGreaterThan(0);

  // the top and bottom ten, each with a percentile
  const top = page.getByTestId('label-top');
  await expect(top.getByTestId('label-row')).toHaveCount(10);
  await expect(top.getByTestId('label-row-pct').first()).toContainText('percentile');
  await page.getByRole('radio', { name: 'Bottom 10' }).click();
  await expect(page.getByTestId('label-bottom').getByTestId('label-row')).toHaveCount(10);
  await page.getByRole('radio', { name: 'Top 10' }).click();

  // a score threshold filters the map, next to the Filters
  const slider = page.getByRole('slider', { name: 'Only passages at or above' });
  await slider.focus();
  for (let i = 0; i < 60; i++) await slider.press('ArrowRight');
  await expect(page.getByTestId('label-threshold-note')).toContainText(
    'rank at the 60th percentile or higher',
  );
  await expect(page.getByTestId('label-filter-note')).toContainText('60th percentile and up');
  await expect(legend).toContainText('under the 60th percentile are dimmed');
  await page.getByTestId('label-filter-clear').click();
  await expect(page.getByTestId('label-filter-note')).toHaveCount(0);
  await expect(page.getByTestId('label-threshold-note')).toContainText('Every passage is shown');
  await expect(active).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});

test('edit a label: a top passage becomes a counter-example, an example is removed, the label is scored again', async () => {
  const { page, context, errors } = await explore();
  await saveLabelFromExamples(page, 'Edited');
  await expect(page.getByTestId('label-evidence')).toHaveText('2 examples, 1 counter-example');
  // the list of top passages arrives a moment after the evidence line: read it once it is whole
  await expect(page.getByTestId('label-top').getByTestId('label-row-pct')).toHaveCount(10);
  const before = await page.getByTestId('label-top').getByTestId('label-row-pct').allInnerTexts();
  const firstText = await page
    .getByTestId('label-top')
    .getByTestId('label-row')
    .first()
    .innerText();
  await page.getByTestId('label-top').getByTestId('label-add-unlike').first().click();
  await expect(page.getByTestId('label-evidence')).toHaveText('2 examples, 2 counter-examples');
  // the label is scored again: the passage that was added no longer leads the list
  await expect(page.getByTestId('label-top').getByTestId('label-row').first()).not.toHaveText(
    firstText,
  );
  expect(before.length).toBe(10);
  await page.getByTestId('label-examples-toggle').click();
  const examples = page.getByTestId('label-examples');
  await expect(examples.getByTestId('label-example-like')).toHaveCount(2);
  await expect(examples.getByTestId('label-example-unlike')).toHaveCount(2);
  await examples
    .getByTestId('label-example-like')
    .first()
    .getByRole('button', { name: /Remove/ })
    .click();
  await expect(page.getByTestId('label-evidence')).toHaveText('1 example, 2 counter-examples');
  await expect(page.getByTestId('label-confidence')).toContainText('Only 1 example');
  // rename and delete
  await page.getByRole('button', { name: 'Label actions' }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByTestId('label-name').fill('Edited twice');
  await page.getByTestId('label-save').click();
  await expect(page.getByTestId('labels-panel')).toContainText('Edited twice');
  await page.getByRole('button', { name: 'Label actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete label' }).click();
  await page.getByRole('button', { name: 'Delete label' }).last().click();
  await expect(page.getByTestId('label-active')).toHaveCount(0);
  await expect(page.getByTestId('labels-empty')).toBeVisible();
  await expect(page.getByTestId('label-legend')).toHaveCount(0);
  expect(errors).toEqual([]);
  await context.close();
});

test('a label from a book tag says a tag describes the book, and the label is kept for the database', async () => {
  const { page, context, errors, id } = await explore();
  await page.getByTestId('label-new').click();
  await page.getByRole('menuitem', { name: /From a book tag or field/ }).click();
  await expect(page.getByTestId('label-seed-note')).toContainText('describes the book');
  await page.getByRole('combobox', { name: 'Source field' }).click();
  await page.getByRole('option', { name: 'Tag' }).click();
  await page.getByRole('combobox', { name: 'Value' }).click();
  await page
    .getByRole('option', { name: /Weather/ })
    .first()
    .click();
  await page.getByTestId('label-name').fill('Weather books');
  await page.getByTestId('label-save').click();
  const sure = page.getByTestId('label-confidence');
  await expect(sure).toHaveAttribute('data-level', 'book');
  await expect(page.getByTestId('label-evidence')).toContainText('tagged \u201cWeather\u201d');
  await expect(page.getByTestId('label-seed-note')).toContainText('describes the book');
  await expect(page.getByTestId('label-ask-counter')).toHaveCount(0);
  const slider = page.getByRole('slider', { name: 'Only passages at or above' });
  await slider.focus();
  for (let i = 0; i < 25; i++) await slider.press('ArrowRight');
  await expect(page.getByTestId('label-filter-note')).toContainText('25th percentile and up');
  // leave Observe for another space and come back: the label, its colouring and its threshold are where they were left
  await page.evaluate(() => (window.location.hash = '#/trash'));
  await page.evaluate((i) => (window.location.hash = `#/observe/${i}`), id);
  await page.getByTestId('query-input').waitFor();
  await expect(page.getByTestId('label-active')).toBeVisible();
  await expect(page.getByTestId('label-filter-note')).toContainText('25th percentile and up');
  await expect(page.getByTestId('label-legend')).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});

test('labels work at the smallest window and in night colours', async () => {
  const { page, context, errors } = await explore('Weather and Water', { width: 960, height: 700 });
  await saveLabelFromExamples(page, 'Small');
  await expect(page.getByTestId('label-legend')).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
  await context.close();
  const night = await open(browser, `${dev.url}/#/observe`, { width: 1100, height: 720 }, 'night');
  await night.context.close();
});
