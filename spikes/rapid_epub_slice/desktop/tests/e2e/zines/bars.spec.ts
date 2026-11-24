/* eslint-disable @typescript-eslint/no-explicit-any */
// Release polish R7 in a real browser against the in-page mock: one design for every bar (one control height, one icon
// size, one alignment), the frame panels (Colour, Alignment, Properties) that stay on the screen and keep their size at
// every canvas zoom, free font sizes that survive save, reload, Undo and print, metadata switches, Word style, and a
// "newer version" that never sits on the page.
import { expect, test, type Browser, type Page } from '@playwright/test';
import fs from 'node:fs';
import { api, launch, newZine, open, overlapReport, SHOTS, startDev, useTheme } from './harness';
import type { DevServer } from './harness';
import { port } from '../../../scripts/test-env.mjs';

let dev: DevServer;
let browser: Browser;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  dev = await startDev(port('zines'), true);
  browser = await launch();
  fs.mkdirSync(SHOTS, { recursive: true });
});
test.afterAll(async () => {
  await browser?.close();
  dev?.stop();
});

type J = Record<string, any>;
const url = (hash: string) => `${dev.url}/#${hash}`;
const BAR_H = 32;
const BAR_ICON = 18;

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
const text = (id: string, box: J, t = 'Text', extra: J = {}): J => ({
  ...base(id, 'text', box, 'Text'),
  delta: { text: t, runs: [] },
  ...textOpts(extra),
});
const rect = (id: string, box: J): J => ({
  ...base(id, 'shape', box, 'Rectangle'),
  kind: 'rect',
  fill: '#222222',
  stroke: null,
  stroke_w: 0,
});
const composition = (
  id: string,
  box: J,
  variant: string,
  revision: number | null,
  extra: J = {},
): J => ({
  ...base(id, 'composition', box, 'Composition'),
  variant_id: variant,
  revision,
  page: 0,
  show_marks: false,
  show_title: false,
  replaced_words: false,
  ...textOpts(extra),
});

