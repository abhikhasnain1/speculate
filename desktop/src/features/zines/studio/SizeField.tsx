// The font size control, once: minus, a number box in points, plus. Any size from 1 to 999 pt can be typed, decimals
// included; plus and minus move one point from the current value. Used by the text format bar (for the frame or the
// selected words) and by the composition and context toolbars (for the frame).
import { useRef, useState } from 'react';
import type { KeyboardEvent, MutableRefObject } from 'react';
import { formatPt } from '../units';
import { TBtn } from './ui';

export interface SizeFieldControl {
  /** The size to show, in points (null when the selection mixes sizes), with a note such as "fitted". */
  value: number | null;
  note?: string;
  /** Apply a size typed by the person, in points. */
  set: (pt: number) => void;
  /** Move one point up or down. */
  step: (dir: 1 | -1) => void;
}

export function SizeField({
  control,
  hideNote,
  commitRef,
  onEnter,
}: {
  control: SizeFieldControl;
  hideNote?: boolean;
  /** Filled with a function that applies what is typed now: the host calls it before a button takes the click. */
  commitRef?: MutableRefObject<(() => void) | null>;
  /** After Enter: hand the focus back (to the words, or nowhere). */
  onEnter?: (input: HTMLInputElement) => void;
}) {
  const [draft, setDraftState] = useState<string | null>(null);
  // The draft also lives in a ref: a blur (focus taken by a closing popover, a click elsewhere) can land before React
  // has re-rendered, and must still see what was typed.
  const draftRef = useRef<string | null>(null);
  const setDraft = (v: string | null) => {
    draftRef.current = v;
    setDraftState(v);
  };
  const commit = () => {
    const typed = draftRef.current;
    setDraft(null);
    if (typed === null) return;
    const n = Number.parseFloat(typed.replace(',', '.'));
    if (Number.isFinite(n)) control.set(n);
  };
  if (commitRef) commitRef.current = commit;
  const shown = draft ?? (control.value === null ? '–' : formatPt(control.value));
  return (
    <div className="studio-size" role="group" aria-label="Font size" data-testid="font-size-unit">
      <TBtn label="Smaller" icon="minus" shortcut="Mod+[" onClick={() => control.step(-1)} />
      <span className="studio-size__field">
        <input
          className="studio-size__input"
          aria-label="Font size in points"
          inputMode="decimal"
          value={shown}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
              onEnter?.(e.currentTarget);
            } else if (e.key === 'Escape') {
              setDraft(null);
            } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              setDraft(null);
              control.step(e.key === 'ArrowUp' ? 1 : -1);
            }
          }}
        />
      </span>
      <TBtn label="Larger" icon="plus" shortcut="Mod+]" onClick={() => control.step(1)} />
      {control.note && !hideNote ? (
        <span className="studio-size__note" title={`${control.note} size`}>
          {control.note}
        </span>
      ) : null}
    </div>
  );
}
