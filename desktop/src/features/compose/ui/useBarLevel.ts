import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useElementWidth } from './useElementWidth';

/**
 * How much the Compose bar can show: 3 = every label, 2 = labels but "Steer by theme" as an icon, 1 = icons at the
 * normal size, 0 = small icons. The width sets the most it may try; a measurement then steps down while the bar
 * still wraps or overflows (a long group name, the Effects drawer), so it always stays on one row.
 */
export function barLevelForWidth(width: number): number {
  if (width <= 0) return 3;
  if (width >= 1400) return 3;
  if (width >= 1200) return 2;
  if (width >= 900) return 1;
  return 0;
}

/** True when the bar's items no longer sit on one row, or run past its edge. */
export function barWraps(el: HTMLElement): boolean {
  if (el.scrollWidth > el.clientWidth + 1) return true;
  const rects = Array.from(el.children)
    .map((c) => c.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0);
  if (rects.length < 2) return false;
  // one row: every item's middle lies within the first item's height
  const first = rects[0]!;
  return rects.some((r) => {
    const mid = (r.top + r.bottom) / 2;
    return mid < first.top || mid > first.bottom;
  });
}

/** Room past the width where a level did not fit before it is tried again (no flicker while a window is dragged). */
const RETRY = 24;

export function useBarLevel(
  contentKey: string,
): [(el: HTMLElement | null) => void, number, number] {
  const [widthRef, width] = useElementWidth();
  const el = useRef<HTMLElement | null>(null);
  const ref = useCallback(
    (node: HTMLElement | null) => {
      el.current = node;
      widthRef(node);
    },
    [widthRef],
  );
  // The most the bar showed without wrapping, and the width where the next level up did not fit.
  const [cap, setCap] = useState<{ level: number; width: number; key: string } | null>(null);
  const byWidth = barLevelForWidth(width);
  const capped = cap && cap.key === contentKey && width <= cap.width + RETRY;
  const level = capped ? Math.min(byWidth, cap.level) : byWidth;
  useLayoutEffect(() => {
    const node = el.current;
    if (!node || width <= 0 || level <= 0) return;
    if (barWraps(node)) setCap({ level: level - 1, width, key: contentKey });
  }, [width, level, contentKey]);
  return [ref, width, level];
}
