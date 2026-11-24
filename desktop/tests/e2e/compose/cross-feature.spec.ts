import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openCompose, wordPoint } from './helpers';

// Release polish R7: the new Compose features working together. Citation margins under zoom, the word panel beside the
// Effects drawer and on paper sizes, and the screen-level zoom keys.

const SHEET = '[data-testid="compose-sheet"]';
const PANEL = '[data-testid="compose-word-panel"]:not([hidden])';
const STRESS =
  'The quiet grey harbour keeps a patient lantern above the pale water and the salt window hums with rain over the road.';

const zoomBox = (page: Page) => page.getByRole('textbox', { name: 'Zoom percentage' });
async function setZoom(page: Page, percent: string) {
  await zoomBox(page).fill(percent);
  await zoomBox(page).press('Enter');
  await page.waitForTimeout(450);
}
async function pickPaper(page: Page, label: string | RegExp) {
  await page.getByRole('combobox', { name: 'Paper size' }).click();
  await page.getByRole('option', { name: label }).click();
  await page.waitForTimeout(300);
}
async function stressSentence(page: Page): Promise<void> {
  await page.getByRole('radio', { name: 'Edit text' }).click();
  const pm = page.locator(`${SHEET} .ProseMirror`);
  await pm.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type(STRESS);
  await page.waitForTimeout(2200);
  await page.getByRole('radio', { name: 'Swap words' }).click();
  await pm.focus();
  await page.keyboard.press('Control+Home');
  for (let i = 0; i < 22; i++) {
    await page.keyboard.press('Enter');
    await page.waitForTimeout(100);
    await page.keyboard.press('ArrowRight');
  }
  await expect.poll(() => page.locator('.fx-mark').count()).toBeGreaterThanOrEqual(10);
  await page.keyboard.press('Escape');
}
const drawer = (page: Page) => page.getByRole('dialog', { name: 'Effects' });

test('margin citation labels stay on the page, apart, and keep their numbers at 50%, 100% and 400% zoom', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCompose(page);
  await stressSentence(page);
  await page.keyboard.press('Control+e');
  await drawer(page).waitFor();
  await drawer(page).locator('[role=radio][data-style="cite_sup"]').first().click();
  await drawer(page)
    .getByRole('radiogroup', { name: 'Citations' })
    .getByRole('radio', { name: 'Margin' })
    .click();
  await drawer(page).getByRole('button', { name: 'Close' }).click();
  await expect(drawer(page)).toHaveCount(0);
  for (const percent of ['50', '100', '400']) {
    await setZoom(page, percent);
    const r = await page.evaluate((sel) => {
      const sheet = document.querySelector(sel)!.getBoundingClientRect();
      const labels = Array.from(document.querySelectorAll<HTMLElement>(`${sel} .fx-margin`)).filter(
        (e) => e.getAttribute('data-merge') !== 'hide',
      );
      const boxes = labels.map((e) => {
        const b = e.getBoundingClientRect();
        const wide = e.getAttribute('data-merge') === 'lead';
        return {
          text: e.getAttribute('data-range') || e.textContent || '',
          l: b.left,
          r: wide ? b.left + Math.max(b.width, e.scrollWidth) : b.right,
          t: b.top,
          b: b.bottom,
          visible: getComputedStyle(e).visibility !== 'hidden' && b.width > 0,
        };
      });
      const overlaps: string[] = [];
      for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i]!;
          const c = boxes[j]!;
          if (a.l < c.r - 0.5 && c.l < a.r - 0.5 && a.t < c.b - 0.5 && c.t < a.b - 0.5)
            overlaps.push(`${a.text} / ${c.text}`);
        }
      // numbers every mark carries, however folded
      const cites = new Set(
        Array.from(document.querySelectorAll<HTMLElement>(`${sel} .fx-cite`)).map(
          (e) => e.textContent,
        ),
      );
      return {
        n: boxes.length,
        overlaps,
        beforePage: boxes.filter((b) => b.visible && b.l < sheet.left - 1).map((b) => b.text),
        pastPage: boxes.filter((b) => b.visible && b.r > sheet.right + 1).map((b) => b.text),
        cites: cites.size,
      };
    }, SHEET);
    expect(r.cites, `numbers at ${percent}%`).toBeGreaterThan(10);
    expect(r.overlaps, `overlap at ${percent}%`).toEqual([]);
    expect(r.beforePage, `before the page edge at ${percent}%`).toEqual([]);
    expect(r.pastPage, `past the page edge at ${percent}%`).toEqual([]);
  }
});

