// Scripted states for `npm run screens -- --step <name>`: what a plain click list cannot reach. Each step receives the
// Playwright page of the mock-mode renderer, already on the route given. They need a bigger mock map for the "expected
// passages" rule: pass `--mock-query mockPoints=1200`. Observe: the passages panel with words (a region selected), the
// Positions view with a Theme, the Overview under a source filter, and a Bridges search.
/* global document, window, NodeFilter */
import { expect } from '@playwright/test';

const radio = (page, group, name) =>
  page.getByRole('radiogroup', { name: group }).getByRole('radio', { name });
const pickSource = async (page) => {
  const id = page.url().split('/observe/')[1]?.split(/[?#]/)[0];
  const pick = await page.evaluate(async (db) => {
    const f = await (await fetch(`/v2/databases/${db}/facets`)).json();
    for (const field of f.fields)
      for (const v of field.values)
        if (v.sources === 1 && field.key.startsWith('meta:'))
          return { key: field.key, value: v.value };
    return null;
  }, id);
  await page.getByTestId('filters-toggle').click();
  await page
    .locator(`[data-testid="facet-bar"][data-field="${pick.key}"][data-value="${pick.value}"]`)
    .click();
  await page.getByTestId('filters-toggle').click();
};

/** Compose: a fresh text with a variant and the rain group, opened, for the language tools' states. */
const composePoem = async (page) => {
  const ids = await page.evaluate(async () => {
    const post = async (path, body) =>
      (
        await fetch(path, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
      ).json();
    const text = (
      await post('/v2/texts', {
        title: 'Language tools',
        text: 'The grey harbour walked home.\n\nA lantern keeps the towers and saw the lights.\n\nRain followed the road.',
        detect_pages: false,
      })
    ).text;
    const variant = (await post(`/v2/texts/${text.id}/variants`, {})).variant;
    return { text: text.id, variant: variant.id };
  });
  await page.evaluate(
    ([t, v]) => {
      window.location.hash = `/compose/${t}?variant=${v}&group=grp_mock_rain`;
    },
    [ids.text, ids.variant],
  );
  await page.locator('[data-testid="compose-sheet"] .ProseMirror').waitFor();
  await page.waitForTimeout(500);
};
const composeWord = async (page, word) => {
  const p = await page.evaluate((w) => {
    const walker = document.createTreeWalker(
      document.querySelector('.ProseMirror'),
      NodeFilter.SHOW_TEXT,
    );
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const i = n.data.indexOf(w);
      if (i !== -1) {
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + w.length);
        const b = r.getBoundingClientRect();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      }
    }
    return null;
  }, word);
  return p;
};

/** Closes the toasts a finished job leaves (they float over the header and are not part of the screen under review). */
const closeToasts = async (page) => {
  for (const b of await page.locator('.sp-toast button').all()) await b.click().catch(() => {});
  await page.waitForTimeout(300);
};

/** Compose with a changed word and the Effects drawer open (Ctrl+E), for the Composition and Context tabs. */
const composeEffects = async (page, tab) => {
  await composePoem(page);
  const pm = page.locator('[data-testid="compose-sheet"] .ProseMirror');
  await pm.focus();
  await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Enter');
    try {
      await page.locator('.fx-mark').first().waitFor({ timeout: 800 });
      break;
    } catch {
      await page.keyboard.press('ArrowRight');
    }
  }
  await page.keyboard.press('Control+e');
  const drawer = page.getByRole('dialog', { name: 'Effects' });
  await drawer.waitFor();
  if (tab === 'context') await drawer.getByRole('tab', { name: /Context/ }).click();
  await page.waitForTimeout(500);
};

