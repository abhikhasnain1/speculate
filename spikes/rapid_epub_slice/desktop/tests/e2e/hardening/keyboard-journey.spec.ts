// A whole working session with the keyboard alone (no pointer): import -> embed -> observe -> save a group -> compose
// (swap a word, format) -> add to a zine -> export. Runs in the built app (hidden window), against the in-process
// mock engine; the file dialog and the save dialog are replaced by the app's own test hooks.
import { expect, test } from '@playwright/test';
import { apiFetch, launch } from '../helpers';
import { activate, arrowTo, focusTop, focused, tabTo } from '../helpers/keyboard';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** From the top of a library screen: Tab into the list, arrow to the row, Enter opens it. */
async function openFromChooser(
  page: import('@playwright/test').Page,
  row: RegExp,
  open = true,
): Promise<void> {
  await focusTop(page);
  await page.keyboard.press('Tab');
  for (let i = 0; i < 60; i++) {
    if (await page.evaluate(() => document.activeElement?.getAttribute('role') === 'gridcell'))
      break;
    await page.keyboard.press('Tab');
  }
  await arrowTo(page, row);
  if (open) await page.keyboard.press('Enter');
}

/** The focused item's menu opens with each key and closes with Escape, leaving focus where it was. */
async function expectMenuFromKeys(
  page: import('@playwright/test').Page,
  keys: string[] = ['Shift+F10', 'ContextMenu'],
  checkFocus = true,
): Promise<void> {
  const before = await focused(page);
  for (const key of keys) {
    await page.keyboard.press(key);
    await expect(page.getByRole('menu')).toBeVisible();
    await expect(page.getByRole('menuitem').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    if (checkFocus) await expect.poll(() => focused(page)).toBe(before);
  }
}

test('keyboard only: import, embed, observe, save group, compose, add to zine, export', async () => {
  test.setTimeout(240_000);
  const { app, page } = await launch();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const exportPath = path.join(os.tmpdir(), `kb-journey-${Date.now()}.pdf`);
  await page.evaluate(
    (p) => ((window as unknown as { __zineExportPath: string }).__zineExportPath = p),
    exportPath,
  );

  // ---- import -----------------------------------------------------------------------------------------------
  await page.keyboard.press('Control+1');
  await expect(page.getByTestId('screen-sources')).toBeVisible();
  await page.keyboard.press('Control+i');
  const importSheet = page.getByTestId('import-sheet');
  await expect(importSheet).toBeVisible();
  await tabTo(page, 'Or type a path');
  await page.keyboard.type('C:/Users/example/Documents/Invented Texts/kb_journey_poem.txt');
  await page.keyboard.press('Enter'); // submits the typed path (the form's Add)
  await activate(page, 'Import');
  await expect(page.getByRole('dialog').getByText('Review imported texts')).toBeVisible();
  await activate(page, 'Done');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(
    page.locator('.sp-row__title', { hasText: 'kb journey poem' }).first(),
  ).toBeVisible();

  // ---- embed ------------------------------------------------------------------------------------------------
  await page.keyboard.press('Control+k');
  await page.keyboard.type('Embed texts');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Embed texts' })).toBeVisible();
  await activate(page, /kb journey poem/i, { key: 'Space' });
  await activate(page, 'Next');
  await tabTo(page, 'Database name');
  await page.keyboard.type('Keyboard database');
  await activate(page, 'Next');
  await activate(page, 'Embed');
  await expect(page.getByRole('dialog', { name: 'Embed texts' })).toBeHidden();

  // the embedding job finishes in the background (the app polls it)
  await expect
    .poll(
      async () => {
        const r = await apiFetch(page, 'speculate-api://engine/v2/databases');
        const dbs = (
          (r.json as { databases?: { title: string; chunk_count: number }[] })?.databases ?? []
        ).filter((d) => d.title === 'Keyboard database');
        return dbs[0]?.chunk_count ?? 0;
      },
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0);

  // ---- observe, save a group ---------------------------------------------------------------------------------
  await page.keyboard.press('Control+6');
  await expect(page.getByTestId('observe-screen')).toBeVisible();
  await openFromChooser(page, /Keyboard database/);
  await page.getByTestId('query-input').waitFor();
  await focusTop(page);
  await tabTo(page, 'Query');
  await page.keyboard.type('harbour');
  await page.keyboard.press('Enter');
  await page.getByTestId('passage-card').first().waitFor();
  await activate(page, /^Save group/);
  await tabTo(page, 'Name');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Keyboard set');
  await activate(page, 'Save group');
  await expect(page.getByRole('dialog')).toBeHidden();

  // ---- compose: swap a word, then format --------------------------------------------------------------------
  await page.keyboard.press('Control+4');
  await expect(page.getByTestId('screen-texts')).toBeVisible();
  // expand the text's row (Right arrow) and open its variant
  await openFromChooser(page, /Salt on the Windowsill/, false);
  // Shift+F10 and the Menu key open the focused row's menu
  await expectMenuFromKeys(page);
  await page.keyboard.press('ArrowRight');
  await page.getByRole('list', { name: /^Variants of Salt/ }).waitFor();
  await activate(page, /^Open Rain pass/);
  const sheet = page.locator('[data-testid="compose-sheet"] .ProseMirror');
  await sheet.waitFor();
  await sheet.focus();
  await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press('Enter');
    if (await page.locator('.fx-mark').count()) break;
    await page.keyboard.press('ArrowRight');
  }
  await expect(page.locator('.fx-mark').first()).toBeVisible();
  // in swap mode Shift+F10 opens the word panel of the word that has focus
  await page.keyboard.press('Escape'); // clear the word focus (a cycle may still be settling), then focus the first word
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('toolbar', { name: 'Word options' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('toolbar', { name: 'Word options' })).toHaveCount(0);
  await sheet.focus();
  await tabTo(page, 'Swap words'); // the mode switch is one tab stop; the arrow key moves to Edit text
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => focused(page)).toBe('radio|Edit text');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('radio', { name: 'Edit text' })).toBeChecked();
  await sheet.focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+b');
  await page.waitForSelector('[data-testid="compose-sheet"] .ProseMirror strong');

  // ---- add to a zine, export ----------------------------------------------------------------------------------
  await tabTo(page, 'More Compose actions');
  await expectMenuFromKeys(page); // the ... button opens its menu with Shift+F10 and the Menu key too
  await activate(page, 'More Compose actions');
  await page.getByRole('menuitem').first().waitFor();
  // The menu items follow the variant's state, which a moment ago was being saved: arrow keys skip a disabled item, so
  // wait until the one wanted is live (under load the keys used to run past it).
  await expect(page.getByRole('menuitem', { name: /^Add to zine/ })).toBeEnabled();
  await arrowTo(page, /^Add to zine/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Add to a zine' })).toBeVisible();
  await tabTo(page, /^Tide Notebook/); // a reader zine: it takes any number of pages
  await page.keyboard.press('Enter');
  await expect(
    page.getByTestId('zine-studio').or(page.locator('.studio-page').first()),
  ).toBeVisible();
  await page.keyboard.press('Control+Shift+e');
  await expect(page.getByTestId('export-dialog')).toBeVisible();
  await activate(page, 'Export', { role: 'button' });
  // The mock engine has no pages to rasterise, so the print service answers with a plain error here; the real PDF is
  // checked by tests/e2e/zines/export.spec.ts against the real engine. What this proves: Export is reachable and
  // runs from the keyboard, and the dialog reports the outcome in words.
  const outcome = page.getByTestId('export-done').or(page.locator('.export__error'));
  await expect(outcome).toBeVisible({ timeout: 60_000 });
  if (await page.getByTestId('export-done').isVisible())
    expect(fs.existsSync(exportPath)).toBe(true);
  expect(errors).toEqual([]);
  await app.close();
});
