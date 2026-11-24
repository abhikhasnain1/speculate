// Opening menus from the keyboard. Chromium turns Shift+F10 (on key down) and the Menu key (on key up) into a
// `contextmenu` event on the focused element, with button -1 and the element's position as the point. Radix
// context menus already open on that event; dropdown menus (the ... button on rows and cards) do not, so they
// listen here. Where the browser does not synthesise the event (macOS, tests), Shift+F10 is handled on key down.
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';

type KeyLike = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>;

/** Shift+F10 or the Menu (ContextMenu) key. */
export function isMenuShortcut(e: KeyLike): boolean {
  if (e.key === 'ContextMenu') return !e.ctrlKey && !e.altKey && !e.metaKey;
  return e.key === 'F10' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey;
}

/** A `contextmenu` event that came from the keyboard, not a right-click. */
export function isKeyboardContextMenu(
  e: Pick<MouseEvent, 'button' | 'clientX' | 'clientY'>,
): boolean {
  return e.button === -1 || (e.button === 0 && e.clientX === 0 && e.clientY === 0);
}

/** True for text fields, where Shift+F10 belongs to the field (spell-check menus, Compose's own word menu). */
export function isTextEntry(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
}

/** Fire a `contextmenu` event at the middle of `el`, as the browser does for Shift+F10. */
export function openContextMenuAt(el: Element): void {
  const r = el.getBoundingClientRect();
  el.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      composed: true,
      button: -1,
      clientX: Math.round(r.left + Math.min(r.width / 2, 24)),
      clientY: Math.round(r.top + Math.min(r.height / 2, 24)),
    }),
  );
}

interface Handlers<T extends Element> {
  onKeyDown: (e: ReactKeyboardEvent<T>) => void;
  onContextMenu: (e: ReactMouseEvent<T>) => void;
}

/**
 * Props for a menu trigger so Shift+F10 and the Menu key open `open()`. The event is claimed (stopped) so a
 * context menu around the trigger does not open as well.
 */
export function menuKeyHandlers<T extends Element>(open: () => void): Handlers<T> {
  return {
    onKeyDown: (e) => {
      if (e.defaultPrevented || e.key !== 'F10' || !isMenuShortcut(e.nativeEvent)) return;
      e.preventDefault(); // also stops the browser's own contextmenu event for this key press
      e.stopPropagation();
      open();
    },
    onContextMenu: (e) => {
      if (!isKeyboardContextMenu(e.nativeEvent)) return;
      e.preventDefault();
      e.stopPropagation();
      open();
    },
  };
}

/**
 * Shift+F10 on a context menu region. Chromium already turns it into a `contextmenu` event on the focused element (and
 * handlers that read state first, like Compose's word under the caret, rely on that being a real browser event), so
 * this only steps in when no such event arrives: macOS, and tests.
 */
export function contextMenuKeyDown(e: ReactKeyboardEvent<Element>): void {
  if (e.defaultPrevented || e.key !== 'F10' || !isMenuShortcut(e.nativeEvent)) return;
  if (isTextEntry(e.target)) return;
  const target = e.target instanceof Element ? e.target : e.currentTarget;
  let seen = false;
  const mark = () => {
    seen = true;
  };
  document.addEventListener('contextmenu', mark, { capture: true, once: true });
  window.setTimeout(() => {
    document.removeEventListener('contextmenu', mark, true);
    // at the focused element, as the browser would, so handlers on it see it
    if (!seen && target.isConnected) openContextMenuAt(target);
  }, 40);
}
