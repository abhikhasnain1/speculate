import type { MustContain, QuerySpec } from '../../../api/types';
import { cleanFilters, isActive, type FilterState } from '../filters/algebra';
import { kindLabel, validate } from './query';

/** How many queries are kept for each database. Pinned ones are dropped last. */
export const HISTORY_MAX = 200;
/** How many steps Back and Forward remember in one session. */
export const NAV_MAX = 100;

/** A passage in the Like these tray, kept just far enough to show it again without asking the engine. */
export interface HistoryExample {
  id: string;
  text: string;
  source_title: string;
}

/** Everything needed to put a query back as it was: its type and fields, its options and the Like these tray. */
export interface Restorable {
  spec: QuerySpec;
  topN: number;
  perSource: boolean;
  diversify: boolean;
  like?: HistoryExample[];
  unlike?: HistoryExample[];
  /** Chosen field values (Filters panel). Absent in entries made before filters existed. */
  filters?: FilterState;
  /** The word or phrase every passage must contain. Absent in older entries. */
  must?: MustContain | null;
}

export interface HistoryEntry extends Restorable {
  id: string;
  /** Same query, same options: see {@link historyKey}. The result count is not part of it. */
  key: string;
  /** The query in words, as the results panel shows it. */
  display: string;
  dbId: string;
  dbTitle: string;
  /** How many passages the last run returned. */
  count: number;
  /** When it was last run (ms since the epoch). */
  at: number;
  pinned: boolean;
}

/** JSON with the keys in order, so two specs that differ only in field order are one query. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .filter((k) => o[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

/**
 * Whether two runs are "the same query": the same spec with Per source and Spread out the same. The result count is
 * left out on purpose: stepping it up and down must not fill the list with copies of one query.
 */
export function historyKey(
  spec: QuerySpec,
  perSource: boolean,
  diversify: boolean,
  filters?: FilterState | null,
  must?: MustContain | null,
): string {
  const f = cleanFilters(filters);
  // Without filters the key is what it was before filters existed, so old entries keep their identity.
  if (!isActive(f) && !must) return stable([spec, perSource, diversify]);
  return stable([spec, perSource, diversify, { filters: f, must: must ?? null }]);
}

/** Adds `entry` at the top. An earlier run of the same query is removed first (its pin and id are kept). */
export function upsertEntry(
  list: readonly HistoryEntry[],
  entry: HistoryEntry,
  max = HISTORY_MAX,
): HistoryEntry[] {
  const prior = list.find((e) => e.key === entry.key);
  const next: HistoryEntry = prior
    ? { ...entry, id: prior.id, pinned: prior.pinned || entry.pinned }
    : entry;
  const out = [next, ...list.filter((e) => e.key !== entry.key)];
  // Over the cap: the oldest unpinned entries go first (the list is newest first, so they are at the end).
  for (let i = out.length - 1; i >= 0 && out.length > max; i--)
    if (!out[i]!.pinned) out.splice(i, 1);
  return out.slice(0, max);
}

export interface HistoryGroups {
  pinned: HistoryEntry[];
  session: HistoryEntry[];
  earlier: HistoryEntry[];
}

/** The text a search over the list looks in: the query, its type, and the database. */
function haystack(e: HistoryEntry): string {
  const f = e.filters ? Object.values(e.filters).flat().join(' ') : '';
  return `${e.display} ${kindLabel(e.spec.kind)} ${e.dbTitle} ${f} ${e.must?.text ?? ''}`.toLowerCase();
}

