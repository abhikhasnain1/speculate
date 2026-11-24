import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { wordPoint } from './helpers';

// 3C: theme-steered swaps and the poem drift meter, in a real browser against the mock. Click-to-swap stays the core: these
// tests also prove that with steering off a click is exactly what it was, and that a steered swap is an ordinary swap.

const PANEL = '[data-testid="compose-word-panel"]';
const SHEET = '[data-testid="compose-sheet"] .ProseMirror';
const SETTLE = 450;
const poem =
  'The grey harbour walked home.\n\nA lantern keeps the towers and saw the lights.\n\nRain followed the road.';

async function openPoem(page: Page): Promise<{ textId: string; variantId: string }> {
  await page.goto('/#/texts');
  await page.waitForSelector('[data-testid="shell"], main, #root >> nth=0');
  await page.waitForTimeout(400);
  const ids = await page.evaluate(async (text) => {
    const post = async (u: string, body: unknown) =>
      await (
        await fetch(u, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
      ).json();
    const t = (await post('/v2/texts', { title: 'Steering poem', text, detect_pages: false })).text;
    const v = (await post(`/v2/texts/${t.id}/variants`, {})).variant;
    return { textId: t.id as string, variantId: v.id as string };
  }, poem);
  await page.goto(`/#/compose/${ids.textId}?variant=${ids.variantId}&group=grp_mock_rain`);
  await page.waitForSelector(SHEET);
  await page.waitForTimeout(300);
  return ids;
}

const panel = (page: Page): Locator => page.locator(`${PANEL}:not([hidden])`);
const marks = (page: Page): Locator => page.locator(`${SHEET} .fx-mark`);
const sheetText = (page: Page): Promise<string> => page.locator(SHEET).innerText();
const themeButton = (page: Page): Locator => page.getByTestId('compose-theme-button');

async function rightClick(page: Page, word: string) {
  const p = await wordPoint(page, word);
  await page.mouse.click(p.x, p.y, { button: 'right' });
  await expect(panel(page)).toBeVisible();
}
async function leftClick(page: Page, word: string) {
  const p = await wordPoint(page, word);
  await page.mouse.click(p.x, p.y);
  await page.waitForTimeout(SETTLE);
}
async function openTools(page: Page) {
  const toggle = page.getByTestId('compose-language-toggle');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}
async function openList(page: Page): Promise<string[]> {
  await openTools(page);
  await page.getByTestId('compose-candidates-open').click();
  await expect(page.getByTestId('compose-candidates-list')).toBeVisible();
  return page.getByTestId('compose-candidates-list').locator('.cmp-cl__word').allInnerTexts();
}

/** The plain candidate list of a word, from the mock itself, so the test can pick a word that is not first. */
async function plainList(page: Page, variantId: string, word: string): Promise<string[]> {
  return page.evaluate(
    async ([vid, w, text]) => {
      const i = (text as string).indexOf(w as string);
      const r = await fetch(
        `/v2/variants/${vid}/candidates?char_start=${i}&char_end=${i + (w as string).length}&group_id=grp_mock_rain`,
      );
      return ((await r.json()).items as { form: string }[]).map((x) => x.form);
    },
    [variantId, word, poem],
  );
}

/** Opens the Theme panel and steers toward typed phrases. */
async function steerToward(page: Page, phrases: string[]) {
  await themeButton(page).click();
  await expect(page.getByTestId('compose-theme')).toBeVisible();
  await page.getByRole('combobox', { name: 'Theme' }).click();
  await page.getByRole('option', { name: /Type phrases/ }).click();
  await page.getByTestId('compose-theme-phrases').fill(phrases.join('\n'));
  await page.getByTestId('compose-theme-use').click();
  await page.getByRole('switch', { name: 'Lean swaps toward this theme' }).click();
  await expect(page.getByRole('switch', { name: 'Lean swaps toward this theme' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
}

test('steering is off until it is turned on, and a plain click is exactly what it was', async ({
  page,
}) => {
  const { variantId } = await openPoem(page);
  await expect(themeButton(page)).not.toHaveAttribute('data-steering', 'true');
  await rightClick(page, 'harbour');
  await expect(page.getByTestId('compose-word-steer')).toHaveCount(0);
  const plain = await openList(page);
  await expect(page.getByTestId('compose-candidates-steer')).toHaveCount(0);
  expect(plain).toEqual(await plainList(page, variantId, 'harbour'));
  await expect(page.locator('[data-testid="compose-candidate-fit"]')).toHaveCount(0);
});

test('turning steering on re-ranks the list toward the theme, quietly, and a click leans the same way; off restores the plain click', async ({
  page,
}) => {
  // every swap request the page sends: while steering is on it carries a steer, otherwise it carries none
  const cycles: { steer: unknown }[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/cycle$/.test(r.url()))
      cycles.push({ steer: r.postDataJSON().steer });
  });
  const { variantId } = await openPoem(page);
  const before = await sheetText(page);
  const plain = await plainList(page, variantId, 'harbour');
  expect(plain.length).toBeGreaterThan(4);
  const wanted = plain[Math.floor(plain.length / 2)]!; // a word in the middle of the plain list
  // 1. the plain click, recorded, then undone
  await leftClick(page, 'harbour');
  const plainAfter = await sheetText(page);
  expect(plainAfter).not.toBe(before);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(SETTLE);
  expect(await sheetText(page)).toBe(before);
  // 2. steer toward a theme that names the wanted word
  await steerToward(page, [wanted, 'a theme of this word']);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('compose-theme')).toHaveCount(0);
  await expect(themeButton(page)).toHaveAttribute('data-steering', 'true'); // quiet, but visible: the button is pressed
  await expect(page.locator(SHEET)).toBeFocused(); // Escape gave focus back to the sheet
  await rightClick(page, 'harbour');
  await expect(page.getByTestId('compose-word-steer')).toContainText('Leaning toward');
  const steered = await openList(page);
  expect([...steered].sort()).toEqual([...plain].sort()); // the same words, only reordered
  expect(steered.indexOf(wanted)).toBeLessThan(plain.indexOf(wanted));
  expect(steered.indexOf(wanted)).toBeLessThanOrEqual(2);
  await expect(page.getByTestId('compose-candidates-steer')).toContainText('Leaning toward');
  expect(await page.getByTestId('compose-candidate-fit').count()).toBe(steered.length);
  // choosing from the steered list is an ordinary swap
  await page.getByTestId('compose-candidates-list').getByText(wanted, { exact: true }).click();
  await page.waitForTimeout(SETTLE);
  expect(await sheetText(page)).toContain(wanted);
  await expect(marks(page)).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(SETTLE);
  expect(await sheetText(page)).toBe(before);
  // 3. a steered click starts among the best fits
  await page.locator(SHEET).click({ position: { x: 5, y: 5 } });
  await leftClick(page, 'harbour');
  await expect(marks(page)).toHaveCount(1);
  // the word panel follows the swapped word
  await expect(panel(page)).toBeVisible();
  await expect(page.getByTestId('compose-word-steer')).toContainText('Leaning toward');
  // the cycle's own pool (a singular noun swaps for singular nouns) is ranked toward the theme: a click starts among its first four
  await expect(page.locator('.cmp-strip__count')).toHaveText(/^[1-4] of \d+ nouns$/);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(SETTLE);
  expect(await sheetText(page)).toBe(before);
  // 4. off, from the word panel: the click is the plain click again
  if (!(await panel(page).isVisible())) await rightClick(page, 'harbour');
  await page.getByTestId('compose-word-steer').getByRole('button', { name: 'Turn off' }).click();
  await expect(page.getByTestId('compose-word-steer')).toHaveCount(0);
  await expect(themeButton(page)).not.toHaveAttribute('data-steering', 'true');
  await page.locator(SHEET).click({ position: { x: 5, y: 5 } });
  const sent = cycles.length;
  await leftClick(page, 'harbour');
  expect(await sheetText(page)).not.toBe(before);
  expect(cycles.length).toBe(sent + 1);
  expect(cycles.slice(0, 1).map((c) => c.steer)).toEqual([undefined]); // the first, plain click
  expect(cycles.slice(sent).map((c) => c.steer)).toEqual([undefined]); // and the click after turning it off
  expect(cycles.some((c) => c.steer !== undefined)).toBe(true); // while it was on, the click carried the steer
  expect(plainAfter).not.toBe(before);
});

test('the choice is remembered for this text, and not for another', async ({ page }) => {
  const { textId } = await openPoem(page);
  await steerToward(page, ['salt and storm']);
  await page.keyboard.press('Escape');
  await expect(themeButton(page)).toHaveAttribute('data-steering', 'true');
  // leave Compose and come back: the in-page mock keeps its texts, the browser keeps the choice
  await page.goto('/#/texts');
  await page.waitForTimeout(300);
  await page.goto(`/#/compose/${textId}?group=grp_mock_rain`);
  await page.waitForSelector(SHEET);
  await expect(themeButton(page)).toHaveAttribute('data-steering', 'true');
  const other = await page.evaluate(async () => {
    const r = await fetch('/v2/texts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Another poem',
        text: 'Rain on the road.',
        detect_pages: false,
      }),
    });
    return (await r.json()).text.id as string;
  });
  await page.goto(`/#/compose/${other}?group=grp_mock_rain`);
  await page.waitForSelector(SHEET);
  await expect(themeButton(page)).not.toHaveAttribute('data-steering', 'true');
  expect(textId).not.toBe(other);
});

