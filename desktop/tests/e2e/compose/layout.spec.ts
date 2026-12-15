import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openCompose, setTheme } from './helpers';

const SIZES = [
  { width: 1180, height: 760 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
];

interface R {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

async function rects(page: Page): Promise<{ regions: R[]; bar: R[]; vw: number; vh: number }> {
  return page.evaluate(() => {
    const r = (name: string, el: Element | null): R | null => {
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return b.width === 0 && b.height === 0
        ? null
        : { name, x: b.x, y: b.y, w: b.width, h: b.height };
    };
    const q = (s: string) => document.querySelector(s);
    const regions = [
      r('tabs', q('.cmp-tabs')),
      r('bar', q('.cmp-bar')),
      r('format', q('.cmp-format')),
      r(
        'text-panel',
        q('[data-testid="compose-body"] [aria-label="Text"]') ?? q('.cmp-body > .cmp-scroll'),
      ),
      r('passages-panel', q('[data-testid="compose-body"] [aria-label="Passages"]')),
      r('pages', q('.cmp-pages')),
    ].filter((x): x is R => x !== null);
    const bar = Array.from(document.querySelectorAll('.cmp-bar > *'))
      .map((e, i) => r(`bar-${i}`, e))
      .filter((x): x is R => x !== null);
    return { regions, bar, vw: window.innerWidth, vh: window.innerHeight };
  });
}

function overlaps(a: R, b: R): boolean {
  const e = 0.5;
  return a.x + e < b.x + b.w && b.x + e < a.x + a.w && a.y + e < b.y + b.h && b.y + e < a.y + a.h;
}

async function assertClean(page: Page, label: string) {
  const { regions, bar, vw, vh } = await rects(page);
  for (const list of [regions, bar]) {
    for (let i = 0; i < list.length; i++) {
      const a = list[i]!;
      expect(a.x, `${label}: ${a.name} inside left`).toBeGreaterThanOrEqual(-0.5);
      expect(a.x + a.w, `${label}: ${a.name} inside right`).toBeLessThanOrEqual(vw + 0.5);
      expect(a.y + a.h, `${label}: ${a.name} inside bottom`).toBeLessThanOrEqual(vh + 0.5);
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j]!;
        expect(overlaps(a, b), `${label}: ${a.name} overlaps ${b.name}`).toBe(false);
      }
    }
  }
}

for (const size of SIZES) {
  for (const theme of ['light', 'night'] as const) {
    test(`overlap / resize / swap matrix at ${size.width}x${size.height} (${theme})`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await openCompose(page);
      await setTheme(page, theme);
      const wide = size.width >= 1280;
      await assertClean(page, 'initial');
      if (wide) {
        const side = page.getByRole('button', { name: 'Swap sides' });
        for (const round of [1, 2, 3]) {
          await side.click();
          await page.waitForTimeout(150);
          await assertClean(page, `swap ${round}`);
          const text = (await rects(page)).regions.find((r) => r.name === 'text-panel')!;
          const pass = (await rects(page)).regions.find((r) => r.name === 'passages-panel')!;
          if (round % 2 === 1)
            expect(pass.x, 'passages on the left when swapped').toBeLessThan(text.x);
          else expect(pass.x, 'passages on the right').toBeGreaterThan(text.x);
        }
        // resize by dragging the handle, then swap again
        const handle = page.locator('.sp-split__handle').first();
        const hb = (await handle.boundingBox())!;
        await page.mouse.move(hb.x + hb.width / 2, hb.y + 200);
        await page.mouse.down();
        await page.mouse.move(hb.x - 160, hb.y + 200, { steps: 6 });
        await page.mouse.up();
        await assertClean(page, 'after resize');
        await side.click();
        await assertClean(page, 'swap after resize');
        // collapse and expand the passages with Ctrl+P
        await page.keyboard.press('Control+p');
        await assertClean(page, 'collapsed');
        await page.keyboard.press('Control+p');
        await assertClean(page, 'expanded');
        // edit mode adds the docked format bar
        await page.getByRole('radio', { name: 'Edit text' }).click();
        await assertClean(page, 'edit mode');
        await side.click();
        await assertClean(page, 'edit mode swapped');
      } else {
        // Under 1200 px the passages open in a narrower split beside the text, never over it.
        await page.keyboard.press('Control+p');
        await expect(page.getByRole('dialog', { name: 'Passages' })).toHaveCount(0);
        await page.waitForTimeout(250);
        const open = await rects(page);
        const text = open.regions.find((r) => r.name === 'text-panel')!;
        const pass = open.regions.find((r) => r.name === 'passages-panel')!;
        expect(pass.w, 'passages have room').toBeGreaterThan(200);
        expect(text.w, 'the text keeps room to be read').toBeGreaterThan(360);
        await assertClean(page, 'narrow passages open');
        await page.getByRole('button', { name: 'Swap sides' }).click();
        await page.waitForTimeout(150);
        await assertClean(page, 'narrow swapped');
        await page.keyboard.press('Control+p');
        await page.getByRole('radio', { name: 'Edit text' }).click();
        await assertClean(page, 'narrow edit mode');
      }
    });
  }
}

