import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { wordPoint } from './helpers';

// 2D: the language tools in the word panel, the ranked candidate list and highlight-by-structure, in a real browser
// against the mock. Click-to-swap stays the core: these tests also prove a click is still a click and a drag changes no text.

const PANEL = '[data-testid="compose-word-panel"]';
const SHEET = '[data-testid="compose-sheet"] .ProseMirror';
/** A verb of the rain group (so the passages hold it) is put into the poem: the mock's verbs are 3rd person, "follows". */
let VERB = 'keeps';
let LEMMA = 'keep';
const poem = () =>
  `The grey harbour walked home.\n\nA lantern ${VERB} the towers and saw the lights.\n\nRain followed the road.`;
const SETTLE = 450;

/**
 * A fresh text of our own (the mock's seed is not touched) with the rain group chosen. By default it opens on a variant of
 * it, whose words the engine has tagged (hover and the candidate strip need that); `original` opens the untouched Original.
 */
async function openPoem(page: Page, options: { original?: boolean } = {}): Promise<string> {
  await page.goto('/#/texts');
  await page.waitForSelector('[data-testid="shell"], main, #root >> nth=0');
  await page.waitForTimeout(400);
  VERB = await page.evaluate(async () => {
    const lex = (await (await fetch('/v2/groups/grp_mock_rain/lexicon')).json()).lexicon as Record<
      string,
      { form: string }[]
    >;
    return lex.VERB![0]!.form;
  });
  LEMMA = VERB.replace(/s$/, '');
  const textId = await page.evaluate(async (text) => {
    const r = await fetch('/v2/texts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Language poem', text, detect_pages: false }),
    });
    return (await r.json()).text.id as string;
  }, poem());
  const variantId = options.original
    ? 'original'
    : await page.evaluate(async (id) => {
        const r = await fetch(`/v2/texts/${id}/variants`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        });
        return (await r.json()).variant.id as string;
      }, textId);
  await page.goto(`/#/compose/${textId}?variant=${variantId}&group=grp_mock_rain`);
  await page.waitForSelector(`${SHEET}`);
  await page.waitForTimeout(300);
  return textId;
}

const panel = (page: Page): Locator => page.locator(`${PANEL}:not([hidden])`);
const marks = (page: Page): Locator => page.locator(`${SHEET} .fx-mark`);
const sheetText = (page: Page): Promise<string> => page.locator(SHEET).innerText();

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
const line = (page: Page): Locator => page.getByTestId('compose-language-line');

test('the right-click panel says what the word is, in plain words, and keeps the tools shut until asked', async ({
  page,
}) => {
  await openPoem(page, { original: true }); // the language line needs no variant: nothing is created by looking
  await rightClick(page, 'walked');
  await expect(line(page)).toHaveText('verb · past tense · lemma walk');
  // closed: the role and forms are out of the way (and out of the tab order)
  await expect(page.getByTestId('compose-language-toggle')).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await expect(page.getByTestId('compose-forms')).toBeHidden();
  await openTools(page);
  await expect(page.getByTestId('compose-language-role')).toContainText(
    'the main verb of its sentence',
  );
  // a noun: its role in the sentence
  await rightClick(page, 'harbour');
  await expect(line(page)).toHaveText('noun · singular · lemma harbour');
  await expect(page.getByTestId('compose-language-role')).toContainText('the subject of');
  // the panel follows keyboard users: Escape from inside it closes it and gives the sheet its focus back
  await page.getByTestId('compose-language-toggle').focus();
  await page.keyboard.press('Escape'); // the first one may only close the button's tooltip
  if (await page.locator(PANEL).count()) await page.keyboard.press('Escape');
  await expect(page.locator(PANEL)).toHaveCount(0);
  await expect(page.locator(SHEET)).toBeFocused();
});

