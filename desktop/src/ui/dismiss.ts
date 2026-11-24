import { useState } from 'react';

/**
 * The dismissal policy for persistent surfaces (dialogs, sheets).
 *
 * - Escape closes the topmost one, as on every platform (WAI-ARIA dialog pattern).
 * - A surface that holds unsaved input declares it with `dirty`: Escape then asks "Discard changes?" first.
 * - While an action is running (`busy`: saving, importing) Escape does nothing.
 * - A click outside never closes a dialog or sheet (it is not a way to lose work by accident).
 *
 * Small transient surfaces (menus, selects, popovers, tooltips, context menus, the command palette) close with Escape
 * or an outside click as usual. Radix routes Escape to the topmost layer, so a menu inside a dialog closes first.
 */
export function keepOpen(event: Event): void {
  event.preventDefault();
}

/** Spread on a Radix `Dialog.Content`: the outside-interaction half of the policy. */
export const PERSISTENT_SURFACE = {
  onPointerDownOutside: keepOpen,
  onFocusOutside: keepOpen,
  onInteractOutside: keepOpen,
} as const;

export interface EscapeRule {
  /** Pass to `Dialog.Content`'s `onEscapeKeyDown`. */
  onEscapeKeyDown: (event: KeyboardEvent) => void;
  /** The "Discard changes?" question is showing. */
  asking: boolean;
  setAsking: (asking: boolean) => void;
}

export function useEscapeRule(opts: { dirty?: boolean; busy?: boolean }): EscapeRule {
  const [asking, setAsking] = useState(false);
  return {
    asking,
    setAsking,
    onEscapeKeyDown: (event) => {
      if (opts.busy) {
        event.preventDefault();
      } else if (opts.dirty) {
        event.preventDefault();
        setAsking(true);
      }
    },
  };
}
