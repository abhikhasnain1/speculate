/* eslint-disable @typescript-eslint/no-explicit-any */
// R12 wiki-pass bug: in a two-ink riso zine whose Compose effects are pink (citation numbers, underlines, ticks), the
// pink plate came out blank and the pink marks were on neither plate. Every plate is drawn here (the same route the
// export prints) and counted pixel by pixel.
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

async function riso2(page: Page, markStyle: string): Promise<string> {
  const vid = await variantWithMarks(page);
  const id = await newZine(page, { title: 'Plates', format: 'mini8', page_size: 'A4' });
  const lay = await api<any>(page, 'GET', '/v2/zines/layouts?width_mm=105&height_mm=148');
  const l = lay.json.layouts.find((x: J) => x.id === 'context');
  const frames = l.frames.map((f: J) =>
    f.type === 'composition' ? { ...f, variant_id: vid, revision: null } : f,
  );
  const z = (await api<any>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  const pages = z.pages.map((p: J, i: number) => ({
    ...p,
    frames:
      i === 1
        ? [
            {
              ...frames[0],
              z: 0,
              effects: {
                preset: null,
                marks: { style: markStyle, color: '#ff48b0', thickness: 3, citations: 'margin' },
                passages: { theme: 'hover_all', color: '#ff48b0' },
              },
            },
          ]
        : i === 2
          ? [{ ...frames[1], composition_id: frames[0].id, align: true, z: 0 }]
          : p.frames,
  }));
  const r = await api<any>(page, 'PATCH', `/v2/zines/${id}`, {
    expected_revision: z.revision,
    pages,
    riso: { enabled: true, inks: ['blue', 'fluorescent_pink'] },
  });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return id;
}

/** Dark pixels of one plate's page (the page element, as the print route draws it). */
async function plateInk(page: Page, id: string, ink: string, pageNo: number): Promise<number> {
  await page.evaluate(
    ([i, k]) => (window.location.hash = `#/print/zine/${i}?scale=1&ink=${k}&halftone=1`),
    [id, ink],
  );
  await page.waitForSelector(`[data-testid="print-zine"][data-sep="${ink}"] .print-page`);
  await page.waitForTimeout(1200);
  const shot = await page.locator(`[data-print-page="${pageNo}"]`).screenshot();
  return page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const cv = document.createElement('canvas');
    cv.width = bmp.width;
    cv.height = bmp.height;
    const g = cv.getContext('2d')!;
    g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, cv.width, cv.height).data;
    let n = 0;
    for (let k = 0; k < d.length; k += 4) if (d[k]! < 160) n += 1;
    return n;
  }, shot.toString('base64'));
}

for (const style of ['cite_sup', 'underline', 'marginal_tick', 'block']) {
  test(`every ink has its plate: ${style} marks in pink`, async () => {
    const { page, context } = await open(browser, url('/zines'));
    const id = await riso2(page, style);
    // sanity: the pink ink really is what was stored
    const z = (await api<any>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
    const comp = z.pages[1].frames[0];
    expect(JSON.stringify(comp.effects)).toContain('fluorescent_pink');
    const pinkPoem = await plateInk(page, id, 'fluorescent_pink', 2);
    const bluePoem = await plateInk(page, id, 'blue', 2);
    const pinkCtx = await plateInk(page, id, 'fluorescent_pink', 3);
    const blueCtx = await plateInk(page, id, 'blue', 3);
    expect(pinkPoem, `pink plate, poem page (blue has ${bluePoem})`).toBeGreaterThan(30);
    expect(bluePoem, 'blue plate, poem page: the text').toBeGreaterThan(30);
    expect(pinkCtx + blueCtx, 'context page has ink').toBeGreaterThan(30);
    await context.close();
  });
}
