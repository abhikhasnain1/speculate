// Shell e2e: headless Chromium against the Vite dev server (the renderer is the same code Electron loads), with the
// MSW mock for the main flows and a real engine (fake embedder) behind the Vite proxy for the journey.
// No window is ever shown. The Electron-specific surface (engine banner, drop paths, zoom) is covered by unit tests
// against a fake `window.speculate`, and by tests/e2e/platform.spec.ts for the bridge itself.
import { chromium, expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { startFakeEngine } from '../../../scripts/engine-harness.mjs';
import { port, shotsDir } from '../../../scripts/test-env.mjs';

const desktop = process.cwd();
let SHOTS = '';
const PREFS_KEY = 'speculate.prefs.v1';

async function startVite(port: number, env: Record<string, string>): Promise<ChildProcess> {
  const vite = path.join(desktop, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = spawn(
    process.execPath,
    [vite, '--port', String(port), '--strictPort', '--host', '127.0.0.1'],
    {
      cwd: desktop,
      env: { ...process.env, ...env },
      stdio: 'ignore',
    },
  );
  const url = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(url)).ok) return child;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  child.kill();
  throw new Error('vite did not start');
}

function stop(child: ChildProcess | undefined): void {
  if (child && !child.killed) {
    if (process.platform === 'win32' && child.pid)
      spawn('taskkill', ['/pid', String(child.pid), '/t', '/f']);
    else child.kill();
  }
}

async function open(
  browser: Browser,
  base: string,
  hash: string,
  opts: { theme?: 'light' | 'night'; prefs?: Record<string, unknown>; w?: number; h?: number } = {},
): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: { width: opts.w ?? 1920, height: opts.h ?? 1080 },
    reducedMotion: 'reduce',
    colorScheme: 'light',
  });
  const page = await ctx.newPage();
  const prefs = { theme: opts.theme ?? 'light', ...(opts.prefs ?? {}) };
  await page.addInitScript(
    ([k, v]) => {
      if (!window.localStorage.getItem(k as string))
        window.localStorage.setItem(k as string, v as string);
    },
    [PREFS_KEY, JSON.stringify(prefs)],
  );
  await page.goto(`${base}#${hash}`);
  await page.waitForSelector('[data-testid="shell"]');
  return page;
}

/** No interactive element overlaps another, and nothing leaves the viewport horizontally. */
async function expectNoOverlap(page: Page, label: string): Promise<void> {
  const problems = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const sel =
      'a[href],button,input,select,textarea,[role="switch"],[role="slider"],[role="radio"]';
    const els = Array.from(document.querySelectorAll<HTMLElement>(sel)).filter((e) => {
      const r = e.getBoundingClientRect();
      const cs = getComputedStyle(e);
      return (
        r.width > 0 &&
        r.height > 0 &&
        cs.visibility !== 'hidden' &&
        !e.closest('[aria-hidden="true"]')
      );
    });
    const out: string[] = [];
    const name = (e: HTMLElement) =>
      `${e.tagName.toLowerCase()}[${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 24)}]`;
    for (const e of els) {
      const r = e.getBoundingClientRect();
      if (r.left < -0.5 || r.right > vw + 0.5)
        out.push(`${name(e)} leaves the viewport (${r.left}, ${r.right})`);
    }
    for (let i = 0; i < els.length; i++) {
      for (let j = i + 1; j < els.length; j++) {
        const a = els[i]!;
        const b = els[j]!;
        if (a.contains(b) || b.contains(a)) continue;
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (w > 1 && h > 1) out.push(`${name(a)} overlaps ${name(b)}`);
      }
    }
    return out;
  });
  expect(problems, label).toEqual([]);
}

