import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openCompose, wordPoint } from './helpers';

// R12 6A: alignment from the Effects drawer, the phrase right-click menu, and the fixed formatting bar.

const SHEET = '[data-testid="compose-sheet"] .ProseMirror';
const drawerOf = (page: Page) => page.getByRole('dialog', { name: 'Effects' });

async function dragWords(page: Page, from: string, to: string) {
  const a = await wordPoint(page, from);
  const b = await wordPoint(page, to);
  await page.mouse.move(a.x - 8, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, b.y, { steps: 6 });
  await page.mouse.move(b.x + 10, b.y, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(700);
}

test('D1: Alignment from the Effects drawer lays out the sheet and survives reopening', async ({
  page,
}) => {
  const ids = await openCompose(page);
  await page.keyboard.press('Control+e');
  await drawerOf(page).waitFor();
  const text = drawerOf(page).getByRole('button', { name: /^Text/i }).first();
  if ((await text.getAttribute('aria-expanded')) !== 'true') await text.click();
  await drawerOf(page).getByRole('radio', { name: 'Centre' }).click();
  await expect
    .poll(() =>
      page
        .locator(`${SHEET} p`)
        .first()
        .evaluate((p) => getComputedStyle(p).textAlign),
    )
    .toBe('center');
  await page.waitForTimeout(1200); // saved after its pause
  await page.goto('/#/texts');
  await page.waitForTimeout(500);
  await page.goto(`/#/compose/${ids.textId}?variant=${ids.variantId}`);
  await page.waitForSelector(SHEET);
  await page.waitForTimeout(600);
  await expect
    .poll(() =>
      page
        .locator(`${SHEET} p`)
        .first()
        .evaluate((p) => getComputedStyle(p).textAlign),
    )
    .toBe('center');
});

test('N3 and N4: a drag shows no floating bar; a right-click on it opens the phrase menu', async ({
  page,
}) => {
  await openCompose(page);
  const words = (await page.locator(`${SHEET} p`).first().innerText()).match(/[A-Za-z]{3,}/g)!;
  const [first, last] = [words[0]!, words[2]!];
  await dragWords(page, first, last);
  await expect(page.locator('.cmp-float')).toHaveCount(0);
  await expect(page.getByTestId('compose-formatbar')).toHaveCount(0);
  await expect(page.getByTestId('compose-phrase-panel')).toHaveCount(0); // nothing opens on a drag
  const p = await wordPoint(page, last);
  await page.mouse.click(p.x, p.y, { button: 'right' });
  const panel = page.getByTestId('compose-phrase-panel');
  await expect(panel).toBeVisible();
  await expect(panel.locator('.cmp-pp__tag')).toHaveCount(3);
  await expect(page.getByTestId('compose-phrase-summary')).not.toHaveText(
    'Looking in the passages…',
  );
  await expect(page.getByTestId('compose-phrase-summary')).toContainText(
    'No passage has a similar',
  );
  await expect(panel.getByRole('button', { name: 'Next similar structure' })).toBeDisabled();
  // it sits clear of the selected words
  const box = await panel.boundingBox();
  const sel = await page.evaluate(() => {
    const r = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
    return { top: r.top, bottom: r.bottom };
  });
  expect(box!.y >= sel.bottom - 1 || box!.y + box!.height <= sel.top + 1).toBe(true);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
});

test('N4: the formatting bar is in the same place while editing, and swap mode has none', async ({
  page,
}) => {
  await openCompose(page);
  await page.getByRole('radio', { name: 'Edit text' }).click();
  const bar = page.getByTestId('compose-formatbar');
  await expect(bar).toBeVisible();
  const before = await bar.boundingBox();
  await page.locator(SHEET).click();
  await page.keyboard.press('Control+a');
  await page.waitForTimeout(200);
  const after = await bar.boundingBox();
  expect(after!.y).toBe(before!.y);
  await expect(page.locator('.cmp-float')).toHaveCount(0);
  await page.getByRole('radio', { name: 'Swap words' }).click();
  await expect(bar).toHaveCount(0);
});

test('N3: the phrase menu names the structure, counts the similar ones and steps through them', async ({
  page,
}) => {
  await page.goto('/#/texts');
  await page.waitForSelector('[data-testid="shell"], main, #root >> nth=0');
  await page.waitForTimeout(400);
  const textId = await page.evaluate(async () => {
    const r = await fetch('/v2/texts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Phrase poem',
        text: 'The grey harbour walked home.\n\nRain followed the road.',
        detect_pages: false,
      }),
    });
    return (await r.json()).text.id as string;
  });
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
  await page.waitForTimeout(400);
  await dragWords(page, 'The', 'harbour');
  const p = await wordPoint(page, 'grey');
  await page.mouse.click(p.x, p.y, { button: 'right' });
  const panel = page.getByTestId('compose-phrase-panel');
  await expect(panel).toBeVisible();
  await expect(panel.locator('.cmp-pp__tag')).toHaveText(['determiner', 'adjective', 'noun']);
  await expect(page.getByTestId('compose-phrase-summary')).toContainText(/\d+ similar structure/);
  const next = panel.getByRole('button', { name: 'Next similar structure' });
  await next.click();
  await expect(page.getByTestId('compose-phrase-count')).toContainText('1 of');
  await expect(page.getByTestId('compose-phrase-match')).toBeVisible();
  await expect(page.locator('.fx-pass--focus, .fx-pass--pattern').first()).toBeVisible();
  await next.click();
  await expect(page.getByTestId('compose-phrase-count')).toContainText('2 of');
  await panel.getByRole('button', { name: 'Previous similar structure' }).click();
  await expect(page.getByTestId('compose-phrase-count')).toContainText('1 of');
  // a click elsewhere closes it
  const e = await page.getByTestId('compose-scroll').boundingBox();
  await page.mouse.click(e!.x + 10, e!.y + 160);
  await expect(panel).toHaveCount(0);
});
