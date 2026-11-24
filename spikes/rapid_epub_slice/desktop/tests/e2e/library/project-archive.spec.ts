// Release 0.10.0, package 2A: project export and import (.speculate). Runs in a real browser against the Vite dev server
// with the mock. The save and open dialogs are native in the desktop app, so the page is given the paths they would
// return (`window.__archiveExportPath`, `window.__archiveImportPath`, the same hook the zine export uses).
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import path from 'node:path';
import { shotsDir } from '../../../scripts/test-env.mjs';

const ARCHIVE = 'C:/Users/mock/Documents/Harbour notes.speculate';
const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(450); // the dialog's fade-in
  await page.screenshot({ path: path.join(shotsDir('w2a'), `${name}.png`) });
};

async function open(page: Page) {
  await page.goto('/#/projects');
  await page.waitForSelector('[data-testid="screen-projects"] .sp-row, .sp-card, [data-testid="screen-projects"]');
  await page.waitForSelector('text=Weather Studies');
}

test('export dialog, then import preview, then the imported project opens', async ({ page }) => {
  await open(page);
  await page.evaluate(
    ([a]) => {
      (window as unknown as Record<string, string>).__archiveExportPath =
        'C:/Users/mock/Documents/weather-studies.speculate';
      (window as unknown as Record<string, string>).__archiveImportPath = a!;
    },
    [ARCHIVE],
  );

  // Export: from the project's inspector.
  await page.getByText('Weather Studies', { exact: true }).first().click();
  const insp = page.getByTestId('inspector-project');
  await insp.getByRole('button', { name: 'Export…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export project' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('export-summary')).toContainText('database');
  await expect(dialog.getByTestId('export-copyright')).toHaveText(/right to share/);
  const toggle = dialog.getByRole('switch', { name: 'Include the book files' });
  await toggle.click();
  await expect(dialog).toContainText('passage text still travels inside the databases');
  await shot(page, 'export-dialog');
  await dialog.getByRole('button', { name: 'Export…' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Exporting “Weather Studies”')).toBeVisible();
  // The job is in Jobs, and finishes.
  await page.getByRole('button', { name: /Jobs/ }).click();
  const jobs = page.getByRole('dialog', { name: 'Jobs' });
  await expect(jobs.getByText('Exporting “Weather Studies”')).toBeVisible();
  await expect(jobs.getByText('Done')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');

  // Import: a preview first, nothing written until it is confirmed.
  const requests: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/project-archives/'))
      requests.push(new URL(r.url()).pathname);
  });
  await page.getByRole('button', { name: 'Import project…' }).click();
  const imp = page.getByRole('dialog', { name: 'Import project' });
  await expect(imp.getByTestId('import-name')).toHaveText('Weather Studies (2)');
  await expect(imp.getByTestId('import-renamed')).toContainText('already have a project called');
  await expect(imp.getByTestId('import-rows')).toContainText('2 new, 1 already in your library');
  await shot(page, 'import-preview');
  expect(requests).toEqual(['/v2/project-archives/inspect']);
  await imp.getByRole('button', { name: 'Import project' }).click();
  // Progress shows, then the imported project opens.
  await expect(imp.getByTestId('import-progress')).toBeVisible();
  await expect(imp).toHaveCount(0, { timeout: 15_000 });
  await expect(page).toHaveURL(/#\/projects\?focus=prj_/);
  await expect(page.getByTestId('inspector-project')).toContainText('Weather Studies (2)');
  await expect(page.getByTestId('project-counts')).toContainText('3 sources');
  expect(requests).toContain('/v2/project-archives/import');
  await shot(page, 'imported-project');
});

test('Import project… from the command palette; Escape closes the preview; a newer file is refused politely', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() => {
    (window as unknown as Record<string, string>).__archiveImportPath =
      'C:/Users/mock/Documents/from-the-future.newer.speculate';
  });
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('Import project');
  await page.keyboard.press('Enter');
  const imp = page.getByRole('dialog', { name: 'Import project' });
  const refused = imp.getByTestId('import-refused');
  await expect(refused).toContainText('newer version of Speculate');
  await expect(imp.getByRole('button', { name: 'Import project' })).toHaveCount(0);
  await shot(page, 'import-refused');
  await page.keyboard.press('Escape');
  await expect(imp).toHaveCount(0);
});

test('the dialogs fit the smallest window (960 px wide)', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 720 });
  await page.addInitScript(() => {
    (window as unknown as Record<string, string>).__archiveImportPath =
      'C:/Users/mock/Documents/Harbour notes.speculate';
    (window as unknown as Record<string, string>).__archiveExportPath =
      'C:/Users/mock/Documents/x.speculate';
  });
  await open(page);
  await page.getByRole('button', { name: 'Import project…' }).click();
  const imp = page.getByRole('dialog', { name: 'Import project' });
  await expect(imp.getByTestId('import-rows')).toBeVisible();
  const fits = async (name: string) => {
    const box = await page.getByRole('dialog', { name }).boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(960);
    expect(box!.y + box!.height).toBeLessThanOrEqual(720);
  };
  await fits('Import project');
  await shot(page, 'import-preview-960');
  await page.keyboard.press('Escape');
  await page.getByText('Weather Studies', { exact: true }).first().click();
  await page.getByTestId('inspector-project').getByRole('button', { name: 'Export…' }).click();
  await expect(page.getByRole('dialog', { name: 'Export project' })).toBeVisible();
  await fits('Export project');
  await shot(page, 'export-dialog-960');
});

