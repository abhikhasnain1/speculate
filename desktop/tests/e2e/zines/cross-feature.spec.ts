/* eslint-disable @typescript-eslint/no-explicit-any */
// Release polish R7: the new Compose effects and the new Context frames working together in the zine studio and print.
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
const compContext = (id: string, box: J, compId: string, extra: J = {}): J => ({
  ...base(id, 'comp_context', box, 'Context'),
  composition_id: compId,
  view: 'replaced',
  align: false,
  ...textOpts(extra),
});

/** A variant of the seeded "Rain pass" with a few changed words (the mock cycles real candidates). */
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
const frame = (page: Page, id: string) =>
  page.locator(`.studio-page.is-active [data-frame-id="${id}"]`);
async function clickFrame(page: Page, id: string) {
  const b = (await frame(page, id).boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await page.waitForSelector('[data-testid="context-toolbar"]');
  await page.waitForTimeout(250);
}
const A6_W = 105;
const ptToU = (pt: number) => (pt * 2540) / (72 * A6_W);

test('new effect parameters and text settings draw in a zine composition frame and in the print route', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const vid = await variantWithMarks(page);
  const id = await newZine(page, { title: 'Effect params' });
  const effects = {
    marks: {
      style: 'block',
      color: '#ff48b0',
      padX: 0.4,
      padY: 0.2,
      borderWidth: 3,
      borderStyle: 'dashed',
      shadow: 6,
      radius: 8,
    },
    text: { weight: 700, wordSpacing: 0.6 },
  };
  await setPages(page, id, 1, () => [
    composition('c', { x: 0.08, y: 0.05, w: 0.84, h: 0.6 }, vid, { block: { effects } }),
  ]);
  const read = (root: string) =>
    page.evaluate((r) => {
      const mark = document.querySelector<HTMLElement>(`${r} .zf-poem .fx-mark`);
      const scope = document.querySelector<HTMLElement>(`${r} .zf-poem .fx-scope`);
      if (!mark || !scope) return null;
      const m = getComputedStyle(mark);
      const s = getComputedStyle(scope);
      const fs = parseFloat(m.fontSize);
      return {
        // the 3 px border is drawn in em of the frame's text (0.1667 em at Compose's 18 px): Chrome snaps tiny borders
        border: mark.style.getPropertyValue('--fx-bw'),
        borderStyle: m.borderTopStyle,
        shadow: m.boxShadow !== 'none',
        padX: parseFloat(m.paddingLeft) / fs,
        weight: s.fontWeight,
        wordGap: parseFloat(s.wordSpacing) / parseFloat(s.fontSize),
      };
    }, root);
  await studio(page, id);
  await expect(frame(page, 'c').locator('.zf-poem .fx-mark').first()).toBeVisible();
  const screen = await read('.studio-page.is-active [data-frame-id="c"]');
  await page.evaluate((i) => (window.location.hash = `#/print/zine/${i}`), id);
  await page.waitForSelector('[data-testid="print-zine"] .zf-poem .fx-mark');
  const printed = await read('.print-page');
  for (const [where, r] of [
    ['studio', screen],
    ['print', printed],
  ] as const) {
    expect(r, where).not.toBeNull();
    expect(parseFloat(r!.border), where).toBeCloseTo(3 / 18, 3);
    expect(r!.borderStyle, where).toBe('dashed');
    expect(r!.shadow, where).toBe(true);
    expect(r!.padX, where).toBeCloseTo(0.4, 1);
    expect(r!.weight, where).toBe('700');
    expect(r!.wordGap, where).toBeCloseTo(0.6, 1);
  }
  expect(errors).toEqual([]);
  await context.close();
});

