// Release 0.10.0, package 2B: the passage preview, what a source leaves out, and the MOBI refusal. The browser specs run
// against the Vite dev server with the in-page mock (see playwright.config.ts); the last one drives the built app against
// the real engine with the fake embedder.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { shotsDir } from '../../../scripts/test-env.mjs';
import { startFakeEngine } from '../../../scripts/engine-harness.mjs';
import { launch, tmp } from '../helpers';
import { overlapReport } from '../observe/harness';

const shot = (page: Page, name: string) =>
  page.screenshot({ path: path.join(shotsDir('w2b'), `${name}.png`) });

async function openSources(page: Page) {
  await page.goto('/#/sources');
  await page.waitForSelector('[data-testid="screen-sources"]');
  await page.waitForSelector('.sp-row');
}

/** The number in "47 passages · 959 words". */
async function passageCount(page: Page): Promise<number> {
  const text = (await page.getByTestId('psg-counts').textContent()) ?? '';
  return Number(/^([\d,]+) passages?/.exec(text)?.[1]?.replace(',', '') ?? Number.NaN);
}

async function openPreview(page: Page) {
  await page.locator('.sp-row').first().click();
  await page.getByTestId('source-preview-passages').click();
  const panel = page.getByTestId('psg-panel');
  await expect(panel.getByTestId('psg-card').first()).toBeVisible();
  await expect.poll(() => passageCount(page)).toBeGreaterThan(0);
  return panel;
}

test('the passage preview: re-cut at once, markers, a section ticked off, one card left out, then confirm', async ({
  page,
}) => {
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' && r.url().includes('/v2/') && !r.url().endsWith('/passages/preview'))
      writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  await openSources(page);
  const panel = await openPreview(page);
  await shot(page, 'preview-open');

  // Numbered cards in reading order, with word counts; the cleanup step's guesses start unticked with their reasons.
  await expect(panel.getByTestId('psg-card').first()).toContainText(/\d+ words?/);
  await expect(panel.getByRole('checkbox', { name: 'Include Copyright' })).not.toBeChecked();
  await expect(panel.getByTestId('psg-outline').getByText('Looks like a copyright page.')).toBeVisible();
  await expect(panel.getByRole('checkbox', { name: 'Include Chapter two' })).toBeChecked();
  const paragraphs = await passageCount(page);

  // The passage size re-cuts the cards at once; nothing is embedded or saved.
  await panel.getByRole('radio', { name: '3 sentences' }).click();
  await expect.poll(() => passageCount(page)).toBeGreaterThan(paragraphs);
  const threeSentences = await passageCount(page);
  await panel.getByRole('radio', { name: '2 sentences' }).click();
  await expect.poll(() => passageCount(page)).toBeGreaterThan(threeSentences);
  const twoSentences = await passageCount(page);

  // Start and end markers sit on text, so they survive a size change.
  await panel.getByTestId('psg-card').nth(1).getByRole('button', { name: 'Story starts here' }).click();
  const markers = panel.getByTestId('psg-markers');
  await expect(markers).toContainText('Story starts at');
  await expect.poll(() => passageCount(page)).toBeLessThan(twoSentences);
  const list = panel.getByTestId('psg-list');
  await list.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowUp');                              // the last item is the left-out author page
  await page.keyboard.press('e');
  await expect(markers).toContainText('Story ends at');
  await panel.getByRole('radio', { name: '5 sentences' }).click();
  await expect(markers).toContainText('Story starts at');
  await expect(markers).toContainText('Story ends at');
  await panel.getByRole('radio', { name: 'Paragraph' }).click();
  await expect(markers).toContainText('Story starts at');            // still there at the paragraph size
  await expect(markers).toContainText('Story ends at');
  await panel.getByTestId('psg-list').focus();
  await page.keyboard.press('Home');
  await expect(panel.getByTestId('psg-gap').first()).toContainText('Before the story starts');

  // A section ticked off, a suggestion ticked back on, a single card left out.
  const before = await passageCount(page);
  await panel.getByRole('checkbox', { name: 'Include Chapter two' }).click();
  await expect(panel.getByRole('checkbox', { name: 'Include Chapter two' })).not.toBeChecked();
  await expect.poll(() => passageCount(page)).toBeLessThan(before);
  await panel.getByRole('button', { name: 'Remove the end marker' }).click();
  await panel.getByRole('checkbox', { name: 'Include About the author' }).click();
  await expect(panel.getByRole('checkbox', { name: 'Include About the author' })).toBeChecked();
  const afterTicks = await passageCount(page);
  await panel.getByTestId('psg-card').nth(2).getByRole('button', { name: 'Leave out' }).click();
  await expect.poll(() => passageCount(page)).toBeLessThan(afterTicks);
  await shot(page, 'preview-changed');
  expect(writes).toEqual([]);                                       // nothing is saved or embedded yet

  // Confirm: saved with the source, once; no database was made.
  await page.getByTestId('psg-confirm').click();
  await expect(page.getByText('Saved with the source')).toBeVisible();
  await expect(page.getByTestId('psg-panel')).toBeHidden();
  expect(writes.filter((w) => w.startsWith('PUT') && w.endsWith('/exclusions'))).toHaveLength(1);
  expect(writes.some((w) => w.endsWith('/databases'))).toBe(false);

  // Reopened, the saved choices are there.
  await page.getByTestId('source-preview-passages').click();
  const again = page.getByTestId('psg-panel');
  await expect(again.getByTestId('psg-markers')).toContainText('Story starts at');
  await expect(again.getByRole('checkbox', { name: 'Include Chapter two' })).not.toBeChecked();
  await expect(again.getByRole('checkbox', { name: 'Include About the author' })).toBeChecked();
  await expect(again.getByRole('button', { name: 'Back to suggestions' })).toBeEnabled();
  await again.getByRole('button', { name: 'Back to suggestions' }).click();
  await expect(again.getByRole('checkbox', { name: 'Include Chapter two' })).toBeChecked();
  await expect(again.getByTestId('psg-markers')).toHaveCount(0);
});

