import { useCallback, useState } from 'react';

/**
 * Selection model for lists and grids: single, range (Shift), toggle (Ctrl/Cmd), select all.
 * `anchor` is where a Shift range starts; `active` is the keyboard cursor.
 */
export interface SelectionState {
  selected: ReadonlySet<string>;
  anchor: string | null;
  active: string | null;
}

export const EMPTY_SELECTION: SelectionState = { selected: new Set(), anchor: null, active: null };

export interface Modifiers {
  shift?: boolean;
  /** Ctrl on Windows and Linux, Cmd on macOS. */
  toggle?: boolean;
}

function range(ids: readonly string[], a: string, b: string): string[] {
  const i = ids.indexOf(a);
  const j = ids.indexOf(b);
  if (i < 0 || j < 0) return [b];
  return ids.slice(Math.min(i, j), Math.max(i, j) + 1);
}

/** Apply a click (or keyboard pick) on `id`. */
export function pick(
  state: SelectionState,
  ids: readonly string[],
  id: string,
  mods: Modifiers = {},
): SelectionState {
  if (mods.shift) {
    const from = state.anchor && ids.includes(state.anchor) ? state.anchor : id;
    const block = range(ids, from, id);
    const next = mods.toggle ? new Set([...state.selected, ...block]) : new Set(block);
    return { selected: next, anchor: from, active: id };
  }
  if (mods.toggle) {
    const next = new Set(state.selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return { selected: next, anchor: id, active: id };
  }
  return { selected: new Set([id]), anchor: id, active: id };
}

/** Move the cursor only (Ctrl+Arrow). */
export function moveCursor(state: SelectionState, id: string): SelectionState {
  return { ...state, active: id };
}

export function selectAll(state: SelectionState, ids: readonly string[]): SelectionState {
  return { selected: new Set(ids), anchor: ids[0] ?? null, active: state.active ?? ids[0] ?? null };
}

export function clearSelection(state: SelectionState): SelectionState {
  return { selected: new Set(), anchor: null, active: state.active };
}

/**
 * Drop selected ids that no longer exist (after a delete or a filter). When the keyboard cursor's row is gone and the
 * previous order is known, the cursor moves to the row that took its place (the next one, or the last one before it).
 */
export function prune(
  state: SelectionState,
  ids: readonly string[],
  previous?: readonly string[],
): SelectionState {
  const live = new Set(ids);
  let changed = false;
  const next = new Set<string>();
  for (const id of state.selected) {
    if (live.has(id)) next.add(id);
    else changed = true;
  }
  let active = state.active && live.has(state.active) ? state.active : null;
  if (state.active && !active && previous) active = neighbour(state.active, previous, live);
  const anchor = state.anchor && live.has(state.anchor) ? state.anchor : null;
  if (!changed && active === state.active && anchor === state.anchor) return state;
  return { selected: next, anchor, active };
}

function neighbour(
  gone: string,
  previous: readonly string[],
  live: ReadonlySet<string>,
): string | null {
  const at = previous.indexOf(gone);
  if (at < 0) return null;
  for (let i = at + 1; i < previous.length; i++)
    if (live.has(previous[i] as string)) return previous[i] as string;
  for (let i = at - 1; i >= 0; i--)
    if (live.has(previous[i] as string)) return previous[i] as string;
  return null;
}

export interface UseSelection {
  state: SelectionState;
  pick: (id: string, mods?: Modifiers) => void;
  moveCursor: (id: string) => void;
  selectAll: () => void;
  clear: () => void;
  set: (next: SelectionState) => void;
}

export function useSelection(ids: readonly string[]): UseSelection {
  const [model, setModel] = useState<{ sel: SelectionState; ids: readonly string[] }>({
    sel: EMPTY_SELECTION,
    ids,
  });
  // The list changed: prune now, while the previous order is still known, so the cursor can move to a neighbour.
  let current = model;
  if (model.ids !== ids) {
    current = { sel: prune(model.sel, ids, model.ids), ids };
    setModel(current);
  }
  const state = current.sel;
  const update = useCallback(
    (fn: (s: SelectionState, ids: readonly string[]) => SelectionState) =>
      setModel((m) => ({ ...m, sel: fn(m.sel, m.ids) })),
    [],
  );
  return {
    state,
    pick: useCallback((id, mods) => update((s, all) => pick(s, all, id, mods)), [update]),
    moveCursor: useCallback((id) => update((s) => moveCursor(s, id)), [update]),
    selectAll: useCallback(() => update((s, all) => selectAll(s, all)), [update]),
    clear: useCallback(() => update((s) => clearSelection(s)), [update]),
    set: useCallback((next) => update(() => next), [update]),
  };
}
