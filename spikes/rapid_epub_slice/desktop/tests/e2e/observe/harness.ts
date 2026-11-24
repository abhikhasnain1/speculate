import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** Chromium flags that give headless runs a software WebGL (SwiftShader through ANGLE). */
export const GL_ARGS = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
  '--enable-webgl',
];

export interface DevServer {
  url: string;
  stop(): void;
}

/** Starts the Vite dev server (the renderer in a plain browser). `mock` serves the MSW in-browser mock. */
export async function startDev(port: number, mock: boolean): Promise<DevServer> {
  const env = { ...process.env, ...(mock ? { VITE_SPECULATE_MOCK: '1' } : {}) };
  if (!mock) delete env.VITE_SPECULATE_MOCK;
  const child: ChildProcess = spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['vite', '--port', String(port), '--strictPort', '--host', '127.0.0.1'],
    { cwd: desktop, env, stdio: 'ignore', shell: process.platform === 'win32', windowsHide: true },
  );
  const url = `http://127.0.0.1:${port}`;
  const end = Date.now() + 60_000;
  for (;;) {
    try {
      const res = await fetch(`${url}/index.html`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > end) throw new Error('The Vite dev server did not start.');
    await new Promise((r) => setTimeout(r, 300));
  }
  return {
    url,
    stop() {
      if (process.platform === 'win32')
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else child.kill('SIGKILL');
    },
  };
}

export async function launch(): Promise<Browser> {
  return chromium.launch({ headless: true, args: GL_ARGS });
}

export async function open(
  browser: Browser,
  url: string,
  viewport = { width: 1920, height: 1080 },
  theme: 'light' | 'night' = 'light',
  scale = 1,
): Promise<{ page: Page; context: BrowserContext; errors: string[] }> {
  const context = await browser.newContext({
    viewport,
    colorScheme: theme === 'night' ? 'dark' : 'light',
    deviceScaleFactor: scale,
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text()))
      errors.push(m.text());
  });
  await page.addInitScript((t) => {
    try {
      const raw = localStorage.getItem('speculate.prefs.v1');
      const prefs = raw ? JSON.parse(raw) : {};
      localStorage.setItem(
        'speculate.prefs.v1',
        JSON.stringify({ ...prefs, theme: t, firstRun: false }),
      );
    } catch {
      /* storage may be unavailable */
    }
  }, theme);
  await page.goto(url);
  await page.waitForSelector('[data-testid="shell"]');
  await page.evaluate(() => document.fonts.ready);
  return { page, context, errors };
}

export async function useTheme(page: Page, theme: 'light' | 'night') {
  await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
}

/** True when every visible interactive or labelled box lies in the viewport and no two siblings overlap. */
export async function overlapReport(
  page: Page,
  rootSelector = '[data-testid="observe-screen"]',
): Promise<string[]> {
  return page.evaluate((sel) => {
    const root = document.querySelector(sel);
    if (!root) return ['no root'];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const problems: string[] = [];
    const items = Array.from(
      root.querySelectorAll<HTMLElement>(
        'button, input, textarea, select, [role="radio"], [role="combobox"], a[href], h1, h2, [data-testid="pills"], [data-testid="legend"], [data-testid="passage-card"], [data-testid="compare-cell"]',
      ),
    ).filter((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || cs.visibility === 'hidden' || cs.display === 'none')
        return false;
      // Anything inside a scroll container may be scrolled out of sight; only check what is currently on screen.
      return true;
    });
    const inScroller = (el: HTMLElement): HTMLElement | null => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const cs = getComputedStyle(p);
        const y = cs.overflowY === 'auto' || cs.overflowY === 'scroll';
        const x = cs.overflowX === 'auto' || cs.overflowX === 'scroll';
        if ((y && p.scrollHeight > p.clientHeight + 1) || (x && p.scrollWidth > p.clientWidth + 1))
          return p;
      }
      return null;
    };
    const visibleIn = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      const sc = inScroller(el);
      if (!sc) return true;
      const s = sc.getBoundingClientRect();
      return r.bottom > s.top && r.top < s.bottom && r.right > s.left && r.left < s.right;
    };
    // What a person sees of an element: its box cut off at the edge of the scroll container it sits in, so a nav item
    // half scrolled out of the sidebar does not count as lying on the button below the sidebar's scroll area.
    const clipped = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      const sc = inScroller(el);
      if (!sc) return r;
      const c = sc.getBoundingClientRect();
      return {
        left: Math.max(r.left, c.left),
        right: Math.min(r.right, c.right),
        top: Math.max(r.top, c.top),
        bottom: Math.min(r.bottom, c.bottom),
      };
    };
    const shown = items.filter(visibleIn);
    const label = (el: HTMLElement) =>
      `${el.tagName.toLowerCase()}[${el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 24) ?? ''}]`;
    for (const el of shown) {
      const r = el.getBoundingClientRect();
      if (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1) {
        const sc = inScroller(el);
        if (!sc)
          problems.push(
            `outside viewport: ${label(el)} (${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)})`,
          );
      }
    }
    for (let i = 0; i < shown.length; i++)
      for (let j = i + 1; j < shown.length; j++) {
        const a = shown[i]!;
        const b = shown[j]!;
        if (a.contains(b) || b.contains(a)) continue;
        const ra = clipped(a);
        const rb = clipped(b);
        const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (ox > 2 && oy > 2) problems.push(`overlap: ${label(a)} and ${label(b)}`);
      }
    const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    if (overflow > 0) problems.push(`horizontal page overflow ${overflow}px`);
    return problems;
  }, rootSelector);
}

/**
 * Whether the 3D map is running in this browser. The map loads after the page, so it waits for the canvas or for the
 * "needs WebGL" fallback to appear before deciding (an immediate `count()` once saw neither and skipped the test).
 */
export async function has3d(page: Page, timeout = 20_000): Promise<boolean> {
  const either = page.locator('[data-testid="map-3d"], [data-testid="webgl-fallback"]').first();
  try {
    await either.waitFor({ state: 'attached', timeout });
  } catch {
    return false;
  }
  return (await page.getByTestId('map-3d').count()) > 0;
}

/**
 * Picks one of the search types behind "More" (Like these, Distinctive passages, Outliers, Bridges). A narrow query bar
 * folds every search type into the "Query mode" menu and has no More button, so this uses whichever is on screen.
 */
export async function pickMoreMode(page: Page, name: string): Promise<void> {
  const more = page.getByTestId('more-modes');
  if (await more.count()) {
    await more.click();
    await page.getByRole('menuitem', { name }).click();
  } else {
    await page.getByRole('combobox', { name: 'Query mode' }).click();
    await page.getByRole('option', { name, exact: true }).click();
  }
}

/** Picks Text, Arithmetic, Axis or Both: the radio at a wide bar, the "Query mode" menu at a narrow one. */
export async function pickMainMode(page: Page, name: string): Promise<void> {
  const radio = page.getByRole('radio', { name, exact: true });
  if (await radio.count()) await radio.click();
  else {
    await page.getByRole('combobox', { name: 'Query mode' }).click();
    await page.getByRole('option', { name, exact: true }).click();
  }
}
