// Wave 4, package D: screen fixes found while building the shipped sample project (mock engine, real browser).
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import path from 'node:path';
import { shotsDir } from '../../../scripts/test-env.mjs';
import { seedIds } from '../compose/helpers';

const SHOTS = shotsDir('w4d');
const shot = (page: Page, name: string) =>
  page.screenshot({ path: path.join(SHOTS, `${name}.png`) });

async function api<T>(page: Page, method: string, route: string, body?: unknown): Promise<T> {
  return page.evaluate(
    async ({ method, route, body }) => {
      const r = await fetch(route, {
        method,
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      return (await r.json()) as never;
    },
    { method, route, body },
  );
}

test.describe('B: a zine goes into a project', () => {
  test('from its detail panel and its menu; the project counts it, its export dialog lists it', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/#/projects');
    await page.waitForSelector('text=Weather Studies');
    const made = await api<{ zine: { id: string } }>(page, 'POST', '/v2/zines', {
      title: 'Harbour zine',
      format: 'reader',
      page_size: 'A6',
      version: 2,
    });
    const made2 = await api<{ zine: { id: string } }>(page, 'POST', '/v2/zines', {
      title: 'Lantern zine',
      format: 'reader',
      page_size: 'A6',
      version: 2,
    });
    await page.goto('/#/zines');
    await page.waitForSelector('.zcard');
    // the right-click menu
    await page.locator('.zcard', { hasText: 'Lantern zine' }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Add to project/ }).click();
    const dlg = page.getByRole('dialog', { name: 'Add to a project' });
    await dlg.getByRole('button', { name: /Weather Studies/ }).click();
    await expect(page.getByText('Added to “Weather Studies”')).toBeVisible();
    // the detail panel
    await page.locator('.zcard', { hasText: 'Harbour zine' }).click();
    const insp = page.getByTestId('zine-inspector');
    await insp.getByRole('button', { name: 'Add to project' }).click();
    await page
      .getByRole('list', { name: 'Projects' })
      .getByRole('button', { name: /Weather Studies/ })
      .click();
    await expect(insp.getByRole('list', { name: 'Projects this belongs to' })).toContainText(
      'Weather Studies',
    );
    await shot(page, 'zine-detail-projects');
    // the project now holds both, and its export dialog is for a project that has zines
    const projects = await api<{
      projects: { name: string; items: { item_kind: string; item_id: string }[] }[];
    }>(page, 'GET', '/v2/projects');
    const ws = projects.projects.find((p) => p.name === 'Weather Studies')!;
    const ids = ws.items.filter((i) => i.item_kind === 'zine').map((i) => i.item_id);
    expect(ids).toEqual(expect.arrayContaining([made.zine.id, made2.zine.id]));
    await page.goto('/#/projects');
    await page.getByText('Weather Studies', { exact: true }).first().click();
    await expect(page.getByTestId('project-counts')).toContainText('2 zines');
    await page.getByTestId('inspector-project').getByRole('button', { name: 'Export…' }).click();
    await expect(page.getByTestId('export-summary')).toContainText('2 zines');
  });
});

