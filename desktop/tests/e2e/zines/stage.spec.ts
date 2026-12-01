// Release polish R7 (the stage): sharp text at every zoom and display scale, previous/next arrows and a real page turn,
// text boxes that behave like text boxes everywhere, and the Context frame that tells what happened in a composition.
// Real Chromium against the in-page mock.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';
import {
  api,
  launch,
  newZine,
  open,
  overlapReport,
  SHOTS,
  startDev,
  useTheme,
  type DevServer,
} from './harness';
import { port } from '../../../scripts/test-env.mjs';

let dev: DevServer;
let browser: Browser;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  dev = await startDev(port('zines'), true);
  browser = await launch();
  fs.mkdirSync(SHOTS, { recursive: true });
});
test.afterAll(async () => {
  await browser?.close();
  dev?.stop();
});

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const url = (hash: string) => `${dev.url}/#${hash}`;

const base = (id: string, type: string, box: J, extra: J = {}): J => ({
  id,
  type,
  box,
  rotation: 0,
  z: 0,
  locked: false,
  hidden: false,
  opacity: 1,
  name: type,
  group: null,
  ...extra,
});
const textOpts: J = {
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
};
const text = (id: string, box: J, t: string, extra: J = {}): J =>
  base(id, 'text', box, { delta: { text: t, runs: [] }, ...textOpts, name: 'Text', ...extra });
const comp = (id: string, box: J, variant: string, extra: J = {}): J =>
  base(id, 'composition', box, {
    ...textOpts,
    name: 'Composition',
    variant_id: variant,
    revision: null,
    page: 0,
    show_marks: true,
    show_title: false,
    replaced_words: false,
    shows: 'composition',
    context_view: 'replaced',
    size: 3.6,
    ...extra,
  });
const ctxFrame = (id: string, box: J, compId: string | null, extra: J = {}): J =>
  base(id, 'comp_context', box, {
    ...textOpts,
    name: 'Context',
    composition_id: compId,
    view: 'sentences',
    align: true,
    size: 2.9,
    ...extra,
  });

const SEA =
  'The old harbour keeps a patient lantern above the quiet water. Gulls cry over the cold sea. Salt wind carries a song across the bay. The road runs through the orchard and the marsh.';

/** A text, a variant of it with several words replaced from the mock's paragraph group, and the group. */
async function composed(page: Page): Promise<{ variantId: string; groupId: string }> {
  const groups = await api<J>(page, 'GET', '/v2/groups');
  const g = groups.json.groups[0];
  const t = await api<J>(page, 'POST', '/v2/texts', { title: 'Harbour', text: SEA });
  const v = await api<J>(page, 'POST', `/v2/texts/${t.json.text.id}/variants`, { group_id: g.id });
  let variant = v.json.variant;
  for (let i = 0; i < 40; i++) {
    const words = [...(variant.current_text as string).matchAll(/[A-Za-z]+/g)];
    const w = words[i];
    if (!w) break;
    const r = await api<J>(page, 'POST', `/v2/variants/${variant.id}/cycle`, {
      group_id: g.id,
      direction: 'next',
      char_start: w.index,
      char_end: (w.index as number) + w[0].length,
      expected_revision: variant.revision,
    });
    if (r.status === 200) variant = r.json.variant;
  }
  expect(variant.marks.length).toBeGreaterThan(5);
  return { variantId: variant.id, groupId: g.id };
}

/** A zine of `n` A6 pages; `frames(i)` gives page i's frames. */
async function book(
  page: Page,
  n: number,
  frames: (i: number) => J[],
  title = 'Stage',
): Promise<string> {
  const id = await newZine(page, { title });
  const z = (await api<{ zine: J }>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  const pages = Array.from({ length: n }, (_, i) => ({
    ...z.pages[0],
    id: `pg_${i}`,
    frames: frames(i).map((f, k) => ({ ...f, z: k })),
  }));
  const r = await api(page, 'PATCH', `/v2/zines/${id}`, { expected_revision: z.revision, pages });
  expect(r.status).toBe(200);
  return id;
}
const plainPages = (i: number): J[] => [
  text(`t${i}`, { x: 0.1, y: 0.08, w: 0.8, h: 0.2 }, `Text ${i} on page ${i + 1}`),
  base(
    `r${i}`,
    'shape',
    { x: 0.1, y: 0.5, w: 0.5, h: 0.2 },
    {
      kind: 'rect',
      fill: '#222222',
      stroke: null,
      stroke_w: 0,
      name: 'Rectangle',
    },
  ),
];

async function studio(page: Page, id: string) {
  await page.evaluate((i) => (window.location.hash = `#/zines/${i}`), id);
  await page.waitForSelector('[data-testid="studio-canvas"]');
  await page.waitForSelector('.studio-page .zp');
  await page.waitForTimeout(300);
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.count()) await skip.click();
}
async function store<T>(page: Page, fn: string): Promise<T> {
  return page.evaluate(async (src) => {
    const path = '/src/features/zines/store.ts';
    const m = (await import(/* @vite-ignore */ path)) as J;
    return new Function('m', `return (${src})(m)`)(m) as T;
  }, fn);
}
const state = (page: Page) =>
  store<{ selection: string[]; page: number; editing: string | null; pages: J[] }>(
    page,
    `(m) => ({ selection: m.useDoc.getState().selection, page: m.useDoc.getState().pageIndex, editing: m.useView.getState().editingId, pages: m.useDoc.getState().pages })`,
  );
async function settled(page: Page) {
  await expect(page.getByTestId('page-turn')).toHaveCount(0, { timeout: 5000 });
  await expect(page.getByTestId('studio-canvas')).not.toHaveAttribute('data-turning', /.*/);
}
const frameEl = (page: Page, id: string) =>
  page.locator(`.studio-page [data-frame-id="${id}"]`).first();
async function centre(page: Page, id: string, fx = 0.5, fy = 0.5) {
  const b = (await frameEl(page, id).boundingBox())!;
  return { x: b.x + b.width * fx, y: b.y + b.height * fy };
}

