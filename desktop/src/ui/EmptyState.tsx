import type { ReactNode } from 'react';
import { Button } from './Button';
import { Icon } from './icons';
import { Illustration } from './Illustration';
import type { IllustrationKind } from './Illustration';
import { cx } from './cx';

export interface EmptyStateProps {
  title: string;
  description?: ReactNode;
  /** Ink illustration slot. A string picks a built-in drawing; pass a node for a custom one. */
  illustration?: IllustrationKind | ReactNode | null;
  /** Primary action (and optional secondary). */
  actions?: ReactNode;
  /** The large drop zone lives here: empty states are the only place it appears inline. */
  children?: ReactNode;
  compact?: boolean;
  className?: string;
}

const KINDS = new Set(['pages', 'orbit', 'search', 'press', 'tray']);

export function EmptyState({
  title,
  description,
  illustration = 'pages',
  actions,
  children,
  compact,
  className,
}: EmptyStateProps) {
  const art =
    typeof illustration === 'string' && KINDS.has(illustration) ? (
      <Illustration kind={illustration as IllustrationKind} />
    ) : (
      illustration
    );
  return (
    <section
      className={cx('sp-empty', compact && 'sp-empty--compact', className)}
      aria-label={title}
    >
      {art ? <div className="sp-empty__art">{art}</div> : null}
      <h2 className="sp-empty__title t-title">{title}</h2>
      {description ? <p className="sp-empty__desc">{description}</p> : null}
      {children}
      {actions ? <div className="sp-empty__actions">{actions}</div> : null}
    </section>
  );
}

export interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  /** The retry button's words ("Retry" by default). */
  retryLabel?: string;
  /** The Retry button shows it is working and refuses a second click. */
  retrying?: boolean;
  /** Less padding, for popovers, lists and dialogs. */
  compact?: boolean;
  className?: string;
}

/** Inline error with a retry. */
export function ErrorState({
  title = 'Something went wrong',
  message,
  onRetry,
  retryLabel = 'Retry',
  retrying,
  compact,
  className,
}: ErrorStateProps) {
  return (
    <section
      role="alert"
      className={cx('sp-empty sp-empty--error', compact && 'sp-empty--compact', className)}
    >
      <div className="sp-empty__art">
        <Icon name="warning" size={28} />
      </div>
      <h2 className="sp-empty__title t-title">{title}</h2>
      <p className="sp-empty__desc">{message}</p>
      {onRetry ? (
        <div className="sp-empty__actions">
          <Button variant="secondary" icon="refresh" loading={retrying} onClick={onRetry}>
            {retryLabel}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
