import { useSyncExternalStore } from 'react';

/** Minimal external store (no extra dependency): `get`, `set`, `subscribe`, and a `use` hook with a selector. */
export interface Store<T> {
  get(): T;
  set(patch: Partial<T> | ((s: T) => Partial<T>)): void;
  subscribe(l: () => void): () => void;
  use<S>(selector: (s: T) => S): S;
}

export function createStore<T extends object>(initial: T, onChange?: (s: T) => void): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  const store: Store<T> = {
    get: () => state,
    set(patch) {
      const p = typeof patch === 'function' ? patch(state) : patch;
      const next = { ...state, ...p };
      if (Object.keys(p).every((k) => Object.is(state[k as keyof T], next[k as keyof T]))) return;
      state = next;
      onChange?.(state);
      listeners.forEach((l) => l());
    },
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    use(selector) {
      return useSyncExternalStore(
        store.subscribe,
        () => selector(state),
        () => selector(state),
      );
    },
  };
  return store;
}