async function setPages(page: Page, id: string, frames: J[][]): Promise<void> {
  const z = (await api<{ zine: J }>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  const pages = frames.map((f, i) => ({
    ...z.pages[i],
    frames: f.map((fr, k) => ({ ...fr, z: k })),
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
  const b = await frame(page, id).boundingBox();
  if (!b) throw new Error(`frame ${id} is not visible`);
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
}
async function saved(page: Page) {
  await expect(page.getByTestId('save-state')).toHaveAttribute('data-state', 'saved', {
    timeout: 6000,
  });
}
async function zine(page: Page, id: string): Promise<J> {
  return (await api<{ zine: J }>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
}
/** What a reload does to the studio: it loads the saved zine again. */
async function leaveAndReturn(page: Page, id: string) {
  await page.evaluate(() => (window.location.hash = '#/zines'));
  await page.waitForSelector('.zcover');
  await studio(page, id);
}
async function setZoom(page: Page, zoom: number) {
  await page.evaluate(async (z) => {
    const path = '/src/features/zines/store.ts';
    const m = (await import(/* @vite-ignore */ path)) as J;
    m.useView.getState().set({ zoom: z, fitted: false });
  }, zoom);
  await page.waitForTimeout(250);
}
async function aVariant(page: Page): Promise<string> {
  const texts = (await api<{ texts: { id: string }[] }>(page, 'GET', '/v2/texts')).json.texts;
  const detail = (
    await api<{ text: { variants: { id: string }[] } }>(page, 'GET', `/v2/texts/${texts[0]!.id}`)
  ).json.text;
  return detail.variants[0]!.id;
}

const BOX = { x: 0.15, y: 0.3, w: 0.7, h: 0.3 };

/** Everything the one bar design promises, measured on what is on the screen. */
async function barReport(page: Page) {
  return page.evaluate(
    ({ H, ICON }) => {
      const bad: string[] = [];
      const bars = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[data-testid="context-toolbar"], [data-testid="tool-palette"], .studio-inspector .studio-row',
        ),
      );
      const sizes = new Set<number>();
      const icons = new Set<number>();
      for (const bar of bars) {
        const controls = Array.from(
          bar.querySelectorAll<HTMLElement>(
            'button, [role="combobox"], input:not([type="range"]):not([type="checkbox"])',
          ),
        ).filter((e) => {
          const r = e.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden';
        });
        const centres: number[] = [];
        for (const c of controls) {
          const r = c.getBoundingClientRect();
          const name =
            c.getAttribute('aria-label') ?? c.textContent?.trim().slice(0, 20) ?? c.tagName;
          // the bar's own scroll area and the tool palette column are checked by height only
          sizes.add(Math.round(r.height * 10) / 10);
          if (Math.abs(r.height - H) > 0.6) bad.push(`${name}: height ${r.height}`);
          for (const svg of Array.from(c.querySelectorAll<SVGElement>('svg.sp-icon'))) {
            const w = svg.getBoundingClientRect().width;
            icons.add(Math.round(w * 10) / 10);
            if (Math.abs(w - ICON) > 0.6) bad.push(`${name}: icon ${w}`);
          }
          if (bar.getAttribute('data-testid') !== 'tool-palette')
            centres.push(r.top + r.height / 2);
        }
        if (centres.length && Math.max(...centres) - Math.min(...centres) > 1.5)
          bad.push(`controls are not on one line: ${centres.map((n) => Math.round(n)).join(',')}`);
      }
      return { bad, sizes: [...sizes], icons: [...icons], bars: bars.length };
    },
    { H: BAR_H, ICON: BAR_ICON },
  );
}

test('bars: every control on the toolbar, text bar, tool palette and inspector is 32 px tall with an 18 px icon, on one line', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const vid = await aVariant(page);
  const id = await newZine(page, { title: 'Bars' });
  await setPages(page, id, [
    [
      text('t', { x: 0.1, y: 0.05, w: 0.8, h: 0.15 }, 'Hello bars'),
      composition('c', { x: 0.1, y: 0.25, w: 0.8, h: 0.3 }, vid, null, { size: 3 }),
      rect('r', { x: 0.1, y: 0.6, w: 0.3, h: 0.2 }),
    ],
  ]);
  await studio(page, id);
  const seen: string[] = [];
  for (const theme of ['light', 'night'] as const) {
    await useTheme(page, theme);
    for (const [what, pick] of [
      ['text', () => clickFrame(page, 't')],
      ['composition', () => clickFrame(page, 'c')],
      ['shape', () => clickFrame(page, 'r')],
      [
        'several',
        async () => {
          await clickFrame(page, 't');
          await frame(page, 'r').click({ modifiers: ['Shift'] });
        },
      ],
    ] as const) {
      await pick();
      await expect(page.getByTestId('context-toolbar')).toBeVisible();
      const rep = await barReport(page);
      expect(rep.bad, `${what} (${theme})`).toEqual([]);
      expect(rep.bars).toBeGreaterThanOrEqual(2); // the toolbar and the tool palette
      seen.push(`${what}/${theme}: heights ${rep.sizes} icons ${rep.icons}`);
      await page.screenshot({ path: `${SHOTS}/bars-${what}-${theme}.png` });
    }
  }
  expect(seen.length).toBe(8);
  expect(errors).toEqual([]);
  await context.close();
});

test('frame panels: Colour, Alignment, Properties and Show stay on the screen, keep their size at 25 % and 400 %, at 960x600', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), { width: 960, height: 600 });
  const vid = await aVariant(page);
  const id = await newZine(page, { title: 'Panels' });
  await setPages(page, id, [
    [
      text('t', { x: 0.1, y: 0.05, w: 0.8, h: 0.15 }, 'Hello panels'),
      composition('c', BOX, vid, null, { size: 3 }),
    ],
  ]);
  await studio(page, id);
  const widths: Record<string, number[]> = {};
  for (const zoom of [0.25, 1, 4]) {
    await setZoom(page, zoom);
    for (const [fid, panels] of [
      ['c', ['Colour', 'Alignment', 'Properties', 'Show or hide details']],
      ['t', ['Colour', 'Alignment', 'Properties']],
    ] as const) {
      // select through the store: at 25 % and 400 % the frame can be tiny or off the canvas
      await page.evaluate(async (f) => {
        const path = '/src/features/zines/store.ts';
        const m = (await import(/* @vite-ignore */ path)) as J;
        m.useDoc.getState().select([f]);
      }, fid);
      await expect(page.getByTestId('context-toolbar')).toBeVisible();
      for (const name of panels) {
        const trigger = page
          .getByTestId('context-toolbar')
          .getByRole('button', { name, exact: true })
          .first();
        if (!(await trigger.isVisible())) continue;
        await trigger.click();
        const pop = page.locator('.sp-popover.studio-bar-pop').first();
        await expect(pop, `${name} at ${zoom}`).toBeVisible();
        await page.waitForTimeout(250); // the pop-in animation scales it for a moment
        const b = (await pop.boundingBox())!;
        const vp = page.viewportSize()!;
        expect(b.x, `${name} at ${zoom}`).toBeGreaterThanOrEqual(-0.5);
        expect(b.y, `${name} at ${zoom}`).toBeGreaterThanOrEqual(-0.5);
        expect(b.x + b.width, `${name} at ${zoom}`).toBeLessThanOrEqual(vp.width + 0.5);
        expect(b.y + b.height, `${name} at ${zoom}`).toBeLessThanOrEqual(vp.height + 0.5);
        (widths[name] ??= []).push(Math.round(b.width));
        if (zoom === 1 && fid === 'c')
          await page.screenshot({ path: `${SHOTS}/panel-${name.replace(/\W+/g, '-')}-960.png` });
        await page.keyboard.press('Escape');
        await expect(
          page.locator('.sp-popover.studio-bar-pop'),
          `${name} at ${zoom} closes with Escape`,
        ).toHaveCount(0);
      }
    }
  }
  // one size at every zoom
  for (const [name, w] of Object.entries(widths)) expect(new Set(w).size, `${name}: ${w}`).toBe(1);
  expect(errors).toEqual([]);
  await context.close();
});

