import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Icon } from './icons';
import { cx } from './cx';

export interface InlineEditProps {
  value: string;
  /** Called on Enter or blur with a changed value. May return a promise; the draft shows optimistically meanwhile. */
  onCommit: (next: string) => void | Promise<unknown>;
  /** Accessible name, e.g. "Title". */
  label: string;
  placeholder?: string;
  multiline?: boolean;
  /** Return an error message to block the commit. */
  validate?: (next: string) => string | null;
  /** Typography class for both display and edit states, e.g. "t-title". */
  textClassName?: string;
  className?: string;
  disabled?: boolean;
}

type Phase = 'idle' | 'editing' | 'saving' | 'error';

/** Text until hovered or focused. Click to edit; Enter or blur saves; Esc cancels. */
export function InlineEdit({
  value,
  onCommit,
  label,
  placeholder = 'Add…',
  multiline,
  validate,
  textClassName,
  className,
  disabled,
}: InlineEditProps) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [draft, setDraft] = useState(value);
  const [shown, setShown] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const errId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const cancelled = useRef(false);
  // Set when the keyboard ended the edit (Enter, Escape): focus goes back to the display button, or to the field if
  // the save failed. A blur never moves focus, the user has already put it somewhere else.
  const keyboard = useRef(false);
  // Set when Enter started the commit, so a failure keeps the field open instead of closing it.
  const entered = useRef(false);

  useEffect(() => {
    if (phase === 'idle') setShown(value);
  }, [value, phase]);
  useEffect(() => {
    if (phase === 'editing') {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else if (phase === 'error') {
      if (entered.current) inputRef.current?.focus();
    } else if (keyboard.current) {
      keyboard.current = false;
      buttonRef.current?.focus();
    }
  }, [phase]);

  const start = () => {
    if (disabled) return;
    cancelled.current = false;
    entered.current = false;
    setDraft(shown);
    setError(null);
    setPhase('editing');
  };

  // After Enter the field stays open on the error so the value can be fixed. After a blur the user has moved on, so
  // the field closes on the saved value and the error stays beside it.
  const fail = (message: string) => {
    setError(message);
    if (entered.current) {
      setPhase('error');
    } else {
      setDraft(shown);
      setPhase('idle');
    }
  };

  const commit = async () => {
    if (cancelled.current) return;
    const next = draft.trim();
    if (next === shown) {
      setPhase('idle');
      return;
    }
    const problem = validate?.(next) ?? null;
    if (problem) {
      fail(problem);
      return;
    }
    const previous = shown;
    setShown(next); // optimistic
    setPhase('saving');
    try {
      await onCommit(next);
      setPhase('idle');
    } catch (e) {
      setShown(previous);
      setDraft(next);
      fail(e instanceof Error ? e.message : 'Could not save');
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancelled.current = true;
      keyboard.current = true;
      setError(null);
      setPhase('idle');
    } else if (e.key === 'Enter' && (!multiline || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      keyboard.current = true;
      entered.current = true;
      void commit();
    }
  };

  // After an error a blur gives up: the draft is dropped and the field closes on the saved value. Committing again
  // would only show the same error until the user managed to click somewhere that is not another field.
  const onBlur = () => {
    if (phase === 'error') {
      cancelled.current = true;
      setDraft(shown);
      setError(null);
      setPhase('idle');
      return;
    }
    void commit();
  };

  const editing = phase === 'editing' || phase === 'error';
  const Field = multiline ? 'textarea' : 'input';

  return (
    <span
      className={cx('sp-inline', multiline && 'sp-inline--multi', className)}
      data-phase={phase}
    >
      {editing ? (
        <Field
          ref={inputRef as never}
          className={cx('sp-inline__field', textClassName)}
          value={draft}
          aria-label={label}
          aria-invalid={phase === 'error' || undefined}
          aria-describedby={error ? errId : undefined}
          placeholder={placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={onBlur}
          onKeyDown={onKeyDown}
          rows={multiline ? 3 : undefined}
        />
      ) : (
        <button
          type="button"
          ref={buttonRef}
          className={cx('sp-inline__text', textClassName, !shown && 'sp-inline__text--empty')}
          aria-label={`${label}: ${shown || 'empty'}. Edit`}
          disabled={disabled}
          onClick={start}
          onKeyDown={(e) => {
            if (e.key === 'F2') start();
          }}
        >
          <span>{shown || placeholder}</span>
          <Icon name="edit" size={14} className="sp-inline__pencil" />
        </button>
      )}
      {phase === 'saving' ? (
        <span className="sp-inline__status t-meta" role="status">
          Saving…
        </span>
      ) : null}
      {error ? (
        <span id={errId} className="sp-inline__error t-meta" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}
