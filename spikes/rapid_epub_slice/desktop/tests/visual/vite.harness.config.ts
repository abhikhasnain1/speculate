import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { port } from '../../scripts/test-env.mjs';

const desktop = fileURLToPath(new URL('../..', import.meta.url));

/** Serves tests/visual/harness (icon grid and the kit) from source. No Electron needed. */
export default defineConfig({
  root: fileURLToPath(new URL('./harness', import.meta.url)),
  plugins: [react()],
  server: { port: port('visual'), strictPort: true, host: '127.0.0.1', fs: { allow: [desktop] } },
  logLevel: 'warn',
});
