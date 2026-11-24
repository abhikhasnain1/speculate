import { useEffect, useState } from 'react';
import { navigate, useRoute } from '../../app/router';
import type { HeaderFilterChip } from '../../ui';

/**
 * `#/<screen>?open=<id>` (search results, Welcome recents, "Open in Sources" links) selects one record so its
 * inspector opens. Selection lives inside LibraryView, so the row is clicked once it has rendered; when the row is
 * not rendered (a long, virtualised list) the list narrows to that record, with a removable chip saying so.
 * `focus` is accepted as an alias.
 */
export function useFocusParam(itemIds: readonly string[]): { focus: string; narrow: boolean } {
  const q = useRoute().query;
  const focus = q.get('open') ?? q.get('focus') ?? '';
  const present = focus !== '' && itemIds.includes(focus);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    setNarrow(false);
    if (!present) return undefined;
    let tries = 0;
    const timer = window.setInterval(() => {
      const el = document.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(focus)}"]`);
      tries += 1;
      if (el && el.getAttribute('aria-selected') !== 'true') el.click();
      if (el?.getAttribute('aria-selected') === 'true') window.clearInterval(timer);
      else if (tries > 8) {
        window.clearInterval(timer);
        setNarrow(true);
      }
    }, 60);
    return () => window.clearInterval(timer);
  }, [present, focus]);
  return { focus, narrow };
}

export function focusChip(
  active: boolean,
  label: string | undefined,
  basePath: string,
): HeaderFilterChip[] {
  if (!active) return [];
  return [
    {
      id: 'focus',
      label: `Showing ▸ ${label ?? 'one item'}`,
      active: true,
      onToggle: () => navigate(basePath),
    },
  ];
}

/** Moves the keyboard into the open details panel (Enter or double-click on a row that has nothing else to open). */
export function focusInspector(): void {
  window.requestAnimationFrame(() => {
    const panel = document.querySelector<HTMLElement>('.sp-lib__inspector');
    panel
      ?.querySelector<HTMLElement>('button:not([disabled]), input, textarea, [tabindex="0"]')
      ?.focus();
  });
}
