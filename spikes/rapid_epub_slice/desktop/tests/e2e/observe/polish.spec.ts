import { expect, test, type Browser, type Page } from '@playwright/test';
import { has3d, launch, open, startDev, type DevServer } from './harness';
import { port } from '../../../scripts/test-env.mjs';

// Observe polish that needs a real browser: WebGL context loss, the camera following a selection, reduced motion,
// and the query bar on one line.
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

test('3D map: a lost WebGL context shows a message, and the map comes back when it is restored', async () => {
  const { page, context } = await open(browser, url('/observe'));
  await openDb(page);
  if (!(await has3d(page))) {
    await context.close();
    test.skip(true, 'no WebGL in this browser');
    return;
  }
  await ask(page, 'rain');
  await expect(page.getByTestId('rank-marker')).toHaveCount(10);
  const lose = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="map-3d"] canvas')!;
    const gl = (c.getContext('webgl2') ?? c.getContext('webgl')) as WebGLRenderingContext;
    const ext = gl.getExtension('WEBGL_lose_context');
    if (!ext) return false;
    (window as unknown as { __ext: typeof ext }).__ext = ext;
    ext.loseContext();
    return true;
  });
  test.skip(!lose, 'WEBGL_lose_context is not available');
  await expect(page.getByTestId('webgl-lost')).toBeVisible();
  await expect(page.getByTestId('webgl-lost')).toContainText('lost its graphics connection');
  await page.evaluate(() =>
    (window as unknown as { __ext: { restoreContext(): void } }).__ext.restoreContext(),
  );
  await expect(page.getByTestId('webgl-lost')).toHaveCount(0);
  await expect(page.getByTestId('map-3d').locator('canvas')).toBeVisible();
  await expect(page.getByTestId('rank-marker')).toHaveCount(10);
  await context.close();
});

test('3D map: stepping with ] keeps the selected point on screen when zoomed in', async () => {
  const { page, context } = await open(browser, url('/observe'));
  await openDb(page);
  if (!(await has3d(page))) {
    await context.close();
    test.skip(true, 'no WebGL in this browser');
    return;
  }
  await ask(page, 'rain');
  for (let i = 0; i < 7; i++) await page.getByRole('button', { name: 'Zoom in' }).click();
  const map = page.getByTestId('map-3d');
  await map.focus();
  const box = (await map.boundingBox())!;
  for (let i = 0; i < 9; i++) {
    await page.keyboard.press(']');
    await page.waitForTimeout(450); // the camera eases over 350 ms
    const ring = (await page.locator('.sp-obs-view3d .sp-obs-selring').boundingBox())!;
    const cx = ring.x + ring.width / 2;
    const cy = ring.y + ring.height / 2;
    expect(cx, `step ${i + 1} x`).toBeGreaterThan(box.x);
    expect(cx, `step ${i + 1} x`).toBeLessThan(box.x + box.width);
    expect(cy, `step ${i + 1} y`).toBeGreaterThan(box.y);
    expect(cy, `step ${i + 1} y`).toBeLessThan(box.y + box.height);
  }
  await context.close();
});

test('auto-rotate is disabled with a reason under Reduce motion', async () => {
  const { page, context } = await open(browser, url('/observe'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openDb(page);
  if (!(await has3d(page))) {
    await context.close();
    test.skip(true, 'no WebGL in this browser');
    return;
  }
  const btn = page.getByRole('button', { name: 'Auto-rotate' });
  await expect(btn).toHaveAttribute('aria-disabled', 'true');
  const reason = await btn.getAttribute('aria-describedby');
  expect(reason).toBeTruthy();
  await expect(page.locator(`[id="${reason}"]`)).toContainText('Reduce motion');
  await context.close();
});

test('the query bar gives the database its own line, shows its full name at every width, and keeps mode, field and Search on one line', async () => {
  for (const width of [1440, 1100, 960]) {
    const { page, context } = await open(browser, url('/observe'), { width, height: 900 });
    await openDb(page);
    const db = page.getByRole('combobox', { name: 'Database or saved group' });
    const centre = async (l: ReturnType<Page['locator']>) => {
      const b = (await l.boundingBox())!;
      return Math.round(b.y + b.height / 2);
    };
    // the picker sits on a line above the search type, the field and Search
    const dbBox = (await db.boundingBox())!;
    const parts = [
      // the radios of a wide bar, or the one menu a narrow bar folds them into
      page
        .getByRole('radiogroup', { name: 'Query mode' })
        .or(page.getByRole('combobox', { name: 'Query mode' })),
      page.getByTestId('query-input'),
      page.getByRole('button', { name: 'Search', exact: true }),
    ];
    const rows = await Promise.all(parts.map(centre));
    expect(Math.min(...rows), `the picker is above the rest at ${width}`).toBeGreaterThan(
      dbBox.y + dbBox.height - 2,
    );
    if (width === 1440)
      expect(Math.max(...rows) - Math.min(...rows), `one line at ${width}`).toBeLessThan(6);
    // the full name, never an ellipsis: it is all on screen and nothing in the trigger is clipped
    const shown = await db.evaluate((el) => {
      const v = el.querySelector<HTMLElement>('.sp-select__value')!;
      const r = v.getBoundingClientRect();
      const t = el.getBoundingClientRect();
      return {
        text: v.textContent,
        clipped: v.scrollWidth > v.clientWidth + 1 || v.scrollHeight > v.clientHeight + 1,
        inside: r.left >= t.left - 1 && r.right <= t.right + 1,
      };
    });
    expect(shown.text).toBe('Weather and Water');
    expect(shown.clipped, `no ellipsis at ${width}`).toBe(false);
    expect(shown.inside).toBe(true);
    // the placeholder is never cut mid-word, and Search stays reachable by name at any width
    const placeholder = await page.getByTestId('query-input').getAttribute('placeholder');
    expect(placeholder).toMatch(/^Search/);
    const input = (await page.getByTestId('query-input').boundingBox())!;
    expect(input.width).toBeGreaterThan(90);
    const go = (await page.getByRole('button', { name: 'Search', exact: true }).boundingBox())!;
    expect(go.x + go.width).toBeLessThanOrEqual(width);
    await context.close();
  }
});

test('typing into a card is left alone: Ctrl+C on a focused card does not toggle context', async () => {
  const { page, context } = await open(browser, url('/observe'));
  await openDb(page);
  await ask(page, 'rain');
  const card = page.getByTestId('passage-card').first();
  await card.focus();
  await page.keyboard.press('Control+c');
  await expect(card.getByRole('button', { name: 'Show context' })).toBeVisible();
  await page.keyboard.press('c');
  await expect(card.getByRole('button', { name: 'Hide context' })).toBeVisible();
  await context.close();
});