// ---------------------------------------------------------------------------------------------------- 1. sharp text
interface Layer {
  layerId: string;
  transform?: number[];
}
/** The compositor's layers, which is where a bitmap stretched to a non-integer scale would show up. */
async function layersOf(context: BrowserContext, page: Page) {
  const cdp = await context.newCDPSession(page);
  let layers: Layer[] = [];
  cdp.on('LayerTree.layerTreeDidChange', (e: { layers?: Layer[] }) => {
    if (e.layers) layers = e.layers;
  });
  await cdp.send('LayerTree.enable');
  return {
    get: () => layers,
    scaled: () =>
      layers.filter((l) => {
        const t = l.transform;
        if (!t) return false;
        const sx = Math.hypot(t[0]!, t[1]!);
        const sy = Math.hypot(t[4]!, t[5]!);
        return [sx, sy].some((s) => Math.abs(s - Math.round(s)) > 0.001);
      }),
  };
}
async function setView(page: Page, patch: string) {
  await store(page, `(m) => m.useView.getState().set(${patch})`);
}

test('sharp text: no layer is a bitmap at a non-integer scale, from 25 % to 800 % zoom at 100/125/150/200 % display scale', async () => {
  test.setTimeout(240_000);
  for (const dsf of [1, 1.25, 1.5, 2]) {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: dsf,
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.addInitScript(() =>
      localStorage.setItem(
        'speculate.prefs.v1',
        JSON.stringify({ theme: 'light', firstRun: false }),
      ),
    );
    await page.goto(url('/zines'));
    await page.waitForSelector('[data-testid="shell"]');
    const { variantId } = await composed(page);
    const id = await book(page, 3, (i) =>
      i === 1
        ? [
            comp('c1', { x: 0.08, y: 0.08, w: 0.84, h: 0.6 }, variantId),
            text('t1', { x: 0.08, y: 0.75, w: 0.84, h: 0.15 }, 'Sharp at every scale'),
          ]
        : plainPages(i),
    );
    await studio(page, id);
    await page.evaluate(() => document.fonts.ready);
    const layers = await layersOf(context, page);
    for (const zoom of [0.25, 0.5, 0.73, 1, 1.37, 2, 4, 8]) {
      await setView(page, `{ zoom: ${zoom}, fitted: false }`);
      await page.waitForTimeout(250);
      const bad = layers.scaled();
      expect(
        bad.map((l) => l.transform),
        `dsf ${dsf}, zoom ${zoom}`,
      ).toEqual([]);
      // nothing under the text asks for its own raster layer
      const promoted = await page.evaluate(() => {
        const out: string[] = [];
        for (const t of Array.from(document.querySelectorAll('.studio-page .zf-flow'))) {
          for (
            let e: HTMLElement | null = t as HTMLElement;
            e && !e.classList.contains('studio-desk');
            e = e.parentElement
          ) {
            const cs = getComputedStyle(e);
            if (cs.willChange !== 'auto') out.push(`${e.className}: will-change ${cs.willChange}`);
            if (/^matrix3d/.test(cs.transform)) out.push(`${e.className}: 3D transform`);
            if (cs.backfaceVisibility === 'hidden') out.push(`${e.className}: backface-visibility`);
          }
        }
        return out;
      });
      expect(promoted, `dsf ${dsf}, zoom ${zoom}`).toEqual([]);
    }
    expect(errors).toEqual([]);
    await context.close();
  }
});

test('sharp text: the check does see a will-change layer (negative control), and frames keep their geometry while zooming', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1280,
    height: 800,
  });
  const id = await book(page, 1, (i) => plainPages(i));
  await studio(page, id);
  const layers = await layersOf(context, page);
  await page.evaluate(
    () => ((document.querySelector('.studio-world') as HTMLElement).style.willChange = 'transform'),
  );
  await setView(page, '{ zoom: 2.2, fitted: false }');
  await page.waitForTimeout(300);
  expect(layers.scaled().length).toBeGreaterThan(0);
  await page.evaluate(
    () => ((document.querySelector('.studio-world') as HTMLElement).style.willChange = ''),
  );
  await setView(page, '{ zoom: 1, fitted: false }');

  // ctrl + wheel zooms about the pointer: at every step each frame is where its box says, within a pixel
  const desk = (await page.locator('.studio-desk').boundingBox())!;
  await page.mouse.move(desk.x + desk.width / 2, desk.y + desk.height / 2);
  for (let step = 0; step < 14; step++) {
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, step < 7 ? -120 : 120);
    await page.keyboard.up('Control');
    await page.waitForTimeout(40);
    const geo = await page.evaluate(() => {
      const pg = document.querySelector('.studio-page .zp')!.getBoundingClientRect();
      const f = document
        .querySelector('.studio-page [data-frame-id="t0"]')!
        .getBoundingClientRect();
      return {
        fx: (f.left - pg.left) / pg.width,
        fy: (f.top - pg.top) / pg.height,
        fw: f.width / pg.width,
      };
    });
    expect(Math.abs(geo.fx - 0.1)).toBeLessThan(0.004);
    expect(Math.abs(geo.fy - 0.08)).toBeLessThan(0.004);
    expect(Math.abs(geo.fw - 0.8)).toBeLessThan(0.004);
  }
  expect(errors).toEqual([]);
  await context.close();
});

test('sharp text: page thumbnails are live text scaled by transform only, never a bitmap', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1280,
    height: 800,
  });
  const id = await book(page, 3, (i) => plainPages(i));
  await studio(page, id);
  const info = await page.evaluate(() => {
    const t = document.querySelector('[data-testid="pages-strip"] .thumb__scale')! as HTMLElement;
    const cs = getComputedStyle(t);
    return {
      willChange: cs.willChange,
      text: t.textContent,
      canvas: document.querySelectorAll('[data-testid="pages-strip"] canvas').length,
      imgs: document.querySelectorAll('[data-testid="pages-strip"] .thumb img').length,
    };
  });
  expect(info).toMatchObject({ willChange: 'auto', canvas: 0, imgs: 0 });
  expect(info.text).toContain('Text 0');
  expect(errors).toEqual([]);
  await context.close();
});

