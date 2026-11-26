// Launches the delivered Speculate.exe hidden through Playwright's _electron, waits for the engine, then quits normally.
// Usage: node smoke_release_driver.mjs <node_modules-dir> <Speculate.exe> <envJson>   (prints one JSON line)
import { createRequire } from 'node:module';
import path from 'node:path';

const [, , nodeModules, exe, envJson] = process.argv;
// Resolve from the folder that contains the given node_modules, so the checkout's own node_modules is never needed.
const require = createRequire(path.join(path.resolve(nodeModules), '..', 'package.json'));
const { _electron: electron } = require('@playwright/test');
const env = { ...process.env, ...JSON.parse(envJson), SPECULATE_HIDDEN: '1' };
for (const k of ['SPECULATE_MOCK', 'SPECULATE_ENGINE_URL', 'VITE_DEV_SERVER_URL', 'ELECTRON_RUN_AS_NODE']) delete env[k];

// Electron reads the Windows profile folders from the shell, not from APPDATA, so give the run its own settings folder;
// otherwise it reads (and may write) the real user's window state and preferences.
const userData = path.join(path.dirname(path.resolve(env.WISP_DATA_DIR)), 'userdata');
const app = await electron.launch({ executablePath: exe, args: ['--user-data-dir=' + userData], env, timeout: 60_000 });
const result = { passed: false };
try {
  const used = await app.evaluate(({ app }) => app.getPath('userData'));
  if (path.resolve(used).toLowerCase() !== path.resolve(userData).toLowerCase()) throw new Error('settings folder not isolated: ' + used);
  const page = await app.firstWindow();
  await page.waitForSelector('[data-testid="shell"]', { timeout: 60_000 });
  result.title = await page.title();
  result.visible = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible());
  const deadline = Date.now() + 90_000;
  for (;;) {
    const status = await page.evaluate(() => window.speculate.engineStatus());
    result.engine = { mode: status.mode, phase: status.phase, ready: status.ready, message: status.message };
    if (status.ready) break;
    if (status.phase === 'failed' || Date.now() > deadline) throw new Error('engine not ready: ' + JSON.stringify(status));
    await new Promise((r) => setTimeout(r, 250));
  }
  result.passed = true;
} finally {
  // A close that hangs must not hold the smoke for ever; the caller kills whatever is left of the app.
  await Promise.race([app.close(), new Promise((r) => setTimeout(r, 30_000))]);
}
console.log(JSON.stringify(result));
