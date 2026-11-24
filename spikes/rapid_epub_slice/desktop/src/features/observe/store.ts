import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import type { QuerySpec } from '../../api/types';
import { navigate } from '../../app/router';
import {
  clampBox,
  firstFree,
  moveTo,
  resizeTo,
  resolve,
  setCollapsed as collapseBox,
  tidy,
  type Box,
} from './lib/board';
import { MAX_CELLS, indexOfDuplicate, type CellConfig } from './lib/compare';
import { resetHistoryStore } from './historyStore';
import { MAX_EXAMPLES, signature } from './lib/query';
import { DEFAULT_APPEARANCE, sanitiseAppearance, type MapAppearance } from './lib/appearance';
import { sanitiseColourBy, type ColourBy } from './lib/colourBy';
import {
  EXPLORERS_MAX,
  sanitiseExplorers,
  sanitiseLastRoute,
  DEFAULT_EXPLORER,
  type ExplorerSession,
} from './lib/session';

export type { ColourBy } from './lib/colourBy';
export const RECENT_MAX = 6;
export const STORE_KEY = 'speculate.observe.v1';

export interface StoredCell {
  uid: number;
  cfg: CellConfig;
  /** Where the card sits on the Compare board, in grid units. */
  box: Box;
}

/** What the Explorer is showing now, so Compare can offer it as "Current results". Not persisted. */
export interface CurrentResults {
  cfg: CellConfig;
  /** Short words for the panel: the query, or the saved group's name. */
  label: string;
}

export type ExampleSide = 'like' | 'unlike';

/** A passage picked as an example: just enough to show it in the tray without asking the engine again. */
export interface ExamplePassage {
  id: string;
  text: string;
  source_title: string;
}

/** The "Like these, not those" lists. They belong to one database (passage ids are per database). Not persisted. */
export interface ExamplesTray {
  dbId: string;
  like: ExamplePassage[];
  unlike: ExamplePassage[];
}

export const EMPTY_TRAY: ExamplesTray = { dbId: '', like: [], unlike: [] };

interface ObserveState {
  examples: ExamplesTray;
  /** '' when added (or moved from the other list); otherwise why it was not. */
  addExample(dbId: string, side: ExampleSide, p: ExamplePassage): string;
  removeExample(side: ExampleSide, id: string): void;
  clearExamples(): void;
  /** Replaces both lists (loading a saved group, or a stored examples query). */
  setExamples(dbId: string, like: ExamplePassage[], unlike?: ExamplePassage[]): void;
  cells: StoredCell[];
  recents: Record<string, QuerySpec[]>;
  colourBy: ColourBy;
  /** What colours the maps, per database (a field of one database means nothing in another). Falls back to `colourBy`. */
  colourByDb: Record<string, ColourBy>;
  showOverlap: boolean;
  /** How the 3D map and the 2D chart look (gradient, marker shape, hover and selection colours). Persisted. */
  appearance: MapAppearance;
  current: CurrentResults | null;
  /**
   * Where Observe was last: its route (`/observe/<db>`, `/observe/<db>?group=<id>`, `/observe?mode=compare`) or '' for the
   * database chooser. Coming back to plain `/observe` goes there. Persisted.
   */
  lastRoute: string;
  /** What each database's explorer was showing: view, query, filters, selection, camera. Persisted. */
  explorers: Record<string, ExplorerSession>;
  /** Whether the person left the Filters panel open (null: never chose, so it starts closed). Persisted. */
  filtersOpen: boolean | null;
  rememberRoute(route: string): void;
  saveExplorer(dbId: string, patch: Partial<ExplorerSession>): void;
  /** Forgets the explorers of databases that no longer exist. */
  pruneExplorers(existing: readonly string[]): void;
  setFiltersOpen(open: boolean): void;
  /** False when the cell was refused: the board is full or an equal cell is already on it. */
  addCell(cfg: CellConfig): boolean;
  removeCell(uid: number): void;
  clearCells(): void;
  moveCell(uid: number, x: number, y: number): void;
  resizeCell(uid: number, w: number, h: number): void;
  collapseCell(uid: number, collapsed: boolean): void;
  /** Commits a whole layout (the end of a drag). */
  setBoxes(boxes: ReadonlyMap<number, Box>): void;
  tidyCells(): void;
  remember(dbId: string, spec: QuerySpec): void;
  setColourBy(c: ColourBy): void;
  setColourByFor(dbId: string, c: ColourBy): void;
  setShowOverlap(on: boolean): void;
  /** Changes some of the map appearance; everything is checked before it is kept. */
  setAppearance(patch: Partial<MapAppearance>): void;
  resetAppearance(): void;
  setCurrent(c: CurrentResults | null): void;
}

