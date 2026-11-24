// Package 5F: prepared theme words travel in a project archive. Two real engines (the fake embedder): the first prepares
// a saved theme's word list and exports the project; the second imports it, and opening the saved theme there shows its
// words at once, with no "prepare the word list" step.
import { expect, test, type Browser } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFakeEngine } from '../../../scripts/engine-harness.mjs';
import { launch, open, startDev, type DevServer } from './harness';
import { port } from '../../../scripts/test-env.mjs';

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const sea = 'sea harbour gull wave salt rock tide shore boat wind'.split(' ');
const city = 'city neon fog taxi tower rain signal engine street glass'.split(' ');
const book = (w: string[]) =>
  Array.from(
    { length: 12 },
    (_, i) =>
      Array.from({ length: 10 }, (_, k) => w[(i * 3 + k * 7) % w.length]!).join(' ') +
      ' under the quiet morning light.',
  ).join('\n\n');

test('export with the theme words, import elsewhere: the saved theme opens with its words ready', async () => {
  test.setTimeout(240_000);
  const a = await startFakeEngine();
  const b = await startFakeEngine();
  const dev: DevServer = await startDev(port('observeReal'), false);
  const browser: Browser = await launch();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'theme-archive-e2e-'));
  const fwd = (p: string) => p.split(path.sep).join('/');
  try {
    const call = (engine: { url: string }) => async (method: string, p: string, body?: unknown): Promise<J> => {
      const r = await fetch(engine.url + p, {
        method,
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      return (await r.json()) as J;
    };
    const callA = call(a);
    const callB = call(b);
    const finish = async (c: ReturnType<typeof call>, id: string) => {
      for (let i = 0; i < 600; i++) {
        const j = (await c('GET', `/v2/jobs/${id}`)).job;
        if (['completed', 'failed', 'cancelled'].includes(j.status)) {
          expect(j.status, JSON.stringify(j.error)).toBe('completed');
          return j;
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      throw new Error('job did not finish');
    };
    const paths = [
      ['sea.txt', book(sea)],
      ['city.txt', book(city)],
    ].map(([n, t]) => {
      const f = path.join(dir, n!);
      fs.writeFileSync(f, t!, 'utf8');
      return fwd(f);
    });
    const imp = await callA('POST', '/v2/sources/import', { paths });
    const made = await callA('POST', '/v2/databases', {
      title: 'Theme DB',
      model: 'fake-embed',
      chunking: { mode: 'paragraph' },
      source_ids: (imp.sources as J[]).map((s) => s.id as string),
    });
    await finish(callA, made.job.id);
    const dbA = made.database.id as string;
    await callA('POST', `/v2/databases/${dbA}/themes`, { name: 'Sea', spec: { phrases: ['sea harbour wave', 'gull salt tide'] } });
    const vocab = await callA('POST', `/v2/databases/${dbA}/theme-vocabulary`);
    await finish(callA, vocab.job.id);
    const project = (await callA('POST', '/v2/projects', { name: 'Theme project' })).project;
    await callA('POST', `/v2/projects/${project.id}/items`, { item_kind: 'db', item_id: dbA });
    const plan = await callA('GET', `/v2/project-archives/export-plan?project_id=${project.id}`);
    expect(plan.theme_words).toBe(true);
    const target = fwd(path.join(dir, 'theme-words.speculate'));
    const exp = await callA('POST', '/v2/project-archives/export', { project_id: project.id, path: target });
    await finish(callA, exp.job.id);
    const pv = await callB('POST', '/v2/project-archives/inspect', { path: target });
    expect(pv.theme_words).toBe(1);
    const inb = await callB('POST', '/v2/project-archives/import', { path: target });
    const done = await finish(callB, inb.job.id);
    expect(done.result.theme_words).toBe(1);

    const { page, context, errors } = await open(browser, dev.url + '/#/observe');
    await page.route(/\/v2\//, async (route) => {
      const req = route.request();
      const headers = { ...req.headers() };
      delete headers.origin;
      delete headers.referer;
      const u = new URL(req.url());
      const res = await route.fetch({ url: b.url + u.pathname + u.search, headers });
      await route.fulfill({ response: res });
    });
    await page.reload();
    await page.locator('.sp-row__title', { hasText: 'Theme DB' }).dblclick();
    await page.getByTestId('query-input').waitFor();
    await page
      .getByRole('radiogroup', { name: 'Right panel' })
      .getByRole('radio', { name: 'Theme words' })
      .click();
    await page.getByRole('combobox', { name: 'Saved themes' }).click();
    await page.getByRole('option', { name: /Sea/ }).click(); // using a saved theme runs it
    await expect(page.getByTestId('theme-list')).toBeVisible();
    const lists = page.getByRole('radiogroup', { name: 'Word lists' });
    await lists.getByRole('radio', { name: 'Sounds like' }).click();
    await expect(page.getByTestId('theme-word').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('theme-vocab-build')).toHaveCount(0);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    expect(errors.filter((e) => !/404|503/.test(e))).toEqual([]);
    await context.close();
  } finally {
    await browser.close();
    dev.stop();
    a.stop();
    b.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
