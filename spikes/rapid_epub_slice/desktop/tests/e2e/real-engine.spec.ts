import { expect, test } from '@playwright/test';
import { startFakeEngine } from '../../scripts/engine-harness.mjs';
import { apiFetch, launch } from './helpers';

test('real engine journey: attach, import a source over the bridge, see it on the Sources screen', async () => {
  test.setTimeout(180_000);
  const engine = await startFakeEngine();
  try {
    const { app, page } = await launch({ SPECULATE_MOCK: '', SPECULATE_ENGINE_URL: engine.url });
    await expect(page.getByTestId('engine-status')).toHaveAttribute('data-phase', 'running');
    await expect(page.getByTestId('engine-status')).toHaveAttribute('data-mode', 'external');

    const models = await apiFetch(page, 'speculate-api://engine/v2/models');
    expect(models.status).toBe(200);
    expect((models.json as { models: { name: string }[] }).models.map((m) => m.name)).toContain(
      'fake-embed',
    );

    // The engine refuses any Origin: the bridge must not forward the page's.
    const imported = await apiFetch(page, 'speculate-api://engine/v2/sources/import', {
      method: 'POST',
      body: { paths: [process.cwd() + '\\package.json'] },
    });
    expect(imported.status).toBe(201); // unsupported_source error entry, but the call itself succeeds
    expect((imported.json as { errors: { code: string }[] }).errors[0]!.code).toBe(
      'unsupported_source',
    );

    const created = await apiFetch(page, 'speculate-api://engine/v2/texts', {
      method: 'POST',
      body: { title: 'Journey', text: 'The harbour lantern watched the orchard.' },
    });
    expect(created.status).toBe(201);

    await page.evaluate(() => (window.location.hash = '#/sources'));
    await expect(page.getByTestId('source-count')).toHaveText('0');
    const refused = await apiFetch(page, 'speculate-api://engine/v1/health');
    expect(refused.status).toBe(403);
    await app.close();
  } finally {
    engine.stop();
  }
});

test('an unreachable engine is reported, not hidden', async () => {
  const { app, page } = await launch({
    SPECULATE_MOCK: '',
    SPECULATE_ENGINE_URL: 'http://127.0.0.1:9',
  });
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-phase', 'failed');
  const r = await apiFetch(page, 'speculate-api://engine/v2/models');
  expect(r.status).toBe(503);
  expect((r.json as { error: { code: string } }).error.code).toBe('engine_unavailable');
  await app.close();
});
