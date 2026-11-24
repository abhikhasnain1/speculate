// S9 sweep: every route, in both themes, at three window sizes and two zoom levels. Checks layout (no overlap, nothing
// out of the viewport, no sideways page scroll), axe (zero violations) and that every control has a name.
// Zoom is emulated the way Electron does it: a smaller CSS viewport at a larger device scale.
import { expect, test, type Browser } from '@playwright/test';
import { axeViolations, unnamedControls } from '../helpers/a11y';
import { layoutProblems, smallTargets } from '../helpers/layout';
import { launch, open, startDev, type DevServer } from '../observe/harness';
import { resolveRoutes, type RouteCase } from './routes';
import { port } from '../../../scripts/test-env.mjs';

let dev: DevServer;
let browser: Browser;
let routes: RouteCase[] = [];

test.beforeAll(async () => {
  test.setTimeout(120_000);
  dev = await startDev(port('sweep'), true);
  browser = await launch();
  const { page, context } = await open(browser, dev.url + '/#/texts');
  routes = await resolveRoutes(page);
  await context.close();
});
test.afterAll(async () => {
  await browser?.close();
  dev?.stop();
});

const SIZES = [
  [1180, 760],
  [1920, 1080],
  [2560, 1440],
] as const;
const ZOOMS = [1, 1.5] as const;

async function visit(page: import('@playwright/test').Page, r: RouteCase): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await page.evaluate((h) => (window.location.hash = '#' + h), r.hash);
      break;
    } catch (e) {
      // the dev server can reload the page once after optimising dependencies
      if (attempt > 2) throw e;
      await page.waitForLoadState('load');
    }
  }
  await page.waitForSelector(r.ready, { timeout: 15_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(450);
}

for (const theme of ['light', 'night'] as const) {
  test(`${theme}: layout of every route at every size and zoom`, async () => {
    test.setTimeout(600_000);
    const problems: string[] = [];
    for (const [w, h] of SIZES) {
      for (const zoom of ZOOMS) {
        const { page, context } = await open(
          browser,
          dev.url + '/#/texts',
          { width: Math.round(w / zoom), height: Math.round(h / zoom) },
          theme,
        );
        for (const r of routes.filter((x) => !x.print)) {
          await visit(page, r);
          const found = await layoutProblems(page, {
            // the canvas and the 3D map draw their own children
            ignore: ['.studio-page', '.moveable-control-box', 'canvas', '[data-layout-ignore]'],
          });
          for (const f of found) problems.push(`${theme} ${w}x${h}@${zoom * 100}% ${r.id}: ${f}`);
        }
        await context.close();
      }
    }
    expect(problems).toEqual([]);
  });

  test(`${theme}: every control is at least 24 x 24 px`, async () => {
    test.setTimeout(300_000);
    const { page, context } = await open(browser, dev.url + '/#/texts', undefined, theme);
    const problems: string[] = [];
    for (const r of routes.filter((x) => !x.print)) {
      await visit(page, r);
      for (const t of await smallTargets(page)) problems.push(`${theme} ${r.id}: ${t}`);
    }
    await context.close();
    expect(problems).toEqual([]);
  });

  test(`${theme}: axe finds no violations on any route; no control is unnamed`, async () => {
    test.setTimeout(300_000);
    const { page, context } = await open(browser, dev.url + '/#/texts', undefined, theme);
    const problems: string[] = [];
    for (const r of routes) {
      await visit(page, r);
      // The print route is a stack of pages for the PDF, not a screen: it has no landmarks or heading by design.
      const skip = r.print ? ['landmark-one-main', 'page-has-heading-one', 'region'] : [];
      for (const v of await axeViolations(page, undefined, skip))
        problems.push(`${theme} ${r.id}: ${v}`);
      if (!r.print)
        for (const u of await unnamedControls(page))
          problems.push(`${theme} ${r.id}: unnamed ${u}`);
    }
    await context.close();
    expect(problems).toEqual([]);
  });
}