test('font size: any size from 1 to 999 pt is kept through save, reload, Undo and print, for text and composition frames', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const vid = await aVariant(page);
  const id = await newZine(page, { title: 'Sizes' });
  await setPages(page, id, [
    [
      text('t', { x: 0.1, y: 0.05, w: 0.8, h: 0.15 }, 'Hello sizes', { size: 4 }),
      composition('c', { x: 0.1, y: 0.4, w: 0.8, h: 0.4 }, vid, null, { size: 3 }),
    ],
  ]);
  await studio(page, id);
  const box = page.getByRole('textbox', { name: 'Font size in points' });
  const ptOf = async (fid: string) => {
    const f = (await zine(page, id)).pages[0].frames.find((x: J) => x.id === fid);
    return (f.size * 105 * 72) / 2540;
  };
  for (const [fid, typed] of [
    ['t', '3.5'],
    ['c', '2.25'],
  ] as const) {
    await clickFrame(page, fid);
    await box.fill(typed);
    await box.press('Enter');
    await saved(page);
    expect(await ptOf(fid)).toBeCloseTo(Number(typed), 3);
    await expect(box).toHaveValue(typed);
    // Undo walks it back, and Redo returns it
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Control+z');
    await expect
      .poll(async () => Math.abs((await ptOf(fid)) - Number(typed)))
      .toBeGreaterThan(0.01);
    await page.keyboard.press('Control+Shift+z');
    await expect.poll(async () => Math.abs((await ptOf(fid)) - Number(typed))).toBeLessThan(0.001);
    // plus steps one point from the typed value, not to a usual size
    await page.getByRole('button', { name: 'Larger' }).click();
    await saved(page);
    expect(await ptOf(fid)).toBeCloseTo(Number(typed) + 1, 3);
    await page.getByRole('button', { name: 'Smaller' }).click();
    await saved(page);
    expect(await ptOf(fid)).toBeCloseTo(Number(typed), 3);
  }
  // leave and come back (the in-page mock keeps what was saved, a page reload would empty it): still 3.5 and 2.25
  await leaveAndReturn(page, id);
  await clickFrame(page, 't');
  await expect(box).toHaveValue('3.5');
  await clickFrame(page, 'c');
  await expect(box).toHaveValue('2.25');
  // print: the same renderer draws 2.25 pt and 3.5 pt, exactly
  await page.evaluate((i) => (window.location.hash = `#/print/zine/${i}`), id);
  await page.waitForSelector('[data-testid="print-zine"] .zf-poem');
  const px = await page.evaluate(() => {
    const get = (sel: string) =>
      Number.parseFloat(getComputedStyle(document.querySelector(sel)!).fontSize);
    return {
      t: get('.print-page [data-frame-id="t"] .zf-flow'),
      c: get('.print-page [data-frame-id="c"] .zf-flow'),
    };
  });
  expect(px.t).toBeCloseTo((3.5 * 96) / 72, 1);
  expect(px.c).toBeCloseTo((2.25 * 96) / 72, 1);
  expect(errors).toEqual([]);
  await context.close();
});

