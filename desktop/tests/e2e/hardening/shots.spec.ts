// Final screenshots of every route in light and night at 1920x1080 (docs/design/release-polish/shots/final).
import { test, type Browser } from '@playwright/test';
import path from 'node:path';
import { launch, open, startDev, type DevServer } from '../observe/harness';
import { resolveRoutes } from './routes';
import { port, shotsDir } from '../../../scripts/test-env.mjs';

let OUT = '';
let dev: DevServer;
let browser: Browser;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  OUT = shotsDir('final');
  dev = await startDev(port('shots'), true);
  browser = await launch();
});
test.afterAll(async () => {
  await browser?.close();
  dev?.stop();
});

for (const theme of ['light', 'night'] as const) {
  test(`final screenshots: every route, ${theme}`, async () => {
    test.setTimeout(300_000);
    const { page, context } = await open(
      browser,
      dev.url + '/#/texts',
      { width: 1920, height: 1080 },
      theme,
    );
    const routes = await resolveRoutes(page);
    for (const r of routes) {
      await page.evaluate((h) => (window.location.hash = '#' + h), r.hash);
      await page.waitForSelector(r.ready, { timeout: 20_000 });
      await page.evaluate(() => document.fonts.ready);
      if (r.id === 'observe-db') {
        await page.getByTestId('query-input').fill('rain and harbour');
        await page.getByTestId('query-input').press('Enter');
        await page.getByTestId('passage-card').first().waitFor();
      }
      if (r.id === 'compose') {
        await page
          .locator('.fx-mark')
          .first()
          .waitFor({ timeout: 5000 })
          .catch(() => undefined);
      }
      await page.waitForTimeout(700);
      await page.screenshot({ path: path.join(OUT, `${r.id}-${theme}.png`) });
    }
    await context.close();
  });
}
