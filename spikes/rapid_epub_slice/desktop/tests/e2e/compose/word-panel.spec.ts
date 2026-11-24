import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { openCompose, wordPoint } from './helpers';

// The one right-click panel: every transition as designed, in a real browser.

const PANEL = '[data-testid="compose-word-panel"]';
const SHEET = '[data-testid="compose-sheet"] .ProseMirror';
/** A click cycles at once; this is only the engine's answer and the render that follows. */
const SETTLE = 400;

const panel = (page: Page): Locator => page.locator(PANEL);
const shown = (page: Page): Locator => page.locator(`${PANEL}:not([hidden])`);

async function rightClick(page: Page, word: string) {
  const p = await wordPoint(page, word);
  await page.mouse.click(p.x, p.y, { button: 'right' });
}
async function leftClick(page: Page, word: string) {
  const p = await wordPoint(page, word);
  await page.mouse.click(p.x, p.y);
  await page.waitForTimeout(SETTLE);
}
/** A point on the paper margin or the desk: not a word, not the panel. */
async function emptySpot(page: Page) {
  const r = await page.getByTestId('compose-scroll').boundingBox();
  return { x: r!.x + 10, y: r!.y + 160 };
}
async function currentWord(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      document.querySelector('.cmp-word--focus')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
  );
}
const panelWord = (page: Page): Promise<string> =>
  page.locator(`${PANEL} .cmp-strip__cur`).innerText();

test('left hover and left click show no contextual menu; a left click cycles the word', async ({
  page,
}) => {
  await openCompose(page);
  const p = await wordPoint(page, 'salt');
  await page.mouse.move(p.x, p.y);
  await page.waitForTimeout(250);
  await expect(panel(page)).toHaveCount(0);
  await expect(page.getByRole('menu')).toHaveCount(0);
  const before = await page.locator('.fx-mark').count();
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('.fx-mark')).toHaveCount(before + 1, { timeout: 4000 });
  await expect(panel(page)).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Candidates for this word' })).toHaveCount(0);
  await expect(page.getByRole('menu')).toHaveCount(0);
  // the passages panel still shows where the word came from
  await expect(page.locator('.fx-pass--source, .fx-pass--trail').first()).toBeVisible();
});

/** Nothing floats over the text: no "Was" outside the word panel, and no tooltip card. */
async function expectNoCard(page: Page, why: string) {
  await expect(page.getByTestId('compose-word-was'), why).toHaveCount(0);
  await expect(page.getByRole('tooltip').filter({ hasText: 'Was' }), why).toHaveCount(0);
  await expect(page.getByText(/^Was$/), why).toHaveCount(0);
  await expect(page.locator('[id="cmp-hover-original"]'), why).toHaveCount(0);
}

test('no floating "Was" card after hover, left click, keyboard focus or clicking empty space', async ({
  page,
}) => {
  await openCompose(page);
  const p = await wordPoint(page, 'salt');
  await page.mouse.move(p.x, p.y);
  await page.waitForTimeout(250);
  await expectNoCard(page, 'hover on a plain word');
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('.fx-mark')).toHaveCount(1, { timeout: 4000 });
  await page.waitForTimeout(SETTLE);
  await page.mouse.move(p.x + 1, p.y); // hover the changed word
  await page.waitForTimeout(250);
  await expectNoCard(page, 'hover on a changed word');
  await page.mouse.click(p.x, p.y); // cycles again
  await page.waitForTimeout(SETTLE);
  await expectNoCard(page, 'left click on a changed word');
  await page.locator(SHEET).focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await expectNoCard(page, 'keyboard focus');
  const e = await emptySpot(page);
  await page.mouse.click(e.x, e.y);
  await page.waitForTimeout(250);
  await expectNoCard(page, 'empty space');
  await expect(panel(page)).toHaveCount(0);
});

