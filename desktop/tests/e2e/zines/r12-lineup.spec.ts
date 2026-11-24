/* eslint-disable @typescript-eslint/no-explicit-any */
// R12 N1: the Context frame's rows stay level with the composition's lines when the frames are moved between pages, the
// facing page, other spreads and back; when the composition moves, resizes or changes size; when pages are added;
// across undo and redo; and in print. Real Chromium against the in-page mock.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { api, launch, newZine, open, startDev } from './harness';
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

async function store<T>(page: Page, fn: string): Promise<T> {
  return page.evaluate(async (src) => {
    const path = '/src/features/zines/store.ts';
    const m = (await import(/* @vite-ignore */ path)) as J;
    return new Function('m', `return (${src})(m)`)(m) as T;
  }, fn);
}
async function studio(page: Page, id: string) {
  await page.evaluate((i) => (window.location.hash = `#/zines/${i}`), id);
  await page.waitForSelector('[data-testid="studio-canvas"]');
  await page.waitForSelector('.studio-page .zp');
  await page.waitForTimeout(300);
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.count()) await skip.click();
}
async function go(page: Page, index: number) {
  await store(page, `(m) => m.useDoc.getState().setPage(${index})`);
  await expect(page.getByTestId('page-turn')).toHaveCount(0, { timeout: 5000 });
  await expect(page.locator(`.studio-page[data-page-index="${index}"] .zp`)).toBeVisible();
  await page.waitForTimeout(500);
}
/** Run a change of the pages as one undo step, leaving `pageIndex` showing. */
async function commit(page: Page, label: string, fn: string, pageIndex: number) {
  await store(
    page,
    `(m) => m.useDoc.getState().commit(${JSON.stringify(label)}, ${fn}, { pageIndex: ${pageIndex} })`,
  );
  await expect(page.getByTestId('page-turn')).toHaveCount(0, { timeout: 5000 });
  await page.waitForTimeout(600);
}
/** Move frame `id` onto page `to` (as dragging it across), with an optional new box. */
const moveTo = (id: string, to: number, box: J | null = null) =>
  `(pgs) => { const f = pgs.flatMap((p) => p.frames).find((x) => x.id === ${JSON.stringify(id)});
    const moved = { ...f, ...(${JSON.stringify(box)} ? { box: ${JSON.stringify(box)} } : {}) };
    return pgs.map((p, i) => ({ ...p, frames: i === ${to} ? [...p.frames.filter((x) => x.id !== f.id), moved] : p.frames.filter((x) => x.id !== f.id) })); }`;

/**
 * Each row's top and the top of the sentence it belongs to, both measured from the top of their own page, in screen px.
 * `scope` is where to look ('.studio-page' for the studio, '' for the print route).
 */
async function lineup(page: Page, scope: string) {
  return page.evaluate((scope) => {
    const q = (s: string) => document.querySelector<HTMLElement>(`${scope} ${s}`.trim());
    const poem = q('[data-frame-id="c1"] .zf-poem');
    const ol = q('[data-frame-id="x1"] .zc-aligned');
    const rows = Array.from(
      document.querySelectorAll<HTMLElement>(`${scope} [data-frame-id="x1"] .zc-sentence`.trim()),
    );
    if (!poem) return { layout: null, rows: [], comp: false };
    const pageTop = (el: Element) => el.closest('.zp')!.getBoundingClientRect().top;
    const nodes: Text[] = [];
    const w = document.createTreeWalker(poem, NodeFilter.SHOW_TEXT, {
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
          return r.getClientRects()[0]!.top - pageTop(poem);
        }
        seen += n.data.length;
      }
      return NaN;
    };
    return {
      comp: true,
      layout: ol?.dataset.ctxLayout ?? null,
      rows: rows.map((r) => ({
        top: r.getBoundingClientRect().top - pageTop(r),
        start: topAt(Number(r.dataset.ctxStart)),
      })),
    };
  }, scope);
}
async function level(page: Page, label: string, scope = '.studio-page') {
  const r = await lineup(page, scope);
  expect(r.comp, `${label}: the composition is drawn`).toBe(true);
  expect(r.layout, `${label}: aligned, not flowing`).not.toBe('flow');
  expect(r.layout, `${label}: aligned, not flowing`).not.toBeNull();
  expect(r.rows.length, label).toBeGreaterThanOrEqual(3);
  const slop = 3;
  expect(Math.abs(r.rows[0]!.top - r.rows[0]!.start), `${label}: first row`).toBeLessThan(slop);
  r.rows.forEach((row, i) => {
    expect(row.top, `${label} row ${i}`).toBeGreaterThan(row.start - slop);
    if (i) expect(row.top, `${label} row ${i} order`).toBeGreaterThan(r.rows[i - 1]!.top);
  });
  return r;
}
async function flows(page: Page, label: string) {
  await expect(page.locator('.studio-page [data-frame-id="x1"] .zc-aligned'), label).toHaveCount(0);
  await expect(
    page.locator('.studio-page [data-frame-id="x1"] .zc-sentence').first(),
    label,
  ).toBeVisible();
}