export const steps = {
  /** Compose, Effects drawer, Composition tab. */
  async 'compose-effects'(page) {
    await composeEffects(page, 'composition');
  },
  /** Compose, Effects drawer, Context tab. */
  async 'compose-effects-context'(page) {
    await composeEffects(page, 'context');
  },
  /** A plain text query run, so the passages panel shows results (the Fewer / More passages controls, the cards). */
  async results(page) {
    await page.getByTestId('query-input').fill('rain');
    await page.getByTestId('query-input').press('Enter');
    await page.getByTestId('passage-card').first().waitFor();
  },
  /** A region selected on the Overview: the Distinctive words section, one word picked. */
  async words(page) {
    await radio(page, 'Map view', 'Overview').click();
    await page.getByTestId('region-label').first().click();
    await page.getByTestId('kw-word').first().waitFor();
    await page.getByTestId('kw-word').first().click();
    await page.getByTestId('passage-card').first().waitFor();
  },
  /** The Positions view with a query and a Theme picked: a band under each lane. */
  async theme(page) {
    await page.getByTestId('query-input').fill('rain');
    await page.getByTestId('query-input').press('Enter');
    await page.getByTestId('passage-card').first().waitFor();
    await radio(page, 'Map view', 'Positions').click();
    await page.getByRole('combobox', { name: 'Theme' }).click();
    await page.getByRole('option').nth(1).click();
    await expect(page.getByTestId('theme-band').first()).toBeAttached();
  },
  /** The Overview zoomed to the small regions under a one-source filter: greyed names and the Missing list. */
  async missing(page) {
    await pickSource(page);
    await radio(page, 'Map view', 'Overview').click();
    const first = await page.getByTestId('region-label').first().boundingBox();
    await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
    await page.mouse.wheel(0, -600);
    await page.getByTestId('missing-regions').waitFor();
  },
  /** A saved label from two examples and a counter-example: the Labels section, the label legend and a threshold. */
  async label(page) {
    await page.getByTestId('query-input').fill('rain');
    await page.getByTestId('query-input').press('Enter');
    await page.getByTestId('passage-card').first().waitFor();
    const card = (n) => page.getByTestId('passage-card').nth(n);
    await card(0).getByRole('button', { name: 'Like', exact: true }).click();
    await card(1).getByRole('button', { name: 'Like', exact: true }).click();
    await card(2).getByRole('button', { name: 'Not like', exact: true }).click();
    await page.getByTestId('tray-save-label').click();
    await page.getByTestId('label-name').fill('Wet things');
    await page.getByTestId('label-save').click();
    await page.getByTestId('label-active').waitFor();
    // the saved toast has done its job; it would sit over the header in the shot
    await page.getByRole('button', { name: 'Close', exact: true }).first().click();
    await page.waitForTimeout(800);
    const slider = page.getByRole('slider', { name: 'Only passages at or above' });
    await slider.focus();
    for (let i = 0; i < 40; i++) await slider.press('ArrowRight');
    await page.getByTestId('label-top').waitFor();
    // focusing the slider scrolled the panel under the header: put every scrolled box back to its top for the shot
    await page.evaluate(() => {
      for (const el of document.querySelectorAll('*')) if (el.scrollTop > 0) el.scrollTop = 0;
    });
    await page.waitForTimeout(300);
  },
  /** A Bridges search under More, between any two regions. */
  async bridges(page) {
    await page.getByTestId('more-modes').click();
    await page.getByRole('menuitem', { name: 'Bridges' }).click();
    await page.getByTestId('query-bar').getByRole('button', { name: 'Search' }).click();
    await page.getByTestId('passage-card').first().waitFor();
  },
  /** Group by theme on in the Overview: the switch on, the regions of the theme arrangement. */
  async groupByTheme(page) {
    await radio(page, 'Map view', 'Overview').click();
    const theme = page
      .getByRole('switch', { name: 'Group by theme' })
      .or(page.getByTestId('theme-toggle'));
    await theme.first().click();
    await page.getByTestId('region-outline').first().waitFor({ state: 'attached' });
  },
  /** A palette and a background chosen in Map appearance, with the points coloured by source; the panel is closed again. */
  async palette(page) {
    await steps.appearance(page);
    await page.keyboard.press('Escape');
  },
  /** Map appearance open, with a palette and a background chosen and the points coloured by source. */
  async appearance(page) {
    await page.getByTestId('query-input').fill('rain');
    await page.getByTestId('query-input').press('Enter');
    await page.getByTestId('passage-card').first().waitFor();
    await page.getByRole('combobox', { name: 'Colour by' }).click();
    await page.getByRole('option', { name: 'Colour: source' }).click();
    await page.getByTestId('map-appearance-open').click();
    await page.getByTestId('palette-safe').click();
    await page.getByTestId('background-mist').click();
  },
  /** An axis query shown on the axis strip, one result selected. */
  async axisStrip(page) {
    await page.getByTestId('query-input').fill('calm <-> violent');
    await page.getByTestId('query-input').press('Enter');
    await page.getByTestId('passage-card').first().waitFor();
    await radio(page, 'Map view', 'Axis').click();
    await page.getByTestId('map-axis').waitFor();
    await page.getByTestId('passage-card').nth(1).click();
  },
  /** Sources: the passage preview open on one source, with a start marker, a passage left out and a section ticked off. */
  async passages(page) {
    await page.locator('[role=gridcell]').first().click();
    await page.getByTestId('source-preview-passages').click();
    const panel = page.getByTestId('psg-panel');
    await panel.getByTestId('psg-card').first().waitFor();
    await panel.getByRole('radio', { name: '2 sentences' }).click();
    await page.waitForTimeout(400);
    await panel
      .getByTestId('psg-card')
      .nth(1)
      .getByRole('button', { name: 'Story starts here' })
      .click();
    await page.waitForTimeout(400);
    await panel.getByTestId('psg-card').nth(1).getByRole('button', { name: 'Leave out' }).click();
    await panel.getByRole('checkbox', { name: 'Include Chapter three' }).click();
    await page.waitForTimeout(600);
  },
  /** A word the passages lack, in the past tense: the panel's language line, its role and all its forms (made ones lighter). */
  async 'compose-language'(page) {
    await composePoem(page);
    const p = await composeWord(page, 'walked');
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await page.getByTestId('compose-language-toggle').click();
    await page.getByTestId('compose-forms').waitFor();
    await page.waitForTimeout(500);
  },
  /** R12 6A: a dragged-over phrase, then its right-click menu (structure, similar structures, stepping), opened on the first match. */
  async 'compose-phrase'(page) {
    await composePoem(page);
    const a = await composeWord(page, 'The');
    const b = await composeWord(page, 'harbour');
    await page.mouse.move(a.x - 8, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x + 10, b.y, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(700);
    const m = await composeWord(page, 'grey');
    await page.mouse.click(m.x, m.y, { button: 'right' });
    await page.getByTestId('compose-phrase-panel').waitFor();
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: 'Next similar structure' }).click();
    await page.waitForTimeout(400);
  },
  /** The ranked candidate list, searched. */
  async 'compose-list'(page) {
    await composePoem(page);
    const p = await composeWord(page, 'harbour');
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await page.getByTestId('compose-language-toggle').click();
    await page.getByTestId('compose-candidates-open').click();
    await page.getByTestId('compose-candidates-list').waitFor();
    await page.keyboard.type('l');
    await page.waitForTimeout(400);
  },
  /** Theme steering (3C): the Theme panel with typed phrases chosen and swapping turned toward them, and the drift meter after a few swaps. */
  async 'compose-theme'(page) {
    await composePoem(page);
    for (const w of ['lights', 'towers', 'harbour']) {
      const p = await composeWord(page, w);
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(450);
    }
    await page.getByTestId('compose-theme-button').click();
    await page.getByRole('combobox', { name: 'Theme' }).click();
    await page.getByRole('option', { name: /Type phrases/ }).click();
    await page
      .getByTestId('compose-theme-phrases')
      .fill('rain on the harbour\nsalt and storm\na lantern in the fog');
    await page.getByTestId('compose-theme-use').click();
    await page.getByRole('switch', { name: 'Lean swaps toward this theme' }).click();
    await page.getByTestId('compose-drift-bar').waitFor({ timeout: 8000 });
    await page.waitForTimeout(300);
  },
  /** Theme steering (3C): a word's panel says it leans toward the theme, and the candidate list is ranked toward it. */
  async 'compose-steered'(page) {
    await composePoem(page);
    await page.getByTestId('compose-theme-button').click();
    await page.getByRole('combobox', { name: 'Theme' }).click();
    await page.getByRole('option', { name: /Type phrases/ }).click();
    await page.getByTestId('compose-theme-phrases').fill('rain on the harbour\nsalt and storm');
    await page.getByTestId('compose-theme-use').click();
    await page.getByRole('switch', { name: 'Lean swaps toward this theme' }).click();
    await page.keyboard.press('Escape');
    const p = await composeWord(page, 'harbour');
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await page.getByTestId('compose-language-toggle').click();
    await page.getByTestId('compose-candidates-open').click();
    await page.getByTestId('compose-candidates-list').waitFor();
    await page.keyboard.type('l');
    await page.waitForTimeout(400);
  },
  /** A drag over "The grey harbour": its pattern and the closest match lit in the passages. */
  async 'compose-structure'(page) {
    await composePoem(page);
    const a = await composeWord(page, 'The');
    const b = await composeWord(page, 'harbour');
    await page.mouse.move(a.x - 8, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, b.y, { steps: 6 });
    await page.mouse.move(b.x + 10, b.y, { steps: 6 });
    await page.mouse.up();
    await page.getByTestId('compose-structure').waitFor();
    await page.waitForTimeout(700);
  },
  /** Theme words (3A): the Theme words panel with a theme defined, the word list prepared and the three lists. */
  async 'theme-words'(page) {
    await radio(page, 'Right panel', 'Theme words').click();
    await page.getByTestId('theme-search').fill('harbour lantern rain');
    await page.getByTestId('theme-find').click();
    await page.getByTestId('theme-list').waitFor();
    await radio(page, 'Word lists', 'Sounds like').click();
    await page.getByTestId('theme-vocab-build').click();
    await page.getByTestId('theme-word').first().waitFor({ timeout: 15000 });
    await page.waitForTimeout(300);
    await closeToasts(page);
  },
  /** Theme words: the define form open, before anything is asked. */
  async 'theme-define'(page) {
    await radio(page, 'Right panel', 'Theme words').click();
    await page.getByTestId('theme-define').waitFor();
    await page.getByTestId('theme-search').fill('harbour lantern rain');
  },
  /** Theme words: one word open (its passages and the same word in other books), and leave-one-out on a top passage. */
  async 'theme-word-open'(page) {
    await radio(page, 'Right panel', 'Theme words').click();
    await page.getByTestId('theme-search').fill('harbour lantern rain');
    await page.getByTestId('theme-find').click();
    await page.getByTestId('theme-list').waitFor();
    await radio(page, 'Word lists', 'Used where').click();
    await page.getByTestId('theme-word').first().click();
    await page.getByTestId('theme-word-books').waitFor();
    await page.getByTestId('loo-open').first().scrollIntoViewIfNeeded();
    await page.getByTestId('loo-open').first().click();
    await page.getByTestId('loo-result').waitFor();
    await page.waitForTimeout(300);
  },
  /** Theme words: one book chosen that has little of the theme (the plain line instead of the lists). */
  async 'theme-weak'(page) {
    await radio(page, 'Right panel', 'Theme words').click();
    await page.getByTestId('theme-search').fill('harbour lantern');
    await page.getByTestId('theme-find').click();
    await page.getByTestId('theme-list').waitFor();
    const scope = page.getByRole('combobox', { name: 'Words from' });
    await scope.click();
    const names = await page.getByRole('option').allInnerTexts();
    await page.keyboard.press('Escape');
    for (const name of names.slice(1)) {
      await scope.click();
      await page.getByRole('option', { name, exact: true }).click();
      await page.waitForTimeout(400);
      if (await page.getByTestId('theme-weak').isVisible()) break;
    }
  },
  /** Words along the axis strip: an A to B query, the Axis view, the words on, the word list prepared. */
  async 'axis-words'(page) {
    await page.getByTestId('query-input').fill('calm <-> violent');
    await page.getByTestId('query-input').press('Enter');
    await page.getByTestId('passage-card').first().waitFor();
    await radio(page, 'Map view', 'Axis').click();
    await page.getByRole('switch', { name: 'Words on the line' }).click();
    await page.getByTestId('axis-words-build').click();
    // the words (a short window has room for none: the strip then says so)
    await page
      .getByTestId('axis-word')
      .or(page.getByText('The window is too short for the words along the line.'))
      .first()
      .waitFor({ timeout: 15000 });
    await page.waitForTimeout(300);
    await closeToasts(page);
  },
  /** Compose with a changed word and no drawer open: the marked words on the sheet. */
  async 'compose-marked'(page) {
    await composePoem(page);
    const pm = page.locator('[data-testid="compose-sheet"] .ProseMirror');
    await pm.focus();
    await page.keyboard.press('ArrowRight');
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Enter');
      try {
        await page.locator('.fx-mark').first().waitFor({ timeout: 800 });
        break;
      } catch {
        await page.keyboard.press('ArrowRight');
      }
    }
    await page.waitForTimeout(500);
    await closeToasts(page);
  },
  /** Observe on the first database with a plain query run (pass any route, e.g. /observe). */
  async 'observe-results'(page) {
    const id = await page.evaluate(
      async () => (await (await fetch('/v2/databases')).json()).databases[0].id,
    );
    await page.evaluate((d) => {
      window.location.hash = `/observe/${d}`;
    }, id);
    await steps.results(page);
    await page.waitForTimeout(800);
  },
  /** The first zine of the library open in the studio (pass any route, e.g. /zines). */
  async 'zine-studio'(page) {
    const id = await page.evaluate(
      async () => (await (await fetch('/v2/zines?v=2')).json()).zines[0].id,
    );
    await page.evaluate((z) => {
      window.location.hash = `/zines/${z}`;
    }, id);
    await page.locator('.studio-page').first().waitFor();
    await page.waitForTimeout(800);
  },
  /** The print route of the first zine: the pages export prints. */
  async 'zine-print'(page) {
    const id = await page.evaluate(
      async () => (await (await fetch('/v2/zines?v=2')).json()).zines[0].id,
    );
    await page.evaluate((z) => {
      window.location.hash = `/print/zine/${z}`;
    }, id);
    await page.waitForTimeout(2500);
    // every page in one picture
    const h = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width: page.viewportSize().width, height: Math.min(h, 12000) });
    await page.waitForTimeout(800);
  },
};
