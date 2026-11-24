// Screen review helper: npm run screens -- [--overlaps] [--sizes 960x720,1440x900] [--collapsed] [--zoom 1.25] <route>...
//
// Opens each hash route (e.g. /observe/edb_mock0011, /zines/<id>) of the mock-mode renderer in headless Chromium at
// 1440x900 and 1100x720, in light and night, waits for it to settle and saves PNGs, printing every path so you can
// open the images. Files go to SPECULATE_SHOTS_DIR/screens or a scratch folder in the OS temp dir (never the committed
// shots). --sizes replaces the two default sizes; --collapsed saves with the sidebar collapsed; --zoom sets the
// interface size preference (as the app does: the window's CSS size shrinks by the factor and the picture is drawn at that device scale). --overlaps also runs the e2e overlap report on each screen and prints the problems. The dev server uses
// --step <name> runs a named scripted state from scripts/screens-steps.mjs (Observe: results, words, theme, bridges, missing, label) after the
// clicks; --mock-query mockPoints=1200 adds query parameters to the page URL (the mock reads mockPoints and mockLayoutMs).
// --click "Overview,Colour by,Colour: map region" clicks those radios, buttons, menus and menu options (by name, in order) before the shot, for modes that are
// not in the URL. The dev server uses
// the SPECULATE_TEST_PORT_OFFSET port, so parallel runs do not collide (see scripts/test-env.mjs).
// Node strips the TypeScript types of the shared harness on import (Node 22.18+).
/* global localStorage */
import { launch, open, overlapReport, startDev } from '../tests/e2e/observe/harness.ts';
import path from 'node:path';
import { port, shotsDir } from './test-env.mjs';
import { steps } from './screens-steps.mjs';

const args = process.argv.slice(2);
const overlaps = args.includes('--overlaps');
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const valueOf = new Set(
  [opt('--sizes'), opt('--zoom'), opt('--click'), opt('--step'), opt('--mock-query')].filter(
    Boolean,
  ),
);
const stepName = opt('--step');
const mockQuery = opt('--mock-query');
const clicks = (opt('--click') ?? '')
  .split(',')
  .map((c) => c.trim())
  .filter(Boolean);
const collapsed = args.includes('--collapsed');
const zoom = Number(opt('--zoom') ?? 1);
const routes = args.filter((a) => !a.startsWith('--') && !valueOf.has(a));
if (routes.length === 0) {
  console.error(
    'Usage: npm run screens -- [--overlaps] <route> [<route>...]   e.g. /observe /zines/<id>',
  );
  process.exit(2);
}

const SIZES = opt('--sizes')
  ? opt('--sizes')
      .split(',')
      .map((s) => {
        const [width, height] = s.split('x').map(Number);
        return { width, height };
      })
  : [
      { width: 1440, height: 900 },
      { width: 1100, height: 720 },
    ];
const THEMES = ['light', 'night'];
const out = shotsDir('screens');
const slug = (route) => route.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'home';

const dev = await startDev(port('screens'), true);
const browser = await launch();
let problemCount = 0;
try {
  for (const route of routes) {
    for (const size of SIZES) {
      for (const theme of THEMES) {
        const hash = route.startsWith('/') ? route : `/${route}`;
        const { page, context, errors } = await open(
          browser,
          `${dev.url}/${mockQuery ? `?${mockQuery}` : ''}#${hash}`,
          zoom === 1
            ? size
            : { width: Math.round(size.width / zoom), height: Math.round(size.height / zoom) },
          theme,
          zoom,
        );
        try {
          if (collapsed) {
            await page.evaluate(
              ([col]) => {
                const k = 'speculate.prefs.v1';
                const prefs = JSON.parse(localStorage.getItem(k) ?? '{}');
                localStorage.setItem(
                  k,
                  JSON.stringify({ ...prefs, railCollapsed: col || prefs.railCollapsed }),
                );
              },
              [collapsed],
            );
            if (collapsed) await page.reload();
            await page.waitForSelector('[data-testid="shell"]');
          }
          // Settle: network quiet, fonts loaded, then a beat for entry animations and layout effects.
          await page.waitForLoadState('networkidle').catch(() => {});
          await page.evaluate('document.fonts.ready');
          await page.waitForTimeout(600);
          for (const name of clicks) {
            await page
              .getByRole('radio', { name })
              .or(page.getByRole('button', { name }))
              .or(page.getByRole('combobox', { name }))
              .or(page.getByRole('option', { name }))
              .first()
              .click();
            await page.waitForTimeout(500);
          }
          if (stepName) {
            if (!steps[stepName]) throw new Error(`Unknown --step ${stepName}`);
            await steps[stepName](page);
            await page.waitForTimeout(400);
          }
          const file = path.join(
            out,
            `${slug(route)}-${size.width}x${size.height}${collapsed ? '-collapsed' : ''}${zoom !== 1 ? `-z${zoom}` : ''}${clicks.length ? `-${slug(clicks.join('_'))}` : ''}${stepName ? `-${stepName}` : ''}-${theme}.png`,
          );
          await page.screenshot({ path: file });
          console.log(file);
          if (errors.length) console.log(`  console errors: ${errors.join(' | ')}`);
          if (overlaps) {
            const problems = await overlapReport(page, 'body');
            problemCount += problems.length;
            for (const p of problems)
              console.log(`  [${hash} ${size.width}x${size.height} ${theme}] ${p}`);
          }
        } finally {
          await context.close();
        }
      }
    }
  }
} finally {
  await browser.close();
  dev.stop();
}
if (overlaps)
  console.log(problemCount === 0 ? 'No overlap problems.' : `${problemCount} overlap problem(s).`);
