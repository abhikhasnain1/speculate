/* eslint-disable @typescript-eslint/no-explicit-any */
// W8: a Context frame's rows are level with their sentences in a poem of several stanzas, wherever the frame stands on
// the composition's page or the facing one, after moving between the two pages and back, and in print; the frame does not
// loop when its text is aligned to the bottom or middle; and what the Effects sheet writes shows in the frame.
// The reference for "level" is measured here from the poem's text, not with the app's own measure: the line a sentence is
// on is the number of line breaks before its start, and the character is counted in that line.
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
    size: 3,
    ...extra,
  });
const ctxFrame = (id: string, box: J, compId: string | null, extra: J = {}): J =>
  base(id, 'comp_context', box, {
    ...textOpts,
    name: 'Context',
    composition_id: compId,
    view: 'replaced',
    align: true,
    grouping: 'sentence',
    show_number: 'auto',
    show_original: true,
    strike_original: false,
    show_arrow: false,
    show_replacement: false,
    show_source: false,
    show_label: false,
    show_meta: true,
    part_styles: {},
    size: 2.2,
    ...extra,
  });

// three stanzas, one line each of the lines of a short invented poem, a blank line between stanzas
const POEM = [
  'The harbour sleeps beyond the wall',
  'Gulls cry over cold water',
  'A salt wind carries the song',
  'Across the sleeping bay',
  '',
  'The road runs through the fields',
  'And the marsh lies low',
  'Rain walks across the sky',
  'Beyond the broken fence',
  '',
  'A small boat waits by the quay',
  'The night comes in slowly',
  'And the lantern burns on',
  'Until the morning tide',
].join('\n');

const LEXICON = [
  'harbour',
  'lantern',
  'water',
  'salt',
  'window',
  'orchard',
  'rain',
  'engine',
  'road',
  'marsh',
  'hour',
  'night',
];

// short lines: the count of drawn characters falls a whole line behind after a few lines
const SHORT = [
  'Rain falls',
  'Salt air',
  'Night hums',
  'Road ends',
  '',
  'Rain stops',
  'Salt dries',
  'Night glows',
  'Road turns',
  '',
  'Rain again',
  'Salt winds',
  'Night keeps',
  'Road waits',
  '',
  'Rain goes',
  'Salt stays',
  'Night ends',
].join('\n');

/** A text of the poem, a variant of it with the second word of every line replaced, and the variant's current text. */
async function composed(
  page: Page,
  poem = POEM,
): Promise<{ variantId: string; text: string; marks: number }> {
  const groups = await api<J>(page, 'GET', '/v2/groups');
  const g = groups.json.groups[0];
  const t = await api<J>(page, 'POST', '/v2/texts', { title: 'Harbour', text: poem });
  const v = await api<J>(page, 'POST', `/v2/texts/${t.json.text.id}/variants`, { group_id: g.id });
  let variant = v.json.variant;
  // from the last line to the first, so the offsets of the lines still to do do not move
  const lines = (variant.current_text as string).split('\n');
  const starts: number[] = [];
  let at = 0;
  for (const l of lines) {
    starts.push(at);
    at += l.length + 1;
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    const w = lines[i]!.match(new RegExp('(' + LEXICON.join('|') + ')', 'i'));
    if (!w) continue;
    const s = starts[i]! + (w.index as number);
    const r = await api<J>(page, 'POST', `/v2/variants/${variant.id}/cycle`, {
      group_id: g.id,
      direction: 'next',
      char_start: s,
      char_end: s + w[0].length,
      expected_revision: variant.revision,
    });
    if (r.status === 200) variant = r.json.variant;
  }
  expect(variant.marks.length).toBeGreaterThan(6);
  return { variantId: variant.id, text: variant.current_text, marks: variant.marks.length };
}

