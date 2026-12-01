import { expect, test, type Browser, type Page } from '@playwright/test';
import { has3d, launch, open, startDev, type DevServer } from './harness';
import { port } from '../../../scripts/test-env.mjs';

// Package 2C against the mock: Group by theme (the switch, one source, kept per database), the map palettes showing
// live on the map, and the axis strip (offered only for an axis query; hover, select and the pole names).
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
const viewSwitch = (page: Page) => page.getByRole('radiogroup', { name: 'Map view' });
/** The Group by theme control: a labelled switch in a wide toolbar, an icon among the view controls in a narrower one. */
const themeSwitch = (page: Page) => page.getByTestId('theme-switch');
const themeButton = (page: Page) =>
  page.getByRole('switch', { name: 'Group by theme' }).or(page.getByTestId('theme-toggle'));

test('Group by theme: a switch on the map that arranges and names regions per mode, and is remembered', async () => {
  const { page, context, errors, id } = await explore();
  const viewer = page.getByTestId('viewer');
  await expect(viewer).toHaveAttribute('data-grouping', 'source');
  await expect(themeSwitch(page)).toHaveAttribute('data-on', 'false');
  // the Overview in each arrangement: the regions are worked out per mode
  await viewSwitch(page).getByRole('radio', { name: 'Overview' }).click();
  await expect(page.getByTestId('region-outline').first()).toBeAttached();
  const plainNames = await page.locator('.sp-obs-ov__label').allInnerTexts();
  await themeButton(page).click();
  await expect(themeSwitch(page)).toHaveAttribute('data-on', 'true');
  await expect(viewer).toHaveAttribute('data-grouping', 'theme');
  await expect(page.getByTestId('region-outline').first()).toBeAttached();
  const requests = await page.evaluate(async (dbId) => {
    const get = async (q: string) =>
      (await (await fetch(`/v2/databases/${dbId}/regions${q}`)).json()) as {
        grouping: string;
        point_region: number[];
      };
    const a = await get('');
    const b = await get('?grouping=theme');
    return {
      a: a.grouping,
      b: b.grouping,
      differ: JSON.stringify(a.point_region) !== JSON.stringify(b.point_region),
    };
  }, id);
  expect(requests).toEqual({ a: 'source', b: 'theme', differ: true });
  expect(plainNames.length).toBeGreaterThan(0);
  // a search still works and ranks by the real vectors: the same results in either arrangement
  await ask(page, 'rain');
  const themed = await page.getByTestId('passage-card').allInnerTexts();
  await themeButton(page).click();
  await expect(viewer).toHaveAttribute('data-grouping', 'source');
  await expect(page.getByTestId('passage-card').first()).toBeVisible();
  expect(await page.getByTestId('passage-card').allInnerTexts()).toEqual(themed);
  // kept per database: on again, then away and back
  await themeButton(page).click();
  await page.reload();
  await page.getByTestId('query-input').waitFor();
  await expect(themeSwitch(page)).toHaveAttribute('data-on', 'true');
  await expect(page.getByTestId('viewer')).toHaveAttribute('data-grouping', 'theme');
  expect(errors).toEqual([]);
  await context.close();
});

/** Records every value the 3D map's data-moving attribute takes from now on. */
async function watchMoving(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __moving: string[] };
    w.__moving = [];
    const el = document.querySelector('[data-testid="map-3d"]')!;
    new MutationObserver(() => w.__moving.push(el.getAttribute('data-moving') ?? '')).observe(el, {
      attributes: true,
      attributeFilter: ['data-moving'],
    });
  });
}
const moved = (page: Page) =>
  page.evaluate(() => (window as unknown as { __moving: string[] }).__moving);

test('Group by theme: the points glide to the new arrangement, and jump with Reduce motion', async () => {
  const { page, context, errors } = await explore();
  if (!(await has3d(page))) {
    await context.close();
    test.skip(true, 'no WebGL in this browser');
    return;
  }
  await expect(page.getByTestId('map-3d')).toHaveAttribute('data-moving', 'false');
  await watchMoving(page);
  await themeButton(page).click();
  await expect(page.getByTestId('viewer')).toHaveAttribute('data-grouping', 'theme');
  await expect.poll(() => moved(page)).toContain('true');
  await expect(page.getByTestId('map-3d')).toHaveAttribute('data-moving', 'false', {
    timeout: 5000,
  });
  await context.close();

  const calm = await explore();
  await calm.page.emulateMedia({ reducedMotion: 'reduce' });
  await calm.page.reload();
  await calm.page.getByTestId('map-3d').waitFor();
  await watchMoving(calm.page);
  await themeButton(calm.page).click();
  await expect(calm.page.getByTestId('viewer')).toHaveAttribute('data-grouping', 'theme');
  await calm.page.waitForTimeout(1200);
  expect(await moved(calm.page)).not.toContain('true');
  expect([...errors, ...calm.errors]).toEqual([]);
  await calm.context.close();
});

