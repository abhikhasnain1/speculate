import type { MapGrouping, MustContain, QuerySpec } from '../../../api/types';
import { NO_FILTERS, type FilterState } from '../filters/algebra';
import { isValidSpec, sanitiseFilters, sanitiseMust } from './history';
import { clampZoom } from './camera3d';
import { sanitiseActiveLabel, type ActiveLabel } from './labels';
import { DEFAULT_THEME_SESSION, sanitiseThemeSession, type ThemeSession } from './themeWords';

/**
 * Where the person was in Observe, so leaving for another space and coming back (or restarting the app) puts them
 * back: the open database, the view, the query and its mode, the filters, the selection and the 3D camera.
 * Everything here comes out of localStorage, so every field is checked before it is trusted.
 */

/** `axis` is the axis strip: offered only while an A to B axis query is on, so it is never where a database opens. */
export type ObserveView = '3d' | '2d' | 'overview' | 'axis';
export const OBSERVE_VIEWS: readonly ObserveView[] = ['3d', '2d', 'overview', 'axis'];

/** The 3D camera of one arrangement (a camera of the broad spread means nothing in the similarity layout). */
export interface SavedCamera {
  layout: string;
  q: [number, number, number, number];
  target: [number, number, number];
  zoom: number;
}

/** What one database's explorer was showing. */
export interface ExplorerSession {
  view: ObserveView;
  /** The query in the bar. Region, "between two regions" and Like these queries are not kept: they name ids that change. */
  spec: QuerySpec | null;
  topN: number;
  perSource: boolean;
  diversify: boolean;
  filters: FilterState;
  must: MustContain | null;
  selectedId: string;
  showRegions: boolean;
  showEdges: boolean;
  /** "theme": the map is arranged with each book's own flavour set aside (Group by theme). */
  grouping: MapGrouping;
  camera: SavedCamera | null;
  /** The saved label on the map (it colours and filters it), with its score threshold; null when none is chosen. */
  label: ActiveLabel | null;
  /** The Theme words panel: the theme, its scope and switches, the list, and whether words are on the axis strip. */
  themes: ThemeSession;
}

export const DEFAULT_EXPLORER: ExplorerSession = {
  view: '3d',
  spec: null,
  topN: 10,
  perSource: false,
  diversify: false,
  filters: NO_FILTERS,
  must: null,
  selectedId: '',
  showRegions: false,
  showEdges: true,
  grouping: 'source',
  camera: null,
  label: null,
  themes: DEFAULT_THEME_SESSION,
};

/** How many databases' explorers are remembered (the oldest are dropped first). */
export const EXPLORERS_MAX = 12;

/** A query that can be put back from a stored copy: ids of regions change with the layout, the tray is not stored. */
export function storableSpec(spec: QuerySpec | null | undefined): QuerySpec | null {
  if (!spec || typeof spec !== 'object') return null;
  if (spec.kind === 'region' || spec.kind === 'examples') return null;
  if (spec.kind === 'bridge' && spec.between) return null;
  return isValidSpec(spec) ? spec : null;
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

export function sanitiseCamera(raw: unknown): SavedCamera | null {
  const c = raw as Partial<SavedCamera> | null;
  if (!c || typeof c !== 'object' || typeof c.layout !== 'string') return null;
  if (!Array.isArray(c.q) || c.q.length !== 4 || !c.q.every(finite)) return null;
  if (!Array.isArray(c.target) || c.target.length !== 3 || !c.target.every(finite)) return null;
  if (!finite(c.zoom)) return null;
  const len = Math.hypot(...(c.q as number[]));
  if (len < 1e-6) return null;
  return {
    layout: c.layout,
    q: c.q.map((v) => v / len) as SavedCamera['q'],
    target: [c.target[0]!, c.target[1]!, c.target[2]!],
    zoom: clampZoom(c.zoom),
  };
}

export function sanitiseExplorer(raw: unknown): ExplorerSession | null {
  const r = raw as Partial<ExplorerSession> | null;
  if (!r || typeof r !== 'object') return null;
  return {
    view: OBSERVE_VIEWS.includes(r.view as ObserveView) ? (r.view as ObserveView) : '3d',
    spec: storableSpec(r.spec),
    topN: finite(r.topN) ? Math.min(Math.max(Math.round(r.topN), 1), 100) : 10,
    perSource: r.perSource === true,
    diversify: r.diversify === true,
    filters: sanitiseFilters(r.filters) ?? NO_FILTERS,
    must: sanitiseMust(r.must),
    selectedId: typeof r.selectedId === 'string' ? r.selectedId.slice(0, 200) : '',
    showRegions: r.showRegions === true,
    showEdges: r.showEdges !== false,
    grouping: r.grouping === 'theme' ? 'theme' : 'source',
    camera: sanitiseCamera(r.camera),
    label: sanitiseActiveLabel(r.label),
    themes: sanitiseThemeSession(r.themes),
  };
}

/** The remembered explorers, each checked; the newest {@link EXPLORERS_MAX} are kept. */
export function sanitiseExplorers(raw: unknown): Record<string, ExplorerSession> {
  const out: Record<string, ExplorerSession> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    const s = sanitiseExplorer(v);
    if (id && s) out[id] = s;
  }
  const ids = Object.keys(out);
  for (const id of ids.slice(0, Math.max(0, ids.length - EXPLORERS_MAX))) delete out[id];
  return out;
}

/**
 * The route Observe was last at, as a path with a query (`/observe/<db>`, `/observe/<db>?group=<id>`,
 * `/observe?mode=compare`), or '' for the database chooser. Anything else is the chooser.
 */
export function sanitiseLastRoute(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length > 300) return '';
  return /^\/observe(\/[^/?#\s]+)?(\?(group=[^&#\s]+|mode=compare))?$/.test(raw) ? raw : '';
}

/** The route of one explorer (or the Compare board) in the form {@link sanitiseLastRoute} accepts. */
export function observeRoute(o: {
  dbId?: string;
  groupId?: string;
  mode: 'explore' | 'compare';
}): string {
  const base = o.dbId ? `/observe/${encodeURIComponent(o.dbId)}` : '/observe';
  if (o.mode === 'compare') return `${base}?mode=compare`;
  return o.groupId ? `${base}?group=${encodeURIComponent(o.groupId)}` : base;
}

/** The database and group a remembered route names. */
export function parseObserveRoute(route: string): {
  dbId: string;
  groupId: string;
  compare: boolean;
} {
  const [path = '', query = ''] = route.split('?');
  const dbId = decodeURIComponent(path.split('/')[2] ?? '');
  const params = new URLSearchParams(query);
  return { dbId, groupId: params.get('group') ?? '', compare: params.get('mode') === 'compare' };
}