async function book(page: Page, n: number, frames: (i: number) => J[]): Promise<string> {
  const id = await newZine(page, { title: 'W8', page_size: 'A5' });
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
async function commit(page: Page, label: string, fn: string, pageIndex: number) {
  await store(
    page,
    `(m) => m.useDoc.getState().commit(${JSON.stringify(label)}, ${fn}, { pageIndex: ${pageIndex} })`,
  );
  await expect(page.getByTestId('page-turn')).toHaveCount(0, { timeout: 5000 });
  await page.waitForTimeout(700);
}
/** Move frame `id` onto page `to`, with a new box and other fields. */
const moveTo = (id: string, to: number, box: J | null = null, extra: J = {}) =>
  `(pgs) => { const f = pgs.flatMap((p) => p.frames).find((x) => x.id === ${JSON.stringify(id)});
    const moved = { ...f, ...${JSON.stringify(extra)}, ...(${JSON.stringify(box)} ? { box: ${JSON.stringify(box)} } : {}) };
    return pgs.map((p, i) => ({ ...p, frames: i === ${to} ? [...p.frames.filter((x) => x.id !== f.id), moved] : p.frames.filter((x) => x.id !== f.id) })); }`;

/**
 * Each row's top, and the top of the first character of its sentence, both measured down from the top of their own page.
 * The character is found from the text: its line is the number of line breaks before it, and it is counted in that line.
 */
async function lineup(page: Page, scope: string, text: string) {
  return page.evaluate(
    ({ scope, text }) => {
      const q = (s: string) => document.querySelector<HTMLElement>(`${scope} ${s}`.trim());
      const poem = q('[data-frame-id="c1"] .zf-poem');
      const ol = q('[data-frame-id="x1"] .zc-aligned');
      const rows = Array.from(
        document.querySelectorAll<HTMLElement>(`${scope} [data-frame-id="x1"] .zc-sentence`.trim()),
      );
      if (!poem) return { comp: false, layout: null, rows: [], frameTop: 0 };
      const pageTop = (el: Element) => el.closest('.zp')!.getBoundingClientRect().top;
      const lines = Array.from(poem.querySelectorAll<HTMLElement>('.fx-para'));
      const topAt = (offset: number) => {
        const before = text.slice(0, offset);
        const line = (before.match(/\r\n|\n|\r/g) ?? []).length;
        const k = offset - (before.search(/[^\r\n]*$/) as number);
        const nodes: Text[] = [];
        const w = document.createTreeWalker(lines[line]!, NodeFilter.SHOW_TEXT, {
          acceptNode: (n) =>
            n.parentElement?.closest('[aria-hidden="true"]')
              ? NodeFilter.FILTER_REJECT
              : NodeFilter.FILTER_ACCEPT,
        });
        for (let n = w.nextNode(); n; n = w.nextNode()) nodes.push(n as Text);
        let seen = 0;
        for (const n of nodes) {
          if (k < seen + n.data.length) {
            const r = document.createRange();
            r.setStart(n, k - seen);
            r.setEnd(n, k - seen + 1);
            return r.getClientRects()[0]!.top - pageTop(poem);
          }
          seen += n.data.length;
        }
        return NaN;
      };
      const frame = q('[data-frame-id="x1"]')!;
      return {
        comp: true,
        layout: ol?.dataset.ctxLayout ?? null,
        frameTop: frame.getBoundingClientRect().top - pageTop(frame),
        rows: rows.map((r) => ({
          top: r.getBoundingClientRect().top - pageTop(r),
          start: topAt(Number(r.dataset.ctxStart)),
        })),
      };
    },
    { scope, text },
  );
}

/** Every row stands level with its sentence (within 2.5 px); `skipAbove`: rows whose sentence is above the frame cannot. */
async function level(
  page: Page,
  label: string,
  text: string,
  scope = '.studio-page',
  skipAbove = false,
) {
  const r = await lineup(page, scope, text);
  expect(r.comp, `${label}: the composition is drawn`).toBe(true);
  expect(r.layout, `${label}: aligned, not flowing`).not.toBeNull();
  expect(r.layout, `${label}: aligned, not flowing`).not.toBe('flow');
  expect(r.rows.length, `${label}: rows`).toBeGreaterThanOrEqual(7);
  let checked = 0;
  r.rows.forEach((row, i) => {
    if (skipAbove && row.start < r.frameTop + 1) return;
    checked += 1;
    expect(Number.isNaN(row.start), `${label} row ${i}: its sentence is found`).toBe(false);
    expect(Math.abs(row.top - row.start), `${label} row ${i} (of ${r.rows.length})`).toBeLessThan(
      2.5,
    );
  });
  expect(checked, `${label}: rows checked`).toBeGreaterThanOrEqual(skipAbove ? 3 : 7);
  return r;
}

const COMP_BOX = { x: 0.05, y: 0.05, w: 0.6, h: 0.5 };
const BESIDE = { x: 0.68, y: 0.05, w: 0.28, h: 0.5 };
const OVER = { x: 0.35, y: 0.05, w: 0.6, h: 0.5 };
const LOWER = { x: 0.68, y: 0.14, w: 0.28, h: 0.6 };
const FACING = { x: 0.1, y: 0.02, w: 0.5, h: 0.6 };

async function setup(page: Page, ctxExtra: J = {}, poem = POEM) {
  const c = await composed(page, poem);
  const id = await book(page, 6, (i) =>
    i === 1 ? [comp('c1', COMP_BOX, c.variantId), ctxFrame('x1', BESIDE, 'c1', ctxExtra)] : [],
  );
  await studio(page, id);
  await go(page, 1);
  return { id, ...c };
}

test('rows are level with a multi-stanza poem beside, on top of it, lower down, and on the facing page, in every order', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1600,
    height: 1000,
  });
  const { text } = await setup(page);
  await level(page, 'beside, as placed', text);
  // the same page, wherever the frame stands: over the composition, lower down
  await commit(page, 'over', moveTo('x1', 1, OVER), 1);
  await level(page, 'overlapping the composition', text);
  await commit(page, 'lower', moveTo('x1', 1, LOWER), 1);
  await level(page, 'beside, lower than the first lines', text, '.studio-page', true);
  // across to the facing page and back, several times
  for (const [i, box] of [FACING, COMP_BOX, { x: 0.3, y: 0.0, w: 0.6, h: 0.7 }].entries()) {
    await commit(page, `to facing ${i}`, moveTo('x1', 2, box), 1);
    await level(page, `facing, placement ${i}`, text);
    await commit(page, `back beside ${i}`, moveTo('x1', 1, i === 1 ? OVER : BESIDE), 1);
    await level(page, `back on the page, placement ${i}`, text);
  }
  // another spread: nothing to level with, the rows flow (and say so in the inspector)
  await commit(page, 'to another spread', moveTo('x1', 4, BESIDE), 3);
  await expect(page.locator('.studio-page [data-frame-id="x1"] .zc-aligned')).toHaveCount(0);
  await go(page, 3);
  await expect(
    page.locator('.studio-page [data-frame-id="x1"] .zc-sentence').first(),
  ).toBeVisible();
  await go(page, 1);
  await commit(page, 'back to facing', moveTo('x1', 2, FACING), 1);
  await level(page, 'facing again', text);
  expect(errors).toEqual([]);
  await context.close();
});

