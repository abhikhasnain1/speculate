// Fails if any production or dev dependency has a licence outside the allowlist.
import { spawnSync } from 'node:child_process';

const allow =
  'MIT;ISC;BSD-2-Clause;BSD-3-Clause;Apache-2.0;MPL-2.0;0BSD;CC0-1.0;BlueOak-1.0.0;Python-2.0;Unlicense;CC-BY-4.0;MIT-0;Zlib';
// Documented exceptions (dev-only build tooling): spdx-* are CC-BY-3.0 SPDX data (license-checker deps); truncate-utf8-bytes is WTFPL (electron-builder via sanitize-filename).
const exceptions = ['spdx-exceptions@2.5.0', 'spdx-ranges@2.1.1', 'truncate-utf8-bytes@1.0.2'].join(
  ';',
);
const exe = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const r = spawnSync(
  exe,
  [
    'license-checker-rseidelsohn',
    '--onlyAllow',
    allow,
    '--excludePrivatePackages',
    '--excludePackages',
    exceptions,
    '--summary',
  ],
  {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  },
);
process.exit(r.status ?? 1);
