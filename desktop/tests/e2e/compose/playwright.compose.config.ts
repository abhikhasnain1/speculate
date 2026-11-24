import { defineConfig } from '@playwright/test';
import { port } from '../../../scripts/test-env.mjs';

/** Compose e2e in headless Chromium against the Vite dev server with the MSW mock (no window is ever shown). */
// Offset-aware: a run on its own port reuses only its own server, never another run's.
const PORT = port('composeMock');

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts/,
  timeout: 90_000,
  workers: 1,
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
