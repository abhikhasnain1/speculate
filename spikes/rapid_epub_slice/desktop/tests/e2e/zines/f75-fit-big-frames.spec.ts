/* eslint-disable @typescript-eslint/no-explicit-any */
// F75: frames that cannot fit. A paragraph-group frame holding 40 passages, and a Context frame for a 28-line poem,
// on an 8-page mini zine: Fit text finds the largest size that fits (down to its smallest), and when nothing fits it
// says what to do instead of leaving a red frame.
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

const base = (id: string, type: string, box: J): J => ({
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
  fit: 'fixed',
  size: 2.95,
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
});

async function bigGroup(page: Page, n: number): Promise<string> {
  const dbs = (await api<any>(page, 'GET', '/v2/databases')).json.databases as J[];
  const r = await api<any>(page, 'POST', '/v2/groups', {
    name: 'Everything',
    db_id: dbs[0].id,
    query: { kind: 'text', text: 'the' },
    top_n: n,
  });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return r.json.group.id;
}

async function zineWith(page: Page, frames: J[], over: J = {}): Promise<string> {
  const id = await newZine(page, { title: 'Fit', format: 'mini8', page_size: 'A4', ...over });
  const z = (await api<{ zine: J }>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  const pages = z.pages.map((p: J, i: number) => (i === 0 ? { ...p, frames } : p));
  const r = await api<any>(page, 'PATCH', `/v2/zines/${id}`, {
    expected_revision: z.revision,
    pages,
  });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  await page.evaluate((i) => (window.location.hash = `#/zines/${i}`), id);
  await page.waitForSelector('.studio-page .zp');
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.count()) await skip.click();
  await page.waitForTimeout(700);
  return id;
}

const groupFrame = (gid: string, over: J = {}): J => ({
  ...base('g1', 'context', { x: 0.05, y: 0.04, w: 0.9, h: 0.92 }),
  group_id: gid,
  members: 'all',
  limit: null,
  show_scores: true,
  show_pages: true,
  show_source: true,
  show_credits: true,
  variant_id: null,
  revision: null,
  ...over,
});

const frameBox = (page: Page, id: string) =>
  page.locator(`.studio-page [data-frame-id="${id}"] .zf-box`);

/** Whether the frame's text is larger than it needs to be: a little bigger would still fit. */
async function couldBeLarger(page: Page, id: string): Promise<boolean> {
  return page.evaluate((id) => {
    const fr = document.querySelector(`.studio-page [data-frame-id="${id}"]`)!;
    const box = fr.querySelector<HTMLElement>('.zf-box')!;
    const flow = fr.querySelector<HTMLElement>('.zf-flow')!;
    const was = flow.style.fontSize;
    const uMm = parseFloat(getComputedStyle(fr.closest('.zp')!).getPropertyValue('--u')) || 0;
    const px = parseFloat(getComputedStyle(flow).fontSize);
    flow.style.fontSize = `${px * 1.06}px`;
    flow
      .querySelectorAll('.zc-aligned')
      .forEach((el) => el.dispatchEvent(new Event('speculate:relayout-rows')));
    const fits =
      flow.offsetHeight <= box.clientHeight + 0.5 && flow.scrollWidth <= box.clientWidth + 1;
    flow.style.fontSize = was;
    flow
      .querySelectorAll('.zc-aligned')
      .forEach((el) => el.dispatchEvent(new Event('speculate:relayout-rows')));
    void uMm;
    return fits;
  }, id);
}