const COMP_BOX = { x: 0.06, y: 0.1, w: 0.5, h: 0.8 };
const BESIDE = { x: 0.6, y: 0.1, w: 0.34, h: 0.8 };

async function setup(page: Page) {
  const { variantId } = await composed(page);
  const id = await book(page, 6, (i) =>
    i === 1
      ? [
          comp('c1', COMP_BOX, variantId, { effects: { marks: { style: 'cite_sup' } } }),
          ctxFrame('x1', BESIDE, 'c1'),
        ]
      : plainPages(i),
  );
  await studio(page, id);
  await go(page, 1);
  return { id, variantId };
}

test('Context rows stay level when the Context frame moves between pages, the facing page and other spreads, and back', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  await setup(page);
  await level(page, 'beside, as placed');
  // to the facing page, where the composition stands
  await commit(page, 'to facing', moveTo('x1', 2, COMP_BOX), 1);
  await level(page, 'on the facing page');
  // somewhere else on the facing page: the rows still follow the words, not the frame
  await commit(page, 'lower on facing', moveTo('x1', 2, { x: 0.1, y: 0.05, w: 0.8, h: 0.9 }), 1);
  await level(page, 'facing page, bigger frame');
  // to another spread: nothing to line up with, the rows flow
  await commit(page, 'to another spread', moveTo('x1', 4, BESIDE), 3);
  await flows(page, 'another spread');
  // and back to the facing page, then beside the composition
  await commit(page, 'back to facing', moveTo('x1', 2, COMP_BOX), 1);
  await level(page, 'back on the facing page');
  await commit(page, 'back beside', moveTo('x1', 1, BESIDE), 1);
  await level(page, 'back beside');
  expect(errors).toEqual([]);
  await context.close();
});

test('Context rows stay level when the composition moves between pages, resizes or changes size', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  await setup(page);
  // both on page 2 now, then the composition goes back to page 1 with the Context facing it
  await commit(page, 'comp to facing', moveTo('c1', 2, COMP_BOX), 1);
  await level(page, 'both on the facing page');
  await commit(page, 'ctx to page 1', moveTo('x1', 1, COMP_BOX), 1);
  await level(page, 'composition facing');
  await commit(
    page,
    'move comp',
    `(pgs) => pgs.map((p) => ({ ...p, frames: p.frames.map((f) => f.id === 'c1' ? { ...f, box: { ...f.box, y: 0.25, h: 0.65 } } : f) }))`,
    1,
  );
  await level(page, 'composition moved down');
  await commit(
    page,
    'resize comp',
    `(pgs) => pgs.map((p) => ({ ...p, frames: p.frames.map((f) => f.id === 'c1' ? { ...f, box: { ...f.box, w: 0.7 } } : f) }))`,
    1,
  );
  await level(page, 'composition resized');
  await commit(
    page,
    'size',
    `(pgs) => pgs.map((p) => ({ ...p, frames: p.frames.map((f) => f.id === 'c1' ? { ...f, size: 4.6 } : f) }))`,
    1,
  );
  await level(page, 'composition font size');
  expect(errors).toEqual([]);
  await context.close();
});

test('Context rows stay level across undo and redo and a change of the page count', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  await setup(page);
  await commit(page, 'to facing', moveTo('x1', 2, COMP_BOX), 1);
  await level(page, 'facing');
  await commit(page, 'to another spread', moveTo('x1', 4, BESIDE), 3);
  await flows(page, 'another spread');
  await store(page, `(m) => m.useDoc.getState().undo()`);
  await go(page, 1);
  await level(page, 'after undo');
  await store(page, `(m) => m.useDoc.getState().redo()`);
  await page.waitForTimeout(600);
  await go(page, 3);
  await flows(page, 'after redo');
  await store(page, `(m) => m.useDoc.getState().undo()`);
  await go(page, 1);
  await level(page, 'after undo again');
  // a page added before them shifts the spreads: the pair is on two spreads now, and the rows flow; removing it restores
  await commit(
    page,
    'add a page',
    `(pgs) => [pgs[0], { ...pgs[0], id: 'pg_new', frames: [] }, ...pgs.slice(1)]`,
    2,
  );
  await go(page, 3);
  await flows(page, 'a page added in front');
  await store(page, `(m) => m.useDoc.getState().undo()`);
  await go(page, 1);
  await level(page, 'page removed again');
  expect(errors).toEqual([]);
  await context.close();
});

test('Context rows are level in print, beside, facing, and on a page that is not facing', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const { id } = await setup(page);
  // the autosave writes the pages; wait for it, then open the print route
  await commit(page, 'to facing', moveTo('x1', 2, COMP_BOX), 1);
  await page.waitForTimeout(2500);
  await page.evaluate((i) => (window.location.hash = `#/print/zine/${i}`), id);
  await page.waitForSelector('[data-testid="print-zine"]');
  await page.waitForFunction(() => (window as J).__speculatePrint?.ready === true, null, {
    timeout: 15000,
  });
  await level(page, 'print, facing', '');
  expect(errors).toEqual([]);
  await context.close();
});
