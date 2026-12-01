import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/** Loads the kit with fonts ready and collects console errors. */
async function openKit(page: Page, theme: 'light' | 'night' = 'light') {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`/?theme=${theme}#kit`);
  await page.waitForSelector('[data-testid="kit"]');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  return errors;
}

test('kit renders both themes with no console errors and no horizontal overflow', async ({
  page,
}) => {
  const errors = await openKit(page);
  expect(errors).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const fonts = await page.evaluate(() =>
    ['Inter', 'Newsreader', 'Fraunces', 'JetBrains Mono', 'Archivo Black'].map((f) => [
      f,
      document.fonts.check(`16px "${f}"`),
    ]),
  );
  expect(fonts).toEqual([
    ['Inter', true],
    ['Newsreader', true],
    ['Fraunces', true],
    ['JetBrains Mono', true],
    ['Archivo Black', true],
  ]);
});

test('kit screenshots (paper, night, mobile width)', async ({ page }, info) => {
  await openKit(page);
  await page.screenshot({ path: info.outputPath('kit-pair-full.png'), fullPage: true });
  for (const id of [
    'colour',
    'type',
    'icons',
    'buttons',
    'tags',
    'inputs',
    'overlays',
    'feedback',
    'library',
    'studio',
  ]) {
    await page.locator(`#${id}`).screenshot({ path: info.outputPath(`kit-${id}.png`) });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, 'no horizontal scroll at phone width').toBeLessThanOrEqual(0);
  await page.screenshot({ path: info.outputPath('kit-narrow.png'), fullPage: false });
});

for (const theme of ['light', 'night'] as const) {
  test(`axe: the whole kit is clean in ${theme} (colour contrast included)`, async ({ page }) => {
    await openKit(page, theme);
    await page
      .getByRole('radiogroup', { name: 'Theme view' })
      .getByRole('radio', { name: theme === 'light' ? 'Paper' : 'Night' })
      .click();
    await page.waitForTimeout(200);
    const results = await new AxeBuilder({ page }).disableRules(['region']).analyze();
    const summary = results.violations.map(
      (v) =>
        `${v.id} (${v.impact}): ${v.nodes
          .slice(0, 3)
          .map((n) => n.target.join(' '))
          .join(' | ')}`,
    );
    expect(summary).toEqual([]);
  });
}
