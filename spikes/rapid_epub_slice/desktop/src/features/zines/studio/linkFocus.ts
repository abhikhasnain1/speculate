// Selecting a composition or its Context frame shows the link on screen: both frames get a dashed outline, every
// numbered entry they share is lit, and pointing at one number lights the same number in the other frame. Only
// attributes on the live DOM are touched (never the document, never print), and they are put back when the selection moves.
import { useEffect } from 'react';
import type { RefObject } from 'react';
import { linkedWith } from '../contextLinks';
import { useDoc } from '../store';
import './stage.css';

const FRAME = (id: string) => `[data-frame-id="${CSS.escape(id)}"]`;
const ENTRY = '[data-mark-index], [data-ctx-n]';

/** The citation numbers an element stands for: a mark in the composition, a row or passage in the context. */
export function numbersOf(el: Element): number[] {
  const mark = el.getAttribute('data-mark-index');
  if (mark !== null) return [Number(mark) + 1];
  return (el.getAttribute('data-ctx-n') ?? '')
    .split(' ')
    .filter(Boolean)
    .map(Number)
    .filter(Number.isFinite);
}

export function useLinkFocus(worldRef: RefObject<HTMLElement | null>) {
  const selection = useDoc((s) => s.selection);
  const pages = useDoc((s) => s.pages);
  const pageIndex = useDoc((s) => s.pageIndex);
  useEffect(() => {
    const world = worldRef.current;
    if (!world) return;
    const only =
      selection.length === 1
        ? pages[pageIndex]?.frames.find((f) => f.id === selection[0])
        : undefined;
    const linked = only ? linkedWith(pages, only) : [];
    const clear = () => {
      world.querySelectorAll('[data-link], [data-linked], [data-link-hot]').forEach((el) => {
        el.removeAttribute('data-link');
        el.removeAttribute('data-link-label');
        el.removeAttribute('data-linked');
        el.removeAttribute('data-link-hot');
      });
    };
    if (!only || !linked.length) {
      clear();
      return;
    }
    const ids = [only.id, ...linked.map((f) => f.id)];
    const apply = () => {
      clear();
      ids.forEach((id, i) => {
        const el = world.querySelector<HTMLElement>(FRAME(id));
        if (!el) return;
        el.setAttribute('data-link', i === 0 ? 'primary' : 'linked');
        if (i > 0) {
          const f = linked[i - 1]!;
          el.setAttribute('data-link-label', f.type === 'composition' ? 'Composition' : 'Context');
        }
        el.querySelectorAll(ENTRY).forEach((e) => e.setAttribute('data-linked', 'true'));
      });
    };
    apply();
    let raf = 0;
    const soon = () => {
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          mo.disconnect();
          apply();
          mo.observe(world, { childList: true, subtree: true });
        });
    };
    const mo = new MutationObserver(soon);
    mo.observe(world, { childList: true, subtree: true });
    // pointing at a number lights it in both frames
    const over = (e: Event) => {
      const t = (e.target as Element | null)?.closest?.(ENTRY);
      world.querySelectorAll('[data-link-hot]').forEach((x) => x.removeAttribute('data-link-hot'));
      if (!t || !t.closest('[data-link]')) return;
      const nums = new Set(numbersOf(t));
      for (const id of ids)
        world
          .querySelector(FRAME(id))
          ?.querySelectorAll(ENTRY)
          .forEach((x) => {
            if (numbersOf(x).some((n) => nums.has(n))) x.setAttribute('data-link-hot', 'true');
          });
    };
    world.addEventListener('pointerover', over);
    world.addEventListener('pointerleave', over);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      mo.disconnect();
      world.removeEventListener('pointerover', over);
      world.removeEventListener('pointerleave', over);
      clear();
    };
  }, [selection, pages, pageIndex, worldRef]);
}
