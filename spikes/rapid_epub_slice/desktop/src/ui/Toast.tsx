import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Icon } from './icons';
import type { IconName } from './icons';
import { IconButton } from './IconButton';
import { Button } from './Button';
import { cx } from './cx';
import type { Tone } from './Badge';

export const MAX_TOASTS = 3;
export const UNDO_DURATION_MS = 8000;

export interface ToastOptions {
  title: string;
  description?: string;
  tone?: Exclude<Tone, 'accent'>;
  /**
   * Adds an Undo button. Reversible deletes use this (8 s). Return the promise of an async undo: a failure is then
   * reported in a toast of its own instead of being lost.
   */
  onUndo?: () => unknown;
  /** A button of its own, for example Retry. Closes the toast; a failure of the action is the caller's to report. */
  action?: { label: string; onClick: () => unknown };
  durationMs?: number;
  id?: string;
}

export interface ToastItem extends Required<Pick<ToastOptions, 'title' | 'tone' | 'durationMs'>> {
  id: string;
  description?: string;
  onUndo?: () => unknown;
  action?: ToastOptions['action'];
  createdAt: number;
  /** Changes each time the toast is issued, so a repeat of the same id restarts its timer. */
  version: number;
}

let items: ToastItem[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/**
 * At most MAX_TOASTS stay on screen, oldest out first. A toast with an Undo is never pushed out early (the user has
 * 8 seconds to take the action back), so a run of Undo toasts may briefly exceed the limit. The newest always stays.
 */
function keepRoom(list: ToastItem[]): ToastItem[] {
  let over = list.length - MAX_TOASTS;
  if (over <= 0) return list;
  return list.filter((t, i) => {
    if (over > 0 && !t.onUndo && !t.action && i < list.length - 1) {
      over -= 1;
      return false;
    }
    return true;
  });
}

export function toast(opts: ToastOptions): string {
  const id = opts.id ?? `toast-${++seq}`;
  const item: ToastItem = {
    id,
    title: opts.title,
    description: opts.description,
    tone: opts.tone ?? 'neutral',
    onUndo: opts.onUndo,
    action: opts.action,
    durationMs: opts.durationMs ?? (opts.onUndo ? UNDO_DURATION_MS : opts.action ? 12000 : 5000),
    createdAt: Date.now(),
    version: ++seq,
  };
  items = keepRoom([...items.filter((t) => t.id !== id), item]);
  emit();
  return id;
}

/** Convenience for the common "Moved to Trash. Undo" toast. */
export function toastUndo(title: string, onUndo: () => unknown): string {
  return toast({ title, onUndo });
}

export function dismissToast(id: string): void {
  items = items.filter((t) => t.id !== id);
  emit();
}

export function clearToasts(): void {
  items = [];
  emit();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
const snapshot = () => items;

export function useToasts(): readonly ToastItem[] {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

const TONE_ICON: Record<string, IconName | undefined> = {
  success: 'success',
  warning: 'warning',
  danger: 'error',
  info: 'info',
};

function runUndo(undo: ToastItem['onUndo']): void {
  const failed = (e: unknown) =>
    toast({
      title: 'Could not undo',
      description: e instanceof Error ? e.message : undefined,
      tone: 'danger',
    });
  try {
    void Promise.resolve(undo?.()).catch(failed);
  } catch (e) {
    failed(e);
  }
}

/**
 * Undo the newest toast that offers one (Ctrl+Z after a delete, the way Undo on the toast itself works). Returns whether
 * there was one on screen, so the key router can tell "undone" from "nothing to undo here".
 */
export function undoLatestToast(): boolean {
  const item = [...items].reverse().find((t) => t.onUndo);
  if (!item) return false;
  dismissToast(item.id);
  runUndo(item.onUndo);
  return true;
}

function ToastView({ item }: { item: ToastItem }) {
  const [paused, setPaused] = useState(false);
  const remaining = useRef(item.durationMs);
  const startedAt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (paused) return;
    startedAt.current = Date.now();
    timer.current = setTimeout(() => dismissToast(item.id), remaining.current);
    return () => {
      if (timer.current) clearTimeout(timer.current);
      remaining.current = Math.max(0, remaining.current - (Date.now() - startedAt.current));
    };
  }, [paused, item.id]);

  const iconName = TONE_ICON[item.tone];
  return (
    <li
      className={cx('sp-toast', `sp-toast--${item.tone}`)}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
    >
      {iconName ? <Icon name={iconName} size={18} className="sp-toast__icon" /> : null}
      <div className="sp-toast__text" role={item.tone === 'danger' ? 'alert' : undefined}>
        <p className="sp-toast__title">{item.title}</p>
        {item.description ? <p className="sp-toast__desc">{item.description}</p> : null}
      </div>
      {item.onUndo ? (
        <Button
          size="sm"
          variant="ghost"
          className="sp-toast__undo"
          onClick={() => {
            dismissToast(item.id);
            runUndo(item.onUndo);
          }}
        >
          Undo
        </Button>
      ) : null}
      {item.action ? (
        <Button
          size="sm"
          variant="ghost"
          className="sp-toast__undo"
          onClick={() => {
            dismissToast(item.id);
            void item.action?.onClick();
          }}
        >
          {item.action.label}
        </Button>
      ) : null}
      <IconButton icon="close" label="Close" size="sm" onClick={() => dismissToast(item.id)} />
      <span
        className="sp-toast__progress"
        aria-hidden="true"
        style={{
          animationDuration: `${item.durationMs}ms`,
          animationPlayState: paused ? 'paused' : 'running',
        }}
      />
    </li>
  );
}

/** Mount once near the root. Toasts stack at the top centre of the content area (clear of the sidebar, page tabs and strips), newest last. */
export function Toaster() {
  const list = useToasts();
  return (
    <section aria-label="Notifications" className="sp-toaster">
      {/* Polite for most; a danger toast marks its own text as an alert. The live region also keeps toasts reachable
          while a dialog hides the rest of the page. */}
      <div aria-live="polite">
        <ul className="sp-toaster__list">
          {list.map((t) => (
            <ToastView key={`${t.id}:${t.version}`} item={t} />
          ))}
        </ul>
      </div>
    </section>
  );
}
