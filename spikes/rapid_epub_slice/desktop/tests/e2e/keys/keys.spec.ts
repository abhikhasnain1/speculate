// The standard Windows editing keys, in the built app, the way a person uses them: Ctrl+Z, Ctrl+Y, Ctrl+Shift+Z, Ctrl+X/C/V,
// Ctrl+A, Delete and Backspace with the focus in every state (on the canvas, after a click on a toolbar button, after leaving
// a panel field, on the page body, after a dialog closed). Every check runs twice: with Playwright's keyboard and with
// webContents.sendInputEvent from the main process, which takes the same road as a key from the keyboard (including the
// hidden application menu's accelerators, which only get the keys the page did not handle).
import { expect, test, type Page } from '@playwright/test';
import { launch } from '../helpers';
import { engine, pressers, typeAs, type Press } from './keys';

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const MODES = ['kb', 'os'] as const;

// ---------------------------------------------------------------------------------------------------------------------
// Zine studio

const rect = (id: string, x: number, y: number): J => ({
  id,
  type: 'shape',
  kind: 'rect',
  box: { x, y, w: 0.25, h: 0.15 },
  rotation: 0,
  z: 0,
  locked: false,
  hidden: false,
  opacity: 1,
  name: `Rect ${id}`,
  group: null,
  fill: '#222222',
  stroke: null,
  stroke_w: 0,
});

async function openStudio(page: Page): Promise<void> {
  const made = await engine<{ zine: { id: string } }>(page, 'POST', '/v2/zines', {
    title: 'Keys',
    format: 'reader',
    page_size: 'A6',
    version: 2,
  });
  const id = made.json.zine.id;
  const z = (await engine<{ zine: J }>(page, 'GET', `/v2/zines/${id}?v=2`)).json.zine;
  const pages = z.pages.map((p: J, i: number) => ({
    ...p,
    frames: i === 0 ? [rect('a', 0.1, 0.1), rect('b', 0.5, 0.1), rect('c', 0.1, 0.5)] : p.frames,
  }));
  await engine(page, 'PATCH', `/v2/zines/${id}`, { expected_revision: z.revision, pages });
  await page.evaluate((i) => (window.location.hash = `#/zines/${i}`), id);
  await page.waitForSelector('.studio-page.is-active .zp');
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.count()) await skip.click();
  await page.waitForTimeout(300);
}

const FR = '.studio-page.is-active [data-frame-id]';
const frameCount = (page: Page) => page.locator(FR).count();
/** Where frame a is on its page, in page px (the rulers and zoom do not move it). */
async function posOf(page: Page, id = 'a'): Promise<string> {
  return page.evaluate((id) => {
    const pg = document.querySelector('.studio-page.is-active')!.getBoundingClientRect();
    const r = document
      .querySelector(`.studio-page.is-active [data-frame-id="${id}"]`)!
      .getBoundingClientRect();
    return `${Math.round(((r.x - pg.x) / pg.width) * 1000)},${Math.round(((r.y - pg.y) / pg.height) * 1000)}`;
  }, id);
}
async function click(page: Page, id: string): Promise<void> {
  const b = (await page.locator(`.studio-page.is-active [data-frame-id="${id}"]`).boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await page.waitForTimeout(100);
}
async function drag(page: Page, id: string): Promise<void> {
  const b = (await page.locator(`.studio-page.is-active [data-frame-id="${id}"]`).boundingBox())!;
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 30, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(200);
}

const FOCUS: Record<string, (page: Page) => Promise<void>> = {
  'the canvas': async () => undefined,
  'a toolbar button': async (page) => {
    await page.getByRole('button', { name: 'Select', exact: true }).first().click();
  },
  'the Layers tab': async (page) => {
    await page.getByRole('tab', { name: 'Layers' }).click();
  },
  'a panel field after leaving it': async (page) => {
    const field = page.getByLabel('X (mm)');
    if (await field.count()) await field.click();
    await page.mouse.click(5, 5);
  },
  'the page body': async (page) => {
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  },
  'after a dialog closed': async (page) => {
    await page.getByRole('button', { name: 'Export' }).click();
    await page.waitForSelector('[role="dialog"]');
    await page.keyboard.press('Escape');
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);
  },
};