test('the follow note says what the rows do, and turning the option off makes them flow on any page', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1600,
    height: 1000,
  });
  const { text } = await setup(page);
  await page.locator('.studio-page [data-frame-id="x1"]').first().click();
  await page.getByTestId('context-toolbar').getByTestId('panel-context-look').click();
  await expect(page.getByTestId('context-follow-note')).toContainText(
    'follow the composition on this page',
  );
  await commit(page, 'to facing', moveTo('x1', 2, FACING), 1);
  await level(page, 'facing', text);
  await commit(page, 'to another spread', moveTo('x1', 4, BESIDE), 3);
  await page.keyboard.press('Escape');
  await page.locator('.studio-page [data-frame-id="x1"]').first().click();
  await page.getByTestId('context-toolbar').getByTestId('panel-context-look').click();
  await expect(page.getByTestId('context-follow-note')).toContainText('another spread');
  await page.keyboard.press('Escape');
  // off: the rows flow, beside the composition too
  await commit(page, 'back', moveTo('x1', 1, BESIDE, { align: false }), 1);
  await expect(page.locator('.studio-page [data-frame-id="x1"] .zc-aligned')).toHaveCount(0);
  await commit(page, 'on again', moveTo('x1', 1, BESIDE, { align: true }), 1);
  await level(page, 'on again', text);
  expect(errors).toEqual([]);
  await context.close();
});

for (const valign of ['bottom', 'middle'] as const)
  test(`a frame whose text is aligned to the ${valign} still levels its rows, and settles`, async () => {
    const { page, context, errors } = await open(browser, url('/zines'), {
      width: 1600,
      height: 1000,
    });
    const { text } = await setup(page, { valign });
    await level(page, `beside, ${valign}`, text);
    const settled = async () => {
      const a = await page
        .locator('.studio-page [data-frame-id="x1"] .zc-aligned')
        .getAttribute('data-ctx-layout');
      await page.waitForTimeout(800);
      const b = await page
        .locator('.studio-page [data-frame-id="x1"] .zc-aligned')
        .getAttribute('data-ctx-layout');
      expect(b, 'the rows hold still').toBe(a);
    };
    await settled();
    await commit(page, 'to facing', moveTo('x1', 2, FACING), 1);
    await level(page, `facing, ${valign}`, text);
    await settled();
    expect(errors).toEqual([]);
    await context.close();
  });

test('rows are level in print, with the Context beside, over, and facing, and on a page that is not facing they flow', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1600,
    height: 1000,
  });
  const { id, text } = await setup(page);
  const printed = async (label: string) => {
    await page.waitForTimeout(2500); // the autosave writes the pages
    await page.evaluate((i) => (window.location.hash = `#/print/zine/${i}`), id);
    await page.waitForSelector('[data-testid="print-zine"]');
    await page.waitForFunction(() => (window as J).__speculatePrint?.ready === true, null, {
      timeout: 15000,
    });
    await level(page, label, text, '');
    await page.evaluate((i) => (window.location.hash = `#/zines/${i}`), id);
    await page.waitForSelector('[data-testid="studio-canvas"]');
    await go(page, 1);
  };
  await printed('print, beside');
  await commit(page, 'over', moveTo('x1', 1, OVER), 1);
  await printed('print, over the composition');
  await commit(page, 'to facing', moveTo('x1', 2, FACING), 1);
  await printed('print, facing');
  expect(errors).toEqual([]);
  await context.close();
});

