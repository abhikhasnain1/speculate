import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { wordPoint } from './helpers';

// Package 5A: Next and Previous never stick, and one run of clicks on one word is one step of history. In a real
// browser against the mock (the engine has the same rules, tested in engine/tests/v2/test_swap_runs.py).

const PANEL = '[data-testid="compose-word-panel"]:not([hidden])';
const SHEET = '[data-testid="compose-sheet"] .ProseMirror';
const SETTLE = 450;
const TEXT =
  'The grey harbour walked home.\n\nA lantern keeps the towers and saw the lights.\n\nRain followed the road.';

async function openPoem(page: Page): Promise<void> {
  await page.goto('/#/texts');
  await page.waitForSelector('[data-testid="shell"], main, #root >> nth=0');
  await page.waitForTimeout(400);
  const textId = await page.evaluate(async (text) => {
    const r = await fetch('/v2/texts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Cycling poem', text, detect_pages: false }),
    });
    return (await r.json()).text.id as string;
  }, TEXT);
  const variantId = await page.evaluate(async (id) => {
    const r = await fetch(`/v2/texts/${id}/variants`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    return (await r.json()).variant.id as string;
  }, textId);
  await page.goto(`/#/compose/${textId}?variant=${variantId}&group=grp_mock_rain`);
  await page.waitForSelector(SHEET);
  await page.waitForTimeout(300);
}

const panel = (page: Page): Locator => page.locator(PANEL);
const marks = (page: Page): Locator => page.locator(`${SHEET} .fx-mark`);
const panelWord = (page: Page): Promise<string> =>
  panel(page).locator('.cmp-strip__cur').innerText();
const sheetText = (page: Page): Promise<string> => page.locator(SHEET).innerText();

async function rightClick(page: Page, word: string) {
  const p = await wordPoint(page, word);
  await page.mouse.click(p.x, p.y, { button: 'right' });
  await expect(panel(page)).toHaveCount(1);
}

/** Presses a panel button `steps` times; every press must change the word. */
async function walk(page: Page, name: string, steps: number): Promise<string[]> {
  const seen: string[] = [await panelWord(page)];
  for (let i = 0; i < steps; i++) {
    const before = await panelWord(page);
    await panel(page).getByRole('button', { name }).click();
    await expect
      .poll(() => panelWord(page), { timeout: 3000, message: `${name} #${i + 1} after ${before}` })
      .not.toBe(before);
    seen.push(await panelWord(page));
  }
  return seen;
}

test('Next and Previous in the word panel always move, through every candidate and the original', async ({
  page,
}) => {
  await openPoem(page);
  await rightClick(page, 'harbour');
  const fwd = await walk(page, 'Next candidate', 24);
  expect(fwd.slice(1)).toContain('harbour'); // the original comes round again
  const back = await walk(page, 'Previous candidate', 24);
  expect(back.slice(1)).toContain('harbour');
  // every other stop is a candidate seen once per lap
  const lap = fwd.slice(0, fwd.indexOf('harbour', 1) + 1);
  expect(new Set(lap.slice(0, -1)).size).toBe(lap.length - 1);
});

test('the keyboard never sticks either: Enter goes on, Shift+Enter goes back', async ({ page }) => {
  await openPoem(page);
  await rightClick(page, 'harbour');
  await page.locator(SHEET).focus();
  const words: string[] = [];
  for (let i = 0; i < 14; i++) {
    const before = await panelWord(page);
    await page.keyboard.press('Enter');
    await expect.poll(() => panelWord(page), { timeout: 3000 }).not.toBe(before);
    words.push(await panelWord(page));
  }
  for (let i = 0; i < 14; i++) {
    const before = await panelWord(page);
    await page.keyboard.press('Shift+Enter');
    await expect.poll(() => panelWord(page), { timeout: 3000 }).not.toBe(before);
  }
  expect(new Set(words).size).toBeGreaterThan(5);
});

test('Keep the form never sticks', async ({ page }) => {
  await openPoem(page);
  await rightClick(page, 'walked');
  const toggle = page.getByTestId('compose-language-toggle');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await page.getByRole('switch', { name: 'Keep the form' }).click();
  const fwd = await walk(page, 'Next candidate', 14);
  expect(fwd.slice(1)).toContain('walked');
  await walk(page, 'Previous candidate', 14);
});

test('a run of clicks on one word is one Undo; another word in between makes two', async ({
  page,
}) => {
  await openPoem(page);
  const original = await sheetText(page);
  await rightClick(page, 'harbour');
  await walk(page, 'Next candidate', 5);
  await expect(marks(page)).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.locator(SHEET).focus();
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(SETTLE);
  expect(await sheetText(page)).toBe(original);
  await expect(marks(page)).toHaveCount(0);
  // two different words are two steps
  await rightClick(page, 'harbour');
  await walk(page, 'Next candidate', 3);
  const afterFirst = await sheetText(page);
  await page.keyboard.press('Escape');
  await rightClick(page, 'towers');
  await walk(page, 'Next candidate', 3);
  await page.keyboard.press('Escape');
  await page.locator(SHEET).focus();
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(SETTLE);
  expect(await sheetText(page)).toBe(afterFirst);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(SETTLE);
  expect(await sheetText(page)).toBe(original);
});

test('a run that comes back to the word it began with leaves nothing to undo', async ({ page }) => {
  await openPoem(page);
  await rightClick(page, 'harbour');
  await panel(page).getByRole('button', { name: 'Next candidate' }).click();
  await expect.poll(() => panelWord(page)).not.toBe('harbour');
  await panel(page).getByRole('button', { name: 'Previous candidate' }).click();
  await expect.poll(() => panelWord(page)).toBe('harbour');
  await page.waitForTimeout(SETTLE);
  await expect(marks(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo' }).first()).toBeDisabled();
});