// ------------------------------------------------------------------------------------------------ 2. arrows and turns
test('arrows: previous and next beside the spread, disabled at the ends, with the position shown', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  await studio(page, await book(page, 6, plainPages));
  const prev = page.getByTestId('spread-prev');
  const next = page.getByTestId('spread-next');
  const pos = page.getByTestId('spread-position');
  await expect(pos).toHaveText('Page 1 of 6');
  await expect(prev).toBeDisabled();
  await expect(next).toBeEnabled();
  // beside the spread: the previous arrow is left of it and the next right of it, level with its middle
  const sp = (await page.locator('.studio-world').boundingBox())!;
  const pb = (await prev.boundingBox())!;
  const nb = (await next.boundingBox())!;
  expect(pb.x + pb.width).toBeLessThanOrEqual(sp.x + 1);
  expect(nb.x).toBeGreaterThanOrEqual(sp.x + sp.width - 1);
  expect(Math.abs(pb.y + pb.height / 2 - (sp.y + sp.height / 2))).toBeLessThan(40);
  // and clear of the tool palette
  const tools = (await page.getByTestId('tool-palette').boundingBox())!;
  expect(pb.x).toBeGreaterThanOrEqual(tools.x + tools.width);

  await next.click();
  await expect(pos).toHaveText('Pages 2–3 of 6');
  await settled(page);
  await next.click();
  await settled(page);
  await expect(pos).toHaveText('Pages 4–5 of 6');
  await next.click();
  await settled(page);
  await expect(pos).toHaveText('Page 6 of 6');
  await expect(next).toBeDisabled();
  await expect(prev).toBeEnabled();
  await prev.click();
  await settled(page);
  await expect(pos).toHaveText('Pages 4–5 of 6');
  // keyboard: Tab reaches the arrow and Enter turns
  await prev.focus();
  await page.keyboard.press('Enter');
  await settled(page);
  await expect(pos).toHaveText('Pages 2–3 of 6');
  expect(errors).toEqual([]);
  await context.close();
});

test('turn: the real faces of both pages on a bending leaf, moving shade and shadow, 700 ms, no jump, and nothing is editable mid-turn', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  await studio(page, await book(page, 6, plainPages));
  await page.getByTestId('spread-next').click(); // cover -> pages 2, 3
  await settled(page);
  const pagesBefore = await page.locator('.studio-page').evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10);
    }),
  );

  const turn = page.getByTestId('page-turn');
  await page.getByTestId('spread-next').click(); // (2,3) -> (4,5)
  await expect(turn).toHaveCount(1);
  await expect(turn).toHaveAttribute('data-dir', 'next');
  await expect(turn).toHaveAttribute('data-ms', '700');
  await page.waitForTimeout(280);
  // hold the leaf where it is (a paused animation is not a missing one: the turn waits) so it can be inspected
  await page.evaluate(() => document.getAnimations().forEach((a) => a.pause()));
  // the leaf is a row of strips with the real text of the page turning away (page 3) and the page it lands on (page 4)
  const front = await turn.locator('.zt__leaf > .zt__strip > .zt__face--front').textContent();
  const back = await turn.locator('.zt__leaf > .zt__strip > .zt__face--back').textContent();
  expect(front).toContain('Text 2 on page 3');
  expect(back).toContain('Text 3 on page 4');
  expect(await turn.locator('.zt__strip').count()).toBeGreaterThanOrEqual(6);
  // mid-turn the strips are at different angles (it bends), shaded, with a cast shadow
  const angles = await turn
    .locator('.zt__strip')
    .evaluateAll((els) => els.map((e) => getComputedStyle(e).transform));
  expect(angles.every((a) => /^matrix3d/.test(a))).toBe(true);
  expect(new Set(angles).size).toBeGreaterThanOrEqual(2); // the hinge turns, the rest lean ahead of it
  expect(angles[0]).not.toBe(angles[1]);
  const shade = await turn
    .locator('.zt__shade')
    .evaluateAll((els) => els.map((e) => Number(getComputedStyle(e).opacity)));
  expect(Math.max(...shade)).toBeGreaterThan(0.05);
  expect(
    Number(await turn.locator('.zt__cast').evaluate((e) => getComputedStyle(e).opacity)),
  ).toBeGreaterThan(0.05);
  await page.screenshot({ path: `${SHOTS}/zine-turn-mid-light.png` });
  await useTheme(page, 'night');
  await page.screenshot({ path: `${SHOTS}/zine-turn-mid-night.png` });
  await useTheme(page, 'light');

  // no layout jump: the pages sit where they sat
  const mid = await page.locator('.studio-page').evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10);
    }),
  );
  expect(mid).toHaveLength(2);
  expect(mid[0]![2]).toBe(pagesBefore[0]![2]);
  expect(mid[0]![0]).toBe(pagesBefore[0]![0]);

  // frames are not editable mid-turn: no handles, no editor, no commit
  const p = await centre(page, 't4');
  await page.mouse.dblclick(p.x, p.y);
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('.ProseMirror')).toHaveCount(0);
  await expect(page.locator('.moveable-control-box')).toHaveCount(0);
  const refused = await store<boolean>(
    page,
    `(m) => { const before = m.useDoc.getState().pages; m.useDoc.getState().commit('x', (pgs) => pgs.map((p) => ({ ...p, frames: [] }))); return m.useDoc.getState().pages === before; }`,
  );
  expect(refused).toBe(true);
  expect((await state(page)).selection).toEqual([]);

  await page.evaluate(() => document.getAnimations().forEach((a) => a.play()));
  await settled(page);
  const after = await page.locator('.studio-page').evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10);
    }),
  );
  expect(after).toEqual(pagesBefore);
  // editable again
  await page.mouse.dblclick((await centre(page, 't4')).x, (await centre(page, 't4')).y);
  await expect(page.locator('.ProseMirror')).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});

test('turn: backwards turns the left page over, and rapid clicks queue and play one after the other', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  await studio(page, await book(page, 10, plainPages));
  const next = page.getByTestId('spread-next');
  const turn = page.getByTestId('page-turn');
  await next.click();
  await settled(page);
  // three quick clicks: the document goes straight to the end of them, the leaf plays them one after the other
  const t0 = Date.now();
  await next.click();
  await next.click();
  await next.click();
  await expect(page.getByTestId('spread-position')).toHaveText('Pages 8–9 of 10');
  await expect(turn).toHaveCount(1);
  const seen = new Set<string>();
  while (Date.now() - t0 < 4000 && (await turn.count())) {
    // the leaf can finish between count() and here: read briefly instead of waiting for one that is gone
    const ms = await turn.getAttribute('data-ms', { timeout: 200 }).catch(() => null);
    if (ms !== null) seen.add(ms);
    await page.waitForTimeout(60).catch(() => undefined);
  }
  await settled(page);
  expect(seen.size).toBeGreaterThanOrEqual(1);
  const total = Date.now() - t0;
  expect(total).toBeLessThan(2600); // queued turns speed up: three do not take 3 x 700 ms
  expect(await page.locator('.studio-page.is-active').getAttribute('data-page-index')).toBe('7');

  await page.getByTestId('spread-prev').click();
  await expect(turn).toHaveAttribute('data-dir', 'prev');
  await page.waitForTimeout(250);
  const front = await turn.locator('.zt__leaf > .zt__strip > .zt__face--front').textContent();
  expect(front).toContain('on page 8'); // the left page lifts
  await settled(page);
  expect(errors).toEqual([]);
  await context.close();
});

