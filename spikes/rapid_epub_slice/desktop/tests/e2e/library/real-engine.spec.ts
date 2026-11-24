import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { startFakeEngine } from '../../../scripts/engine-harness.mjs';
import { launch, tmp } from '../helpers';

test('real engine: import a file from the sheet, tag it, delete to Trash and undo', async () => {
  test.setTimeout(180_000);
  const engine = await startFakeEngine();
  try {
    const dir = tmp('speculate-lib-');
    const file = path.join(dir, 'tide_notes.txt');
    fs.writeFileSync(
      file,
      'The tide keeps a slow ledger.\n\nGulls read it aloud at dawn.\n\nSalt dries on the page.',
    );
    const { app, page } = await launch({ SPECULATE_MOCK: '', SPECULATE_ENGINE_URL: engine.url });
    await expect(page.getByTestId('engine-status')).toHaveAttribute('data-phase', 'running');
    await page.evaluate(() => (window.location.hash = '#/sources'));
    await page.waitForSelector('[data-testid="screen-sources"]');
    await expect(page.getByText('No source texts yet')).toBeVisible();
    await page.getByRole('button', { name: 'Import', exact: true }).first().click();
    await page.getByLabel('Or type a path').fill(file);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('button', { name: 'Import', exact: true }).last().click();
    await expect(page.getByText('Review imported texts')).toBeVisible();
    await page.getByRole('button', { name: 'Done' }).click();
    const rows = page.locator('[role=gridcell]');
    await expect(rows).toHaveCount(1);
    await rows.first().click();
    const insp = page.getByTestId('inspector-source');
    await insp.getByRole('button', { name: 'Add tag' }).click();
    await page.getByRole('combobox', { name: 'New tag' }).fill('Sea');
    await page.keyboard.press('Enter');
    await expect(insp.getByRole('group', { name: /Tags of/ }).getByText('Sea')).toBeVisible();
    await insp.getByRole('button', { name: 'Delete' }).click();
    await expect(rows).toHaveCount(0);
    await page.getByRole('button', { name: /Undo/ }).click();
    await expect(rows).toHaveCount(1);
    await app.close();
  } finally {
    engine.stop();
  }
});
