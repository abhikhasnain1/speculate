import { expect, test, type Browser } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFakeEngine } from '../../../scripts/engine-harness.mjs';
import { launch, open, startDev, type DevServer } from './harness';
import { port } from '../../../scripts/test-env.mjs';

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const TEXTS: Record<string, string> = {
  'harbour.txt':
    'The grey sea rolled under the pale harbour light. Gulls cried above the cold water.\n\nA lonely lighthouse watched the violent waves break against black rocks.\n\nSalt wind carried the sea song across the quiet bay.',
  'lantern.txt':
    'A paper lantern swung above the market stall. Warm light fell on the wet stones.\n\nThe engine of the night boat hummed beneath the harbour wall.\n\nChildren carried lanterns home through the rain.',
};

test('real engine journey: embed two sources, query, see the map and the lanes, save a group', async () => {
  test.setTimeout(240_000);
  const engine = await startFakeEngine();
  const dev: DevServer = await startDev(port('observeReal'), false);
  const browser: Browser = await launch();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'observe-e2e-'));
  try {
    const call = async (method: string, p: string, body?: unknown): Promise<J> => {
      const r = await fetch(engine.url + p, {
        method,
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      return (await r.json()) as J;
    };
    const paths = Object.entries(TEXTS).map(([n, t]) => {
      const f = path.join(dir, n);
      fs.writeFileSync(f, t, 'utf8');
      return f.split(path.sep).join('/');
    });
    const imp = await call('POST', '/v2/sources/import', { paths });
    const ids = (imp.sources as J[]).map((s) => s.id as string);
    const made = await call('POST', '/v2/databases', {
      title: 'Journey DB',
      model: 'fake-embed',
      chunking: { mode: 'paragraph' },
      source_ids: ids,
    });
    for (let i = 0; i < 200; i++) {
      const j = (await call('GET', `/v2/jobs/${made.job.id}`)).job;
      if (['completed', 'failed', 'cancelled'].includes(j.status)) {
        expect(j.status).toBe('completed');
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    const { page, context, errors } = await open(browser, dev.url + '/#/observe');
    // The browser reaches the engine through the test (the engine refuses requests that carry an Origin).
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
    await expect(page.locator('.sp-row__title', { hasText: 'Journey DB' })).toBeVisible();
    await page.locator('.sp-row__title', { hasText: 'Journey DB' }).dblclick();
    await page.getByTestId('query-input').fill('harbour light');
    await page.getByTestId('query-input').press('Enter');
    await expect(page.getByTestId('passage-card').first()).toBeVisible();
    expect(await page.getByTestId('passage-card').count()).toBeGreaterThan(0);
    // 3D: a canvas, or the plain-language fallback when this machine has no WebGL
    await expect(page.getByTestId('map-3d').or(page.getByTestId('webgl-fallback'))).toBeVisible();
    // 2D: a lane per source, the score axis, and the chapter marks the engine sends
    await page.getByRole('radio', { name: 'Positions' }).click();
    await expect(page.getByTestId('lane').first()).toBeVisible();
    await expect(page.getByTestId('scale-caption')).toHaveText('Score');
    // axis query against the real engine
    await page.getByRole('radio', { name: 'Axis' }).click();
    await page.getByLabel('First idea').fill('calm');
    await page.getByLabel('Second idea').fill('violent');
    await page.getByLabel('Second idea').press('Enter');
    await expect(page.getByTestId('pills')).toContainText('calm \u2194 violent');
    // save a group, then it appears in the chooser
    await page.getByRole('button', { name: /Save group/ }).click();
    await page.getByRole('dialog').getByPlaceholder('Name this group').fill('Journey group');
    await page.getByRole('dialog').getByRole('button', { name: 'Save group' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    const groups = await call('GET', '/v2/groups');
    expect((groups.groups as J[]).map((g) => g.name)).toContain('Journey group');
    expect(errors.filter((e) => !/404|503/.test(e))).toEqual([]);
    await context.close();
  } finally {
    await browser.close();
    dev.stop();
    engine.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('real engine: a real layout job arranges 60 passages, and the switch asks for each arrangement', async () => {
  test.setTimeout(300_000);
  const engine = await startFakeEngine();
  const dev: DevServer = await startDev(port('observeReal'), false);
  const browser: Browser = await launch();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'observe-layout-e2e-'));
  try {
    const call = async (method: string, p: string, body?: unknown): Promise<J> => {
      const r = await fetch(engine.url + p, {
        method,
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      return (await r.json()) as J;
    };
    // 60 paragraphs about three subjects: enough for the similarity layout (it needs 50), with islands to find
    const words = [
      'sea harbour gull wave salt rock tide shore boat wind'.split(' '),
      'city neon fog taxi tower rain signal engine street glass'.split(' '),
      'garden leaf bee flower rose soil green petal root seed'.split(' '),
    ];
    const paragraphs = Array.from({ length: 60 }, (_, i) => {
      const w = words[i % 3]!;
      return (
        Array.from({ length: 12 }, (_, k) => w[(i * 7 + k * 3) % w.length]!).join(' ') + ` ${i}.`
      );
    });
    const file = path.join(dir, 'atlas.txt');
    fs.writeFileSync(file, paragraphs.join('\n\n'), 'utf8');
    const imp = await call('POST', '/v2/sources/import', {
      paths: [file.split(path.sep).join('/')],
    });
    const made = await call('POST', '/v2/databases', {
      title: 'Layout DB',
      model: 'fake-embed',
      chunking: { mode: 'paragraph' },
      source_ids: (imp.sources as J[]).map((s) => s.id as string),
    });
    const dbId = made.database.id as string;
    for (let i = 0; i < 200; i++) {
      const j = (await call('GET', `/v2/jobs/${made.job.id}`)).job;
      if (['completed', 'failed', 'cancelled'].includes(j.status)) {
        expect(j.status).toBe('completed');
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    // The layout job was queued by the engine when embedding finished; the first fit also pays the Numba compile.
    const t0 = Date.now();
    let map: J = {};
    for (let i = 0; i < 600; i++) {
      map = await call('GET', `/v2/databases/${dbId}/map?edges=false`);
      if (map.layout_status === 'ready' || map.layout_status === 'failed') break;
      await new Promise((r) => setTimeout(r, 500));
    }
    const seconds = (Date.now() - t0) / 1000;
    console.log(
      `layout job for 60 passages: ready after ${seconds.toFixed(1)} s (first fit in this engine)`,
    );
    expect(map.layout_status).toBe('ready');
    expect(map.layout).toBe('umap');
    const jobs = await call('GET', `/v2/databases`);
    const db = (jobs.databases as J[]).find((d) => d.id === dbId)!;
    expect(db.latest_job.kind).toBe('create'); // a layout job never replaces the embedding job in the list
    const pca = await call('GET', `/v2/databases/${dbId}/map?edges=false&layout=pca`);
    expect(pca.layout).toBe('pca');
    expect(pca.points).toHaveLength(60);
    expect(pca.points[0].x).not.toBe(map.points[0].x);

    const { page, context, errors } = await open(browser, dev.url + '/#/observe');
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
    const mapAnswer = (layout: string) =>
      page.waitForResponse(
        async (r) =>
          /\/map\?/.test(r.url()) &&
          !/edges=/.test(r.url().replace('edges=false', '')) &&
          ((await r.json()) as J).layout === layout,
      );
    const first = mapAnswer('umap');
    await page.locator('.sp-row__title', { hasText: 'Layout DB' }).dblclick();
    await first; // the default is "Similar together", and it is ready
    const group = page.getByRole('radiogroup', { name: 'Map arrangement' });
    await expect(group.getByRole('radio', { name: 'Similar together' })).toBeChecked();
    await expect(page.getByTestId('map-job-card')).toHaveCount(0);
    const spread = mapAnswer('pca');
    await group.getByRole('radio', { name: 'Broad spread' }).click();
    await spread;
    await expect(page.getByTestId('map-3d').or(page.getByTestId('webgl-fallback'))).toBeVisible();
    expect(errors.filter((e) => !/404|503/.test(e))).toEqual([]);
    await context.close();
  } finally {
    await browser.close();
    dev.stop();
    engine.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('real engine: Theme words defines a theme, prepares the word list, shows the lists, a word and leave-one-out', async () => {
  test.setTimeout(300_000);
  const engine = await startFakeEngine();
  const dev: DevServer = await startDev(port('observeReal'), false);
  const browser: Browser = await launch();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'observe-theme-e2e-'));
  try {
    const call = async (method: string, p: string, body?: unknown): Promise<J> => {
      const r = await fetch(engine.url + p, {
        method,
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      return (await r.json()) as J;
    };
    // two books with their own words: a sea book and a city book, twelve passages each
    const sea = 'sea harbour gull wave salt rock tide shore boat wind'.split(' ');
    const city = 'city neon fog taxi tower rain signal engine street glass'.split(' ');
    const book = (w: string[]) =>
      Array.from(
        { length: 12 },
        (_, i) =>
          Array.from({ length: 10 }, (_, k) => w[(i * 3 + k * 7) % w.length]!).join(' ') +
          ' under the quiet morning light.',
      ).join('\n\n');
    const paths = [
      ['sea.txt', book(sea)],
      ['city.txt', book(city)],
    ].map(([n, t]) => {
      const f = path.join(dir, n!);
      fs.writeFileSync(f, t!, 'utf8');
      return f.split(path.sep).join('/');
    });
    const imp = await call('POST', '/v2/sources/import', { paths });
    const made = await call('POST', '/v2/databases', {
      title: 'Theme DB',
      model: 'fake-embed',
      chunking: { mode: 'paragraph' },
      source_ids: (imp.sources as J[]).map((s) => s.id as string),
    });
    for (let i = 0; i < 200; i++) {
      const j = (await call('GET', `/v2/jobs/${made.job.id}`)).job;
      if (['completed', 'failed', 'cancelled'].includes(j.status)) {
        expect(j.status).toBe('completed');
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    const { page, context, errors } = await open(browser, dev.url + '/#/observe');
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
    await page.locator('.sp-row__title', { hasText: 'Theme DB' }).dblclick();
    await page.getByTestId('query-input').waitFor();
    await page
      .getByRole('radiogroup', { name: 'Right panel' })
      .getByRole('radio', { name: 'Theme words' })
      .click();
    await page.getByTestId('theme-search').fill('sea harbour wave');
    await page.getByTestId('theme-find').click();
    await expect(page.getByTestId('theme-list')).toBeVisible();
    await expect(page.getByTestId('theme-stability')).toBeVisible();
    // the other two lists work before the word list exists, and lead with the sea book's words
    const lists = page.getByRole('radiogroup', { name: 'Word lists' });
    await lists.getByRole('radio', { name: 'Used where' }).click();
    const firstWords = await page
      .getByTestId('theme-word-row')
      .evaluateAll((els) => els.slice(0, 8).map((e) => e.getAttribute('data-word')));
    expect(
      firstWords.some((w) => ['sea', 'harbour', 'wave', 'gull', 'salt', 'tide'].includes(w ?? '')),
    ).toBe(true);
    // preparing the word list is a real background job
    await lists.getByRole('radio', { name: 'Sounds like' }).click();
    await page.getByTestId('theme-vocab-build').click();
    await expect(page.getByTestId('theme-word').first()).toBeVisible({ timeout: 90_000 });
    // a word opens its passages and the same word in the books
    await lists.getByRole('radio', { name: 'Used where' }).click();
    await page.getByTestId('theme-word').first().click();
    await expect(page.getByTestId('theme-word-passage').first()).toBeVisible();
    await expect(
      page.getByTestId('theme-word-books').or(page.getByTestId('theme-word-books-empty')),
    ).toBeVisible();
    // leave-one-out on the top passage, against the real engine
    await page.getByTestId('loo-open').first().click();
    await expect(page.getByTestId('loo-result')).toBeVisible({ timeout: 30_000 });
    // one book: its own best list leads (two books are too few to call one weak)
    await page.getByRole('combobox', { name: 'Words from' }).click();
    await page.getByRole('option').nth(1).click();
    await expect(page.getByTestId('theme-list')).toHaveAttribute('data-list', 'best');
    await expect(page.getByRole('heading', { level: 3 }).first()).toContainText('words in');
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    expect(errors.filter((e) => !/404|503/.test(e))).toEqual([]);
    await context.close();
  } finally {
    await browser.close();
    dev.stop();
    engine.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