test('turn: Reduce motion changes the spread at once, with no leaf', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await studio(page, await book(page, 6, plainPages));
  await page.getByTestId('spread-next').click();
  await expect(page.getByTestId('spread-position')).toHaveText('Pages 2–3 of 6');
  await expect(page.getByTestId('page-turn')).toHaveCount(0);
  await expect(page.locator('.studio-page[data-page-index="1"]')).toBeVisible();
  // and the pages are editable straight away
  const p = await centre(page, 't1');
  await page.mouse.click(p.x, p.y);
  expect((await state(page)).selection).toEqual(['t1']);
  expect(errors).toEqual([]);
  await context.close();
});

// ------------------------------------------------------------------------------------------------ 3. text boxes
test('text box: a drawn box stays selected with its handles; one click selects, a double click edits, Escape returns to selected', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  await studio(page, await book(page, 1, () => []));
  const pg = (await page.locator('.studio-page .zp').first().boundingBox())!;
  await page.keyboard.press('t');
  await page.mouse.move(pg.x + pg.width * 0.15, pg.y + pg.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(pg.x + pg.width * 0.8, pg.y + pg.height * 0.4, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  let s = await state(page);
  expect(s.selection).toHaveLength(1);
  const id = s.selection[0]!;
  expect(s.editing).toBeNull(); // drawn, not edited
  await expect(page.locator('.ProseMirror')).toHaveCount(0);
  await expect(page.locator('.moveable-control-box')).toHaveCount(1); // the handles
  // it is empty, and still shows where it is
  await expect(frameEl(page, id)).toHaveAttribute('data-blank', 'true');
  expect(await frameEl(page, id).evaluate((e) => getComputedStyle(e).outlineStyle)).toBe('dashed');

  // click away: deselected, and the box has not gone anywhere
  const bare = { x: pg.x + pg.width * 0.5, y: pg.y + pg.height * 0.9 };
  await page.mouse.click(bare.x, bare.y);
  await page.waitForTimeout(200);
  s = await state(page);
  expect(s.selection).toEqual([]);
  expect(s.pages[0].frames.map((f: J) => f.id)).toEqual([id]);
  await expect(frameEl(page, id)).toBeVisible();
  expect(await frameEl(page, id).evaluate((e) => getComputedStyle(e).outlineStyle)).toBe('dashed');

  // one click selects (it is not edited)
  const c = await centre(page, id);
  await page.mouse.click(c.x, c.y);
  await page.waitForTimeout(200);
  expect(await state(page)).toMatchObject({ selection: [id], editing: null });
  await expect(page.locator('.ProseMirror')).toHaveCount(0);
  await expect(page.locator('.moveable-control-box')).toHaveCount(1);

  // a double click edits, and the outline stays while you type
  await page.mouse.dblclick(c.x, c.y);
  await expect(page.locator('.ProseMirror')).toBeVisible();
  await expect(page.locator('.ProseMirror')).toBeFocused();
  expect(await state(page)).toMatchObject({ selection: [id], editing: id });
  await expect(frameEl(page, id)).toHaveAttribute('data-editing', 'true');
  expect(await frameEl(page, id).evaluate((e) => getComputedStyle(e).outlineStyle)).toBe('solid');
  await page.keyboard.type('Hello box');
  await page.screenshot({ path: `${SHOTS}/zine-textbox-editing-light.png` });

  // Escape: back to selected, with the text kept and the handles back
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  expect(await state(page)).toMatchObject({ selection: [id], editing: null });
  await expect(page.locator('.ProseMirror')).toHaveCount(0);
  await expect(page.locator('.moveable-control-box')).toHaveCount(1);
  await expect(frameEl(page, id)).toContainText('Hello box');
  await expect(frameEl(page, id)).not.toHaveAttribute('data-blank', 'true');
  // Escape again deselects, the box stays
  await page.keyboard.press('Escape');
  expect((await state(page)).selection).toEqual([]);

  // Enter on a selected box edits too; clicking away while editing ends it and keeps the box
  await page.mouse.click(c.x, c.y);
  await page.keyboard.press('Enter');
  await expect(page.locator('.ProseMirror')).toBeVisible();
  await page.mouse.click(bare.x, bare.y);
  await page.waitForTimeout(200);
  expect(await state(page)).toMatchObject({ selection: [], editing: null });
  await expect(frameEl(page, id)).toContainText('Hello box');

  // only Delete (on a selected box) removes it: while typing, Delete is just a key
  await page.mouse.click(c.x, c.y);
  await page.mouse.dblclick(c.x, c.y);
  await page.keyboard.press('Delete');
  expect((await state(page)).pages[0].frames).toHaveLength(1);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Delete');
  await page.waitForTimeout(200);
  expect((await state(page)).pages[0].frames).toHaveLength(0);
  expect(errors).toEqual([]);
  await context.close();
});

test('text box: an empty new box survives clicking away and switching tools, and prints nothing', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  await studio(page, await book(page, 1, () => []));
  const pg = (await page.locator('.studio-page .zp').first().boundingBox())!;
  await page.keyboard.press('t');
  await page.mouse.click(pg.x + pg.width * 0.4, pg.y + pg.height * 0.3); // a plain click draws a default box
  await page.waitForTimeout(250);
  const id = (await state(page)).selection[0]!;
  expect(id).toBeTruthy();
  await page.keyboard.press('Escape'); // deselect
  await page.keyboard.press('r');
  await page.keyboard.press('v');
  await page.mouse.click(pg.x + pg.width * 0.5, pg.y + pg.height * 0.95);
  await page.waitForTimeout(200);
  expect((await state(page)).pages[0].frames.map((f: J) => f.id)).toEqual([id]);
  // studio chrome only: the print route draws nothing for it
  const zid = await page.evaluate(() => window.location.hash.split('/').pop());
  const printed = page;
  await printed.evaluate((i) => (window.location.hash = `#/print/zine/${i}`), zid);
  await printed.waitForSelector('[data-testid="print-zine"]');
  expect(await printed.locator('[data-blank], .zf-placeholder').count()).toBe(0);
  expect((await printed.locator('.zf--text').innerText()).trim()).toBe('');
  expect(errors).toEqual([]);
  await context.close();
});