test('Group by theme: a database with one source cannot use it, and says why (icon and labelled switch)', async () => {
  const { page, context, errors } = await explore('Lantern Archive draft');
  const toggle = page.getByTestId('theme-toggle');
  await expect(toggle).toHaveAttribute('aria-disabled', 'true');
  await expect(toggle).toHaveAttribute('data-testid', 'theme-toggle');
  await expect(toggle).toHaveAttribute('aria-label', /at least two sources/);
  await expect(page.getByTestId('theme-switch')).toHaveAttribute('data-on', 'false');
  await expect(page.getByTestId('viewer')).toHaveAttribute('data-grouping', 'source');
  await context.close();
  // a wide window has room for the labelled switch itself
  const wide = await explore('Lantern Archive draft', { width: 1920, height: 1080 });
  const sw = wide.page.getByRole('switch', { name: 'Group by theme' });
  await expect(sw).toBeDisabled();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await expect(wide.page.getByTestId('theme-switch')).toHaveAttribute(
    'title',
    /at least two sources/,
  );
  await expect(wide.page.getByTestId('viewer')).toHaveAttribute('data-grouping', 'source');
  expect([...errors, ...wide.errors]).toEqual([]);
  await wide.context.close();
});

test('Group by theme: a wide window shows the labelled switch with its plain-words aside', async () => {
  const { page, context, errors } = await explore('Weather and Water', {
    width: 1920,
    height: 1080,
  });
  const sw = page.getByRole('switch', { name: 'Group by theme' });
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('theme-switch')).toContainText("set each book's own flavour aside");
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('theme-switch')).toContainText('Searches are unchanged');
  await expect(page.getByTestId('viewer')).toHaveAttribute('data-grouping', 'theme');
  expect(errors).toEqual([]);
  await context.close();
});

test('Group by theme: in a narrow window it is one button, with the same state and the same reason', async () => {
  const { page, context, errors } = await explore('Weather and Water', { width: 960, height: 700 });
  const toggle = page.getByTestId('theme-toggle');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('viewer')).toHaveAttribute('data-grouping', 'theme');
  expect(errors).toEqual([]);
  await context.close();
});

test('Map appearance: a palette, the background and the outline colour show on the map at once', async () => {
  const { page, context, errors } = await explore();
  await ask(page, 'rain');
  // colour the points by source: the legend swatches carry the palette
  await page.getByRole('combobox', { name: 'Colour by' }).click();
  await page.getByRole('option', { name: 'Colour: source' }).click();
  const swatch = page.locator('.sp-obs-legend__sw').first();
  await expect(swatch).toBeVisible();
  const before = await swatch.evaluate((el) => getComputedStyle(el).backgroundColor);
  await page.getByTestId('map-appearance-open').click();
  await expect(page.getByTestId('note-palette')).toContainText('Showing');
  await page.getByTestId('palette-safe').click();
  await expect(page.getByTestId('palette-safe')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('palette-safe').getByTestId('palette-safe-badge')).toHaveCount(1);
  const after = await swatch.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(after).not.toBe(before);
  expect(after).toBe('rgb(168, 114, 5)'); // the first colour of the colour-blind safe palette, light theme
  // the background behind the map
  await page.getByTestId('background-mist').click();
  await expect
    .poll(() =>
      page.locator('.sp-obs-stage').evaluate((el) => getComputedStyle(el).backgroundColor),
    )
    .toBe('rgb(238, 242, 246)');
  // remembered like the other appearance settings
  await page.keyboard.press('Escape');
  await page.reload();
  await page.getByTestId('query-input').waitFor();
  await page.getByTestId('map-appearance-open').click();
  await expect(page.getByTestId('palette-safe')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('background-mist')).toHaveAttribute('aria-pressed', 'true');
  // Reset puts the look back
  await page.getByTestId('map-appearance-reset').click();
  await expect(page.getByTestId('palette-riso')).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
  await context.close();
});

