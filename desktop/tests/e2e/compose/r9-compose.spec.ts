import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openCompose, wordPoint } from './helpers';

const PANEL = '[data-testid="compose-word-panel"]:not([hidden])';
const SHEET = '[data-testid="compose-sheet"] .ProseMirror';

const variantJson = (page: Page, id: string) =>
  page.evaluate(async (vid) => (await (await fetch(`/v2/variants/${vid}`)).json()).variant, id);

async function rightClick(page: Page, word: string) {
  const p = await wordPoint(page, word);
  await page.mouse.click(p.x, p.y, { button: 'right' });
}
async function leftClick(page: Page, word: string) {
  const p = await wordPoint(page, word);
  await page.mouse.click(p.x, p.y);
  await page.waitForTimeout(400);
}

test('focus mode never remounts the editor, and the sheet stays measured', async ({ page }) => {
  await openCompose(page);
  await page.evaluate(() => {
    (document.querySelector('.ProseMirror') as HTMLElement & { __kept?: boolean }).__kept = true;
  });
  await page.getByRole('button', { name: 'Focus', exact: true }).click();
  await page.waitForTimeout(500);
  await expect(page.locator('.sp-split__handle')).toBeHidden();
  expect(
    await page.evaluate(
      () => (document.querySelector('.ProseMirror') as HTMLElement & { __kept?: boolean }).__kept,
    ),
  ).toBe(true);
  // the hidden side pane takes no keyboard focus
  await expect(page.locator('.cmp-passages__list button').first()).toBeHidden();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await expect(page.locator('.sp-split__handle')).toBeVisible();
  expect(
    await page.evaluate(
      () => (document.querySelector('.ProseMirror') as HTMLElement & { __kept?: boolean }).__kept,
    ),
  ).toBe(true);
});

test('right-click on a swapped word opens the panel and the source passage, in the side pane', async ({
  page,
}) => {
  await openCompose(page);
  await leftClick(page, 'salt');
  await expect(page.locator('.fx-mark').first()).toBeVisible();
  const mark = await page.locator('.fx-mark').first().innerText();
  await rightClick(page, mark);
  await expect(page.locator(PANEL)).toBeVisible();
  // the side card is open with its surrounding passages
  await expect(page.locator('.cmp-card[data-expanded]').first()).toBeVisible();
  await expect(page.locator('.cmp-card__ctx').first()).toBeVisible();
  // an unswapped word: the panel opens, no card is forced open
  await rightClick(page, 'glass');
  await expect(page.locator(PANEL)).toBeVisible();
});

test('right-click in focus mode shows the source passage card inside the word panel', async ({
  page,
}) => {
  await openCompose(page);
  await leftClick(page, 'salt');
  const mark = await page.locator('.fx-mark').first().innerText();
  await page.getByRole('button', { name: 'Focus', exact: true }).click();
  await page.waitForTimeout(500);
  await rightClick(page, mark);
  await expect(page.locator(PANEL)).toBeVisible();
  const card = page.getByTestId('compose-word-source');
  await expect(card).toBeVisible();
  await expect(card.locator('.cmp-card__text')).toBeVisible();
  await expect(card.locator('.cmp-card__ctx')).toBeVisible();
  // the card stays inside the window
  const box = await page.locator(PANEL).boundingBox();
  const vp = page.viewportSize()!;
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height);
  // an unswapped word has no card
  await rightClick(page, 'glass');
  await expect(page.getByTestId('compose-word-source')).toHaveCount(0);
  await expect(page.locator(PANEL)).toBeVisible();
});

test('right-click on a word while editing opens the panel; a selection keeps the browser menu', async ({
  page,
}) => {
  await openCompose(page);
  await page.getByRole('radio', { name: 'Edit text' }).click();
  await page.locator(SHEET).click();
  await rightClick(page, 'glass');
  await expect(page.locator(PANEL)).toBeVisible();
  // a drag-selection is left to the browser's own menu (cut, copy, paste)
  const a = await wordPoint(page, 'glass');
  await page.mouse.dblclick(a.x, a.y);
  await page.mouse.click(a.x, a.y, { button: 'right' });
  await expect(page.locator(PANEL)).toHaveCount(0);
});