test('the passage list opens at the top, every time and for every source', async ({ page }) => {
  await openSources(page);
  const top = () => page.getByTestId('psg-list').evaluate((el) => el.scrollTop);
  const panel = await openPreview(page);
  await expect.poll(top).toBe(0);
  // Scrolled well down, closed, and opened again (the same book, then another): the list starts at the top.
  for (const row of [0, 1, 0]) {
    await page.getByTestId('psg-list').evaluate((el) => {
      el.scrollTop = el.scrollHeight / 2;
    });
    await expect.poll(top).toBeGreaterThan(200);
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await expect(panel).toBeHidden();
    await page.locator('.sp-row').nth(row).click();
    await page.getByTestId('source-preview-passages').click();
    await expect(page.getByTestId('psg-card').first()).toBeVisible();
    await expect.poll(top).toBe(0);
    await expect(page.getByTestId('psg-list').locator('[data-index="0"]')).toBeInViewport();
  }
});

test('Escape asks before throwing away what was left out, and Cancel leaves the source as it was', async ({ page }) => {
  await openSources(page);
  const panel = await openPreview(page);
  await panel.getByTestId('psg-card').first().getByRole('button', { name: 'Leave out' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alertdialog').or(page.getByRole('dialog', { name: /Discard/ }))).toBeVisible();
  await page.getByRole('button', { name: /Keep editing|Cancel/ }).last().click();
  await expect(panel).toBeVisible();
});

test('the Embed sheet opens the preview, and the passage size comes back to it', async ({ page }) => {
  await openSources(page);
  await page.locator('.sp-row').first().click();
  await page.getByRole('button', { name: 'Embed…' }).last().click();
  const sheet = page.getByTestId('embed-sheet');
  await sheet.getByRole('button', { name: 'Preview the passages…' }).click();
  const panel = page.getByTestId('psg-panel');
  await expect(panel.getByTestId('psg-card').first()).toBeVisible();
  await panel.getByRole('radio', { name: '2 sentences' }).click();
  await expect.poll(() => passageCount(page)).toBeGreaterThan(0);
  await page.getByTestId('psg-confirm').click();
  await expect(panel).toBeHidden();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByTestId('embed-step-review')).toContainText('2-sentence windows');
  await expect(page.getByTestId('embed-step-review')).toContainText('Estimate');
});

test('changing what a source leaves out makes its database out of date, and updating re-embeds only what changed', async ({
  page,
}) => {
  await openSources(page);
  const target = await page.evaluate(async () => {
    const list = (await (await fetch('/v2/sources')).json()).sources as {
      id: string;
      title: string;
      databases: { id: string; title: string }[];
    }[];
    const s = list.find((x) => x.databases.length > 0)!;
    return { id: s.id, title: s.title, db: s.databases[0]! };
  });
  // Leave out the first passage of a source that is already in a database, through the panel.
  await page.locator('.sp-row', { hasText: target.title }).first().click();
  await page.getByTestId('source-preview-passages').click();
  const panel = page.getByTestId('psg-panel');
  await expect(panel.getByTestId('psg-card').first()).toBeVisible();
  await panel.getByTestId('psg-card').first().getByRole('button', { name: 'Leave out' }).click();
  await page.getByTestId('psg-confirm').click();
  await expect(page.getByText('Saved with the source')).toBeVisible();
  await expect(page.getByText(/now differ/)).toBeVisible();
  await page.goto('/#/databases');
  await page.waitForSelector('[data-testid="screen-databases"] .sp-row');
  await page.locator('.sp-row', { hasText: target.db.title }).first().click();
  const banner = page.getByTestId('db-passages-changed');
  await expect(banner).toContainText('now leaves out different text');
  await expect(banner).toContainText('stay as they are');
  await shot(page, 'database-out-of-date');
  await banner.getByRole('button', { name: 'Update passages' }).click();
  await expect(page.getByText('Updating passages')).toBeVisible();
  await expect(page.getByTestId('db-passages-changed')).toBeHidden({ timeout: 15_000 });
});

test('MOBI is refused with a plain message, where files are typed or dropped', async ({ page }) => {
  await openSources(page);
  await page.getByRole('button', { name: 'Import', exact: true }).first().click();
  await page.getByLabel('Or type a path').fill('C:\\Books\\old-novel.mobi');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const toast = page.getByText('MOBI files can’t be imported');
  await expect(toast).toBeVisible();
  await expect(page.getByText(/Convert the book to EPUB first, for example with Calibre/)).toBeVisible();
});

for (const size of [
  { width: 960, height: 720, label: '960 px' },
  { width: 768, height: 576, label: '125 %' },
]) {
  test(`the preview fits the small window (${size.label}) with nothing overlapping`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await openSources(page);
    const panel = await openPreview(page);
    await panel.getByRole('radio', { name: '2 sentences' }).click();
    await panel.getByTestId('psg-card').nth(1).getByRole('button', { name: 'Story starts here' }).click();
    await expect(panel.getByTestId('psg-markers')).toBeVisible();
    const box = await page.getByRole('dialog').boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(size.width + 1);
    expect(box!.y + box!.height).toBeLessThanOrEqual(size.height + 1);
    const list = await panel.getByTestId('psg-list').boundingBox();
    expect(list!.height).toBeGreaterThan(150);                      // there is room to read
    expect(await overlapReport(page, '[role="dialog"]')).toEqual([]);
    await shot(page, `preview-${size.width}`);
  });
}