// Package 5F: "Include prepared theme words" in the export dialog, and "Theme words: prepared" in the import preview.
for (const scheme of ['light', 'dark'] as const) {
  test(`theme words option in the export and import dialogs (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page);
    await page.evaluate(() => {
      (window as unknown as Record<string, string>).__archiveExportPath = 'C:/Users/mock/Documents/words.speculate';
      (window as unknown as Record<string, string>).__archiveImportPath = 'C:/Users/mock/Documents/Harbour notes.speculate';
    });
    await page.getByText('Weather Studies', { exact: true }).first().click();
    const insp = page.getByTestId('inspector-project');
    await insp.getByRole('button', { name: 'Export…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Export project' });
    // nothing prepared yet: the option is there, off, and says why
    const words = dialog.getByRole('switch', { name: 'Include prepared theme words' });
    await expect(words).toBeDisabled();
    await expect(dialog).toContainText('saved theme');
    await shot(page, `export-theme-words-unavailable-${scheme}`);
    await page.keyboard.press('Escape');
    // a saved theme and a prepared list on the project's database, made through the mock engine
    const dbId = await page.evaluate(async () => {
      const get = async (u: string) => (await fetch(u)).json();
      const projects = (await get('/v2/projects')).projects as { name: string; items: { item_kind: string; item_id: string }[] }[];
      const db = projects.find((p) => p.name === 'Weather Studies')!.items.find((i) => i.item_kind === 'db')!.item_id;
      const post = async (u: string, b?: unknown) =>
        (await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined })).json();
      await post(`/v2/databases/${db}/themes`, { name: 'Weather', spec: { phrases: ['storm', 'harbour wind'] } });
      await post(`/v2/databases/${db}/theme-vocabulary`);
      for (let i = 0; i < 100; i++) {
        if ((await get(`/v2/databases/${db}/theme-vocabulary`)).status === 'ready') break;
        await new Promise((r) => setTimeout(r, 200));
      }
      return db;
    });
    expect(dbId).toBeTruthy();
    await insp.getByRole('button', { name: 'Export…' }).click();
    await expect(words).toBeEnabled();
    await expect(words).toBeChecked();
    await expect(dialog).toContainText('Adds the prepared word list');
    await shot(page, `export-theme-words-on-${scheme}`);
    await words.click();
    await expect(words).not.toBeChecked();
    await expect(dialog).toContainText('prepared again the first time a saved theme is opened');
    await shot(page, `export-theme-words-off-${scheme}`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Import project…' }).click();
    const imp = page.getByRole('dialog', { name: 'Import project' });
    await expect(imp.getByTestId('import-rows')).toContainText('Theme words');
    await expect(imp.getByTestId('import-rows')).toContainText('prepared');
    await shot(page, `import-theme-words-${scheme}`);
  });
}
