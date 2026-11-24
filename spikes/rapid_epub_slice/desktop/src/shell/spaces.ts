import { NAV_GROUPS, NAV_PINNED, NAV_TOP, isActivePath } from './nav';
import type { NavItem } from './nav';
import { prefsStore } from './prefs';

/**
 * Each space (a rail item) remembers the last route the person had inside it, so moving between spaces keeps their
 * place: Compose returns to the open text, Zines to the open zine, Observe to its last database and view, Sources
 * to its collection filter. The rail and the palette's "Go to ..." commands read this; a route whose item has since
 * been deleted falls back to the space's home (see `useSpaceNavigation`).
 */

const ALL_ITEMS: readonly NavItem[] = [
  ...NAV_TOP,
  ...NAV_GROUPS.flatMap((g) => g.items),
  ...NAV_PINNED,
];

/** One-shot parameters: they start an action or select one record, and are removed once handled. */
const ONE_SHOT_PARAMS = ['import', 'new', 'export', 'addVariant', 'open', 'focus'];

export function navItemFor(path: string): NavItem | null {
  return ALL_ITEMS.find((item) => isActivePath(item, path)) ?? null;
}

/** The route to remember for `path`: the same, without the one-shot parameters. Null when it is not a place to return to. */
export function routeToRemember(path: string, query: URLSearchParams): string | null {
  if (path.startsWith('/print/')) return null;
  const q = new URLSearchParams(query);
  for (const p of ONE_SHOT_PARAMS) q.delete(p);
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

export function rememberSpaceRoute(path: string, query: URLSearchParams): void {
  const item = navItemFor(path);
  if (!item) return;
  const route = routeToRemember(path, query);
  if (!route) return;
  const cur = prefsStore.get().spaceRoutes;
  if (cur[item.id] === route) return;
  prefsStore.set({ spaceRoutes: { ...cur, [item.id]: route } });
}

export function forgetSpaceRoute(id: string): void {
  const rest = { ...prefsStore.get().spaceRoutes };
  delete rest[id];
  prefsStore.set({ spaceRoutes: rest });
}

/** The last route in a space, or its home. Not checked against the library. */
export function rememberedRoute(item: NavItem): string {
  return prefsStore.get().spaceRoutes[item.id] ?? item.to;
}

/** The entity a route points at (a text, a zine, a database, a Wiki article, a collection filter), if any. */
export interface RouteTarget {
  kind: 'text' | 'zine' | 'db' | 'wiki' | 'collection';
  id: string;
}

export function targetOf(route: string): RouteTarget | null {
  const [path = '', queryPart = ''] = route.split('?');
  const seg = path.split('/').filter(Boolean);
  const id = seg[1] ? decodeURIComponent(seg[1]) : '';
  if (seg[0] === 'compose' && id) return { kind: 'text', id };
  if (seg[0] === 'zines' && id) return { kind: 'zine', id };
  if (seg[0] === 'observe' && id) return { kind: 'db', id };
  if (seg[0] === 'wiki' && id) return { kind: 'wiki', id };
  const collection = new URLSearchParams(queryPart).get('collection');
  if (seg[0] === 'sources' && collection) return { kind: 'collection', id: collection };
  return null;
}

/**
 * Where entering `item` should go: its remembered route when the thing it points at still exists, else its home.
 * `exists` may throw (the engine is down): the remembered route is then trusted, because a library that cannot be
 * read is not a library that lost the item.
 */
export function resolveSpaceRoute(
  item: NavItem,
  exists: (target: RouteTarget) => Promise<boolean>,
): string | Promise<string> {
  const route = rememberedRoute(item);
  const target = route === item.to ? null : targetOf(route);
  // Nothing to check: go at once, so a click and its keyboard shortcut land on the same frame.
  if (!target) return route;
  return checkedRoute(item, route, target, exists);
}

async function checkedRoute(
  item: NavItem,
  route: string,
  target: RouteTarget,
  exists: (target: RouteTarget) => Promise<boolean>,
): Promise<string> {
  try {
    if (await exists(target)) return route;
  } catch {
    return route;
  }
  forgetSpaceRoute(item.id);
  return item.to;
}
