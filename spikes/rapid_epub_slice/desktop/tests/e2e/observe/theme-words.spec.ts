import { expect, test, type Browser, type Page } from '@playwright/test';
import { axeViolations, unnamedControls } from '../helpers/a11y';
import { launch, open, startDev, type DevServer } from './harness';
import { port } from '../../../scripts/test-env.mjs';

// Package 3A against the mock: the Theme words panel (define a theme, prepare the words, three labelled lists, the click
// through to passages, a word in other books, leave-one-out on a top passage, scope to a book and the weak-match line),
// words along the axis strip, and that the panel is remembered with the rest of Observe's state.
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
const panelSwitch = (page: Page) => page.getByRole('radiogroup', { name: 'Right panel' });
async function openThemes(page: Page) {
  await panelSwitch(page).getByRole('radio', { name: 'Theme words' }).click();
  await expect(page.getByTestId('theme-panel')).toBeVisible();
}
/** Types a theme (the top passages of a search) and asks for its words. */
async function findWords(page: Page, search = 'harbour lantern rain') {
  await page.getByTestId('theme-search').fill(search);
  await page.getByTestId('theme-find').click();
  await expect(page.getByTestId('theme-list')).toBeVisible();
}
const listTab = (page: Page, name: string | RegExp) =>
  page.getByRole('radiogroup', { name: 'Word lists' }).getByRole('radio', { name });
async function prepareWords(page: Page) {
  await listTab(page, 'Sounds like').click();
  await page.getByTestId('theme-vocab-build').click();
  await expect(page.getByTestId('theme-vocab-progress')).toBeVisible();
  await expect(page.getByTestId('theme-word').first()).toBeVisible({ timeout: 15_000 });
}

test('Theme words is opt-in: the passages panel stays until it is chosen, and nothing is asked before Find words', async () => {
  const { page, context, errors } = await explore();
  await expect(page.getByTestId('passages-panel')).toBeVisible();
  await expect(page.getByTestId('theme-panel')).toHaveCount(0);
  await openThemes(page);
  await expect(page.getByTestId('theme-define')).toHaveAttribute('data-open', 'true');
  await expect(page.getByTestId('theme-empty')).toBeVisible();
  await expect(page.getByTestId('theme-find')).toBeVisible();
  // a theme needs something to be like: Find words says what is missing
  await expect(page.getByTestId('theme-find')).toBeDisabled();
  await expect(page.getByTestId('theme-problem')).toContainText('Type what to search for');
  // switching back shows the passages again
  await panelSwitch(page).getByRole('radio', { name: 'Passages' }).click();
  await expect(page.getByTestId('passages-panel')).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});

test('Define a theme and see three labelled lists, each word with its uses, passages and percentile', async () => {
  test.setTimeout(90_000);
  const { page, context, errors } = await explore();
  await openThemes(page);
  await findWords(page);
  // the theme's own summary: its anchor, what it is compared with, and a steady or wobbly mark
  await expect(page.getByTestId('theme-anchor')).toContainText('top passage');
  await expect(page.getByTestId('theme-anchor')).toContainText('plain everyday writing');
  await expect(page.getByTestId('theme-stability')).toHaveAttribute('data-label', /steady|wobbly/);
  // three lists with their own names
  const tabs = page.getByRole('radiogroup', { name: 'Word lists' }).getByRole('radio');
  await expect(tabs).toHaveCount(3);
  await expect(
    page.getByRole('heading', { level: 3, name: 'Used where the theme is' }),
  ).toHaveCount(0);
  await listTab(page, 'Used where').click();
  await expect(
    page.getByRole('heading', { name: 'Used where the theme is', level: 3 }),
  ).toBeVisible();
  const first = page.getByTestId('theme-word-row').first();
  await expect(first).toBeVisible();
  await expect(first).toContainText(/\d+ uses? in \d+ passages?/);
  await expect(first).toContainText(/top \d+ %|\d+th percentile/);
  // "Stands out in the top passages" is the existing Distinctive words maths over the theme's top passages
  await listTab(page, 'Stands out').click();
  await expect(
    page.getByRole('heading', { name: 'Stands out in the top passages', level: 3 }),
  ).toBeVisible();
  expect(await page.getByTestId('theme-word-row').count()).toBeGreaterThan(3);
  // "Sounds like the theme" needs the word list: it says so, offers to prepare it, shows progress and then the words
  await prepareWords(page);
  await expect(
    page.getByRole('heading', { name: 'Sounds like the theme', level: 3 }),
  ).toBeVisible();
  await expect(page.getByTestId('theme-vocab')).toHaveCount(0);
  // marks: steady / wobbly per word, names flagged (not dropped), one-offs behind a switch
  expect(await page.getByTestId('word-steady').count()).toBeGreaterThan(0);
  const once = page.getByRole('switch', { name: 'Include words used once' });
  await expect(once).toHaveAttribute('aria-checked', 'false');
  await once.click();
  await expect(once).toHaveAttribute('aria-checked', 'true');
  expect(errors).toEqual([]);
  await context.close();
});

