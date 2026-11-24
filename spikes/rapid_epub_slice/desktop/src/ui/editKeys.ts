import { useEffect, useId, useRef } from 'react';
import { editCommandOf, ownsEditKeys, popupOpen } from './keyScope';
import type { EditCommand } from './keyScope';
import { undoLatestToast } from './Toast';

/**
 * The key router (shell binds it once, screens register handlers) for the standard editing keys: Ctrl+Z (undo), Ctrl+Y and Ctrl+Shift+Z (redo), Ctrl+A (select all),
 * Delete and Backspace (delete). One rule for the whole app:
 *
 *   - in a text field, a text being edited or a combobox the field's own behaviour wins (the router steps aside);
 *   - while a menu, dialog, sheet or popup is open it owns the keys (the router steps aside);
 *   - everywhere else, including with focus on a button, a toolbar, a panel or the page body, the newest space that
 *     registered a handler for the command gets it, then the next, and so on.
 *
 * A screen registers what its space can do with `useEditKeys({ undo, redo, selectAll, delete })`; a handler returns true
 * when it did something and false to pass. Cut, copy and paste are not routed: they ride on the browser's own clipboard
 * events, which a screen (the zine studio) listens to directly, so the system clipboard stays in play.
 * The zine studio's frame commands come from the command registry (src/shell/commands.ts) and run before the router.
 */
export type EditHandler = (e: KeyboardEvent | null) => boolean;
export type EditHandlers = Partial<Record<EditCommand, EditHandler>>;

const stack: { owner: string; handlers: EditHandlers }[] = [];

export function registerEditKeys(owner: string, handlers: EditHandlers): () => void {
  stack.push({ owner, handlers });
  return () => {
    const i = stack.findIndex((s) => s.owner === owner);
    if (i >= 0) stack.splice(i, 1);
  };
}

/**
 * Run an editing command on the newest handler that takes it. The last resort for Undo is the newest "Undo" toast (the
 * Undo of a delete). With no key event (the app's Edit menu), a focused text field keeps the command.
 */
export function runEditCommand(cmd: EditCommand, e: KeyboardEvent | null = null): boolean {
  if (!e && ownsEditKeys(document.activeElement)) return false;
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i]!.handlers[cmd]?.(e)) return true;
  }
  return cmd === 'undo' ? undoLatestToast() : false;
}

/** Binds the router to the window. Handlers that already took the key (they called preventDefault) are not asked again. */
export function bindEditKeys(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    const cmd = editCommandOf(e);
    if (!cmd) return;
    if (ownsEditKeys(e.target) || popupOpen()) return;
    if (runEditCommand(cmd, e)) e.preventDefault();
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}

/** Register editing handlers for the life of the calling component. The newest registration is asked first. */
export function useEditKeys(handlers: EditHandlers): void {
  const owner = useId();
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    const call =
      (cmd: EditCommand): EditHandler =>
      (e) =>
        latest.current[cmd]?.(e) ?? false;
    return registerEditKeys(owner, {
      undo: call('undo'),
      redo: call('redo'),
      selectAll: call('selectAll'),
      delete: call('delete'),
    });
  }, [owner]);
}
