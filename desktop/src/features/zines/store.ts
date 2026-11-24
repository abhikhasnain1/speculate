// The studio document: pages, selection and a command stack. Every user gesture is one command with one undo entry.
// Nothing here talks to the engine; `useAutosave` saves the pages 800 ms after the last change.
import { create } from 'zustand';
import type { Frame, Page, RisoSettings, ZineV2 } from './model';
import { isEmptyPage, migratePages } from './model';
import { repairLinks } from './contextLinks';

export interface Entry {
  label: string;
  before: Page[];
  after: Page[];
  selBefore: string[];
  selAfter: string[];
  pageBefore: number;
  pageAfter: number;
  key?: string;
  at: number;
}
export type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';

export interface DocState {
  zine: Omit<ZineV2, 'pages'> | null;
  pages: Page[];
  pageIndex: number;
  selection: string[];
  undoStack: Entry[];
  redoStack: Entry[];
  saveState: SaveState;
  saveError: string | null;
  /** Bumped on every document change; autosave watches it. */
  version: number;
  /** The `version` the engine is known to hold: set by a load and by every successful save. */
  savedVersion: number;
  /** While true the document refuses edits (a riso conversion is rewriting the pages on the engine). */
  frozen: boolean;
  load: (zine: ZineV2) => void;
  /** Forget the open zine (after leaving the studio, once everything is saved). */
  reset: () => void;
  setFrozen: (frozen: boolean) => void;
  /** Record that the current `version` is what the engine holds. */
  markSaved: () => void;
  setMeta: (patch: Partial<Omit<ZineV2, 'pages'>>) => void;
  select: (ids: string[], pageIndex?: number) => void;
  setPage: (index: number) => void;
  commit: (label: string, fn: (pages: Page[]) => Page[], opts?: CommitOpts) => void;
  undo: () => void;
  redo: () => void;
  setSave: (s: SaveState, error?: string | null) => void;
  /** Replace pages with the server's version without an undo entry (after a riso conversion, for example). */
  adopt: (pages: Page[], revision?: number) => void;
}
export interface CommitOpts {
  /** Entries with the same key within 1.2 s merge into one (nudges, typing, slider drags). */
  coalesce?: string;
  select?: string[];
  pageIndex?: number;
}

const COALESCE_MS = 1200;
const MAX_UNDO = 200;

/** The page each zine was last open on, for the length of the session: reopening a zine returns to that page. */
const pageByZine = new Map<string, number>();

export const useDoc = create<DocState>((set, get) => ({
  zine: null,
  pages: [],
  pageIndex: 0,
  selection: [],
  undoStack: [],
  redoStack: [],
  saveState: 'saved',
  saveError: null,
  version: 0,
  savedVersion: 0,
  frozen: false,
  load: (zine) => {
    const { pages: saved = [], ...meta } = zine;
    const pages = migratePages(saved);
    set({
      zine: meta,
      pages,
      pageIndex: Math.max(0, Math.min(pages.length - 1, pageByZine.get(zine.id) ?? 0)),
      selection: [],
      undoStack: [],
      redoStack: [],
      saveState: 'saved',
      saveError: null,
      version: 0,
      savedVersion: 0,
      frozen: false,
    });
  },
  reset: () =>
    set({
      zine: null,
      pages: [],
      pageIndex: 0,
      selection: [],
      undoStack: [],
      redoStack: [],
      saveState: 'saved',
      saveError: null,
      version: 0,
      savedVersion: 0,
      frozen: false,
    }),
  setFrozen: (frozen) => set({ frozen }),
  markSaved: () => set((s) => ({ savedVersion: s.version })),
  setMeta: (patch) => set((s) => ({ zine: s.zine ? { ...s.zine, ...patch } : s.zine })),
  select: (ids, pageIndex) => set((s) => ({ selection: ids, pageIndex: pageIndex ?? s.pageIndex })),
  setPage: (index) =>
    set((s) => {
      // Turns queue in the canvas (pageTurn.ts), so the document always goes where it is asked.
      const to = Math.max(0, Math.min(s.pages.length - 1, index));
      return { pageIndex: to, selection: [] };
    }),
  commit: (label, fn, opts = {}) => {
    const s = get();
    if (s.frozen || useView.getState().turning) return; // nothing is editable while the pages turn
    const changed = fn(s.pages);
    if (changed === s.pages) return;
    const after = repairLinks(changed);
    const now = Date.now();
    const top = s.undoStack[s.undoStack.length - 1];
    const selAfter = opts.select ?? s.selection;
    const pageAfter = opts.pageIndex ?? s.pageIndex;
    let undoStack: Entry[];
    if (opts.coalesce && top && top.key === opts.coalesce && now - top.at < COALESCE_MS) {
      undoStack = [...s.undoStack.slice(0, -1), { ...top, after, selAfter, pageAfter, at: now }];
    } else {
      undoStack = [
        ...s.undoStack.slice(-(MAX_UNDO - 1)),
        {
          label,
          before: s.pages,
          after,
          selBefore: s.selection,
          selAfter,
          pageBefore: s.pageIndex,
          pageAfter,
          key: opts.coalesce,
          at: now,
        },
      ];
    }
    set({
      pages: after,
      undoStack,
      redoStack: [],
      selection: selAfter.filter((id) => after[pageAfter]?.frames.some((f) => f.id === id)),
      pageIndex: Math.max(0, Math.min(after.length - 1, pageAfter)),
      version: s.version + 1,
      saveState: s.saveState === 'conflict' ? 'conflict' : 'dirty',
    });
  },
  undo: () => {
    const s = get();
    const e = s.undoStack[s.undoStack.length - 1];
    if (!e || s.frozen) return;
    set({
      pages: e.before,
      undoStack: s.undoStack.slice(0, -1),
      redoStack: [...s.redoStack, e],
      selection: e.selBefore,
      pageIndex: e.pageBefore,
      version: s.version + 1,
      saveState: s.saveState === 'conflict' ? 'conflict' : 'dirty',
    });
  },
  redo: () => {
    const s = get();
    const e = s.redoStack[s.redoStack.length - 1];
    if (!e || s.frozen) return;
    set({
      pages: e.after,
      redoStack: s.redoStack.slice(0, -1),
      undoStack: [...s.undoStack, e],
      selection: e.selAfter,
      pageIndex: e.pageAfter,
      version: s.version + 1,
      saveState: s.saveState === 'conflict' ? 'conflict' : 'dirty',
    });
  },
  setSave: (saveState, saveError = null) => set({ saveState, saveError }),
  adopt: (pages, revision) =>
    set((s) => ({
      pages: migratePages(pages),
      zine: s.zine && revision !== undefined ? { ...s.zine, revision } : s.zine,
      undoStack: s.undoStack.map((e) => e),
    })),
}));

