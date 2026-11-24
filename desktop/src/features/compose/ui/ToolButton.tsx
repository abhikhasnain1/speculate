import type { ReactNode } from 'react';
import { Button, IconButton, cx } from '../../../ui';
import type { IconName } from '../../../ui';

export interface ToolButtonProps {
  icon: IconName;
  label: string;
  shortcut?: string;
  pressed?: boolean;
  disabledReason?: string;
  /** Show the label next to the icon (there is room); otherwise it is the tooltip, with its shortcut. */
  labelled: boolean;
  small?: boolean;
  onClick: () => void;
}

/** One toolbar action: icon and visible label when the bar is wide, an icon with a tooltip and shortcut otherwise. */
export function ToolButton({
  icon,
  label,
  shortcut,
  pressed,
  disabledReason,
  labelled,
  small,
  onClick,
}: ToolButtonProps) {
  if (!labelled)
    return (
      <IconButton
        icon={icon}
        label={label}
        shortcut={shortcut}
        pressed={pressed}
        disabledReason={disabledReason}
        size={small ? 'sm' : 'md'}
        onClick={onClick}
      />
    );
  return (
    <Button
      size="sm"
      variant="ghost"
      icon={icon}
      shortcut={shortcut}
      aria-pressed={pressed}
      disabledReason={disabledReason}
      className={cx('cmp-tool', pressed && 'is-on')}
      onClick={onClick}
    >
      {label}
    </Button>
  );
}

/** A labelled cluster of related tools, set apart from its neighbours by a hairline. */
export function ToolGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="cmp-bar__group" role="group" aria-label={label}>
      {children}
    </div>
  );
}
