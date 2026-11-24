import { expect, test, type Browser, type Page } from '@playwright/test';
import { launch, open, startDev, type DevServer } from './harness';
import { port } from '../../../scripts/test-env.mjs';

// The arrangement switch ("Similar together" / "Broad spread") against the mock: both ways, the quiet status while the
// layout is computed, what is hidden in the similarity layout (the corner marker, the axis arrow), and that a selection
// and the remembered choice survive. The mock's layout time comes from ?mockLayoutMs= (instant when absent).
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

async function explore(layoutMs = 0, size = { width: 1440, height: 900 }) {
  const query = layoutMs > 0 ? `?mockLayoutMs=${layoutMs}` : '';
  const o = await open(browser, `${dev.url}/${query}#/observe`, size);
  const id = await o.page.evaluate(async () => {
    const r = await fetch('/v2/databases');
    const j = (await r.json()) as { databases: { id: string; title: string }[] };
    return j.databases.find((d) => d.title === 'Weather and Water')!.id;
  });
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
const radio = (page: Page, name: string) =>
  page.getByRole('radiogroup', { name: 'Map arrangement' }).getByRole('radio', { name });
async function noWebgl(page: Page): Promise<boolean> {
  return (await page.getByTestId('map-3d').count()) === 0;
}

test('both arrangements: switching moves the dots, hides the corner marker, and keeps the selection', async () => {
  const { page, context, errors } = await explore();
  await ask(page, 'rain');
  if (await noWebgl(page)) {
    await context.close();
    return; // no WebGL here
  }
  const map = page.getByTestId('map-3d');
  await expect(radio(page, 'Similar together')).toBeChecked();
  await expect(map).toHaveAttribute('data-layout', 'umap');
  await expect(page.getByTestId('gizmo')).toHaveCount(0);
  await page.getByTestId('passage-card').nth(2).click();
  await expect(page.getByTestId('passage-card').nth(2)).toHaveAttribute('aria-current', 'true');
  const target = async () => map.getAttribute('data-target');
  await radio(page, 'Broad spread').click();
  await expect(map).toHaveAttribute('data-layout', 'pca');
  await expect(page.getByTestId('gizmo')).toBeVisible();
  await expect(page.getByTestId('passage-card').nth(2)).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('.sp-obs-selring')).toHaveCount(1);
  await radio(page, 'Similar together').click();
  await expect(map).toHaveAttribute('data-layout', 'umap');
  await expect(page.getByTestId('passage-card').nth(2)).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('.sp-obs-selring')).toHaveCount(1);
  expect(await target()).toBeTruthy();
  expect(errors).toEqual([]);
  await context.close();
});

test('the choice is remembered for this database across a reload', async () => {
  const { page, context, errors } = await explore();
  await radio(page, 'Broad spread').click();
  await expect(radio(page, 'Broad spread')).toBeChecked();
  await page.reload();
  await page.getByTestId('query-input').waitFor();
  await expect(radio(page, 'Broad spread')).toBeChecked();
  if (!(await noWebgl(page)))
    await expect(page.getByTestId('map-3d')).toHaveAttribute('data-layout', 'pca');
  expect(errors).toEqual([]);
  await context.close();
});

test('while the layout is computed the map stays on the broad spread, a quiet status counts up, then it swaps', async () => {
  const { page, context, errors } = await explore(2500);
  const status = page.getByTestId('map-job-card');
  await expect(status).toContainText(/Arranging passages/);
  if (!(await noWebgl(page)))
    await expect(page.getByTestId('map-3d')).toHaveAttribute('data-layout', 'pca');
  await expect(status).toContainText(/\d+ %/, { timeout: 5000 });
  await expect(status).toHaveCount(0, { timeout: 10_000 });
  if (!(await noWebgl(page)))
    await expect(page.getByTestId('map-3d')).toHaveAttribute('data-layout', 'umap');
  expect(errors).toEqual([]);
  await context.close();
});

test('an axis query has no arrow in Similar together, and says why; Broad spread has it', async () => {
  const { page, context, errors } = await explore();
  await ask(page, 'calm <-> violent');
  if (await noWebgl(page)) {
    await context.close();
    return; // no WebGL here
  }
  await expect(page.getByTestId('axis-3d')).toHaveCount(0);
  const note = page.getByTestId('axis-hidden-note');
  await expect(note).toBeVisible();
  await expect(note).toHaveAttribute('title', /no arrow is drawn/);
  // the note must not hide under the map tools in the corner
  const nb = await note.boundingBox();
  const tb = await page.getByRole('toolbar', { name: 'View controls' }).boundingBox();
  expect(nb && tb).toBeTruthy();
  const apart =
    nb!.x >= tb!.x + tb!.width ||
    nb!.x + nb!.width <= tb!.x ||
    nb!.y >= tb!.y + tb!.height ||
    nb!.y + nb!.height <= tb!.y;
  expect(apart).toBe(true);
  // the colours still follow the axis
  await expect(page.getByTestId('legend-axis')).toContainText('calm');
  await radio(page, 'Broad spread').click();
  await expect(page.getByTestId('axis-3d')).toBeVisible();
  await expect(page.getByTestId('axis-hidden-note')).toHaveCount(0);
  expect(errors).toEqual([]);
  await context.close();
});

test('the switch fits the smallest window without overlapping its neighbours', async () => {
  const { page, context, errors } = await explore(0, { width: 960, height: 700 });
  const box = await page.getByTestId('layout-switch').boundingBox();
  const bar = await page.locator('.sp-obs-viewer__top').boundingBox();
  expect(box && bar && box.x >= bar.x - 1 && box.x + box.width <= bar.x + bar.width + 1).toBe(true);
  expect(errors).toEqual([]);
  await context.close();
});

// The map is the point of the screen: with Filters closed it keeps most of the window's height at every size, the page
// does not scroll, and the toolbar stays on one line. Heights are of the 3D stage, with and without a query run.
for (const [width, height, stage] of [
  [1440, 900, 480],
  [1280, 770, 360],
  [1100, 720, 280],
  [960, 600, 200],
] as const) {
  test(`the map stage is at least ${stage}px tall at ${width}x${height}, with no page scroll`, async () => {
    const { page, context, errors } = await explore(0, { width, height });
    const measure = () =>
      page.evaluate(() => {
        const rect = (s: string) => document.querySelector(s)!.getBoundingClientRect();
        const scrollers = Array.from(
          document.querySelectorAll<HTMLElement>('.sp-screen__body, .sp-obs'),
        )
          .filter((e) => e.scrollHeight > e.clientHeight + 1)
          .map((e) => e.className);
        return {
          stage: Math.round(rect('.sp-obs-stage').height),
          top: Math.round(rect('.sp-obs-viewer__top').height),
          scrollers,
        };
      });
    const idle = await measure();
    expect(idle.stage, `stage before a query at ${width}x${height}`).toBeGreaterThanOrEqual(stage);
    expect(idle.scrollers).toEqual([]);
    expect(idle.top, 'the viewer toolbar is one row').toBeLessThan(50);
    await ask(page, 'rain');
    // the legend may take a second line once a query is run, so the floor is a little lower
    expect(
      (await measure()).stage,
      `stage with results at ${width}x${height}`,
    ).toBeGreaterThanOrEqual(stage - 10);
    expect(errors).toEqual([]);
    await context.close();
  });
}
