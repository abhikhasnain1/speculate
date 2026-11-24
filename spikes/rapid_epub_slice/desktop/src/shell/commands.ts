import { useEffect, useId, useRef, useSyncExternalStore } from 'react';
import type { Command } from '../ui';
import { prefsStore } from './prefs';

/**
 * The command registry. Screens call `useCommands([...])`; the palette, the shortcut sheet and the global key
 * handler all read from here, so nothing can drift. Owners are keyed so a screen's commands vanish on unmount.
 */
const owners = new Map<string, readonly Command[]>();
const listeners = new Set<() => void>();
let snapshot: readonly Command[] = [];
let signature = '';

function sig(cmds: readonly Command[]): string {
  return cmds
    .map(
      (c) => `${c.id}|${c.title}|${c.section ?? ''}|${c.shortcut ?? ''}|${c.disabledReason ?? ''}`,
    )
    .join('\n');
}

function rebuild(): void {
  const all = [...owners.values()].flat();
  // later registrations (a screen) override earlier ones (the shell) with the same id
  const byId = new Map<string, Command>();
  for (const c of all) byId.set(c.id, c);
  const next = [...byId.values()];
  const nextSig = sig(next);
  snapshot = next;
  if (nextSig !== signature) {
    signature = nextSig;
    listeners.forEach((l) => l());
  }
}

export function registerCommands(owner: string, cmds: readonly Command[]): () => void {
  owners.set(owner, cmds);
  rebuild();
  return () => {
    owners.delete(owner);
    rebuild();
  };
}

export function getCommands(): readonly Command[] {
  return snapshot;
}

export function useAllCommands(): readonly Command[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snapshot,
    () => snapshot,
  );
}

/** Register commands for the lifetime of the calling component. Pass a fresh array each render if you like. */
export function useCommands(cmds: readonly Command[] | undefined): void {
  const owner = useId();
  const latest = useRef(cmds ?? []);
  latest.current = cmds ?? [];
  // `run`/`when` always call the newest closure without re-registering.
  const proxied = (latest.current ?? []).map((c) => ({
    ...c,
    run: () => latest.current.find((x) => x.id === c.id)?.run(),
    when: c.when ? () => latest.current.find((x) => x.id === c.id)?.when?.() ?? false : undefined,
  }));
  const key = sig(latest.current);
  useEffect(() => {
    return registerCommands(owner, proxied);
    // re-register only when the visible shape of the commands changes
  }, [owner, key]);
}

/** Visible commands (honours `when`). */
export function visibleCommands(all: readonly Command[]): Command[] {
  return all.filter((c) => (c.when ? c.when() : true));
}

/** Commands that open the palette itself never appear under "Recent commands". */
export const NOT_RECENT: ReadonlySet<string> = new Set(['view.palette', 'view.search']);

export function runCommand(cmd: Command): void {
  if (cmd.disabledReason) return;
  if (NOT_RECENT.has(cmd.id)) {
    void cmd.run();
    return;
  }
  const recent = [cmd.id, ...prefsStore.get().recentCommandIds.filter((id) => id !== cmd.id)].slice(
    0,
    8,
  );
  prefsStore.set({ recentCommandIds: recent });
  void cmd.run();
}

// ---- shortcuts ------------------------------------------------------------------------------------------------

export interface ParsedChord {
  mod: boolean;
  shift: boolean;
  alt: boolean;
  key: string;
}

export function parseChord(shortcut: string): ParsedChord {
  const parts = shortcut.split('+').map((p) => p.trim());
  const key = (parts.pop() ?? '').toLowerCase();
  const lower = parts.map((p) => p.toLowerCase());
  return {
    mod: lower.includes('mod') || lower.includes('ctrl') || lower.includes('cmd'),
    shift: lower.includes('shift'),
    alt: lower.includes('alt'),
    key: key === 'esc' ? 'escape' : key,
  };
}

export function chordMatches(e: KeyboardEvent, c: ParsedChord): boolean {
  const mod = e.ctrlKey || e.metaKey;
  if (c.mod !== mod || c.alt !== e.altKey) return false;
  const key = e.key.toLowerCase();
  // Shift is implicit in characters like "?" and "|"; only enforce it for letters and named keys.
  if (key.length > 1 || /[a-z0-9]/.test(key)) {
    if (c.shift !== e.shiftKey) return false;
  }
  return key === c.key;
}

export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return (
    el.isContentEditable ||
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'SELECT'
  );
}

/** Binds every registered command's shortcut. Chords with Mod work everywhere; bare keys not while typing. */
export function bindGlobalShortcuts(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    for (const cmd of visibleCommands(getCommands())) {
      if (!cmd.shortcut) continue;
      const chord = parseChord(cmd.shortcut);
      if (!chord.mod && isTypingTarget(e.target)) continue;
      if (chordMatches(e, chord)) {
        e.preventDefault();
        runCommand(cmd);
        return;
      }
    }
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}

/**
 * Run the visible command bound to this chord, as if the keys were pressed. The Edit menu uses it so that Undo, Redo and
 * Select all act on the screen in front (the studio's frames) and only fall back to the focused field when no command
 * wants them (a text box has focus, a dialog is open).
 */
export function runCommandForChord(chord: string): boolean {
  const want = parseChord(chord);
  for (const cmd of visibleCommands(getCommands())) {
    if (!cmd.shortcut || cmd.disabledReason) continue;
    const c = parseChord(cmd.shortcut);
    if (c.mod === want.mod && c.shift === want.shift && c.alt === want.alt && c.key === want.key) {
      runCommand(cmd);
      return true;
    }
  }
  return false;
}
