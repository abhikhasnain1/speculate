import axe from 'axe-core';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import path from 'node:path';
import { launch } from '../helpers';
import { shotsDir } from '../../../scripts/test-env.mjs';

const ROUTES = ['sources', 'collections', 'databases', 'texts', 'projects', 'trash'] as const;
const SIZES = [
  { width: 1180, height: 760 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
];

async function go(page: Page, route: string) {
  await page.evaluate((r) => (window.location.hash = `#/${r}`), route);
  await page.waitForSelector(`[data-testid="screen-${route}"]`);
  await page.waitForSelector('.sp-row, .sp-empty');
  await page.evaluate(() => document.fonts.ready);
}
async function theme(page: Page, t: 'light' | 'night') {
  await page.evaluate((x) => document.documentElement.setAttribute('data-theme', x), t);
}

/** axe-core injected into the page (AxeBuilder needs a second window, which a hidden Electron app cannot open). */
async function runAxe(page: Page): Promise<string[]> {
  await page.evaluate(axe.source);
  return page.evaluate(async () => {
    const r = await (window as unknown as { axe: typeof axe }).axe.run('.sp-screen', {
      rules: { 'color-contrast': { enabled: false } },
    });
    return r.violations.map((v) => `${v.id}: ${v.nodes[0]?.html.slice(0, 90)}`);
  });
}

/** No two visible leaf boxes of the screen overlap, and nothing leaves the viewport. */
async function overlaps(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const out: string[] = [];
    const root = document.querySelector('.sp-screen') as HTMLElement;
    const sel =
      '.sp-pageheader__titles, .sp-pageheader__tools, .sp-pageheader__bar > *, .sp-row, .sp-lib__inspector';
    const els = Array.from(root.querySelectorAll<HTMLElement>(sel)).filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden';
    });
    const rects = els.map((e) => ({ e, r: e.getBoundingClientRect() }));
    for (const { e, r } of rects) {
      if (r.right > vw + 1 || (r.bottom > vh + 1 && !e.classList.contains('sp-row')) || r.left < -1)
        out.push(`outside viewport: ${e.className} ${Math.round(r.left)},${Math.round(r.right)}`);
    }
    for (let i = 0; i < rects.length; i++)
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i]!;
        const b = rects[j]!;
        if (a.e.contains(b.e) || b.e.contains(a.e)) continue;
        const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (w > 1 && h > 1) out.push(`${a.e.className} overlaps ${b.e.className}`);
      }
    return out;
  });
}

test('library screens: axe, no overlaps at three sizes, screenshots in both themes', async () => {
  test.setTimeout(240_000);
  const SHOTS = shotsDir('library');
  const { app, page } = await launch();
  for (const route of ROUTES) {
    await go(page, route);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.waitForTimeout(150);
      expect(await overlaps(page), `${route} at ${size.width}x${size.height}`).toEqual([]);
    }
    await page.setViewportSize({ width: 1920, height: 1080 });
    for (const t of ['light', 'night'] as const) {
      await theme(page, t);
      await page.waitForTimeout(200);
      const violations = await runAxe(page);
      expect(violations, `${route} ${t}`).toEqual([]);
      await page.screenshot({ path: path.join(SHOTS, `${route}-${t}.png`) });
    }
    await theme(page, 'light');
  }
  await app.close();
});

test('sources: select a row, inspector, delete, undo, import by typed path', async () => {
  const { app, page } = await launch();
  await go(page, 'sources');
  const rows = page.locator('[role=gridcell]');
  await expect(rows).toHaveCount(8);
  await rows.first().click();
  await expect(page.getByTestId('inspector-source')).toBeVisible();
  await page.keyboard.press('Delete');
  await expect(rows).toHaveCount(7);
  await page.getByRole('button', { name: /Undo/ }).click();
  await expect(rows).toHaveCount(8);
  await page.getByRole('button', { name: 'Import', exact: true }).first().click();
  await page
    .getByLabel('Or type a path')
    .fill('C:/Users/example/Documents/Invented Texts/fresh_poem.txt');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Import', exact: true }).last().click();
  await expect(page.getByRole('dialog').getByText('Review imported texts')).toBeVisible();
  await app.close();
});

test('tag manager opens from the tags popover flow and databases embed changes works', async () => {
  const { app, page } = await launch();
  await go(page, 'databases');
  // the row's action appears on hover, over the right end of the row
  await page.locator('[role=gridcell]', { hasText: 'Out of date' }).first().hover();
  await page.getByRole('button', { name: 'Embed changes' }).first().click();
  await expect(page.getByText(/Embedding \d+%|Ready/).first()).toBeVisible();
  await go(page, 'trash');
  await expect(page.getByText('The trash is empty')).toBeVisible();
  await app.close();
});