function boxesOf(cells: readonly StoredCell[]): Map<number, Box> {
  return new Map(cells.map((c) => [c.uid, c.box]));
}

function withBoxes(cells: readonly StoredCell[], boxes: ReadonlyMap<number, Box>): StoredCell[] {
  return cells.map((c) => {
    const box = boxes.get(c.uid);
    return box && box !== c.box ? { ...c, box } : c;
  });
}

function nextUid(cells: readonly StoredCell[]): number {
  return cells.reduce((m, c) => Math.max(m, c.uid), 0) + 1;
}

/** localStorage can be missing or throw (private windows, blocked site data): the board then just is not remembered. */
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

const isBox = (b: unknown): b is Box => {
  const x = b as Box | null;
  return (
    !!x && [x.x, x.y, x.w, x.h].every((n) => Number.isFinite(n)) && typeof x.collapsed === 'boolean'
  );
};

/** Whatever was stored is checked before it is trusted; a bad cell is dropped, a missing box is given a free spot. */
function sanitiseCells(raw: unknown): StoredCell[] {
  if (!Array.isArray(raw)) return [];
  const out: StoredCell[] = [];
  const seen = new Set<number>();
  for (const r of raw.slice(0, MAX_CELLS)) {
    const c = r as Partial<StoredCell> | null;
    const cfg = c?.cfg as CellConfig | undefined;
    if (!c || !Number.isInteger(c.uid) || seen.has(c.uid!) || !cfg) continue;
    if (cfg.kind !== 'group' && cfg.kind !== 'query') continue;
    seen.add(c.uid!);
    const box = isBox(c.box) ? clampBox(c.box) : firstFree(out.map((o) => o.box));
    out.push({ uid: c.uid!, cfg, box });
  }
  return [...resolve(boxesOf(out)).entries()].map(([uid, box]) => ({
    ...out.find((o) => o.uid === uid)!,
    box,
  }));
}

/**
 * Compare cells (with their place on the board), recent queries and the colour choice outlive the screens (the two
 * routes remount on navigation), and the board, recents and colour are remembered across restarts.
 */