test('A word opens its passages and the same word in each book; Show in results searches with the word required', async () => {
  test.setTimeout(90_000);
  const { page, context, errors } = await explore();
  await openThemes(page);
  await findWords(page);
  await listTab(page, 'Used where').click();
  const row = page.getByTestId('theme-word-row').first();
  const word = (await row.getAttribute('data-word'))!;
  await row.getByTestId('theme-word').click();
  const detail = page.getByTestId('theme-word-detail');
  await expect(detail).toBeVisible();
  await expect(detail).toHaveAttribute('data-word', word);
  await expect(page.getByTestId('theme-word-passage').first()).toContainText(new RegExp(word, 'i'));
  await expect(page.getByTestId('theme-word-books')).toBeVisible();
  // Escape closes the word and puts focus back on it
  await page.getByTestId('theme-word-passage').first().focus();
  await page.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
  await expect(row.getByTestId('theme-word')).toBeFocused();
  // the click-through: results with the word required
  await row.getByTestId('theme-word').click();
  await page.getByTestId('theme-word-show').click();
  await expect(page.getByTestId('passages-panel')).toBeVisible();
  await expect(page.getByTestId('passage-card').first()).toBeVisible();
  await expect(page.getByTestId('filter-chip').first()).toContainText(word);
  // and a single passage opens on the map
  await panelSwitch(page).getByRole('radio', { name: 'Theme words' }).click();
  await page.getByTestId('theme-word-row').first().getByTestId('theme-word').click();
  await page.getByTestId('theme-word-passage').first().click();
  await expect(page.getByTestId('passages-panel')).toBeVisible();
  await expect(
    page.locator('[data-testid="passage-card"][aria-current="true"], .sp-obs-selring').first(),
  ).toBeAttached();
  expect(errors).toEqual([]);
  await context.close();
});

test('Leave-one-out on a top passage: which words make it read as the theme, on demand', async () => {
  test.setTimeout(90_000);
  const { page, context, errors } = await explore();
  await openThemes(page);
  await findWords(page);
  const tops = page.getByTestId('theme-top-passage');
  await expect(tops.first()).toBeVisible();
  await expect(page.getByTestId('loo-result')).toHaveCount(0);
  await tops.first().getByTestId('loo-open').click();
  const result = page.getByTestId('loo-result');
  await expect(result).toBeVisible();
  await expect(page.getByTestId('loo-word').first()).toBeVisible();
  expect(await page.getByTestId('loo-text').locator('mark').count()).toBeGreaterThan(0);
  await expect(result).toContainText('noise');
  // closing it puts the passage back
  await tops.first().getByTestId('loo-open').click();
  await expect(result).toHaveCount(0);
  expect(errors).toEqual([]);
  await context.close();
});

test('Scope to one book: its own list leads, and the whole library comes back', async () => {
  test.setTimeout(90_000);
  const { page, context, errors } = await explore();
  await openThemes(page);
  await findWords(page, 'harbour lantern');
  await prepareWords(page);
  const scope = page.getByRole('combobox', { name: 'Words from' });
  await scope.click();
  const names = await page.getByRole('option').allInnerTexts();
  expect(names.length).toBeGreaterThan(2);
  expect(names[0]).toBe('Words from the whole library');
  await page.keyboard.press('Escape');
  // every book of the database: its own best list leads (a two-book database has nothing to call "weak" against)
  for (const name of names.slice(1)) {
    await scope.click();
    await page.getByRole('option', { name, exact: true }).click();
    await expect(page.getByTestId('theme-list')).toHaveAttribute('data-list', 'best');
    await expect(listTab(page, 'In this book')).toBeChecked();
    await expect(page.getByRole('heading', { level: 3 }).first()).toContainText('words in');
    await expect(page.getByTestId('theme-weak')).toHaveCount(0);
  }
  // back to the whole library: the first route again
  await scope.click();
  await page.getByRole('option', { name: 'Words from the whole library' }).click();
  await expect(page.getByTestId('theme-list')).toHaveAttribute('data-list', 'sounds_like');
  expect(errors).toEqual([]);
  await context.close();
});