useDoc.subscribe((s) => {
  if (s.zine) pageByZine.set(s.zine.id, s.pageIndex);
});

// ------------------------------------------------------------------------------------------------- selectors
export function selectedFrames(s: Pick<DocState, 'pages' | 'pageIndex' | 'selection'>): Frame[] {
  const page = s.pages[s.pageIndex];
  if (!page) return [];
  return page.frames.filter((f) => s.selection.includes(f.id));
}
export function emptyPageIndexes(pages: readonly Page[]): number[] {
  return pages.map((p, i) => (isEmptyPage(p) ? i : -1)).filter((i) => i >= 0);
}

export type Tool =
  'select' | 'text' | 'composition' | 'context' | 'comp_context' | 'image' | 'shape' | 'hand';
export type ShapeKind = 'rect' | 'ellipse' | 'line';
export type PanelTab = 'inspector' | 'layers' | 'riso';

export interface ViewState {
  tool: Tool;
  shape: ShapeKind;
  zoom: number;
  pan: { x: number; y: number };
  fitted: boolean;
  rulers: boolean;
  overlays: { trim: boolean; bleed: boolean; safe: boolean; fold: boolean; guides: boolean };
  editingId: string | null;
  cropId: string | null;
  tab: PanelTab;
  previewMode: 'none' | 'print' | 'riso';
  riso: { offset: number; grain: number };
  /**
   * Inks and paper the person is trying in the Riso panel. Nothing is converted until they apply it (or export), so
   * trying costs nothing: the preview shows them and the document, its colours and its undo history stay as they are.
   */
  risoDraft: { inks: string[]; paper: string } | null;
  panelOpen: boolean;
  /** A page turn is animating (the canvas sets it): further spread changes wait for it to finish. */
  turning: boolean;
  /** The paper chosen in Print preview and Export (one choice for both); null follows the zine's own page size. */
  paper: string | null;
  set: (patch: Partial<Omit<ViewState, 'set'>>) => void;
}
export const useView = create<ViewState>((set) => ({
  tool: 'select',
  shape: 'rect',
  zoom: 1,
  pan: { x: 0, y: 0 },
  fitted: true,
  rulers: false,
  overlays: { trim: true, bleed: false, safe: false, fold: false, guides: true },
  editingId: null,
  cropId: null,
  tab: 'inspector',
  previewMode: 'none',
  riso: { offset: 1, grain: 0.35 },
  risoDraft: null,
  panelOpen: true,
  turning: false,
  paper: null,
  set: (patch) => set(patch),
}));

/** The paper for Print preview and Export: one choice, shared, that starts as the zine's own page size. */
export function usePaper(): readonly [string, (paper: string) => void] {
  const chosen = useView((s) => s.paper);
  const own = useDoc((s) => (!s.zine || s.zine.page_size === 'custom' ? 'A4' : s.zine.page_size));
  return [chosen ?? own, (paper) => useView.getState().set({ paper })] as const;
}

/** Measured text-fit results per frame, for the badge and the overflow tab. */
export interface FitState {
  info: Record<string, { size: number; overflow: boolean; auto: boolean }>;
  report: (id: string, i: { size: number; overflow: boolean; auto: boolean }) => void;
}
export const useFits = create<FitState>((set, get) => ({
  info: {},
  report: (id, i) => {
    const cur = get().info[id];
    if (cur && cur.size === i.size && cur.overflow === i.overflow && cur.auto === i.auto) return;
    set((s) => ({ info: { ...s.info, [id]: i } }));
  },
}));

export type { RisoSettings };
