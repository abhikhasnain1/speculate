import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openCompose, seedIds, wordPoint } from './helpers';

const PM = '[data-testid="compose-sheet"] .ProseMirror';

const variantJson = (page: Page, id: string) =>
  page.evaluate(async (vid) => (await (await fetch(`/v2/variants/${vid}`)).json()).variant, id);
const textJson = (page: Page, id: string) =>
  page.evaluate(async (tid) => (await (await fetch(`/v2/texts/${tid}`)).json()).text, id);

/** Makes every text edit take `ms` to reach the engine, so typing can happen while a save is in flight. */
async function slowEdits(page: Page, ms: number) {
  await page.addInitScript((delay) => {
    const w = window as unknown as { __edits: number; fetch: typeof fetch };
    w.__edits = 0;
    const real = w.fetch.bind(window);
    w.fetch = async (input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : `${input}`;
      if (
        init?.method === 'POST' &&
        /\/v2\/variants\/[^/]+\/edit$/.test(new URL(url, location.href).pathname)
      ) {
        w.__edits += 1;
        await new Promise((r) => setTimeout(r, delay));
      }
      return real(input, init);
    };
  }, ms);
}

async function editMode(page: Page) {
  await page.getByRole('radio', { name: 'Edit text' }).click();
  await page.locator(PM).click();
  await page.keyboard.press('Control+Home');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight'); // inside the first line, off any page edge
}

test('typing while a save is in flight is kept, and the caret stays put', async ({ page }) => {
  await slowEdits(page, 1500);
  const ids = await openCompose(page);
  // The last page, so that no text follows it: the mock does not shift its page breaks the way the engine does.
  for (let i = 0; i < 6; i++) await page.keyboard.press('Alt+ArrowRight');
  await editMode(page);
  await page.keyboard.type('AAA');
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __edits: number }).__edits), {
      timeout: 4000,
    })
    .toBe(1);
  await page.keyboard.type('BBB'); // the first save is still on its way
  await expect
    .poll(async () => (await variantJson(page, ids.variantId)).current_text, { timeout: 12_000 })
    .toContain('AAABBB');
  await page.waitForTimeout(400);
  await expect(page.locator(PM)).toContainText('AAABBB');
  await page.keyboard.type('C');
  await expect
    .poll(async () => (await variantJson(page, ids.variantId)).current_text, { timeout: 12_000 })
    .toContain('AAABBBC');
  await expect(page.locator(PM)).toContainText('AAABBBC');
});

test('typing is saved when the page changes inside the debounce window', async ({ page }) => {
  const ids = await openCompose(page);
  await editMode(page);
  await page.keyboard.type('PAGEWORD');
  await page.keyboard.press('Alt+ArrowRight');
  await expect(page.getByRole('button', { name: /^Page 2/ })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect
    .poll(async () => (await variantJson(page, ids.variantId)).current_text, { timeout: 6000 })
    .toContain('PAGEWORD');
});

test('typing is saved when Compose is left inside the debounce window', async ({ page }) => {
  const ids = await openCompose(page);
  await editMode(page);
  await page.keyboard.type('LEAVEWORD');
  await page.evaluate(() => {
    window.location.hash = '#/texts';
  });
  await expect
    .poll(async () => (await variantJson(page, ids.variantId)).current_text, { timeout: 6000 })
    .toContain('LEAVEWORD');
});

test('Export as text includes typing that has not been saved yet', async ({ page }) => {
  await slowEdits(page, 800);
  await openCompose(page);
  await editMode(page);
  await page.keyboard.type('EXPORTWORD');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'More Compose actions' }).click();
  await page.getByRole('menuitem', { name: 'Export as text' }).click();
  const file = await (await download).createReadStream();
  const chunks: Buffer[] = [];
  for await (const c of file) chunks.push(c as Buffer);
  expect(Buffer.concat(chunks).toString('utf8')).toContain('EXPORTWORD');
});

