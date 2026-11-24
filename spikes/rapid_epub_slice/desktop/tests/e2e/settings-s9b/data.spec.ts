import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { startFakeEngine } from '../../../scripts/engine-harness.mjs';
import { apiFetch, launch, tmp } from '../helpers';

test('Settings -> Data shows the folder; backup and restore round-trip over the bridge against the real engine', async () => {
  test.setTimeout(180_000);
  const engine = await startFakeEngine();
  try {
    const { app, page } = await launch({ SPECULATE_MOCK: '', SPECULATE_ENGINE_URL: engine.url });
    await expect(page.getByTestId('engine-status')).toHaveAttribute('data-phase', 'running');

    await page.evaluate(() => (window.location.hash = '#/settings'));
    await page.getByRole('button', { name: 'Data' }).click();
    const folder = page.getByTestId('data-folder');
    await expect(folder).not.toHaveText('Looking…'); // the path loads after the tab opens
    const shown = await folder.textContent();
    const info = await apiFetch(page, 'speculate-api://engine/v2/data');
    expect(info.status).toBe(200);
    expect((info.json as { path: string }).path).toBe(shown);

    const create = (title: string) =>
      apiFetch(page, 'speculate-api://engine/v2/texts', {
        method: 'POST',
        body: { title, text: 'A line of words for the archive.' },
      });
    expect((await create('Before backup')).status).toBe(201);
    const zip = path.join(tmp('speculate-e2e-backup-'), 'library.zip');
    const backup = await apiFetch(page, 'speculate-api://engine/v2/data/backup', {
      method: 'POST',
      body: { path: zip },
    });
    expect(backup.status).toBe(200);
    expect(fs.statSync(zip).size).toBeGreaterThan(0);

    expect((await create('After backup')).status).toBe(201);
    const refused = await apiFetch(page, 'speculate-api://engine/v2/data/restore', {
      method: 'POST',
      body: { path: zip },
    });
    expect(refused.status).toBe(400);
    const restored = await apiFetch(page, 'speculate-api://engine/v2/data/restore', {
      method: 'POST',
      body: { path: zip, confirm: true },
    });
    expect(restored.status).toBe(200);
    const texts = await apiFetch(page, 'speculate-api://engine/v2/texts');
    const titles = (texts.json as { texts: { title: string }[] }).texts.map((t) => t.title);
    expect(titles).toContain('Before backup');
    expect(titles).not.toContain('After backup');
    expect((await create('Writable again')).status).toBe(201);

    // Settings -> About -> Licences: a source run has no notices.json, so the built-in list is shown.
    await page.getByRole('button', { name: 'About' }).click();
    await page.getByRole('button', { name: 'Licences' }).click();
    await expect(page.getByRole('dialog', { name: 'Licences' })).toContainText('Fraunces');
    await app.close();
  } finally {
    engine.stop();
  }
});
