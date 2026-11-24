import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import {
  NAV_MAX,
  historyKey,
  sanitiseHistory,
  upsertEntry,
  type HistoryEntry,
  type Restorable,
} from './lib/history';

export const HISTORY_STORE_KEY = 'speculate.observe.history.v1';

/** When this run of the app started: queries run since then are "This session". */
export const SESSION_START = Date.now();

/** Where Back and Forward are for one database: the queries visited this session, and which one is showing. */
export interface NavState {
  stack: Restorable[];
  at: number;
}

interface HistoryState {
  /** Per database, newest first, at most 200 each. Remembered across restarts. */
  entries: Record<string, HistoryEntry[]>;
  /** Not remembered: Back and Forward only reach what was visited since the app started. */
  nav: Record<string, NavState>;
  record(dbId: string, entry: HistoryEntry): void;
  remove(dbId: string, id: string): void;
  togglePin(dbId: string, id: string): void;
  /** Notes that this query is now showing (a new step, or the same step with new options). */
  visit(dbId: string, snap: Restorable): void;
  /** Moves one step back and returns that query, or null at the start. */
  back(dbId: string): Restorable | null;
  forward(dbId: string): Restorable | null;
}

/** localStorage can be missing or throw (private windows, blocked site data): the history is then not remembered. */
const safeStorage: StateStorage = {
  getItem(name) {
    try {
      return window.localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem(name, value) {
    try {
      window.localStorage.setItem(name, value);
    } catch {
      /* not remembered */
    }
  },
  removeItem(name) {
    try {
      window.localStorage.removeItem(name);
    } catch {
      /* nothing to remove */
    }
  },
};

const keyOf = (r: Restorable) => historyKey(r.spec, r.perSource, r.diversify, r.filters, r.must);

export const useHistoryStore = create<HistoryState>()(
  persist(
    (set, get) => ({
      entries: {},
      nav: {},
      record(dbId, entry) {
        set((s) => ({
          entries: { ...s.entries, [dbId]: upsertEntry(s.entries[dbId] ?? [], entry) },
        }));
      },
      remove(dbId, id) {
        set((s) => ({
          entries: { ...s.entries, [dbId]: (s.entries[dbId] ?? []).filter((e) => e.id !== id) },
        }));
      },
      togglePin(dbId, id) {
        set((s) => ({
          entries: {
            ...s.entries,
            [dbId]: (s.entries[dbId] ?? []).map((e) =>
              e.id === id ? { ...e, pinned: !e.pinned } : e,
            ),
          },
        }));
      },
      visit(dbId, snap) {
        const cur = get().nav[dbId] ?? { stack: [], at: -1 };
        const here = cur.stack[cur.at];
        if (here && keyOf(here) === keyOf(snap)) {
          const stack = cur.stack.slice();
          stack[cur.at] = snap;
          set((s) => ({ nav: { ...s.nav, [dbId]: { stack, at: cur.at } } }));
          return;
        }
        const stack = [...cur.stack.slice(0, cur.at + 1), snap].slice(-NAV_MAX);
        set((s) => ({ nav: { ...s.nav, [dbId]: { stack, at: stack.length - 1 } } }));
      },
      back(dbId) {
        const cur = get().nav[dbId];
        if (!cur || cur.at <= 0) return null;
        set((s) => ({ nav: { ...s.nav, [dbId]: { ...cur, at: cur.at - 1 } } }));
        return cur.stack[cur.at - 1] ?? null;
      },
      forward(dbId) {
        const cur = get().nav[dbId];
        if (!cur || cur.at >= cur.stack.length - 1) return null;
        set((s) => ({ nav: { ...s.nav, [dbId]: { ...cur, at: cur.at + 1 } } }));
        return cur.stack[cur.at + 1] ?? null;
      },
    }),
    {
      name: HISTORY_STORE_KEY,
      // Version 2: entries may carry `filters` and `must`. Version 1 entries have neither and load as they are
      // (the parse in lib/history.ts is tolerant), so nothing needs to move.
      version: 2,
      migrate: (persisted) => persisted as HistoryState,
      storage: createJSONStorage(() => safeStorage),
      partialize: (s) => ({ entries: s.entries }),
      merge: (persisted, current) => ({
        ...current,
        entries: sanitiseHistory((persisted as { entries?: unknown } | null)?.entries),
      }),
    },
  ),
);

export function resetHistoryStore(): void {
  useHistoryStore.setState({ entries: {}, nav: {} });
  useHistoryStore.persist.clearStorage();
}
