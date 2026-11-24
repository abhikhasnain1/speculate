import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { openCompose } from './helpers';

// The browser half of the effects guard (the model half is tests/unit/compose/effects-guard.test.tsx). On the mock
// engine, with the real panel: each control either changes what the sheet draws or is disabled with its reason, the
// ghost slider visibly works, the Context tab styles the source passages, and what is set survives a reload.

const SHEET = '[data-testid="compose-sheet"]';
const drawerOf = (page: Page) => page.getByRole('dialog', { name: 'Effects' });
const variantJson = (page: Page, id: string) =>
  page.evaluate(async (vid) => (await (await fetch(`/v2/variants/${vid}`)).json()).variant, id);

/** Replace the first word that has candidates, so there is a changed word on the sheet and source passages on the panel. */
async function cycleFirstWord(page: Page) {
  const pm = page.locator(`${SHEET} .ProseMirror`);
  await pm.focus();
  await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Enter');
    try {
      await page.locator('.fx-mark').first().waitFor({ timeout: 800 });
      return;
    } catch {
      await page.keyboard.press('ArrowRight');
    }
  }
}

async function openDrawer(page: Page): Promise<Locator> {
  await page.keyboard.press('Control+e');
  const drawer = drawerOf(page);
  await drawer.waitFor();
  return drawer;
}

async function openSection(page: Page, name: string) {
  const toggle = drawerOf(page)
    .getByRole('button', { name: new RegExp(`^${name}`, 'i') })
    .first();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
}

/** What the sheet draws for the first changed word: its classes and variables, its widgets, the sheet's own variables. */
const markSignature = (page: Page) =>
  page.evaluate((sheet) => {
    const root = document.querySelector(sheet)!;
    const m = root.querySelector<HTMLElement>('.fx-mark');
    const widgets = Array.from(
      root.querySelectorAll<HTMLElement>('.fx-ghost-anchor, .fx-anchor, .fx-after'),
    ).map((w) => w.getAttribute('style') ?? '');
    return JSON.stringify([
      m?.className,
      m?.getAttribute('style'),
      widgets,
      (root as HTMLElement).getAttribute('style'),
    ]);
  }, SHEET);

/** The same for every highlighted source word on screen (the passages and the theme cards, which draw the same way). */
const passageSignature = (page: Page) =>
  page.evaluate(() =>
    JSON.stringify(
      Array.from(document.querySelectorAll<HTMLElement>('.fx-pass')).map((p) => [
        p.className,
        p.getAttribute('style'),
      ]),
    ),
  );

interface FieldRow {
  label: string;
  disabled: boolean;
  title: string;
  isNumber: boolean;
}

/** Every labelled field of the open tab: its name, whether it is disabled, and the reason it carries. */
async function fieldsOf(drawer: Locator): Promise<FieldRow[]> {
  return drawer.locator('[data-field]').evaluateAll((els) =>
    els.map((el) => {
      const input = el.querySelector<HTMLInputElement>('input[type=number]');
      return {
        label: el.getAttribute('data-field') ?? '',
        disabled: el.classList.contains('is-disabled'),
        title: el.getAttribute('title') ?? '',
        isNumber: Boolean(input),
      };
    }),
  );
}

async function setField(drawer: Locator, label: string, value: number) {
  const input = drawer.getByRole('spinbutton', { name: label, exact: true });
  await input.fill(String(value));
  await input.blur();
}

const STYLES = [
  'underline',
  'block',
  'rounded',
  'cite_sup',
  'cite_sub',
  'strike_ghost',
  'riso_overprint',
  'ink_bleed',
  'marginal_tick',
] as const;