test('other forms: every inflection is offered, the ones the passages lack are marked, and choosing is an undoable swap', async ({
  page,
}) => {
  await openPoem(page);
  const original = await sheetText(page);
  await rightClick(page, 'walked');
  await openTools(page);
  const forms = page.getByTestId('compose-forms').getByRole('button');
  await expect(forms).toHaveCount(4);
  await expect(forms.nth(0)).toHaveAttribute('aria-label', /^walk: base form, not in your sources/);
  await expect(forms.nth(2)).toHaveAttribute('aria-label', /^walked: past tense.*the current word/);
  await expect(forms.nth(2)).toBeDisabled();
  for (const i of [0, 1, 3]) await expect(forms.nth(i)).toHaveAttribute('data-in-sources', 'false');
  await expect(page.getByTestId('compose-forms')).toContainText('not in your sources');
  await forms.nth(1).click(); // walks
  await page.waitForTimeout(SETTLE);
  expect(await sheetText(page)).toContain('The grey harbour walks home.');
  await expect(marks(page)).toHaveCount(1);
  // the language line now describes the word on the page and says it was made
  await expect(line(page)).toContainText('lemma walk');
  await expect(line(page)).toContainText('not in your sources');
  // the same state as any swap: the history knows it, Undo and Redo work, the count follows
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(SETTLE);
  expect(await sheetText(page)).toBe(original);
  await expect(marks(page)).toHaveCount(0);
  await page.keyboard.press('Control+y');
  await page.waitForTimeout(SETTLE);
  expect(await sheetText(page)).toContain('walks home');
  await expect(marks(page)).toHaveCount(1);
});

test('lemma: clicking it lights every form of it in the passages, and hovering lights them too', async ({
  page,
}) => {
  await openPoem(page);
  const lemmaLit = page.locator('.fx-pass--lemma');
  // hover: the same word lights in the passages as a lemma form (before, only other words of its part of speech did)
  const p = await wordPoint(page, VERB);
  await page.mouse.move(p.x, p.y);
  await expect(lemmaLit.first()).toBeVisible();
  const lit = await lemmaLit.allInnerTexts();
  expect(lit.length).toBeGreaterThan(0);
  expect(lit.every((t) => t.toLowerCase() === VERB)).toBe(true);
  await page.mouse.move(5, 5);
  await expect(lemmaLit).toHaveCount(0);
  // the panel's lemma
  await rightClick(page, VERB);
  await expect(line(page)).toHaveText(`verb · present tense, third person · lemma ${LEMMA}`);
  await openTools(page);
  await page.getByTestId('compose-language-lemma').click();
  await expect(page.getByTestId('compose-language-lemma')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('compose-language-lemma-forms')).toContainText(VERB);
  await page.mouse.move(5, 5);
  await expect(lemmaLit.first()).toBeVisible();
  await page.getByTestId('compose-language-lemma').click();
  await expect(lemmaLit).toHaveCount(0);
  // the forms the passages have are not marked
  await expect(
    page.getByTestId('compose-forms').getByRole('button', { name: new RegExp(`^${VERB}:`) }),
  ).toHaveAttribute('data-in-sources', 'true');
  await expect(
    page.getByTestId('compose-forms').getByRole('button', { name: new RegExp(`^${LEMMA}ing:`) }),
  ).toHaveAttribute('data-in-sources', 'false');
});

test('keep the form is a switch, off by default, and when on a click gives a word in the same tense', async ({
  page,
}) => {
  await openPoem(page);
  await rightClick(page, 'walked');
  await openTools(page);
  const keep = page.getByRole('switch', { name: 'Keep the form' });
  await expect(keep).toHaveAttribute('aria-checked', 'false');
  await keep.click();
  await expect(keep).toHaveAttribute('aria-checked', 'true');
  await page.locator(PANEL).getByRole('button', { name: 'Next candidate' }).click();
  await page.waitForTimeout(SETTLE);
  const word = await page.evaluate(
    () => document.querySelector('.ProseMirror .fx-mark')?.textContent ?? '',
  );
  expect(word).toMatch(/(ed|kept)$/); // made or found, always in the past tense
  await expect(marks(page)).toHaveCount(1);
  // remembered for the next time
  expect(await page.evaluate(() => localStorage.getItem('speculate.compose.keepForm'))).toBe('1');
});

