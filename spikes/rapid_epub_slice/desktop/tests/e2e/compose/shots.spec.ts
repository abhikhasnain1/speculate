import { test } from '@playwright/test';
import path from 'node:path';
import { openCompose, setTheme } from './helpers';
import { shotsDir } from '../../../scripts/test-env.mjs';

const STYLES = [
  'underline',
  'block',
  'rounded',
  'cite_sup',
  'cite_sub',
  'strike_ghost',
  'riso_overprint',
  'ink_bleed',
  'marginal_tick',
];

/** Screenshots at 1920x1080, light and night: the screen, the Effects drawer, and the sheet in every style. */
test('screenshots', async ({ page }) => {
  const OUT = shotsDir('compose');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openCompose(page);
  const pm = page.locator('[data-testid="compose-sheet"] .ProseMirror');
  await pm.focus();
  await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 9; i++) {
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    await page.keyboard.press('ArrowRight');
  }
  await page.waitForTimeout(400);
  await page.mouse.move(5, 5);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (const theme of ['light', 'night'] as const) {
    await setTheme(page, theme);
    await page.screenshot({ path: path.join(OUT, `compose-${theme}.png`) });
    await page.keyboard.press('Control+e');
    await page.getByRole('dialog', { name: 'Effects' }).waitFor();
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(OUT, `effects-drawer-${theme}.png`) });
    for (const style of STYLES) {
      await page.locator(`[role=radio][data-style="${style}"]`).first().click();
      await page.waitForTimeout(450);
      await page.screenshot({
        path: path.join(OUT, `effect-${style}-${theme}.png`),
        clip: { x: 220, y: 160, width: 1000, height: 560 },
      });
    }
    await page
      .getByRole('dialog', { name: 'Effects' })
      .getByRole('button', { name: 'Close' })
      .click();
    await page.waitForTimeout(300);
  }
});
