/* eslint-disable @typescript-eslint/no-explicit-any */
// R8 fixes, measured in a real browser: a Context frame wears the composition's Word style in every view (on screen and
// in the print route), and a blank line between stanzas is exactly one clean break (zine frame, print, Compose sheet).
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

const STYLES = [
  'underline',
  'block',
  'rounded',
  'cite_sup',
  'cite_sub',
  'strike_ghost',
  'riso_overprint',
  'ink_bleed',
  'marginal_tick',
];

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
  size: 3.2,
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
const composition = (id: string, box: J, variant: string, extra: J = {}): J => ({
  ...base(id, 'composition', box, 'Composition'),
  variant_id: variant,
  revision: null,
  page: 0,
  show_marks: true,
  show_title: false,
  replaced_words: false,
  shows: 'composition',
  context_view: 'replaced',
  ...textOpts(extra),
});
const compContext = (id: string, box: J, compId: string, view: string, extra: J = {}): J => ({
  ...base(id, 'comp_context', box, 'Context'),
  composition_id: compId,
  view,
  align: true,
  ...textOpts(extra),
});

async function variantWithMarks(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const j = async (u: string, init?: RequestInit) => (await fetch(u, init)).json();
    const texts = (await j('/v2/texts')).texts as { id: string; title: string }[];
    const t = texts.find((x) => x.title.startsWith('Salt'))!;
    const d = (await j(`/v2/texts/${t.id}`)).text as {
      variants: { id: string; name: string; group_id: string }[];
    };
    const v = d.variants.find((x) => x.name === 'Rain pass')!;
    let done = 0;
    const cur = (await j(`/v2/variants/${v.id}`)).variant;
    type Tok = { char_start: number; char_end: number; is_word: boolean };
    const nWords = (cur.tokens as Tok[]).filter((t) => t.is_word).length;
    for (let k = 0; k < nWords; k++) {
      if (done >= 4) continue;
      const now = (await j(`/v2/variants/${v.id}`)).variant;
      // the words are read again each time: a swapped word of another length moves the ones after it
      const tok = (now.tokens as Tok[]).filter((t) => t.is_word)[k]!;
      const r = await fetch(`/v2/variants/${v.id}/cycle`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          expected_revision: now.revision,
          char_start: tok.char_start,
          char_end: tok.char_end,
          group_id: v.group_id,
          direction: 'next',
        }),
      });
      if (r.ok) done += 1;
      if (done >= 4) break;
    }
    return v.id;
  });
}
async function setPages(page: Page, id: string, frames: J[]) {
  const z = (await api<any>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  const pages = [{ ...z.pages[0], frames: frames.map((f, k) => ({ ...f, z: k })) }];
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
const printRoute = async (page: Page, id: string) => {
  await page.evaluate((i) => (window.location.hash = `#/print/zine/${i}?scale=1`), id);
  await page.waitForSelector('[data-testid="print-zine"] .print-page');
};

/** What a mark looks like, computed: the element and its ::before layer. */
const LOOK_PROPS = [
  'color',
  'backgroundColor',
  'backgroundImage',
  'textDecorationLine',
  'textDecorationStyle',
  'textDecorationColor',
  'borderTopWidth',
  'borderTopStyle',
  'borderTopLeftRadius',
  'boxShadow',
  'textShadow',
  'mixBlendMode',
  'paddingLeft',
  'transform',
] as const;
async function looks(page: Page, root: string, inCtx: boolean) {
  return page.evaluate(
    ({ root, inCtx, props }) => {
      const r = document.querySelector(root)!;
      const sel = inCtx ? '.zc-was .fx-mark' : '.zf-poem .fx-mark';
      const out: Record<string, Record<string, string>> = {};
      for (const m of Array.from(r.querySelectorAll<HTMLElement>(sel))) {
        const i = m.dataset.markIndex!;
        const cs = getComputedStyle(m);
        const b = getComputedStyle(m, '::before');
        const o: Record<string, string> = { cls: Array.from(m.classList).sort().join(' ') };
        for (const p of props) o[p] = (cs as any)[p];
        for (const p of ['backgroundColor', 'mixBlendMode', 'filter', 'zIndex'])
          o['before.' + p] = (b as any)[p];
        out[i] = o;
      }
      return out;
    },
    { root, inCtx, props: [...LOOK_PROPS] },
  );
}

async function checkLinked(page: Page, root: string, style: string, where: string) {
  for (const view of ['replaced', 'sentences']) {
    const ctx = `${root} [data-frame-id="x-${view}"]`;
    const comp = `${root} [data-frame-id="c"]`;
    await expect(page.locator(`${ctx} .zc-was .fx-mark`).first(), `${where} ${view}`).toBeVisible();
    const a = await looks(page, comp, false);
    const b = await looks(page, ctx, true);
    expect(Object.keys(b).length, `${where} ${view}: rows`).toBeGreaterThan(0);
    for (const [i, row] of Object.entries(b)) {
      expect(a[i], `${where} ${view}: mark ${i} is in the composition`).toBeDefined();
      expect(row.cls, `${where} ${view} ${i}`).toContain(`fx-mark--${style}`);
      // the same look, property by property (the line-height of a lifted word is its own)
      for (const k of Object.keys(row))
        expect(row[k], `${where} ${view} mark ${i} ${k}`).toBe(a[i]![k]);
    }
    // no second number, no second copy of the original word, no margin tick
    const extra = await page
      .locator(
        `${ctx} .zc-row .fx-cite, ${ctx} .zc-row .fx-margin, ${ctx} .zc-row .fx-ghost, ${ctx} .zc-row .fx-tick`,
      )
      .count();
    expect(extra, `${where} ${view}: nothing duplicated`).toBe(0);
    // rows do not overlap each other
    const boxes = await page.locator(`${ctx} .zc-row`).evaluateAll((els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect();
        return { t: r.top, b: r.bottom, l: r.left, r: r.right };
      }),
    );
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const p = boxes[i]!;
        const q = boxes[j]!;
        const overlap =
          Math.min(p.b, q.b) - Math.max(p.t, q.t) > 1 &&
          Math.min(p.r, q.r) - Math.max(p.l, q.l) > 1;
        expect(overlap, `${where} ${view}: rows ${i} and ${j} overlap`).toBe(false);
      }
  }
}