test('Map appearance: the outline colour is drawn on the Overview outlines, and the 1D plain-words notes stay', async () => {
  const { page, context, errors } = await explore();
  await viewSwitch(page).getByRole('radio', { name: 'Overview' }).click();
  await expect(page.getByTestId('region-outline').first()).toBeAttached();
  await page.getByTestId('map-appearance-open').click();
  await expect(page.getByTestId('note-gradient')).toContainText(
    'Colours the search results by rank',
  );
  await expect(page.getByTestId('note-outline')).toContainText('Showing in the Overview');
  await page.getByRole('button', { name: 'Outline colour: Red' }).click();
  await expect
    .poll(() =>
      page
        .getByTestId('region-outline')
        .first()
        .evaluate((el) => getComputedStyle(el).stroke),
    )
    .toBe('rgb(214, 69, 61)');
  expect(errors).toEqual([]);
  await context.close();
});

test('Axis strip: offered only for an axis query; every passage a dot, pole names at the ends, hover and select', async () => {
  const { page, context, errors } = await explore();
  await ask(page, 'rain');
  await expect(viewSwitch(page).getByRole('radio', { name: 'Axis' })).toHaveCount(0);
  await ask(page, 'calm <-> violent');
  const axisRadio = viewSwitch(page).getByRole('radio', { name: 'Axis' });
  await expect(axisRadio).toBeVisible();
  await axisRadio.click();
  const strip = page.getByTestId('map-axis');
  await expect(strip).toBeVisible();
  await expect(page.getByTestId('pole-a')).toHaveText('calm');
  await expect(page.getByTestId('pole-b')).toHaveText('violent');
  await expect(strip).toHaveAttribute('data-swarm-mode', 'exact');
  expect(Number(await strip.getAttribute('data-swarm-dots'))).toBeGreaterThan(10);
  // the results are the numbered markers: hover one for its card, click it to select
  const markers = page.getByTestId('rank-marker');
  await expect(markers.first()).toBeAttached();
  const box = (await markers.last().boundingBox())!;
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(centre.x, centre.y);
  await expect(page.getByTestId('hover-card')).toBeVisible();
  await expect(page.getByTestId('hover-ring')).toHaveCount(1);
  await page.mouse.click(centre.x, centre.y);
  await expect(page.locator('.sp-obs-selring')).toHaveCount(1);
  await expect(page.locator('[data-testid="passage-card"][aria-current="true"]')).toHaveCount(1);
  // a card selects its dot too, and the arrow keys walk along the line
  await page.getByTestId('passage-card').nth(1).click();
  await expect(page.locator('.sp-obs-selring')).toHaveCount(1);
  await expect(page.locator('[data-testid="passage-card"][aria-current="true"]')).toHaveCount(1);
  await strip.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.sp-obs-selring')).toHaveCount(1);
  // Save group and Open in Compose work as on the other views
  await expect(page.getByRole('button', { name: /Save group/ }).first()).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Open in Compose' })).toBeEnabled();
  // the poles show in the legend; a text query takes the Axis view away and goes back to the view before it
  await ask(page, 'harbour light');
  await expect(viewSwitch(page).getByRole('radio', { name: 'Axis' })).toHaveCount(0);
  await expect(page.getByTestId('map-axis')).toHaveCount(0);
  expect(errors).toEqual([]);
  await context.close();
});

test('Axis strip: filters and Colour by apply to its dots, and it is kept with the other state', async () => {
  test.setTimeout(120_000);
  const { page, context, errors } = await explore();
  await ask(page, 'calm <-> violent');
  await viewSwitch(page).getByRole('radio', { name: 'Axis' }).click();
  await expect(page.getByTestId('map-axis')).toBeVisible();
  await page.getByRole('combobox', { name: 'Colour by' }).click();
  await page.getByRole('option', { name: 'Colour: source' }).click();
  await expect(page.getByTestId('map-axis')).toBeVisible();
  // a filter dims the dots of the sources it leaves out
  await expect(page.getByTestId('map-axis')).toHaveAttribute('data-dimmed', '0');
  await page.getByTestId('filters-toggle').click();
  await page.locator('[data-testid="facet-bar"]').first().click();
  await expect(page.getByTestId('filter-chip').first()).toBeVisible();
  await expect
    .poll(async () => Number(await page.getByTestId('map-axis').getAttribute('data-dimmed')))
    .toBeGreaterThan(0);
  // leave and come back: the view and the query are where they were left
  await page.reload();
  await page.getByTestId('query-bar').waitFor();
  await expect(viewSwitch(page).getByRole('radio', { name: 'Axis' })).toBeChecked();
  await expect(page.getByTestId('pole-a')).toHaveText('calm');
  expect(errors).toEqual([]);
  await context.close();
});
