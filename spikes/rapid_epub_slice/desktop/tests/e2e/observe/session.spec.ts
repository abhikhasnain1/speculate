import { expect, test, type Browser, type Page } from '@playwright/test';
import { has3d, launch, open, startDev, type DevServer } from './harness';
import { port } from '../../../scripts/test-env.mjs';

// Observe keeps where you were (the database, view, query, filters, selection and 3D camera) when you leave for another
// space and come back; the arrangement switch has its words; and Filters at the smallest window leave the map visible.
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

async function explore(size = { width: 1440, height: 900 }) {
  const o = await open(browser, url('/observe'), size);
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

test('leaving for another space and coming back lands on the same database, view, query and selection', async () => {
  const { page, context, id, errors } = await explore();
  await view(page, 'Positions').click();
  const input = page.getByTestId('query-input');
  await input.fill('rain');
  await input.press('Enter');
  await page.getByTestId('must-input').fill('the');
  await page.getByTestId('must-input').press('Enter');
  const cards = page.getByTestId('passage-card');
  await expect(cards.first()).toBeVisible();
  await cards.nth(1).click();
  const picked = await cards.nth(1).getAttribute('data-chunk-id');
  await page.evaluate(() => (window.location.hash = '#/sources'));
  await expect(page.getByTestId('query-input')).toHaveCount(0);
  // the rail's Observe button goes to plain /observe: that is where Observe was left
  await page.evaluate(() => (window.location.hash = '#/observe'));
  await expect(page.getByTestId('query-input')).toBeVisible();
  expect(page.url()).toContain(`#/observe/${id}`);
  await expect(view(page, 'Positions')).toBeChecked();
  await expect(page.getByTestId('query-input')).toHaveValue('rain');
  await expect(page.getByTestId('must-input')).toHaveValue('the');
  await expect(
    page.locator(`[data-testid="passage-card"][data-chunk-id="${picked}"]`),
  ).toHaveAttribute('aria-current', 'true');
  expect(errors).toEqual([]);
  await context.close();
});

test('the chooser stays reachable on purpose, and a restart keeps the place', async () => {
  const { page, context, id } = await explore();
  await view(page, 'Overview').click();
  await page.reload();
  await expect(page.getByTestId('query-input')).toBeVisible();
  await expect(view(page, 'Overview')).toBeChecked();
  await page.evaluate(() => (window.location.hash = '#/observe'));
  await expect(page.getByTestId('query-input')).toBeVisible();
  expect(page.url()).toContain(`#/observe/${id}`);
  // the chooser is asked for on purpose, and plain /observe then stays there until a database is opened
  await page.getByTestId('choose-database').click();
  await expect(page.getByText('Choose an embedding database to query')).toBeVisible();
  await page.evaluate(() => (window.location.hash = '#/sources'));
  await page.evaluate(() => (window.location.hash = '#/observe'));
  await expect(page.getByText('Choose an embedding database to query')).toBeVisible();
  await context.close();
});

test('a deleted database falls back to the chooser', async () => {
  const { page, context } = await explore();
  await page.evaluate(() => (window.location.hash = '#/sources'));
  await page.evaluate(() => {
    const key = 'speculate.observe.v1';
    const raw = JSON.parse(localStorage.getItem(key) ?? '{}');
    raw.state = { ...(raw.state ?? {}), lastRoute: '/observe/edb_gone' };
    localStorage.setItem(key, JSON.stringify(raw));
  });
  await page.reload();
  await page.evaluate(() => (window.location.hash = '#/observe'));
  await expect(page.getByTestId('query-input')).toHaveCount(0);
  await expect(page.getByText('Choose an embedding database to query')).toBeVisible();
  await context.close();
});

test('the 3D camera comes back where it was left', async () => {
  const { page, context, id } = await explore();
  if (!(await has3d(page))) {
    await context.close();
    return; // no WebGL here
  }
  const map = page.getByTestId('map-3d');
  const box = (await map.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 40, { steps: 8 });
  await page.mouse.up();
  const read = () => map.getAttribute('data-quat');
  const turned = await read();
  await page.waitForTimeout(900); // the camera is remembered a moment after it rests
  await page.evaluate(() => (window.location.hash = '#/sources'));
  await page.evaluate((i) => (window.location.hash = `#/observe/${i}`), id);
  await expect(page.getByTestId('map-3d')).toBeVisible();
  await expect(page.getByTestId('map-3d')).toHaveAttribute('data-quat', turned!);
  await context.close();
});

test('the arrangement switch keeps its words until there is no room, and names the method', async () => {
  const wide = await explore({ width: 1280, height: 770 });
  const group = wide.page.getByRole('radiogroup', { name: 'Map arrangement' });
  await expect(group).toContainText('Similar together');
  await expect(group).toContainText('Broad spread');
  await expect(group.getByRole('radio', { name: 'Broad spread' })).toHaveAttribute('title', /PCA/);
  await expect(group.getByRole('radio', { name: 'Similar together' })).toHaveAttribute(
    'title',
    /UMAP/,
  );
  const bar = await wide.page.locator('.sp-obs-viewer__top').boundingBox();
  expect(bar!.height).toBeLessThan(50); // still one row
  await wide.context.close();

  const full = await explore({ width: 1440, height: 900 });
  await expect(full.page.getByTestId('layout-method')).toHaveText('UMAP');
  await full.page.getByRole('radio', { name: 'Broad spread' }).click();
  await expect(full.page.getByTestId('layout-method')).toHaveText('PCA');
  await full.context.close();

  const small = await explore({ width: 960, height: 600 });
  const icons = small.page.getByRole('radiogroup', { name: 'Map arrangement' });
  await expect(icons.getByRole('radio', { name: 'Similar together (UMAP)' })).toBeVisible();
  await expect(icons.getByRole('radio', { name: 'Broad spread (PCA)' })).toBeVisible();
  const row = await small.page.locator('.sp-obs-viewer__top').boundingBox();
  expect(row!.height).toBeLessThan(50);
  await small.context.close();
});

test('Filters start closed, the choice is remembered, and open at 960x600 they leave the map visible', async () => {
  const { page, context } = await explore({ width: 960, height: 600 });
  await expect(page.getByTestId('filters-toggle')).toHaveAttribute('aria-expanded', 'false');
  const stage = page.locator('.sp-obs-stage');
  const before = (await stage.boundingBox())!;
  await page.getByTestId('filters-toggle').click();
  const body = (await page.locator('.sp-flt__body').boundingBox())!;
  const after = (await stage.boundingBox())!;
  expect(after.height).toBeGreaterThanOrEqual(before.height - 1); // the map is not squeezed
  expect(body.height).toBeLessThanOrEqual(after.height * 0.6); // and the panel does not cover it
  await page.reload();
  await expect(page.getByTestId('query-input')).toBeVisible();
  await expect(page.getByTestId('filters-toggle')).toHaveAttribute('aria-expanded', 'true');
  await page.getByTestId('filters-toggle').click();
  await page.reload();
  await expect(page.getByTestId('filters-toggle')).toHaveAttribute('aria-expanded', 'false');
  await context.close();
});