/** Sentence rows stand level with their sentences (offsets counted over the paragraphs, a newline each). */
async function rowsLevel(page: Page, root: string, where: string) {
  const r = await page.evaluate((root) => {
    const r = document.querySelector(root)!;
    const poem = r.querySelector('[data-frame-id="c"] .zf-poem')!;
    const paras = Array.from(poem.querySelectorAll('.fx-para'));
    const visible = (n: Text) => !n.parentElement!.closest('[aria-hidden="true"]');
    const topAt = (offset: number) => {
      let seen = 0;
      for (const p of paras) {
        const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
          if (!visible(n)) continue;
          if (offset < seen + n.data.length) {
            const rg = document.createRange();
            rg.setStart(n, offset - seen);
            rg.setEnd(n, offset - seen + 1);
            return rg.getBoundingClientRect().top;
          }
          seen += n.data.length;
        }
        seen += 1; // the line break
      }
      return null;
    };
    return Array.from(
      r.querySelectorAll<HTMLElement>('[data-frame-id="x-sentences"] .zc-sentence--placed'),
    ).map((li) => ({
      row: li.getBoundingClientRect().top,
      sentence: topAt(Number(li.dataset.ctxStart)),
    }));
  }, root);
  expect(r.length, where).toBeGreaterThan(0);
  for (const x of r) {
    expect(x.sentence, where).not.toBeNull();
    // a row is level with its sentence's line (it may sit a hair lower to clear the row above)
    expect(
      Math.abs(x.row - x.sentence!),
      `${where}: row ${x.row} sentence ${x.sentence}`,
    ).toBeLessThan(26);
  }
}

test('every Word style reaches the Replaced words and Sentences views of a linked Context frame, on screen and in print', async () => {
  test.setTimeout(240_000);
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const vid = await variantWithMarks(page);
  for (const style of STYLES) {
    const id = await newZine(page, { title: `Style ${style}` });
    await setPages(page, id, [
      composition('c', { x: 0.04, y: 0.04, w: 0.44, h: 0.5 }, vid, {
        block: { effects: { marks: { style } } },
      }),
      compContext('x-replaced', { x: 0.04, y: 0.58, w: 0.92, h: 0.38 }, 'c', 'replaced'),
      compContext('x-sentences', { x: 0.52, y: 0.04, w: 0.44, h: 0.5 }, 'c', 'sentences'),
    ]);
    await studio(page, id);
    await checkLinked(page, '.studio-page.is-active', style, `studio ${style}`);
    await rowsLevel(page, '.studio-page.is-active', `studio ${style}`);
    await printRoute(page, id);
    await checkLinked(page, '.print-page', style, `print ${style}`);
    await rowsLevel(page, '.print-page', `print ${style}`);
  }
  expect(errors).toEqual([]);
  await context.close();
});