for (const mode of MODES) {
  for (const [focusLabel, prep] of Object.entries(FOCUS)) {
    test(`studio, ${mode}: undo, redo, delete, select all, cut, copy and paste with the focus on ${focusLabel}`, async () => {
      test.setTimeout(90_000);
      const { app, page } = await launch();
      const press: Press = pressers(app, page)[mode];
      try {
        await openStudio(page);
        const home = await posOf(page);
        // undo and both redo chords
        await click(page, 'a');
        await drag(page, 'a');
        const moved = await posOf(page);
        expect(moved).not.toBe(home);
        for (const redo of ['Control+y', 'Control+Shift+z']) {
          await prep(page);
          await press('Control+z');
          expect(await posOf(page), `Ctrl+Z, ${redo}`).toBe(home);
          await prep(page);
          await press(redo);
          expect(await posOf(page), redo).toBe(moved);
        }
        // select all, then Delete takes them all, and Ctrl+Z brings them back
        await prep(page);
        await press('Control+a');
        await press('Delete');
        expect(await frameCount(page), 'Ctrl+A, Delete').toBe(0);
        await prep(page);
        await press('Control+z');
        expect(await frameCount(page), 'Ctrl+Z after Delete').toBe(3);
        // Backspace deletes the selected frame too
        await click(page, 'b');
        await prep(page);
        await press('Backspace');
        expect(await frameCount(page), 'Backspace').toBe(2);
        await prep(page);
        await press('Control+z');
        expect(await frameCount(page)).toBe(3);
        // copy and paste, then cut and paste
        await click(page, 'c');
        await prep(page);
        await press('Control+c');
        await prep(page);
        await press('Control+v');
        expect(await frameCount(page), 'Ctrl+C, Ctrl+V').toBe(4);
        await prep(page);
        await press('Control+x');
        expect(await frameCount(page), 'Ctrl+X').toBe(3);
        await prep(page);
        await press('Control+v');
        expect(await frameCount(page), 'Ctrl+V after Ctrl+X').toBe(4);
      } finally {
        await app.close();
      }
    });
  }
}