test('the panel says what a swapped word was and where it came from, and updates as it follows', async ({
  page,
}) => {
  await openCompose(page);
  await leftClick(page, 'salt');
  await leftClick(page, 'window');
  await expect(page.locator('.fx-mark')).toHaveCount(2);
  // an unswapped word: nothing of this
  await rightClick(page, 'kept');
  await expect(shown(page)).toHaveCount(1);
  await expect(page.getByTestId('compose-word-was')).toHaveCount(0);
  await expectNoCard(page, 'unswapped word panel');
  // a swapped word: the original and the full source, inside the panel
  await page.locator('.fx-mark').first().click({ button: 'right' });
  const was = shown(page).getByTestId('compose-word-was');
  await expect(was).toHaveCount(1);
  await expect(was).toContainText(/^Was salt/);
  await expect(was).toHaveText(/^Was salt · .{3,} · #\d+/);
  const first = (await was.innerText()).replace(/\s+/g, ' ');
  const tail = first.replace(/^Was \S+ · /, '');
  expect(tail.length).toBeGreaterThan(4); // the whole source title, not an ellipsis
  expect(await was.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  // the toolbar is described by it, so a screen reader hears it
  const id = await shown(page).getAttribute('aria-describedby');
  expect(id).toBeTruthy();
  expect(await page.locator(`[id="${id}"]`).innerText()).toContain('Was');
  // following another word updates it
  await page.locator('.fx-mark').nth(1).click({ button: 'right' });
  await expect(was).not.toContainText(/^Was salt/);
  await expect(was).toContainText(/^Was window/);
  // an unswapped word again: gone
  await rightClick(page, 'kept');
  await expect(page.getByTestId('compose-word-was')).toHaveCount(0);
});

test('right click on a word opens one panel with every option, as icons with tooltips', async ({
  page,
}) => {
  await openCompose(page);
  await rightClick(page, 'salt');
  const bar = shown(page);
  await expect(bar).toHaveCount(1);
  await expect(bar).toHaveAttribute('role', 'toolbar');
  await expect(bar.getByRole('group', { name: 'Candidates for this word' })).toBeVisible();
  for (const name of [
    'Previous candidate',
    'Next candidate',
    'Revert word',
    'Show source passage',
    'Treat as…',
    'Start a new page here',
  ])
    await expect(bar.getByRole('button', { name })).toBeVisible();
  // minimal: icons only, the name is the tooltip
  for (const b of await bar.getByRole('button').all()) {
    expect(await b.locator('svg').count()).toBe(1);
    expect((await b.boundingBox())!.width).toBeLessThanOrEqual(32);
  }
  await bar.getByRole('button', { name: 'Treat as…' }).hover();
  await expect(page.getByRole('tooltip').filter({ hasText: 'Treat as' })).toBeVisible();
  // there is no second menu
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(page.getByRole('menuitem')).toHaveCount(0);
});

test('the panel stays open while the user left-clicks words, and follows the current word', async ({
  page,
}) => {
  await openCompose(page);
  await rightClick(page, 'salt');
  await expect(shown(page)).toHaveCount(1);
  const first = await panelWord(page);
  await leftClick(page, 'salt'); // cycles the same word
  await expect(shown(page)).toHaveCount(1);
  await expect(page.locator('.fx-mark').first()).toBeVisible();
  const afterCycle = await panelWord(page);
  expect(afterCycle).not.toBe(first); // the panel shows the new candidate
  expect(afterCycle).toBe(await currentWord(page));
  // moving to another word with the pointer: the panel moves with it
  await leftClick(page, 'window');
  await expect(shown(page)).toHaveCount(1);
  expect(await panelWord(page)).toBe(await currentWord(page));
  expect(await panelWord(page)).not.toBe(afterCycle);
  // and with the keyboard
  await page.locator(SHEET).focus();
  await page.keyboard.press('ArrowLeft'); // the
  await page.keyboard.press('ArrowLeft'); // on
  await page.keyboard.press('ArrowLeft'); // salt
  await expect(shown(page)).toHaveCount(1);
  expect(await panelWord(page)).toBe(await currentWord(page));
  // the panel's own arrows cycle the current word
  const was = await panelWord(page);
  await shown(page).getByRole('button', { name: 'Next candidate' }).click();
  await expect.poll(() => panelWord(page)).not.toBe(was);
  await expect(shown(page)).toHaveCount(1);
});

test('a click on empty space closes it, and it stays closed until the next right click on a word', async ({
  page,
}) => {
  for (const button of ['left', 'right'] as const) {
    await openCompose(page);
    await rightClick(page, 'tide');
    await expect(shown(page)).toHaveCount(1);
    const e = await emptySpot(page);
    await page.mouse.click(e.x, e.y, { button });
    await expect(panel(page)).toHaveCount(0);
    // left clicks on words, moving over words and cycling do not bring it back
    await leftClick(page, 'kept');
    await page.mouse.move(e.x, e.y);
    const p = await wordPoint(page, 'tide');
    await page.mouse.move(p.x, p.y);
    await page.waitForTimeout(250);
    await expect(panel(page)).toHaveCount(0);
    await page.keyboard.press('ArrowRight');
    await expect(panel(page)).toHaveCount(0);
    // the next right click on a word does
    await rightClick(page, 'tide');
    await expect(shown(page)).toHaveCount(1);
  }
});

test('right click on the word whose panel is open closes it; on another word it switches', async ({
  page,
}) => {
  await openCompose(page);
  await rightClick(page, 'tide');
  await expect(shown(page)).toHaveCount(1);
  const tide = await panelWord(page);
  const a = await page.locator(PANEL).boundingBox();
  await rightClick(page, 'kept');
  await expect(shown(page)).toHaveCount(1);
  await expect.poll(() => panelWord(page)).not.toBe(tide);
  expect(await panelWord(page)).toBe(await currentWord(page));
  // the panel moved with it
  const b = await page.locator(PANEL).boundingBox();
  expect(Math.abs(b!.x - a!.x) + Math.abs(b!.y - a!.y)).toBeGreaterThan(4);
  // a right click that switched the panel did not cycle anything
  await expect(page.locator('.fx-mark')).toHaveCount(0);
  await rightClick(page, 'kept');
  await expect(panel(page)).toHaveCount(0);
  await rightClick(page, 'kept');
  await expect(shown(page)).toHaveCount(1);
  await rightClick(page, 'kept');
  await expect(panel(page)).toHaveCount(0);
});

test('the Menu key and Shift+F10 open it on the current word, and close it again', async ({
  page,
}) => {
  await openCompose(page);
  await page.locator(SHEET).focus();
  await page.keyboard.press('ArrowRight');
  for (const key of ['Shift+F10', 'ContextMenu']) {
    await page.keyboard.press(key);
    await expect(shown(page)).toHaveCount(1);
    expect(await panelWord(page)).toBe(await currentWord(page));
    await page.keyboard.press(key); // the same key on the same word: closes
    await expect(panel(page)).toHaveCount(0);
  }
  // with no current word the panel opens on the first word
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+F10');
  await expect(shown(page)).toHaveCount(1);
  // Escape leaves the word and closes the panel
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
});

test('its actions work: revert, source, Treat as and a new page', async ({ page }) => {
  await openCompose(page);
  await leftClick(page, 'salt');
  await expect(page.locator('.fx-mark')).toHaveCount(1);
  await page.locator('.fx-mark').first().click({ button: 'right' });
  const bar = shown(page);
  await bar.getByRole('button', { name: 'Show source passage' }).click();
  await expect(page.locator('.fx-pass--source, .fx-pass--trail').first()).toBeVisible();
  await expect(shown(page)).toHaveCount(1); // using an action does not close it
  // a swapped word keeps its part of speech: Treat as says so
  await expect(bar.getByRole('button', { name: 'Treat as…' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await bar.getByRole('button', { name: /^Revert word to/ }).click();
  await expect(page.locator('.fx-mark')).toHaveCount(0);
  // a plain word: Treat as and a page break
  await rightClick(page, 'kept');
  await shown(page).getByRole('button', { name: 'Treat as…' }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toContainText('Only this word changes');
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  await expect(dlg).toHaveCount(0);
  const pages = page.getByRole('navigation', { name: 'Pages' });
  const before = await pages.locator('.cmp-pages__page').count();
  await shown(page).getByRole('button', { name: 'Start a new page here' }).click();
  await expect(pages.locator('.cmp-pages__page')).toHaveCount(before + 1);
});

test('it never covers the current word line, flips to stay on screen, and works zoomed', async ({
  page,
}) => {
  await openCompose(page);
  const vp = page.viewportSize()!;
  for (const percent of ['100', '400']) {
    const box = page.getByRole('textbox', { name: 'Zoom percentage' });
    await box.fill(percent);
    await box.press('Enter');
    await expect(box).toHaveValue(`${percent}%`);
    for (const where of ['top', 'bottom'] as const) {
      // the word is at the top of the visible sheet; for "bottom" the window is made just tall enough that the sheet's
      // lower edge is a line or so under the word, so there is no room below it
      await page.setViewportSize(vp);
      await page.evaluate(
        ([w, edge]) => {
          const walker = document.createTreeWalker(
            document.querySelector('.ProseMirror')!,
            NodeFilter.SHOW_TEXT,
          );
          const sc = document.querySelector('[data-testid="compose-scroll"]') as HTMLElement;
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const t = n as Text;
            const i = t.data.indexOf(w as string);
            if (i === -1) continue;
            const r = document.createRange();
            r.setStart(t, i);
            r.setEnd(t, i + (w as string).length);
            const b = r.getBoundingClientRect();
            const s = sc.getBoundingClientRect();
            sc.scrollLeft += b.left - (s.left + s.width / 2);
            sc.scrollTop += edge === 'bottom' ? b.bottom - (s.bottom - 24) : b.top - (s.top + 24);
            return;
          }
        },
        ['tide', where],
      );
      if (where === 'bottom') {
        const need = await page.evaluate(() => {
          const walker = document.createTreeWalker(
            document.querySelector('.ProseMirror')!,
            NodeFilter.SHOW_TEXT,
          );
          let n = walker.nextNode() as Text;
          while (n && !n.data.includes('tide')) n = walker.nextNode() as Text;
          const i = n.data.indexOf('tide');
          const r = document.createRange();
          r.setStart(n, i);
          r.setEnd(n, i + 4);
          const b = r.getBoundingClientRect();
          const s = document
            .querySelector('[data-testid="compose-scroll"]')!
            .getBoundingClientRect();
          return s.bottom - (b.bottom + 20);
        });
        await page.setViewportSize({ width: vp.width, height: Math.max(360, vp.height - need) });
        await page.waitForTimeout(250);
      }
      await rightClick(page, 'tide');
      const bar = shown(page);
      await expect(bar, `${percent}% ${where}`).toHaveCount(1);
      const pr = (await bar.boundingBox())!;
      const word = await page.evaluate(() => {
        const el = document.querySelector('.cmp-word--focus')!;
        return Array.from(el.getClientRects()).map((r) => ({
          top: r.top,
          bottom: r.bottom,
          left: r.left,
          right: r.right,
        }));
      });
      expect(word.length).toBeGreaterThan(0);
      for (const w of word) {
        const overlapY = pr.y < w.bottom && pr.y + pr.height > w.top;
        const overlapX = pr.x < w.right && pr.x + pr.width > w.left;
        expect(overlapY && overlapX, `${percent}% ${where}: panel covers the word`).toBe(false);
      }
      expect(pr.x).toBeGreaterThanOrEqual(0);
      expect(pr.y).toBeGreaterThanOrEqual(0);
      expect(pr.x + pr.width).toBeLessThanOrEqual(vp.width);
      expect(pr.y + pr.height).toBeLessThanOrEqual(vp.height);
      await expect(bar).toHaveAttribute('data-side', where === 'bottom' ? 'above' : 'below');
      await rightClick(page, 'tide'); // close it again
      await expect(panel(page)).toHaveCount(0);
    }
    await page.setViewportSize(vp);
  }
});

test('at 960 px wide the panel fits the window', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 720 });
  await openCompose(page);
  await rightClick(page, 'tide');
  const pr = (await shown(page).boundingBox())!;
  expect(pr.x).toBeGreaterThanOrEqual(0);
  expect(pr.x + pr.width).toBeLessThanOrEqual(960);
});

test('in Edit text a right-click on a word opens the panel; selected text keeps the browser menu', async ({
  page,
}) => {
  await openCompose(page);
  await page.getByRole('radio', { name: 'Edit text' }).click();
  await rightClick(page, 'tide');
  await expect(shown(page)).toBeVisible();
  const p = await wordPoint(page, 'kept');
  await page.mouse.dblclick(p.x, p.y);
  await page.mouse.click(p.x, p.y, { button: 'right' });
  await expect(panel(page)).toHaveCount(0);
});