async function expectNoAxe(page: Page): Promise<void> {
  const r = await new AxeBuilder({ page }).analyze();
  expect(
    r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join('; ')}`),
  ).toEqual([]);
}

let browser: Browser;
let mockServer: ChildProcess | undefined;
const MOCK = `http://127.0.0.1:${port('shellMock')}/`;

test.beforeAll(async () => {
  SHOTS = shotsDir('shell');
  mockServer = await startVite(port('shellMock'), { VITE_SPECULATE_MOCK: '1' });
  browser = await chromium.launch({ headless: true });
});
test.afterAll(async () => {
  await browser?.close();
  stop(mockServer);
});

for (const theme of ['light', 'night'] as const) {
  test(`${theme}: first-run welcome, returning welcome and settings (screenshots, axe)`, async () => {
    test.setTimeout(120_000);
    let page = await open(browser, MOCK, '/', { theme });
    await expect(page.getByTestId('welcome-first-run')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Speculate', level: 1 })).toBeVisible();
    await expectNoAxe(page);
    await page.screenshot({ path: path.join(SHOTS, `welcome-first-run-${theme}.png`) });
    await page.context().close();

    page = await open(browser, MOCK, '/', { theme, prefs: { firstRun: false, lastRoute: null } });
    await expect(page.getByTestId('welcome-returning')).toBeVisible();
    await page.getByRole('heading', { name: 'Welcome back' }).waitFor();
    await expectNoAxe(page);
    await page.screenshot({ path: path.join(SHOTS, `welcome-returning-${theme}.png`) });
    await page.context().close();

    page = await open(browser, MOCK, '/settings', { theme });
    await expect(page.getByTestId('screen-settings')).toBeVisible();
    await expectNoAxe(page);
    await page.screenshot({ path: path.join(SHOTS, `settings-appearance-${theme}.png`) });
    await page.getByRole('button', { name: 'Sound', exact: true }).click();
    await page.screenshot({ path: path.join(SHOTS, `settings-sound-${theme}.png`) });
    await page.getByRole('button', { name: 'Models' }).click();
    await expect(page.getByText('Ollama is running')).toBeVisible();
    await expectNoAxe(page);
    await page.screenshot({ path: path.join(SHOTS, `settings-models-${theme}.png`) });
    await page.getByRole('button', { name: 'Data' }).click();
    await page.screenshot({ path: path.join(SHOTS, `settings-data-${theme}.png`) });
    await page.getByRole('button', { name: 'Shortcuts' }).click();
    await page.screenshot({ path: path.join(SHOTS, `settings-shortcuts-${theme}.png`) });
    await page.getByRole('button', { name: 'About' }).click();
    await page.screenshot({ path: path.join(SHOTS, `settings-about-${theme}.png`) });
    await page.context().close();
  });

  test(`${theme}: palette, search page, shortcut sheet, jobs and collapsed rail (screenshots, axe)`, async () => {
    test.setTimeout(120_000);
    const page = await open(browser, MOCK, '/zines', { theme });
    await page.keyboard.press('Control+k');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Go to Sources')).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS, `palette-${theme}.png`) });
    await dialog.getByRole('combobox').fill('salt');
    await expect(dialog.getByText(/See all results/)).toBeVisible();
    await expect(dialog.getByText('Salt Atlas')).toBeVisible();
    await expectNoAxe(page);
    await page.screenshot({ path: path.join(SHOTS, `palette-search-${theme}.png`) });
    await dialog.getByText(/See all results/).click();
    await expect(page.getByTestId('screen-search')).toBeVisible();
    await expect(page.getByText('Salt Atlas').first()).toBeVisible();
    await expectNoAxe(page);
    await page.screenshot({ path: path.join(SHOTS, `search-page-${theme}.png`) });

    await page.keyboard.press('?');
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS, `shortcuts-${theme}.png`) });
    // a click outside leaves a dialog open; Escape closes it
    await page.mouse.click(8, 600);
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeHidden();

    await page.getByTestId('rail-jobs').click();
    await expect(page.getByRole('dialog', { name: 'Jobs' })).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS, `jobs-${theme}.png`) });
    // Jobs holds no work to lose, so Escape closes it (F29, 5.6); a click outside does not.
    await page.mouse.click(700, 500);
    await expect(page.getByRole('dialog', { name: 'Jobs' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Jobs' })).toBeHidden();

    await page.keyboard.press('Control+\\');
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCSS('width', '64px');
    await page.screenshot({ path: path.join(SHOTS, `rail-collapsed-${theme}.png`) });
    await page.reload();
    await page.waitForSelector('[data-testid="shell"]');
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCSS('width', '64px');
    await page.context().close();
  });
}

