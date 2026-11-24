import * as RD from '@radix-ui/react-dialog';
import type { ReactElement, ReactNode } from 'react';
import { IconButton } from './IconButton';
import { cx } from './cx';
import { PERSISTENT_SURFACE, keepOpen, useEscapeRule } from './dismiss';
import { usePortalContainer } from './theme';
import { DiscardChanges, focusFirstField } from './Dialog';

export interface SheetProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  trigger?: ReactElement;
  title: string;
  description?: ReactNode;
  side?: 'right' | 'left';
  children?: ReactNode;
  footer?: ReactNode;
  /** Width in px. */
  width?: number;
  /** Non-modal sheets (the Effects drawer) leave the canvas interactive. */
  modal?: boolean;
  className?: string;
  /** Holds unsaved input: Escape asks "Discard changes?" before closing. */
  dirty?: boolean;
  /** An action is running (saving, importing): Escape does nothing. */
  busy?: boolean;
}

/** A side drawer. */
export function Sheet({
  open,
  onOpenChange,
  trigger,
  title,
  description,
  side = 'right',
  children,
  footer,
  width = 380,
  modal = true,
  className,
  dirty,
  busy,
}: SheetProps) {
  const container = usePortalContainer();
  const escape = useEscapeRule({ dirty, busy });
  return (
    <>
      <RD.Root open={open} onOpenChange={onOpenChange} modal={modal}>
        {trigger ? <RD.Trigger asChild>{trigger}</RD.Trigger> : null}
        <RD.Portal container={container}>
          {modal ? <RD.Overlay className="sp-overlay" /> : null}
          <RD.Content
            className={cx('sp-sheet', `sp-sheet--${side}`, className)}
            style={{ width }}
            onOpenAutoFocus={focusFirstField}
            tabIndex={-1}
            {...PERSISTENT_SURFACE}
            // A non-modal sheet (the Effects drawer) leaves the canvas interactive: Escape belongs to the canvas (word panel,
          // focus mode), so the drawer closes only through its own Close button.
          onEscapeKeyDown={modal ? escape.onEscapeKeyDown : keepOpen}
          >
            <div className="sp-sheet__head">
              <RD.Title className="sp-sheet__title t-title">{title}</RD.Title>
              <RD.Close asChild>
                <IconButton icon="close" label="Close" />
              </RD.Close>
            </div>
            {description ? (
              <RD.Description className="sp-sheet__desc">{description}</RD.Description>
            ) : null}
            <div className="sp-sheet__body">{children}</div>
            {footer ? <div className="sp-sheet__foot">{footer}</div> : null}
          </RD.Content>
        </RD.Portal>
      </RD.Root>
      {dirty ? (
        <DiscardChanges
          open={escape.asking}
          onOpenChange={escape.setAsking}
          onDiscard={() => onOpenChange?.(false)}
        />
      ) : null}
    </>
  );
}