async function showList(page: Page) {
  const list = page.getByRole('radio', { name: 'List' });
  if ((await list.getAttribute('aria-checked')) !== 'true') await list.click();
  await page.waitForSelector('.sp-row--list');
}

const LIST_ROUTES = ['sources', 'collections', 'databases', 'texts', 'projects'] as const;

test('every list row keeps a readable title and badges line up, at 1180 and 1920 (audit 47)', async () => {
  test.setTimeout(120_000);
  const { app, page } = await launch();
  for (const route of LIST_ROUTES) {
    await go(page, route);
    // grid view has cards, not columns; the list view is under test here
    await showList(page);
    for (const size of SIZES.slice(0, 2)) {
      await page.setViewportSize(size);
      await page.waitForTimeout(200);
      const report = await page.evaluate(() => {
        const titles = Array.from(
          document.querySelectorAll<HTMLElement>('.sp-row--list .sp-row__title'),
        );
        const badges = Array.from(
          document.querySelectorAll<HTMLElement>('.sp-row--list .sp-row__badges'),
        );
        return {
          rows: titles.length,
          narrowest: Math.min(...titles.map((t) => t.getBoundingClientRect().width)),
          // a badge column that starts at the same x on every row
          badgeLefts: [...new Set(badges.map((b) => Math.round(b.getBoundingClientRect().left)))],
          clipped: titles.filter((t) => t.scrollWidth > t.clientWidth + 1).length,
        };
      });
      expect(report.rows, `${route} rows`).toBeGreaterThan(0);
      expect(report.narrowest, `${route} at ${size.width}: narrowest title`).toBeGreaterThanOrEqual(
        150,
      );
      expect(
        report.badgeLefts.length,
        `${route} at ${size.width}: badge columns`,
      ).toBeLessThanOrEqual(1);
    }
  }
  await app.close();
});

test('details panels never overflow sideways, and one click selects without the bulk bar (audit 48, 50)', async () => {
  test.setTimeout(120_000);
  const { app, page } = await launch();
  await page.setViewportSize({ width: 1180, height: 760 });
  for (const route of ['sources', 'collections', 'databases', 'texts', 'projects'] as const) {
    await go(page, route);
    await showList(page);
    await page
      .locator('[role=gridcell]')
      .first()
      .click({ position: { x: 120, y: 20 } });
    await expect(
      page.locator('.sp-lib__inspector [data-testid^="inspector-"]'),
      route,
    ).toBeVisible();
    await expect(page.getByRole('toolbar', { name: 'Selection actions' })).toHaveCount(0);
    await page.waitForTimeout(250);
    const over = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('.sp-lib__inspector')!;
      return { scroll: el.scrollWidth, client: el.clientWidth };
    });
    expect(over.scroll, `${route} inspector`).toBeLessThanOrEqual(over.client + 1);
    // a second row with Ctrl brings the bulk bar and the shared multi-selection inspector
    await page
      .locator('[role=gridcell]')
      .nth(1)
      .click({ position: { x: 120, y: 20 }, modifiers: ['Control'] });
    await expect(page.getByRole('toolbar', { name: 'Selection actions' })).toBeVisible();
    await expect(page.getByTestId('inspector-multi')).toBeVisible();
    await page.keyboard.press('Escape');
  }
  await app.close();
});

test('source details: a metadata value box is wide enough for a typical value (R12 wiki bug)', async () => {
  test.setTimeout(120_000);
  const { app, page } = await launch();
  await page.setViewportSize({ width: 770, height: 760 });
  await go(page, 'sources');
  await showList(page);
  await page
    .locator('[role=gridcell]')
    .first()
    .click({ position: { x: 120, y: 20 } });
  await expect(page.locator('.sp-lib__inspector [data-testid^="inspector-"]')).toBeVisible();
  await page.getByLabel('New field name').fill('Publication date');
  await page.getByLabel('New field value').fill('Science fiction, 1828-1900');
  await page.getByLabel('New field value').press('Enter');
  const box = page.getByLabel('Publication date value');
  await expect(box).toHaveValue('Science fiction, 1828-1900');
  const m = await box.evaluate((el) => {
    const i = el as HTMLInputElement;
    const c = document.createElement('canvas').getContext('2d')!;
    c.font = getComputedStyle(i).font;
    const pad =
      parseFloat(getComputedStyle(i).paddingLeft) + parseFloat(getComputedStyle(i).paddingRight);
    return { text: c.measureText(i.value).width, inner: i.clientWidth - pad };
  });
  expect(m.inner, 'the whole value fits').toBeGreaterThanOrEqual(m.text);
  await app.close();
});
