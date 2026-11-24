// Prints the licence notices of the npm packages that actually ship in the app, as JSON on stdout.
//
//   node scripts/npm-notices.mjs > npm-notices.json
//
// "Ships" = the transitive closure (dependencies + non-optional peers) of the runtime packages listed in package.json.
// Everything in package.json is declared under "dependencies", so build/test tooling is excluded by name (DEV_ONLY).
// Licence data comes from license-checker-rseidelsohn; the closure keeps its output to what is bundled into the
// renderer and the Electron main process. packaging/windows/generate_notices.py merges this with the Python notices.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const checker = require('license-checker-rseidelsohn');
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const DEV_ONLY = [
  /^@axe-core\//,
  /^@eslint\//,
  /^@playwright\//,
  /^@testing-library\//,
  /^@types\//,
  /^@vitejs\//,
  /^electron$/,
  /^electron-builder$/,
  /^eslint$/,
  /^jsdom$/,
  /^license-checker-rseidelsohn$/,
  /^msw$/,
  /^openapi-typescript$/,
  /^prettier$/,
  /^typescript$/,
  /^typescript-eslint$/,
  /^vite$/,
  /^vitest$/,
];

const pkg = JSON.parse(fs.readFileSync(path.join(desktop, 'package.json'), 'utf8'));
const roots = Object.keys(pkg.dependencies ?? {}).filter((n) => !DEV_ONLY.some((re) => re.test(n)));

function readPkg(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  } catch {
    return null;
  }
}

/** Node resolution: nearest node_modules/<name> walking up from `from`. */
function locate(name, from) {
  let dir = from;
  for (;;) {
    const candidate = path.join(dir, 'node_modules', name);
    if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

const closure = new Map(); // directory -> package.json
const pending = roots.map((name) => locate(name, desktop)).filter(Boolean);
while (pending.length) {
  const dir = pending.pop();
  if (closure.has(dir)) continue;
  const meta = readPkg(dir);
  if (!meta) continue;
  closure.set(dir, meta);
  const names = new Set(Object.keys(meta.dependencies ?? {}));
  for (const [peer, range] of Object.entries(meta.peerDependencies ?? {})) {
    if (!meta.peerDependenciesMeta?.[peer]?.optional && range) names.add(peer);
  }
  for (const name of names) {
    const found = locate(name, dir);
    if (found && !closure.has(found)) pending.push(found);
  }
}

const found = await new Promise((resolve, reject) =>
  checker.init({ start: desktop, excludePrivatePackages: true }, (err, data) =>
    err ? reject(err) : resolve(data),
  ),
);

const real = (p) => path.resolve(p).toLowerCase();
const wanted = new Set([...closure.keys()].map(real));
const out = [];
for (const [key, info] of Object.entries(found)) {
  if (!info.path || !wanted.has(real(info.path))) continue;
  const at = key.lastIndexOf('@');
  let text = '';
  if (info.licenseFile && fs.existsSync(info.licenseFile)) {
    const base = path.basename(info.licenseFile).toLowerCase();
    // license-checker falls back to README for packages without a licence file; do not ship those as the notice.
    if (!base.startsWith('readme')) text = fs.readFileSync(info.licenseFile, 'utf8');
  }
  out.push({
    name: key.slice(0, at),
    version: key.slice(at + 1),
    license: Array.isArray(info.licenses) ? info.licenses.join(' AND ') : String(info.licenses),
    url: info.repository ?? info.url ?? '',
    publisher: info.publisher ?? '',
    text,
  });
}
out.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
process.stdout.write(JSON.stringify({ roots: roots.length, packages: out }, null, 2));
