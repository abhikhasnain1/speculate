import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ContextMenu } from '../Menu';
import type { MenuAction } from '../Menu';
import { IconButton } from '../IconButton';
import { SplitView } from '../SplitView';
import { SkeletonList } from '../Skeleton';
import { ErrorState } from '../EmptyState';
import { cx } from '../cx';
import { useEditKeys } from '../editKeys';
import { ListRow } from './ListRow';
import type { LibraryItem, ListColumns } from './ListRow';
import { SelectionBar } from './SelectionBar';
import { pick, moveCursor, useSelection } from './selection';
import { recallView, rememberView } from './viewMemory';

export type LibraryViewMode = 'list' | 'grid';

export interface LibraryViewProps<T extends LibraryItem> {
  items: readonly T[];
  /** Accessible name of the list, e.g. "Source texts". */
  label: string;
  /** Header slot: normally <PageHeader/>. */
  header?: ReactNode;
  view?: LibraryViewMode;
  state?: 'ready' | 'loading' | 'error';
  errorMessage?: string;
  onRetry?: () => void;
  /** Shown when `items` is empty and state is ready. Use <EmptyState/> (the only place the big drop zone lives). */
  empty?: ReactNode;
  /** Per-item actions as data. For a multi-selection the same actions apply to all selected items. */
  getActions?: (item: T, selected: readonly T[]) => readonly MenuAction[];
  /** Bulk actions shown in the selection bar. Defaults to the actions of the first selected item. */
  getBulkActions?: (selected: readonly T[]) => readonly MenuAction[];
  onAction?: (actionId: string, items: readonly T[]) => void;
  /** List view only: rows that return content here get a disclosure button, and the content shows under the row. */
  renderExpanded?: (item: T) => ReactNode | null;
  /** Double-click or Enter. */
  onOpen?: (item: T) => void;
  /** A picker: a single click opens the item, with no checkboxes and no selection bar. */
  openOnClick?: boolean;
  onSelectionChange?: (selected: readonly T[]) => void;
  /** Right-hand detail inspector; receives the selection. When provided the view is a resizable split. */
  renderInspector?: (selected: readonly T[]) => ReactNode;
  inspectorLabel?: string;
  inspectorCollapsed?: boolean;
  onInspectorCollapsedChange?: (collapsed: boolean) => void;
  /** Mirror the layout (inspector on the left). */
  swapped?: boolean;
  splitId?: string;
  /** Remember the selection and the scroll position under this key while the app runs (restored when the list returns). */
  stateKey?: string;
  rowHeight?: number;
  /** Width in px of the metadata column in the list view (default 128, at most 200). */
  metaWidth?: number;
  className?: string;
}

const GRID_CARD_MIN = 220;
const GRID_GAP = 12;
const GRID_CARD_H = 184;

function useWidth(ref: React.RefObject<HTMLElement | null>, fallback: number): number {
  const [w, setW] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      if (width > 0) setW(width);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/** True when a click landed on the list's own background, not on a row, a card or one of their controls. */
export function isEmptyListClick(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.closest) return false;
  return !el.closest('.sp-lib__cell,button,input,a,textarea,select,[role=menu],[role=menuitem]');
}

