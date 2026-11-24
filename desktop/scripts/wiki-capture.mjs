// Wiki capture tooling: drives a BUILT Speculate hidden and saves stills and short animations for the Wiki.
//
//   node scripts/wiki-capture.mjs --app <Speculate.exe | dist-electron/main.cjs> --out <folder> --steps <steps.mjs>
//        [--size 1440x900] [--width 1600] [--quality 0.86] [--scratch <folder>] [--data-from <folder>]
//
// --app      the packaged EXE (release/win-unpacked/Speculate.exe) or a built dist-electron/main.cjs (run `npm run build`).
// --out      where the pictures go (created). Nothing is written next to the app or into the real profile.
// --steps    a module whose default export is `async (cap) => {...}`; `cap` is the helper API below.
// --size     the window's content size while capturing (default 1440x900). The picture is as sharp as the window is large;
//            use a bigger window or `cap.zoom(1.25)` for fine detail, then --width scales the saved file.
// --width    saved width in px for stills (default 1600; never upscaled). Animations use `cap.record({ width })` (default 960).
// --scratch  scratch root for the user-data, project data and log folders (default <out>/../wiki-capture-scratch).
//            The app NEVER sees the real %LOCALAPPDATA%\Speculate: SPECULATE_HIDDEN=1, --user-data-dir, WISP_DATA_DIR and
//            SPECULATE_LOG_DIR all point into the scratch root, and the script refuses to run if userData is not inside it.
// --mock    (dist-electron only) run the in-process mock engine instead of the real one.
// --data-from  optional folder copied into the scratch project data before launch (a copy of the bundled sample).
//
// The `cap` helper API (all steps are plain awaits):
//   cap.page                       the Playwright Page of the app window; use any locator on it
//   cap.nav(name)                  click the sidebar link with that name, then settle
//   cap.click(target)              click a role/name string "button:Save" or "link:Observe", a text, or a CSS selector
//   cap.type(target, text)         fill an input/textarea, then settle
//   cap.press(key)                 keyboard key, e.g. "Enter", "Control+k"
//   cap.wait(ms)                   sleep
//   cap.size(w, h) / cap.zoom(f)   set the window content size / interface zoom factor
//   cap.still(name, opts?)         save <out>/<name>.webp  (opts: { selector, width, quality })  -> path
//   cap.record(name, opts?)        save <out>/<name>-anim.webp (opts: { seconds=3, fps=10, selector, width=960, quality=0.8,
//                                  during: async () => {} runs while recording, e.g. a drag or a click }) -> path
// Names are lower-case letters, digits, dots, dashes and underscores (the Wiki only accepts those). Then run
// `node scripts/wiki-images.mjs <out>` to check them and copy them into src/features/wiki/images/.
/* global atob, btoa, Blob, createImageBitmap, OffscreenCanvas, requestAnimationFrame -- these run inside the app page via page.evaluate */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(desktop, 'package.json'));
const { _electron: electron } = require('@playwright/test');
const win = (p) => path.resolve(p).split('/').join('\\');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NAME = /^[a-z0-9][a-z0-9_.-]*$/;