// ------------------------------------------------------------------------------------------------- 4. Context frames
async function numbersIn(page: Page, id: string, sel: string): Promise<number[]> {
  return frameEl(page, id)
    .locator(sel)
    .evaluateAll((els) =>
      els.map((e) => Number(e.getAttribute('data-ctx-n') ?? e.textContent)).filter(Number.isFinite),
    );
}

async function setup(page: Page, ctxExtra: J = {}, pages = 3) {
  const { variantId } = await composed(page);
  const id = await book(page, pages, (i) =>
    i === 1
      ? [
          comp('c1', { x: 0.06, y: 0.1, w: 0.5, h: 0.8 }, variantId, {
            effects: { marks: { style: 'cite_sup' } },
          }),
          ctxFrame('x1', { x: 0.6, y: 0.1, w: 0.34, h: 0.8 }, 'c1', ctxExtra),
        ]
      : plainPages(i),
  );
  return { id, variantId };
}

test('context: the palette and picker call the old category Paragraph group, and old zines keep working', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const id = await book(page, 1, () => [
    // a paragraph-group frame as saved before the Context frame existed
    base(
      'g1',
      'context',
      { x: 0.1, y: 0.1, w: 0.8, h: 0.5 },
      {
        ...textOpts,
        name: 'Context',
        group_id: null,
        members: 'all',
        limit: null,
        show_scores: true,
        show_pages: true,
        show_source: true,
        show_credits: true,
        variant_id: null,
        revision: null,
      },
    ),
    // and a composition saved before it had the show-context switch
    (() => {
      const {
        shows: _s,
        context_view: _v,
        ...old
      } = comp('c0', { x: 0.1, y: 0.65, w: 0.8, h: 0.25 }, 'none');
      void _s;
      void _v;
      return { ...old, variant_id: null };
    })(),
  ]);
  await studio(page, id);
  await expect(
    page.getByRole('button', { name: 'Paragraph group', exact: false }).first(),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /^Context/ }).first()).toBeVisible();
  const s = await state(page);
  expect(s.pages[0].frames.find((f: J) => f.id === 'g1')).toMatchObject({
    type: 'context',
    name: 'Paragraph group',
  });
  expect(s.pages[0].frames.find((f: J) => f.id === 'c0')).toMatchObject({
    shows: 'composition',
    context_view: 'replaced',
  });
  // the paragraph-group frame's picker still says so
  await frameEl(page, 'g1').click();
  await expect(page.getByRole('button', { name: 'Choose group' })).toBeVisible();
  await page.getByRole('button', { name: 'Choose group' }).click();
  await expect(page.getByText('Paragraph groups', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});

