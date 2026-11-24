// Release 0.9.1, package 1E: shell, settings and small inconsistencies, in a real browser against the mock.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const PREFS_KEY = 'speculate.prefs.v1';

async function open(
  page: Page,
  hash: string,
  prefs: Record<string, unknown> = {},
  w = 1440,
  h = 900,
) {
  await page.setViewportSize({ width: w, height: h });
  await page.addInitScript(
    ([k, v]) => {
      if (!window.localStorage.getItem(k as string))
        window.localStorage.setItem(k as string, v as string);
    },
    [PREFS_KEY, JSON.stringify({ theme: 'light', firstRun: false, ...prefs })],
  );
  await page.goto(`/#${hash}`);
}

/** Scrolling containers (overflow auto or scroll) whose content is wider than they are. */
async function sidewaysScrollers(page: Page, root = 'body'): Promise<string[]> {
  return page.evaluate((sel) => {
    const out: string[] = [];
    for (const e of Array.from(document.querySelectorAll<HTMLElement>(`${sel}, ${sel} *`))) {
      const cs = getComputedStyle(e);
      if (!/(auto|scroll)/.test(cs.overflowX)) continue;
      if (e.scrollWidth > e.clientWidth)
        out.push(`${e.tagName.toLowerCase()}.${e.className} ${e.scrollWidth}>${e.clientWidth}`);
    }
    return out;
  }, root);
}

test.describe('sliders', () => {
  for (const [name, vol] of [
    ['Ambience', 1],
    ['Interaction sounds', 0],
  ] as const) {
    test(`${name} at ${vol * 100} %: the whole handle shows and nothing scrolls sideways`, async ({
      page,
    }) => {
      await open(page, '/settings?section=sound', {
        soundMuted: false,
        ambienceVolume: vol,
        interactionVolume: vol,
      });
      const slider = page.getByRole('slider', { name });
      const thumb = await slider.boundingBox();
      const panel = await page.locator('.sp-settings__panel').boundingBox();
      // hover and press the handle: it grows, and must still sit inside the panel
      await page.mouse.move(thumb!.x + 9, thumb!.y + 9);
      await page.mouse.down();
      await page.waitForTimeout(300);
      const grown = await slider.boundingBox();
      expect(grown!.x - 2).toBeGreaterThanOrEqual(panel!.x); // 2px ring
      expect(grown!.x + grown!.width + 2).toBeLessThanOrEqual(panel!.x + panel!.width);
      expect(await sidewaysScrollers(page)).toEqual([]);
      await page.mouse.up();
    });
  }
});

test.describe('Add tag popover', () => {
  test('shows several tags before it scrolls', async ({ page }) => {
    await open(page, '/databases');
    await page.locator('[role=gridcell]').nth(2).click();
    await page.getByRole('button', { name: 'Add tag' }).first().click();
    await page.getByPlaceholder('Type a tag, press Enter').press('ArrowDown');
    const pop = page.locator('.sp-popover');
    await expect(pop.getByRole('option').first()).toBeVisible();
    const shown = await pop.getByRole('option').count();
    expect(shown).toBeGreaterThanOrEqual(4);
    // all of those options are in view, and the panel itself does not scroll
    const box = await pop.boundingBox();
    const last = await pop.getByRole('option').nth(3).boundingBox();
    expect(last!.y + last!.height).toBeLessThanOrEqual(box!.y + box!.height);
    expect(await pop.evaluate((e) => e.scrollHeight <= e.clientHeight + 1)).toBe(true);
  });
});