test('quick clicks on the Original make one variant', async ({ page }) => {
  await page.goto('/#/texts');
  await page.waitForTimeout(500);
  const ids = await seedIds(page);
  await page.goto(`/#/compose/${ids.textId}?variant=original&group=${ids.groupId}`);
  await expect(page.locator(PM)).toContainText('tide');
  const before = (await textJson(page, ids.textId)).variants.length;
  const words = (await page.locator(PM).innerText()).match(/[A-Za-z]{4,}/g) ?? [];
  const [a, b, c] = [...new Set(words)];
  for (const w of [a, b, c]) {
    const p = await wordPoint(page, w!);
    await page.mouse.click(p.x, p.y);
  }
  await expect
    .poll(async () => (await textJson(page, ids.textId)).variants.length, { timeout: 6000 })
    .toBe(before + 1);
  await page.waitForTimeout(1200);
  expect((await textJson(page, ids.textId)).variants.length).toBe(before + 1);
});

test('double-clicking a word cycles it twice and selects nothing', async ({ page }) => {
  const ids = await openCompose(page);
  const before = (await variantJson(page, ids.variantId)).revision;
  const word = ((await page.locator(PM).innerText()).match(/[A-Za-z]{6,}/g) ?? [])[0]!;
  const p = await wordPoint(page, word);
  await page.mouse.dblclick(p.x, p.y);
  expect(await page.evaluate(() => window.getSelection()?.toString().trim())).toBe('');
  expect(word.length).toBeGreaterThan(0);
  // each of the two clicks cycled the word, at once
  await expect
    .poll(async () => (await variantJson(page, ids.variantId)).revision, { timeout: 5000 })
    .toBe(before + 2);
});

test('Ctrl+Z and Alt+Arrow do nothing behind an open dialog', async ({ page }) => {
  const ids = await openCompose(page);
  await page.locator(PM).focus();
  await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 12 && !(await page.locator('.fx-mark').count()); i++) {
    await page.keyboard.press('Enter');
    await page.waitForTimeout(250);
    if (!(await page.locator('.fx-mark').count())) await page.keyboard.press('ArrowRight');
  }
  await expect(page.locator('.fx-mark').first()).toBeVisible();
  const before = (await variantJson(page, ids.variantId)).revision;
  await page.getByRole('button', { name: 'More Compose actions' }).click();
  await page.getByRole('menuitem', { name: 'Rename variant…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Rename variant' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Alt+ArrowRight');
  await page.waitForTimeout(500);
  expect((await variantJson(page, ids.variantId)).revision).toBe(before);
  // a dialog closes with its own button, not Escape
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Page 1/ })).toHaveAttribute(
    'aria-current',
    'page',
  );
});

test('closing Rename puts focus back on the sheet', async ({ page }) => {
  await openCompose(page);
  await page.getByRole('button', { name: 'More Compose actions' }).click();
  await page.getByRole('menuitem', { name: 'Rename variant…' }).click();
  await expect(page.getByRole('dialog', { name: 'Rename variant' })).toBeVisible();
  await page
    .getByRole('dialog', { name: 'Rename variant' })
    .getByRole('button', { name: 'Close' })
    .click();
  await expect(page.getByRole('dialog', { name: 'Rename variant' })).toHaveCount(0);
  await expect(page.locator(PM)).toBeFocused();
});

test('Escape in focus mode leaves the Effects drawer open, and the mode switch stays in reach', async ({
  page,
}) => {
  await openCompose(page);
  await page.getByRole('button', { name: 'Focus', exact: true }).click();
  await expect(page.locator('.cmp-bar')).toHaveCount(0);
  const mode = page.getByRole('radio', { name: 'Edit text' });
  await expect(mode).toBeVisible();
  await page.keyboard.press('Control+e');
  await expect(page.getByRole('dialog', { name: 'Effects' })).toBeVisible();
  // dismissal policy: a drawer closes only through its own Close button, never through Escape
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Effects' })).toBeVisible();
  await expect(page.locator('.cmp--focus')).toHaveCount(1);
  await page
    .getByRole('dialog', { name: 'Effects' })
    .getByRole('button', { name: 'Close' })
    .click();
  await expect(page.getByRole('dialog', { name: 'Effects' })).toHaveCount(0);
  await expect(page.locator('.cmp--focus')).toHaveCount(1);
  await mode.click();
  await expect(page.locator(PM)).toHaveAttribute('contenteditable', 'true');
  await page.keyboard.press('Escape');
  await expect(page.locator('.cmp--focus')).toHaveCount(0);
});