/** Join the lossy WebP frames (as a Chromium canvas writes them) into one animated WebP. Pure RIFF, no dependency. */
export function muxAnimatedWebp(frames, width, height, loops = 0) {
  const u32 = (n) => Buffer.from([n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]);
  const u24 = (n) => Buffer.from([n & 255, (n >> 8) & 255, (n >> 16) & 255]);
  const chunk = (id, body) =>
    Buffer.concat([
      Buffer.from(id),
      u32(body.length),
      body,
      body.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0),
    ]);
  const parts = [];
  parts.push(
    chunk('VP8X', Buffer.concat([Buffer.from([0x02, 0, 0, 0]), u24(width - 1), u24(height - 1)])),
  ); // animation flag
  parts.push(
    chunk(
      'ANIM',
      Buffer.concat([Buffer.from([0, 0, 0, 0]), Buffer.from([loops & 255, loops >> 8])]),
    ),
  );
  for (const f of frames) {
    const riff = f.data;
    if (riff.toString('latin1', 0, 4) !== 'RIFF' || riff.toString('latin1', 8, 12) !== 'WEBP')
      throw new Error('not a WebP frame');
    // keep ALPH/VP8/VP8L chunks of the frame, drop its own VP8X header
    const inner = [];
    for (let o = 12; o + 8 <= riff.length;) {
      const id = riff.toString('latin1', o, o + 4);
      const len = riff.readUInt32LE(o + 4);
      const end = o + 8 + len + (len % 2);
      if (id === 'ALPH' || id === 'VP8 ' || id === 'VP8L')
        inner.push(riff.subarray(o, Math.min(end, riff.length)));
      o = end;
    }
    const body = Buffer.concat([
      u24(0),
      u24(0),
      u24(f.w - 1),
      u24(f.h - 1),
      u24(Math.max(1, Math.round(f.ms))),
      Buffer.from([0x02]),
      ...inner,
    ]); // no blend, keep the previous frame
    parts.push(chunk('ANMF', body));
  }
  const payload = Buffer.concat(parts);
  return Buffer.concat([
    Buffer.from('RIFF'),
    u32(payload.length + 4),
    Buffer.from('WEBP'),
    payload,
  ]);
}

