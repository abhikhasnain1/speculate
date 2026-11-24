// Reusable layout assertions for any page: no two visible boxes overlap, nothing leaves the viewport (outside a
// scroller), and the page itself never scrolls sideways. Shared by the all-routes sweep and by feature specs.
import type { Page } from '@playwright/test';

export interface LayoutOptions {
  /** CSS selector of the subtree to check. Default: the whole document. */
  root?: string;
  /** Selectors whose matches (and descendants) are ignored, e.g. canvases whose children overlap by design. */
  ignore?: string[];
}

/** The element kinds that must never overlap each other. */
const BOXES =
  'a[href],button,input:not([type=hidden]),select,textarea,[role="switch"],[role="slider"],[role="radio"],[role="checkbox"],[role="combobox"],[role="tab"],[role="menuitem"],h1,h2,h3,[data-layout-check]';

/** Returns a list of human-readable problems; an empty list means the layout is sound. */
export async function layoutProblems(page: Page, opts: LayoutOptions = {}): Promise<string[]> {
  return page.evaluate(
    ({ root, ignore, boxes }) => {
      const scope = (root ? document.querySelector(root) : document.body) ?? document.body;
      const vw = document.documentElement.clientWidth;
      const vh = document.documentElement.clientHeight;
      const ignored = (e: Element) => ignore.some((s) => e.closest(s));
      const label = (e: Element) => {
        const el = e as HTMLElement;
        const t = (el.getAttribute('aria-label') ?? el.textContent ?? '')
          .trim()
          .replace(/\s+/g, ' ');
        return `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}[${t.slice(0, 28)}]`;
      };
      const scroller = (e: Element): HTMLElement | null => {
        for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
          const cs = getComputedStyle(p);
          const ov = `${cs.overflowX} ${cs.overflowY}`;
          if (/(auto|scroll|hidden|clip)/.test(ov)) return p;
        }
        return null;
      };
      type Box = { left: number; top: number; right: number; bottom: number };
      /** The part of the element that is actually painted: its box clipped by every scrolling ancestor. */
      const painted = (e: Element): Box | null => {
        const r = e.getBoundingClientRect();
        const b: Box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        for (let p = scroller(e); p; p = scroller(p)) {
          const s = p.getBoundingClientRect();
          b.left = Math.max(b.left, s.left);
          b.top = Math.max(b.top, s.top);
          b.right = Math.min(b.right, s.right);
          b.bottom = Math.min(b.bottom, s.bottom);
        }
        return b.right - b.left > 0.5 && b.bottom - b.top > 0.5 ? b : null;
      };
      const visible = Array.from(scope.querySelectorAll<HTMLElement>(boxes)).filter((e) => {
        if (ignored(e)) return false;
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        if (r.width < 1 || r.height < 1) return false;
        if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0)
          return false;
        if (e.closest('[aria-hidden="true"],[inert],[hidden]')) return false;
        if (e.matches('input[type=checkbox],input[type=radio]') && Number(cs.opacity) < 0.05)
          return false;
        if (!painted(e)) return false;
        return true;
      });
      const out: string[] = [];
      // out of the viewport (only matters outside scrollers; inside one the scroller itself is checked)
      for (const e of visible) {
        const r = e.getBoundingClientRect();
        const inScroller = scroller(e) !== null;
        if (r.left < -0.5 || r.right > vw + 0.5)
          out.push(
            `outside viewport (x): ${label(e)} ${Math.round(r.left)}..${Math.round(r.right)} of ${vw}`,
          );
        else if (!inScroller && (r.top < -0.5 || r.bottom > vh + 0.5))
          out.push(
            `outside viewport (y): ${label(e)} ${Math.round(r.top)}..${Math.round(r.bottom)} of ${vh}`,
          );
      }
      // overlapping neighbours
      for (let i = 0; i < visible.length; i++) {
        for (let j = i + 1; j < visible.length; j++) {
          const a = visible[i]!;
          const b = visible[j]!;
          if (a.contains(b) || b.contains(a)) continue;
          if (a.closest('label') && a.closest('label') === b.closest('label')) continue;
          const ra = painted(a)!;
          const rb = painted(b)!;
          const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
          const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
          if (ox > 2 && oy > 2)
            out.push(`overlap: ${label(a)} and ${label(b)} (${Math.round(ox)}x${Math.round(oy)})`);
        }
      }
      const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      if (over > 1) out.push(`horizontal page overflow ${over}px`);
      return out;
    },
    { root: opts.root, ignore: opts.ignore ?? [], boxes: BOXES },
  );
}

/** Plan section 2.2 item 9: every visible control is at least 24 x 24 px. Returns the ones that are smaller. */
export async function smallTargets(page: Page, min = 24): Promise<string[]> {
  return page.evaluate((limit) => {
    const sel =
      'button,[role="button"],[role="radio"],[role="tab"],[role="switch"],[role="menuitem"],[role="checkbox"],input:not([type=hidden]):not([type=checkbox]):not([type=radio]),select';
    const out: string[] = [];
    for (const e of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
      const r = e.getBoundingClientRect();
      const cs = getComputedStyle(e);
      if (r.width < 1 || r.height < 1 || cs.visibility === 'hidden' || cs.display === 'none')
        continue;
      if (
        Number(cs.opacity) === 0 ||
        e.closest('[aria-hidden="true"],[inert],.moveable-control-box')
      )
        continue;
      if (r.width + 0.5 < limit || r.height + 0.5 < limit) {
        const name = (e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 28);
        out.push(
          `${e.tagName.toLowerCase()}[${name}] ${Math.round(r.width)}x${Math.round(r.height)}`,
        );
      }
    }
    return out;
  }, min);
}