/** Pinned first, then this session and earlier; each newest first. `q` keeps only the rows that contain every word. */
export function groupHistory(
  list: readonly HistoryEntry[],
  sessionStart: number,
  q: string,
): HistoryGroups {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const kept = list
    .filter((e) => words.every((w) => haystack(e).includes(w)))
    .sort((a, b) => b.at - a.at);
  return {
    pinned: kept.filter((e) => e.pinned),
    session: kept.filter((e) => !e.pinned && e.at >= sessionStart),
    earlier: kept.filter((e) => !e.pinned && e.at < sessionStart),
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "just now", "5 min ago", "9:05" for earlier today, "3 Nov, 9:05" otherwise. */
export function agoText(at: number, now: number = Date.now()): string {
  const diff = now - at;
  if (diff < 45_000) return 'just now';
  if (diff < 3_600_000) return `${Math.max(1, Math.round(diff / 60_000))} min ago`;
  const d = new Date(at);
  const n = new Date(now);
  const clock = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === n.toDateString()) return clock;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${clock}`;
}

const isExample = (x: unknown): x is HistoryExample => {
  const e = x as HistoryExample | null;
  return (
    !!e &&
    typeof e.id === 'string' &&
    typeof e.text === 'string' &&
    typeof e.source_title === 'string'
  );
};

/** Filters as stored: an object of string lists. Anything else (an entry from before filters existed) is no filter. */
export function sanitiseFilters(raw: unknown): FilterState | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>))
    if (Array.isArray(v)) out[k] = v.filter((x): x is string => typeof x === 'string');
  const f = cleanFilters(out);
  return isActive(f) ? f : undefined;
}

export function sanitiseMust(raw: unknown): MustContain | null {
  const m = raw as Partial<MustContain> | null;
  if (!m || typeof m !== 'object' || typeof m.text !== 'string' || m.text.trim() === '')
    return null;
  return { text: m.text.trim().slice(0, 200), mode: m.mode === 'phrase' ? 'phrase' : 'word' };
}

/** The filters and Must contain of a remembered query, in the shape {@link historyKey} takes. */
export const filtersOf = (r: Pick<Restorable, 'filters' | 'must'>) => ({
  filters: r.filters,
  must: r.must ?? null,
});

export function isValidSpec(spec: QuerySpec): boolean {
  try {
    return validate(spec) === '';
  } catch {
    return false;
  }
}

function sanitiseEntry(raw: unknown, dbId: string): HistoryEntry | null {
  const e = raw as Partial<HistoryEntry> | null;
  if (!e || typeof e !== 'object') return null;
  const spec = e.spec as QuerySpec | undefined;
  if (!spec || typeof spec !== 'object' || typeof e.id !== 'string') return null;
  if (!isValidSpec(spec)) return null;
  const topN = Number.isFinite(e.topN) ? Math.min(Math.max(Math.round(e.topN!), 1), 100) : 10;
  const perSource = e.perSource === true;
  const diversify = e.diversify === true;
  const filters = sanitiseFilters(e.filters);
  const must = sanitiseMust(e.must);
  return {
    id: e.id,
    key: historyKey(spec, perSource, diversify, filters, must),
    ...(filters ? { filters } : {}),
    ...(must ? { must } : {}),
    spec,
    topN,
    perSource,
    diversify,
    like: Array.isArray(e.like) ? e.like.filter(isExample) : undefined,
    unlike: Array.isArray(e.unlike) ? e.unlike.filter(isExample) : undefined,
    display: typeof e.display === 'string' ? e.display : '',
    dbId,
    dbTitle: typeof e.dbTitle === 'string' ? e.dbTitle : '',
    count: Number.isFinite(e.count) ? Math.max(0, Math.round(e.count!)) : 0,
    at: Number.isFinite(e.at) ? e.at! : 0,
    pinned: e.pinned === true,
  };
}

/** What was stored is checked before it is trusted: a bad entry is dropped, a list is cut to the cap. */
export function sanitiseHistory(raw: unknown): Record<string, HistoryEntry[]> {
  const out: Record<string, HistoryEntry[]> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [dbId, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const seen = new Set<string>();
    const kept: HistoryEntry[] = [];
    for (const r of list) {
      const e = sanitiseEntry(r, dbId);
      if (!e || seen.has(e.key)) continue;
      seen.add(e.key);
      kept.push(e);
    }
    out[dbId] = kept.slice(0, HISTORY_MAX);
  }
  return out;
}