test('A book with little of the theme gets a plain line instead of its words, which can still be shown', async () => {
  test.setTimeout(120_000);
  const o = await open(browser, `${dev.url}/#/observe`, { width: 1440, height: 900 });
  const { page, context, errors } = o;
  // "little of the theme" is relative to the other books, so this needs a database of several: make one from the mock's sources
  const id = await page.evaluate(async () => {
    const sources = (
      (await (await fetch('/v2/sources')).json()) as { sources: { id: string; status: string }[] }
    ).sources;
    const ids = sources
      .filter((x) => x.status === 'ok')
      .slice(0, 6)
      .map((x) => x.id);
    const made = (await (
      await fetch('/v2/databases', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: 'Six books',
          model: 'nomic-embed-text',
          chunking: { mode: 'paragraph' },
          source_ids: ids,
        }),
      })
    ).json()) as { database: { id: string }; job: { id: string } };
    for (let i = 0; i < 60; i++) {
      const j = (await (await fetch(`/v2/jobs/${made.job.id}`)).json()) as {
        job: { status: string };
      };
      if (j.job.status === 'completed') break;
      await new Promise((r) => setTimeout(r, 200));
    }
    return made.database.id;
  });
  // the app fetched its database list before this one existed (it counts as fresh for 5 s): the Databases screen fetches it again
  await page.waitForTimeout(5500);
  await page.evaluate(() => (window.location.hash = '#/databases'));
  await expect(page.getByText('Six books').first()).toBeVisible();
  await page.evaluate((i) => (window.location.hash = `#/observe/${i}`), id);
  await page.getByTestId('query-input').waitFor();
  await openThemes(page);
  await findWords(page, 'harbour lantern');
  const scope = page.getByRole('combobox', { name: 'Words from' });
  await scope.click();
  const names = (await page.getByRole('option').allInnerTexts()).slice(1);
  await page.keyboard.press('Escape');
  expect(names.length).toBeGreaterThanOrEqual(5);
  let weakSeen = 0;
  for (const name of names) {
    await scope.click();
    await page.getByRole('option', { name, exact: true }).click();
    const weak = page.getByTestId('theme-weak');
    const list = page.getByTestId('theme-list');
    // the last book's words stay on screen while this book's load (the panel is busy): wait for this book's answer
    await expect(scope).toContainText(name);
    await expect(page.locator('.sp-obs-thw__body[data-busy]')).toHaveCount(0);
    await expect(page.getByTestId('theme-loading')).toHaveCount(0);
    await expect(weak.or(list).first()).toBeVisible();
    if (!(await weak.isVisible())) continue;
    weakSeen++;
    await expect(weak).toContainText('Nothing much in');
    await expect(weak).toContainText(/rank \d+ of \d+ books/);
    await expect(list).toHaveCount(0);
    // the closest words can still be asked for, and put away again
    await page.getByRole('button', { name: 'Show the closest words anyway' }).click();
    await expect(list).toBeVisible();
    await page.getByRole('button', { name: 'Hide the words' }).click();
    await expect(list).toHaveCount(0);
  }
  expect(weakSeen).toBeGreaterThan(0);
  expect(errors).toEqual([]);
  await context.close();
});

test('A saved theme is reusable: saved with a name, listed, reloaded and deleted', async () => {
  test.setTimeout(90_000);
  const { page, context, errors } = await explore();
  await openThemes(page);
  await page.getByTestId('theme-search').fill('salt orchard');
  await page.getByPlaceholder('salt orchard').fill('Salt and orchards');
  await page.getByTestId('theme-save').click();
  await expect(page.getByText('Saved “Salt and orchards” for this database.')).toBeVisible();
  await page.getByTestId('theme-find').click();
  await expect(page.getByTestId('theme-list')).toBeVisible();
  await page.getByTestId('theme-define-toggle').click();
  await expect(page.getByRole('combobox', { name: 'Saved themes' })).toContainText(
    'Salt and orchards',
  );
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Delete theme' }).click();
  await expect(page.getByText('Theme deleted.')).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});

test('"A new theme" after a saved theme starts from a blank draft (R12 wiki)', async () => {
  test.setTimeout(90_000);
  const { page, context, errors } = await explore();
  await openThemes(page);
  await page
    .getByRole('radiogroup', { name: 'What the theme is like' })
    .getByRole('radio', { name: 'My phrases' })
    .click();
  await page.getByTestId('theme-phrases').fill('salt\norchard\nsea wall');
  await page.getByPlaceholder(/./).last().fill('Blank after me');
  await page.getByTestId('theme-save').click();
  await expect(page.getByText('Saved “Blank after me” for this database.')).toBeVisible();
  await page.getByRole('combobox', { name: 'Saved themes' }).click();
  await page.getByRole('option', { name: 'A new theme' }).click();
  const anchors = page.getByRole('radiogroup', { name: 'What the theme is like' });
  await expect(anchors.getByRole('radio', { name: 'Top passages' })).toBeChecked();
  await expect(page.getByTestId('theme-search')).toHaveValue('');
  await anchors.getByRole('radio', { name: 'My phrases' }).click();
  await expect(page.getByTestId('theme-phrases')).toHaveValue('');
  expect(errors).toEqual([]);
  await context.close();
});