test('Composition tab: every control draws something or is disabled with its reason, for every style', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCompose(page);
  await cycleFirstWord(page);
  const drawer = await openDrawer(page);
  await expect(drawer.getByRole('tab', { name: /Composition/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  for (const s of ['Word highlight', 'Text', 'Experimental']) await openSection(page, s);
  const problems: string[] = [];
  for (const style of STYLES) {
    await drawer.locator(`[role=radio][data-style="${style}"]`).first().click();
    await expect(page.locator(`${SHEET} .fx-mark--${style}`).first()).toBeVisible();
    for (const f of await fieldsOf(drawer)) {
      if (!f.isNumber) continue;
      if (f.disabled) {
        if (!f.title.trim()) problems.push(`${style}: ${f.label} is disabled without a reason`);
        continue;
      }
      // text settings that draw on the sheet, not on a mark, are checked by the sheet's own variables above
      const before = await markSignature(page);
      const input = drawer.getByRole('spinbutton', { name: f.label, exact: true });
      const min = Number(await input.getAttribute('min'));
      const max = Number(await input.getAttribute('max'));
      const now = Number(await input.inputValue());
      await setField(drawer, f.label, Math.abs(max - now) >= Math.abs(now - min) ? max : min);
      try {
        await expect.poll(() => markSignature(page), { timeout: 2500 }).not.toBe(before);
      } catch {
        // Size and the line settings draw through the block (font, leading), not the mark: not in this signature
        if (!['Size', 'Kerning', 'Line spacing'].includes(f.label))
          problems.push(`${style}: ${f.label} changed nothing on the sheet`);
      }
      await setField(drawer, f.label, now);
    }
  }
  expect(problems).toEqual([]);
});

test('the ghost opacity slider changes how faint the struck word is (D6)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCompose(page);
  await cycleFirstWord(page);
  const drawer = await openDrawer(page);
  await drawer.locator('[role=radio][data-style="strike_ghost"]').first().click();
  await expect(page.locator(`${SHEET} .fx-ghost`).first()).toBeVisible();
  // the style card beside the slider is drawn live from the same settings
  const ghost = drawer.locator('.cmp-fx__style[data-style="strike_ghost"] .fx-ghost').first();
  const opacity = async () => Number(await ghost.evaluate((el) => getComputedStyle(el).opacity));
  const seen: number[] = [];
  for (const pct of [100, 80, 60, 40]) {
    await setField(drawer, 'Ghost opacity', pct);
    await expect.poll(opacity).toBeCloseTo(pct / 100, 2);
    seen.push(await opacity());
  }
  expect(seen).toEqual([...seen].sort((a, b) => b - a)); // fainter as the slider goes down
  expect(new Set(seen).size).toBe(4);
});

test('Context tab: the source passages get the full range, and it is kept when Compose is reopened', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const ids = await openCompose(page);
  await cycleFirstWord(page);
  await page.keyboard.press('Shift+F10'); // the word panel: its source passages are drawn with the passage effect
  await expect(page.locator('.fx-pass--source, .fx-pass--trail').first()).toBeVisible();
  const drawer = await openDrawer(page);
  // presets stay above the tabs
  await expect(drawer.getByRole('group', { name: 'Presets' })).toBeVisible();
  await drawer.getByRole('tab', { name: /Context/ }).click();
  await expect(drawer.getByRole('tab', { name: /Context/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(drawer.getByText('Source passages', { exact: true }).first()).toBeVisible();
  for (const s of ['Box, border and shadow', 'Passage experimental']) await openSection(page, s);

  // a Context field changes the passage drawing for every theme; a refused one says why
  const problems: string[] = [];
  for (const theme of ['hover_all', 'trail', 'outline', 'margin_index']) {
    await drawer.locator(`[role=radio][data-style="${theme}"]`).first().click();
    for (const f of await fieldsOf(drawer)) {
      if (!f.isNumber) continue;
      if (f.disabled) {
        if (!f.title.trim()) problems.push(`${theme}: ${f.label} is disabled without a reason`);
        continue;
      }
      const before = await passageSignature(page);
      const input = drawer.getByRole('spinbutton', { name: f.label, exact: true });
      const min = Number(await input.getAttribute('min'));
      const max = Number(await input.getAttribute('max'));
      const now = Number(await input.inputValue());
      await setField(drawer, f.label, Math.abs(max - now) >= Math.abs(now - min) ? max : min);
      try {
        await expect.poll(() => passageSignature(page), { timeout: 2500 }).not.toBe(before);
      } catch {
        // the trail only fades earlier words, and the highlight in view is the newest: the unit guard covers it
        if (f.label !== 'Trail length') problems.push(`${theme}: ${f.label} changed no passage`);
      }
      await setField(drawer, f.label, now);
    }
  }
  expect(problems).toEqual([]);

  await drawer.locator('[role=radio][data-style="hover_all"]').first().click();
  await setField(drawer, 'Padding X', 0.5);
  await setField(drawer, 'Misregistration X', 6);
  await setField(drawer, 'Border width', 2);
  await expect
    .poll(async () => (await variantJson(page, ids.variantId)).format?.block?.effects?.passages, {
      timeout: 8000,
    })
    .toMatchObject({ padX: 0.5, misX: 6, borderWidth: 2 });

  // leave Compose and come back (the mock engine keeps its data until the page itself reloads)
  await page.goto('/#/texts');
  await page.waitForTimeout(500);
  await page.goto(`/#/compose/${ids.textId}?variant=${ids.variantId}`);
  await page.waitForSelector(`${SHEET} .ProseMirror`);
  const again = await openDrawer(page);
  await again.getByRole('tab', { name: /Context/ }).click();
  for (const s of ['Box, border and shadow', 'Passage experimental']) await openSection(page, s);
  await expect(again.getByRole('spinbutton', { name: 'Padding X', exact: true })).toHaveValue(
    '0.50',
  );
  await expect(
    again.getByRole('spinbutton', { name: 'Misregistration X', exact: true }),
  ).toHaveValue('6.0');
});

test('riso misregistration with "Keep text tidy" on goes as far as it is told (D7)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCompose(page);
  await cycleFirstWord(page);
  const drawer = await openDrawer(page);
  await drawer.locator('[role=radio][data-style="riso_overprint"]').first().click();
  await openSection(page, 'Experimental');
  await setField(drawer, 'Misregistration X', 12);
  const word = page.locator(`${SHEET} .fx-mark--riso_overprint`).first();
  const overhang = () =>
    word.evaluate((el) => {
      const before = getComputedStyle(el, '::before');
      return Number.parseFloat(before.right);
    });
  // the layer hangs 12px (plus its own 0.02em) past the word; tidy no longer caps it at 0.14em
  await expect.poll(async () => -(await overhang())).toBeGreaterThan(11);
  // ...and tidy makes room for it beside the word
  await expect
    .poll(() => word.evaluate((el) => Number.parseFloat(getComputedStyle(el).marginRight)))
    .toBeGreaterThan(8);
});