test('the drift meter measures the swaps against random swapping and says so in plain words', async ({
  page,
}) => {
  const { variantId } = await openPoem(page);
  await themeButton(page).click();
  await page.getByRole('combobox', { name: 'Theme' }).click();
  await page.getByRole('option', { name: /Type phrases/ }).click();
  await page.getByTestId('compose-theme-phrases').fill('rain on the harbour\nsalt and storm');
  await page.getByTestId('compose-theme-use').click();
  // no swaps yet: the meter has nothing to measure
  await expect(page.getByTestId('compose-drift-says')).toHaveText('No swaps yet.');
  await page.keyboard.press('Escape');
  for (const w of ['harbour', 'towers', 'lights']) await leftClick(page, w);
  await themeButton(page).click();
  await expect(page.getByTestId('compose-drift-says')).toContainText('Measuring');
  await expect(page.getByTestId('compose-drift-bar')).toBeVisible({ timeout: 8000 });
  const says = await page.getByTestId('compose-drift-says').innerText();
  const api = await page.evaluate(async (vid) => {
    const r = await fetch(`/v2/variants/${vid}/drift`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ steer: { phrases: ['rain on the harbour', 'salt and storm'] } }),
    });
    return r.json();
  }, variantId);
  expect(api.status).toBe('ready');
  if (api.verdict === 'toward')
    expect(says).toMatch(
      /^Moved toward “rain on the harbour \+1”: more than random swapping would explain\.$/,
    );
  else if (api.verdict === 'away') expect(says).toMatch(/^Moved away from /);
  else expect(says).toBe('No clear movement yet.');
  expect(says).not.toMatch(/%/);
  await expect(page.getByTestId('compose-drift')).toContainText('random');
  if (api.movers.length) {
    await expect(page.getByTestId('compose-drift-movers').locator('li')).toHaveCount(
      api.movers.length,
    );
  } else await expect(page.getByTestId('compose-drift-movers')).toHaveCount(0);
  // the meter works whether or not steering is on: it measured toward the chosen theme with steering off
  await expect(themeButton(page)).not.toHaveAttribute('data-steering', 'true');
  // a new swap is a new measurement, asked after the version settles
  await page.keyboard.press('Escape');
  await leftClick(page, 'lantern');
  await themeButton(page).click();
  await expect(page.getByTestId('compose-drift-bar')).toBeVisible({ timeout: 8000 });
});

