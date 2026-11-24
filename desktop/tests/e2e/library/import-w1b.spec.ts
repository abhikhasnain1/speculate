import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { startFakeEngine } from '../../../scripts/engine-harness.mjs';
import { launch, tmp } from '../helpers';

const prose = (word: string) =>
  `${word} walks the long grey shore beside the harbour wall, and the night tide keeps its slow ledger of salt.`;

/**
 * Release 0.9.1, package 1B, against the real engine: a folder of Markdown poems becomes texts (poet read from the
 * file), a folder of books is previewed before it is imported, details come in from a CSV file, and the embed sheet's
 * estimate counts the extracted text.
 */
test('real engine: poems from a folder, books from a folder with a preview, details from a CSV, estimate', async () => {
  test.setTimeout(240_000);
  const engine = await startFakeEngine();
  try {
    const root = tmp('speculate-w1b-');
    const poems = path.join(root, 'poems');
    fs.mkdirSync(path.join(poems, 'Amy Levy'), { recursive: true });
    fs.writeFileSync(
      path.join(poems, 'Amy Levy', '1889 - A London Plane-Tree.md'),
      '# A London Plane-Tree\n\n*Amy Levy*\n\nGreen is the plane-tree in the square,\nThe other trees are brown;\n\nThey droop and pine for country air;\nThe plane-tree loves the town.\n',
    );
    fs.writeFileSync(
      path.join(poems, 'Amy Levy', '1889 - Magdalen.md'),
      '# Magdalen\n\n*Amy Levy*\n\nMoonlight and sunlight, and the sound of rain.\n',
    );
    fs.writeFileSync(path.join(poems, 'cover.png'), 'x');
    const books = path.join(root, 'books');
    fs.mkdirSync(path.join(books, 'Mary Shelley'), { recursive: true });
    fs.writeFileSync(
      path.join(books, 'Mary Shelley', '1826 - The Last Man.txt'),
      `${prose('Lionel')}\n\n${prose('Adrian')}\n\nNo.\n\n${prose('Perdita')}`,
    );
    fs.writeFileSync(
      path.join(books, 'Mary Shelley', '1818 - Frankenstein.txt'),
      `${prose('Victor')}\n\n${prose('Walton')}`,
    );
    const catalog = path.join(root, 'catalog.csv');
    fs.writeFileSync(
      catalog,
      [
        'author,title,year,decade,gender,txt',
        'Mary Shelley,The Last Man,1826,1820s,female,books/Mary Shelley/1826 - The Last Man.txt',
        'Mary Shelley,Frankenstein,1818,1810s,female,books/Mary Shelley/1818 - Frankenstein.txt',
        'Nobody,Missing,1900,1900s,male,books/none.txt',
      ].join('\n'),
    );

    const { app, page } = await launch({ SPECULATE_MOCK: '', SPECULATE_ENGINE_URL: engine.url });
    await expect(page.getByTestId('engine-status')).toHaveAttribute('data-phase', 'running');

    // ---- Texts: Markdown poems from a folder.
    await page.evaluate(() => (window.location.hash = '#/texts'));
    await page.waitForSelector('[data-testid="screen-texts"]');
    await page.getByRole('button', { name: 'New text' }).first().click();
    const sheet = page.getByTestId('new-text-sheet');
    await sheet.getByRole('radio', { name: 'From folder' }).click();
    await sheet.getByLabel('Or type a folder path').fill(poems);
    await sheet.getByRole('button', { name: 'Read', exact: true }).click();
    const preview = page.getByTestId('texts-folder-preview');
    await expect(preview).toContainText('2 files found: 2 to add');
    await expect(preview).toContainText('A London Plane-Tree');
    await expect(preview).toContainText('Amy Levy');
    await page.getByRole('button', { name: /^Create 2 texts/ }).click();
    await expect(page.getByTestId('texts-folder-outcome')).toContainText('Added 2 texts');
    await page.getByRole('button', { name: 'Close' }).last().click();
    const row = page.locator('[role=gridcell]', { hasText: 'A London Plane-Tree' }).first();
    await expect(row).toContainText('Amy Levy');
    await row.click();
    const inspector = page.getByTestId('inspector-text');
    await expect(inspector).toContainText('Amy Levy');

    // ---- Sources: a folder of books, previewed first.
    await page.evaluate(() => (window.location.hash = '#/sources'));
    await page.waitForSelector('[data-testid="screen-sources"]');
    await page.getByRole('button', { name: 'Import', exact: true }).first().click();
    await page.getByLabel('Or type a path').fill(books);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    const folder = page.getByTestId('folder-preview');
    await expect(folder).toContainText('2 files in 1 subfolder, subfolders included: 2 TXT.');
    await page.getByRole('button', { name: 'Import', exact: true }).last().click();
    await expect(page.getByText('Review imported texts')).toBeVisible();
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.locator('[role=gridcell]')).toHaveCount(2);

    // ---- Details from a CSV file.
    await page.getByRole('button', { name: /Import details/ }).click();
    const details = page.getByTestId('import-details-sheet');
    await details.getByLabel('Or type a path').fill(catalog);
    await details.getByRole('button', { name: 'Read', exact: true }).click();
    const matched = page.getByTestId('import-details-preview');
    await expect(matched).toContainText('2 rows of 3 matched 2 source texts');
    await expect(page.getByTestId('import-details-unmatched')).toContainText('Missing');
    await page.getByRole('button', { name: /^Write details/ }).click();
    await expect(page.getByText('Updated 2 source texts')).toBeVisible();
    await page.locator('[role=gridcell]', { hasText: 'The Last Man' }).first().click();
    const source = page.getByTestId('inspector-source');
    await expect(source).toContainText('Mary Shelley');
    await expect(source.getByRole('textbox', { name: 'decade value' })).toHaveValue('1820s');

    // ---- The embed sheet counts the extracted text, not the file size.
    await page.getByRole('button', { name: 'Embed…' }).first().click();
    await page.getByRole('button', { name: 'Next' }).click();
    const review = page.getByTestId('embed-step-review');
    await expect(review).toContainText(/Estimate\s*\d+ passages from \d+ words/);
    await expect(review).not.toContainText('of text');
    await app.close();
  } finally {
    engine.stop();
  }
});
