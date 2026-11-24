import fs from 'node:fs';
import { createRequire } from 'node:module';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import { port } from './scripts/test-env.mjs';

const require = createRequire(import.meta.url);

/** Serves MSW's service worker in dev only (plain-browser mock mode); it is never part of a build. */
function mswWorker(): Plugin {
  return {
    name: 'speculate-msw-worker',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/mockServiceWorker.js', (_req, res) => {
        res.setHeader('Content-Type', 'text/javascript');
        res.end(fs.readFileSync(require.resolve('msw/mockServiceWorker.js')));
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), mswWorker()],
  server: {
    port: port('dev'),
    strictPort: true,
    // Plain-browser development against the dev engine (Electron uses speculate-api:// instead).
    proxy: {
      '/v2': {
        target: `http://127.0.0.1:${port('engine')}`,
        // The engine refuses any request carrying an Origin header.
        configure: (proxy) => proxy.on('proxyReq', (req) => req.removeHeader('origin')),
      },
    },
  },
  build: { outDir: 'dist', emptyOutDir: true },
  test: {
    environment: 'jsdom',
    include: ['tests/unit/**/*.test.{ts,tsx}', 'tests/contract/**/*.test.{ts,tsx}'],
    setupFiles: ['./vitest.setup.ts'],
    testTimeout: 30_000,
  },
});