test('font size: the size of single words is exact too', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const id = await newZine(page, { title: 'Word sizes' });
  await setPages(page, id, [
    [text('t', { x: 0.1, y: 0.1, w: 0.8, h: 0.3 }, 'Hello brave world', { size: 4.2 })],
  ]);
  await studio(page, id);
  await page.mouse.dblclick(
    ...(await (async () => {
      const b = (await frame(page, 't').boundingBox())!;
      return [b.x + 12, b.y + 12] as [number, number];
    })()),
  );
  await expect(page.locator('.ProseMirror')).toBeFocused();
  await page.keyboard.press('Control+a');
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toBe('Hello brave world');
  const box = page.getByRole('textbox', { name: 'Font size in points' });
  await box.fill('7.35');
  await box.press('Enter');
  await expect(box).toHaveValue('7.35');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  // the edit ends, and one save follows the debounce
  await expect
    .poll(async () => (await zine(page, id)).pages[0].frames[0].delta.runs[0]?.size_mult ?? 0, {
      timeout: 12_000,
      intervals: [500],
    })
    .toBeGreaterThan(0);
  const f = (await zine(page, id)).pages[0].frames[0];
  const mult = f.delta.runs[0].size_mult as number;
  const framePt = (f.size * 105 * 72) / 2540;
  expect(mult * framePt).toBeCloseTo(7.35, 2);
  // it survives leaving the studio and coming back, and the page draws it
  await leaveAndReturn(page, id);
  const drawn = await page.evaluate(() => {
    const span = document.querySelector<HTMLElement>(
      '.studio-page.is-active [data-frame-id="t"] .zf-flow span',
    );
    return span ? Number.parseFloat(getComputedStyle(span).fontSize) : -1;
  });
  const zoom = Number(await page.getByTestId('studio-canvas').getAttribute('data-zoom'));
  expect(drawn).toBeGreaterThan(0);
  expect(drawn / (96 / 72)).toBeCloseTo(7.35, 1); // computed font-size is in CSS px of the unscaled page
  void zoom;
  expect(errors).toEqual([]);
  await context.close();
});

test('details: Title, Author and Source switch on and off, are saved, and the page and print show exactly those', async () => {
  const { page, context, errors } = await open(browser, url('/zines'));
  const texts = (await api<{ texts: { id: string; title: string }[] }>(page, 'GET', '/v2/texts'))
    .json.texts;
  await api(page, 'PATCH', `/v2/texts/${texts[0]!.id}`, { authors: ['Ada Quill'] });
  const vid = await aVariant(page);
  const id = await newZine(page, { title: 'Details' });
  await setPages(page, id, [
    [composition('c', { x: 0.1, y: 0.1, w: 0.8, h: 0.6 }, vid, null, { size: 3 })],
  ]);
  await studio(page, id);
  await clickFrame(page, 'c');
  const meta = (kind: string) => frame(page, 'c').locator(`[data-meta="${kind}"]`);
  await expect(meta('author')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show or hide details' }).click();
  const panel = page.getByRole('dialog', { name: 'Show or hide details' });
  await panel.getByRole('switch', { name: 'Author' }).click();
  await panel.getByRole('switch', { name: 'Source' }).click();
  await panel.getByRole('switch', { name: 'Title' }).click();
  await expect(meta('author')).toHaveText('Ada Quill');
  await expect(meta('source')).toHaveText(texts[0]!.title);
  await expect(frame(page, 'c').locator('.zf-title')).toHaveCount(1);
  await page.screenshot({ path: `${SHOTS}/details-panel-light.png` });
  await page.keyboard.press('Escape');
  await saved(page);
  const f = (await zine(page, id)).pages[0].frames[0];
  expect([f.show_author, f.show_source, f.show_title]).toEqual([true, true, true]);
  await page.evaluate((i) => (window.location.hash = `#/print/zine/${i}`), id);
  await page.waitForSelector('[data-testid="print-zine"] .zf-poem');
  await expect(page.locator('.print-page [data-meta="author"]')).toHaveText('Ada Quill');
  await expect(page.locator('.print-page [data-meta="source"]')).toHaveText(texts[0]!.title);
  // hide again: gone from the page and from print
  await studio(page, id);
  await clickFrame(page, 'c');
  await page.getByRole('button', { name: 'Show or hide details' }).click();
  await page
    .getByRole('dialog', { name: 'Show or hide details' })
    .getByRole('switch', { name: 'Author' })
    .click();
  await expect(meta('author')).toHaveCount(0);
  expect(errors).toEqual([]);
  await context.close();
});

test('effects: the button says what it is, the sheet has the full Compose controls with live presets, and the app theme is not touched', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const vid = await aVariant(page);
  const id = await newZine(page, { title: 'Effects' });
  await setPages(page, id, [
    [composition('c', { x: 0.1, y: 0.1, w: 0.8, h: 0.5 }, vid, null, { size: 3.4 })],
  ]);
  await studio(page, id);
  await clickFrame(page, 'c');
  for (const theme of ['light', 'night'] as const) {
    await useTheme(page, theme);
    const button = page.getByTestId('word-style');
    await expect(button).toContainText('Effects:');
    await expect(button.locator('svg')).toBeVisible();
    await button.click();
    const sheet = page.getByRole('dialog', { name: 'Effects' });
    await expect(sheet.locator('.cmp-fx__chip')).not.toHaveCount(0);
    for (const t of ['Word highlight', 'Text', 'Experimental', 'Layout behaviour'])
      await expect(sheet.getByText(t, { exact: true }).first()).toBeVisible();
    // the source passages have their own tab
    await sheet.getByRole('tab', { name: /Context/ }).click();
    await expect(sheet.getByText('Source passages', { exact: true }).first()).toBeVisible();
    await sheet.getByRole('tab', { name: /Composition/ }).click();
    await sheet.locator('.cmp-fx__chip').last().click();
    await expect(sheet.locator('.cmp-fx__chip.is-on')).toHaveCount(1);
    await page.screenshot({ path: `${SHOTS}/effects-sheet-${theme}.png` });
    await saved(page);
    const f = (await zine(page, id)).pages[0].frames[0];
    expect(f.block.effects.preset).toBeTruthy();
    await sheet.getByTestId('word-style-reset').click();
    await expect(sheet.locator('.cmp-fx__chip.is-on')).toHaveCount(0);
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toHaveCount(0);
  }
  expect(errors).toEqual([]);
  await context.close();
});

