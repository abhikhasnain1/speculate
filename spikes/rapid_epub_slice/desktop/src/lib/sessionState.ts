import { useState } from 'react';

const sessionMemory = new Map<string, unknown>();

/**
 * State that lives for the length of the session, per key: a screen's search text, sort order and filters, so
 * leaving the screen and coming back finds them as they were. (Unlike `useStoredState` it is forgotten on relaunch.)
 */
export function useSessionState<T>(key: string, initial: T): [T, (v: T | ((cur: T) => T)) => void] {
  const [v, setV] = useState<T>(() =>
    sessionMemory.has(key) ? (sessionMemory.get(key) as T) : initial,
  );
  const set = (next: T | ((cur: T) => T)) => {
    const cur = (sessionMemory.has(key) ? sessionMemory.get(key) : initial) as T;
    const value = typeof next === 'function' ? (next as (cur: T) => T)(cur) : next;
    sessionMemory.set(key, value);
    setV(value);
  };
  return [v, set];
}

/** Forget every remembered screen state (after a backup replaced the library). */
export function resetSessionState(): void {
  sessionMemory.clear();
}
