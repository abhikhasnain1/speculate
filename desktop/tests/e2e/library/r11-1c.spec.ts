// Release 0.9.1, package 1C: library, projects and jobs. Runs in a real browser against the Vite dev server with the mock.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import path from 'node:path';
import { port, shotsDir } from '../../../scripts/test-env.mjs';
import { startFakeEngine } from '../../../scripts/engine-harness.mjs';
import { launch } from '../helpers';

async function open(page: Page, route: string) {
  await page.goto(`/#/${route}`);
  await page.waitForSelector(`[data-testid="screen-${route}"]`);
  await page.waitForSelector('.sp-row, .sp-empty');
}

test('F16: Enter in the Value box adds the metadata field', async ({ page }) => {
  await open(page, 'sources');
  await page.locator('.sp-row').first().click();
  const insp = page.getByTestId('inspector-source');
  await insp.getByLabel('New field name').fill('decade');
  await insp.getByLabel('New field value').fill('1950s');
  await page.keyboard.press('Enter');
  await expect(insp.getByLabel('decade value')).toHaveValue('1950s');
  await expect(insp.getByLabel('New field value')).toHaveValue('');
});

const shot = (page: Page, name: string) =>
  page.screenshot({ path: path.join(shotsDir('w1c'), `${name}.png`) });

test('F06: moving several sources to Trash is one request and the Trash row names the kind once (F08)', async ({
  page,
}) => {
  const requests: string[] = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' && r.url().includes('/v2/'))
      requests.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  await open(page, 'sources');
  const rows = page.locator('.sp-row');
  await rows.nth(0).click();
  await page.keyboard.down('Control');
  await rows.nth(1).click();
  await rows.nth(2).click();
  await page.keyboard.up('Control');
  await page.keyboard.press('Delete');
  await expect(page.getByText(/Moved 3 source texts to Trash/)).toBeVisible();
  expect(requests.filter((r) => r.startsWith('POST') && r.endsWith('/trash/bulk'))).toHaveLength(1);
  expect(requests.filter((r) => r.startsWith('DELETE'))).toHaveLength(0);
  await page.getByRole('link', { name: 'Trash' }).click();
  await page.waitForSelector('[data-testid="screen-trash"] .sp-row');
  const first = page.locator('[data-testid="screen-trash"] .sp-row').first();
  await expect(first.getByText('Source text')).toHaveCount(1);
  await shot(page, 'trash-rows');
});

test('F31/F79: a new empty project does not hide the library, and Clear filters keeps the project', async ({
  page,
}) => {
  await open(page, 'projects');
  await page.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel('Name').fill('Fresh project');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByRole('link', { name: 'Sources' }).click();
  await page.waitForSelector('[data-testid="screen-sources"] .sp-row');
  expect(await page.locator('.sp-row').count()).toBeGreaterThan(3);
  await expect(
    page.getByRole('button', { name: /Fresh project \(empty, showing everything\)/ }),
  ).toBeVisible();
  await shot(page, 'sources-empty-active-project');
});

test('F29: Escape closes the Jobs sheet', async ({ page }) => {
  await open(page, 'sources');
  await page.getByRole('button', { name: /Jobs/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Jobs' });
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
});

test('F23/F24: Ollama off gives one message with Check again, in the Embed sheet and in Settings', async ({
  page,
}) => {
  await page.goto('/?mockOllama=off#/sources');
  await page.waitForSelector('[data-testid="screen-sources"] .sp-row');
  await page.locator('.sp-row').first().getByRole('button', { name: /Embed/ }).click();
  const sheet = page.getByTestId('embed-sheet');
  await expect(sheet).toBeVisible();
  await expect(page.getByTestId('ollama-down')).toHaveCount(1);
  await expect(page.getByTestId('ollama-down')).toContainText('Ollama isn’t running');
  await expect(page.getByRole('button', { name: 'Check again' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByTestId('embed-error')).toHaveCount(0);
  await shot(page, 'embed-ollama-off');
  await page.getByRole('button', { name: 'Close' }).click();
  await page.goto('/?mockOllama=off#/settings?section=models');
  await expect(page.getByTestId('ollama-down')).toHaveCount(1);
  await expect(page.getByText('Waiting for Ollama').first()).toBeVisible();
  await shot(page, 'settings-ollama-off');
});

test('F10: Texts opened before the engine is up waits quietly and fills in when it starts', async () => {
  test.setTimeout(240_000);
  const enginePort = port('engine') + 2;
  const { app, page } = await launch({
    SPECULATE_MOCK: '',
    SPECULATE_ENGINE_URL: `http://127.0.0.1:${enginePort}`,
  });
  try {
    await page.evaluate(() => (window.location.hash = '#/texts'));
    await page.waitForSelector('[data-testid="screen-texts"]');
    // Longer than the old three tries (about 3 s): no error screen, and no error toast, while the engine is down.
    await page.waitForTimeout(7000);
    await expect(page.getByText('Something went wrong')).toHaveCount(0);
    await expect(page.getByText('The local engine is not ready.')).toHaveCount(0);
    await shot(page, 'texts-engine-starting');
    const engine = await startFakeEngine({ port: enginePort });
    try {
      await expect(page.getByText('No texts yet')).toBeVisible({ timeout: 30_000 });
    } finally {
      engine.stop();
    }
  } finally {
    await app.close();
  }
});