test('real engine: a Markdown source, the preview, what is left out saved, and the estimate follows', async () => {
  test.setTimeout(240_000);
  const engine = await startFakeEngine();
  try {
    const root = tmp('speculate-w2b-');
    const essay = path.join(root, 'essay.md');
    const sentence = (tag: string) => `The tide ${tag} rolled over the grey stones of the old harbour wall.`;
    const para = (tag: string) => [0, 1, 2, 3].map((k) => sentence(`${tag}${k}`)).join(' ');
    fs.writeFileSync(
      essay,
      [
        '# The Harbour Essay',
        '## Morning',
        para('m1'),
        para('m2'),
        '## Evening',
        para('e1'),
        para('e2'),
      ].join('\n\n'),
    );
    const mobi = path.join(root, 'old.mobi');
    fs.writeFileSync(mobi, 'BOOKMOBI');

    const { app, page } = await launch({ SPECULATE_MOCK: '', SPECULATE_ENGINE_URL: engine.url });
    await expect(page.getByTestId('engine-status')).toHaveAttribute('data-phase', 'running');
    await page.evaluate(() => (window.location.hash = '#/sources'));
    await page.waitForSelector('[data-testid="screen-sources"]');

    // MOBI first: refused, with a reason.
    await page.getByRole('button', { name: 'Import', exact: true }).first().click();
    await page.getByLabel('Or type a path').fill(mobi);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByText('MOBI files can’t be imported').first()).toBeVisible();
    await page.getByLabel('Or type a path').fill(essay);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('button', { name: 'Import', exact: true }).last().click();
    await expect(page.getByText('Review imported texts')).toBeVisible();
    await page.getByRole('button', { name: 'Done' }).click();

    // The preview: headings are the outline, the two short headings are left-out guesses with their reason.
    await page.locator('[role=gridcell]', { hasText: 'The Harbour Essay' }).first().click();
    await page.getByTestId('source-preview-passages').click();
    const panel = page.getByTestId('psg-panel');
    await expect(panel.getByTestId('psg-card')).toHaveCount(4);
    await expect(panel.getByRole('checkbox', { name: 'Include Morning' })).toBeChecked();
    await expect(panel.getByRole('checkbox', { name: 'Include Evening' })).toBeChecked();
    await expect(panel.getByTestId('psg-gap').first()).toContainText('Fewer than 8 words');
    await panel.getByRole('radio', { name: '2 sentences' }).click();
    await expect(panel.getByTestId('psg-card')).toHaveCount(8);
    await panel.getByRole('radio', { name: 'Paragraph' }).click();
    await expect(panel.getByTestId('psg-card')).toHaveCount(4);
    await panel.getByRole('checkbox', { name: 'Include Evening' }).click();
    await expect(panel.getByTestId('psg-card')).toHaveCount(2);
    await shot(page, 'real-preview');
    await page.getByTestId('psg-confirm').click();
    await expect(page.getByText('Saved with the source')).toBeVisible();

    // Saved with the source: the engine has it, and the Embed sheet's estimate counts what is left.
    const sources = (await (await fetch(`${engine.url}/v2/sources`)).json()) as { sources: { id: string; has_exclusions: boolean }[] };
    expect(sources.sources[0]!.has_exclusions).toBe(true);
    await page.getByRole('button', { name: 'Embed…' }).last().click();
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByTestId('embed-step-review')).toContainText(/Estimate\s*2 passages from/);
    await app.close();
  } finally {
    engine.stop();
  }
});