test('context: Add context puts a linked Context frame beside the composition; its numbers are the composition’s', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const { variantId } = await composed(page);
  const id = await book(page, 3, (i) =>
    i === 1 ? [comp('c1', { x: 0.06, y: 0.1, w: 0.5, h: 0.8 }, variantId)] : plainPages(i),
  );
  await studio(page, id);
  await page.getByTestId('spread-next').click();
  await settled(page);
  await frameEl(page, 'c1').click();
  const bar = page.getByTestId('context-toolbar');
  await bar.getByTestId('context-menu-button').click();
  await expect(page.getByRole('button', { name: 'Add beside' })).toBeVisible();
  await page.getByRole('button', { name: 'Add beside' }).click();
  await page.waitForTimeout(400);
  const s = await state(page);
  const ctx = s.pages[1].frames.find((f: J) => f.type === 'comp_context')!;
  expect(ctx).toMatchObject({ composition_id: 'c1', view: 'replaced', align: true });
  expect(s.selection).toEqual([ctx.id]);
  const cb = ctx.box;
  expect(cb.x).toBeGreaterThanOrEqual(0.56); // beside, to the right
  expect(cb.y).toBe(0.1);
  // the composition now shows numbers (that is what ties the two together)
  const cmp = s.pages[1].frames.find((f: J) => f.id === 'c1')!;
  expect(cmp.effects.marks.style).toBe('cite_sup');
  const shown = await frameEl(page, 'c1').locator('.fx-cite').allTextContents();
  expect(shown.length).toBeGreaterThan(5);
  const listed = (await numbersIn(page, ctx.id, '.zc-row')).sort((a, b) => a - b);
  expect(listed).toEqual(shown.map(Number).sort((a, b) => a - b));
  // the replaced word, with the composition's number; the new word, arrow and source are switches that start off
  const row = frameEl(page, ctx.id).locator('.zc-row').first();
  await expect(row.locator('.zc-was')).toHaveText('harbour');
  await expect(row.locator('.zc-n')).toBeVisible();
  await expect(row.locator('.zc-now, .zc-arrow, .zc-src')).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/zine-context-replaced-light.png` });
  // one undo takes both the frame and the numbers away
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(250);
  const u = await state(page);
  expect(u.pages[1].frames.map((f: J) => f.type)).toEqual(['composition']);
  expect(errors).toEqual([]);
  await context.close();
});

test('context: the views and groupings, from the toolbar', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const { id } = await setup(page, { view: 'replaced', align: false });
  await studio(page, id);
  await page.getByTestId('spread-next').click();
  await settled(page);
  await frameEl(page, 'x1').click();
  const bar = page.getByTestId('context-toolbar');
  const pickView = async (label: string) => {
    await bar.getByTestId('panel-context-look').click();
    await page.getByRole('radio', { name: label, exact: true }).first().click();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
  };
  const group = async (label: string) => {
    await bar.getByTestId('panel-context-look').click();
    await page.getByTestId('context-grouping').getByRole('radio', { name: label }).click();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
  };
  await expect(frameEl(page, 'x1').locator('.zc-row').first()).toBeVisible();
  await group('Word');
  const words = await frameEl(page, 'x1').locator('.zc-sentence').count();
  expect(words).toBe(await frameEl(page, 'x1').locator('.zc-row').count());
  await group('Sentence');
  expect(await frameEl(page, 'x1').locator('.zc-sentence').count()).toBeGreaterThanOrEqual(3);
  await bar.getByTestId('panel-details').click();
  await page.getByRole('switch', { name: /Group labels/ }).click();
  await page.keyboard.press('Escape');
  await expect(frameEl(page, 'x1').locator('.zc-label').first()).toHaveText('Sentence 1');
  await pickView('Source passages');
  await expect(frameEl(page, 'x1').locator('.zc-passage').first()).toBeVisible();
  // the tracked words are lit in the passage, with the composition's number
  await expect(frameEl(page, 'x1').locator('.fx-pass').first()).toBeVisible();
  await expect(frameEl(page, 'x1').locator('.zc-passage').first()).toContainText(
    // the swapped words' sources carry their number in the passage (which words those are follows the click order)
    /Rain\d* follows the grey/,
  );
  await page.screenshot({ path: `${SHOTS}/zine-context-passages-light.png` });
  await pickView('Replaced words');
  await expect(frameEl(page, 'x1').locator('.zc-row').first()).toBeVisible();
  // and the composition frame itself switches between the composition and its context
  await frameEl(page, 'c1').click();
  await bar.getByTestId('context-menu-button').click();
  await page.getByRole('radio', { name: 'Its context' }).click();
  await page.waitForTimeout(250);
  await expect(frameEl(page, 'c1').locator('.zc-row').first()).toBeVisible();
  await expect(frameEl(page, 'c1').locator('.zf-poem')).toHaveCount(0);
  await page.getByRole('radio', { name: 'The composition' }).click();
  await page.waitForTimeout(250);
  await expect(frameEl(page, 'c1').locator('.zf-poem')).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});

/** The top of each aligned row and of the sentence it belongs to, in screen px. */
async function rowsAndSentences(page: Page) {
  return page.evaluate(() => {
    const comp = document.querySelector(
      '.studio-page [data-frame-id="c1"] .zf-poem',
    ) as HTMLElement;
    const rows = [
      ...Array.from(document.querySelectorAll('.studio-page [data-frame-id="x1"] .zc-sentence')),
    ] as HTMLElement[];
    const nodes: Text[] = [];
    const w = document.createTreeWalker(comp, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) =>
        n.parentElement?.closest('[aria-hidden="true"]')
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    });
    for (let n = w.nextNode(); n; n = w.nextNode()) nodes.push(n as Text);
    const topAt = (offset: number) => {
      let seen = 0;
      for (const n of nodes) {
        if (offset < seen + n.data.length) {
          const r = document.createRange();
          r.setStart(n, offset - seen);
          r.setEnd(n, offset - seen + 1);
          return r.getClientRects()[0]!.top;
        }
        seen += n.data.length;
      }
      return NaN;
    };
    return {
      layout:
        (
          document.querySelector(
            '.studio-page [data-frame-id="x1"] .zc-aligned',
          ) as HTMLElement | null
        )?.dataset.ctxLayout ?? null,
      rows: rows.map((r) => ({
        top: r.getBoundingClientRect().top,
        start: topAt(Number(r.dataset.ctxStart)),
      })),
    };
  });
}

test('context: Align to composition lines each sentence row up with its sentence, and follows moves, resizes and font size', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const { id } = await setup(page);
  await studio(page, id);
  await page.getByTestId('spread-next').click();
  await settled(page);
  await expect(frameEl(page, 'x1').locator('.zc-aligned')).toBeVisible();
  await page.waitForTimeout(400);
  const level = async (label: string) => {
    const r = await rowsAndSentences(page);
    expect(r.layout, label).not.toBe('flow');
    expect(r.rows.length, label).toBeGreaterThanOrEqual(3);
    const slop = 2.5;
    // the first row is level with its sentence, none is above its sentence, and none overlaps the one above
    expect(Math.abs(r.rows[0]!.top - r.rows[0]!.start), label).toBeLessThan(slop);
    r.rows.forEach((row, i) => {
      expect(row.top, `${label} row ${i}`).toBeGreaterThan(row.start - slop);
      if (i) expect(row.top, `${label} row ${i} order`).toBeGreaterThan(r.rows[i - 1]!.top);
    });
    return r;
  };
  const a = await level('as placed');
  // the frame's fit was measured with the rows where they now are: no overflow tab on a frame that fits
  await expect(frameEl(page, 'x1').locator('.zf-box')).toHaveAttribute(
    'data-fit-overflow',
    'false',
  );
  await page.screenshot({ path: `${SHOTS}/zine-context-aligned-light.png` });

  // move the composition down: the rows follow
  await store(
    page,
    `(m) => { const a = m.useDoc.getState(); a.commit('move', (pgs) => pgs.map((p, i) => i !== 1 ? p : { ...p, frames: p.frames.map((f) => f.id === 'c1' ? { ...f, box: { ...f.box, y: 0.2, h: 0.7 } } : f) }), { select: ['c1'] }); }`,
  );
  await page.waitForTimeout(500);
  const b = await level('composition moved');
  expect(b.rows[0]!.top).toBeGreaterThan(a.rows[0]!.top + 10);

  // change the composition's font size: the sentences move, so do the rows
  await store(
    page,
    `(m) => { const a = m.useDoc.getState(); a.commit('size', (pgs) => pgs.map((p, i) => i !== 1 ? p : { ...p, frames: p.frames.map((f) => f.id === 'c1' ? { ...f, size: 4.4 } : f) }), { select: ['c1'] }); }`,
  );
  await page.waitForTimeout(500);
  const c = await level('composition font size');
  expect(c.rows.at(-1)!.start).not.toBeCloseTo(b.rows.at(-1)!.start, 0);

  // move the context frame itself up and down: the rows keep their sentences
  await store(
    page,
    `(m) => { const a = m.useDoc.getState(); a.commit('move ctx', (pgs) => pgs.map((p, i) => i !== 1 ? p : { ...p, frames: p.frames.map((f) => f.id === 'x1' ? { ...f, box: { ...f.box, y: 0.05, h: 0.9 } } : f) }), { select: ['x1'] }); }`,
  );
  await page.waitForTimeout(500);
  await level('context frame moved');

  // moved elsewhere on the page (below the composition): the option is still on, so the rows still follow it. Every sentence is
  // above this frame, so they stack from its top in reading order, and the numbers still tie them together
  await store(
    page,
    `(m) => { const a = m.useDoc.getState(); a.commit('below', (pgs) => pgs.map((p, i) => i !== 1 ? p : { ...p, frames: p.frames.map((f) => f.id === 'c1' ? { ...f, box: { x: 0.06, y: 0.05, w: 0.88, h: 0.4 } } : f.id === 'x1' ? { ...f, box: { x: 0.06, y: 0.5, w: 0.88, h: 0.45 } } : f) }), { select: ['x1'] }); }`,
  );
  await page.waitForTimeout(500);
  const below = await rowsAndSentences(page);
  expect(below.layout).not.toBeNull();
  expect(below.layout).not.toBe('flow');
  below.rows.forEach((row, i) => {
    if (i) expect(row.top, `below: row ${i} order`).toBeGreaterThan(below.rows[i - 1]!.top);
  });
  const nums = (await numbersIn(page, 'x1', '.zc-row')).sort((p, q) => p - q);
  const shown = (await frameEl(page, 'c1').locator('.fx-cite').allTextContents())
    .map(Number)
    .sort((p, q) => p - q);
  expect(nums).toEqual(shown);
  await expect(frameEl(page, 'x1').locator('.zc-label').first()).toHaveText('Sentence 1');
  expect(errors).toEqual([]);
  await context.close();
});

test('context: selecting either frame shows the link and lights the related entries on screen only', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const { id } = await setup(page, { view: 'replaced', align: false });
  await studio(page, id);
  await page.getByTestId('spread-next').click();
  await settled(page);
  await frameEl(page, 'c1').click();
  await expect(frameEl(page, 'c1')).toHaveAttribute('data-link', 'primary');
  await expect(frameEl(page, 'x1')).toHaveAttribute('data-link', 'linked');
  expect(
    await frameEl(page, 'c1').locator('[data-mark-index][data-linked]').count(),
  ).toBeGreaterThan(5);
  expect(await frameEl(page, 'x1').locator('.zc-row[data-linked]').count()).toBeGreaterThan(5);
  await expect(page.getByTestId('context-link-note')).toContainText('Context frame');
  // R12 N5: selecting paints nothing on the words (they keep their own effects), and the tag is quiet text, not a pink fill
  const painted = await frameEl(page, 'c1')
    .locator('[data-mark-index][data-linked]')
    .first()
    .evaluate((e) => getComputedStyle(e).backgroundImage);
  expect(painted).toBe('none');
  const tag = await frameEl(page, 'x1').evaluate((e) => {
    const cs = getComputedStyle(e, '::before');
    return {
      content: cs.content,
      size: parseFloat(cs.fontSize) / parseFloat(getComputedStyle(e).fontSize || '16'),
    };
  });
  expect(tag.content).toContain('Context');
  const accent = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
  );
  const tagBg = await frameEl(page, 'x1').evaluate(
    (e) => getComputedStyle(e, '::before').backgroundColor,
  );
  const probe = await page.evaluate((c) => {
    const d = document.createElement('div');
    d.style.color = c;
    document.body.appendChild(d);
    const out = getComputedStyle(d).color;
    d.remove();
    return out;
  }, accent);
  expect(tagBg).not.toBe(probe);
  await page.screenshot({ path: `${SHOTS}/zine-context-link-light.png` });
  // pointing at a number in one frame lights it in the other
  const row = frameEl(page, 'x1').locator('.zc-row').nth(2);
  await row.hover();
  const n = await row.getAttribute('data-ctx-n');
  await expect(row).toHaveAttribute('data-link-hot', 'true');
  await expect(frameEl(page, 'c1').locator(`[data-mark-index="${Number(n) - 1}"]`)).toHaveAttribute(
    'data-link-hot',
    'true',
  );
  // from the context side too
  await frameEl(page, 'x1').click({ position: { x: 4, y: 4 } });
  await expect(frameEl(page, 'x1')).toHaveAttribute('data-link', 'primary');
  await expect(frameEl(page, 'c1')).toHaveAttribute('data-link', 'linked');
  await expect(page.getByTestId('context-link-note')).toContainText('Tells what happened in');
  // deselecting puts it all away, and the thumbnails and the document never carried any of it
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-link], [data-linked], [data-link-hot]')).toHaveCount(0);
  expect(JSON.stringify((await state(page)).pages)).not.toContain('data-link');
  expect(errors).toEqual([]);
  await context.close();
});

test('context: it moves, resizes, rotates, restyles and auto-fits like other frames, and the link survives copies and deletion is repaired', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const { id } = await setup(page, { view: 'replaced', align: false });
  await studio(page, id);
  await page.getByTestId('spread-next').click();
  await settled(page);
  // drag it
  const before = (await state(page)).pages[1].frames.find((f: J) => f.id === 'x1').box;
  const p = await centre(page, 'x1');
  await page.mouse.click(p.x, p.y);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x - 30, p.y + 20, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const moved = (await state(page)).pages[1].frames.find((f: J) => f.id === 'x1').box;
  expect(moved.x).toBeLessThan(before.x - 0.02);
  // handles: it has the same eight as any frame, and rotates
  await expect(
    page.locator('.moveable-control-box .moveable-control.moveable-direction'),
  ).toHaveCount(8);
  await store(
    page,
    `(m) => m.useDoc.getState().commit('rot', (pgs) => pgs.map((p, i) => i !== 1 ? p : { ...p, frames: p.frames.map((f) => f.id === 'x1' ? { ...f, rotation: 8, fit: 'auto', min_size: 1.2, max_size: 6, fill: '#f0e8d0', stroke: '#222222', stroke_w: 2, padding: 1 } : f) }), { select: ['x1'] })`,
  );
  await page.waitForTimeout(400);
  const frame = frameEl(page, 'x1');
  expect(await frame.evaluate((e) => getComputedStyle(e).transform)).not.toBe('none');
  const fitted = Number(await frame.locator('.zf-box').getAttribute('data-fit-size'));
  expect(fitted).toBeGreaterThan(1);
  // shrink it: auto-fit makes the text smaller to stay inside
  await store(
    page,
    `(m) => m.useDoc.getState().commit('small', (pgs) => pgs.map((p, i) => i !== 1 ? p : { ...p, frames: p.frames.map((f) => f.id === 'x1' ? { ...f, box: { ...f.box, h: 0.2 } } : f) }))`,
  );
  await page.waitForTimeout(400);
  expect(Number(await frame.locator('.zf-box').getAttribute('data-fit-size'))).toBeLessThan(fitted);

  // duplicating the page keeps each pair together; deleting the composition unlinks, undo relinks
  const dup = await store<J>(
    page,
    `(m) => { const a = m.useDoc.getState(); return import('/src/features/zines/ops.ts').then((ops) => { const copy = ops.duplicatePage(a.pages[1]); return copy.frames.map((f) => [f.id, f.type, f.composition_id ?? null]); }); }`,
  );
  const cc = (dup as unknown as [string, string, string | null][]).find(
    (f) => f[1] === 'composition',
  )!;
  const xx = (dup as unknown as [string, string, string | null][]).find(
    (f) => f[1] === 'comp_context',
  )!;
  expect(xx[2]).toBe(cc[0]);
  expect(cc[0]).not.toBe('c1');
  await store(
    page,
    `(m) => m.useDoc.getState().commit('del', (pgs) => pgs.map((p, i) => i !== 1 ? p : { ...p, frames: p.frames.filter((f) => f.id !== 'c1') }), { select: [] })`,
  );
  await page.waitForTimeout(300);
  expect(
    (await state(page)).pages[1].frames.find((f: J) => f.id === 'x1').composition_id,
  ).toBeNull();
  await expect(frameEl(page, 'x1')).toContainText('Link this to a composition');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);
  expect((await state(page)).pages[1].frames.find((f: J) => f.id === 'x1').composition_id).toBe(
    'c1',
  );
  expect(errors).toEqual([]);
  await context.close();
});

test('context: it updates when the composition changes, saves to the engine, and prints correctly', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const { id, variantId } = await setup(page);
  await studio(page, id);
  await page.getByTestId('spread-next').click();
  await settled(page);
  await expect(page.getByTestId('save-state')).toHaveAttribute('data-state', 'saved');
  const before = (await numbersIn(page, 'x1', '.zc-row')).length;
  // the composition changes: one more word is replaced
  const v = (await api<J>(page, 'GET', `/v2/variants/${variantId}`)).json.variant;
  const words = [...(v.current_text as string).matchAll(/[A-Za-z]+/g)];
  let changed = false;
  for (const w of words.slice(10)) {
    const r = await api<J>(page, 'POST', `/v2/variants/${variantId}/cycle`, {
      group_id: v.group_id,
      direction: 'next',
      char_start: w.index,
      char_end: (w.index as number) + w[0].length,
      expected_revision: (await api<J>(page, 'GET', `/v2/variants/${variantId}`)).json.variant
        .revision,
    });
    if (r.status === 200) {
      changed = true;
      break;
    }
  }
  expect(changed).toBe(true);
  await page.evaluate((i) => {
    window.location.hash = '#/zines';
    setTimeout(() => (window.location.hash = `#/zines/${i}`), 50);
  }, id);
  await page.waitForSelector('.studio-page .zp');
  await page.waitForTimeout(600);
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.count()) await skip.click();
  // reopening the zine returns to the spread it was left on (the last one), so there is no next spread
  await expect(page.getByTestId('spread-next')).toBeDisabled();
  await settled(page);
  await page.waitForTimeout(400);
  // both frames follow the latest version
  const nowNumbers = (await numbersIn(page, 'x1', '.zc-sentence .zc-row')).length;
  expect(nowNumbers).toBeGreaterThan(before - 1);
  expect(
    new Set(await frameEl(page, 'c1').locator('.fx-cite').allTextContents()).size,
  ).toBeGreaterThan(5);

  // the engine accepted the new frame type and field (the saved zine carries them)
  await expect(page.getByTestId('save-state')).toHaveAttribute('data-state', 'saved');
  const saved = (await api<{ zine: J }>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  const sf = saved.pages[1].frames.find((f: J) => f.id === 'x1');
  expect(sf).toMatchObject({
    type: 'comp_context',
    composition_id: 'c1',
    view: 'sentences',
    align: true,
  });

  // print: the same rows, aligned with their sentences
  const printed = page;
  await printed.evaluate((i) => (window.location.hash = `#/print/zine/${i}`), id);
  await printed.waitForSelector('[data-testid="print-zine"]');
  await printed.waitForFunction(
    () =>
      (window as unknown as { __speculatePrint?: { ready: boolean } }).__speculatePrint?.ready ===
      true,
    undefined,
    { timeout: 20000 },
  );
  const pr = await printed.evaluate(() => ({
    rows: document.querySelectorAll('[data-frame-id="x1"] .zc-row').length,
    layout:
      document.querySelector('[data-frame-id="x1"] .zc-aligned')?.getAttribute('data-ctx-layout') ??
      '',
    chrome: document.querySelectorAll('[data-link], [data-linked], [data-blank]').length,
  }));
  expect(pr.rows).toBeGreaterThan(5);
  expect(pr.layout).not.toBe('flow');
  expect(pr.layout.split(',').length).toBeGreaterThanOrEqual(3);
  expect(pr.chrome).toBe(0);
  expect(errors).toEqual([]);
  await context.close();
});

