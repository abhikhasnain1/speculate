// Wave 4, package B: first start -> "Open the sample". The built app runs hidden against the real engine (fake embedder).
// A tiny stand-in for the sample is made through the engine's own export, in a first engine, and bundled under
// SPECULATE_SAMPLE_DIR/whats-in-a-sci-fi-poem.speculate; a second, empty engine plays the new user's computer.
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { startFakeEngine } from '../../../scripts/engine-harness.mjs';
import { apiFetch, launch, tmp } from '../helpers';
import { shotsDir } from '../../../scripts/test-env.mjs';

const SAMPLE_FILE = 'whats-in-a-sci-fi-poem.speculate';

async function json(url: string, method = 'GET', body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return (await res.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** Builds the stand-in archive: one invented source in one project, exported by the real engine. */
async function buildStandIn(sampleDir: string): Promise<void> {
  const engine = await startFakeEngine();
  try {
    const book = path.join(tmp('speculate-standin-'), 'harbour_notes.txt');
    fs.writeFileSync(
      book,
      'The tide keeps a slow ledger.\n\nGulls read it aloud at dawn.\n\nSalt dries on the page.',
    );
    const src = (await json(`${engine.url}/v2/sources/import`, 'POST', { paths: [book] }))
      .sources[0];
    const project = (await json(`${engine.url}/v2/projects`, 'POST', { name: 'Stand-in sample' }))
      .project;
    await json(`${engine.url}/v2/projects/${project.id}/items`, 'POST', {
      item_kind: 'source',
      item_id: src.id,
    });
    const target = path.join(sampleDir, SAMPLE_FILE);
    const started = await json(`${engine.url}/v2/project-archives/export`, 'POST', {
      project_id: project.id,
      path: target,
      include_book_files: true,
    });
    const id = started.job.id as string;
    for (let i = 0; i < 100; i++) {
      const body = await json(`${engine.url}/v2/jobs/${id}`);
      const job = body.job ?? body;
      if (job.status === 'completed') return;
      if (['failed', 'cancelled', 'interrupted'].includes(job.status))
        throw new Error(JSON.stringify(job));
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error('the stand-in export did not finish');
  } finally {
    engine.stop();
  }
}

test('first start: Open the sample imports the bundled archive, then opens it instead of importing again', async () => {
  test.setTimeout(240_000);
  const sampleDir = tmp('speculate-sample-');
  await buildStandIn(sampleDir);
  expect(fs.existsSync(path.join(sampleDir, SAMPLE_FILE))).toBe(true);

  const engine = await startFakeEngine();
  try {
    const { app, page } = await launch({
      SPECULATE_MOCK: '',
      SPECULATE_ENGINE_URL: engine.url,
      SPECULATE_SAMPLE_DIR: sampleDir,
    });
    await expect(page.getByTestId('engine-status')).toHaveAttribute('data-phase', 'running');
    await expect(page.getByTestId('welcome-first-run')).toBeVisible();
    const card = page.getByTestId('welcome-sample');
    await expect(card).toContainText('21 books · 36 poems');
    await expect(page.getByTestId('welcome-import')).toBeVisible();
    await page.screenshot({ path: path.join(shotsDir('w4b'), 'welcome-first-run-electron.png') });

    const open = page.getByTestId('welcome-open-sample');
    await expect(open).not.toHaveAttribute('aria-disabled', 'true');
    await open.click();
    await expect(page).toHaveURL(/#\/(projects\?focus=|observe\/)/, { timeout: 60_000 });
    const projects = async () =>
      (await apiFetch(page, 'speculate-api://engine/v2/projects')).json as {
        projects: { id: string; name: string }[];
      };
    const list = (await projects()).projects;
    expect(list.map((p) => p.name)).toEqual(['Stand-in sample']);
    const prefs = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('speculate.prefs.v1') ?? '{}'),
    );
    expect(prefs.activeProjectId).toBe(list[0]!.id);
    expect(prefs.firstRun).toBe(false);

    // The wordmark opens Welcome back: only Continue, no Projects list.
    await page.getByTestId('rail-wordmark').click();
    await expect(page.getByTestId('welcome-returning')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Projects' })).toHaveCount(0);

    // Bring the intro back; opening the sample now finds the project it already has.
    await page.evaluate(() => {
      const k = 'speculate.prefs.v1';
      localStorage.setItem(
        k,
        JSON.stringify({ ...JSON.parse(localStorage.getItem(k) ?? '{}'), firstRun: true }),
      );
    });
    await page.reload();
    await page.waitForSelector('[data-testid="welcome-first-run"]');
    await page.evaluate(() => (window.location.hash = '#/'));
    await page.getByTestId('welcome-open-sample').click();
    await expect(page).toHaveURL(/#\/(projects\?focus=|observe\/)/, { timeout: 60_000 });
    await expect(page.getByRole('dialog', { name: 'Open the sample' })).toHaveCount(0);
    expect((await projects()).projects).toHaveLength(1);
    await app.close();
  } finally {
    engine.stop();
  }
});

test('first start without the sample: the card says so and its button is disabled', async () => {
  const { app, page } = await launch({ SPECULATE_SAMPLE_DIR: tmp('speculate-nosample-') });
  await expect(page.getByTestId('welcome-sample-missing')).toBeVisible();
  await expect(page.getByTestId('welcome-open-sample')).toHaveAttribute('aria-disabled', 'true');
  await app.close();
});
