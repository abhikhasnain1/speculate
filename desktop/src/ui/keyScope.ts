// Who owns the standard editing keys right now? The one rule the whole app follows:
//   - in a text field (or a text being edited) the field's own behaviour wins: its undo, its clipboard, its select all;
//   - in an open menu, dialog, sheet or popup, the popup owns the keys;
//   - everywhere else (focus on a button, a toolbar, a panel, the page body) the space's own commands apply:
//     its undo and redo, and the selection's delete and select all.
// This file only answers "is it a field?" and "is something open?"; the shell's key router (src/shell/editKeys.ts) and the
// studio's own scope (features/zines/studio/scope.ts) both ask it, so they cannot drift apart.

/** The standard editing commands a Windows user brings with them. Cut, copy and paste ride on the browser's clipboard events. */
export type EditCommand = 'undo' | 'redo' | 'selectAll' | 'delete';

type KeyLike = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>;

/** Input types that take typed text (everything else, such as a checkbox or a slider, is a button to the keyboard). */
const TEXT_INPUT_TYPES = new Set([
  '',
  'text',
  'search',
  'email',
  'url',
  'tel',
  'password',
  'number',
  'date',
  'datetime-local',
  'month',
  'time',
  'week',
]);

/**
 * True where the element's own editing behaviour must be left alone: a text input, a textarea, a rich-text editor
 * (contenteditable), or a combobox. A checkbox, radio, slider, button or colour swatch is not a field.
 */
export function ownsEditKeys(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') return TEXT_INPUT_TYPES.has((target as HTMLInputElement).type);
  const role = target.getAttribute('role');
  if (role === 'textbox' || role === 'searchbox') {
    // A text box that cannot be typed in (Compose's sheet while swapping words) leaves the keys to the screen.
    return (
      target.getAttribute('contenteditable') !== 'false' &&
      target.getAttribute('aria-readonly') !== 'true'
    );
  }
  return role === 'combobox' || role === 'spinbutton';
}

/**
 * A menu, dialog, alert dialog, sheet or listbox popup is open and owns the keyboard. Always-visible listboxes (the studio's
 * Layers list) are part of the page, not a popup. The non-modal Compose Effects drawer sits beside the sheet and does
 * not take the keys.
 */
export function popupOpen(root: ParentNode = document): boolean {
  const popups = root.querySelectorAll(
    '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]',
  );
  for (const el of popups) {
    if (el.closest('.studio-layers, .cmp-fx')) continue;
    if (el.getAttribute('data-state') === 'closed') continue;
    if (el instanceof HTMLElement && el.hidden) continue;
    return true;
  }
  return false;
}

/** Which standard editing command is this key press, if any? Chords only; Backspace is Delete too. */
export function editCommandOf(e: KeyLike): EditCommand | null {
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (mod && !e.altKey) {
    if (key === 'z') return e.shiftKey ? 'redo' : 'undo';
    if (key === 'y' && !e.shiftKey) return 'redo';
    if (key === 'a' && !e.shiftKey) return 'selectAll';
    return null;
  }
  if (!mod && !e.altKey && !e.shiftKey && (key === 'Delete' || key === 'Backspace'))
    return 'delete';
  return null;
}
