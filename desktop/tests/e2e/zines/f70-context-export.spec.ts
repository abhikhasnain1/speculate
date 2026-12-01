/* eslint-disable @typescript-eslint/no-explicit-any */
// F70: Export and Print preview used to blank the whole window (React error 185, maximum update depth) whenever a zine
// had a Context frame. The dialog and the preview must open, and the window must stay alive.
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

async function zineWithContext(page: Page, over: J = {}): Promise<string> {
  const vid = await variantWithMarks(page);
  const id = await newZine(page, { title: 'Context export', ...over });
  const lay = await api<any>(page, 'GET', '/v2/zines/layouts?width_mm=105&height_mm=148');
  const l = lay.json.layouts.find((x: J) => x.id === 'context');
  const frames = l.frames.map((f: J) =>
    f.type === 'composition' ? { ...f, variant_id: vid, revision: null } : f,
  );
  const z = (await api<any>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  const pages = z.pages.map((p: J, i: number) => ({
    ...p,
    // the composition on page 2 and its Context on the facing page 3: on a booklet sheet that page is turned upside down
    frames:
      i === 1
        ? [{ ...frames[0], z: 0 }]
        : i === 2
          ? [{ ...frames[1], composition_id: frames[0].id, align: true, z: 0 }]
          : p.frames,
  }));
  const r = await api<any>(page, 'PATCH', `/v2/zines/${id}`, {
    expected_revision: z.revision,
    pages,
  });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return id;
}

async function studio(page: Page, id: string) {
  await page.evaluate((i) => (window.location.hash = `#/zines/${i}`), id);
  await page.waitForSelector('[data-testid="studio-canvas"]');
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.count()) await skip.click();
  await page.waitForTimeout(500);
}

for (const [format, size] of [
  ['reader', 'A6'],
  ['mini8', 'A4'],
  ['two_sheet16', 'A4'],
] as const) {
  test(`export and print preview open on a ${format} zine with a Context frame`, async () => {
    const { page, context, errors } = await open(browser, url('/zines'));
    const id = await zineWithContext(page, { format, page_size: size });
    await studio(page, id);
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await expect(page.getByTestId('export-dialog')).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(page.getByTestId('export-dialog')).toBeVisible();
    await expect(page.getByText('Something went wrong')).toHaveCount(0);
    await page.getByRole('button', { name: 'Close', exact: true }).last().click();
    await page.getByRole('button', { name: 'Print preview' }).click();
    await page.waitForTimeout(1500);
    await expect(page.locator('#root')).not.toBeEmpty();
    await expect(page.getByText('Something went wrong')).toHaveCount(0);
    expect(errors).toEqual([]);
    await context.close();
  });
}

test('on a booklet sheet the Context rows of an upside-down page stay level with their words', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const id = await zineWithContext(page, { format: 'mini8', page_size: 'A4' });
  await studio(page, id);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const sheet = page.getByTestId('print-sheet');
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(1500);
  const gaps = await sheet.evaluate((root) => {
    const rows = Array.from(root.querySelectorAll<HTMLElement>('.zc-sentence--placed'));
    const poem = root.querySelector('.zf-poem')!;
    const bottomAt = (offset: number) => {
      let seen = 0;
      for (const p of Array.from(poem.querySelectorAll('.fx-para'))) {
        const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
          if (n.parentElement!.closest('[aria-hidden="true"]')) continue;
          if (offset < seen + n.data.length) {
            const r = document.createRange();
            r.setStart(n, offset - seen);
            r.setEnd(n, offset - seen + 1);
            return r.getBoundingClientRect().bottom;
          }
          seen += n.data.length;
        }
        seen += 1;
      }
      return null;
    };
    const panel = root.querySelector('[data-rot="180"] .zc-aligned') ? 180 : 0;
    // rows are drawn upside down too: a row is level with its word when their lower edges (the layout tops) agree
    return {
      panel,
      gaps: rows.map((li) => {
        const w = bottomAt(Number(li.dataset.ctxStart));
        return w === null ? null : Math.abs(li.getBoundingClientRect().bottom - w);
      }),
    };
  });
  expect(gaps.panel).toBe(180);
  expect(gaps.gaps.length).toBeGreaterThan(0);
  for (const g of gaps.gaps) expect(g, JSON.stringify(gaps)).not.toBeNull();
  for (const g of gaps.gaps) expect(g!).toBeLessThan(12);
  expect(errors).toEqual([]);
  await context.close();
});
