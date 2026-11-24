// npm run shots:update: regenerate the committed screenshots in docs/design/release-polish/shots.
// Every other test run writes screenshots to a scratch folder (see scripts/test-env.mjs); this is the one command
// that writes into the repo. Builds first because the zine export spec drives the built Electron app.
import { spawnSync } from 'node:child_process';

const specs = [
  'tests/e2e/compose/shots.spec.ts',
  'tests/e2e/hardening/shots.spec.ts',
  'tests/e2e/library/library.spec.ts',
  'tests/e2e/observe/observe.spec.ts',
  'tests/e2e/shell/shell.spec.ts',
  'tests/e2e/zines/zines.spec.ts',
  'tests/e2e/zines/export.spec.ts',
];
const env = { ...process.env, SPECULATE_UPDATE_SHOTS: '1', SPECULATE_HIDDEN: '1' };
const run = (cmd, argv) =>
  spawnSync(cmd, argv, { stdio: 'inherit', env, shell: process.platform === 'win32' });
const built = run('npm', ['run', 'build']);
if (built.status !== 0) process.exit(built.status ?? 1);
process.exit(run('npx', ['playwright', 'test', ...specs]).status ?? 1);
