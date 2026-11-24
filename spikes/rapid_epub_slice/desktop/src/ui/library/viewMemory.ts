/**
 * What a library list remembers while the app runs, so leaving its screen and coming back finds the same rows
 * selected and the same place in the list. Opt-in per list through `LibraryView`'s `stateKey`.
 */
export interface RememberedView {
  selected: string[];
  anchor: string | null;
  active: string | null;
  scrollTop: number;
}

const memory = new Map<string, RememberedView>();

export function recallView(key: string): RememberedView | undefined {
  return memory.get(key);
}

export function rememberView(key: string, patch: Partial<RememberedView>): void {
  const cur = memory.get(key) ?? { selected: [], anchor: null, active: null, scrollTop: 0 };
  memory.set(key, { ...cur, ...patch });
}

export function forgetViews(): void {
  memory.clear();
}
