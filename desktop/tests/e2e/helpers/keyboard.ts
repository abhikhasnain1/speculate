// Keyboard-only driving: nothing here moves the pointer. `tabTo` presses Tab until the focused control's accessible
// name matches, so every step also proves the control is reachable and named.
import { expect, type Page } from '@playwright/test';

/** The accessible name (aria-label, label, title, then text) of the focused element, with its role. */
export async function focused(page: Page): Promise<string> {
  return page.evaluate(() => {
    const e = document.activeElement as HTMLElement | null;
    if (!e || e === document.body) return '';
    const labelled = (e.getAttribute('aria-labelledby') ?? '')
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ');
    const lab = Array.from((e as HTMLInputElement).labels ?? [])
      .map((l) => l.textContent ?? '')
      .join(' ');
    const name =
      e.getAttribute('aria-label') ||
      labelled ||
      lab ||
      e.getAttribute('title') ||
      e.textContent ||
      e.getAttribute('placeholder') ||
      '';
    const role = e.getAttribute('role') ?? e.tagName.toLowerCase();
    return `${role}|${name.trim().replace(/\s+/g, ' ')}`;
  });
}

const test = (label: string, m: string | RegExp, role?: string) => {
  const [r, ...rest] = label.split('|');
  const name = rest.join('|');
  if (role && r !== role) return false;
  return typeof m === 'string' ? name === m : m.test(name);
};

/** Tab (or Shift+Tab) until the focused control is named `name`. Fails with the trail of what it passed. */
export async function tabTo(
  page: Page,
  name: string | RegExp,
  opts: { max?: number; back?: boolean; role?: string } = {},
): Promise<void> {
  const trail: string[] = [];
  for (let i = 0; i < (opts.max ?? 120); i++) {
    const now = await focused(page);
    if (test(now, name, opts.role)) return;
    trail.push(now.split('|')[1] ?? '');
    await page.keyboard.press(opts.back ? 'Shift+Tab' : 'Tab');
    await page.waitForTimeout(15);
  }
  expect.soft(false, `never focused "${String(name)}"; passed: ${trail.join(' > ')}`).toBe(true);
  throw new Error(`never focused "${String(name)}"; passed: ${trail.join(' > ')}`);
}

/** Tab to a control and press Enter on it. */
export async function activate(
  page: Page,
  name: string | RegExp,
  opts: { max?: number; key?: string; role?: string } = {},
): Promise<void> {
  await tabTo(page, name, opts);
  await page.keyboard.press(opts.key ?? 'Enter');
}

/** Moves focus to the start of the page, so a following `tabTo` begins at the top of the document. */
export async function focusTop(page: Page): Promise<void> {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.getSelection()?.removeAllRanges();
  });
}

/** With focus inside a list or grid, press an arrow key until the focused row is named `name`. */
export async function arrowTo(
  page: Page,
  name: string | RegExp,
  opts: { key?: string; max?: number } = {},
): Promise<void> {
  const trail: string[] = [];
  for (let i = 0; i < (opts.max ?? 60); i++) {
    const now = await focused(page);
    if (test(now, name)) return;
    trail.push(now.split('|')[1]?.slice(0, 30) ?? '');
    await page.keyboard.press(opts.key ?? 'ArrowDown');
    await page.waitForTimeout(40);
  }
  throw new Error(
    `arrow keys never reached "${String(name)}"; passed: ${trail.slice(0, 20).join(' > ')}`,
  );
}
