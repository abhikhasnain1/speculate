// Margin citation numbers of changed words on the same line would print on top of each other. After layout this folds
// the numbers of each line into one label on the first of them: "1–3" for a run, "1, 4" otherwise. The others are
// hidden (data-merge="hide"), the leader prints data-range (data-merge="lead"); see effects.css. Only attributes change,
// never the text, so React and ProseMirror keep owning the DOM.
import { useEffect, useLayoutEffect } from 'react';
import type { RefObject } from 'react';

/** "1–3" for runs of consecutive numbers, comma separated otherwise: [1,2,3,5] -> "1–3, 5". */
export function citationRange(numbers: readonly number[]): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++;
    parts.push(
      j - i >= 1 ? `${sorted[i]}${j - i >= 2 ? '–' : ', '}${sorted[j]}` : String(sorted[i]),
    );
    i = j + 1;
  }
  return parts.join(', ');
}

/** Fold the margin labels of each line in `root`. Safe to run repeatedly. */
export function layoutCitationMargins(root: HTMLElement): void {
  const labels = Array.from(root.querySelectorAll<HTMLElement>('.fx-margin'));
  for (const l of labels) {
    l.removeAttribute('data-merge');
    l.removeAttribute('data-range');
    l.removeAttribute('data-long');
  }
  if (labels.length < 2) return;
  const rows: { top: number; items: HTMLElement[] }[] = [];
  for (const l of labels) {
    const top = l.getBoundingClientRect().top;
    const row = rows.find((r) => Math.abs(r.top - top) < 4);
    if (row) row.items.push(l);
    else rows.push({ top, items: [l] });
  }
  for (const row of rows) {
    if (row.items.length < 2) continue;
    const nums = row.items
      .map((l) => Number.parseInt(l.textContent ?? '', 10))
      .filter(Number.isFinite);
    const range = citationRange(nums);
    const [lead, ...rest] = row.items;
    lead!.setAttribute('data-merge', 'lead');
    lead!.setAttribute('data-range', range);
    if (range.length > 5) lead!.setAttribute('data-long', '');
    for (const l of rest) l.setAttribute('data-merge', 'hide');
  }
}

/**
 * Keep a container's margin numbers apart: runs after every render that lists `deps`, when the container resizes, when
 * its marks are redrawn (the editor re-decorates) and when the fonts arrive.
 */
export function useCitationMargins(
  ref: RefObject<HTMLElement | null>,
  enabled: boolean,
  deps: readonly unknown[],
): void {
  useLayoutEffect(() => {
    if (enabled && ref.current) layoutCitationMargins(ref.current);
  }, [enabled, ref, ...deps]);
  useEffect(() => {
    const root = ref.current;
    if (!enabled || !root) return;
    let frame = 0;
    const run = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => layoutCitationMargins(root));
    };
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(run);
    ro?.observe(root);
    const mo = new MutationObserver(run);
    mo.observe(root, { childList: true, subtree: true, characterData: true });
    void document.fonts?.ready.then(run);
    return () => {
      cancelAnimationFrame(frame);
      ro?.disconnect();
      mo.disconnect();
    };
  }, [enabled, ref]);
}