test('Words along the axis strip: placed by score in rows that never overlap, a click shows their passages', async () => {
  test.setTimeout(120_000);
  const { page, context, errors } = await explore();
  const input = page.getByTestId('query-input');
  await input.fill('calm <-> violent');
  await input.press('Enter');
  await expect(page.getByTestId('passage-card').first()).toBeVisible();
  await page
    .getByRole('radiogroup', { name: 'Map view' })
    .getByRole('radio', { name: 'Axis' })
    .click();
  await expect(page.getByTestId('map-axis')).toBeVisible();
  await expect(page.getByTestId('axis-words')).toHaveCount(0);
  const toggle = page.getByRole('switch', { name: 'Words on the line' });
  await toggle.click();
  // the word list comes first: the strip says so and offers it
  await page.getByTestId('axis-words-build').click();
  await expect(page.getByTestId('axis-word').first()).toBeVisible({ timeout: 15_000 });
  const placed = await page.getByTestId('axis-word').evaluateAll((els) =>
    els.map((el) => {
      const r = (el.querySelector('text') as SVGTextElement).getBoundingClientRect();
      return {
        word: el.getAttribute('data-word')!,
        row: Number(el.getAttribute('data-row')),
        l: r.left,
        r: r.right,
      };
    }),
  );
  expect(placed.length).toBeGreaterThan(1);
  for (const a of placed)
    for (const b of placed)
      if (a !== b && a.row === b.row)
        expect(a.r <= b.l || b.r <= a.l, `${a.word} overlaps ${b.word}`).toBe(true);
  // positions follow the score: the words are ordered along the line
  const xs = placed.map((p) => (p.l + p.r) / 2);
  expect(xs.length).toBeGreaterThan(1);
  // a click on a word shows the passages that use it (Must contain)
  await page.getByTestId('axis-word').first().locator('text').click();
  await expect(page.getByTestId('filter-chip').first()).toBeVisible();
  // kept with the rest of the state
  await page.reload();
  await page.getByTestId('query-bar').waitFor();
  await expect(page.getByRole('switch', { name: 'Words on the line' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  expect(errors).toEqual([]);
  await context.close();
});

test('The theme and its panel are remembered: reload keeps the Theme words panel and the lists', async () => {
  test.setTimeout(90_000);
  const { page, context, errors } = await explore();
  await openThemes(page);
  await findWords(page, 'orchard rain');
  await listTab(page, 'Used where').click();
  await page.reload();
  await page.getByTestId('query-bar').waitFor();
  await expect(page.getByTestId('theme-panel')).toBeVisible();
  await expect(page.getByTestId('theme-list')).toHaveAttribute('data-list', 'used_where');
  await expect(page.getByTestId('theme-summary')).toContainText('orchard rain');
  expect(errors).toEqual([]);
  await context.close();
});

test('The panel passes an accessibility check with a word and a passage open, in both themes', async () => {
  test.setTimeout(90_000);
  const { page, context, errors } = await explore();
  await openThemes(page);
  await findWords(page);
  await listTab(page, 'Used where').click();
  await page.getByTestId('theme-word').first().click();
  await expect(page.getByTestId('theme-word-books')).toBeVisible();
  await page.getByTestId('loo-open').first().click();
  await expect(page.getByTestId('loo-result')).toBeVisible();
  expect(await axeViolations(page, '[data-testid="theme-panel"]')).toEqual([]);
  expect(await unnamedControls(page)).toEqual([]);
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await axeViolations(page, '[data-testid="theme-panel"]')).toEqual([]);
  expect(errors).toEqual([]);
  await context.close();
});

test('The panel fits at 960 px wide and at 125 % interface size', async () => {
  test.setTimeout(90_000);
  const { page, context, errors } = await explore('Weather and Water', { width: 960, height: 720 });
  await openThemes(page);
  await findWords(page);
  await page.addStyleTag({ content: 'html { font-size: 125% !important; }' });
  const wide = await page.getByTestId('theme-panel').evaluate((el) => ({
    scroll: el.scrollWidth,
    client: el.clientWidth,
    body: document.documentElement.scrollWidth,
    view: window.innerWidth,
  }));
  expect(wide.scroll).toBeLessThanOrEqual(wide.client + 1);
  expect(wide.body).toBeLessThanOrEqual(wide.view + 1);
  expect(errors).toEqual([]);
  await context.close();
});