test('the word panel never covers its word or the Effects drawer, on the free sheet and on paper sizes, at any zoom', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCompose(page);
  await page.keyboard.press('Control+e');
  await drawer(page).waitFor();
  const cases: [string, string | null, string][] = [
    ['free sheet', null, '100'],
    ['A5 landscape', 'A5', '100'],
    ['A3', 'A3', '50'],
    ['A6', 'A6', '200'],
  ];
  for (const [name, paper, zoom] of cases) {
    if (paper) await pickPaper(page, new RegExp(`^${paper}\\b`));
    await setZoom(page, zoom);
    // bring the word into the part of the scroll area the drawer leaves free
    await page.evaluate(() => {
      const w = document.createTreeWalker(
        document.querySelector('.ProseMirror')!,
        NodeFilter.SHOW_TEXT,
      );
      for (let n = w.nextNode(); n; n = w.nextNode())
        if ((n as Text).data.includes('salt')) {
          (n as Text).parentElement!.scrollIntoView({ block: 'center', inline: 'center' });
          break;
        }
    });
    await page.waitForTimeout(200);
    const p = await wordPoint(page, 'salt');
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await expect(page.locator(PANEL), name).toHaveCount(1);
    await page.waitForTimeout(200);
    const r = await page.evaluate(
      ([panelSel, word]) => {
        const panel = document.querySelector(panelSel!)!.getBoundingClientRect();
        const dr = document
          .querySelector('[role="dialog"][aria-label="Effects"], .cmp-fx')!
          .getBoundingClientRect();
        const walker = document.createTreeWalker(
          document.querySelector('.ProseMirror')!,
          NodeFilter.SHOW_TEXT,
        );
        let wordRect: DOMRect | null = null;
        for (let n = walker.nextNode(); n && !wordRect; n = walker.nextNode()) {
          const t = n as Text;
          const i = t.data.indexOf(word!);
          if (i !== -1) {
            const rg = document.createRange();
            rg.setStart(t, i);
            rg.setEnd(t, i + word!.length);
            wordRect = rg.getBoundingClientRect();
          }
        }
        const hit = (a: DOMRect, b: DOMRect) =>
          a.left < b.right - 1 &&
          b.left < a.right - 1 &&
          a.top < b.bottom - 1 &&
          b.top < a.bottom - 1;
        return {
          coversWord: wordRect ? hit(panel, wordRect) : false,
          overDrawer: hit(panel, dr),
          inWindow:
            panel.left >= -1 &&
            panel.top >= -1 &&
            panel.right <= innerWidth + 1 &&
            panel.bottom <= innerHeight + 1,
        };
      },
      [PANEL, 'salt'] as const,
    );
    expect(r.coversWord, `${name}: covers its word`).toBe(false);
    expect(r.overDrawer, `${name}: over the Effects drawer`).toBe(false);
    expect(r.inWindow, `${name}: inside the window`).toBe(true);
    await page.keyboard.press('Escape');
  }
});

test('in Compose Ctrl+1 and Ctrl+0 zoom the sheet and do not navigate, with the Effects drawer open too; elsewhere Ctrl+1 still goes to Sources', async ({
  page,
}) => {
  await openCompose(page);
  // with the (non-modal) Effects drawer open the sheet keeps its zoom keys and Compose is not left
  await page.keyboard.press('Control+e');
  await drawer(page).waitFor();
  await page.keyboard.press('Control+=');
  await expect(zoomBox(page)).toHaveValue('110%');
  await page.keyboard.press('Control+1');
  await expect(zoomBox(page)).toHaveValue('100%');
  expect(page.url()).toContain('/compose/');
  await page.keyboard.press('Escape');
  await page.locator(`${SHEET} .ProseMirror`).focus();
  await page.keyboard.press('Control+1');
  await expect(zoomBox(page)).toHaveValue('100%');
  expect(page.url()).toContain('/compose/');
  await page.keyboard.press('Control+0');
  expect(page.url()).toContain('/compose/');
  // outside Compose the global shortcut is back
  await page.goto('/#/texts');
  await page.waitForTimeout(500);
  await page.keyboard.press('Control+1');
  await expect.poll(() => page.url()).toContain('/sources');
});

test('the shortcut sheet says that Ctrl+1 and Ctrl+0 are screen zoom inside Compose', async ({
  page,
}) => {
  await openCompose(page);
  await page.keyboard.press('?');
  const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(sheet).toBeVisible();
  const text = (await sheet.innerText()).replace(/\s+/g, ' ');
  expect(text).toMatch(/100%[^.]*Compose|Compose[^.]*100%/i);
  expect(text).toMatch(
    /Go to Sources[^.]*Compose|Compose[^.]*Go to Sources|instead of Go to Sources/i,
  );
});
