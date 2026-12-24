// S9 performance pass. Numbers are printed as `PERF {...}` lines;
// the assertions are generous ceilings that catch a regression, not a promise of the figures. Headless Chromium paints
// in software, so frame times are worse than on a GPU.
import { expect, test, type Browser } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFakeEngine } from '../../../scripts/engine-harness.mjs';
import { launch as launchApp } from '../helpers';
import { measureFrames } from '../helpers/frames';
import { launch, open, startDev, type DevServer } from '../observe/harness';
import { port } from '../../../scripts/test-env.mjs';

// Hosted CI runners are about twice as slow as a desktop PC, so the time budgets below get that much more room there.
const SLOWER = process.env.CI ? 2.5 : 1;

const report = (name: string, data: unknown) => console.log(`PERF ${name} ${JSON.stringify(data)}`);

let dev: DevServer;
let browser: Browser;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  dev = await startDev(port('perfMock'), true);
  browser = await launch();
});
test.afterAll(async () => {
  await browser?.close();
  dev?.stop();
});

test('5,000-row lists: render, scroll, select all and filter', async () => {
  test.setTimeout(300_000);
  const { page, context } = await open(browser, dev.url + '/#/texts');
  const seeded = await page.evaluate(async () => {
    const t0 = performance.now();
    const paths = Array.from(
      { length: 5000 },
      (_, i) => `C:/perf/books/volume_${String(i).padStart(4, '0')}.txt`,
    );
    let r!: Response;
    for (let i = 0; i < paths.length; i += 400) {
      r = await fetch('/v2/sources/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ paths: paths.slice(i, i + 400) }),
      });
      if (r.status !== 201)
        return { status: r.status, ms: 0, body: (await r.text()).slice(0, 200) };
    }
    for (let i = 0; i < 5000; i++) {
      await fetch('/v2/texts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: `Perf text ${String(i).padStart(4, '0')}`,
          text: 'one two three four five.',
        }),
      });
    }
    return { status: r.status, ms: Math.round(performance.now() - t0) };
  });
  expect(seeded.status, JSON.stringify(seeded)).toBe(201);
  const out: Record<string, unknown> = { seedMs: seeded.ms };
  for (const [name, hash, ready] of [
    ['sources', '/sources', '[data-testid="screen-sources"]'],
    ['texts', '/texts', '[data-testid="screen-texts"]'],
  ] as const) {
    await page.evaluate(() => (window.location.hash = '#/trash'));
    await page.waitForSelector('[data-testid="screen-trash"]');
    const t0 = Date.now();
    await page.evaluate((h) => (window.location.hash = '#' + h), hash);
    await page.waitForSelector(`${ready} [role=gridcell]`);
    const firstRow = Date.now() - t0;
    const rows = await page.locator('[role=gridcell]').count();
    const scroll = await measureFrames(page, async () => {
      for (let i = 0; i < 40; i++) {
        await page
          .locator('.sp-lib__scroll')
          .first()
          .evaluate((el, y) => (el.scrollTop = y), i * 4000);
        await page.waitForTimeout(16);
      }
    });
    await page.locator('[role=gridcell]').first().click();
    const t1 = Date.now();
    await page.keyboard.press('Control+a');
    await page.waitForFunction(() => /5\d{3}\s+selected|selected/i.test(document.body.innerText));
    const selectAll = Date.now() - t1;
    await page.keyboard.press('Escape');
    const t2 = Date.now();
    await page
      .getByPlaceholder(/^Search/)
      .first()
      .fill('0042');
    await page.waitForFunction(() => document.querySelectorAll('[role=gridcell]').length <= 20);
    const filter = Date.now() - t2;
    await page
      .getByPlaceholder(/^Search/)
      .first()
      .fill('');
    out[name] = {
      firstRowMs: firstRow,
      domRows: rows,
      scroll,
      selectAllMs: selectAll,
      filterMs: filter,
    };
    expect(rows, 'the list is virtualised').toBeLessThan(200);
    expect(firstRow).toBeLessThan(3000 * SLOWER);
  }
  report('lists-5000', out);
  await context.close();
});

