import { expect, test, type Browser, type Page } from '@playwright/test';
import { launch, open, startDev, type DevServer } from './harness';
import { port } from '../../../scripts/test-env.mjs';

// Map appearance: the popover changes the 3D map and the Positions view, the choice survives a reload, and Reset undoes it.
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

async function openDb(page: Page) {
  const id = await page.evaluate(async () => {
    const r = await fetch('/v2/databases');
    const j = (await r.json()) as { databases: { id: string; title: string }[] };
    return j.databases.find((d) => d.title === 'Weather and Water')!.id;
  });
  await page.goto(url(`/observe/${id}`));
  await page.getByTestId('query-input').waitFor();
}

async function ask(page: Page, text: string) {
  const input = page.getByTestId('query-input');
  await input.fill(text);
  await input.press('Enter');
  await expect(page.getByTestId('passage-card').first()).toBeVisible();
}

/** How many pixels of the 3D canvas are close to pure red (the plain points, once they are set to red). */
async function redPixels(page: Page): Promise<number> {
  const png = (await page.getByTestId('map-3d').locator('canvas').screenshot()).toString('base64');
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i]! > 190 && d[i + 1]! < 90 && d[i + 2]! < 90) n++;
    return n;
  }, png);
}

async function pick(page: Page, name: string) {
  await page.getByTestId(name).click();
}

test('the appearance popover changes the 3D map and the Positions view, survives a reload, and resets', async () => {
  const { page, context, errors } = await open(browser, url('/observe'));
  await openDb(page);
  const has3d = (await page.getByTestId('map-3d').count()) > 0;
  await ask(page, 'rain');
  const explorer = page.getByTestId('explorer');
  const rankVar = () => explorer.evaluate((el) => el.style.getPropertyValue('--obs-rank-1'));
  const first = await rankVar();

  await page.getByTestId('map-appearance-open').click();
  await expect(page.getByTestId('map-appearance')).toBeVisible();
  await pick(page, 'gradient-ember');
  await pick(page, 'shape-diamond');
  await page.getByRole('button', { name: 'Selection ring: Teal' }).click();
  await page.getByRole('button', { name: 'Hover ring: Gold' }).click();
  await page.getByRole('button', { name: 'Plain points: Red' }).click();
  await page.keyboard.press('Escape');

  // Applied in the 3D map: another gradient, diamond markers, the colours as properties, the legend follows.
  expect(await rankVar()).not.toBe(first);
  expect(await explorer.evaluate((el) => el.style.getPropertyValue('--obs-sel'))).toBe('#12857e');
  const marker = page.getByTestId('rank-marker').first();
  await expect(marker.locator('path[data-shape="diamond"]')).toHaveCount(1);
  await expect(marker.locator('circle')).toHaveCount(0);
  const legendBar = await page.locator('.sp-obs-legend__bar').first().getAttribute('style');
  expect(legendBar).toContain('rgb(90, 26, 8)'); // Ember's best, #5a1a08, in light
  if (has3d) {
    await expect.poll(() => redPixels(page)).toBeGreaterThan(50);
  }

  // The Positions view uses the same choices.
  await page.getByRole('radio', { name: 'Positions' }).click();
  await expect(page.getByTestId('map-2d')).toBeVisible();
  await expect(
    page.getByTestId('lane-hit').first().locator('path[data-shape="diamond"]'),
  ).toHaveCount(1);
  const plain = await page
    .locator('.sp-obs-dots')
    .first()
    .evaluate((el) => getComputedStyle(el).stroke);
  expect(plain).toMatch(/rgb\(214, 69, 61\)/);

  // It is remembered after a reload.
  await page.reload();
  await page.getByTestId('query-input').waitFor();
  await ask(page, 'rain');
  await expect(page.locator('path.sp-obs-rmark__body[data-shape="diamond"]').first()).toBeVisible();
  expect(await rankVar()).not.toBe(first);

  // Reset to defaults.
  await page.getByTestId('map-appearance-open').click();
  await page.getByTestId('map-appearance-reset').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('circle.sp-obs-rmark__body').first()).toBeVisible();
  await expect(page.locator('path.sp-obs-rmark__body[data-shape]')).toHaveCount(0);
  expect(await rankVar()).toBe(first);
  expect(errors.filter((e) => !/WebGL|GPU|GL_/i.test(e))).toEqual([]);
  await context.close();
});

test('a custom gradient and a custom colour are accepted from the hex box, and a faint one is flagged', async () => {
  const { page, context } = await open(browser, url('/observe'));
  await openDb(page);
  await ask(page, 'rain');
  await page.getByTestId('map-appearance-open').click();
  await pick(page, 'gradient-custom');
  await page.getByLabel('Best result: hex colour').fill('#112233');
  await page.getByLabel('Last result: hex colour').fill('#ddeeff');
  await page.getByLabel('Hover ring: hex colour').fill('#f5f5f5');
  await expect(page.getByTestId('colour-hover').getByRole('status')).toContainText('faint');
  await page.keyboard.press('Escape');
  const v = await page.getByTestId('explorer').evaluate((el) => ({
    a: el.style.getPropertyValue('--obs-rank-1'),
    b: el.style.getPropertyValue('--obs-rank-6'),
  }));
  expect(v).toEqual({ a: '#112233', b: '#ddeeff' });
  await context.close();
});