test('A paragraph group that cannot fit at any size says what to do and offers the first N passages', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const gid = await bigGroup(page, 40); // the mock holds at most 30 passages
  await zineWith(page, [groupFrame(gid)]);
  const box = frameBox(page, 'g1');
  await expect(box).toHaveAttribute('data-fit-overflow', 'true');
  const total = await page.locator('.studio-page [data-frame-id="g1"] .zf-passage').count();
  expect(total).toBeGreaterThanOrEqual(25);
  await selectFrame(page, 'g1');
  await page.getByTestId('fit-text').click();
  const message = page.getByText('The text does not fit, even this small');
  await expect(message).toBeVisible();
  await expect(page.getByText(/Show only the first \d+ passages/)).toBeVisible(); // it names the way out
  await expect(box).toHaveAttribute('data-fit-overflow', 'true'); // nothing was changed yet
  await page.getByRole('button', { name: /Show the first \d+ passages/ }).click();
  await expect(box).toHaveAttribute('data-fit-overflow', 'false');
  const shown = await page.locator('.studio-page [data-frame-id="g1"] .zf-passage').count();
  expect(shown).toBeGreaterThan(0);
  expect(shown).toBeLessThan(total);
  expect(Number(await box.getAttribute('data-fit-size'))).toBeGreaterThan(2.9); // the size it had (about 6 pt), not the 4 pt floor
  // the setting is in the details, and one undo brings every passage back
  await page.getByTestId('panel-details').click();
  await expect(page.getByTestId('passages-shown').locator('input')).toHaveValue(String(shown));
  await page.keyboard.press('Escape');
  await page.getByTestId('studio-canvas').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+z');
  await expect(page.locator('.studio-page [data-frame-id="g1"] .zf-passage')).toHaveCount(total);
  expect(errors).toEqual([]);
  await context.close();
});

test('Passages shown can be set by hand, and clearing it shows the whole group', async () => {
  const { page, context } = await open(browser, url('/zines'));
  const gid = await bigGroup(page, 40);
  await zineWith(page, [groupFrame(gid, { limit: 5, size: 2.2 })]);
  const passages = page.locator('.studio-page [data-frame-id="g1"] .zf-passage');
  await expect(passages).toHaveCount(5);
  await selectFrame(page, 'g1');
  await page.getByTestId('panel-details').click();
  const field = page.getByTestId('passages-shown').locator('input');
  await field.fill('9');
  await field.press('Enter');
  await expect(passages).toHaveCount(9);
  await field.fill('999');
  await field.press('Enter');
  await expect(passages).toHaveCount(30); // at or above the group's size: every passage again
  await context.close();
});

const FORMATS: [string, J][] = [
  ['mini8 A4', { format: 'mini8', page_size: 'A4' }],
  ['two_sheet16 A4', { format: 'two_sheet16', page_size: 'A4' }],
  ['reader A6', { format: 'reader', page_size: 'A6' }],
];
for (const theme of ['light', 'night'] as const)
  for (const [name, over] of FORMATS)
    test(`Fit text finds the largest size that fits: group, Context and text frames, ${name}, ${theme}`, async () => {
      const { page, context, errors } = await open(browser, url('/zines'), undefined, theme);
      const gid = await bigGroup(page, 12);
      const vid = await poemVariant(page, 14);
      const lay = (
        await api<any>(page, 'GET', '/v2/zines/layouts?width_mm=69&height_mm=94.5')
      ).json.layouts.find((x: J) => x.id === 'context');
      const poem = lay.frames.map((f: J) =>
        f.type === 'composition'
          ? { ...f, variant_id: vid, revision: null, size: 1.6 }
          : { ...f, size: 6.5, align: false },
      );
      const text = {
        ...base('t1', 'text', { x: 0.05, y: 0.05, w: 0.9, h: 0.3 }),
        delta: {
          text: 'If I could see you in a year, I would wind the months in balls. '.repeat(4),
          runs: [],
        },
        size: 6,
      };
      const cases: [string, J[], string][] = [
        ['group', [groupFrame(gid, { box: { x: 0.05, y: 0.05, w: 0.9, h: 0.9 }, size: 7 })], 'g1'],
        ['text', [text], 't1'],
        ['Context', poem, poem.find((f: J) => f.type === 'comp_context').id],
        [
          'Context passages',
          poem.map((f: J) => (f.type === 'comp_context' ? { ...f, view: 'passages', size: 8 } : f)),
          poem.find((f: J) => f.type === 'comp_context').id,
        ],
      ];
      for (const [what, frames, id] of cases) {
        await zineWith(page, frames, over);
        const box = frameBox(page, id);
        await expect(box, what).toHaveAttribute('data-fit-overflow', 'true');
        await selectFrame(page, id);
        await page.getByTestId('fit-text').click();
        await expect(box, what).toHaveAttribute('data-fit-overflow', 'false');
        expect(await couldBeLarger(page, id), `${what} is not at the largest size that fits`).toBe(
          false,
        );
      }
      expect(errors).toEqual([]);
      await context.close();
    });

