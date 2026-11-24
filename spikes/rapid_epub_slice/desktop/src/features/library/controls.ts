import { useStoredState } from './common';
import { useSessionState } from '../../lib/sessionState';

export { useSessionState };

/** Search, sort and view state shared by every library screen. The view (list or grid) is remembered per screen. */
export function useListControls(
  screen: string,
  sortDefault: string,
  dirDefault: 'asc' | 'desc' = 'asc',
  viewDefault: 'list' | 'grid' = 'list',
) {
  const [q, setQ] = useSessionState(`${screen}.q`, '');
  const [sort, setSort] = useSessionState(`${screen}.sort`, sortDefault);
  const [dir, setDir] = useSessionState<'asc' | 'desc'>(`${screen}.dir`, dirDefault);
  const [view, setView] = useStoredState<'list' | 'grid'>(`speculate.${screen}.view`, viewDefault);
  // Whether the details panel is collapsed is remembered per screen.
  const [panel, setPanel] = useStoredState<'open' | 'closed'>(
    `speculate.${screen}.inspector`,
    'open',
  );
  return {
    q,
    setQ,
    sort,
    dir,
    view,
    setView,
    collapsed: panel === 'closed',
    setCollapsed: (c: boolean) => setPanel(c ? 'closed' : 'open'),
    setSort: (s: string, d: 'asc' | 'desc') => (setSort(s), setDir(d)),
  };
}

export function sortBy<T>(
  items: readonly T[],
  key: (t: T) => string | number,
  dir: 'asc' | 'desc',
): T[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...items].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    const c =
      typeof x === 'number' && typeof y === 'number'
        ? x - y
        : String(x).localeCompare(String(y), undefined, { sensitivity: 'base', numeric: true });
    return c * sign;
  });
}

export function matchesQuery(
  q: string,
  ...parts: (string | readonly string[] | undefined)[]
): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return parts.some((p) =>
    (Array.isArray(p) ? p.join(' ') : String(p ?? '')).toLowerCase().includes(needle),
  );
}
