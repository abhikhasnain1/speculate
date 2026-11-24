import * as RP from '@radix-ui/react-popover';
import type { ReactElement, ReactNode } from 'react';
import { cx } from './cx';
import { usePortalContainer } from './theme';

export interface PopoverProps {
  trigger: ReactElement;
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  /** Accessible name for the popover panel. */
  label?: string;
  className?: string;
  /**
   * Where focus goes on open: the first control (default), or the panel itself, for panels of icon buttons whose
   * tooltip would otherwise open at once and take the first Escape.
   */
  initialFocus?: 'first' | 'panel';
  /** Where focus goes on close. By default it returns to the trigger; preventDefault and move it yourself to send it elsewhere. */
  onCloseAutoFocus?: (e: Event) => void;
}

export function Popover({
  trigger,
  children,
  open,
  onOpenChange,
  side = 'bottom',
  align = 'start',
  label,
  className,
  initialFocus = 'first',
  onCloseAutoFocus,
}: PopoverProps) {
  const container = usePortalContainer();
  return (
    <RP.Root open={open} onOpenChange={onOpenChange}>
      <RP.Trigger asChild>{trigger}</RP.Trigger>
      <RP.Portal container={container}>
        <RP.Content
          className={cx('sp-popover', className)}
          side={side}
          align={align}
          sideOffset={8}
          collisionPadding={8}
          aria-label={label}
          onCloseAutoFocus={onCloseAutoFocus}
          onOpenAutoFocus={
            initialFocus === 'panel'
              ? (e) => {
                  e.preventDefault();
                  (e.currentTarget as HTMLElement).focus({ preventScroll: true });
                }
              : undefined
          }
        >
          {children}
        </RP.Content>
      </RP.Portal>
    </RP.Root>
  );
}

export interface AnchoredPopoverProps {
  /** The element the popover points at. It is not a trigger: opening is controlled. */
  anchor: ReactElement;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  label?: string;
  className?: string;
}

/** For popovers opened programmatically (e.g. after a double-click rename). */
export function AnchoredPopover({
  anchor,
  open,
  onOpenChange,
  children,
  label,
  className,
}: AnchoredPopoverProps) {
  const container = usePortalContainer();
  return (
    <RP.Root open={open} onOpenChange={onOpenChange}>
      <RP.Anchor asChild>{anchor}</RP.Anchor>
      <RP.Portal container={container}>
        <RP.Content
          className={cx('sp-popover', className)}
          sideOffset={8}
          collisionPadding={8}
          aria-label={label}
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          {children}
        </RP.Content>
      </RP.Portal>
    </RP.Root>
  );
}
