// Release 0.11.0, package 3D: options chosen when a database is built (Hide names, the clustering vectors), and
// "Rebuild with these options…" for a database that exists. Browser specs run against the Vite dev server with the in-page
// mock (see playwright.config.ts).
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import path from 'node:path';
import { shotsDir } from '../../../scripts/test-env.mjs';
import { overlapReport } from '../observe/harness';

const shot = (page: Page, name: string) =>
  page.screenshot({ path: path.join(shotsDir('w3d'), `${name}.png`) });

async function openDatabases(page: Page) {
  await page.goto('/#/databases');
  await page.waitForSelector('[data-testid="screen-databases"]');
  await page.waitForSelector('.sp-row');
}

async function toModelStep(page: Page) {
  await openDatabases(page);
  await page.getByRole('button', { name: 'New database' }).first().click();
  const sheet = page.getByTestId('embed-sheet');
  await sheet.getByRole('checkbox', { name: /Salt Atlas/ }).check();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(sheet.getByTestId('build-options')).toBeVisible();
  return sheet;
}

test('choosing the options when a database is built: off by default, shown in the review with their cost, then on the database', async ({
  page,
}) => {
  const sheet = await toModelStep(page);
  const options = sheet.getByTestId('build-options');
  await expect(options.getByRole('switch', { name: 'Hide names' })).not.toBeChecked();
  await expect(
    options.getByRole('switch', { name: 'Also embed for clustering' }),
  ).not.toBeChecked();
  await expect(options).toContainText('Off by default');
  await expect(options).toContainText('Passages are always shown as written');
  await options.getByRole('switch', { name: 'Hide names' }).click();
  await options.getByRole('switch', { name: 'Also embed for clustering' }).click();
  await shot(page, 'embed-options');
  await page.getByRole('button', { name: 'Next' }).click();
  const review = sheet.getByTestId('embed-step-review');
  await expect(review).toContainText('Names hidden · Clustering vectors');
  await expect(sheet.getByTestId('embed-cost')).toContainText('about twice as long');
  await expect(sheet.getByTestId('embed-cost')).toContainText('The vectors will take about');
  await shot(page, 'embed-review');
  await page.getByRole('button', { name: 'Embed', exact: true }).click();

  const row = page.locator('[role=gridcell]', { hasText: 'Salt Atlas' }).first();
  await expect(row).toBeVisible();
  await expect(row.getByText('2 build options')).toBeVisible();
  await expect(row.getByText('2 build options')).toHaveAttribute(
    'title',
    'Build options: Names hidden · Clustering vectors',
  );
  await row.click();
  await expect(page.getByTestId('db-options')).toHaveText('Names hidden · Clustering vectors');
  await shot(page, 'databases-with-options');
  // the Observe chooser says so too
  await page.goto('/#/observe');
  const chooser = page
    .locator('.sp-row')
    .filter({ has: page.getByText('Salt Atlas', { exact: true }) })
    .first();
  await expect(chooser).toContainText('Names hidden');
  await expect(chooser).toContainText('Clustering vectors');
  await page.waitForTimeout(500);
  await shot(page, 'observe-chooser-with-options');
});

test('a default embed leaves both options off and the database says Standard', async ({ page }) => {
  const sheet = await toModelStep(page);
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(sheet.getByTestId('embed-step-review')).toContainText('Build optionsStandard');
  await expect(sheet.getByTestId('embed-cost')).toHaveCount(0);
  await page.getByRole('button', { name: 'Embed', exact: true }).click();
  const row = page.locator('[role=gridcell]', { hasText: 'Salt Atlas' }).first();
  await row.click();
  await expect(page.getByTestId('db-options')).toHaveText('Standard');
  await expect(row.getByText(/build option|Names hidden|Clustering/)).toHaveCount(0);
});

test('a model without the clustering instruction cannot take that option', async ({ page }) => {
  const sheet = await toModelStep(page);
  const clustering = sheet.getByRole('switch', { name: 'Also embed for clustering' });
  await clustering.click();
  await expect(clustering).toBeChecked();
  await sheet.getByRole('combobox', { name: 'Embedding model' }).click();
  await page.getByRole('option', { name: /mxbai-embed-large/ }).click();
  await expect(clustering).not.toBeChecked();
  await expect(clustering).toBeDisabled();
  await expect(sheet.getByTestId('build-options')).toContainText('no clustering instruction');
});

test('rebuild with these options: a change is asked for, the work is explained, Escape asks before discarding, the options show afterwards', async ({
  page,
}) => {
  await openDatabases(page);
  const row = page.locator('[role=gridcell]', { hasText: 'Lantern Archive draft' }).first();
  await row.click();
  await expect(page.getByTestId('db-options')).toHaveText('Standard');
  await page.getByTestId('db-rebuild').click();
  const sheet = page.getByTestId('rebuild-sheet');
  await expect(sheet).toContainText('Built with: Standard');
  await expect(page.getByTestId('rebuild-confirm')).toBeDisabled();
  await sheet.getByRole('switch', { name: 'Also embed for clustering' }).click();
  await expect(sheet.getByTestId('rebuild-plan')).toContainText('search vectors are kept');
  await expect(sheet.getByTestId('rebuild-plan')).toContainText(
    'saved groups stay exactly as they are',
  );
  await shot(page, 'rebuild-clustering');

  // a change is unsaved input: Escape asks first
  await page.keyboard.press('Escape');
  await expect(
    page
      .getByRole('alertdialog')
      .or(page.getByText(/Discard changes/))
      .first(),
  ).toBeVisible();
  await page
    .getByRole('button', { name: /Keep editing|Cancel/ })
    .first()
    .click();
  await expect(sheet).toBeVisible();

  await sheet.getByRole('switch', { name: 'Hide names' }).click();
  await expect(sheet.getByTestId('rebuild-plan')).toContainText('embedded again, twice');
  await page.getByTestId('rebuild-confirm').click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('db-options')).toHaveText('Names hidden · Clustering vectors', {
    timeout: 30_000,
  });
  // the same sheet turns only the second set off again: nothing to embed
  await page.getByTestId('db-rebuild').click();
  await page
    .getByTestId('rebuild-sheet')
    .getByRole('switch', { name: 'Also embed for clustering' })
    .click();
  await expect(page.getByTestId('rebuild-plan')).toContainText('Nothing is embedded again');
});

for (const size of [
  { width: 960, height: 720, label: '960 px' },
  { width: 768, height: 576, label: '125 %' },
]) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`the options and the rebuild sheet fit the small window (${size.label}, ${scheme}) with nothing overlapping`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width: size.width, height: size.height });
      const sheet = await toModelStep(page);
      expect(await overlapReport(page, '[data-testid="embed-sheet"]')).toEqual([]);
      const box = await sheet.boundingBox();
      expect(box!.x + box!.width).toBeLessThanOrEqual(size.width + 1);
      await shot(page, `embed-options-${size.width}-${scheme}`);
      await page.keyboard.press('Escape');
      await page
        .getByRole('button', { name: /Discard|Yes/ })
        .first()
        .click({ timeout: 2000 })
        .catch(() => undefined);
      await page.locator('[role=gridcell]', { hasText: 'Lantern Archive draft' }).first().click();
      await page.getByTestId('db-rebuild').click();
      const rebuild = page.getByTestId('rebuild-sheet');
      await rebuild.getByRole('switch', { name: 'Hide names' }).click();
      await rebuild.getByRole('switch', { name: 'Also embed for clustering' }).click();
      expect(await overlapReport(page, '[role="dialog"]')).toEqual([]);
      await shot(page, `rebuild-${size.width}-${scheme}`);
    });
  }
}
