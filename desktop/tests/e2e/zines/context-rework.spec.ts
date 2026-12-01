/* eslint-disable @typescript-eslint/no-explicit-any */
// R9 B2: the Context rework, in a real browser. The "Composition and context" layout makes a linked pair; each replaced
// word wears its composition word's effect; groupings, part switches and part styles; rows level with their words on
// the same page and across a spread; a Context starts in the composition's text style; clear menus. Also saves the
// screens (light and night, 1440, 1100 and 960 wide) and runs the overlap report on them.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { api, launch, newZine, open, overlapReport, startDev, SHOTS } from './harness';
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
      if (done >= 6) continue;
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
      if (done >= 6) break;
    }
    return v.id;
  });
}

/** The frames of the "context" layout, as the engine hands them out, with the composition chosen. */
async function contextLayout(page: Page, variantId: string, over: J = {}): Promise<J[]> {
  const r = await api<any>(page, 'GET', '/v2/zines/layouts?width_mm=105&height_mm=148');
  const l = r.json.layouts.find((x: J) => x.id === 'context');
  return l.frames.map((f: J) =>
    f.type === 'composition' ? { ...f, variant_id: variantId, revision: null, ...over } : f,
  );
}
async function setPages(page: Page, id: string, byPage: Record<number, J[]>) {
  const z = (await api<any>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  const count = Math.max(z.pages.length, ...Object.keys(byPage).map((k) => Number(k) + 1));
  const pages = Array.from({ length: count }, (_, i) => {
    const p = z.pages[i] ?? { ...z.pages[0], id: `pg_extra_${i}`, frames: [] };
    return { ...p, frames: (byPage[i] ?? p.frames).map((f: J, k: number) => ({ ...f, z: k })) };
  });
  const r = await api<any>(page, 'PATCH', `/v2/zines/${id}`, {
    expected_revision: z.revision,
    pages,
  });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
}
async function studio(page: Page, id: string, pageIndex = 0) {
  await page.evaluate((i) => (window.location.hash = `#/zines/${i}`), id);
  await page.waitForSelector('[data-testid="studio-canvas"]');
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.count()) await skip.click();
  if (pageIndex > 0)
    for (let i = 0; i < Math.ceil(pageIndex / 2); i++) {
      await page.getByTestId('spread-next').click();
      await page.waitForTimeout(500);
    }
  await page.waitForSelector('.studio-page.is-active .zp');
  await page.waitForTimeout(500);
}
const frame = (page: Page, id: string) =>
  page.locator(`.studio-page [data-frame-id="${id}"]`).first();

/** Each row's top against the top of the first character of its words in the composition. */
async function rowsLevel(page: Page, compId: string, ctxId: string, label: string) {
  const r = await page.evaluate(
    ([compId, ctxId]) => {
      const poem = document.querySelector(`.studio-page [data-frame-id="${compId}"] .zf-poem`)!;
      const visible = (n: Text) => !n.parentElement!.closest('[aria-hidden="true"]');
      const topAt = (offset: number) => {
        let seen = 0;
        for (const p of Array.from(poem.querySelectorAll('.fx-para'))) {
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
          seen += 1;
        }
        return null;
      };
      return Array.from(
        document.querySelectorAll<HTMLElement>(
          `.studio-page [data-frame-id="${ctxId}"] .zc-sentence--placed`,
        ),
      ).map((li) => ({
        row: li.getBoundingClientRect().top,
        word: topAt(Number(li.dataset.ctxStart)),
      }));
    },
    [compId, ctxId],
  );
  expect(r.length, label).toBeGreaterThan(0);
  for (const x of r) {
    expect(x.word, label).not.toBeNull();
    expect(Math.abs(x.row - x.word!), `${label}: row ${x.row} word ${x.word}`).toBeLessThan(26);
  }
}

