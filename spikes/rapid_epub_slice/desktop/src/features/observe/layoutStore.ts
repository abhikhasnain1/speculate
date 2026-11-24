import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import type { MapLayoutRequest } from '../../api/types';

/** "Similar together" (the similarity layout) or "Broad spread" (the PCA directions). */
export type LayoutMode = 'similar' | 'spread';
export const LAYOUT_STORE_KEY = 'speculate.observe.layout.v1';
export const DEFAULT_LAYOUT_MODE: LayoutMode = 'similar';

interface LayoutState {
  /** The choice for each database; a database never chosen for uses the default. */
  byDb: Record<string, LayoutMode>;
  setMode(dbId: string, mode: LayoutMode): void;
}

/** localStorage can be missing or throw (private windows, blocked site data): the choice is then just not remembered. */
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

export const isLayoutMode = (v: unknown): v is LayoutMode => v === 'similar' || v === 'spread';

/** The choice is remembered per database, across restarts. Whatever was stored is checked before it is trusted. */
export const useLayoutStore = create<LayoutState>()(
  persist(
    (set) => ({
      byDb: {},
      setMode(dbId, mode) {
        set((s) => ({ byDb: { ...s.byDb, [dbId]: mode } }));
      },
    }),
    {
      name: LAYOUT_STORE_KEY,
      version: 1,
      storage: createJSONStorage(() => safeStorage),
      partialize: (s) => ({ byDb: s.byDb }),
      merge: (persisted, current) => {
        const raw = (persisted as Partial<LayoutState> | null)?.byDb;
        const byDb: Record<string, LayoutMode> = {};
        if (raw && typeof raw === 'object')
          for (const [id, mode] of Object.entries(raw)) if (isLayoutMode(mode)) byDb[id] = mode;
        return { ...current, byDb };
      },
    },
  ),
);

export function resetLayoutStore(): void {
  useLayoutStore.setState({ byDb: {} });
  useLayoutStore.persist.clearStorage();
}

/** What to ask the engine's map for, given the choice. */
export const requestOf = (mode: LayoutMode): MapLayoutRequest =>
  mode === 'spread' ? 'pca' : 'auto';

export interface LayoutChoice {
  mode: LayoutMode;
  setMode(mode: LayoutMode): void;
  request: MapLayoutRequest;
}

export function useLayoutChoice(dbId: string): LayoutChoice {
  const mode = useLayoutStore((s) => s.byDb[dbId]) ?? DEFAULT_LAYOUT_MODE;
  const set = useLayoutStore((s) => s.setMode);
  return { mode, setMode: (m) => set(dbId, m), request: requestOf(mode) };
}
