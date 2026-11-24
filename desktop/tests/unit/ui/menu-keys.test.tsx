// Shift+F10 and the Menu key open menus from their trigger or owning item.
import './dom';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  ContextMenu,
  Menu,
  OverflowMenu,
  isKeyboardContextMenu,
  isMenuShortcut,
} from '../../../src/ui';
import type { MenuAction } from '../../../src/ui';

const actions: MenuAction[] = [
  { id: 'open', label: 'Open' },
  { id: 'delete', label: 'Delete', danger: true },
];

describe('menu keys', () => {
  it('recognises Shift+F10 and the Menu key, and keyboard-made contextmenu events', () => {
    const k = { key: 'F10', shiftKey: true, ctrlKey: false, altKey: false, metaKey: false };
    expect(isMenuShortcut(k)).toBe(true);
    expect(isMenuShortcut({ ...k, shiftKey: false })).toBe(false);
    expect(isMenuShortcut({ ...k, key: 'ContextMenu', shiftKey: false })).toBe(true);
    expect(isMenuShortcut({ ...k, ctrlKey: true })).toBe(false);
    expect(isKeyboardContextMenu({ button: -1, clientX: 40, clientY: 40 })).toBe(true);
    expect(isKeyboardContextMenu({ button: 2, clientX: 40, clientY: 40 })).toBe(false);
  });

  it('opens a dropdown menu on Shift+F10', async () => {
    const onAction = vi.fn();
    render(
      <Menu actions={actions} onAction={onAction}>
        <button>Actions</button>
      </Menu>,
    );
    await userEvent.tab();
    await userEvent.keyboard('{Shift>}{F10}{/Shift}');
    expect(await screen.findAllByRole('menuitem')).toHaveLength(2);
  });

  it('opens a dropdown menu on the contextmenu event the Menu key produces', async () => {
    render(<OverflowMenu actions={actions} onAction={() => undefined} />);
    const button = screen.getByRole('button', { name: 'More actions' });
    fireEvent.contextMenu(button, { button: -1, clientX: 20, clientY: 20 });
    expect(await screen.findAllByRole('menuitem')).toHaveLength(2);
  });

  it('a right-click on a dropdown trigger does not open it', () => {
    render(<OverflowMenu actions={actions} onAction={() => undefined} />);
    fireEvent.contextMenu(screen.getByRole('button', { name: 'More actions' }), {
      button: 2,
      clientX: 20,
      clientY: 20,
    });
    expect(screen.queryAllByRole('menuitem')).toHaveLength(0);
  });

  it('the ... button inside a context-menu row opens its own menu, not the row menu', async () => {
    const row: MenuAction[] = [{ id: 'row', label: 'Row action' }];
    render(
      <ContextMenu actions={row} onAction={() => undefined}>
        <div tabIndex={0} data-testid="row">
          <OverflowMenu actions={actions} onAction={() => undefined} />
        </div>
      </ContextMenu>,
    );
    screen.getByRole('button', { name: 'More actions' }).focus();
    await userEvent.keyboard('{Shift>}{F10}{/Shift}');
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual(['Open', 'Delete']);
  });

  it('opens a context menu from the focused item on Shift+F10', async () => {
    render(
      <ContextMenu actions={actions} onAction={() => undefined}>
        <div tabIndex={0} data-testid="row">
          A row
        </div>
      </ContextMenu>,
    );
    screen.getByTestId('row').focus();
    await userEvent.keyboard('{Shift>}{F10}{/Shift}');
    expect(await screen.findAllByRole('menuitem')).toHaveLength(2);
  });

  it('leaves Shift+F10 alone inside a text field', async () => {
    render(
      <ContextMenu actions={actions} onAction={() => undefined}>
        <div>
          <input aria-label="Name" />
        </div>
      </ContextMenu>,
    );
    screen.getByLabelText('Name').focus();
    await userEvent.keyboard('{Shift>}{F10}{/Shift}');
    expect(screen.queryAllByRole('menuitem')).toHaveLength(0);
  });
});