test('changing the Word style in the studio changes the linked Context rows and keeps them level', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const vid = await variantWithMarks(page);
  const id = await newZine(page, { title: 'Live style' });
  await setPages(page, id, [
    composition('c', { x: 0.04, y: 0.04, w: 0.44, h: 0.5 }, vid),
    compContext('x-replaced', { x: 0.04, y: 0.58, w: 0.92, h: 0.38 }, 'c', 'replaced'),
    compContext('x-sentences', { x: 0.52, y: 0.04, w: 0.44, h: 0.5 }, 'c', 'sentences'),
  ]);
  await studio(page, id);
  const row = (v: string) =>
    page.locator(`.studio-page.is-active [data-frame-id="x-${v}"] .zc-was .fx-mark`).first();
  await expect(row('replaced')).toHaveClass(/fx-mark--underline/);
  const b = (await page.locator('.studio-page.is-active [data-frame-id="c"]').boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await page.waitForSelector('[data-testid="context-toolbar"]');
  await page.getByRole('button', { name: /^Effects: / }).click();
  await page.locator('[data-preset="riso"]').click();
  await page
    .getByRole('dialog', { name: 'Effects' })
    .getByRole('button', { name: 'Close' })
    .click();
  await expect(row('replaced')).not.toHaveClass(/fx-mark--underline/);
  await expect(row('sentences')).not.toHaveClass(/fx-mark--underline/);
  const cls = await row('replaced').getAttribute('class');
  expect(
    await page
      .locator('.studio-page.is-active [data-frame-id="c"] .fx-mark')
      .first()
      .getAttribute('class'),
  ).toBe(cls);
  await rowsLevel(page, '.studio-page.is-active', 'after the change');
  expect(errors).toEqual([]);
  await context.close();
});

test('a Context frame on a page with no composition draws ink bleed (its filters come with it)', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const vid = await variantWithMarks(page);
  const id = await newZine(page, { title: 'Filters' });
  const z = (await api<any>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  const pages = [0, 1].map((i) => ({
    ...(z.pages[i] ?? { ...z.pages[0], id: 'pg1' }),
    frames:
      i === 0
        ? [
            composition('c', { x: 0.04, y: 0.04, w: 0.9, h: 0.5 }, vid, {
              block: { effects: { marks: { style: 'ink_bleed', bleed: 0.8 } } },
            }),
          ]
        : [compContext('x', { x: 0.04, y: 0.04, w: 0.9, h: 0.5 }, 'c', 'replaced')],
  }));
  expect(
    (await api(page, 'PATCH', `/v2/zines/${id}`, { expected_revision: z.revision, pages })).status,
  ).toBe(200);
  await page.evaluate((i) => (window.location.hash = `#/print/zine/${i}?scale=1`), id);
  await page.waitForSelector('[data-print-page="2"] .zc-was .fx-mark--ink_bleed');
  const filt = await page.evaluate(() => {
    const m = document.querySelector('[data-print-page="2"] .zc-was .fx-mark--ink_bleed')!;
    const f = getComputedStyle(m, '::before').filter;
    const id = /#(fx-bleed-\d)/.exec(f)?.[1];
    return {
      f,
      has: id ? !!document.getElementById(id) : false,
      inFrame: !!m.closest('.zf')!.querySelector('filter'),
    };
  });
  expect(filt.f).toContain('url(');
  expect(filt.has).toBe(true);
  expect(filt.inFrame, 'the frame carries its own filters').toBe(true);
  expect(errors).toEqual([]);
  await context.close();
});

// ------------------------------------------------------------------------------------------------------ stanzas

const POEM = ['one', 'two', '', 'three', 'four', '   ', '', 'five'];

async function poemVariant(page: Page): Promise<{ textId: string; variantId: string }> {
  return page.evaluate(async (text) => {
    const j = async (u: string, init?: RequestInit) =>
      (
        await fetch(u, {
          headers: { 'content-type': 'application/json' },
          ...init,
        })
      ).json();
    const t = (
      await j('/v2/texts', {
        method: 'POST',
        body: JSON.stringify({ title: 'Stanza poem', text, detect_pages: false }),
      })
    ).text;
    const v = (
      await j(`/v2/texts/${t.id}/variants`, {
        method: 'POST',
        body: JSON.stringify({ name: 'Plain' }),
      })
    ).variant;
    return { textId: t.id as string, variantId: v.id as string };
  }, POEM.join('\n'));
}

/** Offsets of each paragraph: the stanza gaps by measurement, in layout px (a page zoom does not enter). */
async function paras(page: Page, sel: string) {
  return page.evaluate((sel) => {
    const els = Array.from(document.querySelectorAll<HTMLElement>(sel));
    return els.map((e) => {
      const cs = getComputedStyle(e);
      return {
        text: e.textContent ?? '',
        top: e.offsetTop,
        h: e.offsetHeight,
        lh: parseFloat(cs.lineHeight),
        fs: parseFloat(cs.fontSize),
        mb: parseFloat(cs.marginBottom),
        blank: e.classList.contains('fx-para--blank') || e.classList.contains('cmp-para--blank'),
      };
    });
  }, sel);
}