test.describe('11: Compose', () => {
  test('the Steer by theme button has its own name; the passages panel fits at 1280 and 1100', async ({
    page,
  }) => {
    for (const w of [1280, 1100]) {
      await page.setViewportSize({ width: w, height: 800 });
      await page.goto('/#/texts');
      await page.waitForTimeout(400);
      const ids = await seedIds(page);
      await page.goto(`/#/compose/${ids.textId}?variant=${ids.variantId}`);
      await page.waitForSelector('[data-testid="compose-sheet"] .ProseMirror');
      // The app-wide toggle is the only button called Theme; Compose's is "Steer by theme".
      await expect(page.getByRole('button', { name: /^Theme/ })).toHaveCount(1);
      await expect(page.getByTestId('compose-theme-button')).toHaveAccessibleName(/Steer by theme/);
      // A long query and a long source title shorten; the panel never scrolls sideways.
      if (w < 1200)
        await page
          .getByRole('button', { name: /passages/i })
          .first()
          .click();
      await page.waitForSelector('.cmp-card');
      await page.evaluate(() => {
        const b = document.querySelector('.cmp-passages__head .sp-badge')!;
        b.textContent =
          'Query: creature from another world, strange alien being, visitor from space, otherworldly intelligence t:latest';
        const s = document.querySelector('.cmp-card__src')!;
        s.firstChild!.textContent =
          'A Very Long Source Title That Goes On And On And On Forever, Volume 3 of the Collected Works ';
      });
      const m = await page.evaluate(() => {
        const p = document.querySelector('.cmp-passages')!;
        const card = document.querySelector('.cmp-card')!.getBoundingClientRect();
        const pr = p.getBoundingClientRect();
        return {
          scroll: p.scrollWidth - p.clientWidth,
          cardRight: card.right,
          panelRight: pr.right,
        };
      });
      expect(m.scroll).toBeLessThanOrEqual(0);
      expect(m.cardRight).toBeLessThanOrEqual(m.panelRight);
      await shot(page, `compose-passages-${w}`);
    }
  });

  test('the chosen group is still there after leaving Compose before the first swap', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/#/texts');
    await page.waitForTimeout(400);
    const ids = await seedIds(page);
    await page.goto(`/#/compose/${ids.textId}?variant=original`);
    await page.waitForSelector('[data-testid="compose-sheet"] .ProseMirror');
    await page.getByRole('button', { name: /Choose group/ }).click();
    await page.getByRole('button', { name: /Rain paragraphs/ }).click();
    await expect(page.locator('.cmp-groupbtn__name')).toHaveText('Rain paragraphs');
    await page.goto('/#/texts');
    await page.waitForTimeout(300);
    await page.goto(`/#/compose/${ids.textId}?variant=original`);
    await page.waitForSelector('[data-testid="compose-sheet"] .ProseMirror');
    await expect(page.locator('.cmp-groupbtn__name')).toHaveText('Rain paragraphs');
  });
});

test.describe('13: the database chooser', () => {
  test('closes on a choice, on Escape and on a click outside', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/#/texts');
    await page.waitForTimeout(500);
    const id = await page.evaluate(
      async () =>
        (await (await fetch('/v2/databases')).json()).databases.find(
          (d: { title: string }) => d.title === 'Weather and Water',
        ).id as string,
    );
    await page.goto(`/#/observe/${id}`);
    await page.getByTestId('query-input').waitFor();
    const combo = page.getByRole('combobox', { name: 'Database or saved group' });
    await combo.click();
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.getByRole('option').first().click();
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await combo.click();
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await combo.click();
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.mouse.click(700, 700);
    await expect(page.getByRole('listbox')).toHaveCount(0);
  });
});

test.describe('14: the zine cover', () => {
  for (const [lines, subtitle] of [
    [1, 'William Blake, reworked'],
    [2, 'William Blake, reworked with words from science fiction'],
    [
      3,
      'William Blake, reworked with words from science fiction, leaning toward machines and the night sky over the mill',
    ],
  ] as const) {
    test(`the rule clears a ${lines}-line subtitle`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto('/#/zines');
      await page.waitForSelector('text=Zines');
      const made = await api<{ zine: { id: string } }>(page, 'POST', '/v2/zines', {
        title: 'The Machine Tyger',
        format: 'reader',
        page_size: 'A6',
        version: 2,
      });
      await page.goto(`/#/zines/${made.zine.id}`);
      await page.waitForSelector('.studio-page');
      await page.getByTestId('pages-strip').getByRole('button', { name: 'Use a layout' }).click();
      await page.getByRole('menuitem', { name: 'Cover' }).click();
      await page.waitForSelector('.studio-page .zf-line');
      // The creator types the subtitle into its frame (the second text frame: the title is the first).
      const subtitleFrame = page.locator('.studio-page .zf--text').nth(1);
      await subtitleFrame.dblclick();
      await page.keyboard.type(subtitle);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      const geo = await page.evaluate(() => {
        const rule = document.querySelector('.studio-page .zf-line')?.getBoundingClientRect();
        const flow = document
          .querySelectorAll('.studio-page .zf--text')[1]
          ?.querySelector('.zf-flow, .ProseMirror');
        const range = flow ? document.createRange() : null;
        if (range && flow) range.selectNodeContents(flow);
        const t = range?.getBoundingClientRect();
        // How many lines the subtitle fills.
        const rows = range
          ? new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top))).size
          : 0;
        return {
          rule: rule ? { top: rule.top, bottom: rule.bottom } : null,
          text: t ? { top: t.top, bottom: t.bottom } : null,
          rows,
        };
      });
      await shot(page, `zine-cover-${lines}-lines`);
      expect(geo.rule, 'the rule is drawn').not.toBeNull();
      expect(geo.text, 'the subtitle is drawn').not.toBeNull();
      expect(geo.rows).toBeGreaterThanOrEqual(lines);
      expect(geo.rule!.bottom).toBeLessThanOrEqual(geo.text!.top);
    });
  }
});
