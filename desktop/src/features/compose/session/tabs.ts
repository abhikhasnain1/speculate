import { create } from 'zustand';

export interface ComposeTab {
  textId: string;
  title: string;
}

interface TabsState {
  tabs: ComposeTab[];
  /** Open (or refresh) a tab. */
  open: (tab: ComposeTab) => void;
  close: (textId: string) => ComposeTab | null;
}

let stored: ComposeTab[] = [];
try {
  const raw = sessionStorage.getItem('speculate.compose.tabs');
  if (raw) stored = (JSON.parse(raw) as ComposeTab[]).filter((t) => typeof t.textId === 'string');
} catch {
  stored = [];
}

function persist(tabs: ComposeTab[]): void {
  try {
    sessionStorage.setItem('speculate.compose.tabs', JSON.stringify(tabs));
  } catch {
    /* storage blocked */
  }
}

/** Open Compose tabs (one per text). Kept for the session so reopening Compose brings the tabs back. */
export const useComposeTabs = create<TabsState>((set, get) => ({
  tabs: stored,
  open: (tab) => {
    const cur = get().tabs;
    const i = cur.findIndex((t) => t.textId === tab.textId);
    const next = i === -1 ? [...cur, tab] : cur.map((t, j) => (j === i ? { ...t, ...tab } : t));
    persist(next);
    set({ tabs: next });
  },
  close: (textId) => {
    const cur = get().tabs;
    const i = cur.findIndex((t) => t.textId === textId);
    const next = cur.filter((t) => t.textId !== textId);
    persist(next);
    set({ tabs: next });
    return next[Math.min(i, next.length - 1)] ?? null;
  },
}));
