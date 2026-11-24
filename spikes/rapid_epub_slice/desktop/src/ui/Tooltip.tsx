import * as RT from '@radix-ui/react-tooltip';
import type { ReactElement, ReactNode } from 'react';
import { Kbd } from './Kbd';
import { usePortalContainer } from './theme';

export interface TooltipProps {
  /** Short label. */
  content: ReactNode;
  /** Shortcut keycaps, e.g. "Mod+K". */
  shortcut?: string;
  /** When set the control is unavailable and this says why. */
  disabledReason?: string;
  side?: 'top' | 'right' | 'bottom' | 'left';
  delayMs?: number;
  children: ReactElement;
}

export function Tooltip({
  content,
  shortcut,
  disabledReason,
  side = 'top',
  delayMs = 350,
  children,
}: TooltipProps) {
  const container = usePortalContainer();
  return (
    <RT.Provider delayDuration={delayMs} skipDelayDuration={200}>
      <RT.Root>
        <RT.Trigger asChild>{children}</RT.Trigger>
        <RT.Portal container={container}>
          <RT.Content className="sp-tooltip" side={side} sideOffset={6} collisionPadding={8}>
            <span className="sp-tooltip__row">
              <span>{content}</span>
              {shortcut ? <Kbd shortcut={shortcut} /> : null}
            </span>
            {disabledReason ? <span className="sp-tooltip__reason">{disabledReason}</span> : null}
          </RT.Content>
        </RT.Portal>
      </RT.Root>
    </RT.Provider>
  );
}
