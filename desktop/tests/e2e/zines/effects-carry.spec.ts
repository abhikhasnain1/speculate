/* eslint-disable @typescript-eslint/no-explicit-any */
// R9 B1: a variant styled in Compose looks the same in the zine studio, in print and in the page thumbnails. The
// effects are set the way Compose sets them (the variant's format), the variant is placed in a zine with no effects of
// its own, and the marks and the text are compared property by property with the Compose sheet itself.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { api, launch, newZine, open, startDev, useTheme } from './harness';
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

/** A variant with changed words and a non-default Compose look: a preset's worth of parameters and a mono block. */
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
        font: 'mono',
        leading: 1.9,
        align: 'center',
        effects: {
          preset: null,
          marks: {
            style: 'rounded',
            color: '#2f8f5b',
            intensity: 0.7,
            radius: 9,
            padX: 0.18,
            padY: 0.06,
            shadow: 3,
            borderWidth: 2,
            borderStyle: 'dashed',
          },
          passages: { theme: 'outline', color: '#2f8f5b' },
          text: { wordSpacing: 0.25, weight: 500 },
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

const PROPS = ['backgroundColor', 'borderTopStyle', 'opacity', 'mixBlendMode'] as const;
/** Lengths that scale with the text: Compose stores px at its 18 px block, a zine frame draws the same ratio in em. */
const SCALED = ['--fx-radius', '--fx-bw', '--fx-shadow'] as const;
const inEm = (v: string) =>
  v.replace(/(-?[\d.]+)(px|em)/g, (_m, n: string, u: string) =>
    String(Math.round((u === 'px' ? Number(n) / 18 : Number(n)) * 100) / 100),
  );

/** What the marks and the text look like: computed styles of each mark, the font and the line spacing. Colours are
 * compared as written (Compose and the zine print the same hex). */
async function look(page: Page, root: string) {
  return page.evaluate(
    ({ root, props }) => {
      const r = document.querySelector(root)!;
      const marks = Array.from(r.querySelectorAll<HTMLElement>('.fx-mark')).map((m) => {
        const cs = getComputedStyle(m);
        const o: Record<string, string> = { cls: Array.from(m.classList).sort().join(' ') };
        for (const p of props) o[p] = (cs as any)[p];
        for (const v of [
          '--fx-padx',
          '--fx-pady',
          '--fx-line',
          '--fx-radius',
          '--fx-fill',
          '--fx-bw',
          '--fx-shadow',
        ])
          o[v] = m.style.getPropertyValue(v);
        return o;
      });
      const flow = (r.querySelector('.zf-flow, .ProseMirror') ?? r) as HTMLElement;
      const fcs = getComputedStyle(flow);
      const para = r.querySelector('.fx-para, p') as HTMLElement | null;
      return {
        marks,
        font: fcs.fontFamily.split(',')[0]!.replace(/['"]/g, '').trim().toLowerCase(),
        align: para ? getComputedStyle(para).textAlign : fcs.textAlign,
        wordSpacing: para ? getComputedStyle(para).wordSpacing !== 'normal' : false,
      };
    },
    { root, props: [...PROPS] },
  );
}

test('a variant styled in Compose keeps every parameter in the studio, in print and in the page thumbnails', async () => {
  test.setTimeout(120_000);
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const v = await styledVariant(page);
  const id = await newZine(page, { title: 'Carry' });
  // pinned at the revision the format was saved at, and with no effects of its own
  await setPages(page, id, [composition('c', v.id, v.revision)]);

  // the reference: the Compose sheet
  await page.evaluate(
    ([t, vid]) => (window.location.hash = `#/compose/${t}?variant=${vid}`),
    [v.text, v.id],
  );
  await page.waitForSelector('[data-testid="compose-sheet"] .ProseMirror');
  await expect(page.locator('[data-testid="compose-sheet"] .fx-mark').first()).toBeVisible();
  const compose = await look(page, '[data-testid="compose-sheet"]');
  expect(compose.marks.length).toBeGreaterThan(1);
  expect(compose.marks[0]!.cls).toContain('fx-mark--rounded');
  expect(compose.font).toContain('jetbrains');

  const sameAsCompose = (got: Awaited<ReturnType<typeof look>>, where: string) => {
    expect(got.marks.length, `${where}: marks`).toBe(compose.marks.length);
    got.marks.forEach((m, i) => {
      const c = compose.marks[i]!;
      expect(m.cls, `${where} mark ${i} class`).toBe(c.cls);
      for (const p of [...PROPS, '--fx-padx', '--fx-pady'])
        expect(m[p], `${where} mark ${i} ${p}`).toBe(c[p]);
      for (const p of SCALED) expect(inEm(m[p]!), `${where} mark ${i} ${p}`).toBe(inEm(c[p]!));
    });
    expect(got.font, `${where}: font`).toBe(compose.font);
    expect(got.align, `${where}: alignment`).toBe('center');
    expect(got.wordSpacing, `${where}: word spacing`).toBe(true);
  };
  // the studio, light and night
  await page.evaluate((i) => (window.location.hash = `#/zines/${i}`), id);
  await page.waitForSelector('[data-testid="studio-canvas"]');
  await page.waitForSelector('.studio-page.is-active .zp');
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.count()) await skip.click();
  await expect(
    page.locator('.studio-page.is-active [data-frame-id="c"] .fx-mark').first(),
  ).toBeVisible();
  sameAsCompose(await look(page, '.studio-page.is-active [data-frame-id="c"]'), 'studio');
  for (const theme of ['light', 'night'] as const) {
    await useTheme(page, theme);
    // the frame says so: its effects are Compose's
    await clickFrame(page, 'c');
    await expect(page.getByTestId('word-style')).toContainText('Effects: ');
    await expect(page.getByTestId('word-style')).toContainText('From Compose');
  }
  // the page thumbnails (live text scaled by transform) show the same marks
  const thumb = page.locator('[data-testid="pages-strip"] .thumb').first();
  await expect(thumb.locator('.fx-mark').first()).toBeVisible();
  const thumbs = await look(page, '[data-testid="pages-strip"] .thumb');
  expect(thumbs.marks.map((m) => m.cls)).toEqual(compose.marks.map((m) => m.cls));
  expect(inEm(thumbs.marks[0]!['--fx-radius']!)).toBe(inEm(compose.marks[0]!['--fx-radius']!));
  // print
  await page.evaluate((i) => (window.location.hash = `#/print/zine/${i}?scale=1`), id);
  await page.waitForSelector('[data-testid="print-zine"] .print-page');
  await expect(page.locator('[data-testid="print-zine"] .fx-mark').first()).toBeVisible();
  sameAsCompose(await look(page, '[data-testid="print-zine"] [data-frame-id="c"]'), 'print');

  expect(errors).toEqual([]);
  await context.close();
});

test('a frame with its own effects keeps them, and "Use Compose\'s effects" takes it back', async () => {
  test.setTimeout(120_000);
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const v = await styledVariant(page);
  const id = await newZine(page, { title: 'Own' });
  const own = composition('c', v.id, v.revision, {
    block: {
      effects: {
        preset: null,
        marks: { style: 'strike_ghost', color: '#aa2244' },
        passages: {},
        text: {},
      },
    },
  });
  await setPages(page, id, [own]);
  await page.evaluate((i) => (window.location.hash = `#/zines/${i}`), id);
  await page.waitForSelector('[data-testid="studio-canvas"]');
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.count()) await skip.click();
  const mark = page.locator('.studio-page.is-active [data-frame-id="c"] .fx-mark').first();
  await expect(mark).toHaveClass(/fx-mark--strike_ghost/);
  await clickFrame(page, 'c');
  await expect(page.getByTestId('word-style')).toContainText('Custom');
  await page.getByTestId('word-style').click();
  await page.getByTestId('word-style-reset').click();
  await expect(mark).toHaveClass(/fx-mark--rounded/);
  await expect(page.getByTestId('word-style')).toContainText('From Compose');
  expect(errors).toEqual([]);
  await context.close();
});
