/* eslint-disable @typescript-eslint/no-explicit-any */
// R10: effects keep Compose's proportions at any zine size (a Riso overprint's offset is the same fraction of the text),
// and Match Compose clears a frame's own look and brings an outdated frame to the latest version.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { SHOTS, api, launch, newZine, open, startDev } from './harness';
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

const composition = (id: string, variant: string, revision: number | null, extra: J = {}): J => ({
  id,
  type: 'composition',
  box: { x: 0.08, y: 0.08, w: 0.84, h: 0.8 },
  rotation: 0,
  z: 0,
  locked: false,
  hidden: false,
  opacity: 1,
  name: 'Composition',
  group: null,
  variant_id: variant,
  revision,
  page: 0,
  show_marks: true,
  show_title: false,
  show_author: false,
  show_source: false,
  replaced_words: false,
  shows: 'composition',
  context_view: 'replaced',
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

async function styledVariant(page: Page): Promise<{ id: string; text: string; revision: number }> {
  return page.evaluate(async () => {
    const j = async (u: string, init?: RequestInit) => (await fetch(u, init)).json();
    const post = (u: string, body: unknown) =>
      fetch(u, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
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
      const r = await post(`/v2/variants/${v.id}/cycle`, {
        expected_revision: now.revision,
        char_start: tok.char_start,
        char_end: tok.char_end,
        group_id: v.group_id,
        direction: 'next',
      });
      if (r.ok) done += 1;
    }
    const now = (await j(`/v2/variants/${v.id}`)).variant;
    const f = await post(`/v2/variants/${v.id}/format`, {
      expected_revision: now.revision,
      block: {
        effects: {
          preset: null,
          marks: { style: 'riso_overprint', color: '#e5006e', misX: 3, misY: 2, tidy: false },
        },
      },
    });
    if (!f.ok) throw new Error('format failed');
    const after = (await j(`/v2/variants/${v.id}`)).variant;
    return { id: v.id, text: t.id, revision: after.revision as number };
  });
}

async function setPages(page: Page, id: string, frames: J[]) {
  const z = (await api<any>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  const pages = [{ ...z.pages[0], frames }];
  expect(
    (await api(page, 'PATCH', `/v2/zines/${id}`, { expected_revision: z.revision, pages })).status,
  ).toBe(200);
}

/** Selects a frame with a real click on its middle (the frame itself can sit under the selection chrome). */
async function clickFrame(page: Page, id: string) {
  const b = await page.locator(`.studio-page.is-active [data-frame-id="${id}"]`).boundingBox();
  if (!b) throw new Error(`frame ${id} is not visible`);
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
}

/** Distance the overprint layer sticks out on the right, as a fraction of the word's font size. */
async function overhang(page: Page, root: string) {
  return page.evaluate((r) => {
    const m = document.querySelector<HTMLElement>(`${r} .fx-mark--riso_overprint`)!;
    const fs = parseFloat(getComputedStyle(m).fontSize);
    const right = parseFloat(getComputedStyle(m, '::before').right);
    return { fs, ratio: -right / fs };
  }, root);
}

async function studioFor(page: Page, id: string) {
  await page.evaluate((i) => (window.location.hash = `#/zines/${i}`), id);
  await page.waitForSelector('[data-testid="studio-canvas"]');
  await page.waitForSelector('.studio-page.is-active .zp');
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.count()) await skip.click();
}

test('a Riso overprint keeps its offset relative to the text in a small zine frame', async () => {
  test.setTimeout(120_000);
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const v = await styledVariant(page);
  const id = await newZine(page, { title: 'Scale' });
  await setPages(page, id, [composition('c', v.id, v.revision, { size: 1.6 })]);
  await page.evaluate(
    ([t, vid]) => (window.location.hash = `#/compose/${t}?variant=${vid}`),
    [v.text, v.id],
  );
  await page.waitForSelector('[data-testid="compose-sheet"] .fx-mark--riso_overprint');
  const compose = await overhang(page, '[data-testid="compose-sheet"]');
  expect(compose.ratio).toBeGreaterThan(0.1);
  await studioFor(page, id);
  await expect(
    page.locator('.studio-page.is-active [data-frame-id="c"] .fx-mark--riso_overprint').first(),
  ).toBeVisible();
  const zine = await overhang(page, '.studio-page.is-active [data-frame-id="c"]');
  expect(zine.fs, 'the frame text is much smaller than Compose').toBeLessThan(compose.fs * 0.6);
  expect(Math.abs(zine.ratio / compose.ratio - 1)).toBeLessThan(0.05);
  await page.evaluate((i) => (window.location.hash = `#/print/zine/${i}?scale=1`), id);
  await page.waitForSelector('[data-testid="print-zine"] .fx-mark--riso_overprint');
  const printed = await overhang(page, '[data-testid="print-zine"] [data-frame-id="c"]');
  expect(Math.abs(printed.ratio / compose.ratio - 1)).toBeLessThan(0.05);
  expect(errors).toEqual([]);
  await context.close();
});

test('Match Compose clears the own look and the outdated revision of a frame, in one undo step', async () => {
  test.setTimeout(120_000);
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const v = await styledVariant(page);
  const id = await newZine(page, { title: 'Match' });
  // an old revision, with the frame's own full copy of effects, a colour and a font
  const own = composition('c', v.id, v.revision - 1, {
    block: {
      font: 'mono',
      color: '#1C1A17',
      effects: { preset: null, marks: { style: 'block', color: '#aa2244' } },
    },
    effects: { marks: { color: '#112233' } },
  });
  await setPages(page, id, [own]);
  await studioFor(page, id);
  const mark = page.locator('.studio-page.is-active [data-frame-id="c"] .fx-mark').first();
  await expect(mark).toHaveClass(/fx-mark--block/);
  await clickFrame(page, 'c');
  const btn = page.getByTestId('match-compose');
  await expect(btn).toHaveAttribute('data-matched', 'false');
  await btn.click();
  await expect(mark).toHaveClass(/fx-mark--riso_overprint/);
  await expect(btn).toHaveAttribute('data-matched', 'true');
  await expect(btn).toHaveAttribute('aria-disabled', 'true');
  const saved = async () =>
    ((await api<any>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine.pages[0].frames as J[])[0]!;
  await expect.poll(async () => (await saved()).revision).toBe(v.revision);
  const f = await saved();
  expect(f.effects).toEqual({});
  expect(f.block.effects).toBeUndefined();
  expect(f.block.font).toBeUndefined();
  expect(f.block.color).toBeUndefined();
  // one undo step puts everything back
  await page.keyboard.press('Control+z');
  await expect(mark).toHaveClass(/fx-mark--block/);
  await expect(btn).toHaveAttribute('data-matched', 'false');
  expect(errors).toEqual([]);
  await context.close();
});

for (const [width, height] of [
  [960, 600],
  [768, 480], // the smallest window at 125 % interface size
] as const) {
  test(`Match Compose is reachable in the toolbar at ${width} x ${height} and is the one way to update a pinned frame`, async () => {
    test.setTimeout(120_000);
    const { page, context, errors } = await open(browser, url('/zines'), { width, height });
    const v = await styledVariant(page);
    const id = await newZine(page, { title: 'Match small' });
    await setPages(page, id, [composition('c', v.id, v.revision - 1)]);
    await studioFor(page, id);
    await clickFrame(page, 'c');
    const btn = page.getByTestId('match-compose');
    await expect(btn).toBeVisible();
    await expect(btn).toHaveAttribute('data-matched', 'false');
    // inside the window and clickable: nothing covers it, and it is not clipped by the toolbar
    const box = await btn.boundingBox();
    expect(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= width).toBe(true);
    expect(box && box.y + box.height <= height).toBe(true);
    const top = await btn.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit === el || el.contains(hit);
    });
    expect(top, 'something else covers Match Compose').toBe(true);
    await page.screenshot({ path: `${SHOTS}/studio-match-compose-${width}x${height}.png` });
    // the inspector no longer carries a second "Update to latest"
    await expect(page.getByRole('button', { name: 'Update to latest' })).toHaveCount(0);
    await btn.click();
    await expect(btn).toHaveAttribute('data-matched', 'true');
    expect(errors).toEqual([]);
    await context.close();
  });
}
