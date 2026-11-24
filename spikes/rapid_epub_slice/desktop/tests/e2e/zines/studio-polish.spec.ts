/* eslint-disable @typescript-eslint/no-explicit-any */
// Release polish R7, studio: a 16-page zine does not make the window scroll sideways, the selection toolbar stays off a
// zoomed-out page, the Layers panel wears the bars' icon rules, and the composition toolbar fits at the minimum width.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { api, launch, newZine, open, overlapReport, startDev } from './harness';
import type { DevServer } from './harness';
import { port } from '../../../scripts/test-env.mjs';

let dev: DevServer;
let browser: Browser;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  dev = await startDev(port('zines'), true);
  browser = await launch();
});
test.afterAll(async () => {
  await browser?.close();
  dev?.stop();
});

type J = Record<string, any>;
const url = (hash: string) => `${dev.url}/#${hash}`;

const base = (id: string, type: string, box: J, name: string): J => ({
  id,
  type,
  box,
  rotation: 0,
  z: 0,
  locked: false,
  hidden: false,
  opacity: 1,
  name,
  group: null,
});
const textOpts = (extra: J = {}): J => ({
  fit: 'fixed',
  size: 4,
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
  ...extra,
});
const composition = (
  id: string,
  box: J,
  variant: string,
  revision: number | null,
  extra: J = {},
): J => ({
  ...base(id, 'composition', box, 'Composition'),
  variant_id: variant,
  revision,
  page: 0,
  show_marks: true,
  show_title: false,
  replaced_words: false,
  shows: 'composition',
  context_view: 'replaced',
  ...textOpts(extra),
});
const compContext = (id: string, box: J, compId: string): J => ({
  ...base(id, 'comp_context', box, 'Context'),
  composition_id: compId,
  view: 'replaced',
  align: true,
  ...textOpts(),
});

async function aVariant(page: Page): Promise<string> {
  const texts = (await api<any>(page, 'GET', '/v2/texts')).json.texts;
  const d = (await api<any>(page, 'GET', `/v2/texts/${texts[0].id}`)).json.text;
  return d.variants[0].id as string;
}
async function setPages(page: Page, id: string, n: number, make: (i: number) => J[]) {
  const z = (await api<any>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  const pages = Array.from({ length: n }, (_, i) => ({
    ...(z.pages[i] ?? { ...z.pages[0] }),
    id: z.pages[i]?.id ?? `pg${i}`,
    frames: make(i).map((f, k) => ({ ...f, z: k })),
  }));
  const r = await api(page, 'PATCH', `/v2/zines/${id}`, { expected_revision: z.revision, pages });
  expect(r.status).toBe(200);
}
async function studio(page: Page, id: string) {
  await page.evaluate((i) => (window.location.hash = `#/zines/${i}`), id);
  await page.waitForSelector('[data-testid="studio-canvas"]');
  await page.waitForSelector('.studio-page.is-active .zp');
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.count()) await skip.click();
}
async function setZoom(page: Page, zoom: number) {
  await page.evaluate(async (z) => {
    const path = '/src/features/zines/store.ts';
    const m = (await import(/* @vite-ignore */ path)) as J;
    m.useView.getState().set({ zoom: z, fitted: false });
  }, zoom);
  await page.waitForTimeout(300);
}
async function clickFrame(page: Page, id: string) {
  const b = (await page.locator(`.studio-page.is-active [data-frame-id="${id}"]`).boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await page.waitForSelector('[data-testid="context-toolbar"]');
  await page.waitForTimeout(300);
}
const rectOf = (page: Page, sel: string) =>
  page.evaluate((s) => {
    const b = document.querySelector(s)!.getBoundingClientRect();
    return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom };
  }, sel);

test('a 16-page zine at 960 px wide does not scroll the window sideways; the page strip scrolls on its own', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), { width: 960, height: 720 });
  const vid = await aVariant(page);
  const id = await newZine(page, { title: 'Sixteen pages' });
  await setPages(page, id, 16, (i) =>
    i === 0 ? [composition('c', { x: 0.1, y: 0.1, w: 0.8, h: 0.5 }, vid, null)] : [],
  );
  await studio(page, id);
  const m = await page.evaluate(() => {
    const strip = document.querySelector<HTMLElement>('.studio-strip ol')!;
    return {
      doc: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
      vw: window.innerWidth,
      stripClient: strip.clientWidth,
      stripScroll: strip.scrollWidth,
      shell: document.querySelector<HTMLElement>('.sp-shell')!.scrollWidth,
    };
  });
  expect(m.doc).toBeLessThanOrEqual(m.vw);
  expect(m.body).toBeLessThanOrEqual(m.vw);
  expect(m.shell).toBeLessThanOrEqual(m.vw);
  expect(m.stripScroll).toBeGreaterThan(m.stripClient); // all 16 are there, scrolling inside the strip
  expect(await overlapReport(page, '.studio')).toEqual([]);
  expect(errors).toEqual([]);
  await context.close();
});

