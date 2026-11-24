import { builtinModules } from 'node:module';
import { defineConfig } from 'vite';

// The sandboxed preload can only require('electron'): it must be one self-contained CommonJS file (no chunks).
export default defineConfig({
  build: {
    outDir: 'dist-electron',
    emptyOutDir: false,
    minify: false,
    sourcemap: true,
    target: 'node22',
    lib: {
      entry: { preload: 'electron/preload.ts' },
      formats: ['cjs'],
      fileName: () => 'preload.cjs',
    },
    rollupOptions: {
      external: ['electron', ...builtinModules, ...builtinModules.map((m) => `node:${m}`)],
    },
  },
});
