import { Button } from '../Button';
import { IconButton } from '../IconButton';
import { OverflowMenu, orderActions } from '../Menu';
import type { MenuAction } from '../Menu';

export interface SelectionBarProps {
  count: number;
  total: number;
  /** Bulk actions as data. The first `inline` render as buttons; the rest go in the overflow. Danger actions sort last. */
  actions: readonly MenuAction[];
  onAction: (id: string) => void;
  onClear: () => void;
  onSelectAll?: () => void;
  inline?: number;
}

/** Floats over the list while anything is selected. */
export function SelectionBar({
  count,
  total,
  actions,
  onAction,
  onClear,
  onSelectAll,
  inline = 2,
}: SelectionBarProps) {
  if (count < 1) return null;
  const ordered = orderActions(actions);
  const nonDanger = ordered.filter((a) => !a.danger);
  const shown = nonDanger.slice(0, inline);
  const overflow = ordered.filter((a) => !shown.includes(a));
  return (
    <div className="sp-selbar" role="toolbar" aria-label="Selection actions">
      <span className="sp-selbar__count" aria-live="polite">
        {count} selected
      </span>
      {count < total && onSelectAll ? (
        <Button size="sm" variant="ghost" shortcut="Mod+A" onClick={onSelectAll}>
          Select all {total}
        </Button>
      ) : null}
      <span className="sp-selbar__sep" aria-hidden="true" />
      {shown.map((a) => (
        <Button
          key={a.id}
          size="sm"
          variant="ghost"
          icon={a.icon}
          disabledReason={a.disabledReason}
          shortcut={a.shortcut}
          onClick={() => onAction(a.id)}
        >
          {a.label}
        </Button>
      ))}
      {overflow.length ? (
        <OverflowMenu
          actions={overflow}
          onAction={onAction}
          label="More selection actions"
          size="sm"
        />
      ) : null}
      <IconButton icon="close" size="sm" label="Clear selection" shortcut="Esc" onClick={onClear} />
    </div>
  );
}