test('the selection toolbar is a fixed row above the canvas, at every zoom and for every frame, never over the page', async () => {
  const { page, context } = await open(browser, url('/zines'), { width: 1440, height: 900 });
  const vid = await aVariant(page);
  const id = await newZine(page, { title: 'Small page' });
  await setPages(page, id, 1, () => [
    composition('c', { x: 0.1, y: 0.1, w: 0.8, h: 0.5 }, vid, null),
    {
      ...base('t', 'text', { x: 0.1, y: 0.7, w: 0.8, h: 0.15 }, 'Text'),
      delta: { text: 'Some words', runs: [] },
      ...textOpts(),
    },
  ]);
  await studio(page, id);
  let first: { x: number; y: number } | null = null;
  for (const zoom of [0.25, 1, 4]) {
    await setZoom(page, zoom);
    for (const frame of ['c', 't']) {
      await clickFrame(page, frame);
      const tb = await rectOf(page, '[data-testid="context-toolbar"]');
      const pg = await rectOf(page, '.studio-page.is-active .zp');
      const cv = await rectOf(page, '.studio-canvas');
      const onPage = tb.x < pg.r && tb.r > pg.x && tb.y < pg.b && tb.b > pg.y;
      expect(onPage, `toolbar over the page at ${zoom * 100}% (${frame})`).toBe(false);
      expect(tb.b, `toolbar above the canvas (${frame}, ${zoom})`).toBeLessThanOrEqual(cv.y + 1);
      first ??= { x: tb.x, y: tb.y };
      expect(Math.abs(tb.y - first.y), `same place (${frame}, ${zoom})`).toBeLessThan(2);
      expect(Math.abs(tb.x - first.x), `same place (${frame}, ${zoom})`).toBeLessThan(2);
    }
  }
  await context.close();
});