test('64-page reader zine: open, scroll the strip, step through pages', async () => {
  test.setTimeout(240_000);
  const { page, context } = await open(browser, dev.url + '/#/zines');
  const id = await page.evaluate(async () => {
    const post = async (u: string, b: unknown, m = 'POST') =>
      (
        await fetch(u, {
          method: m,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(b),
        })
      ).json();
    const z = (
      await post('/v2/zines', {
        title: 'Sixty-four',
        format: 'reader',
        page_size: 'A6',
        version: 2,
      })
    ).zine;
    const frame = (n: number, i: number) => ({
      id: `t${n}_${i}`,
      type: 'text',
      box: { x: 0.08, y: 0.08 + i * 0.28, w: 0.84, h: 0.24 },
      rotation: 0,
      z: i,
      locked: false,
      hidden: false,
      opacity: 1,
      name: 'Text',
      group: null,
      delta: {
        text: `Page ${n}, block ${i}. The harbour lantern watched the orchard in the rain.`,
        runs: [],
      },
      fit: 'fixed',
      size: 5,
      min_size: null,
      max_size: null,
      valign: 'top',
      padding: 0,
      columns: 1,
      fill: null,
      stroke: null,
      stroke_w: 0,
      radius: 0,
      block: {},
      overflow: false,
      effects: {},
    });
    const pages = Array.from({ length: 64 }, (_, n) => ({
      id: `pg${n + 1}`,
      origin: null,
      background: { color: null, asset_id: null, fit: 'cover' },
      frames: [0, 1, 2].map((i) => frame(n + 1, i)),
      guides: { x: [], y: [] },
    }));
    await post(`/v2/zines/${z.id}`, { expected_revision: z.revision, pages }, 'PATCH');
    return z.id as string;
  });
  const t0 = Date.now();
  await page.evaluate((i) => (window.location.hash = `#/zines/${i}`), id);
  await page.waitForSelector('.studio-page');
  const open64 = Date.now() - t0;
  const strip = page.getByTestId('pages-strip');
  await strip.waitFor();
  const scrollStrip = () =>
    measureFrames(page, async () => {
      for (let i = 0; i < 40; i++) {
        await strip.evaluate((el, x) => el.scrollTo({ left: x, top: x }), i * 160);
        await page.waitForTimeout(16);
      }
    });
  const scroll = await scrollStrip();
  const firstPage = await page.locator('.studio-page').first().boundingBox();
  if (firstPage) await page.mouse.click(firstPage.x + 5, firstPage.y + 5);
  const step = await measureFrames(page, async () => {
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press('PageDown');
      await page.waitForTimeout(30);
    }
  });
  report('zine-64', { openMs: open64, pages: 64, stripScroll: scroll, pageStep: step });
  expect(open64).toBeLessThan(5000 * SLOWER);

  // Riso preview with grain on every thumbnail (one shared SVG filter): the strip must still scroll at frame rate.
  await page.getByRole('tab', { name: 'Inks' }).click();
  await page.getByRole('switch', { name: /Print with Riso/ }).click();
  await page.getByRole('button', { name: 'Turn on Riso' }).click(); // the confirmation
  await page.getByRole('button', { name: 'Riso preview', exact: true }).click();
  const grain = page.getByRole('slider', { name: 'Grain' });
  await grain.focus();
  await page.keyboard.press('Home'); // grain 0: thumbnails draw none
  await expect(page.getByTestId('thumb-grain')).toHaveCount(0);
  const rasterNone = await scrollStrip();
  for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowRight'); // 35 %, the default
  await expect(page.getByTestId('thumb-grain').first()).toBeAttached();
  const withGrain = await scrollStrip();
  report('zine-64-riso-grain', {
    thumbsWithGrain: await page.getByTestId('thumb-grain').count(),
    stripScrollNoGrain: rasterNone,
    stripScrollGrain: withGrain,
  });
  await context.close();
});

