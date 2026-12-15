import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openCompose, setTheme } from './helpers';

async function markOne(page: Page) {
  const pm = page.locator('[data-testid="compose-sheet"] .ProseMirror');
  await pm.focus();
  await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Enter');
    try {
      await page.locator('.fx-mark').first().waitFor({ timeout: 800 });
      return;
    } catch {
      await page.keyboard.press('ArrowRight');
    }
  }
}

/** Counts pixels in a PNG that are close to `rgb` (decoded in the page). */
async function inkPixels(page: Page, png: Buffer, rgb: number[]): Promise<number> {
  return page.evaluate(
    async ({ b64, rgb }) => {
      const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
      const bmp = await createImageBitmap(blob);
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const g = c.getContext('2d')!;
      g.drawImage(bmp, 0, 0);
      const d = g.getImageData(0, 0, bmp.width, bmp.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4)
        if (
          Math.abs(d[i]! - rgb[0]!) +
            Math.abs(d[i + 1]! - rgb[1]!) +
            Math.abs(d[i + 2]! - rgb[2]!) <
          60
        )
          n++;
      return n;
    },
    { b64: png.toString('base64'), rgb },
  );
}

test('effect layers sit behind the glyphs and the glyphs stay legible, in both themes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openCompose(page);
  await markOne(page);
  await page.keyboard.press('Control+e');
  const drawer = page.getByRole('dialog', { name: 'Effects' });
  await drawer.waitFor();
  for (const theme of ['light', 'night'] as const) {
    await setTheme(page, theme);
    for (const style of ['riso_overprint', 'ink_bleed', 'block', 'rounded']) {
      await drawer.locator(`[role=radio][data-style="${style}"]`).first().click();
      await page.waitForTimeout(500);
      const mark = page.locator('[data-testid="compose-sheet"] .ProseMirror .fx-mark').first();
      const css = await mark.evaluate((el) => {
        const before = getComputedStyle(el, '::before');
        const own = getComputedStyle(el);
        return {
          zBefore: before.zIndex,
          content: before.content,
          left: Number.parseFloat(before.left),
          top: Number.parseFloat(before.top),
          position: own.position,
          zOwn: own.zIndex,
          filterOwn: own.filter,
          ink: own.color,
          blend: before.mixBlendMode,
        };
      });
      // the text run is above the effect layer: the layer is z-index -1 in the scope, the mark itself is not a stacking context
      if (style === 'riso_overprint' || style === 'ink_bleed') {
        expect(css.content, `${style} ${theme}`).not.toBe('none');
        expect(css.zBefore).toBe('-1');
        expect(css.position).toBe('relative');
        expect(css.zOwn).toBe('auto');
        expect(css.left).toBeLessThanOrEqual(0);
        expect(css.top).toBeLessThanOrEqual(0);
        expect(css.filterOwn, 'glyphs are never filtered').toBe('none');
      }
      if (style === 'riso_overprint')
        expect(css.blend).toBe(theme === 'night' ? 'screen' : 'multiply');
      // the glyphs are really painted: their ink colour appears in the word's pixels
      const box = (await mark.boundingBox())!;
      const shot = await page.screenshot({
        clip: { x: box.x - 4, y: box.y - 2, width: box.width + 8, height: box.height + 4 },
      });
      const rgb = (css.ink.match(/\d+/g) ?? []).slice(0, 3).map(Number);
      expect(await inkPixels(page, shot, rgb), `${style} ${theme}: glyph pixels`).toBeGreaterThan(
        25,
      );
    }
  }
});

test('the sheet has no inner frame, and focus is a quiet ring only for the keyboard', async ({
  page,
}) => {
  await openCompose(page);
  const pm = page.locator('[data-testid="compose-sheet"] .ProseMirror');
  await pm.click({ position: { x: 5, y: 5 } });
  const outline = await pm.evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(outline).toBe('none');
  const border = await pm.evaluate((el) => getComputedStyle(el).borderTopWidth);
  expect(border).toBe('0px');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(pm).toBeFocused();
  const shadow = await page
    .getByTestId('compose-sheet')
    .evaluate((el) => getComputedStyle(el).boxShadow);
  expect(shadow).toContain('2px');
});

test('a misregistered fill still covers its whole word (on a dark page a letter outside it would vanish)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await openCompose(page);
  await markOne(page);
  await page.keyboard.press('Control+e');
  const drawer = page.getByRole('dialog', { name: 'Effects' });
  await drawer.waitFor();
  await setTheme(page, 'night');
  for (const style of ['block', 'rounded', 'ink_bleed']) {
    await drawer.locator(`[role=radio][data-style="${style}"]`).first().click();
    const exp = drawer.getByRole('button', { name: /^Experimental/i }).first();
    if ((await exp.getAttribute('aria-expanded')) !== 'true') await exp.click();
    for (const [label, v] of [
      ['Misregistration X', 7],
      ['Misregistration Y', 4],
    ] as const) {
      const input = drawer.getByRole('spinbutton', { name: label, exact: true });
      await input.fill(String(v));
      await input.blur();
    }
    await page.waitForTimeout(500);
    const mark = page.locator('[data-testid="compose-sheet"] .ProseMirror .fx-mark').first();
    const r = await mark.evaluate((el) => {
      const b = getComputedStyle(el, '::before');
      return {
        left: Number.parseFloat(b.left),
        top: Number.parseFloat(b.top),
        right: Number.parseFloat(b.right),
        bottom: Number.parseFloat(b.bottom),
        transform: b.transform,
      };
    });
    // the layer reaches past every edge of the word and overhangs right and down by the misregistration
    expect(r.left, style).toBeLessThanOrEqual(0);
    expect(r.top, style).toBeLessThanOrEqual(0);
    expect(r.right, style).toBeLessThanOrEqual(-7);
    expect(r.bottom, style).toBeLessThanOrEqual(-4);
    expect(r.transform, `${style}: no slide`).not.toMatch(/matrix\(1, 0, 0, 1, [1-9]/);
  }
});
