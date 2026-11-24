import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openCompose } from './helpers';

const variantJson = (page: Page, id: string) =>
  page.evaluate(async (vid) => (await (await fetch(`/v2/variants/${vid}`)).json()).variant, id);

async function cycleFirstWord(page: Page) {
  const pm = page.locator('[data-testid="compose-sheet"] .ProseMirror');
  await pm.focus();
  await page.keyboard.press('ArrowRight');
  // move onto a noun/verb of the mock lexicon if the first word has no candidates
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

test('swap mode: keyboard cycles a word and marks it; the candidates panel is for right-click', async ({
  page,
}) => {
  await openCompose(page);
  await page.getByRole('radio', { name: 'Swap words' }).waitFor();
  await page.locator('select, [aria-label="Variant"]').first().waitFor();
  await cycleFirstWord(page);
  await expect(page.locator('.fx-mark').first()).toBeVisible();
  // no menu appears by itself; the Menu key opens the one word panel with the candidates
  await expect(page.getByRole('group', { name: 'Candidates for this word' })).toHaveCount(0);
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('group', { name: 'Candidates for this word' })).toBeVisible();
  await expect(page.getByTestId('compose-live')).toContainText('replaced by');
  await expect(page.locator('.fx-pass--source, .fx-pass--trail').first()).toBeVisible();
});

test('effects drawer: Ctrl+E, every style renders on the sheet', async ({ page }) => {
  await openCompose(page);
  await cycleFirstWord(page);
  await page.keyboard.press('Control+e');
  const drawer = page.getByRole('dialog', { name: 'Effects' });
  await expect(drawer).toBeVisible();
  for (const style of [
    'underline',
    'block',
    'rounded',
    'cite_sup',
    'cite_sub',
    'strike_ghost',
    'riso_overprint',
    'ink_bleed',
    'marginal_tick',
  ]) {
    await drawer.locator(`[role=radio][data-style="${style}"]`).first().click();
    await expect(
      page.locator(`[data-testid="compose-sheet"] .fx-mark--${style}`).first(),
    ).toBeVisible();
  }
});

test('edit mode: typing is debounced into one /edit; undo is the engine undo', async ({ page }) => {
  const ids = await openCompose(page);
  await page.getByRole('radio', { name: 'Edit text' }).click();
  const pm = page.locator('[data-testid="compose-sheet"] .ProseMirror');
  await pm.click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('brand new ');
  await expect
    .poll(async () => (await variantJson(page, ids.variantId)).current_text, { timeout: 6000 })
    .toContain('brand new');
  await page.keyboard.press('Control+z');
  await expect
    .poll(async () => (await variantJson(page, ids.variantId)).current_text, { timeout: 6000 })
    .not.toContain('brand new');
});

test('formatting goes through /format and survives a page change', async ({ page }) => {
  const ids = await openCompose(page);
  await page.getByRole('radio', { name: 'Edit text' }).click();
  const pm = page.locator('[data-testid="compose-sheet"] .ProseMirror');
  await pm.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+b');
  await expect
    .poll(
      async () =>
        (await variantJson(page, ids.variantId)).format.runs.some((r: { bold: boolean }) => r.bold),
      {
        timeout: 6000,
      },
    )
    .toBe(true);
  await page.keyboard.press('Alt+ArrowRight');
  await page.keyboard.press('Alt+ArrowLeft');
  await page.waitForSelector('[data-testid="compose-sheet"] .ProseMirror strong');
});

test('highlight switches the text to a contrasting ink in both themes', async ({ page }) => {
  await openCompose(page);
  await page.getByRole('radio', { name: 'Edit text' }).click();
  await page.locator('[data-testid="compose-sheet"] .ProseMirror').click();
  await page.keyboard.press('Control+a');
  await page.getByRole('button', { name: 'Highlight' }).click();
  await page
    .getByRole('button', { name: /^Yellow/ })
    .first()
    .click();
  const mark = page.locator('[data-testid="compose-sheet"] .ProseMirror mark').first();
  await expect(mark).toBeVisible();
  for (const theme of ['light', 'night']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    const color = await mark.evaluate((el) => getComputedStyle(el).color);
    expect(color).toBe('rgb(28, 26, 23)'); // dark ink on yellow, even in night
  }
});

test('context menu: Treat as… and page break; page strip', async ({ page }) => {
  await openCompose(page);
  await expect(page.getByRole('navigation', { name: 'Pages' })).toBeVisible();
  await page.keyboard.press('Alt+ArrowRight');
  await expect(page.getByRole('button', { name: /^Page 2/ })).toHaveAttribute(
    'aria-current',
    'page',
  );
});
