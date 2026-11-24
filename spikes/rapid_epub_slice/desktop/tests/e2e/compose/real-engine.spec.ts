import { expect, test } from '@playwright/test';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFakeEngine } from '../../../scripts/engine-harness.mjs';
import { newCompositionFrame } from '../../../src/features/zines/model';
import { port } from '../../../scripts/test-env.mjs';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = Record<string, any>;
const ENGINE_PORT = port('engine'); // the Vite proxy's target
const VITE_PORT = port('composeReal');

async function api(method: string, p: string, body?: unknown) {
  const res = await fetch(`http://127.0.0.1:${ENGINE_PORT}${p}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json()) as J };
}

/** A leftover server on the Vite port would serve the page instead of ours (with the wrong engine), so refuse. */
async function refuseStaleVite(): Promise<void> {
  // The previous test's server may still be closing its socket: give it a few seconds before calling it stale.
  let stale = true;
  for (let i = 0; i < 20 && stale; i++) {
    stale = await fetch(`http://127.0.0.1:${VITE_PORT}/`).then(
      () => true,
      () => false,
    );
    if (stale) await new Promise((r) => setTimeout(r, 500));
  }
  expect(stale, `port ${VITE_PORT} is already in use; stop the leftover server`).toBe(false);
}

/** Vite on the real-engine port: no mock, and its /v2 proxy points at the engine port. */
function startVite() {
  return spawn(
    process.execPath,
    [
      'node_modules/vite/bin/vite.js',
      '--host',
      '127.0.0.1',
      '--port',
      String(VITE_PORT),
      '--strictPort',
    ],
    {
      cwd: process.cwd(),
      stdio: 'ignore',
      env: { ...process.env, VITE_SPECULATE_MOCK: '' },
    },
  );
}

