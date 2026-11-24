// "Fit text": shrink the text of a frame that overflows until it fits, and say plainly when even the smallest readable
// size does not. The search is the one auto-fit uses (fit.ts); the measuring is injected so it can be tested, and the
// DOM measuring is the same one TextBox makes, so what is fitted here is what the page draws and prints.
import { fitSize } from '../fit';
import { ptToU, uToPt } from '../model';
import type { TextLike } from '../model';
import { relayoutFlow } from '../render/measure';

/** The smallest size Fit text goes down to, in points: below this a printed page is not comfortable to read. */
export const FIT_MIN_PT = 4;

/** The size a way out aims for before it goes smaller: below this, a page of passages is hard to read printed. */
export const READABLE_PT = 6;

export type FitTextPlan =
  | { ok: true; patch: Partial<TextLike>; sizePt: number; changed: boolean }
  | { ok: false; minPt: number };

/**
 * What to change so the text fits. A fixed frame gets a smaller size. An auto-fit frame already shrinks to its smallest
 * size, so Fit text lowers that smallest size instead. `fits(size)` tells whether the text fits at a size (in u).
 */
export function planFitText(
  f: Pick<TextLike, 'fit' | 'size' | 'min_size' | 'max_size'>,
  pageW: number,
  fits: (sizeU: number) => boolean,
): FitTextPlan {
  const floor = ptToU(FIT_MIN_PT, pageW);
  const top = f.fit === 'auto' ? (f.max_size ?? f.size) : f.size;
  if (top <= floor)
    return fits(top)
      ? { ok: true, patch: {}, sizePt: uToPt(top, pageW), changed: false }
      : { ok: false, minPt: FIT_MIN_PT };
  const found = fitSize({ min: floor, max: top, step: 0.02 }, fits);
  if (found.overflow) return { ok: false, minPt: FIT_MIN_PT };
  // the text already fits when the largest size that fits is the one it has (an out-of-date overflow mark)
  const changed = found.size < top - 1e-6;
  const size = changed ? Math.floor(found.size * 100) / 100 : top; // never round up past what fits
  return {
    ok: true,
    patch: changed ? (f.fit === 'auto' ? { min_size: size } : { size }) : {},
    sizePt: uToPt(size, pageW),
    changed,
  };
}

export type PassageLimitPlan =
  | { ok: true; count: number; patch: Partial<TextLike> & { limit: number }; sizePt: number }
  | { ok: false };

/**
 * The way out for a paragraph-group frame whose passages cannot fit at any size: show the first N of them. N is the most
 * passages that fit at a readable size (or, when not even one does, at the smallest size); they are then set as large as
 * they can be. `fitsWith(n, size)` tells whether the first n passages fit at a size (in u).
 */
export function planPassageLimit(
  f: Pick<TextLike, 'fit' | 'size' | 'min_size' | 'max_size'>,
  pageW: number,
  total: number,
  fitsWith: (n: number, sizeU: number) => boolean,
): PassageLimitPlan {
  if (total < 2) return { ok: false };
  const floor = ptToU(FIT_MIN_PT, pageW);
  const top = f.fit === 'auto' ? (f.max_size ?? f.size) : f.size;
  const mostAt = (u: number): number => {
    if (!fitsWith(1, u)) return 0;
    let lo = 1;
    let hi = total - 1; // showing every passage is what did not fit
    while (lo < hi) {
      const m = Math.ceil((lo + hi) / 2);
      if (fitsWith(m, u)) lo = m;
      else hi = m - 1;
    }
    return lo;
  };
  const readable = Math.max(floor, Math.min(top, ptToU(READABLE_PT, pageW)));
  let at = readable;
  let count = mostAt(at);
  if (count === 0 && at > floor) {
    at = floor;
    count = mostAt(at);
  }
  if (count === 0) return { ok: false };
  const best = fitSize({ min: at, max: Math.max(at, top), step: 0.02 }, (u) => fitsWith(count, u));
  const size = Math.max(at, Math.floor(best.size * 100) / 100); // never round up past what fits
  return {
    ok: true,
    count,
    patch: f.fit === 'auto' ? { limit: count, min_size: size } : { limit: count, size },
    sizePt: uToPt(size, pageW),
  };
}

/** Whether the frame's text fits at a size, measured on the page as drawn (the same test TextBox makes). */
function measureFrame(frameId: string, pageW: number): ((sizeU: number) => boolean) | null {
  const box = document.querySelector<HTMLElement>(
    `.studio-page [data-frame-id="${CSS.escape(frameId)}"] .zf-box`,
  );
  const flow = box?.querySelector<HTMLElement>('.zf-flow');
  if (!box || !flow) return null;
  const uMm = pageW / 100;
  const columns = getComputedStyle(flow).columnCount === '2';
  return (s) => {
    flow.style.fontSize = `${s * uMm}mm`;
    relayoutFlow(flow);
    if (columns) return flow.scrollWidth <= flow.clientWidth + 1;
    return flow.offsetHeight <= box.clientHeight + 0.5 && flow.scrollWidth <= box.clientWidth + 1;
  };
}

/** Measure and plan for a frame on the open page; null when it is not drawn (nothing to measure). */
export function fitTextOnPage(f: TextLike, pageW: number): FitTextPlan | null {
  const fits = measureFrame(f.id, pageW);
  if (!fits) return null;
  const flow = document.querySelector<HTMLElement>(
    `.studio-page [data-frame-id="${CSS.escape(f.id)}"] .zf-flow`,
  );
  const was = flow?.style.fontSize ?? '';
  try {
    return planFitText(f, pageW, fits);
  } finally {
    if (flow) {
      flow.style.fontSize = was; // the frame redraws itself at the new size
      relayoutFlow(flow);
    }
  }
}

/**
 * For a paragraph-group frame that does not fit at any size: how many of its passages to show, measured on the page as
 * drawn. Null when the frame is not drawn, or is not a group of passages.
 */
export function fitPassagesOnPage(f: TextLike, pageW: number): PassageLimitPlan | null {
  const fits = measureFrame(f.id, pageW);
  const flow = document.querySelector<HTMLElement>(
    `.studio-page [data-frame-id="${CSS.escape(f.id)}"] .zf-flow`,
  );
  if (!fits || !flow) return null;
  const passages = [...flow.querySelectorAll<HTMLElement>(':scope > .zf-passage')];
  if (!passages.length) return null;
  const was = flow.style.fontSize;
  try {
    return planPassageLimit(f, pageW, passages.length, (n, u) => {
      passages.forEach((p, i) => (p.style.display = i < n ? '' : 'none'));
      return fits(u);
    });
  } finally {
    passages.forEach((p) => (p.style.display = ''));
    flow.style.fontSize = was;
  }
}