const LINES = [
  'The grey harbour keeps a patient lantern',
  'Salt gathers on the pale window',
  'A quiet engine turns beneath the harbour',
  'Rain follows the grey road home',
  'The orchard hums with rain and salt',
  'An engine keeps the hour',
  'The patient lantern glows all night',
];
const POEM28 = Array.from({ length: 28 }, (_, i) => LINES[i % LINES.length]).join('\n');

async function poemVariant(page: Page, marks: number): Promise<string> {
  return page.evaluate(
    async ({ poem, marks }) => {
      const j = async (u: string, init?: RequestInit) => (await fetch(u, init)).json();
      const post = (u: string, b: unknown) =>
        fetch(u, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(b),
        });
      const t = (
        await (
          await post('/v2/texts', {
            title: 'Twenty-eight',
            authors: ['A. Poet'],
            text: poem,
            detect_pages: false,
          })
        ).json()
      ).text;
      const v = (
        await (
          await post(`/v2/texts/${t.id}/variants`, { name: 'Long', group_id: 'grp_mock_rain' })
        ).json()
      ).variant;
      // each swap changes the text, so the next word is looked for in the text as it now stands (a word per line)
      let done = 0;
      for (let ln = 0; ln < 28 && done < marks; ln++) {
        const now = (await j(`/v2/variants/${v.id}`)).variant;
        const from =
          (now.current_text as string).split('\n').slice(0, ln).join('\n').length + (ln ? 1 : 0);
        const re =
          /\b(harbour|lantern|salt|window|orchard|rain|engine|road|hour|night|grey|patient|quiet|pale)\b/i;
        const m = re.exec((now.current_text as string).slice(from));
        if (!m) continue;
        const start = from + m.index;
        const r = await post(`/v2/variants/${v.id}/cycle`, {
          expected_revision: now.revision,
          char_start: start,
          char_end: start + m[0].length,
          group_id: 'grp_mock_rain',
          direction: 'next',
        });
        if (r.ok) done += 1;
      }
      return v.id as string;
    },
    { poem: POEM28, marks },
  );
}

async function selectFrame(page: Page, id: string) {
  await page
    .locator(`.studio-page [data-frame-id="${id}"]`)
    .first()
    .click({ position: { x: 4, y: 4 } });
}

/** The poem's frame fits at a small size; its Context stands beside it with its own, bigger size and the rows flowing (a levelled Context is drawn at the poem's size). */
async function poemWithContext(page: Page, contextSize: number, over: J = {}) {
  const vid = await poemVariant(page, 14);
  const r = await api<any>(page, 'GET', '/v2/zines/layouts?width_mm=69&height_mm=94.5');
  const l = r.json.layouts.find((x: J) => x.id === 'context');
  const frames = l.frames.map((f: J) =>
    f.type === 'composition'
      ? { ...f, variant_id: vid, revision: null, size: 2.0 }
      : { ...f, size: contextSize, align: false, ...over },
  );
  await zineWith(page, frames);
  return frames as J[];
}

test('Context frame of a 28-line poem: Fit text finds the largest size that fits, and the page agrees', async () => {
  const { page, context } = await open(browser, url('/zines'));
  const frames = await poemWithContext(page, 6.5);
  const ctx = frames.find((f) => f.type === 'comp_context')!;
  const box = page.locator(`.studio-page [data-frame-id="${ctx.id}"] .zf-box`);
  await expect(box).toHaveAttribute('data-fit-overflow', 'true');
  await selectFrame(page, ctx.id);
  await page.getByTestId('fit-text').click();
  await expect(page.getByText('The text does not fit, even this small')).toHaveCount(0);
  await expect(box).toHaveAttribute('data-fit-overflow', 'false');
  const size = Number(await box.getAttribute('data-fit-size'));
  expect(size).toBeGreaterThan(2.04); // not the 4 pt floor: it is the largest that fits
  expect(size).toBeLessThan(6.5);
  // and the rows really end inside the frame
  const ends = await page.evaluate((id) => {
    const b = document.querySelector<HTMLElement>(`.studio-page [data-frame-id="${id}"] .zf-box`)!;
    const al = b.querySelector<HTMLElement>('.zc-aligned, .zc-sentences')!;
    return { rows: al.offsetHeight, frame: b.clientHeight };
  }, ctx.id);
  expect(ends.rows).toBeLessThanOrEqual(ends.frame + 1);
  await context.close();
});

