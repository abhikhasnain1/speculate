// Accessibility helpers shared by the hardening sweeps: axe with the app's standing config, and a walk that fails on
// any interactive control without an accessible name.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

export async function axeViolations(
  page: Page,
  include?: string,
  disableRules: string[] = [],
): Promise<string[]> {
  let b = new AxeBuilder({ page }).disableRules(disableRules);
  if (include) b = b.include(include);
  const r = await b.analyze();
  return r.violations.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.nodes
        .slice(0, 4)
        .map((n) => n.target.join(' '))
        .join('; ')}`,
  );
}

/** Every visible interactive control that has no accessible name (label, text, title or labelled-by). */
export async function unnamedControls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const sel =
      'a[href],button,input:not([type=hidden]),select,textarea,[role="button"],[role="switch"],[role="slider"],[role="radio"],[role="checkbox"],[role="combobox"],[role="tab"],[role="menuitem"],[role="link"],[contenteditable="true"]';
    const out: string[] = [];
    for (const e of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
      const r = e.getBoundingClientRect();
      const cs = getComputedStyle(e);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      if (e.closest('[aria-hidden="true"],[inert]')) continue;
      if (r.width < 1 && r.height < 1) continue;
      const labelled = e.getAttribute('aria-labelledby')
        ? (e.getAttribute('aria-labelledby') ?? '')
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent ?? '')
            .join('')
        : '';
      const lab = (e as HTMLInputElement).labels
        ? Array.from((e as HTMLInputElement).labels ?? [])
            .map((l) => l.textContent ?? '')
            .join('')
        : '';
      const name = (
        e.getAttribute('aria-label') ||
        labelled ||
        lab ||
        e.getAttribute('title') ||
        (e.tagName === 'INPUT' ? e.getAttribute('placeholder') : '') ||
        e.textContent ||
        e.querySelector('img[alt]')?.getAttribute('alt') ||
        ''
      ).trim();
      if (!name)
        out.push(
          `${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0]} ${e.outerHTML.slice(0, 90)}`,
        );
    }
    return out;
  });
}
