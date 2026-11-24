// Starts the real /v2 engine with the fake embedder on a temp data root (tests/v2/serve_fake_engine.py).
// Shared by scripts/contract-real.mjs and the Playwright real-engine journey.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const desktopDir = path.resolve(here, '..');
export const engineDir = path.resolve(desktopDir, '..', 'engine');
const defaultVenv = String.raw`F:\Files and Projects\Godot Projects\Speculate-builds\venv-build\Scripts\python.exe`;

export function pythonExe(explicit) {
  return (
    explicit ??
    process.env.SPECULATE_PYTHON ??
    (fs.existsSync(defaultVenv) ? defaultVenv : 'python')
  );
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** Resolves { url, work, stop() } once /v2/models answers; rejects with the engine log tail if it never does. */
export async function startFakeEngine({ python, port, timeoutMs = 90_000 } = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'speculate-engine-'));
  const chosen = port ?? (await freePort());
  const url = `http://127.0.0.1:${chosen}`;
  const logFile = path.join(work, 'engine.log');
  const log = fs.openSync(logFile, 'w');
  const child = spawn(
    pythonExe(python),
    [
      'tests/v2/serve_fake_engine.py',
      '--data-root',
      path.join(work, 'data'),
      '--port',
      String(chosen),
    ],
    { cwd: engineDir, stdio: ['ignore', log, log], windowsHide: true },
  );
  const stop = () => {
    if (child.exitCode === null) {
      if (process.platform === 'win32')
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else child.kill('SIGKILL');
    }
    try {
      fs.closeSync(log);
    } catch {
      /* already closed */
    }
    // On Windows the killed engine can hold its files for a moment, so retry; a temp folder that still cannot be
    // removed is left for the OS rather than failing a test that already passed.
    try {
      fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (err) {
      console.warn(`engine-harness: could not remove ${work}: ${err.code ?? err}`);
    }
  };
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (child.exitCode !== null) break;
    try {
      const res = await fetch(`${url}/v2/models`, { signal: AbortSignal.timeout(2000) });
      if (res.status === 200) return { url, work, stop };
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  const tail = fs.readFileSync(logFile, 'utf8').split('\n').slice(-25).join('\n');
  stop();
  throw new Error(`The engine did not start.\n${tail}`);
}
