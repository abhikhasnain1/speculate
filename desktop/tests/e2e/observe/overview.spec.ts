import { expect, test, type Browser, type Page } from '@playwright/test';
import { has3d, launch, open, startDev, type DevServer } from './harness';
import { port } from '../../../scripts/test-env.mjs';

// The Overview (2D regions) against the mock: contours and names, coarse regions zoomed out and fine ones zoomed in,
// clicking a region selects its passages, and the results then save as a group. Plus the 3D map's region names and
// "Colour: map region". The mock's regions are the synthetic blobs of its similarity layout.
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

async function explore(size = { width: 1440, height: 900 }) {
  const o = await open(browser, `${dev.url}/#/observe`, size);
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

test('Overview: outlines under the dots, region names on top, coarse zoomed out and fine zoomed in', async () => {
  const { page, context, errors } = await explore();
  if (!(await toOverview(page))) {
    await context.close();
    return; // no WebGL here
  }
  const map = page.getByTestId('map-overview');
  await expect(map).toHaveAttribute('data-level', 'coarse');
  await expect(page.getByTestId('region-outline').first()).toBeAttached();
  const coarse = await page.getByTestId('region-label').allTextContents();
  expect(coarse.length).toBeGreaterThanOrEqual(2);
  expect(coarse.every((t) => t.includes('\u00b7'))).toBe(true);
  // outlines sit beneath the canvas that draws the dots
  const order = await page.evaluate(() => {
    const root = document.querySelector('[data-testid="map-overview"]')!;
    const kids = Array.from(root.children).map((c) => c.className);
    return {
      outlines: kids.findIndex((c) => String(c).includes('sp-obs-ov__outlines')),
      canvas: kids.findIndex((c) => String(c).includes('sp-obs-ov__canvas')),
      labels: kids.findIndex((c) => String(c).includes('sp-obs-ov__labels')),
    };
  });
  expect(order.outlines).toBeLessThan(order.canvas);
  expect(order.canvas).toBeLessThan(order.labels);
  // hovering a name shows the region's size and the passage that stands for it
  await page.getByTestId('region-label').first().hover();
  await expect(page.getByTestId('hover-card')).toContainText(/\d+ passages/);
  await expect(page.getByTestId('hover-card')).toContainText('“');
  // zooming in swaps to the fine regions and their words
  const at = (await page.getByTestId('region-label').first().boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.wheel(0, -600);
  await expect(map).toHaveAttribute('data-level', 'fine');
  await expect
    .poll(async () => page.getByTestId('region-label').first().getAttribute('data-level'))
    .toBe('fine');
  const fine = await page.getByTestId('region-label').allTextContents();
  expect(fine.join('|')).not.toBe(coarse.join('|'));
  await map.focus();
  await page.keyboard.press('r');
  await expect(map).toHaveAttribute('data-level', 'coarse');
  expect(errors).toEqual([]);
  await context.close();
});

test('clicking a region selects its passages; the results save as a group and open in Compose', async () => {
  const { page, context, errors } = await explore();
  if (!(await toOverview(page))) {
    await context.close();
    return;
  }
  const label = page.getByTestId('region-label').first();
  const name = (await label.textContent())!;
  await label.click();
  await expect(label).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('map-overview')).toHaveAttribute('data-selected-region', /^\d+$/);
  await expect(
    page.locator('[data-testid="region-outline"][data-selected="true"]').first(),
  ).toBeAttached();
  const cards = page.getByTestId('passage-card');
  await expect(cards.first()).toBeVisible();
  const n = await cards.count();
  expect(n).toBeGreaterThanOrEqual(3);
  await expect(page.getByTestId('rank-marker')).toHaveCount(n);
  await expect(page.getByText(`region: ${name}`).first()).toBeVisible();
  // save as a group
  await page.getByRole('button', { name: /Save group/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByPlaceholder('Name this group').fill('A region');
  await dialog.getByRole('button', { name: 'Save group' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/Saved .A region./)).toBeVisible();
  // and Compose is one click away
  await page.getByRole('button', { name: 'Open in Compose' }).click();
  await expect(page).toHaveURL(/#\/compose/);
  expect(errors).toEqual([]);
  await context.close();
});

test('clicking empty space inside an outline selects that region, outside selects nothing', async () => {
  const { page, context } = await explore();
  if (!(await toOverview(page))) {
    await context.close();
    return;
  }
  const edge = page.locator('[data-testid="region-outline"][data-density="0"]').first();
  const region = await edge.getAttribute('data-region');
  const b = (await edge.boundingBox())!;
  await page.mouse.click(b.x + 3, b.y + b.height / 2);
  await expect(page.getByTestId('map-overview')).toHaveAttribute('data-selected-region', region!);
  const stage = (await page.getByTestId('map-overview').boundingBox())!;
  await page.mouse.click(stage.x + 6, stage.y + 6);
  await expect(page.getByTestId('map-overview')).toHaveAttribute('data-selected-region', region!);
  await context.close();
});

test('Overview: results light up with rank markers and a hover card; the regions colour the dots on request', async () => {
  const { page, context, errors } = await explore();
  await page.getByTestId('query-input').fill('rain');
  await page.getByTestId('query-input').press('Enter');
  await expect(page.getByTestId('passage-card').first()).toBeVisible();
  if (!(await toOverview(page))) {
    await context.close();
    return;
  }
  await expect(page.getByTestId('rank-marker')).toHaveCount(10);
  const first = page.getByTestId('rank-marker').first();
  const at = (await first.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await expect(page.getByTestId('hover-card')).toBeVisible();
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(page.locator('.sp-obs-selring')).toHaveCount(1);
  await page.getByRole('combobox', { name: 'Colour by' }).click();
  await page.getByRole('option', { name: 'Colour: map region', exact: true }).click();
  await expect(page.getByTestId('region-legend')).toBeVisible();
  await expect(page.getByTestId('rank-marker')).toHaveCount(10);
  expect(errors).toEqual([]);
  await context.close();
});

test('3D map: clicking a region name selects the region, not the dot behind it', async () => {
  const { page, context, errors } = await explore();
  if (!(await has3d(page))) {
    await context.close();
    test.skip(true, 'no WebGL in this browser');
    return;
  }
  await page.getByRole('button', { name: 'Regions', exact: true }).click();
  const label = page.getByTestId('region-label-3d').first();
  await expect(label).toBeVisible();
  const name = (await label.textContent())!;
  const box = (await label.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByText(`region: ${name}`).first()).toBeVisible();
  await expect(page.getByTestId('passage-card').first()).toBeVisible();
  await expect(page.locator('.sp-obs-selring')).toHaveCount(0);
  expect(errors).toEqual([]);
  await context.close();
});

test('3D map: the Regions button names the regions, Colour: map region tints them', async () => {
  const { page, context, errors } = await explore();
  if (!(await has3d(page))) {
    await context.close();
    test.skip(true, 'no WebGL in this browser');
    return;
  }
  await expect(page.getByTestId('region-labels-3d')).toHaveCount(0);
  const toggle = page.getByRole('button', { name: 'Regions', exact: true });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('region-label-3d').first()).toBeVisible();
  const names = await page.getByTestId('region-label-3d').allTextContents();
  expect(names.every((t) => t.includes('\u00b7'))).toBe(true);
  // each name sits on a plate in the page colour, so it reads over the densest part of the cloud
  await expect(page.locator('[data-testid="region-labels-3d"] .sp-obs-rgn3d__plate')).toHaveCount(
    names.length,
  );
  await toggle.click();
  await expect(page.getByTestId('region-label-3d')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Colour by' }).click();
  await page.getByRole('option', { name: 'Colour: map region', exact: true }).click();
  await expect(page.getByTestId('region-legend')).toBeVisible();
  await page.reload();
  await page.getByTestId('query-input').waitFor();
  await expect(page.getByRole('combobox', { name: 'Colour by' })).toContainText(
    'Colour: map region',
  );
  expect(errors).toEqual([]);
  await context.close();
});

test('Overview while the layout is computed says so, then shows the regions by itself', async () => {
  const o = await open(browser, `${dev.url}/?mockLayoutMs=2500#/observe`, {
    width: 1440,
    height: 900,
  });
  const id = await o.page.evaluate(async () => {
    const j = (await (await fetch('/v2/databases')).json()) as {
      databases: { id: string; title: string }[];
    };
    return j.databases.find((d) => d.title === 'Weather and Water')!.id;
  });
  await o.page.evaluate((i) => (window.location.hash = `#/observe/${i}`), id);
  await o.page.getByTestId('query-input').waitFor();
  await view(o.page, 'Overview').click();
  await expect(o.page.getByTestId('overview-state')).toContainText('Working out the regions');
  await expect(o.page.getByTestId('map-job-card')).toContainText('Arranging passages');
  if ((await o.page.getByTestId('webgl-fallback').count()) === 0)
    await expect(o.page.getByTestId('map-overview')).toBeVisible({ timeout: 20_000 });
  await o.context.close();
});

test('filters, regions and colour work together: dimmed dots, a region share, field then region legend', async () => {
  const { page, context, errors } = await explore();
  // a filter first: the first decade bar leaves some sources out
  await page.getByTestId('filters-toggle').click();
  const decade = page.locator('[data-testid="facet-bar"][data-field="meta:year"]').first();
  await decade.click();
  await expect(page.getByTestId('filter-chip')).toHaveCount(1);
  // the open panel floats over the top of the map: close it to reach the map, open it again to read the charts
  await page.getByTestId('filters-toggle').click();
  if (!(await toOverview(page))) {
    await context.close();
    test.info().annotations.push({ type: 'skipped', description: 'no WebGL' });
    return; // no WebGL here
  }
  const map = page.getByTestId('map-overview');
  // the Overview dims the points of the sources the filter leaves out
  await expect.poll(async () => Number(await map.getAttribute('data-dimmed'))).toBeGreaterThan(0);
  // a region selected from the Overview shows its share in each of the Filters charts
  await expect(page.getByTestId('facet-share')).toHaveCount(0);
  await page.getByTestId('region-label').first().click();
  await expect(map).toHaveAttribute('data-selected-region', /^\d+$/);
  await page.getByTestId('filters-toggle').click();
  await expect(page.getByTestId('filters-selection')).toContainText('region');
  await expect(page.getByTestId('facet-share').first()).toBeAttached();
  // colour by a field, then by region: the legend switches and the dots keep their dimming
  await page.getByRole('combobox', { name: 'Colour by' }).click();
  await page.getByRole('option', { name: 'Colour: year' }).click();
  await expect(page.getByTestId('field-legend')).toBeVisible();
  await expect(page.getByTestId('region-legend')).toHaveCount(0);
  await expect(map).toHaveAttribute('data-colour', 'category');
  await page.getByRole('combobox', { name: 'Colour by' }).click();
  await page.getByRole('option', { name: 'Colour: map region', exact: true }).click();
  await expect(page.getByTestId('region-legend')).toBeVisible();
  await expect(page.getByTestId('field-legend')).toHaveCount(0);
  await expect(map).toHaveAttribute('data-colour', 'category');
  expect(Number(await map.getAttribute('data-dimmed'))).toBeGreaterThan(0);
  // the same choice and the same dimming reach the 3D map
  await view(page, '3D').click();
  const m3 = page.getByTestId('map-3d');
  if (await m3.count()) {
    await expect(m3).toHaveAttribute('data-colour', 'category');
    expect(Number(await m3.getAttribute('data-dimmed'))).toBeGreaterThan(0);
  }
  expect(errors).toEqual([]);
  await context.close();
});
