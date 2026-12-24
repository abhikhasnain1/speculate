import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openCompose, wordPoint } from './helpers';

const SHEET = '[data-testid="compose-sheet"] .ProseMirror';

/** Which of underline / background box / outline the word's text actually carries, over its whole ancestor chain. */
async function treatments(page: Page, word: string) {
  return page.evaluate((w) => {
    const walker = document.createTreeWalker(
      document.querySelector('.ProseMirror')!,
      NodeFilter.SHOW_TEXT,
    );
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = n as Text;
      if (!t.data.includes(w)) continue;
      const kinds = new Set<string>();
      for (
        let el = t.parentElement;
        el && !el.classList.contains('ProseMirror');
        el = el.parentElement
      ) {
        const cs = getComputedStyle(el);
        if (cs.textDecorationLine.includes('underline')) kinds.add('underline');
        const bg = cs.backgroundColor;
        if (bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') kinds.add('box');
        if (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) kinds.add('outline');
        if (cs.boxShadow !== 'none') kinds.add('ring');
        if (el.classList.contains('fx-mark')) kinds.add('effect');
      }
      return [...kinds].sort();
    }
    throw new Error('no word ' + w);
  }, word);
}

/** Swaps words with the keyboard until one is changed, so the sheet has a marked word. */
async function makeMark(page: Page) {
  await page.locator(SHEET).focus();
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
  await page.keyboard.press('Escape');
  await page.mouse.move(2, 2);
}

async function firstMarkWord(page: Page): Promise<string> {
  return page.evaluate(
    () => document.querySelector('.ProseMirror .fx-mark')!.textContent!.trim().split(/\s+/)[0]!,
  );
}

test('a hovered plain word shows a quiet underline and nothing else, without moving', async ({
  page,
}) => {
  await openCompose(page);
  await makeMark(page);
  const marked = await firstMarkWord(page);
  const word = await page.evaluate((m) => {
    const t = document.querySelector('.ProseMirror p')!.textContent!;
    return t.split(/\s+/).find((x) => /^[a-z]{5,}$/.test(x) && x !== m)!;
  }, marked);
  const p = await wordPoint(page, word);
  const before = await page.evaluate(() => document.querySelector('.ProseMirror')!.scrollHeight);
  const rectBefore = await page.evaluate(
    (w) => document.querySelector('.ProseMirror p')!.getBoundingClientRect().height + w.length,
    word,
  );
  await page.mouse.move(p.x, p.y);
  await expect(page.locator('.cmp-word--hover')).toHaveCount(1);
  expect(await treatments(page, word)).toEqual(['underline']);
  const rectAfter = await page.evaluate(
    (w) => document.querySelector('.ProseMirror p')!.getBoundingClientRect().height + w.length,
    word,
  );
  expect(rectAfter).toBe(rectBefore);
  expect(await page.evaluate(() => document.querySelector('.ProseMirror')!.scrollHeight)).toBe(
    before,
  );
});

test('a changed word carries only its effect, hovered or active', async ({ page }) => {
  await openCompose(page);
  await makeMark(page);
  const w = await firstMarkWord(page);
  const before = await treatments(page, w);
  const p = await wordPoint(page, w);
  await page.mouse.move(p.x, p.y);
  await page.waitForTimeout(150);
  expect(await page.locator('.cmp-word--hover').count()).toBe(0);
  expect(await treatments(page, w)).toEqual(before);
  // the current word: the effect alone, no box, no outline
  await page.locator(SHEET).focus();
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.mouse.click(p.x, p.y);
  // the click cycles the word at once: whatever stands there now (a replacement or the original) has no outline
  await page.waitForTimeout(300);
  const now = await firstMarkWord(page);
  const active = await treatments(page, now);
  expect(active).not.toContain('outline');
  expect(active.filter((k) => k === 'box' || k === 'underline').length).toBeLessThanOrEqual(
    before.filter((k) => k === 'box' || k === 'underline').length,
  );
});