/** The print route (what the PDF is made from) draws the frame at the size the studio showed, with nothing cut off. */
async function printAgrees(page: Page, zineId: string, id: string, studioSize: number) {
  await page.evaluate((i) => {
    delete (window as any).__speculatePrint; // the signal of an earlier visit
    window.location.hash = `#/print/zine/${i}?scale=1`;
  }, zineId);
  await page.waitForFunction(() => (window as any).__speculatePrint?.ready === true, undefined, {
    timeout: 20_000,
  });
  const printed = await page.evaluate((id) => {
    const box = document.querySelector<HTMLElement>(`.print-page [data-frame-id="${id}"] .zf-box`)!;
    const flow = box.querySelector<HTMLElement>('.zf-flow')!;
    return {
      size: Number(box.dataset.fitSize),
      overflow: box.dataset.fitOverflow,
      cutOff: flow.offsetHeight - box.clientHeight,
      overflowCount: (window as any).__speculatePrint.overflow as number,
    };
  }, id);
  expect(printed.overflow).toBe('false');
  expect(printed.overflowCount).toBe(0);
  expect(Math.abs(printed.size - studioSize)).toBeLessThan(0.03);
  expect(printed.cutOff).toBeLessThanOrEqual(1);
}

test('The printed page matches the studio: fitted Context rows and a limited group are not cut off', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const gid = await bigGroup(page, 40);
  const zineId = await zineWith(page, [
    groupFrame(gid, { limit: 4, size: 2.4, box: { x: 0.05, y: 0.04, w: 0.9, h: 0.5 } }),
  ]);
  await expect(frameBox(page, 'g1')).toHaveAttribute('data-fit-overflow', 'false');
  const size = Number(await frameBox(page, 'g1').getAttribute('data-fit-size'));
  await printAgrees(page, zineId, 'g1', size);
  const frames = await poemWithContext(page, 6.5);
  const ctx = frames.find((f) => f.type === 'comp_context')!;
  await selectFrame(page, ctx.id);
  await page.getByTestId('fit-text').click();
  await expect(frameBox(page, ctx.id)).toHaveAttribute('data-fit-overflow', 'false');
  const fitted = Number(await frameBox(page, ctx.id).getAttribute('data-fit-size'));
  const id = await page.evaluate(() => window.location.hash.split('/').pop()!);
  // the print route reads the saved zine: wait until the fitted size has been saved
  await expect
    .poll(async () => {
      const z = (await api<any>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
      return z.pages[0].frames.find((f: J) => f.id === ctx.id).size;
    })
    .toBeCloseTo(fitted, 1);
  await printAgrees(page, id, ctx.id, fitted);
  expect(errors).toEqual([]);
  await context.close();
});

test('A Context frame whose rows cannot stay level with its poem says so, and offers to stop lining them up', async () => {
  const { page, context } = await open(browser, url('/zines'));
  const vid = await poemVariant(page, 14);
  const lay = (
    await api<any>(page, 'GET', '/v2/zines/layouts?width_mm=69&height_mm=94.5')
  ).json.layouts.find((x: J) => x.id === 'context');
  // the poem itself runs far below its frame, and its Context stands beside it
  const frames = lay.frames.map((f: J) =>
    f.type === 'composition'
      ? { ...f, variant_id: vid, revision: null, size: 3.4, overflow: true }
      : { ...f, size: 3.4 },
  );
  await zineWith(page, frames);
  const ctx = frames.find((f: J) => f.type === 'comp_context');
  const box = frameBox(page, ctx.id);
  await expect(box).toHaveAttribute('data-fit-overflow', 'true');
  await selectFrame(page, ctx.id);
  await page.getByTestId('fit-text').click();
  await expect(page.getByText('The text does not fit, even this small')).toBeVisible();
  await expect(page.getByText(/Stop lining the rows up/)).toBeVisible(); // the message names it
  await page.getByRole('button', { name: 'Stop lining rows up' }).click();
  await expect(box).toHaveAttribute('data-fit-overflow', 'false');
  await context.close();
});