test('theme switching in Settings applies immediately and survives a reload', async () => {
  const page = await open(browser, MOCK, '/settings', { theme: 'light' });
  await page.getByRole('radio', { name: 'Night' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'night');
  await page.reload();
  await page.waitForSelector('[data-testid="shell"]');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'night');
  await page.getByRole('radio', { name: 'System' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme-pref', 'system');
  await page.context().close();
});

test('returning users go straight to the last route; the wordmark opens Welcome', async () => {
  // A user who has finished the intro (importing or skipping it); until then Welcome stays the front door.
  const page = await open(browser, MOCK, '/zines', { prefs: { firstRun: false } });
  await page.goto(`${MOCK}#/observe`);
  await page.evaluate(() => (window.location.hash = '#/'));
  await page.reload();
  await expect(page).toHaveURL(/#\/observe$/);
  await page.getByTestId('rail-wordmark').click();
  await expect(page.getByTestId('welcome-returning')).toBeVisible();
  await page.context().close();
});

test('the Projects page sets the active project and persists it; there is no switcher in the sidebar', async () => {
  const page = await open(browser, MOCK, '/projects');
  await expect(page.getByRole('button', { name: /^Project / })).toHaveCount(0);
  await expect(page.getByTestId('screen-projects')).toBeVisible();
  await page.getByRole('gridcell').first().click();
  await page
    .getByTestId('inspector-project')
    .getByRole('button', { name: 'Set as active project' })
    .click();
  await expect(page.getByTestId('active-project')).toBeVisible();
  const name = (await page.getByTestId('active-project').locator('strong').textContent()) ?? '';
  await page.reload();
  await page.waitForSelector('[data-testid="shell"]');
  await expect(page.getByTestId('active-project')).toContainText(name);
  await page
    .getByTestId('active-project')
    .getByRole('button', { name: 'Show whole library' })
    .click();
  await expect(page.getByTestId('active-project')).toHaveCount(0);
  await page.context().close();
});

test('the collapsed sidebar is one aligned column of icons: no text, no brand, no horizontal scrollbar', async () => {
  for (const [w, h, zoom] of [
    [960, 720, 1],
    [1440, 900, 1],
    [960, 720, 1.25],
  ] as const) {
    const page = await open(browser, MOCK, '/sources', { w, h, prefs: { railCollapsed: true } });
    if (zoom !== 1)
      await page.evaluate((z) => (document.documentElement.style.zoom = String(z)), zoom);
    const rail = page.getByRole('navigation', { name: 'Main' });
    await expect(rail).toHaveCSS('width', '64px');
    const m = await page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label="Main"]') as HTMLElement;
      const scrollers = Array.from(nav.querySelectorAll<HTMLElement>('*')).concat(nav);
      const horizontal = scrollers
        .filter((e) => e.scrollWidth > e.clientWidth + 1)
        .map((e) => e.className);
      const items = Array.from(
        nav.querySelectorAll<HTMLElement>('.sp-rail__item, .sp-rail__toggle'),
      ).map((e) => {
        const r = e.getBoundingClientRect();
        return {
          cx: Math.round((r.left + r.width / 2) * 10) / 10,
          w: Math.round(r.width),
          h: Math.round(r.height),
          top: r.top,
          bottom: r.bottom,
        };
      });
      return { horizontal, items, text: nav.innerText.trim(), nav: nav.getBoundingClientRect() };
    });
    const label = `${w}x${h} z${zoom}`;
    expect(m.horizontal, label).toEqual([]);
    expect(m.text, label).toBe('');
    expect(new Set(m.items.map((i) => i.cx)).size, label).toBe(1);
    expect(new Set(m.items.map((i) => `${i.w}x${i.h}`)).size, label).toBe(1);
    expect(m.items.length, label).toBeGreaterThan(8);
    // the title bar is still there with its search trigger and the Menu button
    await expect(page.getByTestId('titlebar-search')).toBeVisible();
    await expect(page.getByTestId('app-menu')).toBeVisible();
    await page.context().close();
  }
});