// The session refuses an undo or redo its toolbar state calls impossible, and that state arrives a moment after the
// engine's answer, so a key waits for the button that shows it (under load the key used to beat the state).
const undoReady = (page: Page) =>
  expect(page.getByRole('button', { name: /^Undo/ }).first()).toBeEnabled();
const redoReady = (page: Page) =>
  expect(page.getByRole('button', { name: /^Redo/ }).first()).toBeEnabled();

test('redo: Ctrl+Shift+Z and Ctrl+Y put back what Ctrl+Z took away', async ({ page }) => {
  const ids = await openCompose(page);
  await page.getByRole('radio', { name: 'Edit text' }).click();
  const pm = page.locator(SHEET);
  await pm.click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('brand new ');
  await expect
    .poll(async () => (await variantJson(page, ids.variantId)).current_text, { timeout: 6000 })
    .toContain('brand new');
  await undoReady(page);
  await page.keyboard.press('Control+z');
  await expect
    .poll(async () => (await variantJson(page, ids.variantId)).current_text, { timeout: 6000 })
    .not.toContain('brand new');
  await redoReady(page);
  await page.keyboard.press('Control+Shift+z');
  await expect
    .poll(async () => (await variantJson(page, ids.variantId)).current_text, { timeout: 6000 })
    .toContain('brand new');
  await undoReady(page);
  await page.keyboard.press('Control+z');
  await expect
    .poll(async () => (await variantJson(page, ids.variantId)).current_text, { timeout: 6000 })
    .not.toContain('brand new');
  await redoReady(page);
  await page.keyboard.press('Control+y');
  await expect
    .poll(async () => (await variantJson(page, ids.variantId)).current_text, { timeout: 6000 })
    .toContain('brand new');
  // the same keys work with the focus outside the sheet (on the page body)
  await undoReady(page);
  await page.keyboard.press('Control+z');
  await page.locator('body').click({ position: { x: 2, y: 2 } });
  await expect
    .poll(async () => (await variantJson(page, ids.variantId)).current_text, { timeout: 6000 })
    .not.toContain('brand new');
  await redoReady(page);
  await page.keyboard.press('Control+Shift+z');
  await expect
    .poll(async () => (await variantJson(page, ids.variantId)).current_text, { timeout: 6000 })
    .toContain('brand new');
});

test('cut, copy, paste and select all work in the edit sheet', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openCompose(page);
  await page.getByRole('radio', { name: 'Edit text' }).click();
  const pm = page.locator(SHEET);
  await pm.click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Shift+Control+ArrowRight');
  const first = (await page.evaluate(() => window.getSelection()?.toString() ?? '')).trim();
  expect(first.length).toBeGreaterThan(0);
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Control+v');
  await expect(pm).toContainText(first);
  const before = (await pm.innerText()).length;
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Shift+Control+ArrowRight');
  await page.keyboard.press('Control+x');
  await expect.poll(async () => (await pm.innerText()).length).toBeLessThan(before);
  await page.keyboard.press('Control+a');
  expect(
    (await page.evaluate(() => window.getSelection()?.toString() ?? '')).length,
  ).toBeGreaterThan(20);
});

test('redo in swap mode puts the swapped word and its mark back', async ({ page }) => {
  await openCompose(page);
  await leftClick(page, 'salt');
  const marks = page.locator('.fx-mark');
  await expect(marks.first()).toBeVisible();
  const swapped = await marks.first().innerText();
  await page.keyboard.press('Control+z');
  await expect(marks).toHaveCount(0, { timeout: 4000 });
  await page.keyboard.press('Control+Shift+z');
  await expect(marks.first()).toBeVisible({ timeout: 4000 });
  expect(await marks.first().innerText()).toBe(swapped);
  // the toolbar button says so too
  await page.keyboard.press('Control+z');
  await expect(marks).toHaveCount(0, { timeout: 4000 });
  await page.getByRole('button', { name: /^Redo/ }).first().click();
  await expect(marks.first()).toBeVisible({ timeout: 4000 });
});
