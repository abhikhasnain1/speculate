import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openCompose, setTheme } from './helpers';

// A sentence with many words the mock lexicon can replace, so one sentence carries many citation numbers.
const STRESS =
  'The quiet grey harbour keeps a patient lantern above the pale water and the salt window hums with rain over the road.';

/** Type the stress sentence in Edit mode, then replace every word that has candidates in Swap mode. */
async function stressSentence(page: Page): Promise<void> {
  await page.getByRole('radio', { name: 'Edit text' }).click();
  const pm = page.locator('[data-testid="compose-sheet"] .ProseMirror');
  await pm.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type(STRESS);
  await page.waitForTimeout(2200);
  await page.getByRole('radio', { name: 'Swap words' }).click();
  await pm.focus();
  await page.keyboard.press('Control+Home');
  for (let i = 0; i < 22; i++) {
    await page.keyboard.press('Enter');
    await page.waitForTimeout(100);
    await page.keyboard.press('ArrowRight');
  }
  await expect.poll(() => page.locator('.fx-mark').count()).toBeGreaterThanOrEqual(10);
  await page.keyboard.press('Escape');
}

const drawerOf = (page: Page) => page.getByRole('dialog', { name: 'Effects' });

async function openDrawer(page: Page) {
  await page.keyboard.press('Control+e');
  const drawer = drawerOf(page);
  await drawer.waitFor();
  return drawer;
}

async function openSection(page: Page, name: string) {
  const toggle = drawerOf(page)
    .getByRole('button', { name: new RegExp(`^${name}`, 'i') })
    .first();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
}

async function setField(page: Page, label: string, value: number | string) {
  const input = drawerOf(page).getByRole('spinbutton', { name: label, exact: true });
  await input.fill(String(value));
  await input.blur();
}

interface Box {
  l: number;
  t: number;
  r: number;
  b: number;
  what: string;
}

/** Every visible citation number (inline and margin) as a box, and the ones that fall outside a clipping ancestor. */
async function citationReport(page: Page, scope: string) {
  return page.evaluate((sel) => {
    const root = document.querySelector(sel)!;
    const boxes: Box[] = [];
    const clipped: string[] = [];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const add = (el: HTMLElement, what: string) => {
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || el.getAttribute('data-merge') === 'hide') return;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return; // in a collapsed section
      let right = r.right;
      if (el.classList.contains('fx-margin') && el.getAttribute('data-merge') === 'lead')
        right = r.left + Math.max(r.width, el.scrollWidth);
      const box = { l: r.left, t: r.top, r: right, b: r.bottom, what: `${what} ${el.textContent}` };
      boxes.push(box);
      if (box.l < -0.5 || box.r > vw + 0.5 || box.t < -0.5 || box.b > vh + 0.5) {
        // off the window: only a problem if the number is on screen's scrolled area; the sheet scrolls vertically
        if (box.l < -0.5 || box.r > vw + 0.5) clipped.push(`${box.what} leaves the window`);
      }
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const o = getComputedStyle(a);
        if (o.overflowX !== 'visible') {
          const ar = a.getBoundingClientRect();
          if (box.r > ar.right + 0.5 || box.l < ar.left - 0.5)
            clipped.push(`${box.what} is clipped by ${a.className || a.tagName}`);
        }
      }
    };
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('.fx-cite'))) add(el, 'cite');
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('.fx-margin')))
      add(el, 'margin');
    const overlaps: string[] = [];
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        if (a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5)
          overlaps.push(`${a.what} / ${b.what}`);
      }
    return { count: boxes.length, overlaps, clipped };
  }, scope);
}