export async function launchCapture({
  app: appPath,
  out,
  scratch,
  size = [1440, 900],
  width = 1600,
  quality = 0.86,
  dataFrom,
  mock,
}) {
  if (!appPath || !fs.existsSync(appPath))
    throw new Error('--app must point at Speculate.exe or dist-electron/main.cjs');
  const outDir = path.resolve(out);
  const root = path.resolve(scratch ?? path.join(outDir, '..', 'wiki-capture-scratch'));
  const dirs = {
    data: path.join(root, 'data'),
    userdata: path.join(root, 'userdata'),
    logs: path.join(root, 'logs'),
  };
  fs.mkdirSync(outDir, { recursive: true });
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
  if (dataFrom) fs.cpSync(dataFrom, dirs.data, { recursive: true });
  const env = {
    ...process.env,
    SPECULATE_HIDDEN: '1',
    WISP_DATA_DIR: win(dirs.data),
    SPECULATE_LOG_DIR: win(dirs.logs),
  };
  for (const k of [
    'SPECULATE_MOCK',
    'SPECULATE_ENGINE_URL',
    'VITE_DEV_SERVER_URL',
    'ELECTRON_RUN_AS_NODE',
  ])
    delete env[k];
  if (mock) env.SPECULATE_MOCK = '1'; // dist-electron builds only: the in-process mock engine
  const isExe = appPath.toLowerCase().endsWith('.exe');
  const app = await electron.launch({
    ...(isExe
      ? { executablePath: path.resolve(appPath), args: ['--user-data-dir=' + win(dirs.userdata)] }
      : { args: [path.resolve(appPath), '--user-data-dir=' + win(dirs.userdata)] }),
    env,
    timeout: 120_000,
  });
  // Safety: the app must be using the scratch profile, never the real one.
  const ud = await app.evaluate(({ app: a }) => a.getPath('userData'));
  if (!path.resolve(ud).toLowerCase().startsWith(root.toLowerCase())) {
    await app.close().catch(() => {});
    throw new Error(`userData is not isolated (${ud}); refusing to capture`);
  }
  const page = await app.firstWindow();
  await page.waitForSelector('[data-testid="shell"]', { timeout: 120_000 });
  // the engine starts after the window; wait until its banner is gone so the first picture is not a spinner
  await page
    .getByText('Starting the engine', { exact: false })
    .first()
    .waitFor({ state: 'detached', timeout: 180_000 })
    .catch(() => {});
  let zoomFactor = 1;
  const setSize = (w, h) =>
    app.evaluate(
      ({ BrowserWindow }, [w, h]) => {
        const win = BrowserWindow.getAllWindows()[0];
        win.setContentSize(w, h);
        win.webContents.setBackgroundThrottling(false);
      },
      [w, h],
    );
  await setSize(size[0], size[1]);

  const rectOf = async (selector) => {
    if (!selector) return undefined;
    const box = await page.locator(selector).first().boundingBox();
    if (!box) throw new Error('no element for ' + selector);
    const z = zoomFactor;
    return {
      x: Math.max(0, Math.round(box.x * z)),
      y: Math.max(0, Math.round(box.y * z)),
      width: Math.round(box.width * z),
      height: Math.round(box.height * z),
    };
  };
  const grab = (rect, count, gapMs) =>
    app.evaluate(
      async ({ BrowserWindow }, { rect, count, gapMs }) => {
        const wc = BrowserWindow.getAllWindows()[0].webContents;
        const frames = [];
        for (let i = 0; i < count; i++) {
          const t0 = Date.now();
          wc.invalidate();
          const img = await Promise.race([
            wc.capturePage(rect, { stayHidden: true }).catch(() => null),
            new Promise((r) => setTimeout(() => r(null), 8000)),
          ]);
          if (img && !img.isEmpty()) {
            const s = img.getSize();
            frames.push({
              t: Date.now(),
              w: s.width,
              h: s.height,
              b64: count === 1 ? img.toPNG().toString('base64') : img.toJPEG(94).toString('base64'),
            });
          }
          const wait = gapMs - (Date.now() - t0);
          if (count > 1 && wait > 0) await new Promise((r) => setTimeout(r, wait));
        }
        return frames;
      },
      { rect, count, gapMs },
    );
  // Resize + encode to lossy WebP in the app's own Chromium (no image dependency needed).
  const encode = (b64, w, h, targetWidth, q) =>
    page.evaluate(
      async ({ b64, w, h, targetWidth, q }) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const bmp = await createImageBitmap(new Blob([bytes]));
        const k = Math.min(1, targetWidth / w);
        const ow = Math.max(2, Math.round(w * k));
        const oh = Math.max(2, Math.round(h * k));
        const c = new OffscreenCanvas(ow, oh);
        const g = c.getContext('2d', { alpha: false });
        g.imageSmoothingQuality = 'high';
        g.drawImage(bmp, 0, 0, ow, oh);
        const blob = await c.convertToBlob({ type: 'image/webp', quality: q });
        const buf = new Uint8Array(await blob.arrayBuffer());
        let s = '';
        for (let i = 0; i < buf.length; i += 0x8000)
          s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        return { b64: btoa(s), w: ow, h: oh };
      },
      { b64, w, h, targetWidth, q },
    );
  const locate = (target) => {
    const m =
      /^(button|link|tab|menuitem|option|radio|checkbox|textbox|searchbox|combobox):(.+)$/.exec(
        target,
      );
    if (m) return page.getByRole(m[1], { name: m[2], exact: true }).first();
    return /^[.#[]|[>\s]/.test(target)
      ? page.locator(target).first()
      : page.getByText(target, { exact: true }).first();
  };
  /** Waits for the page to paint twice, so a grab right after a navigation or a click is not the previous frame. */
  const painted = async () => {
    await Promise.race([
      page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
      ),
      sleep(2000),
    ]).catch(() => {});
    await sleep(60);
  };
  const checkName = (name) => {
    if (!NAME.test(name) || /\.(png|webp|gif|jpg)$/.test(name))
      throw new Error(
        `bad picture name "${name}": lower-case letters, digits, . - _ and no extension`,
      );
  };

  const cap = {
    page,
    app,
    out: outDir,
    wait: sleep,
    size: async (w, h) => setSize(w, h),
    zoom: async (f) => {
      zoomFactor = f;
      await app.evaluate(
        ({ BrowserWindow }, f) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(f),
        f,
      );
      await sleep(300);
    },
    nav: async (name) => {
      await page.getByRole('link', { name, exact: true }).first().click();
      await sleep(900);
    },
    click: async (target) => {
      await locate(target).click();
      await sleep(400);
    },
    type: async (target, text) => {
      await locate(target).fill(text);
      await sleep(400);
    },
    press: async (key) => {
      await page.keyboard.press(key);
      await sleep(300);
    },
    still: async (name, opts = {}) => {
      checkName(name);
      const rect = await rectOf(opts.selector);
      await painted();
      let frames = [];
      for (let i = 0; i < 5 && !frames.length; i++) {
        frames = await grab(rect, 1, 0).catch(() => []);
        if (!frames.length) await sleep(500);
      }
      if (!frames.length) throw new Error('capture failed for ' + name);
      const f = frames[0];
      const e = await encode(f.b64, f.w, f.h, opts.width ?? width, opts.quality ?? quality);
      const file = path.join(outDir, name + '.webp');
      fs.writeFileSync(file, Buffer.from(e.b64, 'base64'));
      return file;
    },
    record: async (name, opts = {}) => {
      checkName(name);
      if (name.endsWith('-anim')) name = name.slice(0, -5);
      const seconds = opts.seconds ?? 3;
      const fps = opts.fps ?? 10;
      const rect = await rectOf(opts.selector);
      await painted();
      // One extra grab: the first frame of a recording is often blank (nothing painted yet), so it is dropped.
      const run = grab(rect, Math.round(seconds * fps) + 1, 1000 / fps);
      const during = opts.during
        ? (async () => {
            await sleep(150);
            await opts.during();
          })()
        : Promise.resolve();
      const [grabbed] = await Promise.all([run, during]);
      const frames = grabbed.slice(1);
      if (frames.length < 2) throw new Error('recording failed for ' + name);
      // Consecutive identical frames become one frame that lasts as long as all of them did (smaller file, same timing).
      const kept = [];
      for (const f of frames) {
        if (kept.length && kept[kept.length - 1].b64 === f.b64) continue;
        kept.push(f);
      }
      const enc = [];
      for (let i = 0; i < kept.length; i++) {
        const e = await encode(
          kept[i].b64,
          kept[i].w,
          kept[i].h,
          opts.width ?? 960,
          opts.quality ?? 0.8,
        );
        const next = kept[i + 1]?.t ?? frames[frames.length - 1].t + 1000 / fps;
        enc.push({ data: Buffer.from(e.b64, 'base64'), w: e.w, h: e.h, ms: next - kept[i].t });
      }
      const file = path.join(outDir, name + '-anim.webp');
      fs.writeFileSync(file, muxAnimatedWebp(enc, enc[0].w, enc[0].h));
      return file;
    },
    close: async () => {
      await Promise.race([app.close(), sleep(30_000)]);
    },
  };
  return cap;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (n, d) => {
    const i = args.indexOf(n);
    return i >= 0 ? args[i + 1] : d;
  };
  const steps = opt('--steps');
  if (!opt('--app') || !opt('--out') || !steps) {
    console.error(
      'usage: node scripts/wiki-capture.mjs --app <exe|main.cjs> --out <folder> --steps <steps.mjs> [--size 1440x900] [--width 1600] [--quality 0.86] [--scratch dir] [--data-from dir] [--mock]',
    );
    process.exit(2);
  }
  const [w, h] = opt('--size', '1440x900').split('x').map(Number);
  let cap;
  let code = 0;
  try {
    cap = await launchCapture({
      app: opt('--app'),
      out: opt('--out'),
      scratch: opt('--scratch'),
      size: [w, h],
      width: Number(opt('--width', 1600)),
      quality: Number(opt('--quality', 0.86)),
      dataFrom: opt('--data-from'),
      mock: args.includes('--mock'),
    });
    const mod = await import(pathToFileURL(path.resolve(steps)).href);
    const res = await mod.default(cap);
    if (res) console.log(typeof res === 'string' ? res : JSON.stringify(res, null, 1));
  } catch (e) {
    console.error('ERROR', (e && e.stack) || e);
    code = 1;
  }
  if (cap) await cap.close();
  process.exit(code);
}
