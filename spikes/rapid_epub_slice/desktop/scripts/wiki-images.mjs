// Checks the pictures a capture run saved and copies them into src/features/wiki/images/.
//   node scripts/wiki-images.mjs <capture-out-folder> [--dry]
// Refuses a name the Wiki would not accept, a WebP that is animated but not named *-anim.webp (or the reverse), a single
// file over 3 MB, or a folder that would pass the budget in src/features/wiki/images.ts (40 MB).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dest = path.join(desktop, 'src/features/wiki/images');
const BUDGET = 40 * 1024 * 1024;
const [src, ...rest] = process.argv.slice(2);
if (!src) {
  console.error('usage: node scripts/wiki-images.mjs <capture-out-folder> [--dry]');
  process.exit(2);
}
const dry = rest.includes('--dry');
const problems = [];
const files = fs.readdirSync(src).filter((f) => /\.(png|webp|jpg|gif)$/.test(f));
let total = fs
  .readdirSync(dest)
  .filter((f) => !files.includes(f))
  .reduce((n, f) => n + fs.statSync(path.join(dest, f)).size, 0);
for (const f of files) {
  const buf = fs.readFileSync(path.join(src, f));
  if (!/^[a-z0-9][a-z0-9_.-]*$/.test(f) || f.includes('..'))
    problems.push(`${f}: name not accepted by the Wiki`);
  if (buf.length > 3 * 1024 * 1024)
    problems.push(
      `${f}: ${(buf.length / 1048576).toFixed(1)} MB is over the 3 MB limit for one file`,
    );
  if (f.endsWith('.webp')) {
    const anim = buf.includes(Buffer.from('ANIM'));
    if (anim !== f.endsWith('-anim.webp'))
      problems.push(
        `${f}: ${anim ? 'animated but not named *-anim.webp' : 'named *-anim.webp but not animated'}`,
      );
  }
  total += buf.length;
}
if (total > BUDGET)
  problems.push(
    `folder would be ${(total / 1048576).toFixed(1)} MB, over the ${BUDGET / 1048576} MB budget`,
  );
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
for (const f of files) {
  if (!dry) fs.copyFileSync(path.join(src, f), path.join(dest, f));
  console.log((dry ? 'would copy ' : 'copied ') + f);
}
console.log(`${files.length} file(s); images folder ${(total / 1048576).toFixed(1)} MB of 40`);