test('Positions view with 20,000 passages (real engine, fake embedder)', async () => {
  test.setTimeout(600_000);
  const engine = await startFakeEngine({ port: port('engine') });
  const server = await startDev(port('perfReal'), false);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perf-chart-'));
  try {
    const words = [
      'grey',
      'harbour',
      'lantern',
      'quiet',
      'water',
      'orchard',
      'rain',
      'salt',
      'engine',
      'window',
      'storm',
      'calm',
    ];
    const paras: string[] = [];
    for (let i = 0; i < 20000; i++) {
      paras.push(
        `${words[i % 12]} ${words[(i * 5 + 3) % 12]} ${words[(i * 7 + 1) % 12]} number ${i}.`,
      );
    }
    const files = [0, 1, 2, 3].map((n) => {
      const f = path.join(dir, `vol${n}.txt`);
      fs.writeFileSync(f, paras.slice(n * 5000, (n + 1) * 5000).join('\n\n'), 'utf8');
      return f.split(path.sep).join('/');
    });
    const call = async (method: string, p: string, body?: unknown) => {
      const r = await fetch(engine.url + p, {
        method,
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      return (await r.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    };
    const imp = await call('POST', '/v2/sources/import', { paths: files });
    const made = await call('POST', '/v2/databases', {
      title: 'Twenty thousand',
      model: 'fake-embed',
      chunking: { mode: 'paragraph' },
      source_ids: (imp.sources as { id: string }[]).map((s) => s.id),
    });
    const e0 = Date.now();
    for (let i = 0; i < 1200; i++) {
      const j = (await call('GET', `/v2/jobs/${made.job.id}`)).job;
      if (['completed', 'failed', 'cancelled'].includes(j.status)) {
        expect(j.status).toBe('completed');
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    const embedMs = Date.now() - e0;
    // The engine queues the similarity layout when embedding finishes (first fit: Numba compiles). It has to finish for
    // 20,000 passages, and the map must then answer with it.
    const l0 = Date.now();
    let mapNow: Record<string, any> = {}; // eslint-disable-line @typescript-eslint/no-explicit-any
    for (let i = 0; i < 600; i++) {
      mapNow = await call('GET', `/v2/databases/${made.database.id}/map?edges=false`);
      if (mapNow.layout_status === 'ready' || mapNow.layout_status === 'failed') break;
      await new Promise((r) => setTimeout(r, 500));
    }
    const layoutMs = Date.now() - l0;
    expect(mapNow.layout_status).toBe('ready');
    expect(mapNow.layout).toBe('umap');
    expect(mapNow.points).toHaveLength(20000);
    const { page, context } = await open(browser, server.url + '/#/observe');
    await page.route(/\/v2\//, async (route) => {
      const req = route.request();
      const headers = { ...req.headers() };
      delete headers.origin;
      delete headers.referer;
      const u = new URL(req.url());
      const res = await route.fetch({ url: engine.url + u.pathname + u.search, headers });
      await route.fulfill({ response: res });
    });
    await page.reload();
    await page.locator('.sp-row__title', { hasText: 'Twenty thousand' }).dblclick();
    await page.getByTestId('query-input').fill('harbour rain');
    const q0 = Date.now();
    await page.getByTestId('query-input').press('Enter');
    await page.getByTestId('passage-card').first().waitFor({ timeout: 120_000 });
    const queryMs = Date.now() - q0;
    const s0 = Date.now();
    await page.getByRole('radio', { name: 'Positions' }).click();
    await page.getByTestId('lane').first().waitFor({ timeout: 60_000 });
    const switchMs = Date.now() - s0;
    const box = (await page.getByTestId('lane').first().boundingBox())!;
    const hover = await measureFrames(page, async () => {
      for (let i = 0; i < 60; i++) {
        await page.mouse.move(
          box.x + 30 + ((i * 37) % Math.max(10, box.width - 60)),
          box.y + 10 + ((i * 11) % Math.max(10, box.height - 20)),
        );
        await page.waitForTimeout(16);
      }
    });
    const chunks = await page.evaluate(async () => {
      const dbs = (await (await fetch('/v2/databases')).json()).databases as {
        chunk_count: number;
      }[];
      return dbs[0]?.chunk_count ?? 0;
    });
    const net = await page.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .filter((e) => /\/(map|query)/.test(e.name))
        .map((e) => ({
          url: e.name.replace(/^.*\/v2\//, '/v2/').slice(0, 60),
          ms: Math.round(e.duration),
          kb: Math.round(((e as PerformanceResourceTiming).encodedBodySize || 0) / 1024),
        })),
    );
    report('chart-2d-20000', {
      chunks,
      embedMs,
      layoutMs,
      queryMs,
      switchTo2dMs: switchMs,
      hover,
      net,
    });
    expect(chunks).toBeGreaterThanOrEqual(20000);
    expect(switchMs).toBeLessThan(2000 * SLOWER);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await context.close();
  } finally {
    server.stop();
    engine.stop();
  }
});

test('Overview with 20,000 points: open, then pan and zoom frame times (mock regions)', async () => {
  test.setTimeout(180_000);
  // ?mockPoints= gives the mock's map and regions 20,000 synthetic points (the engine side is timed in pytest).
  const { page, context, errors } = await open(browser, `${dev.url}/?mockPoints=20000#/observe`);
  const id = await page.evaluate(async () => {
    const j = (await (await fetch('/v2/databases')).json()) as {
      databases: { id: string; title: string }[];
    };
    return j.databases.find((d) => d.title === 'Weather and Water')!.id;
  });
  await page.evaluate((i) => (window.location.hash = `#/observe/${i}`), id);
  await page.getByTestId('query-input').waitFor();
  const o0 = Date.now();
  await page.getByRole('radio', { name: 'Overview' }).click();
  const map = page.getByTestId('map-overview');
  if ((await page.getByTestId('webgl-fallback').count()) > 0) {
    await context.close();
    return; // no WebGL here
  }
  await map.waitFor({ timeout: 60_000 });
  const openMs = Date.now() - o0;
  await expect(map).toHaveAttribute('aria-label', /Overview of 20000 passages/);
  const box = (await map.boundingBox())!;
  const cx = box.x + box.width / 2,
    cy = box.y + box.height / 2;
  const pan = await measureFrames(page, async () => {
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 0; i < 60; i++) {
      await page.mouse.move(cx + Math.sin(i / 6) * 160, cy + Math.cos(i / 6) * 110);
      await page.waitForTimeout(16);
    }
    await page.mouse.up();
  });
  const zoom = await measureFrames(page, async () => {
    await page.mouse.move(cx, cy);
    for (let i = 0; i < 40; i++) {
      await page.mouse.wheel(0, i < 20 ? -120 : 120);
      await page.waitForTimeout(16);
    }
  });
  const hover = await measureFrames(page, async () => {
    for (let i = 0; i < 60; i++) {
      await page.mouse.move(
        box.x + 30 + ((i * 37) % (box.width - 60)),
        box.y + 20 + ((i * 11) % (box.height - 40)),
      );
      await page.waitForTimeout(16);
    }
  });
  report('overview-20000', { openMs, pan, zoom, hover });
  expect(openMs).toBeLessThan(5000 * SLOWER);
  expect(pan.p95).toBeLessThan(50 * SLOWER);
  expect(zoom.p95).toBeLessThan(50 * SLOWER);
  expect(hover.p95).toBeLessThan(50 * SLOWER);
  expect(errors).toEqual([]);
  await context.close();
});

test('cold start to an interactive shell in the production build', async () => {
  test.setTimeout(240_000);
  const runs: number[] = [];
  const interactive: number[] = [];
  let memory = 0;
  for (let i = 0; i < 3; i++) {
    const t0 = Date.now();
    const { app, page } = await launchApp(); // resolves once [data-testid="shell"] exists
    runs.push(Date.now() - t0);
    const t1 = Date.now();
    await page.keyboard.press('Control+k');
    await page.getByRole('dialog').waitFor();
    interactive.push(Date.now() - t0);
    void t1;
    await page.keyboard.press('Escape');
    if (i === 2) {
      memory = await app.evaluate(async ({ app: a }) =>
        a.getAppMetrics().reduce((sum, m) => sum + m.memory.workingSetSize, 0),
      );
    }
    await app.close();
  }
  report('cold-start', {
    shellMs: runs,
    interactiveMs: interactive,
    workingSetMB: Math.round(memory / 1024),
  });
  expect(Math.min(...interactive)).toBeLessThan(6000 * SLOWER);
});