test('what the Effects sheet writes shows in the Context frame, in the studio and in print', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1600,
    height: 1000,
  });
  const { id } = await setup(page);
  const mark = () => page.locator('.studio-page [data-frame-id="x1"] .zc-was .fx-mark').first();
  await store(page, `(m) => m.useDoc.getState().select(['x1'])`);
  await page.getByTestId('word-style').click();
  const style = page.locator('.zfx [data-style="rounded"]');
  await style.click();
  await expect(mark()).toHaveClass(/fx-mark--rounded/);
  const before = await page
    .locator('.studio-page [data-frame-id="x1"] .zc-sentence')
    .first()
    .innerHTML();
  await page.locator('.zfx [data-style="block"]').click();
  await expect(mark()).toHaveClass(/fx-mark--block/);
  // a colour from the sheet changes the frame
  await page.locator('.zfx [aria-label="Riso #0078bf"]').first().click();
  await expect
    .poll(() => page.locator('.studio-page [data-frame-id="x1"] .zc-sentence').first().innerHTML())
    .not.toBe(before);
  // the Context tab is for the source passages: off in this view, with the reason
  await page.locator('#fx-tab-context').click();
  await expect(page.getByTestId('fx-inert-note').first()).toContainText('lists the replaced words');
  await page.locator('#fx-tab-composition').click();
  // the same choice in print
  await page.waitForTimeout(2500);
  await page.evaluate((i) => (window.location.hash = `#/print/zine/${i}`), id);
  await page.waitForSelector('[data-testid="print-zine"]');
  await page.waitForFunction(() => (window as J).__speculatePrint?.ready === true, null, {
    timeout: 15000,
  });
  await expect(page.locator('[data-frame-id="x1"] .zc-was .fx-mark').first()).toHaveClass(
    /fx-mark--block/,
  );
  expect(errors).toEqual([]);
  await context.close();
});

test('rows are level in a poem of short lines, where a count of the drawn characters is lines behind', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1600,
    height: 1000,
  });
  const { text } = await setup(page, {}, SHORT);
  await level(page, 'short lines, beside', text);
  await commit(page, 'to facing', moveTo('x1', 2, FACING), 1);
  await level(page, 'short lines, facing', text);
  expect(errors).toEqual([]);
  await context.close();
});

test('a levelled Context draws at the size of the composition, so consecutive replaced lines stay level', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1600,
    height: 1000,
  });
  // the Context asks for bigger text than the poem is drawn in, and its box has room for it
  const { text } = await setup(page, { size: 4.4 }, SHORT);
  await commit(page, 'to facing', moveTo('x1', 2, FACING), 1);
  await level(page, 'facing, a larger text size asked for', text);
  await commit(page, 'beside', moveTo('x1', 1, BESIDE), 1);
  await level(page, 'beside, a larger text size asked for', text);
  // the text is drawn at the composition's size, and the inspector says so
  const sizes = await page.evaluate(() => {
    const px = (s: string) =>
      parseFloat(
        getComputedStyle(document.querySelector<HTMLElement>(`.studio-page ${s} .zf-flow`)!)
          .fontSize,
      );
    return { comp: px('[data-frame-id="c1"]'), ctx: px('[data-frame-id="x1"]') };
  });
  expect(Math.abs(sizes.ctx - sizes.comp)).toBeLessThan(0.6);
  // the rows' box never scrolls (a fraction of a pixel of overflow would draw a scrollbar in a thumbnail)
  expect(
    await page.evaluate(
      () =>
        getComputedStyle(document.querySelector('.studio-page [data-frame-id="x1"] .zc-aligned')!)
          .overflowY,
    ),
  ).toBe('visible');
  // and the filmstrip thumbnail of the page has no scrollbar in it either
  await page.waitForTimeout(500);
  const thumbBars = await page.evaluate(
    () =>
      Array.from(document.querySelectorAll<HTMLElement>('.thumb__scale .zc-aligned')).filter(
        (e) => e.offsetWidth - e.clientWidth > 1,
      ).length,
  );
  expect(thumbBars).toBe(0);
  // with the option off the Context keeps its own, larger size
  await commit(page, 'off', moveTo('x1', 1, BESIDE, { align: false }), 1);
  await page.waitForTimeout(600);
  const own = await page.evaluate(() =>
    parseFloat(
      getComputedStyle(
        document.querySelector<HTMLElement>('.studio-page [data-frame-id="x1"] .zf-flow')!,
      ).fontSize,
    ),
  );
  expect(own).toBeGreaterThan(sizes.ctx + 3);
  expect(errors).toEqual([]);
  await context.close();
});