test('the candidate list: opened from the panel, searchable, ranked; choosing is the same swap a click makes', async ({
  page,
}) => {
  await openPoem(page);
  // a click first, to see what a click does to the word states
  await leftClick(page, 'Rain');
  await expect(marks(page)).toHaveCount(1);
  const clickClass = await marks(page).first().getAttribute('class');
  const clickedText = await sheetText(page);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(SETTLE);
  await expect(marks(page)).toHaveCount(0);
  expect(clickedText).not.toBe(await sheetText(page));

  await rightClick(page, 'harbour');
  await expect(page.getByTestId('compose-candidates')).toHaveCount(0); // never open until wanted
  await openTools(page);
  await page.getByTestId('compose-candidates-open').click();
  const list = page.getByTestId('compose-candidates-list');
  await expect(list).toBeVisible();
  await expect(page.getByTestId('compose-candidates')).toContainText('Words for “harbour”');
  const all = await list.getByRole('option').count();
  expect(all).toBeGreaterThan(3);
  // the search field has the keys: typing never reaches the sheet's shortcuts
  await expect(page.getByRole('combobox', { name: 'Search candidates' })).toBeFocused();
  await page.keyboard.type('lan');
  await expect(list.getByRole('option')).toHaveCount(1);
  await expect(list.getByRole('option').first()).toContainText('lantern');
  expect(await sheetText(page)).toContain('harbour');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(SETTLE);
  await expect(page.getByTestId('compose-candidates')).toHaveCount(0);
  expect(await sheetText(page)).toContain('The grey lantern walked home.');
  await expect(marks(page)).toHaveCount(1);
  expect(await marks(page).first().getAttribute('class')).toBe(clickClass); // the same word state and effect
  // focus returned to the sheet, so the arrow keys work at once
  await expect(page.locator(SHEET)).toBeFocused();
  // and it is one undoable change
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(SETTLE);
  expect(await sheetText(page)).toContain('The grey harbour walked home.');
  await expect(marks(page)).toHaveCount(0);
});

test('the candidate list closes with Escape and leaves the text alone', async ({ page }) => {
  await openPoem(page);
  const before = await sheetText(page);
  await rightClick(page, 'harbour');
  await openTools(page);
  await page.getByTestId('compose-candidates-open').click();
  await expect(page.getByTestId('compose-candidates-list')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('compose-candidates')).toHaveCount(0);
  expect(await sheetText(page)).toBe(before);
  await expect(marks(page)).toHaveCount(0);
});

test('drag over some words: their structure is found in the passages and no text changes; a click is still a click', async ({
  page,
}) => {
  await openPoem(page);
  const before = await sheetText(page);
  const a = await wordPoint(page, 'The');
  const b = await wordPoint(page, 'harbour');
  await page.mouse.move(a.x - 8, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, b.y, { steps: 6 });
  await page.mouse.move(b.x + 10, b.y, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(700);
  const status = page.getByTestId('compose-structure');
  await expect(status).toContainText('determiner · adjective · noun');
  await expect(status).toContainText('Closest match lit in');
  await expect(page.locator('.fx-pass--pattern').first()).toBeVisible();
  expect(await sheetText(page)).toBe(before); // changes no text
  await expect(marks(page)).toHaveCount(0);
  // the selection ends: the highlight goes with it
  const e = await page.getByTestId('compose-scroll').boundingBox();
  await page.mouse.click(e!.x + 10, e!.y + 160);
  await expect(page.locator('.fx-pass--pattern')).toHaveCount(0);
  await expect(page.getByTestId('compose-structure')).toHaveCount(0);
  // a click is a click, even when the hand wobbles: three pixels of travel still swap the word
  const w = await wordPoint(page, 'lights');
  await page.mouse.move(w.x, w.y);
  await page.mouse.down();
  await page.mouse.move(w.x + 3, w.y + 1);
  await page.mouse.up();
  await page.waitForTimeout(SETTLE);
  await expect(marks(page)).toHaveCount(1);
  // while a real drag, however short, never swaps
  const r = await wordPoint(page, 'followed');
  await page.mouse.move(r.x - 14, r.y);
  await page.mouse.down();
  await page.mouse.move(r.x + 16, r.y, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(SETTLE);
  await expect(marks(page)).toHaveCount(1);
});

test('the open language tools never cover the word or leave the window, at 960 px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 960, height: 720 });
  await openPoem(page);
  for (const word of ['harbour', 'lights']) {
    await rightClick(page, word);
    await openTools(page);
    await page.waitForTimeout(400); // the panel re-places itself as it grows
    const box = (await page.locator('.cmp-wp:not([hidden])').boundingBox())!;
    const w = await wordPoint(page, word);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(960);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(720);
    // the word's centre is not under the card
    const covers =
      w.x > box.x && w.x < box.x + box.width && w.y > box.y && w.y < box.y + box.height;
    expect(covers, `${word} is not covered`).toBe(false);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  }
});
