// Starts the real /v2 engine with the fake embedder on a temp data root (as godot/speculate/tests/contract/run_contract.ps1
// does), runs the contract suite against it with vitest, then stops the engine and removes the data root.
//   node scripts/contract-real.mjs [--python <exe>] [--port <n>]
import { spawnSync } from 'node:child_process';
import { desktopDir, startFakeEngine } from './engine-harness.mjs';

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
};

let engine;
try {
  engine = await startFakeEngine({
    python: arg('--python'),
    port: arg('--port') ? Number(arg('--port')) : undefined,
  });
} catch (error) {
  console.error(String(error.message ?? error));
  process.exit(1);
}
console.log(`Engine up at ${engine.url} (fake embedder, temp data root ${engine.work})`);
let code;
try {
  const exe = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const r = spawnSync(exe, ['vitest', 'run', 'tests/contract'], {
    cwd: desktopDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, SPECULATE_CONTRACT_URL: engine.url },
  });
  code = r.status ?? 1;
} finally {
  engine.stop();
}
process.exit(code);
