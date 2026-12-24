import { defineConfig } from '@playwright/test';
import { port } from './scripts/test-env.mjs';

// One config for every e2e spec. The Compose specs drive the Vite dev server with the in-page mock (baseURL below);
// the shell, library, observe and zine specs start their own servers or the built app.
// Offset-aware: a run on its own port reuses only its own server, never another run's.
const PORT = port('composeMock');

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  workers: 1,
  // One retry on hosted CI, where a slower runner now and then loses a race; Playwright still reports such a test as flaky.
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1920, height: 1080 },
    headless: true,
  },
  webServer: {
    command: `npx vite --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: true,
    timeout: 120_000,
    env: { VITE_SPECULATE_MOCK: '1' },
  },
});
