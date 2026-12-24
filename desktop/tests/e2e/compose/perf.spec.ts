import { expect, test } from '@playwright/test';
import { seedIds } from './helpers';

// Hosted CI runners are about twice as slow as a desktop PC, so the time budgets below get that much more room there.
const SLOWER = process.env.CI ? 2.5 : 1;

/**
 * Benchmark: a 30,000-word text, cycling words with the keyboard. Records the frame times of the page while the engine
 * round trips and editor updates happen. Headless Chromium paints in software, so the budget is looser than a GPU's
 * 16.7 ms; the result is printed so regressions are visible (see docs in tests/unit/compose/perf.test.ts).
 */
test('30,000-word text: cycling stays smooth', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/#/texts');
  await page.waitForTimeout(500);
  const ids = await seedIds(page);
  const made = await page.evaluate(async (groupId) => {
    const w = [
      'grey',
      'harbour',
      'lantern',
      'quiet',
      'water',
      'orchard',
      'rain',
      'salt',
      'engine',
      'window',
    ];
    const paras: string[] = [];
    for (let p = 0; p < 500; p++) {
      const line: string[] = [];
      for (let i = 0; i < 60; i++) line.push(w[(p * 7 + i * 3) % w.length]!);
      paras.push(line.join(' ') + '.');
    }
    const post = async (u: string, b: unknown) =>
      (
        await fetch(u, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(b),
        })
      ).json();
    const t = (
      await post('/v2/texts', { title: 'Long', text: paras.join('\n\n'), detect_pages: false })
    ).text;
    const v = (await post(`/v2/texts/${t.id}/variants`, { group_id: groupId })).variant;
    return { textId: t.id as string, variantId: v.id as string };
  }, ids.groupId);
  await page.goto(`/#/compose/${made.textId}?variant=${made.variantId}`);
  const pm = page.locator('[data-testid="compose-sheet"] .ProseMirror');
  await pm.waitFor();
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    const w = window as unknown as { __frames: number[] };
    w.__frames = [];
    let last = performance.now();
    const tick = (t: number) => {
      w.__frames.push(t - last);
      last = t;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await pm.focus();
  await page.keyboard.press('ArrowRight');
  const t0 = Date.now();
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
  }
  await expect(page.locator('.fx-mark').first()).toBeVisible();
  const elapsed = Date.now() - t0;
  const frames = await page.evaluate(() => (window as unknown as { __frames: number[] }).__frames);
  const sorted = [...frames].sort((a, b) => a - b);
  const p50 = sorted[Math.floor(sorted.length * 0.5)]!;
  const p95 = sorted[Math.floor(sorted.length * 0.95)]!;
  const words = await page.evaluate(
    () => document.querySelector('.ProseMirror')!.textContent!.split(/\s+/).length,
  );
  console.log(
    `BENCH ${words} words, 40 cycles in ${elapsed} ms; frame p50 ${p50.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, max ${sorted[sorted.length - 1]!.toFixed(1)} ms`,
  );
  expect(words).toBeGreaterThan(29_000);
  expect(p95).toBeLessThan(34 * SLOWER);
});
