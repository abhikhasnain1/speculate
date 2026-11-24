import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openCompose } from './helpers';

/** The sheet's measured room (--cmp-view-w) against the room the scroll area really gives it. */
async function room(page: Page) {
  return page.evaluate(() => {
    const scroll = document.querySelector<HTMLElement>('[data-testid="compose-scroll"]')!;
    const sheet = document.querySelector<HTMLElement>('[data-testid="compose-sheet"]')!;
    const cs = getComputedStyle(scroll);
    const avail =
      scroll.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    const view = parseFloat(sheet.style.getPropertyValue('--cmp-view-w') || '0');
    const prose = sheet.querySelector<HTMLElement>('.ProseMirror')!;
    // A word broken mid-word shows as a line box that ends inside a word: use scroll overflow and wrapped width.
    return {
      avail,
      view,
      sheetW: sheet.getBoundingClientRect().width,
      proseW: prose.getBoundingClientRect().width,
    };
  });
}

for (const size of [
  { width: 1440, height: 900 },
  { width: 1100, height: 720 },
  { width: 960, height: 640 },
]) {
  test(`focus mode keeps the sheet measured against its own scroll area at ${size.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openCompose(page);
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: 'Focus', exact: true }).click();
    await page.waitForTimeout(600);
    const inFocus = await room(page);
    expect(Math.abs(inFocus.view - inFocus.avail)).toBeLessThan(2);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    const out = await room(page);
    expect(Math.abs(out.view - out.avail)).toBeLessThan(2);
  });
}