test('the Theme panel is keyboard friendly and Escape closes it back onto the sheet', async ({
  page,
}) => {
  await openPoem(page);
  await themeButton(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('compose-theme')).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Lean swaps toward this theme' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('compose-theme')).toHaveCount(0);
  await expect(page.locator(SHEET)).toBeFocused();
});

test('at 960 px and 125 %, in light and night, the panel fits and the bar still holds the button', async ({
  page,
}) => {
  await openPoem(page);
  // 960 px wide at the 125 % interface size is a window 768 CSS pixels wide
  await page.setViewportSize({ width: 768, height: 576 });
  for (const theme of ['light', 'night']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    await page.waitForTimeout(300);
    await expect(themeButton(page)).toBeVisible();
    const bar = await page.locator('.cmp-bar').boundingBox();
    const btn = await themeButton(page).boundingBox();
    expect(btn!.x + btn!.width).toBeLessThanOrEqual(bar!.x + bar!.width + 1);
    await themeButton(page).click();
    const box = await page.getByTestId('compose-theme').boundingBox();
    const vw = await page.evaluate(() => window.innerWidth);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(vw + 1);
    await page.keyboard.press('Escape');
  }
});

test('a slow steered click says it is working, then the sign goes', async ({ page }) => {
  // the engine takes its time on the first steered swap: hold every swap answer back for 1.5 s
  await page.addInitScript(() => {
    const real = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      if (/\/cycle$/.test(url) && init?.method === 'POST')
        await new Promise((r) => setTimeout(r, 1500));
      return real(input, init);
    };
  });
  await openPoem(page);
  await steerToward(page, ['rain on a harbour wall', 'a theme of this word']);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('compose-steer-busy')).toHaveCount(0);
  const p = await wordPoint(page, 'harbour');
  await page.mouse.click(p.x, p.y);
  await expect(page.getByTestId('compose-steer-busy')).toBeVisible({ timeout: 1000 });
  await expect(page.getByTestId('compose-steer-busy')).toContainText('Finding');
  await expect(page.getByTestId('compose-steer-busy')).toHaveCount(0, { timeout: 5000 });
  expect(await sheetText(page)).not.toContain('harbour');
});
