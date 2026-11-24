import { builtinModules } from 'node:module';
import { defineConfig } from 'vite';
import { stripMock } from './scripts/strip-mock.mjs';

// Builds the electron main process to dist-electron/ as CommonJS. The preload has its own config (vite.preload.config.ts).
// SPECULATE_STRIP_MOCK=1 (set by the packaging build) replaces the MSW mock engine with a stub.
export default defineConfig({
  plugins: [stripMock()],
  build: {
    outDir: 'dist-electron',
    emptyOutDir: true,
    minify: false,
    sourcemap: true,
    target: 'node22',
    lib: {
      entry: { main: 'electron/main.ts' },
      formats: ['cjs'],
      fileName: (_format, name) => `${name}.cjs`,
    },
    rollupOptions: {
      external: [
        'electron',
        'msw',
        /^msw\//,
        ...builtinModules,
        ...builtinModules.map((m) => `node:${m}`),
      ],
    },
  },
});