test('the Menu button opens a vertical menu in the browser, and its commands run', async () => {
  const page = await open(browser, MOCK, '/sources', { w: 960, h: 720 });
  const menuButton = page.getByRole('button', { name: 'Menu' });
  const bar = (await page.getByTestId('titlebar').boundingBox())!;
  const btn = (await menuButton.boundingBox())!;
  expect(Math.abs(btn.height - bar.height)).toBeLessThanOrEqual(1.5); // the bar's 1px border
  expect(btn.x + btn.width).toBeGreaterThan(bar.x + bar.width - 4);
  await menuButton.click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  const items = await menu
    .getByRole('menuitem')
    .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
  expect(new Set(items).size).toBe(1); // one column
  await page.keyboard.press('Escape'); // menus keep Escape
  await expect(menu).toBeHidden();
  await menuButton.click();
  await menu.getByRole('menuitem', { name: /Keyboard shortcuts/ }).click();
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await page.context().close();
});

/** Pairs of scrolling regions where one sits inside the other: "scrollbars inside scrollbars". */
async function nestedScrollers(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const name = (e: Element) => `${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0]}`;
    const scrolling = Array.from(document.querySelectorAll<HTMLElement>('*')).filter((e) => {
      const cs = getComputedStyle(e);
      return (
        ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') &&
          e.scrollHeight > e.clientHeight + 1) ||
        ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') &&
          e.scrollWidth > e.clientWidth + 1)
      );
    });
    const out: string[] = [];
    for (const a of scrolling)
      for (const d of scrolling) if (a !== d && a.contains(d)) out.push(`${name(a)} > ${name(d)}`);
    return out;
  });
}

test('one scroll region at a time: library screens, Settings sections and the shared dialogs and sheets', async () => {
  test.setTimeout(120_000);
  const hashes = [
    '/projects',
    '/sources',
    '/collections',
    '/databases',
    '/texts',
    '/groups',
    '/trash',
    '/settings?section=shortcuts',
    '/settings?section=data',
    '/settings?section=licences',
    '/settings?section=about',
  ];
  for (const hash of hashes) {
    const page = await open(browser, MOCK, hash, { w: 960, h: 520 });
    await page.waitForTimeout(400);
    expect(await nestedScrollers(page), hash).toEqual([]);
    await page.context().close();
  }
  const page = await open(browser, MOCK, '/projects', { w: 960, h: 520 });
  await page.keyboard.press('?');
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(dialog).toBeVisible();
  expect(await nestedScrollers(page)).toEqual([]);
  // the header and the Close button stay put while the body scrolls (measured once the open animation has finished)
  await dialog.evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
  const head = (await dialog.locator('.sp-dialog__head').boundingBox())!;
  await dialog.locator('.sp-dialog__body').evaluate((e) => (e.scrollTop = 400));
  expect(Math.round((await dialog.locator('.sp-dialog__head').boundingBox())!.y)).toBe(
    Math.round(head.y),
  );
  expect(await dialog.evaluate((e) => getComputedStyle(e).overflowY)).toBe('hidden');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.getByTestId('rail-jobs').click();
  await expect(page.getByRole('dialog', { name: 'Jobs' })).toBeVisible();
  expect(await nestedScrollers(page)).toEqual([]);
  await page.context().close();
});

test('a click on the empty space of a list deselects without Escape', async () => {
  const page = await open(browser, MOCK, '/projects', { w: 1440, h: 900 });
  const cell = page.getByRole('gridcell').first();
  await cell.click();
  await expect(cell).toHaveAttribute('aria-selected', 'true');
  await page.mouse.click(700, 700);
  await expect(cell).toHaveAttribute('aria-selected', 'false');
  await page.context().close();
});

