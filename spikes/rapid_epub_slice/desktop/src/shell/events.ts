import { useEffect } from 'react';

/**
 * A tiny shell event bus. Events that arrive while no screen is listening (a file dropped on the Welcome screen
 * before Sources has mounted) are queued per event name, and delivered to the first subscriber.
 */
export interface ShellEvents {
  /** Paths the user dropped on the window, or opened with the app. Sources subscribes to open its Import sheet. */
  'import-files': string[];
  /** Images dropped on the zine studio. */
  'add-images': string[];
}

type Name = keyof ShellEvents;
const listeners = new Map<Name, Set<(p: never) => void>>();
const pending = new Map<Name, unknown[]>();

export function emitShellEvent<K extends Name>(name: K, payload: ShellEvents[K]): void {
  const set = listeners.get(name);
  if (!set || set.size === 0) {
    pending.set(name, [...(pending.get(name) ?? []), payload]);
    return;
  }
  set.forEach((l) => (l as (p: ShellEvents[K]) => void)(payload));
}

export function onShellEvent<K extends Name>(
  name: K,
  handler: (payload: ShellEvents[K]) => void,
): () => void {
  let set = listeners.get(name);
  if (!set) {
    set = new Set();
    listeners.set(name, set);
  }
  set.add(handler as (p: never) => void);
  const queued = pending.get(name);
  if (queued?.length) {
    pending.delete(name);
    queued.forEach((p) => handler(p as ShellEvents[K]));
  }
  return () => {
    set.delete(handler as (p: never) => void);
  };
}

/** Subscribe for the lifetime of a screen. `handler` may change between renders. */
export function useShellEvent<K extends Name>(
  name: K,
  handler: (payload: ShellEvents[K]) => void,
): void {
  useEffect(() => onShellEvent(name, handler));
}

/** Test helper. */
export function resetShellEvents(): void {
  listeners.clear();
  pending.clear();
}

// Where the pointer was when files were last dragged over the window. The platform reports a drop as a list of paths
// with no position, so a screen that wants to know what the files landed on (a picture frame) asks for the last point.
let lastDrag: { x: number; y: number } | null = null;
export function noteDragPoint(x: number, y: number): void {
  lastDrag = { x, y };
}
export function lastDragPoint(): { x: number; y: number } | null {
  return lastDrag;
}
