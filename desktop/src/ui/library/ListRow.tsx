import type { MouseEvent, ReactNode } from 'react';
import { Icon } from '../icons';
import type { IconName } from '../icons';
import { Button } from '../Button';
import { OverflowMenu } from '../Menu';
import type { MenuAction } from '../Menu';
import { cx } from '../cx';

/** What the library renders. Screens map their API records onto this. */
export interface LibraryItem {
  id: string;
  title: string;
  subtitle?: string;
  /** An icon name, or a node (thumbnail, cover). */
  leading?: IconName | ReactNode;
  /** Right-aligned metadata (size, date). 12 px, secondary ink. */
  meta?: ReactNode;
  /**
   * Status badges and tags, most important first. The badge column has a fixed width and shows only the chips that fit
   * whole, so the order is the priority.
   */
  badges?: ReactNode;
  /**
   * Every tag of the item. They wrap under the title and subtitle, so the row (or card) grows to hold them all
   * instead of clipping them.
   */
  tags?: ReactNode;
  /** Drag handle and pin: a small fixed column before the title. Give it on every row of a list or on none. */
  handles?: ReactNode;
  /** The one primary action of the row. Everything else goes in the overflow menu. */
  primaryAction?: {
    label: string;
    icon?: IconName;
    onClick: () => void;
    disabledReason?: string;
    /**
     * A permanent part of the row (its own fixed slot at the row end, the same width in every row) instead of a hover
     * overlay. The overflow menu keeps its place in the slot and only shows on hover, so nothing is ever covered.
     */
    persistent?: boolean;
    /** The action is running: the button shows a spinner and refuses clicks. */
    busy?: boolean;
  };
}

/** Which optional columns a list has. Every row of the list renders the same ones, so they line up. */
export interface ListColumns {
  handles: boolean;
  badges: boolean;
  /** Some row has tags: rows are measured, since a row with many tags is taller. */
  tags: boolean;
  meta: boolean;
  /** Some row has a persistent primary action: every row reserves the slot for it. */
  action: boolean;
}

export interface ListRowProps {
  item: LibraryItem;
  selected: boolean;
  active: boolean;
  /** The bulk bar is showing: checkboxes stay visible and show which rows are ticked. */
  selectionMode: boolean;
  variant: 'list' | 'grid';
  actions: readonly MenuAction[];
  onAction: (id: string) => void;
  onToggle: (e: MouseEvent | { shiftKey: boolean }) => void;
  /** False for pickers where a click opens: no checkbox, the icon stays. Defaults to true. */
  selectable?: boolean;
  cols?: ListColumns;
  /** The list has expandable rows: `button` for a row that expands, `spacer` keeps the others aligned. */
  expand?: 'button' | 'spacer';
  expanded?: boolean;
  onToggleExpand?: () => void;
}

function Leading({ leading }: { leading: LibraryItem['leading'] }) {
  if (!leading) return <Icon name="file" size={20} />;
  if (typeof leading === 'string') return <Icon name={leading as IconName} size={20} />;
  return <>{leading}</>;
}

/**
 * 48 px dense row (or a card in grid view). In the list view the row is a grid of columns that line up from row to row,
 * and the hover actions float over the right end of the row instead of taking width. The checkbox replaces the leading
 * icon on hover and while the bulk bar is showing.
 */
export function ListRow({
  item,
  selected,
  active,
  selectionMode,
  variant,
  actions,
  onAction,
  onToggle,
  selectable = true,
  cols,
  expand,
  expanded,
  onToggleExpand,
  height,
  minHeight,
}: ListRowProps & { height?: number; minHeight?: number }) {
  const tab = active ? 0 : -1;
  const c = cols ?? {
    handles: Boolean(item.handles),
    badges: Boolean(item.badges),
    tags: Boolean(item.tags),
    meta: Boolean(item.meta),
    action: Boolean(item.primaryAction?.persistent),
  };
  const slot = c.action && variant === 'list';
  return (
    <div
      className={cx(
        'sp-row',
        `sp-row--${variant}`,
        selected && 'sp-row--selected',
        selectionMode && 'sp-row--selecting',
        !selectable && 'sp-row--plain',
      )}
      style={
        variant === 'list' && (height || minHeight)
          ? { height, minHeight: height ? undefined : minHeight }
          : undefined
      }
    >
      {expand === 'button' ? (
        <button
          type="button"
          className="sp-row__expand"
          aria-expanded={expanded}
          aria-label={`${expanded ? 'Hide' : 'Show'} details of ${item.title}`}
          tabIndex={tab}
          onClick={(e) => {
            e.stopPropagation();
            onToggleExpand?.();
          }}
        >
          <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={16} />
        </button>
      ) : expand === 'spacer' ? (
        <span className="sp-row__expand" aria-hidden="true" />
      ) : null}
      <div className="sp-row__lead">
        <span className="sp-row__icon">
          <Leading leading={item.leading} />
        </span>
        {selectable ? (
          <input
            type="checkbox"
            className="sp-row__check"
            checked={selected && selectionMode}
            tabIndex={-1}
            aria-label={`Select ${item.title}`}
            onChange={() => undefined}
            onClick={(e) => {
              e.stopPropagation();
              onToggle(e);
            }}
          />
        ) : null}
      </div>
      {c.handles && variant === 'list' ? (
        <div className="sp-row__handles">{item.handles}</div>
      ) : null}
      <div className="sp-row__main">
        <span className="sp-row__title" title={item.title}>
          {item.title}
        </span>
        {item.subtitle ? <span className="sp-row__sub">{item.subtitle}</span> : null}
        {item.tags ? (
          <span className="sp-row__tags" data-testid="row-tags">
            {item.tags}
          </span>
        ) : null}
      </div>
      {c.badges ? (
        <div className="sp-row__badges" aria-hidden={item.badges ? undefined : true}>
          {item.badges}
        </div>
      ) : null}
      {c.meta ? <div className="sp-row__meta t-meta">{item.meta}</div> : null}
      <div className={cx('sp-row__actions', slot && 'sp-row__actions--slot')}>
        {item.primaryAction ? (
          <Button
            size="sm"
            variant="secondary"
            icon={item.primaryAction.icon}
            disabledReason={item.primaryAction.disabledReason}
            loading={item.primaryAction.busy}
            aria-label={slot ? item.primaryAction.label : undefined}
            title={slot ? item.primaryAction.label : undefined}
            tabIndex={tab}
            onClick={(e) => {
              e.stopPropagation();
              item.primaryAction?.onClick();
            }}
          >
            {item.primaryAction.label}
          </Button>
        ) : null}
        {actions.length ? (
          <span className="sp-row__more">
            <OverflowMenu
              actions={actions}
              onAction={onAction}
              label={`More actions for ${item.title}`}
              size="sm"
            />
          </span>
        ) : null}
      </div>
    </div>
  );
}
