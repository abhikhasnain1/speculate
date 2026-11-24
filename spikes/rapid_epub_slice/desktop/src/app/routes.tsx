import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import { matchPath } from './router';
import { Placeholder, SourcesProbe } from './placeholders';

export interface RouteDef {
  id: string;
  /** Hash path pattern, e.g. `/compose/:textId`. */
  pattern: string;
  title: string;
  element: (params: Record<string, string>) => ReactNode;
}

// S1 creates src/kit/KitPage.tsx (default export). Until it exists the route shows a placeholder, and the glob
// keeps the build green either way.
const kitModules = import.meta.glob<{ default: ComponentType }>('../kit/KitPage.tsx');
const KitPage = lazy(async () => {
  const load = Object.values(kitModules)[0];
  if (load) return load();
  return {
    default: () => (
      <Placeholder id="kit" title="Kit" note="src/kit/KitPage.tsx has not been added yet." />
    ),
  };
});

/**
 * Feature routes (window 2): a feature provides `src/features/<area>/routes/<routeId>.tsx` with a default-exported
 * component taking `{ params }`. When that file exists it replaces the placeholder below; nobody edits this table.
 */
const featureModules = import.meta.glob<{
  default: ComponentType<{ params: Record<string, string> }>;
}>('../features/*/routes/*.tsx');
const featureCache = new Map<string, ComponentType<{ params: Record<string, string> }>>();
function featureFor(routeId: string): ComponentType<{ params: Record<string, string> }> | null {
  const key = Object.keys(featureModules).find((k) => k.endsWith(`/routes/${routeId}.tsx`));
  if (!key) return null;
  let C = featureCache.get(key);
  if (!C) {
    const load = featureModules[key]!;
    C = lazy(load);
    featureCache.set(key, C);
  }
  return C;
}
function withFeature(def: RouteDef): RouteDef {
  const C = featureFor(def.id);
  if (!C) return def;
  return {
    ...def,
    element: (params) => (
      <Suspense fallback={null}>
        <C params={params} />
      </Suspense>
    ),
  };
}

/** Every screen of the app. S3 replaces the placeholder elements with the real features. */
const BASE_ROUTES: RouteDef[] = [
  {
    id: 'welcome',
    pattern: '/',
    title: 'Welcome',
    element: () => <Placeholder id="welcome" title="Welcome" />,
  },
  { id: 'sources', pattern: '/sources', title: 'Sources', element: () => <SourcesProbe /> },
  {
    id: 'texts',
    pattern: '/texts',
    title: 'Texts',
    element: () => <Placeholder id="texts" title="Texts" />,
  },
  {
    id: 'collections',
    pattern: '/collections',
    title: 'Collections',
    element: () => <Placeholder id="collections" title="Collections" />,
  },
  {
    id: 'databases',
    pattern: '/databases',
    title: 'Databases',
    element: () => <Placeholder id="databases" title="Databases" />,
  },
  {
    id: 'projects',
    pattern: '/projects',
    title: 'Projects',
    element: () => <Placeholder id="projects" title="Projects" />,
  },
  {
    id: 'groups',
    pattern: '/groups',
    title: 'Groups',
    element: () => <Placeholder id="groups" title="Groups" />,
  },
  {
    id: 'trash',
    pattern: '/trash',
    title: 'Trash',
    element: () => <Placeholder id="trash" title="Trash" />,
  },
  {
    id: 'settings',
    pattern: '/settings',
    title: 'Settings',
    element: () => <Placeholder id="settings" title="Settings" />,
  },
  {
    id: 'compose-home',
    pattern: '/compose',
    title: 'Compose',
    element: () => <Placeholder id="compose-home" title="Compose" />,
  },
  {
    id: 'compose',
    pattern: '/compose/:textId',
    title: 'Compose',
    element: (p) => <Placeholder id="compose" title="Compose" note={`Compose: ${p.textId}`} />,
  },
  {
    id: 'observe',
    pattern: '/observe',
    title: 'Observe',
    element: () => <Placeholder id="observe" title="Observe" />,
  },
  {
    id: 'observe-db',
    pattern: '/observe/:dbId',
    title: 'Observe',
    element: (p) => <Placeholder id="observe-db" title="Observe" note={`Database: ${p.dbId}`} />,
  },
  {
    id: 'zines',
    pattern: '/zines',
    title: 'Zines',
    element: () => <Placeholder id="zines" title="Zines" />,
  },
  {
    id: 'zine',
    pattern: '/zines/:id',
    title: 'Zine studio',
    element: (p) => <Placeholder id="zine" title="Zine studio" note={`Zine: ${p.id}`} />,
  },
  {
    id: 'print-zine',
    pattern: '/print/zine/:id',
    title: 'Print',
    element: (p) => <Placeholder id="print-zine" title="Print" note={`Zine: ${p.id}`} />,
  },
  {
    id: 'wiki',
    pattern: '/wiki',
    title: 'Wiki',
    element: () => <Placeholder id="wiki" title="Wiki" />,
  },
  {
    id: 'wiki-article',
    pattern: '/wiki/:slug',
    title: 'Wiki',
    element: (p) => <Placeholder id="wiki-article" title="Wiki" note={`Article: ${p.slug}`} />,
  },
  {
    id: 'kit',
    pattern: '/kit',
    title: 'Kit',
    element: () => (
      <Suspense fallback={<Placeholder id="kit" title="Kit" note="Loading..." />}>
        <KitPage />
      </Suspense>
    ),
  },
];

export const ROUTES: RouteDef[] = BASE_ROUTES.map(withFeature);

export interface MatchedRoute {
  def: RouteDef;
  params: Record<string, string>;
}

export function matchRoute(path: string): MatchedRoute | null {
  const normalised = path === '' ? '/' : path;
  for (const def of ROUTES) {
    const params = matchPath(def.pattern, normalised);
    if (params) return { def, params };
  }
  return null;
}