// --------------------------------------------------------------------------------------------------------- screens
for (const [w, h] of [
  [1440, 900],
  [960, 700],
] as const) {
  for (const theme of ['light', 'night'] as const) {
    test(`screens: the stage at ${w} px, ${theme}: arrows, a mid-turn spread, text boxes and Context frames, no overlaps`, async () => {
      const { page, context, errors } = await open(
        browser,
        url('/zines'),
        { width: w, height: h },
        theme,
      );
      const { id } = await setup(page, {}, 5);
      await studio(page, id);
      await page.getByTestId('spread-next').click();
      await settled(page);
      await frameEl(page, 'c1').click();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${SHOTS}/zine-stage-context-${w}-${theme}.png` });
      const report = await overlapReport(page, '[data-testid="studio-canvas"]');
      expect(
        report.filter((r) =>
          /spread-(prev|next)|spread-position|Previous pages|Next pages/.test(r),
        ),
      ).toEqual([]);
      // mid-turn
      await page.keyboard.press('Escape');
      await page.getByTestId('spread-next').click();
      await expect(page.getByTestId('page-turn')).toHaveCount(1);
      await page.waitForTimeout(300);
      await page.evaluate(() => document.getAnimations().forEach((an) => an.pause())); // hold the leaf for the picture
      await page.screenshot({ path: `${SHOTS}/zine-stage-turn-${w}-${theme}.png` });
      await page.evaluate(() => document.getAnimations().forEach((an) => an.play()));
      await settled(page);
      // the arrows stay clear of the page and the palette
      const nb = (await page.getByTestId('spread-next').boundingBox())!;
      const pb = (await page.getByTestId('spread-prev').boundingBox())!;
      const tools = (await page.getByTestId('tool-palette').boundingBox())!;
      expect(pb.x).toBeGreaterThanOrEqual(tools.x + tools.width - 1);
      const sp = (await page.locator('.studio-world').boundingBox())!;
      expect(pb.x + pb.width).toBeLessThanOrEqual(sp.x + 2);
      expect(nb.x).toBeGreaterThanOrEqual(sp.x + sp.width - 2);
      expect(nb.x + nb.width).toBeLessThanOrEqual(w);
      expect(errors).toEqual([]);
      await context.close();
    });
  }
}
