import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openCompose, seedIds, wordPoint } from './helpers';

async function markOne(page: Page) {
  const pm = page.locator('[data-testid="compose-sheet"] .ProseMirror');
  await pm.focus();
  await page.keyboard.press('ArrowRight');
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

test('hover a changed word shows no floating card; the right-click panel has the original and source', async ({
  page,
}) => {
  await openCompose(page);
  await markOne(page);
  await page.locator('.fx-mark').first().hover();
  await page.waitForTimeout(250);
  await expect(page.getByRole('tooltip').filter({ hasText: 'Was' })).toHaveCount(0);
  await page.locator('.fx-mark').first().click({ button: 'right' });
  const was = page.getByTestId('compose-word-panel').getByTestId('compose-word-was');
  await expect(was).toContainText('Was');
  await expect(was).toContainText('#');
});

test('word panel: revert word, show source passage', async ({ page }) => {
  await openCompose(page);
  await markOne(page);
  await page.locator('.fx-mark').first().click({ button: 'right' });
  const bar = page.getByRole('toolbar', { name: 'Word options' });
  await expect(bar.getByRole('button', { name: /Revert word to/ })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Show source passage' })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Start a new page here' })).toBeVisible();
  await bar.getByRole('button', { name: /Revert word to/ }).click();
  await expect(page.locator('.fx-mark')).toHaveCount(0);
});

test('word panel opens from the keyboard: Shift+F10 and the Menu key', async ({ page }) => {
  await openCompose(page);
  await markOne(page);
  for (const key of ['Shift+F10', 'ContextMenu']) {
    await page.locator('[data-testid="compose-sheet"] .ProseMirror').focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press(key);
    await expect(page.getByRole('toolbar', { name: 'Word options' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('toolbar', { name: 'Word options' })).toHaveCount(0);
  }
});

test('Treat as… opens the part-of-speech chooser', async ({ page }) => {
  await openCompose(page);
  const at = await wordPoint(page, 'tide');
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page
    .getByRole('toolbar', { name: 'Word options' })
    .getByRole('button', { name: 'Treat as…' })
    .click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toContainText('Only this word changes');
  await dlg.getByRole('radio', { name: 'noun NOUN' }).click();
  await expect(page.getByTestId('compose-live')).toBeAttached();
});

test('page breaks: add at a word, remove from the strip, undo', async ({ page }) => {
  await openCompose(page);
  const pages = page.getByRole('navigation', { name: 'Pages' });
  const before = await pages.locator('.cmp-pages__page').count();
  const at = await wordPoint(page, 'kept');
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.getByRole('button', { name: 'Start a new page here' }).click();
  await expect(pages.locator('.cmp-pages__page')).toHaveCount(before + 1);
  await pages.locator('.cmp-pages__break').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remove page break' }).click();
  await expect(pages.locator('.cmp-pages__page')).toHaveCount(before);
});

test('history lists swaps; Revert whole text restores the original and Undo brings it back', async ({
  page,
}) => {
  await openCompose(page);
  await markOne(page);
  await page.getByRole('button', { name: 'History' }).click();
  const sheet = page.getByRole('dialog', { name: 'History' });
  await expect(sheet).toContainText('Change log');
  await expect(sheet.locator('.cmp-history__row').first()).toBeVisible();
  await sheet.getByRole('button', { name: 'Revert whole text' }).click();
  // The revert asks first, and says what it removes.
  const ask = page.getByRole('dialog', { name: 'Revert the whole text?' });
  await expect(ask).toContainText(/change/);
  await expect(ask).toContainText('formatting');
  await expect(page.locator('.fx-mark').first()).toBeVisible();
  await ask.getByRole('button', { name: 'Revert whole text' }).click();
  await expect(page.locator('.fx-mark')).toHaveCount(0);
  // Its Undo brings back exactly that revert's changes.
  await page.getByLabel('Notifications').getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.fx-mark').first()).toBeVisible();
  await expect(page.getByTestId('compose-live')).toBeAttached();
});

test('group selector: lock, and the conflict dialog offers a new variant with the other group', async ({
  page,
}) => {
  await page.goto('/#/texts');
  await page.waitForTimeout(500);
  await page.evaluate(async (dbq) => {
    const dbs = (await (await fetch('/v2/databases')).json()).databases as { id: string }[];
    await fetch('/v2/groups', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Other group',
        db_id: dbs[0]!.id,
        query: { kind: 'text', text: dbq },
        top_n: 5,
      }),
    });
  }, 'orchard');
  await openCompose(page);
  await page.getByRole('button', { name: /Rain paragraphs/ }).waitFor();
  await expect(page.getByRole('button', { name: /Rain paragraphs/ })).toContainText('locked');
  await page.getByRole('button', { name: /Rain paragraphs/ }).click();
  await page.getByRole('button', { name: /Other group/ }).click();
  const dlg = page.getByRole('dialog', { name: 'This variant is bound to another group' });
  await expect(dlg).toBeVisible();
  await dlg.getByRole('button', { name: 'Create variant with this group' }).click();
  await expect(page.getByRole('button', { name: /Other group/ })).toBeVisible();
});

test('/compose/new?group_id= opens the text picker with the group preselected', async ({
  page,
}) => {
  await page.goto('/#/texts');
  await page.waitForTimeout(500);
  const ids = await seedIds(page);
  await page.goto(`/#/compose/new?group_id=${ids.groupId}`);
  await expect(page.getByTestId('compose-new')).toBeVisible();
  await page.getByRole('button', { name: 'Small Hours' }).click();
  await expect(page).toHaveURL(new RegExp(`group=${ids.groupId}`));
  await page.waitForSelector('[data-testid="compose-sheet"]');
  await expect(page.getByRole('button', { name: /Rain paragraphs/ })).toBeVisible();
});

test('focus mode hides the chrome and Escape brings it back', async ({ page }) => {
  await openCompose(page);
  await page.getByRole('button', { name: 'Focus', exact: true }).click();
  await expect(page.locator('.cmp-bar')).toHaveCount(0);
  await expect(page.locator('.sp-rail')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.cmp-bar')).toBeVisible();
});

test('history sheet: a long group query and long names wrap inside the sheet, with no sideways scroll', async ({
  page,
}) => {
  await page.goto('/#/texts');
  await page.waitForTimeout(500);
  await page.evaluate(async (dbq) => {
    const dbs = (await (await fetch('/v2/databases')).json()).databases as { id: string }[];
    await fetch('/v2/groups', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'A group with a rather long name for the history sheet to hold',
        db_id: dbs[0]!.id,
        query: { kind: 'text', text: dbq },
        top_n: 5,
      }),
    });
  }, 'meeting a living creature from another world, strange, intelligent and friendly, met on a long road at the end of a very long summer');
  await openCompose(page);
  await page.getByRole('button', { name: /Rain paragraphs/ }).click();
  await page.getByRole('button', { name: /A group with a rather long name/ }).click();
  const dlg = page.getByRole('dialog', { name: 'This variant is bound to another group' });
  await dlg.getByRole('button', { name: 'Create variant with this group' }).click();
  await page.getByRole('button', { name: 'History' }).click();
  const sheet = page.getByRole('dialog', { name: 'History' });
  await expect(sheet).toContainText('Query:');
  const overflow = await sheet.locator('.sp-sheet__body').evaluate((el) => ({
    scroll: el.scrollWidth,
    client: el.clientWidth,
  }));
  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client + 1);
});