for (const mode of MODES) {
  test(`studio, ${mode}: in a panel field the field keeps its keys, and in a text being edited the editor does`, async () => {
    test.setTimeout(90_000);
    const { app, page } = await launch();
    const press: Press = pressers(app, page)[mode];
    try {
      await openStudio(page);
      await click(page, 'a');
      await drag(page, 'a');
      const moved = await posOf(page);
      // the cursor is in the panel's first box: Ctrl+Z, Delete and Ctrl+A belong to the box, the frames stay
      const field = page.getByLabel('X (mm)');
      await field.click();
      await typeAs(mode, app, page, '12');
      await press('Control+a');
      await press('Delete');
      await press('Control+z');
      expect(await posOf(page)).toBe(moved);
      expect(await frameCount(page)).toBe(3);
      await page.keyboard.press('Escape'); // leaves the box: the keys belong to the frames again
      await press('Control+z');
      expect(await posOf(page)).not.toBe(moved);
    } finally {
      await app.close();
    }
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Library lists

const SPACES = ['sources', 'collections', 'databases', 'texts', 'groups', 'zines', 'projects'];
const ROWS = '[data-item-id]';

async function openList(page: Page, space: string, asGrid = false): Promise<number> {
  await page.evaluate((s) => (window.location.hash = `#/${s}`), space);
  // The zines open as covers; the keys are the same in the list, which this opens.
  if (space === 'zines' && !asGrid) await page.getByRole('radio', { name: 'List' }).click();
  await page.waitForSelector(asGrid ? '.zcard' : ROWS);
  await page.waitForTimeout(150);
  return page.locator(asGrid ? '.zcard' : ROWS).count();
}
const LIST_FOCUS: Record<string, (page: Page) => Promise<void>> = {
  'the row itself': async () => undefined,
  'a toolbar button': async (page) => {
    await page.getByRole('button', { name: /^Search or run a command/ }).focus();
  },
  'the page body': async (page) => {
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  },
};

for (const mode of MODES) {
  for (const space of SPACES) {
    test(`lists, ${mode}: ${space}: Ctrl+A selects the rows, Delete moves the selection to the Trash and Ctrl+Z takes it back`, async () => {
      test.setTimeout(90_000);
      const { app, page } = await launch();
      const press: Press = pressers(app, page)[mode];
      try {
        const total = await openList(page, space);
        for (const [focusLabel, prep] of Object.entries(LIST_FOCUS)) {
          await page.locator(ROWS).first().click();
          await prep(page);
          await press('Control+a');
          await expect(page.getByText(`${total} selected`), `Ctrl+A, ${focusLabel}`).toBeVisible();
          await page.locator(ROWS).first().click();
          await prep(page);
          await press('Delete');
          await expect(page.locator(ROWS), `Delete, ${focusLabel}`).toHaveCount(total - 1);
          await expect(page.getByText(/^Moved .* to Trash$/).first()).toBeVisible();
          await prep(page);
          await press('Control+z');
          await expect(page.locator(ROWS), `Ctrl+Z, ${focusLabel}`).toHaveCount(total);
        }
      } finally {
        await app.close();
      }
    });
  }

  test(`lists, ${mode}: in the search box the keys stay with the box`, async () => {
    const { app, page } = await launch();
    const press: Press = pressers(app, page)[mode];
    try {
      const total = await openList(page, 'sources');
      await page.locator(ROWS).first().click();
      await page.getByRole('searchbox').or(page.locator('input[type="search"]')).first().click();
      await typeAs(mode, app, page, 'zz');
      await press('Control+a');
      await press('Backspace');
      await press('Delete');
      expect(await page.locator(ROWS).count()).toBe(total);
      expect(await page.evaluate(() => (document.activeElement as HTMLInputElement).value)).toBe(
        '',
      );
      await press('Control+z');
      expect(await page.evaluate(() => (document.activeElement as HTMLInputElement).value)).toBe(
        'zz',
      );
    } finally {
      await app.close();
    }
  });
}

test('lists: the zine grid deletes the selected zine with the focus anywhere, and Ctrl+Z brings it back', async () => {
  const { app, page } = await launch();
  const press: Press = pressers(app, page).os;
  try {
    await openList(page, 'zines', true);
    const cards = page.locator('.zcard');
    await expect(cards.first()).toBeVisible();
    const total = await cards.count();
    await cards.first().click();
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await press('Delete');
    await expect(cards).toHaveCount(total - 1);
    await press('Control+z');
    await expect(cards).toHaveCount(total);
  } finally {
    await app.close();
  }
});

test('trash: Ctrl+A selects every row and Delete asks before deleting forever', async () => {
  const { app, page } = await launch();
  const press: Press = pressers(app, page).os;
  try {
    const total = await openList(page, 'texts');
    await page.locator(ROWS).first().click();
    await press('Delete');
    await expect(page.locator(ROWS)).toHaveCount(total - 1);
    await page.evaluate(() => (window.location.hash = '#/trash'));
    await page.waitForSelector(ROWS);
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await press('Control+a');
    await expect(page.getByText(/\d+ selected/)).toBeVisible();
    await press('Delete');
    await expect(page.getByRole('alertdialog').or(page.getByRole('dialog'))).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator(ROWS).first()).toBeVisible();
  } finally {
    await app.close();
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// Compose

async function openCompose(page: Page): Promise<string> {
  await page.evaluate(() => (window.location.hash = '#/texts'));
  await page.waitForTimeout(500);
  const ids = await page.evaluate(async () => {
    const j = async (u: string) => (await fetch(`speculate-api://engine${u}`)).json();
    const t = ((await j('/v2/texts')).texts as { id: string; title: string }[]).find((x) =>
      x.title.startsWith('Salt'),
    )!;
    const d = (await j(`/v2/texts/${t.id}`)).text as { variants: { id: string; name: string }[] };
    return { t: t.id, v: d.variants.find((x) => x.name === 'Rain pass')!.id };
  });
  await page.evaluate(
    ([t, v]) => (window.location.hash = `#/compose/${t}?variant=${v}`),
    [ids.t!, ids.v!],
  );
  await page.waitForSelector('[data-testid="compose-sheet"] .ProseMirror');
  await page.waitForTimeout(600);
  return ids.v!;
}
const variantText = (page: Page, id: string) =>
  page.evaluate(
    async (vid) =>
      (await (await fetch(`speculate-api://engine/v2/variants/${vid}`)).json()).variant
        .current_text as string,
    id,
  );
async function wordPoint(page: Page, word: string) {
  return page.evaluate((w) => {
    const walker = document.createTreeWalker(
      document.querySelector('.ProseMirror')!,
      NodeFilter.SHOW_TEXT,
    );
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = n as Text;
      const i = t.data.indexOf(w);
      if (i !== -1) {
        const r = document.createRange();
        r.setStart(t, i);
        r.setEnd(t, i + w.length);
        const b = r.getBoundingClientRect();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      }
    }
    throw new Error(`word not found: ${w}`);
  }, word);
}

const COMPOSE_FOCUS: Record<string, (page: Page) => Promise<void>> = {
  'the sheet': async () => undefined,
  'a toolbar button': async (page) => {
    await page
      .getByRole('button', { name: /^Zoom in/ })
      .first()
      .click();
  },
  'the page body': async (page) => {
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  },
  'the open Effects drawer': async (page) => {
    await page
      .getByRole('button', { name: /^Effects/ })
      .first()
      .click();
    await page.waitForTimeout(500);
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  },
};

for (const mode of MODES) {
  for (const [focusLabel, prep] of Object.entries(COMPOSE_FOCUS)) {
    test(`compose, ${mode}: undo and both redo chords after a swap, with the focus on ${focusLabel}`, async () => {
      test.setTimeout(90_000);
      const { app, page } = await launch();
      const press: Press = pressers(app, page)[mode];
      const marks = page.locator('.fx-mark');
      try {
        const variant = await openCompose(page);
        const original = await variantText(page, variant);
        const p = await wordPoint(page, 'salt');
        await page.mouse.click(p.x, p.y);
        await expect(marks.first()).toBeVisible();
        await expect.poll(() => variantText(page, variant)).not.toBe(original);
        const swapped = await variantText(page, variant);
        for (const redo of ['Control+y', 'Control+Shift+z']) {
          await prep(page);
          // the session refuses a key until the state that the toolbar shows has caught up with the last answer
          await page.waitForTimeout(600);
          await expect(page.getByRole('button', { name: /^Undo/ }).first()).toBeEnabled();
          await press('Control+z');
          await expect
            .poll(() => variantText(page, variant), {
              message: `Ctrl+Z, ${focusLabel}`,
              timeout: 5000,
            })
            .toBe(original);
          await page.waitForTimeout(600);
          await expect(page.getByRole('button', { name: /^Redo/ }).first()).toBeEnabled();
          await press(redo);
          await expect
            .poll(() => variantText(page, variant), {
              message: `${redo}, ${focusLabel}`,
              timeout: 5000,
            })
            .toBe(swapped);
        }
      } finally {
        await app.close();
      }
    });
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Every text box keeps the native editing keys, through the road a real key press takes (no double paste, no stolen undo)

for (const mode of MODES) {
  test(`text boxes, ${mode}: undo, redo, cut, copy, paste, select all and Backspace act once, on the box`, async () => {
    const { app, page } = await launch();
    const press: Press = pressers(app, page)[mode];
    try {
      await page.evaluate(() => (window.location.hash = '#/sources'));
      await page.waitForSelector('[data-testid="shell"]');
      await page.evaluate(() => {
        for (const tag of ['input', 'textarea']) {
          const el = document.createElement(tag);
          el.id = `probe-${tag}`;
          el.style.cssText = `position:fixed;top:${tag === 'input' ? 60 : 100}px;left:320px;z-index:99999;width:300px`;
          document.body.append(el);
        }
      });
      for (const id of ['probe-input', 'probe-textarea']) {
        const value = () =>
          page.evaluate((i) => (document.getElementById(i) as HTMLInputElement).value, id);
        await page.locator(`#${id}`).click();
        await typeAs(mode, app, page, 'hello world');
        expect(await value()).toBe('hello world');
        await press('Control+a');
        await press('Control+c');
        await press('End');
        await press('Control+v');
        expect(await value(), `${id}: Ctrl+A, Ctrl+C, End, Ctrl+V`).toBe('hello worldhello world');
        await press('Control+z');
        expect(await value(), `${id}: Ctrl+Z`).toBe('hello world');
        await press('Control+y');
        expect(await value(), `${id}: Ctrl+Y`).toBe('hello worldhello world');
        await press('Control+z');
        await press('Control+Shift+z');
        expect(await value(), `${id}: Ctrl+Shift+Z`).toBe('hello worldhello world');
        await press('Control+a');
        await press('Control+x');
        expect(await value(), `${id}: Ctrl+X`).toBe('');
        await press('Control+v');
        expect(await value(), `${id}: Ctrl+V after Ctrl+X`).toBe('hello worldhello world');
        await press('Backspace');
        expect(await value(), `${id}: Backspace`).toBe('hello worldhello worl');
      }
    } finally {
      await app.close();
    }
  });
}

test("the app menu's Edit entries use the screen in front before the focused field", async () => {
  const { app, page } = await launch();
  try {
    const total = await openList(page, 'texts');
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Select all/ }).click();
    await expect(page.getByText(`${total} selected`)).toBeVisible();
  } finally {
    await app.close();
  }
});
