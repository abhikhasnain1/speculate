import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { port } from '../../scripts/test-env.mjs';

const desktop = fileURLToPath(new URL('../..', import.meta.url));

/** npx playwright test -c tests/visual/playwright.visual.config.ts   (headless Chromium; no window is shown) */
export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  timeout: 120_000,
  workers: 1,
  reporter: [['list']],
  outputDir: '../../test-results/visual',
  use: {
    baseURL: `http://127.0.0.1:${port('visual')}`,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
  },
  webServer: {
    command: 'npx vite --config tests/visual/vite.harness.config.ts',
    cwd: desktop,
    url: `http://127.0.0.1:${port('visual')}`,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