export function LibraryView<T extends LibraryItem>({
  items,
  label,
  header,
  view = 'list',
  state = 'ready',
  errorMessage = 'The library could not be loaded.',
  onRetry,
  empty,
  getActions,
  getBulkActions,
  onAction,
  renderExpanded,
  onOpen,
  openOnClick = false,
  onSelectionChange,
  renderInspector,
  inspectorLabel = 'Details',
  inspectorCollapsed,
  onInspectorCollapsedChange,
  swapped,
  splitId = 'library',
  stateKey,
  rowHeight = 52,
  metaWidth = 128,
  className,
}: LibraryViewProps<T>) {
  const ids = useMemo(() => items.map((i) => i.id), [items]);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const index = useMemo(() => new Map(ids.map((id, i) => [id, i])), [ids]);
  const sel = useSelection(ids);
  const { selected, active } = sel.state;
  // One click selects (highlight, inspector). The bulk bar and the checkboxes belong to a deliberate multi-select: two
  // or more rows, or a tick, Ctrl/Shift-click or Space. `bulk` remembers that the user asked for it.
  const [bulk, setBulk] = useState(false);
  const bulkMode = selected.size > 0 && (bulk || selected.size > 1);
  useEffect(() => {
    if (selected.size === 0 && bulk) setBulk(false);
  }, [selected.size, bulk]);
  const cols = useMemo<ListColumns>(
    () => ({
      handles: items.some((i) => i.handles != null),
      badges: items.some((i) => i.badges != null),
      tags: items.some((i) => i.tags != null),
      meta: items.some((i) => i.meta != null),
      action: items.some((i) => i.primaryAction?.persistent),
    }),
    [items],
  );

  // The action slot is as wide as its longest label needs (button padding, icon, gap, menu), the same in every row.
  const actionWidth = useMemo(() => {
    let n = 0;
    for (const i of items)
      if (i.primaryAction?.persistent) n = Math.max(n, i.primaryAction.label.length);
    return Math.ceil(86 + 8.2 * n);
  }, [items]);

  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set());
  const toggleExpanded = (id: string) =>
    setExpandedIds((cur) => {
      const next = new Set(cur);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const canExpand = view === 'list' && Boolean(renderExpanded);
  // Rows that can grow (an expanded row, a row or card with many tags) are measured; the others have a fixed height.
  const measured = canExpand || cols.tags;

  const scrollRef = useRef<HTMLDivElement>(null);
  const width = useWidth(scrollRef, 960);
  const gridCols =
    view === 'grid'
      ? Math.max(1, Math.floor((width - 48 + GRID_GAP) / (GRID_CARD_MIN + GRID_GAP)))
      : 1;
  const rowCount = Math.ceil(items.length / gridCols);
  const estimate = view === 'grid' ? GRID_CARD_H + GRID_GAP : rowHeight;

  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => estimate,
    // Expanded rows are taller than the estimate; measure them.
    measureElement: (el) => el.getBoundingClientRect().height,
    overscan: 8,
  });

  const selectedItems = useMemo(() => items.filter((i) => selected.has(i.id)), [items, selected]);

  // Coming back to the screen: the remembered selection and scroll position are restored once the list is ready.
  // Until then nothing is saved, so a list that is still loading cannot overwrite what was remembered.
  const pendingView = useRef(stateKey ? (recallView(stateKey) ?? null) : null);
  useEffect(() => {
    const pending = pendingView.current;
    if (!pending || state !== 'ready') return;
    pendingView.current = null;
    const keep = pending.selected.filter((id) => index.has(id));
    if (keep.length) {
      sel.set({
        selected: new Set(keep),
        anchor: pending.anchor && index.has(pending.anchor) ? pending.anchor : (keep[0] ?? null),
        active: pending.active && index.has(pending.active) ? pending.active : (keep[0] ?? null),
      });
    }
    if (pending.scrollTop > 0 && items.length) {
      window.requestAnimationFrame(() => {
        if (scrollRef.current) scrollRef.current.scrollTop = pending.scrollTop;
      });
    }
  }, [state, items, index]);
  useEffect(() => {
    if (!stateKey || pendingView.current) return;
    rememberView(stateKey, {
      selected: [...selected],
      anchor: sel.state.anchor,
      active,
    });
  }, [stateKey, selected, active]);
  useEffect(() => {
    onSelectionChange?.(selectedItems);
  }, [selectedItems]);

  const actionsFor = useCallback(
    (item: T): readonly MenuAction[] => {
      const group = selected.has(item.id) && selectedItems.length > 1 ? selectedItems : [item];
      return getActions?.(item, group) ?? [];
    },
    [getActions, selected, selectedItems],
  );
  const run = useCallback(
    (actionId: string, item: T) => {
      const group = selected.has(item.id) && selectedItems.length > 1 ? selectedItems : [item];
      onAction?.(actionId, group);
    },
    [onAction, selected, selectedItems],
  );

  // keyboard cursor -> real focus (rows may not be mounted yet: scroll first)
  const wantFocus = useRef<string | null>(null);
  const focusCell = useCallback(() => {
    const id = wantFocus.current;
    if (!id) return;
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(id)}"]`);
    if (el) {
      el.focus({ preventScroll: false });
      wantFocus.current = null;
    }
  }, []);
  const vItems = virtualizer.getVirtualItems();
  useEffect(focusCell, [focusCell, vItems, active]);

  // The row that held keyboard focus was deleted: the cursor has moved to its neighbour, so focus follows it and
  // the arrows, F2 and Delete keep working without a click.
  const lastActive = useRef<{ id: string | null; focused: boolean }>({ id: null, focused: false });
  useEffect(() => {
    const prev = lastActive.current;
    if (
      active &&
      prev.id &&
      prev.id !== active &&
      !index.has(prev.id) &&
      prev.focused &&
      (document.activeElement === document.body || !document.activeElement)
    ) {
      wantFocus.current = active;
      focusCell();
    }
  }, [active, index, focusCell]);
  useEffect(() => {
    // Remember where the cursor was while its row still had focus (a deleted row takes the focus with it).
    const el = active
      ? scrollRef.current?.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(active)}"]`)
      : null;
    lastActive.current = {
      id: active,
      focused: Boolean(el && el.contains(document.activeElement)),
    };
  });

  const goTo = (id: string, mods: { shift?: boolean; toggle?: boolean; cursorOnly?: boolean }) => {
    const i = index.get(id);
    if (i === undefined) return;
    wantFocus.current = id;
    virtualizer.scrollToIndex(Math.floor(i / gridCols), { align: 'auto' });
    if (mods.cursorOnly) sel.set(moveCursor(sel.state, id));
    else {
      sel.set(pick(sel.state, ids, id, { shift: mods.shift }));
      if (!mods.shift) setBulk(false);
    }
    queueMicrotask(focusCell);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('input:not([type=checkbox]),textarea,[role=menu]')) return;
    // A row's own buttons (Open, Embed, pin, the ⋯ menu) keep their keys: Space presses them, arrows and F2 and
    // Delete belong to whatever the button is part of, not to the row.
    if (
      target.closest('button,[role=menuitem]') &&
      (e.key === ' ' || e.key.startsWith('Arrow') || e.key === 'F2' || e.key === 'Delete')
    )
      return;
    const mod = e.ctrlKey || e.metaKey;
    const cur = active && index.has(active) ? (index.get(active) as number) : -1;
    const last = items.length - 1;
    const step = (d: number) => {
      const next = Math.max(0, Math.min(last, (cur < 0 ? (d > 0 ? -1 : last + 1) : cur) + d));
      const id = ids[next];
      if (id) goTo(id, { shift: e.shiftKey, cursorOnly: mod && !e.shiftKey });
    };
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        step(gridCols);
        break;
      case 'ArrowUp':
        e.preventDefault();
        step(-gridCols);
        break;
      case 'ArrowRight':
        if (
          canExpand &&
          active &&
          !target.closest('button') &&
          renderExpanded?.(byId.get(active) as T)
        ) {
          e.preventDefault();
          setExpandedIds((cur) => new Set(cur).add(active));
        } else if (gridCols > 1) {
          e.preventDefault();
          step(1);
        }
        break;
      case 'ArrowLeft':
        if (canExpand && active && expandedIds.has(active)) {
          e.preventDefault();
          setExpandedIds((cur) => {
            const next = new Set(cur);
            next.delete(active);
            return next;
          });
        } else if (gridCols > 1) {
          e.preventDefault();
          step(-1);
        }
        break;
      case 'Home':
        e.preventDefault();
        if (ids[0]) goTo(ids[0], { shift: e.shiftKey, cursorOnly: mod && !e.shiftKey });
        break;
      case 'End':
        e.preventDefault();
        if (ids[last])
          goTo(ids[last] as string, { shift: e.shiftKey, cursorOnly: mod && !e.shiftKey });
        break;
      case 'PageDown':
        e.preventDefault();
        step(gridCols * Math.max(1, vItems.length - 2));
        break;
      case 'PageUp':
        e.preventDefault();
        step(-gridCols * Math.max(1, vItems.length - 2));
        break;
      case ' ':
        if (active) {
          e.preventDefault();
          if (byId.get(active)) tick(byId.get(active) as T, false);
        }
        break;
      case 'a':
      case 'A':
        if (mod) {
          e.preventDefault();
          setBulk(true);
          sel.selectAll();
        }
        break;
      case 'Escape':
        if (selected.size) {
          e.preventDefault();
          setBulk(false);
          sel.clear();
        }
        break;
      case 'Enter':
        if (active && !target.closest('button')) {
          const item = byId.get(active);
          if (item) {
            e.preventDefault();
            onOpen?.(item as T);
          }
        }
        break;
      case 'F2':
        if (active) {
          const item = byId.get(active);
          if (item) {
            e.preventDefault();
            run('rename', item as T);
          }
        }
        break;
      case 'Delete': {
        const group = selectedItems.length
          ? selectedItems
          : active && byId.get(active)
            ? [byId.get(active) as T]
            : [];
        if (group.length) {
          e.preventDefault();
          onAction?.('delete', group);
        }
        break;
      }
      default:
    }
  };

  /** A click on the list's empty space (between cards, below the last row) deselects: Escape is not needed. */
  const clickEmptySpace = (e: MouseEvent) => {
    if (!isEmptyListClick(e.target) || (!selected.size && !bulkMode)) return;
    setBulk(false);
    sel.clear();
  };

  const clickItem = (item: T, e: MouseEvent) => {
    if ((e.target as HTMLElement).closest('button,input,a,[role=menuitem]')) return;
    if (openOnClick) {
      onOpen?.(item);
      return;
    }
    const multi = e.shiftKey || e.ctrlKey || e.metaKey;
    setBulk(multi);
    sel.set(pick(sel.state, ids, item.id, { shift: e.shiftKey, toggle: e.ctrlKey || e.metaKey }));
  };

  /** The checkbox: ticking the one selected row keeps it selected and brings up the bulk bar; otherwise it toggles. */
  const tick = (item: T, shiftKey: boolean) => {
    setBulk(true);
    if (!shiftKey && selected.size === 1 && selected.has(item.id) && !bulkMode) return;
    sel.set(pick(sel.state, ids, item.id, { toggle: true, shift: shiftKey }));
  };

  const bulkActions = useMemo<readonly MenuAction[]>(() => {
    if (!selectedItems.length) return [];
    if (getBulkActions) return getBulkActions(selectedItems);
    return getActions?.(selectedItems[0] as T, selectedItems) ?? [];
  }, [getBulkActions, getActions, selectedItems]);

  // Ctrl+A and Delete with the focus anywhere but on a row (the page body, a toolbar button, the header after a click): the
  // rows still get them, like the file list of any Windows program. Focus on a row is the grid's own handler above; a
  // picker (openOnClick) has no selection to act on. Delete goes through the screen's own "delete" action, so it
  // follows the usual Trash flow and its Undo notice, and only when the action is offered for the selection.
  const inList = (e: globalThis.KeyboardEvent | null) =>
    Boolean(e && scrollRef.current?.contains(e.target as Node));
  useEditKeys(
    openOnClick
      ? {}
      : {
          selectAll: (e) => {
            if (!items.length || inList(e)) return false;
            setBulk(true);
            sel.selectAll();
            return true;
          },
          delete: (e) => {
            if ((e && e.key !== 'Delete') || inList(e) || !selectedItems.length) return false;
            const del = bulkActions.find((a) => a.id === 'delete');
            if (!del || del.disabledReason) return false;
            onAction?.('delete', selectedItems);
            return true;
          },
        },
  );

  const body = (() => {
    if (state === 'loading')
      return (
        <SkeletonList
          rows={Math.min(10, Math.max(4, Math.floor(480 / rowHeight)))}
          label={`Loading ${label.toLowerCase()}`}
        />
      );
    if (state === 'error') return <ErrorState message={errorMessage} onRetry={onRetry} />;
    if (!items.length) return <div className="sp-lib__empty">{empty}</div>;
    const tabTarget = active && byId.has(active) ? active : ids[0];
    return (
      <div
        className="sp-lib__scroll"
        ref={scrollRef}
        onClick={clickEmptySpace}
        onScroll={
          stateKey
            ? (e) => {
                if (!pendingView.current)
                  rememberView(stateKey, { scrollTop: e.currentTarget.scrollTop });
              }
            : undefined
        }
      >
        <div
          role="grid"
          aria-label={label}
          aria-multiselectable="true"
          aria-rowcount={rowCount}
          className={cx(
            'sp-lib__grid',
            `sp-lib__grid--${view}`,
            cols.badges && 'sp-lib__grid--has-badges',
            cols.meta && 'sp-lib__grid--has-meta',
            cols.action && 'sp-lib__grid--has-action',
          )}
          style={
            {
              height: virtualizer.getTotalSize(),
              '--lib-c-expand': canExpand ? '28px' : '0px',
              '--lib-c-handles': cols.handles ? '76px' : '0px',
              '--lib-c-action': `${actionWidth}px`,
              '--lib-meta': `${Math.min(200, Math.max(72, metaWidth))}px`,
            } as CSSProperties
          }
          onKeyDown={onKeyDown}
        >
          {vItems.map((vr) => {
            const rowItems = items.slice(vr.index * gridCols, vr.index * gridCols + gridCols);
            return (
              <div
                key={vr.key}
                role="row"
                aria-rowindex={vr.index + 1}
                className="sp-lib__row"
                data-index={vr.index}
                ref={measured ? virtualizer.measureElement : undefined}
                style={{
                  transform: `translateY(${vr.start}px)`,
                  height: measured ? 'auto' : view === 'grid' ? GRID_CARD_H : vr.size,
                  minHeight: measured
                    ? view === 'grid'
                      ? GRID_CARD_H + GRID_GAP
                      : rowHeight
                    : undefined,
                  // A measured card row carries the gap below it, since the measured size is the box.
                  paddingBottom: measured && view === 'grid' ? GRID_GAP : undefined,
                  boxSizing: 'border-box',
                  gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))`,
                }}
              >
                {rowItems.map((item) => {
                  const isSel = selected.has(item.id);
                  const actions = actionsFor(item);
                  const extra = canExpand ? (renderExpanded?.(item) ?? null) : null;
                  const isOpen = extra !== null && expandedIds.has(item.id);
                  return (
                    <ContextMenu
                      key={item.id}
                      actions={actions}
                      onAction={(a) => run(a, item)}
                      disabled={!actions.length}
                    >
                      <div
                        role="gridcell"
                        aria-selected={isSel}
                        data-item-id={item.id}
                        tabIndex={item.id === tabTarget ? 0 : -1}
                        className={cx(
                          'sp-lib__cell',
                          isSel && 'is-selected',
                          active === item.id && 'is-active',
                        )}
                        onClick={(e) => clickItem(item, e)}
                        onDoubleClick={(e) => {
                          if (!(e.target as HTMLElement).closest('button,input')) onOpen?.(item);
                        }}
                        onContextMenu={() => {
                          if (!isSel) sel.set(pick(sel.state, ids, item.id));
                        }}
                        onFocus={() => {
                          if (active !== item.id) sel.set(moveCursor(sel.state, item.id));
                        }}
                      >
                        <ListRow
                          item={item}
                          selected={isSel}
                          active={active === item.id}
                          selectionMode={bulkMode}
                          cols={cols}
                          selectable={!openOnClick}
                          variant={view}
                          actions={actions}
                          height={canExpand && !cols.tags ? rowHeight : undefined}
                          minHeight={cols.tags ? rowHeight : undefined}
                          expand={canExpand ? (extra !== null ? 'button' : 'spacer') : undefined}
                          expanded={isOpen}
                          onToggleExpand={() => toggleExpanded(item.id)}
                          onAction={(a) => run(a, item)}
                          onToggle={(e) => tick(item, 'shiftKey' in e ? e.shiftKey : false)}
                        />
                        {isOpen ? <div className="sp-lib__expanded">{extra}</div> : null}
                      </div>
                    </ContextMenu>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    );
  })();

  // An empty list has nothing to inspect: the inspector hides (without touching the user's collapsed choice), so an
  // empty-state illustration is never drawn twice.
  const noInspector = state === 'ready' && items.length === 0;
  const main = (
    <div className="sp-lib__main">
      {header}
      <div className="sp-lib__body">
        {body}
        {renderInspector && inspectorCollapsed && !noInspector && onInspectorCollapsedChange ? (
          <IconButton
            icon="panel-right"
            size="sm"
            className="sp-lib__reopen"
            label={`Show ${inspectorLabel.toLowerCase()}`}
            onClick={() => onInspectorCollapsedChange(false)}
          />
        ) : null}
        {state === 'ready' && !openOnClick && bulkMode ? (
          <SelectionBar
            count={selected.size}
            total={items.length}
            actions={bulkActions}
            onAction={(a) => onAction?.(a, selectedItems)}
            onClear={() => {
              setBulk(false);
              sel.clear();
            }}
            onSelectAll={sel.selectAll}
          />
        ) : null}
      </div>
    </div>
  );

  return (
    <div className={cx('sp-lib', className)}>
      {renderInspector ? (
        <SplitView
          id={splitId}
          main={main}
          side={
            <aside
              className={cx('sp-lib__inspector', noInspector && 'sp-lib__inspector--off')}
              aria-label={inspectorLabel}
            >
              {noInspector ? null : renderInspector(selectedItems)}
            </aside>
          }
          swapped={swapped}
          className={noInspector ? 'sp-lib__split--noside' : undefined}
          collapsed={noInspector || inspectorCollapsed}
          onCollapsedChange={(c) => {
            if (!noInspector) onInspectorCollapsedChange?.(c);
          }}
          mainLabel={label}
          sideLabel={noInspector ? '' : inspectorLabel}
        />
      ) : (
        main
      )}
    </div>
  );
}
