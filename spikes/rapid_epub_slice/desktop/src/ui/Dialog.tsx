import * as RD from '@radix-ui/react-dialog';
import type { ReactElement, ReactNode } from 'react';
import { Button } from './Button';
import { IconButton } from './IconButton';
import { cx } from './cx';
import { PERSISTENT_SURFACE, useEscapeRule } from './dismiss';
import { usePortalContainer } from './theme';

/** Focus the first field in a dialog, else the dialog itself. Never the close button: its tooltip would swallow the first Escape. */
export function focusFirstField(e: Event): void {
  e.preventDefault();
  const content = e.currentTarget as HTMLElement | null;
  const target =
    content?.querySelector<HTMLElement>(
      '[data-autofocus],input:not([type=hidden]),textarea,select',
    ) ?? content;
  target?.focus();
}

export interface DialogProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Optional trigger element (uncontrolled use). */
  trigger?: ReactElement;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  /** Footer actions, right aligned. */
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  /** Where focus goes when the dialog closes. Call `preventDefault()` and focus your own element to override the default. */
  onCloseAutoFocus?: (e: Event) => void;
  /** Holds unsaved input: Escape asks "Discard changes?" before closing. */
  dirty?: boolean;
  /** An action is running (saving, importing): Escape does nothing. */
  busy?: boolean;
}

export function Dialog({
  open,
  onOpenChange,
  trigger,
  title,
  description,
  children,
  footer,
  size = 'md',
  className,
  onCloseAutoFocus,
  dirty,
  busy,
}: DialogProps) {
  const container = usePortalContainer();
  const escape = useEscapeRule({ dirty, busy });
  return (
    <>
      <RD.Root open={open} onOpenChange={onOpenChange}>
        {trigger ? <RD.Trigger asChild>{trigger}</RD.Trigger> : null}
        <RD.Portal container={container}>
          <RD.Overlay className="sp-overlay" />
          <RD.Content
            className={cx('sp-dialog', `sp-dialog--${size}`, className)}
            {...(description ? {} : { 'aria-describedby': undefined })}
            {...PERSISTENT_SURFACE}
            onEscapeKeyDown={escape.onEscapeKeyDown}
            onOpenAutoFocus={focusFirstField}
            onCloseAutoFocus={onCloseAutoFocus}
            tabIndex={-1}
          >
            <div className="sp-dialog__head">
              <RD.Title className="sp-dialog__title t-title">{title}</RD.Title>
              <RD.Close asChild>
                <IconButton icon="close" label="Close" size="md" />
              </RD.Close>
            </div>
            {description ? (
              <RD.Description className="sp-dialog__desc">{description}</RD.Description>
            ) : null}
            {children ? <div className="sp-dialog__body">{children}</div> : null}
            {footer ? <div className="sp-dialog__foot">{footer}</div> : null}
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

/** "Discard changes?", asked when Escape is pressed in a dialog or sheet that holds unsaved input. */
export function DiscardChanges({
  open,
  onOpenChange,
  onDiscard,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDiscard: () => void;
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Discard changes?"
      description="What you entered here has not been saved."
      confirmLabel="Discard"
      cancelLabel="Keep editing"
      danger
      onConfirm={onDiscard}
    />
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** Irreversible actions only. Reversible ones go to Trash with an Undo toast instead. */
  danger?: boolean;
  onConfirm: () => void;
}

/** Use only for irreversible actions: reversible deletes go to Trash with an Undo toast. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  danger,
  onConfirm,
}: ConfirmDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {cancelLabel}
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            onClick={() => {
              onConfirm();
              onOpenChange(false);
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    />
  );
}