test('the Composition and context layout makes a linked pair, level with the words, wearing the composition effect', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const vid = await variantWithMarks(page);
  const id = await newZine(page, { title: 'Layout' });
  const frames = await contextLayout(page, vid, {
    block: { effects: { marks: { style: 'rounded' } } },
  });
  expect(frames.map((f) => f.type)).toEqual(['composition', 'comp_context']);
  await setPages(page, id, { 0: frames });
  await studio(page, id);
  const [comp, ctx] = frames as [J, J];
  await expect(frame(page, ctx.id).locator('.zc-was .fx-mark').first()).toBeVisible();
  // by default: only the replaced words; no number, arrow, new word or source
  expect(
    await frame(page, ctx.id).locator('.zc-n, .zc-arrow, .zc-now, .zc-src, .zc-label').count(),
  ).toBe(0);
  for (const cls of await frame(page, ctx.id)
    .locator('.zc-was .fx-mark')
    .evaluateAll((els) => els.map((e) => e.className)))
    expect(cls).toContain('fx-mark--rounded');
  await rowsLevel(page, comp.id, ctx.id, 'layout');
  // the first row maps to the first replaced word of the composition
  const firstCtx = await frame(page, ctx.id)
    .locator('.zc-was .fx-mark')
    .first()
    .getAttribute('data-mark-index');
  const firstComp = await frame(page, comp.id)
    .locator('.zf-poem .fx-mark')
    .first()
    .getAttribute('data-mark-index');
  expect(firstCtx).toBe(firstComp);
  expect(errors).toEqual([]);
  await context.close();
});