test('the search field and the cards share the same left and right edges', async () => {
  for (const view of ['grid', 'list'] as const) {
    const page = await open(browser, MOCK, '/projects', { w: 1440, h: 900 });
    await page.getByRole('radio', { name: view === 'grid' ? 'Grid' : 'List' }).click();
    await expect(page.locator(`.sp-lib__grid--${view}`)).toBeVisible();
    await page.waitForTimeout(300);
    const search = (await page.locator('.sp-pageheader__search').boundingBox())!;
    // grid: the card itself; list: the row's content (the row's highlight runs edge to edge)
    const first = (await (
      view === 'grid' ? page.getByRole('gridcell').first() : page.locator('.sp-row__lead').first()
    ).boundingBox())!;
    expect(Math.abs(first.x - search.x), view).toBeLessThanOrEqual(1);
    await page.context().close();
  }
});

test('no overlap or overflow at 1180x760, 1920x1080 and 2560x1440', async () => {
  test.setTimeout(120_000);
  for (const [w, h] of [
    [1180, 760],
    [1920, 1080],
    [2560, 1440],
  ] as const) {
    for (const hash of ['/', '/settings', '/search?q=salt']) {
      for (const prefs of [{}, { railCollapsed: true }, { firstRun: false }]) {
        const page = await open(browser, MOCK, hash, { w, h, prefs });
        await page.waitForTimeout(300);
        await expectNoOverlap(page, `${hash} ${w}x${h} ${JSON.stringify(prefs)}`);
        await page.context().close();
      }
    }
  }
});

test('toasts stack at the top centre of the content: clear of the sidebar, in a narrow window too', async () => {
  for (const [w, h] of [
    [1440, 900],
    [1100, 720],
  ] as const) {
    const page = await open(browser, MOCK, '/sources', { w, h });
    await expect(page.getByTestId('screen-sources')).toBeVisible();
    await page.evaluate(async () => {
      // A variable path: the page (Vite) resolves it, TypeScript does not try to.
      const url = '/src/ui/Toast.tsx';
      const m = await import(/* @vite-ignore */ url);
      m.toast({ title: 'First toast', durationMs: 60000 });
      m.toast({ title: 'Second toast', onUndo: () => undefined, durationMs: 60000 });
    });
    const toast = page.locator('.sp-toast').first();
    await expect(toast).toBeVisible();
    const rail = (await page.getByRole('navigation', { name: 'Main' }).boundingBox())!;
    const box = (await toast.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(rail.x + rail.width);
    expect(box.y).toBeLessThan(80);
    expect(box.x + box.width).toBeLessThanOrEqual(w);
    await page.context().close();
  }
});

test('a narrow window still opens the sidebar: the toggle shows it over the page', async () => {
  const page = await open(browser, MOCK, '/sources', { w: 880, h: 720 });
  const rail = page.getByRole('navigation', { name: 'Main' });
  await expect(rail).toHaveCSS('width', '64px');
  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  await expect(rail).toHaveCSS('width', '220px');
  await expect(page.getByTestId('rail-scrim')).toBeVisible();
  await page.getByTestId('rail-texts').click();
  await expect(page.getByTestId('screen-texts')).toBeVisible();
  await expect(rail).toHaveCSS('width', '64px');
  await page.context().close();
});

test('real engine journey: Settings shows the engine models and Search finds a text over the proxy', async () => {
  test.setTimeout(240_000);
  const engine = await startFakeEngine({ port: port('engine') });
  const server = await startVite(port('shellReal'), {});
  try {
    const page = await open(browser, `http://127.0.0.1:${port('shellReal')}/`, '/settings');
    await page.getByRole('button', { name: 'Models' }).click();
    await expect(page.getByText('fake-embed')).toBeVisible({ timeout: 30_000 });
    const created = await page.evaluate(async () => {
      const r = await fetch('/v2/texts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: 'Lantern journey',
          text: 'The harbour lantern watched the orchard.',
        }),
      });
      return r.status;
    });
    expect(created).toBe(201);
    await page.goto(`http://127.0.0.1:${port('shellReal')}/#/search?q=Lantern`);
    await expect(page.getByText('Lantern journey').first()).toBeVisible({ timeout: 30_000 });
    await page.context().close();
  } finally {
    stop(server);
    engine.stop();
  }
});