async function waitForVite(): Promise<void> {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${VITE_PORT}/`)).ok) return;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

/** Real-engine journey: engine (fake embedder) + Vite with the /v2 proxy, no mock. Headless Chromium. */
test('real engine: group -> variant -> cycle a word -> format -> undo, all through the engine', async ({
  page,
}) => {
  test.setTimeout(240_000);
  await refuseStaleVite();
  const engine = await startFakeEngine({ port: ENGINE_PORT });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compose-real-'));
  const file = path.join(dir, 'sea.txt');
  fs.writeFileSync(
    file,
    'The grey sea rolled under the pale harbour light.\n\nGulls cried above the cold water and the lonely lighthouse.\n\nSalt wind carried the sea song across the quiet bay.\n',
  );
  const vite = startVite();
  try {
    const src = (await api('POST', '/v2/sources/import', { paths: [file] })).json;
    const sourceId = (src.sources ?? src.imported)[0].id as string;
    const models = (await api('GET', '/v2/models')).json.models as { name: string }[];
    const job = (
      await api('POST', '/v2/databases', {
        title: 'Sea',
        model: models[0]!.name,
        chunking: { mode: 'paragraph' },
        source_ids: [sourceId],
      })
    ).json;
    const dbId = (job.database?.id ?? job.job?.db_id) as string;
    for (let i = 0; i < 120; i++) {
      const j = (await api('GET', `/v2/jobs/${job.job.id}`)).json.job;
      if (['done', 'succeeded', 'completed'].includes(j.status)) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    const group = (
      await api('POST', '/v2/groups', {
        name: 'Sea words',
        db_id: dbId,
        query: { kind: 'text', text: 'sea' },
        top_n: 3,
      })
    ).json.group;
    const text = (
      await api('POST', '/v2/texts', {
        title: 'Real journey',
        text: 'The old harbour keeps a patient lantern above the quiet water.',
      })
    ).json.text;
    const variant = (await api('POST', `/v2/texts/${text.id}/variants`, { group_id: group.id }))
      .json.variant;

    await page.setViewportSize({ width: 1920, height: 1080 });
    await waitForVite();
    await page.goto(`http://127.0.0.1:${VITE_PORT}/#/compose/${text.id}?variant=${variant.id}`);
    const pm = page.locator('[data-testid="compose-sheet"] .ProseMirror');
    await pm.waitFor();
    await pm.focus();
    await page.keyboard.press('ArrowRight');
    for (let i = 0; i < 9; i++) {
      await page.keyboard.press('Enter');
      try {
        await page.locator('.fx-mark').first().waitFor({ timeout: 1500 });
        break;
      } catch {
        await page.keyboard.press('ArrowRight');
      }
    }
    await expect(page.locator('.fx-mark').first()).toBeVisible();
    let v = (await api('GET', `/v2/variants/${variant.id}`)).json.variant;
    expect(v.marks.length).toBeGreaterThan(0);
    expect(v.group_id).toBe(group.id);

    await page.getByRole('radio', { name: 'Edit text' }).click();
    await pm.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Control+i');
    await expect
      .poll(
        async () =>
          (await api('GET', `/v2/variants/${variant.id}`)).json.variant.format.runs.some(
            (r: { italic: boolean }) => r.italic,
          ),
        { timeout: 15_000 },
      )
      .toBe(true);
    await page.keyboard.press('Control+z'); // engine undo of the format change
    await expect
      .poll(
        async () =>
          (await api('GET', `/v2/variants/${variant.id}`)).json.variant.format.runs.some(
            (r: { italic: boolean }) => r.italic,
          ),
        { timeout: 15_000 },
      )
      .toBe(false);
    v = (await api('GET', `/v2/variants/${variant.id}`)).json.variant;
    expect(v.marks.length).toBeGreaterThan(0);
  } finally {
    vite.kill();
    engine.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

type Frame = Record<string, unknown>;

/**
 * Pinned versions against the real engine: a composition frame pinned at revision r keeps showing the poem as it was
 * (`GET /variants/{id}?revision=r`), says "Newer version" once the variant has moved on, and "Update to latest" moves the
 * pin and saves it through the engine.
 */
test('real engine: a zine frame pinned at an older revision shows its poem, a newer-version badge, and updates', async ({
  page,
}) => {
  test.setTimeout(240_000);
  await refuseStaleVite();
  const engine = await startFakeEngine({ port: ENGINE_PORT });
  const vite = startVite();
  try {
    const text = (
      await api('POST', '/v2/texts', {
        title: 'Pinned journey',
        text: 'The old harbour keeps a patient lantern above the quiet water.',
      })
    ).json.text;
    const variant = (await api('POST', `/v2/texts/${text.id}/variants`, {})).json.variant;
    const edit = async (revision: number, to: string) => {
      const r = await api('POST', `/v2/variants/${variant.id}/edit`, {
        expected_revision: revision,
        char_start: 0,
        char_end: 3,
        replacement: to,
      });
      expect(r.status).toBe(200);
      return r.json.variant.revision as number;
    };
    const pinned = await edit(variant.revision, 'One');
    const latest = await edit(pinned, 'Two');
    expect(latest).toBeGreaterThan(pinned);

    // the engine answers for the pinned revision and for the latest
    const old = (await api('GET', `/v2/variants/${variant.id}?revision=${pinned}`)).json.variant;
    expect(old.current_text).toMatch(/^One old harbour/);
    expect((await api('GET', `/v2/variants/${variant.id}`)).json.variant.current_text).toMatch(
      /^Two old harbour/,
    );

    // a version-2 zine (no `version` sent) with one composition frame pinned at that revision
    const made = await api('POST', '/v2/zines', {
      title: 'Pinned',
      format: 'reader',
      page_size: 'A6',
    });
    expect(made.status).toBe(201);
    expect(made.json.zine.version).toBe(2);
    expect(
      (
        await api('POST', '/v2/zines', {
          title: 'Old',
          format: 'reader',
          page_size: 'A6',
          version: 1,
        })
      ).status,
    ).toBe(422);
    const zineId = made.json.zine.id as string;
    const frame: Frame = {
      ...newCompositionFrame({ x: 0.1, y: 0.1, w: 0.8, h: 0.5 }),
      id: 'pinned',
      variant_id: variant.id,
      revision: pinned,
      show_marks: false,
      show_title: false,
    };
    const saved = await api('PATCH', `/v2/zines/${zineId}`, {
      expected_revision: made.json.zine.revision,
      pages: [{ ...made.json.zine.pages[0], frames: [frame] }],
    });
    expect(saved.status).toBe(200);
    expect(saved.json.zine.references).toEqual([
      expect.objectContaining({
        kind: 'variant',
        id: variant.id,
        revision: pinned,
        latest_revision: latest,
        missing: false,
      }),
    ]);

    await page.setViewportSize({ width: 1920, height: 1080 });
    await waitForVite();
    await page.goto(`http://127.0.0.1:${VITE_PORT}/#/zines/${zineId}`);
    await page.waitForSelector('[data-testid="studio-canvas"]');
    await page.waitForSelector('.studio-page.is-active .zp');
    const skip = page.getByRole('button', { name: 'Skip' });
    if (await skip.count()) await skip.click();

    const box = page.locator('.studio-page.is-active [data-frame-id="pinned"]');
    await expect(box.locator('.zf-poem')).toContainText('One old harbour');
    await expect(box.getByTestId('newer-version')).toHaveCount(0); // nothing is written over the text

    const b = await box.boundingBox();
    if (!b) throw new Error('the pinned frame is not visible');
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    const note = page.getByTestId('version-note');
    await expect(note).toContainText('Showing version from');
    await expect(note.getByRole('button')).toHaveCount(0);
    await page.getByTestId('match-compose').click();
    await expect(box.locator('.zf-poem')).toContainText('Two old harbour');
    await expect(page.getByTestId('version-chip')).toHaveCount(0);
    await expect(page.getByTestId('save-state')).toHaveAttribute('data-state', 'saved', {
      timeout: 15_000,
    });

    // the engine stored the moved pin
    const after = (await api('GET', `/v2/zines/${zineId}`)).json.zine;
    expect(after.pages[0].frames[0].revision).toBe(latest);
    expect(after.references[0]).toMatchObject({ revision: latest, latest_revision: latest });
  } finally {
    vite.kill();
    engine.stop();
  }
});