test.describe('moving between spaces keeps the place', () => {
  test('the rail returns to the last route of a space, and to its home from inside it', async ({
    page,
  }) => {
    await open(page, '/settings?section=sound');
    await page.getByTestId('rail-texts').click();
    await expect(page).toHaveURL(/#\/texts$/);
    await page.getByTestId('rail-settings').click();
    await expect(page).toHaveURL(/#\/settings\?section=sound$/);
    await expect(page.getByRole('slider', { name: 'Ambience' })).toBeVisible();
    // Texts: the filter and the selection survive a visit to another space
    await page.getByTestId('rail-texts').click();
    const search = page.getByRole('searchbox', { name: /search texts/i });
    const word = (await page.locator('[role=gridcell] .sp-row__title').first().innerText()).split(
      ' ',
    )[0]!;
    await search.fill(word);
    await page.locator('[role=gridcell]').first().click();
    const title = await page
      .locator('[role=gridcell][aria-selected=true] .sp-row__title')
      .first()
      .innerText();
    await page.getByTestId('rail-wiki').click();
    await page.getByTestId('rail-texts').click();
    await expect(search).toHaveValue(word);
    await expect(
      page.locator('[role=gridcell][aria-selected=true] .sp-row__title').first(),
    ).toHaveText(title);
  });

  test('Compose returns to the open text, and falls back to its start page when that text is gone', async ({
    page,
  }) => {
    await open(page, '/texts');
    await page.locator('[role=gridcell]').first().dblclick();
    await expect(page).toHaveURL(/#\/compose\/[^/?]+/);
    const composeUrl = page.url();
    await page.getByTestId('rail-sources').click();
    await page.getByTestId('rail-compose').click();
    await expect(page).toHaveURL(composeUrl);
    // a text that does not exist is not returned to
    await page.getByTestId('rail-sources').click();
    await expect(page).toHaveURL(/#\/sources$/);
    await page.waitForTimeout(500); // the shell has saved where we are
    await page.evaluate((k) => {
      const p = JSON.parse(localStorage.getItem(k) ?? '{}');
      p.spaceRoutes = { ...p.spaceRoutes, compose: '/compose/txt_that_is_gone' };
      localStorage.setItem(k, JSON.stringify(p));
    }, PREFS_KEY);
    await page.reload();
    await page.getByTestId('rail-compose').click();
    await expect(page).toHaveURL(/#\/compose$/);
  });
});

const LONG_TITLE =
  'The Collected Poems, Essays and Uncollected Fragments of a Very Patient Nineteenth Century Author, Volume the Second (Revised)';
const LONG_AUTHORS = [
  'Anna Maria Wilhelmina von Hohenstaufen-Sigmaringen',
  'Sir Reginald Fortescue-Smythe-Wetherby III',
];

/** Gives every source text, text and collection a very long title and author list (the mock keeps them in the page). */
async function useLongTitles(page: Page) {
  await page.evaluate(
    async ([title, authors]) => {
      const send = (url: string, body: unknown) =>
        fetch(url, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
      // the mock answers once the app has started: ask until it does
      const get = async (url: string) => {
        for (let i = 0; i < 50; i++) {
          try {
            return await (await fetch(url)).json();
          } catch {
            await new Promise((r) => setTimeout(r, 100));
          }
        }
        throw new Error(`no answer from ${url}`);
      };
      for (const s of (await get('/v2/sources')).sources)
        await send(`/v2/sources/${s.id}`, {
          title: `${title as string} ${s.id.slice(-2)}`,
          authors,
        });
      for (const t of (await get('/v2/texts')).texts)
        await send(`/v2/texts/${t.id}`, { title, authors });
      for (const c of (await get('/v2/collections')).collections)
        await send(`/v2/collections/${c.id}`, { name: title });
    },
    [LONG_TITLE, LONG_AUTHORS],
  );
}

test.describe('no sideways scrolling in pickers', () => {
  for (const [w, h] of [
    [960, 720],
    [1440, 900],
  ] as const) {
    test(`Collections, Add sources, with long titles at ${w} px`, async ({ page }) => {
      await open(page, '/wiki', {}, w, h);
      await useLongTitles(page);
      await page.evaluate(() => (window.location.hash = '#/collections'));
      await page.locator('[role=gridcell]').first().click();
      await page.getByRole('button', { name: 'Add sources…' }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('checkbox').first()).toBeVisible();
      expect(await sidewaysScrollers(page, '[role=dialog]')).toEqual([]);
      // the title and the author are cut with an ellipsis and carry the whole text as a tooltip
      const row = dialog.locator('.lib-pick label').first();
      await expect(row.locator('.lib-ellipsis')).toHaveAttribute('title', /Collected Poems/);
    });

    test(`Compose, Open a text, with long titles at ${w} px`, async ({ page }) => {
      await open(page, '/wiki', {}, w, h);
      await useLongTitles(page);
      await page.evaluate(() => (window.location.hash = '#/compose'));
      await page
        .getByRole('button', { name: /open a text/i })
        .first()
        .click();
      await expect(page.getByRole('dialog').getByRole('button').first()).toBeVisible();
      expect(await sidewaysScrollers(page, '[role=dialog]')).toEqual([]);
    });
  }
});

/**
 * Focuses every text field inside `root` in turn and reports the ones whose focus ring (the outline, offset included)
 * reaches past a clipping ancestor (overflow hidden, auto, scroll) at a side where that ancestor cannot scroll further.
 */
async function clippedRings(page: Page, root: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const out: string[] = [];
    const scope = document.querySelector(sel);
    const fields = Array.from(
      scope?.querySelectorAll<HTMLElement>(
        'input:not([type=checkbox]):not([type=radio]), textarea',
      ) ?? [],
    ).filter((f) => f.getBoundingClientRect().width > 4);
    for (const f of fields) {
      f.focus({ preventScroll: true });
      const cs = getComputedStyle(f);
      const grow =
        cs.outlineStyle === 'none' ? 2 : parseFloat(cs.outlineWidth) + parseFloat(cs.outlineOffset);
      const r = f.getBoundingClientRect();
      for (let p = f.parentElement; p && p !== document.documentElement; p = p.parentElement) {
        const pc = getComputedStyle(p);
        const clips = /(hidden|auto|scroll|clip)/.test(pc.overflowX + pc.overflowY);
        if (!clips) continue;
        const pr = p.getBoundingClientRect();
        const left = pr.left + p.clientLeft;
        const right = left + p.clientWidth;
        const top = pr.top + p.clientTop;
        const bottom = top + p.clientHeight;
        const cut: string[] = [];
        if (r.left - grow < left - 0.5) cut.push('left');
        if (r.right + grow > right + 0.5) cut.push('right');
        if (p.scrollTop <= 0 && r.top - grow < top - 0.5) cut.push('top');
        if (p.scrollTop + p.clientHeight >= p.scrollHeight - 1 && r.bottom + grow > bottom + 0.5)
          cut.push('bottom');
        if (cut.length)
          out.push(
            `${f.getAttribute('aria-label') ?? (f as HTMLInputElement).placeholder} cut at ${cut.join('+')} by ${p.className}`,
          );
      }
      f.blur();
    }
    return out;
  }, root);
}

test.describe('focus rings are not clipped', () => {
  test('New text sheet, rename dialog and the Open a text dialog', async ({ page }) => {
    await open(page, '/texts');
    await page
      .getByRole('button', { name: /new text/i })
      .first()
      .click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.waitForTimeout(500); // the sheet has slid in
    expect(await clippedRings(page, '[role=dialog]')).toEqual([]);
    await page.keyboard.press('Escape');

    await open(page, '/databases');
    await page.locator('[role=gridcell]').first().click();
    await page.keyboard.press('F2'); // rename
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.waitForTimeout(500); // the sheet has slid in
    expect(await clippedRings(page, '[role=dialog]')).toEqual([]);
  });

  test('the Import sheet and the Open a text dialog', async ({ page }) => {
    await open(page, '/sources?import=1');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.waitForTimeout(500); // the sheet has slid in
    expect(await clippedRings(page, '[role=dialog]')).toEqual([]);
    await open(page, '/compose');
    await page
      .getByRole('button', { name: /open a text/i })
      .first()
      .click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.waitForTimeout(500); // the sheet has slid in
    expect(await clippedRings(page, '[role=dialog]')).toEqual([]);
  });
});

test.describe('Escape and dialogs', () => {
  test('a clean sheet closes on Escape; one with input asks first', async ({ page }) => {
    await open(page, '/texts');
    await page
      .getByRole('button', { name: /new text/i })
      .first()
      .click();
    await expect(page.getByRole('dialog', { name: 'New text' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'New text' })).toHaveCount(0);

    await page
      .getByRole('button', { name: /new text/i })
      .first()
      .click();
    await page.getByPlaceholder('Untitled').fill('Half a poem');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Discard changes?' })).toBeVisible();
    await page.getByRole('button', { name: 'Keep editing' }).click();
    await expect(page.getByPlaceholder('Untitled')).toHaveValue('Half a poem');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Discard' }).click();
    await expect(page.getByRole('dialog', { name: 'New text' })).toHaveCount(0);
  });
});

test.describe('rows grow with their wrapped tags', () => {
  for (const route of ['texts', 'sources', 'collections']) {
    for (const [w, h] of [
      [960, 720],
      [1100, 720],
    ] as const) {
      test(`${route} at ${w} px: no row overlaps the next`, async ({ page }) => {
        await open(page, '/wiki', {}, w, h);
        await page.evaluate(async (kind) => {
          const tags = ['Poetry', 'Sea', 'Draft', 'Garden', 'Letters', 'Weather', 'Essay', 'Maps'];
          const get = async (u: string) => {
            for (let i = 0; i < 50; i++) {
              try {
                return await (await fetch(u)).json();
              } catch {
                await new Promise((r) => setTimeout(r, 100));
              }
            }
            throw new Error(u);
          };
          const list = (await get(`/v2/${kind}`))[kind];
          for (const it of list)
            await fetch(`/v2/${kind}/${it.id}`, {
              method: 'PATCH',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ tags }),
            });
        }, route);
        await page.evaluate((r) => (window.location.hash = `#/${r}`), route);
        await expect(page.locator('[role=gridcell]').first()).toBeVisible();
        const problems = await page.evaluate(() => {
          const rows = Array.from(document.querySelectorAll<HTMLElement>('.sp-lib__row'));
          const out: string[] = [];
          rows.forEach((row, i) => {
            const r = row.getBoundingClientRect();
            const inner = row.querySelector('.sp-row__main');
            if (inner && inner.getBoundingClientRect().bottom > r.bottom + 0.5)
              out.push(
                `row ${i}: content ${inner.getBoundingClientRect().bottom} past row ${r.bottom}`,
              );
            const next = rows[i + 1]?.getBoundingClientRect();
            if (next && r.bottom > next.top + 0.5) out.push(`row ${i} overlaps row ${i + 1}`);
          });
          return out;
        });
        expect(problems).toEqual([]);
      });
    }
  }
});
