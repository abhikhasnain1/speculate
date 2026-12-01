import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openCompose, wordPoint } from './helpers';

// Zoom (25% to 800%, anchored on the pointer, sharp at every level) and paper sizes saved per composition.

const SHEET = '[data-testid="compose-sheet"]';

const zoomBox = (page: Page) => page.getByRole('textbox', { name: 'Zoom percentage' });
async function setZoom(page: Page, percent: string) {
  await zoomBox(page).fill(percent);
  await zoomBox(page).press('Enter');
}
const sheetBox = async (page: Page) => (await page.locator(SHEET).boundingBox())!;
const zoomOf = (page: Page) => page.locator(SHEET).getAttribute('data-zoom').then(Number);
async function pickPaper(page: Page, label: string | RegExp) {
  await page.getByRole('combobox', { name: 'Paper size' }).click();
  await page.getByRole('option', { name: label }).click();
}

test('zoom controls: a typed percentage, buttons, Fit width, 25% to 800%', async ({ page }) => {
  await openCompose(page);
  await expect(zoomBox(page)).toHaveValue('100%');
  await setZoom(page, '150');
  await expect(zoomBox(page)).toHaveValue('150%');
  expect(await zoomOf(page)).toBeCloseTo(1.5, 3);
  await setZoom(page, '5'); // below the smallest: held at 25%
  await expect(zoomBox(page)).toHaveValue('25%');
  await expect(page.getByRole('button', { name: 'Zoom out' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await setZoom(page, '9999');
  await expect(zoomBox(page)).toHaveValue('800%');
  await expect(page.getByRole('button', { name: 'Zoom in' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await setZoom(page, 'nonsense');
  await expect(zoomBox(page)).toHaveValue('800%');
  await setZoom(page, '100');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(zoomBox(page)).toHaveValue('110%');
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await expect(zoomBox(page)).toHaveValue('90%');
  // Fit width: the sheet fills the room the scroll area gives it
  await page.getByRole('button', { name: 'Fit width' }).click();
  const room = await page.getByTestId('compose-scroll').evaluate((el) => {
    const cs = getComputedStyle(el);
    return el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  });
  expect(Math.abs((await sheetBox(page)).width - room)).toBeLessThan(2);
});

test('Ctrl+plus, Ctrl+minus, Ctrl+0 and Ctrl+1 zoom the sheet, not the interface', async ({
  page,
}) => {
  await openCompose(page);
  const bar = page.locator('.cmp-bar');
  const barBefore = await bar.boundingBox();
  const prefsBefore = await page.evaluate(() => localStorage.getItem('speculate.prefs.v1'));
  await page.locator('[data-testid="compose-sheet"] .ProseMirror').focus();
  await page.keyboard.press('Control+=');
  await expect(zoomBox(page)).toHaveValue('110%');
  await page.keyboard.press('Control+Shift+=');
  await expect(zoomBox(page)).toHaveValue('125%');
  await page.keyboard.press('Control+-');
  await page.keyboard.press('Control+-');
  await expect(zoomBox(page)).toHaveValue('100%');
  await page.keyboard.press('Control+-');
  await expect(zoomBox(page)).toHaveValue('90%');
  await page.keyboard.press('Control+1');
  await expect(zoomBox(page)).toHaveValue('100%');
  await page.keyboard.press('Control+0');
  const fit = await zoomOf(page);
  expect(fit).not.toBe(1);
  for (let i = 0; i < 40; i++) await page.keyboard.press('Control+=');
  await expect(zoomBox(page)).toHaveValue('800%');
  for (let i = 0; i < 40; i++) await page.keyboard.press('Control+-');
  await expect(zoomBox(page)).toHaveValue('25%');
  // the interface did not change size
  expect(await bar.boundingBox()).toEqual(barBefore);
  expect(await page.evaluate(() => localStorage.getItem('speculate.prefs.v1'))).toBe(prefsBefore);
  expect(await page.evaluate(() => document.documentElement.style.zoom)).toBe('');
});

test('Ctrl+wheel zooms about the pointer, and a plain wheel only scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  await openCompose(page);
  await setZoom(page, '200');
  // a word in the middle of the visible sheet
  const target = 'tide';
  await page.evaluate((w) => {
    const walker = document.createTreeWalker(
      document.querySelector('.ProseMirror')!,
      NodeFilter.SHOW_TEXT,
    );
    const sc = document.querySelector('[data-testid="compose-scroll"]') as HTMLElement;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = n as Text;
      const i = t.data.indexOf(w);
      if (i === -1) continue;
      const r = document.createRange();
      r.setStart(t, i);
      r.setEnd(t, i + w.length);
      const b = r.getBoundingClientRect();
      const s = sc.getBoundingClientRect();
      sc.scrollLeft += b.left - (s.left + s.width / 2);
      sc.scrollTop += b.top - (s.top + s.height / 2);
      return;
    }
  }, target);
  const before = await wordPoint(page, target);
  await page.mouse.move(before.x, before.y);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -300);
  await page.keyboard.up('Control');
  await expect.poll(() => zoomOf(page)).toBeGreaterThan(2.2);
  const after = await wordPoint(page, target);
  expect(Math.abs(after.x - before.x)).toBeLessThan(8);
  expect(Math.abs(after.y - before.y)).toBeLessThan(8);
  // and out again, still about the pointer
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, 500);
  await page.mouse.wheel(0, 500);
  await page.keyboard.up('Control');
  await expect.poll(() => zoomOf(page)).toBeLessThan(1.9);
  // a plain wheel scrolls and leaves the zoom alone
  const z = await zoomOf(page);
  const top = await page.getByTestId('compose-scroll').evaluate((el) => el.scrollTop);
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(150);
  expect(await zoomOf(page)).toBe(z);
  expect(await page.getByTestId('compose-scroll').evaluate((el) => el.scrollTop)).toBeGreaterThan(
    top,
  );
});

test('the text is laid out at its zoom, never scaled as a picture, so it stays sharp', async ({
  page,
}) => {
  await openCompose(page);
  const metrics = () =>
    page.evaluate(() => {
      const sheet = document.querySelector('[data-testid="compose-sheet"]') as HTMLElement;
      const p = sheet.querySelector('.ProseMirror p') as HTMLElement;
      const cs = getComputedStyle(sheet);
      const line = p.getBoundingClientRect();
      return {
        transform: cs.transform,
        willChange: cs.willChange,
        filter: cs.filter,
        sheetWidth: sheet.getBoundingClientRect().width,
        lineHeight: line.height,
        textWidth: line.width,
      };
    });
  const at100 = await metrics();
  expect(at100.transform).toBe('none');
  for (const [pct, k] of [
    ['50', 0.5],
    ['400', 4],
  ] as const) {
    await setZoom(page, pct);
    const m = await metrics();
    // no transform, no filter, no will-change: the browser lays the real text out at this size
    expect(m.transform).toBe('none');
    expect(m.filter).toBe('none');
    expect(m.willChange).toBe('auto');
    // the layout itself scales exactly: same line breaks, k times the size
    expect(m.sheetWidth / at100.sheetWidth).toBeCloseTo(k, 1);
    expect(m.lineHeight / at100.lineHeight).toBeCloseTo(k, 1);
    expect(m.textWidth / at100.textWidth).toBeCloseTo(k, 1);
  }
});

test('words still click, cycle and take effects at 50%, 100% and 400%', async ({ page }) => {
  await openCompose(page);
  let marks = 0;
  /** Scrolls the sheet so `w` is in the middle of the window. */
  const centre = (w: string) =>
    page.evaluate((w) => {
      const walker = document.createTreeWalker(
        document.querySelector('.ProseMirror')!,
        NodeFilter.SHOW_TEXT,
      );
      const sc = document.querySelector('[data-testid="compose-scroll"]') as HTMLElement;
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const t = n as Text;
        const i = t.data.indexOf(w);
        if (i === -1) continue;
        const r = document.createRange();
        r.setStart(t, i);
        r.setEnd(t, i + w.length);
        const b = r.getBoundingClientRect();
        const s = sc.getBoundingClientRect();
        sc.scrollLeft += b.left - (s.left + s.width / 2);
        sc.scrollTop += b.top - (s.top + s.height / 2);
        return;
      }
    }, w);
  const words = { '50': 'salt', '400': 'window', '100': '' } as Record<string, string>;
  for (const pct of ['50', '400', '100']) {
    const word = words[pct] || 'tide';
    await setZoom(page, pct);
    await centre(word);
    const p = await wordPoint(page, word);
    await page.mouse.click(p.x, p.y);
    if (words[pct])
      await expect(page.locator('.fx-mark'), `${pct}%`).toHaveCount(++marks, { timeout: 4000 });
    else await page.waitForTimeout(600);
    // hit-testing agrees with where the word is drawn: the hover underline is on that word
    // (centred first: at 400% a longer swapped word can push the line, and the word, out of view)
    await centre('kept');
    const q = await wordPoint(page, 'kept');
    await page.mouse.move(q.x, q.y);
    await expect(page.locator('.cmp-word--hover'), `hover at ${pct}%`).toHaveCount(1);
    expect(await page.locator('.cmp-word--hover').innerText()).toContain('kept');
  }
});

test('zoom is remembered when another text is opened and this one returns', async ({ page }) => {
  await openCompose(page);
  await setZoom(page, '175');
  await page.goto('/#/texts');
  await page.goBack();
  await page.waitForSelector(`${SHEET} .ProseMirror`);
  await expect(zoomBox(page)).toHaveValue('175%');
});

test('paper sizes: A3, A4, A5, A6, B5, US Letter, US Legal and Tabloid, with their dimensions', async ({
  page,
}) => {
  await openCompose(page);
  await page.getByRole('combobox', { name: 'Paper size' }).click();
  const options = page.getByRole('option');
  await expect(options).toHaveText([
    'Window width',
    'A3 · 297 × 420 mm',
    'A4 · 210 × 297 mm',
    'A5 · 148 × 210 mm',
    'A6 · 105 × 148 mm',
    'B5 · 176 × 250 mm',
    'US Letter · 215.9 × 279.4 mm',
    'US Legal · 215.9 × 355.6 mm',
    'Tabloid · 279.4 × 431.8 mm',
  ]);
  await page.keyboard.press('Escape');
});

test('each paper is drawn at its real size, portrait and landscape', async ({ page }) => {
  await openCompose(page);
  const mm = 96 / 25.4;
  const sizes: [string, number, number][] = [
    ['A3', 297, 420],
    ['A4', 210, 297],
    ['A5', 148, 210],
    ['A6', 105, 148],
    ['B5', 176, 250],
    ['US Letter', 215.9, 279.4],
    ['US Legal', 215.9, 355.6],
    ['Tabloid', 279.4, 431.8],
  ];
  await setZoom(page, '100');
  for (const [name, w, h] of sizes) {
    await pickPaper(page, new RegExp(`^${name} ·`));
    await expect(page.locator(SHEET)).toHaveAttribute('data-paper', /.+/);
    await expect
      .poll(async () => Math.round((await sheetBox(page)).width), { message: name })
      .toBe(Math.round(Math.round(w * mm)));
    const box = await sheetBox(page);
    expect(box.height).toBeGreaterThanOrEqual(Math.round(h * mm) - 1);
  }
  await pickPaper(page, /^A4 ·/);
  await page.getByRole('button', { name: /Portrait/ }).click();
  await expect(page.locator(SHEET)).toHaveAttribute('data-orientation', 'landscape');
  await expect(page.getByRole('combobox', { name: 'Paper size' })).toContainText('297 × 210 mm');
  await expect
    .poll(async () => Math.round((await sheetBox(page)).width))
    .toBe(Math.round(297 * mm));
  // the paper scales with the zoom like everything else
  await setZoom(page, '50');
  expect(Math.round((await sheetBox(page)).width)).toBe(Math.round((Math.round(297 * mm) * 1) / 2));
});

test('the paper is saved with the composition and restored on reopen; older ones keep their size', async ({
  page,
}) => {
  const ids = await openCompose(page);
  // an older composition has no paper: it keeps the free-width sheet it had
  await expect(page.locator(SHEET)).not.toHaveAttribute('data-paper', /.+/);
  await expect(page.getByRole('combobox', { name: 'Paper size' })).toContainText('Window width');
  const widthBefore = (await sheetBox(page)).width;
  await pickPaper(page, /^A5 ·/);
  await page.getByRole('button', { name: /Portrait/ }).click();
  await expect(page.locator(SHEET)).toHaveAttribute('data-orientation', 'landscape');
  // it is in the engine's format block for this variant
  await expect
    .poll(() =>
      page.evaluate(
        async (id) => (await (await fetch(`/v2/variants/${id}`)).json()).variant.format.block.paper,
        ids.variantId,
      ),
    )
    .toEqual({ size: 'a5', orientation: 'landscape' });
  // away and back: restored
  await page.goto('/#/texts');
  await page.waitForTimeout(300);
  await page.goto(`/#/compose/${ids.textId}?variant=${ids.variantId}`);
  await page.waitForSelector(`${SHEET} .ProseMirror`);
  await expect(page.locator(SHEET)).toHaveAttribute('data-paper', 'a5');
  await expect(page.locator(SHEET)).toHaveAttribute('data-orientation', 'landscape');
  await expect(page.getByRole('combobox', { name: 'Paper size' })).toContainText('A5 · 210 × 148');
  // another composition of the same text is untouched
  const other = await page.evaluate(async (tid) => {
    const d = (await (await fetch(`/v2/texts/${tid}`)).json()).text as {
      variants: { id: string; name: string }[];
    };
    return d.variants.find((x) => x.name === 'Manual edits')!.id;
  }, ids.textId);
  await page.goto(`/#/compose/${ids.textId}?variant=${other}`);
  await page.waitForSelector(`${SHEET} .ProseMirror`);
  await expect(page.locator(SHEET)).not.toHaveAttribute('data-paper', /.+/);
  expect(Math.abs((await sheetBox(page)).width - widthBefore)).toBeLessThan(2);
});

test('paper and zoom controls fit the foot at 960 px, and the page strip keeps working', async ({
  page,
}) => {
  await page.setViewportSize({ width: 960, height: 720 });
  await openCompose(page);
  const foot = page.locator('.cmp-foot');
  const over = await foot.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(over).toBeLessThanOrEqual(1);
  const r = (await page.getByTestId('compose-view').boundingBox())!;
  expect(r.x + r.width).toBeLessThanOrEqual(960);
  await expect(page.getByRole('button', { name: /^Page break\./ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Fit width' })).toBeVisible();
});
