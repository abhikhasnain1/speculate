import * as DM from '@radix-ui/react-dropdown-menu';
import * as CM from '@radix-ui/react-context-menu';
import { Fragment, cloneElement, useState } from 'react';
import type { KeyboardEvent, MouseEvent, ReactElement, ReactNode } from 'react';
import { Icon } from './icons';
import type { IconName } from './icons';
import { IconButton } from './IconButton';
import type { IconButtonSize } from './IconButton';
import { Kbd } from './Kbd';
import { cx } from './cx';
import { contextMenuKeyDown, menuKeyHandlers } from './menuKeys';
import { usePortalContainer } from './theme';

/** Item actions are passed as data. Delete (danger) is always sorted last. */
export interface MenuAction {
  id: string;
  label: string;
  icon?: IconName;
  shortcut?: string;
  danger?: boolean;
  /** A disabled action says why. */
  disabledReason?: string;
  /** Start a new group before this item. */
  separatorBefore?: boolean;
  /** The current choice of a "pick one" menu: shows a check mark. */
  checked?: boolean;
  /** A small heading above this item, naming the group it starts (long menus: File, Edit, View). */
  heading?: string;
}

export interface MenuActionHandler {
  (id: string): void;
}

/** Danger items go last, behind a separator. Order is otherwise preserved. */
export function orderActions(actions: readonly MenuAction[]): MenuAction[] {
  const normal = actions.filter((a) => !a.danger);
  const danger = actions.filter((a) => a.danger);
  return [
    ...normal,
    ...danger.map((a, i) => (i === 0 && normal.length > 0 ? { ...a, separatorBefore: true } : a)),
  ];
}

type Prim = typeof DM | typeof CM;

function renderItems(
  P: Prim,
  actions: readonly MenuAction[],
  onAction: MenuActionHandler,
): ReactNode {
  return orderActions(actions).map((a) => (
    <Fragment key={a.id}>
      {a.separatorBefore ? <P.Separator className="sp-menu__sep" /> : null}
      {a.heading ? <P.Label className="sp-menu__heading t-label">{a.heading}</P.Label> : null}
      <P.Item
        className={cx('sp-menu__item', a.danger && 'sp-menu__item--danger')}
        disabled={Boolean(a.disabledReason)}
        onSelect={() => onAction(a.id)}
      >
        <span className="sp-menu__icon">{a.icon ? <Icon name={a.icon} size={16} /> : null}</span>
        <span className="sp-menu__text">
          <span>{a.label}</span>
          {a.disabledReason ? <span className="sp-menu__reason">{a.disabledReason}</span> : null}
        </span>
        {a.shortcut ? <Kbd shortcut={a.shortcut} /> : null}
        {a.checked ? (
          <span className="sp-menu__check" data-testid="menu-check">
            <Icon name="check" size={16} />
            <span className="sp-sr-only"> (current)</span>
          </span>
        ) : null}
      </P.Item>
    </Fragment>
  ));
}

export interface MenuProps {
  actions: readonly MenuAction[];
  onAction: MenuActionHandler;
  /** The element that opens the menu (a button). */
  children: ReactElement;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'right' | 'bottom' | 'left';
  /** Where focus goes when the menu closes. Call `preventDefault()` and focus your own element to override it. */
  onCloseAutoFocus?: (e: Event) => void;
}

export function Menu({
  actions,
  onAction,
  children,
  align = 'start',
  side = 'bottom',
  onCloseAutoFocus,
}: MenuProps) {
  const container = usePortalContainer();
  const [open, setOpen] = useState(false);
  // Shift+F10 and the Menu key open it too (the trigger keeps its own key and click handling)
  const keys = menuKeyHandlers<HTMLElement>(() => setOpen(true));
  const own = children.props as {
    onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void;
    onContextMenu?: (e: MouseEvent<HTMLElement>) => void;
  };
  const trigger = cloneElement(children as ReactElement<Record<string, unknown>>, {
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      own.onKeyDown?.(e);
      keys.onKeyDown(e);
    },
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      own.onContextMenu?.(e);
      keys.onContextMenu(e);
    },
  });
  return (
    <DM.Root open={open} onOpenChange={setOpen}>
      <DM.Trigger asChild>{trigger}</DM.Trigger>
      <DM.Portal container={container}>
        <DM.Content
          className="sp-menu"
          align={align}
          side={side}
          sideOffset={6}
          collisionPadding={8}
          onCloseAutoFocus={onCloseAutoFocus}
        >
          {renderItems(DM, actions, onAction)}
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  );
}

export interface ContextMenuProps {
  actions: readonly MenuAction[];
  onAction: MenuActionHandler;
  /** The region that responds to right-click and Shift+F10 / the Menu key. */
  children: ReactElement;
  disabled?: boolean;
}

export function ContextMenu({ actions, onAction, children, disabled }: ContextMenuProps) {
  const container = usePortalContainer();
  const own = children.props as { onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void };
  const region = cloneElement(children as ReactElement<Record<string, unknown>>, {
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      own.onKeyDown?.(e);
      if (!disabled) contextMenuKeyDown(e);
    },
  });
  return (
    <CM.Root>
      <CM.Trigger asChild disabled={disabled}>
        {region}
      </CM.Trigger>
      <CM.Portal container={container}>
        <CM.Content className="sp-menu" collisionPadding={8}>
          {renderItems(CM, actions, onAction)}
        </CM.Content>
      </CM.Portal>
    </CM.Root>
  );
}

export interface OverflowMenuProps {
  actions: readonly MenuAction[];
  onAction: MenuActionHandler;
  label?: string;
  size?: IconButtonSize;
}

/** The ⋯ button every row and card carries. */
export function OverflowMenu({
  actions,
  onAction,
  label = 'More actions',
  size = 'md',
}: OverflowMenuProps) {
  return (
    <Menu actions={actions} onAction={onAction} align="end">
      <IconButton icon="more" label={label} size={size} />
    </Menu>
  );
}