export const useObserveStore = create<ObserveState>()(
  persist(
    (set, get) => ({
      cells: [],
      recents: {},
      colourBy: 'rank',
      colourByDb: {},
      showOverlap: false,
      appearance: DEFAULT_APPEARANCE,
      current: null,
      lastRoute: '',
      explorers: {},
      filtersOpen: null,
      rememberRoute(route) {
        if (get().lastRoute !== route) set({ lastRoute: route });
      },
      saveExplorer(dbId, patch) {
        set((s) => {
          const cur = s.explorers[dbId];
          const next = { ...(cur ?? DEFAULT_EXPLORER), ...patch };
          if (cur && JSON.stringify(cur) === JSON.stringify(next)) return s;
          // The newest explorer goes last, and only the newest few are kept.
          const rest = Object.entries(s.explorers).filter(([id]) => id !== dbId);
          return { explorers: Object.fromEntries([...rest, [dbId, next]].slice(-EXPLORERS_MAX)) };
        });
      },
      pruneExplorers(existing) {
        const keep = new Set(existing);
        set((s) => {
          const ids = Object.keys(s.explorers);
          if (ids.every((id) => keep.has(id))) return s;
          return {
            explorers: Object.fromEntries(
              Object.entries(s.explorers).filter(([id]) => keep.has(id)),
            ),
          };
        });
      },
      setFiltersOpen(open) {
        set({ filtersOpen: open });
      },
      examples: EMPTY_TRAY,
      addExample(dbId, side, p) {
        const cur = get().examples.dbId === dbId ? get().examples : { ...EMPTY_TRAY, dbId };
        const other: ExampleSide = side === 'like' ? 'unlike' : 'like';
        if (cur[side].some((x) => x.id === p.id)) return '';
        if (cur[side].length >= MAX_EXAMPLES)
          return `You can pick up to ${MAX_EXAMPLES} passages for each list.`;
        set({
          examples: {
            ...cur,
            [side]: [...cur[side], p],
            [other]: cur[other].filter((x) => x.id !== p.id),
          },
        });
        return '';
      },
      removeExample(side, id) {
        set((s) => ({
          examples: { ...s.examples, [side]: s.examples[side].filter((x) => x.id !== id) },
        }));
      },
      clearExamples() {
        set((s) => ({ examples: { ...s.examples, like: [], unlike: [] } }));
      },
      setExamples(dbId, like, unlike = []) {
        set({
          examples: {
            dbId,
            like: like.slice(0, MAX_EXAMPLES),
            unlike: unlike.filter((u) => !like.some((l) => l.id === u.id)).slice(0, MAX_EXAMPLES),
          },
        });
      },
      addCell(cfg) {
        const { cells } = get();
        if (cells.length >= MAX_CELLS || indexOfDuplicate(cells, cfg) >= 0) return false;
        const box = firstFree(cells.map((c) => c.box));
        set({ cells: [...cells, { uid: nextUid(cells), cfg, box }] });
        return true;
      },
      removeCell(id) {
        set((s) => ({ cells: s.cells.filter((c) => c.uid !== id) }));
      },
      clearCells() {
        set({ cells: [] });
      },
      moveCell(id, x, y) {
        set((s) => ({ cells: withBoxes(s.cells, moveTo(boxesOf(s.cells), id, x, y)) }));
      },
      resizeCell(id, w, h) {
        set((s) => ({ cells: withBoxes(s.cells, resizeTo(boxesOf(s.cells), id, w, h)) }));
      },
      collapseCell(id, collapsed) {
        set((s) => ({ cells: withBoxes(s.cells, collapseBox(boxesOf(s.cells), id, collapsed)) }));
      },
      setBoxes(boxes) {
        set((s) => ({ cells: withBoxes(s.cells, boxes) }));
      },
      tidyCells() {
        set((s) => ({ cells: withBoxes(s.cells, tidy(s.cells.map((c) => c.uid))) }));
      },
      remember(dbId, spec) {
        const key = JSON.stringify(spec);
        const list = (get().recents[dbId] ?? []).filter((x) => JSON.stringify(x) !== key);
        list.unshift(spec);
        set((s) => ({ recents: { ...s.recents, [dbId]: list.slice(0, RECENT_MAX) } }));
      },
      setColourBy(colourBy) {
        set({ colourBy });
      },
      setColourByFor(dbId, c) {
        set((s) => ({ colourByDb: { ...s.colourByDb, [dbId]: c } }));
      },
      setShowOverlap(showOverlap) {
        set({ showOverlap });
      },
      setAppearance(patch) {
        set((s) => ({ appearance: sanitiseAppearance({ ...s.appearance, ...patch }) }));
      },
      resetAppearance() {
        set({ appearance: DEFAULT_APPEARANCE });
      },
      setCurrent(current) {
        set({ current });
      },
    }),
    {
      name: STORE_KEY,
      version: 3,
      // Version 1 had no appearance and version 2 no session (lastRoute, explorers, filtersOpen); the merge below gives
      // them their defaults, so nothing needs to move.
      migrate: (persisted) => persisted as ObserveState,
      storage: createJSONStorage(() => safeStorage),
      partialize: (s) => ({
        cells: s.cells,
        recents: s.recents,
        colourBy: s.colourBy,
        colourByDb: s.colourByDb,
        showOverlap: s.showOverlap,
        appearance: s.appearance,
        lastRoute: s.lastRoute,
        explorers: s.explorers,
        filtersOpen: s.filtersOpen,
      }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<ObserveState>;
        return {
          ...current,
          cells: sanitiseCells(p.cells),
          recents: p.recents && typeof p.recents === 'object' ? p.recents : {},
          colourBy: sanitiseColourBy(p.colourBy),
          colourByDb: Object.fromEntries(
            Object.entries(
              p.colourByDb && typeof p.colourByDb === 'object' ? p.colourByDb : {},
            ).map(([id, c]) => [id, sanitiseColourBy(c)]),
          ),
          showOverlap: p.showOverlap === true,
          appearance: sanitiseAppearance(p.appearance),
          lastRoute: sanitiseLastRoute(p.lastRoute),
          explorers: sanitiseExplorers(p.explorers),
          filtersOpen: typeof p.filtersOpen === 'boolean' ? p.filtersOpen : null,
        };
      },
    },
  ),
);

/**
 * Goes to the database chooser on purpose. Plain `/observe` from anywhere else returns to where Observe was left, so the
 * chooser is asked for by forgetting that place first.
 */
export function openChooser(): void {
  useObserveStore.getState().rememberRoute('');
  navigate('/observe');
}

export function resetObserveStore(): void {
  useObserveStore.setState({
    cells: [],
    recents: {},
    colourBy: 'rank',
    colourByDb: {},
    showOverlap: false,
    appearance: DEFAULT_APPEARANCE,
    current: null,
    lastRoute: '',
    explorers: {},
    filtersOpen: null,
    examples: EMPTY_TRAY,
  });
  useObserveStore.persist.clearStorage();
  resetHistoryStore();
}

export { signature };