/** offsetTop and offsetHeight are whole pixels: within a pixel and a half. */
function near(actual: number, expected: number, msg: string) {
  expect(Math.abs(actual - expected), `${msg}: ${actual} vs ${expected}`).toBeLessThan(1.5);
}

function checkStanzas(p: Awaited<ReturnType<typeof paras>>, spacing: number, where: string) {
  expect(
    p.map((x) => x.text.trim()),
    where,
  ).toEqual(POEM.map((x) => x.trim()));
  expect(
    p.map((x) => x.blank),
    `${where}: blank lines`,
  ).toEqual(POEM.map((x) => x.trim() === ''));
  const L = p[1]!.lh;
  const g = spacing * p[1]!.fs;
  expect(L, where).toBeGreaterThan(5);
  // line to line: the next line follows after the line and its gap
  near(p[1]!.top - p[0]!.top, L + g, `${where}: two lines of one stanza`);
  // a stanza break is the previous line's gap plus one line height
  near(p[3]!.top - p[1]!.top, L + g + L, `${where}: one blank line`);
  // a whitespace-only line and an empty line: one line height each
  near(p[7]!.top - p[4]!.top, L + g + 2 * L, `${where}: two blank lines`);
  for (const i of [2, 5, 6]) near(p[i]!.h, L, `${where}: blank line ${i} is one line`);
  for (const i of [2, 5, 6]) expect(p[i]!.mb, `${where}: no spacing of its own`).toBe(0);
}

test('a blank line is one clean break in a zine frame and in print, at paragraph spacing 0 and above', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const { variantId } = await poemVariant(page);
  for (const spacing of [0, 0.8, 1.6]) {
    const id = await newZine(page, { title: `Stanzas ${spacing}` });
    await setPages(page, id, [
      composition('c', { x: 0.06, y: 0.04, w: 0.88, h: 0.9 }, variantId, {
        block: { effects: { text: { paragraphSpacing: spacing } } },
      }),
    ]);
    await studio(page, id);
    await page.waitForSelector('.studio-page.is-active .zf-poem .fx-para');
    checkStanzas(
      await paras(page, '.studio-page.is-active [data-frame-id="c"] .zf-poem .fx-para'),
      spacing,
      `frame @${spacing}`,
    );
    await printRoute(page, id);
    await page.waitForSelector('.print-page .zf-poem .fx-para');
    checkStanzas(
      await paras(page, '.print-page [data-frame-id="c"] .zf-poem .fx-para'),
      spacing,
      `print @${spacing}`,
    );
  }
  expect(errors).toEqual([]);
  await context.close();
});

test('a blank line is one clean break on the Compose sheet (edit and swap), also while typing', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const P = '[data-testid="compose-sheet"] .ProseMirror p';
  for (const spacing of [0, 1.2]) {
    const { textId, variantId } = await poemVariant(page);
    await page.evaluate(
      async ([vid, s]) => {
        const v = (await (await fetch(`/v2/variants/${vid}`)).json()).variant;
        await fetch(`/v2/variants/${vid}/format`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            expected_revision: v.revision,
            block: { effects: { text: { paragraphSpacing: s } } },
          }),
        });
      },
      [variantId, spacing] as const,
    );
    await page.evaluate(() => (window.location.hash = '#/texts'));
    await page.waitForTimeout(300);
    await page.evaluate(
      ([t, v]) => (window.location.hash = `#/compose/${t}?variant=${v}`),
      [textId, variantId],
    );
    await page.waitForSelector(P);
    await expect(page.locator(P)).toHaveCount(POEM.length);
    for (const mode of ['Swap words', 'Edit text']) {
      await page.getByRole('radio', { name: mode }).click();
      await page.waitForTimeout(150);
      checkStanzas(await paras(page, P), spacing, `compose ${mode} @${spacing}`);
    }
    // typing into a blank line makes it a line; clearing it makes it blank again (the class follows the text)
    const blank = page.locator(P).nth(2);
    await blank.click();
    await page.keyboard.type('x');
    await expect(blank).not.toHaveClass(/cmp-para--blank/);
    await page.keyboard.press('Backspace');
    await expect(blank).toHaveClass(/cmp-para--blank/);
    checkStanzas(await paras(page, P), spacing, `compose after typing @${spacing}`);
  }
  expect(errors).toEqual([]);
  await context.close();
});
