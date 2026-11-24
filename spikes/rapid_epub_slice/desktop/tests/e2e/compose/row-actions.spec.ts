import { expect, test } from '@playwright/test';

// The row action (Embed / Open / Retry) is a permanent slot at the row end: aligned across rows, never over other text.
// 768 px of CSS is 960 px at 125% interface size.
for (const route of ['sources', 'texts', 'databases']) {
  for (const width of [1440, 960, 768]) {
    test(`${route}: the row action slot never covers anything at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`/#/${route}`);
      await page.waitForSelector('.sp-row');
      await page.waitForTimeout(500);
      const check = () =>
        page.evaluate(() => {
          const hit = (a: DOMRect, b: DOMRect) =>
            a.left < b.right - 0.5 &&
            a.right > b.left + 0.5 &&
            a.top < b.bottom &&
            a.bottom > b.top;
          const lefts = new Set<number>();
          const problems: string[] = [];
          let rows = 0;
          for (const row of Array.from(document.querySelectorAll('.sp-row--list'))) {
            const slot = row.querySelector('.sp-row__actions--slot');
            if (!slot) continue;
            rows++;
            const btn = slot.querySelector('.sp-btn');
            if (!btn) problems.push('no button in slot');
            const sr = slot.getBoundingClientRect();
            const rr = row.getBoundingClientRect();
            if (sr.right > rr.right + 0.5) problems.push('slot clipped by the row');
            if (row.scrollWidth > row.clientWidth + 1) problems.push('row overflows its cell');
            if (btn && btn.getBoundingClientRect().width < 20) problems.push('button too small');
            lefts.add(Math.round(sr.left));
            for (const other of Array.from(
              row.querySelectorAll('.sp-row__title, .sp-row__sub, .sp-row__badges, .sp-row__meta'),
            )) {
              const style = getComputedStyle(other);
              if (style.display === 'none') continue;
              const o = other.getBoundingClientRect();
              if (o.width && hit(sr, o))
                problems.push(`${other.className} overlaps the slot: ${o.right} > ${sr.left}`);
            }
            if (btn) {
              const b = btn.getBoundingClientRect();
              if (b.right > sr.right + 1 || b.left < sr.left - 1)
                problems.push('button outside slot');
              if (getComputedStyle(btn).visibility !== 'visible') problems.push('button hidden');
            }
          }
          return { rows, problems, lefts: [...lefts] };
        });
      const calm = await check();
      expect(calm.rows).toBeGreaterThan(0);
      expect(calm.problems).toEqual([]);
      expect(calm.lefts.length).toBe(1);
      await page.locator('.sp-row--list').first().hover();
      const hovered = await check();
      expect(hovered.problems).toEqual([]);
      expect(hovered.lefts).toEqual(calm.lefts);
    });
  }
}