test('the layout menu offers it by name and the Context keeps its link when applied to a page', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const id = await newZine(page, { title: 'Pick layout' });
  await studio(page, id);
  await page
    .getByRole('button', { name: /layout/i })
    .first()
    .click();
  await expect(page.getByRole('menuitem', { name: 'Paragraph group' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Composition and context' }).click();
  await page.waitForTimeout(400);
  const z = (await api<any>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  await page.waitForTimeout(1800); // autosave
  const z2 = (await api<any>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  const fr = (z2.pages[0].frames.length ? z2.pages[0].frames : z.pages[0].frames) as J[];
  const c = fr.find((f) => f.type === 'composition')!;
  const x = fr.find((f) => f.type === 'comp_context')!;
  expect(x.composition_id).toBe(c.id);
  expect(errors).toEqual([]);
  await context.close();
});

test('grouping, part switches and part styles', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const vid = await variantWithMarks(page);
  const id = await newZine(page, { title: 'Parts' });
  const frames = await contextLayout(page, vid);
  await setPages(page, id, { 0: frames });
  await studio(page, id);
  const ctx = frames[1]!;
  const el = frame(page, ctx.id);
  await el.click();
  const bar = page.getByTestId('context-toolbar');
  const rows = () => el.locator('.zc-row').count();
  const units = () => el.locator('.zc-sentence').count();
  const words = await rows();
  expect(words).toBeGreaterThanOrEqual(2);
  const bySentence = await units();
  // word grouping: a unit per word
  await bar.getByTestId('panel-context-look').click();
  await page.getByTestId('context-grouping').getByRole('radio', { name: 'Word' }).click();
  await page.waitForTimeout(300);
  expect(await units()).toBe(words);
  await page.getByTestId('context-grouping').getByRole('radio', { name: 'Paragraph' }).click();
  await page.waitForTimeout(300);
  expect(await units()).toBeLessThanOrEqual(bySentence);
  await page.getByTestId('context-grouping').getByRole('radio', { name: 'Sentence' }).click();
  await page.waitForTimeout(300);
  expect(await units()).toBe(bySentence);
  await page.keyboard.press('Escape');
  // part switches in the eye menu
  await bar.getByTestId('panel-details').click();
  const eye = page.getByRole('dialog').last();
  await eye.getByRole('switch', { name: /New word/ }).click();
  await expect(el.locator('.zc-now').first()).toBeVisible();
  await eye.getByRole('switch', { name: /Arrow/ }).click();
  await expect(el.locator('.zc-arrow').first()).toBeVisible();
  await eye.getByRole('switch', { name: /Struck through/ }).click();
  await expect(el.locator('.zc-struck').first()).toBeVisible();
  await eye.getByRole('switch', { name: /Group labels/ }).click();
  await expect(el.locator('.zc-label').first()).toBeVisible();
  await eye.getByTestId('context-numbers').getByRole('radio', { name: 'On' }).click();
  await expect(el.locator('.zc-n').first()).toBeVisible();
  // the number badge: text never touches the border
  const pad = await el
    .locator('.zc-n')
    .first()
    .evaluate((n) => {
      const cs = getComputedStyle(n);
      return {
        l: parseFloat(cs.paddingLeft),
        ls: cs.letterSpacing,
        lh: parseFloat(cs.lineHeight) / parseFloat(cs.fontSize),
      };
    });
  expect(pad.l).toBeGreaterThan(2);
  expect(pad.lh).toBeGreaterThanOrEqual(1.2);
  await page.keyboard.press('Escape');
  const state = async () =>
    (await api<any>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine.pages[0].frames.find(
      (f: J) => f.id === ctx.id,
    );
  await page.waitForTimeout(1800);
  expect(await state()).toMatchObject({
    show_replacement: true,
    show_arrow: true,
    strike_original: true,
    show_label: true,
    show_number: true,
  });
  expect(errors).toEqual([]);
  await context.close();
});

test('rows are level with their words across the two pages of a spread', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const vid = await variantWithMarks(page);
  const id = await newZine(page, { title: 'Spread' });
  const [comp, ctx] = (await contextLayout(page, vid)) as [J, J];
  const wide = { x: 0.08, y: 0.09, w: 0.84, h: 0.82 };
  await setPages(page, id, {
    1: [{ ...comp, box: wide }],
    2: [{ ...ctx, box: wide }],
  });
  await studio(page, id, 1);
  await expect(frame(page, ctx.id).locator('.zc-was').first()).toBeVisible();
  expect(await frame(page, ctx.id).locator('.zc-sentence--placed').count()).toBeGreaterThan(0);
  await rowsLevel(page, comp.id, ctx.id, 'spread');
  await page.screenshot({ path: `${SHOTS}/context-spread-light.png` });
  expect(errors).toEqual([]);
  await context.close();
});

test('a Context starts in the composition style; its own change overrides it', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const vid = await variantWithMarks(page);
  const id = await newZine(page, { title: 'Style inherit' });
  const [comp, ctx] = (await contextLayout(page, vid, {
    block: { font: 'sans', leading: 1.9, tracking: 0.02 },
  })) as [J, J];
  await setPages(page, id, { 0: [comp, ctx] });
  await studio(page, id);
  const look = (sel: string) =>
    page
      .locator(sel)
      .first()
      .evaluate((e) => {
        const cs = getComputedStyle(e);
        return {
          f: cs.fontFamily,
          lh: parseFloat(cs.lineHeight) / parseFloat(cs.fontSize),
          ls: cs.letterSpacing,
          c: cs.color,
        };
      });
  const a = await look(`[data-frame-id="${comp.id}"] .zf-flow`);
  const b = await look(`[data-frame-id="${ctx.id}"] .zf-flow`);
  expect(b.f).toBe(a.f);
  expect(b.ls).toBe(a.ls);
  expect(b.c).toBe(a.c);
  expect(Math.abs(b.lh - 1.9)).toBeLessThan(0.3);
  // an override of its own
  const z = (await api<any>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  const pages = z.pages.map((p: J, i: number) =>
    i
      ? p
      : {
          ...p,
          frames: p.frames.map((f: J) =>
            f.id === ctx.id ? { ...f, block: { font: 'serif' } } : f,
          ),
        },
  );
  await api(page, 'PATCH', `/v2/zines/${id}`, { expected_revision: z.revision, pages });
  await page.evaluate(() => (window.location.hash = '#/zines'));
  await page.waitForTimeout(600);
  await studio(page, id);
  const c = await look(`[data-frame-id="${ctx.id}"] .zf-flow`);
  expect(c.f).not.toBe(a.f);
  expect(errors).toEqual([]);
  await context.close();
});

test('the menus say what is chosen: the composition by title, the link by title and page', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const vid = await variantWithMarks(page);
  const id = await newZine(page, { title: 'Menus' });
  const [comp, ctx] = (await contextLayout(page, vid)) as [J, J];
  await setPages(page, id, { 0: [comp, ctx] });
  await studio(page, id);
  await frame(page, comp.id).click();
  const bar = page.getByTestId('context-toolbar');
  await expect(bar.getByTestId('composition-picker')).toContainText('Rain pass');
  await bar.getByTestId('context-menu-button').click();
  await expect(page.getByRole('button', { name: 'Add beside' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add on facing page' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Context 1 · page 1/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await frame(page, ctx.id).click();
  await expect(bar.getByTestId('context-link-button')).toContainText('Of: Rain pass · page 1');
  expect(errors).toEqual([]);
  await context.close();
});

test('screens: the studio with the Context layout, each grouping, the menus, light and night at three widths', async () => {
  test.setTimeout(300_000);
  const sizes = [
    { width: 1440, height: 900 },
    { width: 1100, height: 720 },
    { width: 960, height: 700 },
  ];
  for (const theme of ['light', 'night'] as const)
    for (const size of sizes) {
      const { page, context, errors } = await open(browser, url('/zines'), size, theme);
      const vid = await variantWithMarks(page);
      const id = await newZine(page, { title: 'Screens' });
      const frames = await contextLayout(page, vid, {
        block: { effects: { marks: { style: 'rounded' } } },
      });
      await setPages(page, id, { 0: frames });
      await studio(page, id);
      const ctx = frames[1]!;
      const tag = `${theme}-${size.width}`;
      const overlaps = async (what: string) => {
        const p = await overlapReport(page, '[data-testid="studio"]');
        expect(p, `${tag} ${what}`).toEqual([]);
      };
      await page.screenshot({ path: `${SHOTS}/context-layout-${tag}.png` });
      await overlaps('layout');
      await frame(page, ctx.id).click();
      await page.getByTestId('panel-context-look').click();
      await page.getByTestId('context-grouping').getByRole('radio', { name: 'Word' }).click();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${SHOTS}/context-look-word-${tag}.png` });
      await overlaps('look menu');
      await page.getByTestId('context-grouping').getByRole('radio', { name: 'Paragraph' }).click();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${SHOTS}/context-look-paragraph-${tag}.png` });
      await page.keyboard.press('Escape');
      await page.getByTestId('context-toolbar').getByTestId('panel-details').click();
      await page.waitForTimeout(200);
      await page.screenshot({ path: `${SHOTS}/context-parts-${tag}.png` });
      await overlaps('parts menu');
      await page.keyboard.press('Escape');
      await page.getByTestId('context-link-button').click();
      await page.waitForTimeout(200);
      await page.screenshot({ path: `${SHOTS}/context-link-${tag}.png` });
      await overlaps('link menu');
      await page.keyboard.press('Escape');
      // the Inspector names the composition by its title; a composition that shows its Context has the part switches
      if (!(await page.getByRole('tab', { name: 'Inspector' }).isVisible()))
        await page.getByRole('button', { name: 'Show side panel' }).click(); // closed below 1100 px
      await page.getByRole('tab', { name: 'Inspector' }).click();
      await expect(page.getByTestId('context-link-note').first()).toContainText(
        'Rain pass · page 1',
      );
      await page.screenshot({ path: `${SHOTS}/context-inspector-${tag}.png` });
      await frame(page, frames[0]!.id).click();
      await page.getByTestId('context-menu-button').click();
      await page.getByRole('radio', { name: 'Its context' }).click();
      await page.keyboard.press('Escape');
      await page.getByTestId('context-toolbar').getByTestId('panel-details').click();
      await expect(page.getByRole('switch', { name: 'Arrow' })).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/composition-context-parts-${tag}.png` });
      await overlaps('composition context parts');
      await page.keyboard.press('Escape');
      await page.getByTestId('app-menu').click();
      await expect(page.getByRole('menuitem', { name: 'Mute sound' })).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/app-menu-${tag}.png` });
      await page.keyboard.press('Escape');
      expect(errors).toEqual([]);
      await context.close();
    }
});
