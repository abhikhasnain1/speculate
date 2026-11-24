// Deleting a variant from the Texts inspector says so, in words, with an Undo that brings it back (w9/a).
import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, route: string) {
  await page.goto(`/#/${route}`);
  await page.waitForSelector(`[data-testid="screen-${route}"]`);
  await page.waitForSelector('.sp-row, .sp-empty');
}

test('deleting a variant shows a Moved to Trash notice with Undo, and Undo restores the row', async ({ page }) => {
  await open(page, 'texts');
  const withVariants = page.locator('.sp-row', { has: page.getByText(/\d+ variants?/) }).first();
  await withVariants.click();
  const insp = page.getByTestId('inspector-text');
  const del = insp.getByRole('button', { name: /^Delete / }).first();
  const label = (await del.getAttribute('aria-label'))!;
  const name = label.replace(/^Delete /, '');
  await del.click();
  await expect(page.getByText(`Moved “${name}” to Trash`)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
  await expect(insp.getByRole('button', { name: label })).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(insp.getByRole('button', { name: label })).toHaveCount(1);
});