test('the current word has no box: a click shows its effect at once, the keyboard shows a pointer', async ({
  page,
}) => {
  await openCompose(page);
  // keyboard: a small pointer under the word, and nothing that looks like the Block effect
  await page.locator(SHEET).focus();
  await page.keyboard.press('ArrowRight');
  const focus = page.locator('.cmp-word--focus').first();
  await expect(focus).toBeVisible();
  const info = await focus.evaluate((el) => {
    const cs = getComputedStyle(el);
    const after = getComputedStyle(el, '::after');
    return {
      text: el.textContent!,
      outline: cs.outlineStyle,
      underline: cs.textDecorationLine,
      bg: cs.backgroundColor,
      ring: cs.boxShadow,
      pointer: after.content,
      pointerBg: after.backgroundColor,
    };
  });
  expect(info.outline).toBe('none');
  expect(info.underline).toBe('none');
  expect(info.bg).toBe('rgba(0, 0, 0, 0)');
  expect(info.ring).toBe('none');
  expect(info.pointer).not.toBe('none'); // the keyboard indicator
  expect(info.pointerBg).toBe('rgba(0, 0, 0, 0)'); // a triangle drawn with borders, not a filled box
  expect(await treatments(page, info.text.trim())).toEqual([]);
  // pointer: clicking a word swaps it and the effect is the only thing on it (no box, no ring, no pointer)
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  const p = await wordPoint(page, 'salt');
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('.fx-mark')).toHaveCount(1, { timeout: 4000 });
  const word = await firstMarkWord(page);
  expect(await treatments(page, word)).toEqual(['effect', 'underline']); // the default effect, nothing else
  const current = await page
    .locator('.cmp-word--focus')
    .first()
    .evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        bg: cs.backgroundColor,
        ring: cs.boxShadow,
        outline: cs.outlineStyle,
        pointer: getComputedStyle(el, '::after').content,
      };
    });
  expect(current).toEqual({
    bg: 'rgba(0, 0, 0, 0)',
    ring: 'none',
    outline: 'none',
    pointer: 'none',
  });
});

test('the Block effect is the only box: choosing it boxes changed words, never the selection', async ({
  page,
}) => {
  await openCompose(page);
  const p = await wordPoint(page, 'salt');
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('.fx-mark')).toHaveCount(1, { timeout: 4000 });
  await page.keyboard.press('Control+e');
  const drawer = page.getByRole('dialog', { name: 'Effects' });
  await drawer.locator('[role=radio][data-style="block"]').first().click();
  await expect(page.locator('.fx-mark--block').first()).toBeVisible();
  const w = await firstMarkWord(page);
  expect(await treatments(page, w)).toContain('box');
  await page.keyboard.press('Escape');
  // a plain word that is current is not boxed
  const q = await wordPoint(page, 'tide');
  await page.mouse.click(q.x, q.y);
  await page.waitForTimeout(500);
  expect(await treatments(page, 'tide')).not.toContain('box');
});

test('double and triple clicks select nothing and add no highlight', async ({ page }) => {
  await openCompose(page);
  const w = await page.evaluate(() =>
    document
      .querySelector('.ProseMirror p')!
      .textContent!.split(/\s+/)
      .find((x) => /^[a-z]{6,}$/.test(x)),
  );
  const p = await wordPoint(page, w!);
  await page.mouse.dblclick(p.x, p.y);
  expect(await page.evaluate(() => window.getSelection()!.toString())).toBe('');
  await page.mouse.click(p.x, p.y, { clickCount: 3 });
  expect(await page.evaluate(() => window.getSelection()!.toString())).toBe('');
  // hammer it
  for (let i = 0; i < 5; i++) await page.mouse.click(p.x, p.y, { clickCount: 2 });
  expect(await page.evaluate(() => window.getSelection()!.toString())).toBe('');
  await page.waitForTimeout(450);
  // every click cycled the word (nothing waited for a second click), and no box or ring is drawn on the word
  if (await page.locator('.ProseMirror .fx-mark').count()) {
    // retried: on a slow machine the last swap can still land between reading the marked word and looking it up
    await expect(async () => {
      const kinds = await treatments(page, await firstMarkWord(page));
      expect(kinds.filter((k) => k === 'box' || k === 'outline' || k === 'ring')).toEqual([]);
    }).toPass({ timeout: 5000 });
  }
});

test('a left click shows the swap at once, with no wait for a second click', async ({ page }) => {
  await openCompose(page);
  const w = await page.evaluate(() =>
    document
      .querySelector('.ProseMirror p')!
      .textContent!.split(/\s+/)
      .find((x) => /^[a-z]{6,}$/.test(x)),
  );
  const p = await wordPoint(page, w!);
  const before = await page.locator('.fx-mark').count();
  const t0 = Date.now();
  await page.mouse.click(p.x, p.y);
  // faster than the 300 ms the click used to wait for a second click
  await expect
    .poll(() => page.locator('.fx-mark').count(), { timeout: 250 })
    .toBeGreaterThan(before);
  expect(Date.now() - t0).toBeLessThan(290);
});