test('newer version: nothing is written over the page; Match Compose in the toolbar and the inspector update it', async () => {
  const { page, context, errors } = await open(browser, url('/zines'), {
    width: 1440,
    height: 900,
  });
  const vid = await aVariant(page);
  const v0 = (await api<{ variant: J }>(page, 'GET', `/v2/variants/${vid}`)).json.variant;
  await api(page, 'POST', `/v2/variants/${vid}/edit`, {
    expected_revision: v0.revision,
    char_start: 0,
    char_end: 3,
    replacement: 'Zzz',
  });
  const id = await newZine(page, { title: 'Quiet' });
  await setPages(page, id, [
    [composition('old', { x: 0.1, y: 0.1, w: 0.8, h: 0.5 }, vid, v0.revision, { size: 3 })],
  ]);
  await studio(page, id);
  await expect(page.getByText('Newer version', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('match-compose')).toHaveCount(0); // not selected: nothing at all
  await clickFrame(page, 'old');
  await expect(page.getByTestId('match-compose')).toHaveAttribute('data-matched', 'false');
  await expect(page.getByText('Newer version', { exact: true })).toHaveCount(0);
  await page.getByTestId('match-compose').click();
  await expect(frame(page, 'old').locator('.zf-poem')).toContainText('Zzz');
  await expect(page.getByTestId('match-compose')).toHaveAttribute('data-matched', 'true');
  expect(errors).toEqual([]);
  await context.close();
});

test('screens: the bars and panels at 960 and 1440, light and night, at three zooms, with no overlaps', async () => {
  const problems: string[] = [];
  for (const size of [
    { width: 960, height: 600 },
    { width: 1440, height: 900 },
  ]) {
    const { page, context, errors } = await open(browser, url('/zines'), size);
    const vid = await aVariant(page);
    const id = await newZine(page, { title: 'Screens' });
    await setPages(page, id, [
      [
        text('t', { x: 0.1, y: 0.05, w: 0.8, h: 0.15 }, 'Screens'),
        composition('c', { x: 0.1, y: 0.3, w: 0.8, h: 0.4 }, vid, null, { size: 3 }),
      ],
    ]);
    await studio(page, id);
    for (const theme of ['light', 'night'] as const) {
      await useTheme(page, theme);
      for (const zoom of [0.25, 1, 4]) {
        await setZoom(page, zoom);
        await page.evaluate(async () => {
          const path = '/src/features/zines/store.ts';
          const m = (await import(/* @vite-ignore */ path)) as J;
          m.useDoc.getState().select(['c']);
        });
        await expect(page.getByTestId('context-toolbar')).toBeVisible();
        const rep = await overlapReport(page, '[data-testid="context-toolbar"]');
        problems.push(...rep.map((p) => `${size.width} ${theme} ${zoom}: ${p}`));
        await page.screenshot({ path: `${SHOTS}/screen-${size.width}-${theme}-${zoom * 100}.png` });
      }
    }
    expect(errors).toEqual([]);
    await context.close();
  }
  expect(problems).toEqual([]);
});