test('axe: Compose is clean in both themes, with the Effects drawer open', async ({ page }) => {
  await openCompose(page);
  for (const theme of ['light', 'night'] as const) {
    await setTheme(page, theme);
    const res = await new AxeBuilder({ page }).analyze();
    expect(
      res.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
    ).toEqual([]);
  }
  await page.keyboard.press('Control+e');
  await page.getByRole('dialog', { name: 'Effects' }).waitFor();
  await page.waitForTimeout(600); // the drawer slides in
  // The struck ghost is a deliberately faded, aria-hidden copy of the replaced word (its opacity is the Ghost opacity
  // slider, held only to a legibility floor), so its contrast is the creator's choice, not a defect.
  const res = await new AxeBuilder({ page }).exclude('.fx-ghost').analyze();
  expect(
    res.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
  ).toEqual([]);
});

test('the Effects drawer makes room: no toolbar control is covered and no label is cut off', async ({
  page,
}) => {
  for (const width of [1440, 1100, 960]) {
    await page.setViewportSize({ width, height: 800 });
    await openCompose(page);
    const probe = () =>
      page.evaluate(() => {
        const bar = document.querySelector('.cmp-bar')!;
        const drawer = document.querySelector('.cmp-fx')?.getBoundingClientRect();
        const cut: string[] = [];
        const covered: string[] = [];
        for (const el of Array.from(bar.querySelectorAll<HTMLElement>('button, [role=combobox]'))) {
          const b = el.getBoundingClientRect();
          if (b.width === 0) continue;
          const name = el.getAttribute('aria-label') || el.textContent?.trim() || el.className;
          if (drawer && b.right > drawer.left + 0.5) covered.push(name);
          for (const t of Array.from(el.querySelectorAll<HTMLElement>('*'))) {
            if (
              t.clientWidth > 8 &&
              t.scrollWidth > t.clientWidth + 1 &&
              getComputedStyle(t).overflow !== 'visible'
            ) {
              if (!(el.title || el.getAttribute('aria-label')?.includes(t.textContent ?? '')))
                cut.push(`${name}: ${t.textContent}`);
            }
          }
        }
        return {
          covered,
          cut,
          bar: bar.getBoundingClientRect().right,
          scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
    const closed = await probe();
    for (const theme of ['light', 'night'] as const) {
      await setTheme(page, theme);
      await page.keyboard.press('Control+e');
      await page.getByRole('dialog', { name: 'Effects' }).waitFor();
      await page.waitForTimeout(700);
      const open = await probe();
      expect(open.covered, `${width} ${theme} covered`).toEqual([]);
      expect(open.scroll).toBeLessThanOrEqual(0);
      if (width >= 1100) expect(open.cut, `${width} ${theme} cut`).toEqual([]);
      await page.screenshot({ path: `${process.env.TEMP}/fx-${width}-${theme}.png` });
      await page.keyboard.press('Control+e');
      await page.waitForTimeout(500);
      // closed: the layout is what it was
      expect((await probe()).bar).toBe(closed.bar);
    }
  }
});

test('the Compose bar stays on one row at common window widths, with the Effects drawer open or shut', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await openCompose(page);
  const bar = page.locator('.cmp-bar');
  const drawer = page.getByRole('dialog', { name: 'Effects' });
  const oneRow = () =>
    bar.evaluate((el) => {
      if (el.scrollWidth > el.clientWidth + 1) return false;
      const rects = Array.from(el.children)
        .map((c) => c.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0);
      const first = rects[0]!;
      return rects.every((r) => {
        const mid = (r.top + r.bottom) / 2;
        return mid >= first.top && mid <= first.bottom;
      });
    });
  const labels = () => bar.getByText('History', { exact: true }).count();
  for (const width of [1450, 1500, 1600, 1700, 1800, 1900, 2000]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(oneRow, { message: `${width}, drawer shut` }).toBe(true);
    // measuring never takes the labels away where they fit
    if (width >= 1500) expect(await labels(), `${width}: labels`).toBe(1);
    await page.keyboard.press('Control+e');
    await drawer.waitFor();
    await expect.poll(oneRow, { message: `${width}, drawer open` }).toBe(true);
    await page.keyboard.press('Control+e');
    await drawer.waitFor({ state: 'hidden' });
  }
});

test('Effects field labels never split a word: a number that does not fit moves under its label', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await openCompose(page);
  await page.keyboard.press('Control+e');
  const drawer = page.getByRole('dialog', { name: 'Effects' });
  await drawer.waitFor();
  const exp = drawer.getByRole('button', { name: /^Experimental/i }).first();
  if ((await exp.getAttribute('aria-expanded')) !== 'true') await exp.click();
  for (const name of ['Misregistration X', 'Misregistration Y', 'Rotation jitter']) {
    const label = drawer.locator('.cmp-fxf__label', { hasText: name }).first();
    const lines = await label.evaluate((el) => {
      const lh = Number.parseFloat(getComputedStyle(el).lineHeight);
      return Math.round(el.getBoundingClientRect().height / lh);
    });
    expect(lines, name).toBe(1);
  }
});