test('An auto-fit Context frame settles at the largest size that fits by itself', async () => {
  const { page, context } = await open(browser, url('/zines'));
  const frames = await poemWithContext(page, 6.5, { fit: 'auto', max_size: 6.5, min_size: 1.5 });
  const ctx = frames.find((f) => f.type === 'comp_context')!;
  const box = frameBox(page, ctx.id);
  await expect(box).toHaveAttribute('data-fit-overflow', 'false');
  const size = Number(await box.getAttribute('data-fit-size'));
  expect(size).toBeLessThan(6.5);
  expect(size).toBeGreaterThan(1.5);
  expect(await couldBeLarger(page, ctx.id)).toBe(false);
  await context.close();
});

test('The print route reports a Context that does not fit only once its rows have settled', async () => {
  const { page, context } = await open(browser, url('/zines'));
  const frames = await poemWithContext(page, 6.5); // overflows: the rows beside the poem are too tall
  const ctx = frames.find((f) => f.type === 'comp_context')!;
  await expect(frameBox(page, ctx.id)).toHaveAttribute('data-fit-overflow', 'true');
  const id = await page.evaluate(() => window.location.hash.split('/').pop()!);
  await page.evaluate((i) => (window.location.hash = `#/print/zine/${i}?scale=1`), id);
  await page.waitForFunction(() => (window as any).__speculatePrint?.ready === true, undefined, {
    timeout: 20_000,
  });
  const reported = await page.evaluate(() => (window as any).__speculatePrint.overflow as number);
  await page.waitForTimeout(1500);
  const later = await page.evaluate(
    () => document.querySelectorAll('.print-page [data-fit-overflow="true"]').length,
  );
  expect(later).toBe(1);
  expect(reported).toBe(later); // the signal that tells the PDF to go was given too early
  await context.close();
});

for (const theme of ['light', 'night'] as const)
  for (const width of [1440, 1100, 960])
    test(`screens: the way out of a group that cannot fit, and a fitted Context, ${theme} ${width}`, async () => {
      const { page, context } = await open(
        browser,
        url('/zines'),
        { width, height: width === 960 ? 700 : 900 },
        theme,
      );
      const tag = `${theme}-${width}`;
      const gid = await bigGroup(page, 40);
      // not the whole page: the toolbar needs room beside the frame, as it always does
      await zineWith(page, [groupFrame(gid, { box: { x: 0.05, y: 0.12, w: 0.9, h: 0.75 } })]);
      await selectFrame(page, 'g1');
      await page.getByTestId('fit-text').click();
      await expect(page.getByRole('button', { name: /Show the first \d+ passages/ })).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/f75-group-way-out-${tag}.png` });
      expect(await overlapReport(page, '[data-testid="studio"]'), `${tag} group`).toEqual([]);
      await page.getByRole('button', { name: /Show the first \d+ passages/ }).click();
      await page.getByTestId('panel-details').click();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${SHOTS}/f75-group-limited-${tag}.png` });
      expect(await overlapReport(page, '[data-testid="studio"]'), `${tag} details`).toEqual([]);
      const frames = await poemWithContext(page, 6.5);
      const ctx = frames.find((f) => f.type === 'comp_context')!;
      await selectFrame(page, ctx.id);
      await page.getByTestId('fit-text').click();
      await expect(frameBox(page, ctx.id)).toHaveAttribute('data-fit-overflow', 'false');
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${SHOTS}/f75-context-fitted-${tag}.png` });
      expect(await overlapReport(page, '[data-testid="studio"]'), `${tag} context`).toEqual([]);
      await context.close();
    });
