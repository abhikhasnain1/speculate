import { expect, test } from '@playwright/test';
import { openCompose } from './helpers';

for (const width of [1100, 960]) {
  test(`the toolbar stays on one line at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    await openCompose(page);
    const h = await page.locator('.cmp-bar').evaluate((el) => el.getBoundingClientRect().height);
    expect(h).toBeLessThan(60);
    const overflow = await page
      .locator('.cmp-bar')
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

test('typing in Swap mode says to switch to Edit text, with the switch at hand', async ({
  page,
}) => {
  await openCompose(page);
  await page.locator('[data-testid="compose-sheet"] .ProseMirror').focus();
  await page.keyboard.type('x');
  const hint = page.getByTestId('compose-type-hint');
  await expect(hint).toContainText('Switch to Edit text to type');
  await hint.getByRole('button', { name: 'Edit text' }).click();
  await expect(page.getByRole('radio', { name: 'Edit text' })).toBeChecked();
});

test('under 1200 px the passages sit beside the text, which stays usable', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 720 });
  await openCompose(page);
  await page.keyboard.press('Control+p');
  await expect(page.getByRole('dialog', { name: 'Passages' })).toHaveCount(0);
  await expect(page.locator('.cmp-passages')).toBeVisible();
  await page.locator('[data-testid="compose-sheet"] .ProseMirror').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.cmp-word--focus')).toBeVisible();
});

test('a tab whose text was deleted closes itself with a note', async ({ page }) => {
  await openCompose(page);
  await page.evaluate(() =>
    sessionStorage.setItem(
      'speculate.compose.tabs',
      JSON.stringify([{ textId: 'txt_gone', title: 'Vanished' }]),
    ),
  );
  await page.goto('/#/compose/txt_gone');
  await page.reload();
  await expect(page).toHaveURL(/#\/texts/);
  await expect(page.getByLabel('Notifications')).toContainText(
    'was deleted, so its tab was closed',
  );
  const tabs = await page.evaluate(() => sessionStorage.getItem('speculate.compose.tabs'));
  expect(tabs).not.toContain('txt_gone');
});