for (const width of [960, 1440]) {
  for (const theme of ['light', 'night'] as const) {
    for (const style of ['cite_sup', 'cite_sub'] as const) {
      test(`citation numbers never overlap or clip: ${style} at ${width}px, ${theme}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 900 });
        await openCompose(page);
        await setTheme(page, theme);
        await stressSentence(page);
        const drawer = await openDrawer(page);
        await drawer.locator(`[role=radio][data-style="${style}"]`).first().click();
        await page.waitForTimeout(500);
        const sheet = await citationReport(page, '[data-testid="compose-sheet"]');
        expect(sheet.count).toBeGreaterThan(10);
        expect(sheet.overlaps).toEqual([]);
        expect(sheet.clipped).toEqual([]);
        // the drawer's own previews show the same numbers
        const previews = await citationReport(page, '.cmp-fx');
        expect(previews.overlaps).toEqual([]);
        expect(previews.clipped).toEqual([]);
        // every number is shown: the folded labels still list each one
        const nums = await page.evaluate(() => {
          const out = new Set<number>();
          for (const el of Array.from(
            document.querySelectorAll<HTMLElement>('[data-testid="compose-sheet"] .fx-cite'),
          ))
            out.add(Number(el.textContent));
          return out.size;
        });
        expect(nums).toBeGreaterThan(10);
      });
    }
  }
}

test('citation numbers stay apart at every zoom level', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCompose(page);
  await stressSentence(page);
  const drawer = await openDrawer(page);
  await drawer.locator('[role=radio][data-style="cite_sup"]').first().click();
  await page.keyboard.press('Escape');
  for (const zoom of [0.8, 1, 1.25, 1.5]) {
    await page.evaluate((z) => {
      (document.querySelector('[data-testid="compose-scroll"]') as HTMLElement).style.zoom =
        String(z);
    }, zoom);
    await page.waitForTimeout(400);
    const r = await citationReport(page, '[data-testid="compose-sheet"]');
    expect(r.overlaps, `zoom ${zoom}`).toEqual([]);
  }
});

/** Boxes of the highlights, and the line boxes of the other text, for "does anything overlap". */
async function textOverlaps(page: Page) {
  return page.evaluate(() => {
    const pm = document.querySelector('.ProseMirror')!;
    const marks = Array.from(pm.querySelectorAll<HTMLElement>('.fx-mark'));
    const rects = (el: Element) => Array.from(el.getClientRects());
    const markBoxes = marks.flatMap((m) => rects(m).map((r) => ({ r, m })));
    const hits: string[] = [];
    const walker = document.createTreeWalker(pm, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = n as Text;
      if (!t.data.trim() || t.parentElement?.closest('.fx-mark')) continue;
      const range = document.createRange();
      range.selectNodeContents(t);
      for (const tr of Array.from(range.getClientRects())) {
        if (tr.width < 1 || tr.height < 1) continue;
        for (const { r, m } of markBoxes) {
          // inset the text box by the line's own leading so touching boxes of neighbouring lines do not count
          const ix = Math.min(tr.right, r.right) - Math.max(tr.left, r.left);
          const iy = Math.min(tr.bottom - 2, r.bottom) - Math.max(tr.top + 2, r.top);
          if (ix > 1 && iy > 1) hits.push(`"${t.data.slice(0, 12)}" under "${m.textContent}"`);
        }
      }
    }
    for (let i = 0; i < markBoxes.length; i++)
      for (let j = i + 1; j < markBoxes.length; j++) {
        if (markBoxes[i]!.m === markBoxes[j]!.m) continue;
        const a = markBoxes[i]!.r;
        const b = markBoxes[j]!.r;
        const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ix > 1 && iy > 1)
          hits.push(`"${markBoxes[i]!.m.textContent}" over "${markBoxes[j]!.m.textContent}"`);
      }
    return hits;
  });
}

test('Keep text tidy: at extreme padding, margin and shadow no text overlaps; off, effects overlap', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCompose(page);
  await stressSentence(page);
  const drawer = await openDrawer(page);
  await drawer.locator('[role=radio][data-style="block"]').first().click();
  await openSection(page, 'Layout behaviour');
  const tidy = drawer.getByRole('switch', { name: 'Keep text tidy' });
  await expect(tidy).toHaveAttribute('aria-checked', 'true');
  await setField(page, 'Padding X', 0.8);
  await setField(page, 'Padding Y', 0.8);
  await setField(page, 'Margin X', 0.8);
  await setField(page, 'Margin Y', 0.8);
  await setField(page, 'Border width', 6);
  await setField(page, 'Shadow', 16);
  await page.waitForTimeout(500);
  expect(await textOverlaps(page)).toEqual([]);
  // the same extremes with the switch off: the highlights now run into the lines around them
  await tidy.click();
  await expect(tidy).toHaveAttribute('aria-checked', 'false');
  await page.waitForTimeout(500);
  expect((await textOverlaps(page)).length).toBeGreaterThan(0);
});

test('Keep text tidy also holds for wobble, jitter, roughness and misregistration', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCompose(page);
  await stressSentence(page);
  const drawer = await openDrawer(page);
  await drawer.locator('[role=radio][data-style="ink_bleed"]').first().click();
  await openSection(page, 'Experimental');
  await setField(page, 'Wobble', 6);
  await setField(page, 'Rotation jitter', 8);
  await setField(page, 'Misregistration X', 12);
  await setField(page, 'Misregistration Y', 12);
  await setField(page, 'Roughness', 100);
  await page.waitForTimeout(500);
  expect(await textOverlaps(page)).toEqual([]);
});

test('the drawer is sections with resets; values persist with the composition and apply to the sheet', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const ids = await openCompose(page);
  await stressSentence(page);
  const drawer = await openDrawer(page);
  for (const name of ['Word highlight', 'Text', 'Experimental', 'Layout behaviour'])
    await expect(drawer.getByRole('button', { name: new RegExp(`^${name}`) })).toBeVisible();

  await openSection(page, 'Text');
  await setField(page, 'Word spacing', 0.5);
  await setField(page, 'Weight', 600);
  await setField(page, 'Paragraph spacing', 1);
  await setField(page, 'Line spacing', 2);
  await setField(page, 'Kerning', 0.05);
  const sheet = page.locator('[data-testid="compose-sheet"]');
  await expect
    .poll(() => sheet.evaluate((el) => el.style.getPropertyValue('--fx-word-gap')))
    .toBe('0.5em');
  await expect.poll(() => sheet.evaluate((el) => getComputedStyle(el).fontWeight)).toBe('600');
  await drawer.locator('[role=radio][data-style="block"]').first().click();
  await openSection(page, 'Experimental');
  await setField(page, 'Grain', 40);
  await setField(page, 'Misregistration angle', 3);
  await setField(page, 'Padding X', 0.4);

  const stored = async () =>
    page.evaluate(async (vid) => {
      const v = (await (await fetch(`/v2/variants/${vid}`)).json()).variant;
      return v.format;
    }, ids.variantId);
  await expect
    .poll(async () => (await stored()).block.effects?.marks?.padX, { timeout: 6000 })
    .toBe(0.4);
  const f = await stored();
  expect(f.block.effects.marks).toMatchObject({ style: 'block', grain: 0.4, misAngle: 3 });
  expect(f.block.effects.text).toMatchObject({
    weight: 600,
    wordSpacing: 0.5,
    paragraphSpacing: 1,
  });
  await expect.poll(async () => (await stored()).block.leading, { timeout: 6000 }).toBe(2);
  expect((await stored()).block.tracking).toBe(0.05);

  // reset puts one section back, and only that one
  await drawer.getByRole('button', { name: 'Reset Experimental' }).click();
  await expect(drawer.getByRole('spinbutton', { name: 'Grain', exact: true })).toHaveValue('0');
  await expect(drawer.getByRole('spinbutton', { name: 'Padding X', exact: true })).toHaveValue(
    '0.40',
  );
  await drawer.getByRole('button', { name: 'Reset Text' }).click();
  await expect(drawer.getByRole('spinbutton', { name: 'Word spacing', exact: true })).toHaveValue(
    '0.14',
  );
  await expect(drawer.getByRole('spinbutton', { name: 'Line spacing', exact: true })).toHaveValue(
    '1.50',
  );
});

test('presets say what they do, each with a live sample, and can be saved with the text settings', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCompose(page);
  await stressSentence(page);
  const drawer = await openDrawer(page);
  for (const name of ['Quiet underline', 'Pink overprint', 'Struck through', 'Yellow bleed']) {
    const chip = drawer.getByRole('button', { name: new RegExp(name) });
    await expect(chip).toBeVisible();
    await expect(chip.locator('.fx-mark').first()).toBeVisible();
  }
  await expect(drawer.getByRole('button', { name: /^Riso$/ })).toHaveCount(0);
  await drawer.getByRole('button', { name: /Pink overprint/ }).click();
  await expect(
    page.locator('[data-testid="compose-sheet"] .fx-mark--riso_overprint').first(),
  ).toBeVisible();
  await openSection(page, 'Text');
  await setField(page, 'Word spacing', 0.4);
  await drawer.getByLabel('Preset name').fill('Loose pink');
  await drawer.getByRole('button', { name: 'Save preset' }).click();
  await drawer.getByRole('button', { name: /Quiet underline/ }).click();
  await expect(drawer.getByRole('spinbutton', { name: 'Word spacing', exact: true })).toHaveValue(
    '0.14',
  );
  await drawer.getByRole('button', { name: 'Loose pink', exact: true }).click();
  await expect(drawer.getByRole('spinbutton', { name: 'Word spacing', exact: true })).toHaveValue(
    '0.40',
  );
});
