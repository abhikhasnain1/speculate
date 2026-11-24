// Single source for the ports and the screenshot folder every test and dev script uses, so several
// checkouts can run the app and the e2e suite side by side without colliding.
//
//   SPECULATE_TEST_PORT_OFFSET  integer added to every port below (default 0: the classic ports).
//                               Use a distinct offset per parallel run, e.g. 300, 600, 900.
//   SPECULATE_SHOTS_DIR         where specs write screenshots (default: a scratch folder in the OS temp dir).
//   SPECULATE_UPDATE_SHOTS=1    write into the committed docs/design/release-polish/shots instead (npm run shots:update).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const committedShots = path.resolve(desktop, '../../../docs/design/release-polish/shots');

/** The default (offset 0) port of every server the tests and dev scripts start. Keep each one distinct. */
const BASE = {
  dev: 5173, // npm run dev / dev:mock
  composeMock: 5191, // Playwright webServer (Vite + MSW mock)
  composeReal: 5192, // Vite without the mock, proxying to the real engine
  zines: 5192, // zines spec (mock); runs on its own, never alongside composeReal
  observe: 5188,
  observeReal: 5189,
  observeTypes: 5195, // the search-types spec
  observeFilters: 5197, // the filters spec
  observeWords: 5240, // the distinctive words, theme trace, missing regions and Bridges spec
  shellMock: 5211,
  shellReal: 5212,
  sweep: 5231,
  perfMock: 5233,
  perfReal: 5234,
  shots: 5235,
  screens: 5236, // npm run screens
  visual: 5199,
  engine: 8765, // the engine behind Vite's /v2 proxy (and Electron's default dev engine)
};

export const portOffset = (() => {
  const raw = process.env.SPECULATE_TEST_PORT_OFFSET;
  if (raw === undefined || raw === '') return 0;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 20000)
    throw new Error(`SPECULATE_TEST_PORT_OFFSET must be an integer from 0 to 20000, got "${raw}"`);
  return n;
})();

/** The port for a named server, shifted by SPECULATE_TEST_PORT_OFFSET. */
export function port(name) {
  if (!(name in BASE)) throw new Error(`Unknown test port "${name}"`);
  return BASE[name] + portOffset;
}

/** Every port this offset uses (for stale-process guards). */
export function allPorts() {
  return [...new Set(Object.values(BASE))].map((p) => p + portOffset);
}

let announced = false;

/**
 * Folder for the screenshots of one spec group (e.g. "shell"). Never the committed folder unless
 * SPECULATE_UPDATE_SHOTS=1; otherwise SPECULATE_SHOTS_DIR or a per-offset scratch folder in the OS temp dir.
 * Creates the folder and prints the root once per process.
 */
export function shotsDir(sub = '') {
  let root;
  if (process.env.SPECULATE_UPDATE_SHOTS === '1') root = committedShots;
  else if (process.env.SPECULATE_SHOTS_DIR) root = path.resolve(process.env.SPECULATE_SHOTS_DIR);
  else root = path.join(os.tmpdir(), `speculate-shots-${portOffset}`);
  if (!announced) {
    announced = true;
    console.log(`Screenshots go to ${root}`);
  }
  const dir = sub ? path.join(root, sub) : root;
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