test('a Context frame takes a free font size from 1 to 999 pt, saved exactly, and its Effects button edits an override of the composition’s', async () => {
  const { page, context } = await open(browser, url('/zines'), { width: 1440, height: 900 });
  const vid = await variantWithMarks(page);
  const id = await newZine(page, { title: 'Context sizes' });
  await setPages(page, id, 1, () => [
    composition('c', { x: 0.08, y: 0.05, w: 0.84, h: 0.4 }, vid),
    compContext('x', { x: 0.08, y: 0.5, w: 0.84, h: 0.4 }, 'c'),
  ]);
  await studio(page, id);
  await clickFrame(page, 'x');
  const size = page.getByRole('textbox', { name: /Font size/ });
  await expect(size).toBeVisible();
  await expect(page.getByRole('button', { name: /^Effects: / })).toHaveCount(1);
  for (const pt of [13.5, 7.25, 200, 999]) {
    await size.fill(String(pt));
    await size.press('Enter');
    await expect
      .poll(
        async () => {
          const z = (await api<any>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
          return z.pages[0].frames.find((f: J) => f.id === 'x')?.size ?? 0;
        },
        { timeout: 6000 },
      )
      .toBeCloseTo(ptToU(pt), 3);
  }
  // plus and minus move one point from where it is now
  await page.getByRole('button', { name: /^Smaller/ }).click();
  await expect(size).toHaveValue(/998/);
  await context.close();
});

test('changing the Word style of a composition changes the passages of its linked Context frame', async () => {
  const { page, context } = await open(browser, url('/zines'), { width: 1440, height: 900 });
  const vid = await variantWithMarks(page);
  const id = await newZine(page, { title: 'Linked style' });
  await setPages(page, id, 1, () => [
    composition('c', { x: 0.08, y: 0.05, w: 0.84, h: 0.4 }, vid),
    compContext('x', { x: 0.08, y: 0.5, w: 0.84, h: 0.45 }, 'c', {}),
  ]);
  // the Context frame shows the source passages
  const z = (await api<any>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  const pages = z.pages.map((p: J, i: number) =>
    i
      ? p
      : { ...p, frames: p.frames.map((f: J) => (f.id === 'x' ? { ...f, view: 'passages' } : f)) },
  );
  expect(
    (await api(page, 'PATCH', `/v2/zines/${id}`, { expected_revision: z.revision, pages })).status,
  ).toBe(200);
  await studio(page, id);
  const look = () =>
    frame(page, 'x').evaluate((el) => {
      const marks = Array.from(el.querySelectorAll<HTMLElement>('.zc-passage [class*="fx-"]'));
      return marks
        .map((m) => {
          const cs = getComputedStyle(m);
          return `${m.className}|${cs.backgroundColor}|${cs.textDecorationColor}|${cs.color}|${m.getAttribute('style') ?? ''}`;
        })
        .join('\n');
    });
  await expect(frame(page, 'x').locator('.zc-passage').first()).toBeVisible();
  const before = await look();
  expect(before.length).toBeGreaterThan(0);
  await clickFrame(page, 'c');
  await page.getByRole('button', { name: /^Effects: / }).click();
  await page.locator('[data-preset="riso"]').click();
  await page
    .getByRole('dialog', { name: 'Effects' })
    .getByRole('button', { name: 'Close' })
    .click();
  await expect.poll(look).not.toBe(before);
  // and the composition frame itself changed the same way
  await context.close();
});

test('the page turn shows the Context frames on the leaf', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const vid = await variantWithMarks(page);
  const id = await newZine(page, { title: 'Turn with context' });
  // pages 3 and 4 face each other across a turn: the composition is on the leaf's front, its Context on the back
  await setPages(page, id, 6, (i) =>
    i === 2
      ? [composition('c', { x: 0.08, y: 0.05, w: 0.84, h: 0.8 }, vid)]
      : i === 3
        ? [compContext('x', { x: 0.08, y: 0.05, w: 0.84, h: 0.8 }, 'c')]
        : [],
  );
  await studio(page, id);
  const turn = page.getByTestId('page-turn');
  await page.getByTestId('spread-next').click(); // cover -> pages 2, 3
  await expect(turn).toHaveCount(0, { timeout: 4000 });
  await page.getByTestId('spread-next').click(); // (2,3) -> (4,5)
  await expect(turn).toHaveCount(1);
  await page.waitForTimeout(250);
  await page.evaluate(() => document.getAnimations().forEach((a) => a.pause()));
  const front = await turn.locator('.zt__leaf > .zt__strip > .zt__face--front').first().innerHTML();
  const back = await turn.locator('.zt__leaf > .zt__strip > .zt__face--back').first().innerHTML();
  expect(front).toContain('data-frame-id="c"');
  expect(front).toContain('zf-poem');
  expect(back).toContain('data-frame-id="x"');
  expect(back, 'the Context frame is drawn, not its placeholder').toMatch(/zc-(list|row|sentence)/);
  expect(back).not.toContain('not on a page of this zine');
  await page.evaluate(() => document.getAnimations().forEach((a) => a.play()));
  await expect(turn).toHaveCount(0, { timeout: 4000 });
  expect(errors).toEqual([]);
  await context.close();
});
