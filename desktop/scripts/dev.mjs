// Dev runner: Vite dev server + Electron pointed at it. `--mock` runs MSW in the Electron main process (no engine).
// Without it Electron attaches to the dev engine on 127.0.0.1:8765 (or SPECULATE_ENGINE_URL).
// SPECULATE_TEST_PORT_OFFSET shifts the Vite port and that engine port (see scripts/test-env.mjs).
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { build, createServer } from 'vite';
import { port, portOffset } from './test-env.mjs';

const require = createRequire(import.meta.url);
const mock = process.argv.includes('--mock');
const electronPath = require('electron');

await build({ configFile: 'vite.electron.config.ts', logLevel: 'warn' });
await build({ configFile: 'vite.preload.config.ts', logLevel: 'warn' });
if (mock) process.env.VITE_SPECULATE_MOCK = '1';
const server = await createServer({ configFile: 'vite.config.ts' });
await server.listen();
const url = server.resolvedUrls?.local[0] ?? `http://localhost:${port('dev')}/`;
const child = spawn(electronPath, ['.'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    VITE_DEV_SERVER_URL: url,
    ...(portOffset && !process.env.SPECULATE_ENGINE_URL
      ? { SPECULATE_ENGINE_URL: `http://127.0.0.1:${port('engine')}` }
      : {}),
    ...(mock ? { VITE_SPECULATE_MOCK: '1', SPECULATE_MOCK: '1' } : {}),
  },
});
child.on('exit', async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
