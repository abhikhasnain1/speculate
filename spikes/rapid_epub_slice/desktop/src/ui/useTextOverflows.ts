import { useLayoutEffect, useState } from 'react';
import type { RefObject } from 'react';

/** The line height of an element in px (its line-height, or 1.3 x the font size when that is "normal"). */
export function lineHeightOf(el: Element): number {
  const cs = getComputedStyle(el);
  const lh = parseFloat(cs.lineHeight);
  if (Number.isFinite(lh)) return lh;
  const fs = parseFloat(cs.fontSize);
  return Number.isFinite(fs) ? fs * 1.3 : 18;
}

/**
 * Whether a text block is worth clamping to `lines` lines behind a "Show more" button. It measures the real layout
 * (scrollHeight), so it is true only when more than `lines + slack` lines of text exist. With the default slack of one
 * line, a text that runs only one line past the clamp is shown whole: a button that reveals a single word on one more
 * line costs more than it saves. It measures the whole text, so the answer is the same clamped and open, and it
 * measures again when the block is resized (a resized card, a changed interface size) and when fonts finish loading.
 * `deps` are the other things that change the text (the text itself).
 *
 * When it is false, do not clamp the text (and show no button).
 */
export function useTextOverflows(
  ref: RefObject<HTMLElement | null>,
  lines: number,
  deps: readonly unknown[],
  slack = 1,
): boolean {
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const allowed = (lines + slack) * lineHeightOf(el);
      setOver(el.scrollHeight > allowed + 1);
    };
    measure();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(el);
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    fonts?.addEventListener?.('loadingdone', measure);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      fonts?.removeEventListener?.('loadingdone', measure);
      window.removeEventListener('resize', measure);
    };
  }, [ref, lines, slack, ...deps]);
  return over;
}