test('the Layers panel icons and buttons follow the bars: 32 px controls, 18 px icons, the same hover and pressed look', async () => {
  const { page, context } = await open(browser, url('/zines'), { width: 1440, height: 900 });
  const vid = await aVariant(page);
  const id = await newZine(page, { title: 'Layers look' });
  await setPages(page, id, 1, () => [
    composition('c', { x: 0.1, y: 0.1, w: 0.8, h: 0.4 }, vid, null),
    {
      ...base('s', 'shape', { x: 0.1, y: 0.6, w: 0.3, h: 0.2 }, 'Rectangle'),
      kind: 'rect',
      fill: '#222222',
      stroke: null,
      stroke_w: 0,
    },
  ]);
  await studio(page, id);
  await clickFrame(page, 'c');
  await page.getByRole('tab', { name: /Layers/ }).click();
  await page.waitForSelector('[data-testid="layers"] .studio-layer');
  const m = await page.evaluate(() => {
    const px = (v: string) => parseFloat(v);
    const bars = Array.from(document.querySelectorAll<HTMLElement>('.studio-layer__btn'));
    const icons = Array.from(document.querySelectorAll<SVGElement>('.studio-layers .sp-icon'));
    const ref = document.querySelector<HTMLElement>('.studio-ctx .studio-tbtn')!;
    return {
      n: bars.length,
      heights: bars.map((b) => b.getBoundingClientRect().height),
      refHeight: ref.getBoundingClientRect().height,
      radius: bars.map((b) => px(getComputedStyle(b).borderRadius)),
      refRadius: px(getComputedStyle(ref).borderRadius),
      icons: icons.map((i) => i.getBoundingClientRect().width),
      shared: bars.every((b) => b.classList.contains('studio-tbtn')),
    };
  });
  expect(m.n).toBeGreaterThanOrEqual(4);
  expect(m.shared).toBe(true);
  expect(m.heights.every((h) => Math.abs(h - m.refHeight) < 0.5)).toBe(true);
  expect(m.radius.every((r) => r === m.refRadius)).toBe(true);
  expect(m.icons.length).toBeGreaterThan(0);
  expect(m.icons.every((w) => Math.abs(w - 18) < 0.5)).toBe(true);
  // pressing hide keeps the same pressed look as a bar button
  const hide = page.getByRole('button', { name: /^Hide Rectangle/ });
  await hide.click();
  await expect(page.getByRole('button', { name: /^Show Rectangle/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('button', { name: /^Show Rectangle/ })).toHaveClass(/is-pressed/);
  await context.close();
});

test('the composition toolbar holds Show, Colour, Alignment, Properties, Word style, font size and the context controls at 960 px', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), { width: 960, height: 720 });
  const texts = (await api<any>(page, 'GET', '/v2/texts')).json.texts;
  const d = (await api<any>(page, 'GET', `/v2/texts/${texts[0].id}`)).json.text;
  const vid = d.variants[0].id as string;
  const v0 = (await api<any>(page, 'GET', `/v2/variants/${vid}`)).json.variant;
  // a newer version of the poem, so the frame also carries its "newer version" note
  await api(page, 'POST', `/v2/variants/${vid}/edit`, {
    expected_revision: v0.revision,
    char_start: 0,
    char_end: 3,
    replacement: 'Zzz',
  });
  const id = await newZine(page, { title: 'Wide bar' });
  const worst = (shows: string) => [
    composition('c', { x: 0.1, y: 0.1, w: 0.8, h: 0.4 }, vid, v0.revision, { shows }),
    compContext('x', { x: 0.1, y: 0.6, w: 0.8, h: 0.3 }, 'c'),
  ];
  for (const shows of ['composition', 'context']) {
    await setPages(page, id, 1, () => worst(shows));
    await page.evaluate(() => (window.location.hash = '#/zines'));
    await page.waitForSelector('.zcover');
    await studio(page, id);
    await clickFrame(page, 'c');
    const r = await page.evaluate(() => {
      const tb = document.querySelector<HTMLElement>('[data-testid="context-toolbar"]')!;
      const cv = document.querySelector<HTMLElement>('.studio-canvas')!.getBoundingClientRect();
      const t = tb.getBoundingClientRect();
      const names = Array.from(
        tb.querySelectorAll<HTMLElement>('button, [role="combobox"], input'),
      ).map((e) => ({
        name: e.getAttribute('aria-label') || e.textContent?.trim() || '',
        right: e.getBoundingClientRect().right,
        left: e.getBoundingClientRect().left,
        w: e.getBoundingClientRect().width,
      }));
      return {
        left: t.left,
        right: t.right,
        cvLeft: cv.left,
        cvRight: cv.right,
        scroll: tb.scrollWidth,
        client: tb.clientWidth,
        names,
      };
    });
    const label = (re: RegExp) => r.names.find((n) => re.test(n.name));
    for (const re of [
      /Show or hide details|^Show/i,
      /^Colour/,
      /^Alignment/,
      /^Properties/,
      /^Effects: /,
      /Font size/,
      /context/i,
      /^Match Compose/,
    ]) {
      expect(label(re), `${re} is on the toolbar (${shows})`).toBeTruthy();
    }
    expect(r.scroll, `nothing clipped (${shows})`).toBeLessThanOrEqual(r.client + 1);
    expect(r.left).toBeGreaterThanOrEqual(r.cvLeft);
    expect(r.right).toBeLessThanOrEqual(r.cvRight);
    for (const n of r.names) {
      expect(n.left).toBeGreaterThanOrEqual(r.left - 1);
      expect(n.right).toBeLessThanOrEqual(r.right + 1);
    }
    // the toolbar never covers the previous and next page arrows
    const covered = await page.evaluate(() => {
      const t = document.querySelector('[data-testid="context-toolbar"]')!.getBoundingClientRect();
      return Array.from(
        document.querySelectorAll('[data-testid="spread-prev"], [data-testid="spread-next"]'),
      ).filter((a) => {
        const b = a.getBoundingClientRect();
        return b.left < t.right && b.right > t.left && b.top < t.bottom && b.bottom > t.top;
      }).length;
    });
    expect(covered, `page arrows covered (${shows})`).toBe(0);
  }
  expect(await overlapReport(page, '.studio')).toEqual([]);
  expect(errors).toEqual([]);
  await context.close();
});