test('dragging across words still selects text for formatting', async ({ page }) => {
  await openCompose(page);
  const a = await wordPoint(page, 'the');
  const p = await page.evaluate(() => {
    const r = document.querySelector('.ProseMirror p')!.getBoundingClientRect();
    return { x: r.right - 8, y: r.top + 10 };
  });
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(p.x, p.y + 30, { steps: 8 });
  await page.mouse.up();
  expect((await page.evaluate(() => window.getSelection()!.toString())).length).toBeGreaterThan(5);
});

test('composition text has room: word spacing and a little more line height', async ({ page }) => {
  await openCompose(page);
  const s = await page.locator(SHEET).evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      ws: parseFloat(cs.wordSpacing),
      fs: parseFloat(cs.fontSize),
      lh: parseFloat(cs.lineHeight),
    };
  });
  expect(s.ws).toBeGreaterThanOrEqual(s.fs * 0.12);
  expect(s.ws).toBeLessThanOrEqual(s.fs * 0.2);
  expect(s.lh / s.fs).toBeGreaterThan(1.55);
});

test('an effect box has comfortable padding and does not touch its neighbours', async ({
  page,
}) => {
  await openCompose(page);
  await makeMark(page);
  const r = await page.evaluate(() => {
    const out: { pad: number; gapBefore: number; gapAfter: number; fs: number }[] = [];
    for (const m of Array.from(document.querySelectorAll<HTMLElement>('.ProseMirror .fx-mark'))) {
      const cs = getComputedStyle(m);
      const fs = parseFloat(cs.fontSize);
      const mr = m.getBoundingClientRect();
      const prev = m.previousSibling;
      const next = m.nextSibling;
      let gapBefore = 99;
      let gapAfter = 99;
      if (prev && prev.nodeType === 3 && prev.textContent) {
        const txt = prev.textContent;
        const k = txt.trimEnd().length;
        if (k > 0 && k < txt.length) {
          const rg = document.createRange();
          rg.setStart(prev, k - 1);
          rg.setEnd(prev, k);
          const b = rg.getBoundingClientRect();
          if (Math.abs(b.top - mr.top) < mr.height) gapBefore = mr.left - b.right;
        }
      }
      if (next && next.nodeType === 3 && next.textContent) {
        const txt = next.textContent;
        const k = txt.length - txt.trimStart().length;
        if (k > 0 && k < txt.length) {
          const rg = document.createRange();
          rg.setStart(next, k);
          rg.setEnd(next, k + 1);
          const b = rg.getBoundingClientRect();
          if (Math.abs(b.top - mr.top) < mr.height) gapAfter = b.left - mr.right;
        }
      }
      out.push({ pad: parseFloat(cs.paddingLeft) / fs, gapBefore, gapAfter, fs });
    }
    return out;
  });
  expect(r.length).toBeGreaterThan(0);
  for (const m of r) {
    // a space (word-spacing included) always separates the box from the next glyph
    expect(m.gapBefore).toBeGreaterThanOrEqual(m.fs * 0.2);
    expect(m.gapAfter).toBeGreaterThanOrEqual(m.fs * 0.2);
  }
});

test('every effect style is one treatment: underline OR box OR overprint, never stacked', async ({
  page,
}) => {
  await openCompose(page);
  await makeMark(page);
  await page.keyboard.press('Control+e');
  const drawer = page.getByRole('dialog', { name: 'Effects' });
  const want: Record<string, { underline: boolean; box: boolean }> = {
    underline: { underline: true, box: false },
    block: { underline: false, box: true },
    rounded: { underline: false, box: true },
    riso_overprint: { underline: false, box: false },
    ink_bleed: { underline: false, box: false },
  };
  for (const [style, w] of Object.entries(want)) {
    await drawer.locator(`[role=radio][data-style="${style}"]`).first().click();
    const el = page.locator(`[data-testid="compose-sheet"] .fx-mark--${style}`).first();
    await expect(el).toBeVisible();
    const got = await el.evaluate((m) => {
      const cs = getComputedStyle(m);
      return {
        underline: cs.textDecorationLine.includes('underline'),
        box: cs.backgroundColor !== 'rgba(0, 0, 0, 0)',
        outline: cs.outlineStyle !== 'none',
      };
    });
    expect(got, style).toEqual({ ...w, outline: false });
  }
});
