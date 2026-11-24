import '../ui/dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LibraryView,
  bindEditKeys,
  clearToasts,
  editCommandOf,
  ownsEditKeys,
  popupOpen,
  registerEditKeys,
  runEditCommand,
  toast,
  useEditKeys,
} from '../../../src/ui';
import type { EditHandlers, LibraryItem, MenuAction } from '../../../src/ui';
import { stubLayout } from '../ui/dom';

const key = (init: KeyboardEventInit): KeyboardEvent =>
  new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });

describe('editCommandOf', () => {
  it('knows the Windows editing chords', () => {
    expect(editCommandOf(key({ key: 'z', ctrlKey: true }))).toBe('undo');
    expect(editCommandOf(key({ key: 'Z', ctrlKey: true }))).toBe('undo');
    expect(editCommandOf(key({ key: 'y', ctrlKey: true }))).toBe('redo');
    expect(editCommandOf(key({ key: 'z', ctrlKey: true, shiftKey: true }))).toBe('redo');
    expect(editCommandOf(key({ key: 'Z', ctrlKey: true, shiftKey: true }))).toBe('redo');
    expect(editCommandOf(key({ key: 'a', ctrlKey: true }))).toBe('selectAll');
    expect(editCommandOf(key({ key: 'Delete' }))).toBe('delete');
    expect(editCommandOf(key({ key: 'Backspace' }))).toBe('delete');
  });
  it('leaves everything else alone', () => {
    expect(editCommandOf(key({ key: 'z' }))).toBeNull();
    expect(editCommandOf(key({ key: 'z', ctrlKey: true, altKey: true }))).toBeNull();
    expect(editCommandOf(key({ key: 'y', ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(editCommandOf(key({ key: 'Delete', ctrlKey: true }))).toBeNull();
    expect(editCommandOf(key({ key: 'Delete', shiftKey: true }))).toBeNull();
    expect(editCommandOf(key({ key: 'c', ctrlKey: true }))).toBeNull();
  });
  it('the Mac Command key counts as Ctrl', () => {
    expect(editCommandOf(key({ key: 'z', metaKey: true }))).toBe('undo');
  });
});

describe('ownsEditKeys', () => {
  const el = (html: string): HTMLElement => {
    const host = document.createElement('div');
    host.innerHTML = html;
    document.body.append(host);
    return host.firstElementChild as HTMLElement;
  };
  afterEach(() => (document.body.innerHTML = ''));
  it('text fields, text areas, selects, comboboxes and rich-text editors own the keys', () => {
    expect(ownsEditKeys(el('<input>'))).toBe(true);
    expect(ownsEditKeys(el('<input type="search">'))).toBe(true);
    expect(ownsEditKeys(el('<input type="number">'))).toBe(true);
    expect(ownsEditKeys(el('<textarea></textarea>'))).toBe(true);
    expect(ownsEditKeys(el('<select></select>'))).toBe(true);
    expect(ownsEditKeys(el('<button role="combobox">Pick</button>'))).toBe(true);
    expect(ownsEditKeys(el('<div role="textbox"></div>'))).toBe(true);
    const editable = el('<div>text</div>');
    Object.defineProperty(editable, 'isContentEditable', { value: true });
    expect(ownsEditKeys(editable)).toBe(true);
  });
  it('buttons, checkboxes, radios, sliders and the page body do not', () => {
    expect(ownsEditKeys(el('<button>Go</button>'))).toBe(false);
    expect(ownsEditKeys(el('<input type="checkbox">'))).toBe(false);
    expect(ownsEditKeys(el('<input type="radio">'))).toBe(false);
    expect(ownsEditKeys(el('<input type="range">'))).toBe(false);
    // Compose's sheet while you swap words: a text box role, but nothing can be typed in it
    expect(ownsEditKeys(el('<div role="textbox" contenteditable="false"></div>'))).toBe(false);
    expect(ownsEditKeys(el('<div role="textbox" aria-readonly="true"></div>'))).toBe(false);
    expect(ownsEditKeys(el('<input type="color">'))).toBe(false);
    expect(ownsEditKeys(el('<div role="slider"></div>'))).toBe(false);
    expect(ownsEditKeys(document.body)).toBe(false);
    expect(ownsEditKeys(null)).toBe(false);
  });
});

describe('popupOpen', () => {
  afterEach(() => (document.body.innerHTML = ''));
  it('an open dialog, menu or listbox popup owns the keys; a closed one, the Layers list and the Effects drawer do not', () => {
    expect(popupOpen()).toBe(false);
    document.body.innerHTML = '<div role="dialog" data-state="closed"></div>';
    expect(popupOpen()).toBe(false);
    document.body.innerHTML = '<div class="studio-layers"><div role="listbox"></div></div>';
    expect(popupOpen()).toBe(false);
    document.body.innerHTML = '<div class="cmp-fx" role="dialog"></div>';
    expect(popupOpen()).toBe(false);
    document.body.innerHTML = '<div role="menu"></div>';
    expect(popupOpen()).toBe(true);
    document.body.innerHTML = '<div role="alertdialog"></div>';
    expect(popupOpen()).toBe(true);
    document.body.innerHTML = '<div role="dialog" data-state="open"></div>';
    expect(popupOpen()).toBe(true);
  });
});

describe('the key router', () => {
  let off: () => void;
  beforeEach(() => {
    off = bindEditKeys();
  });
  afterEach(() => {
    off();
    document.body.innerHTML = '';
    clearToasts();
  });
  const press = (target: EventTarget, init: KeyboardEventInit): KeyboardEvent => {
    const e = key(init);
    target.dispatchEvent(e);
    return e;
  };

  it('hands the key to the newest registration, then to the older ones when it passes', () => {
    const calls: string[] = [];
    const a = registerEditKeys('a', {
      undo: () => (calls.push('a'), true),
      delete: () => (calls.push('a-del'), true),
    });
    const b = registerEditKeys('b', { undo: () => (calls.push('b'), false) });
    const e = press(document.body, { key: 'z', ctrlKey: true });
    expect(calls).toEqual(['b', 'a']);
    expect(e.defaultPrevented).toBe(true);
    b();
    press(document.body, { key: 'Delete' });
    expect(calls).toEqual(['b', 'a', 'a-del']);
    a();
  });

  it('works with the focus on a button, a checkbox or the body, and steps aside in text fields and open popups', () => {
    const undo = vi.fn(() => true);
    const off2 = registerEditKeys('x', { undo });
    document.body.innerHTML =
      '<button id="b">B</button><input id="c" type="checkbox"><input id="t"><div id="p"></div>';
    for (const id of ['b', 'c']) {
      press(document.getElementById(id)!, { key: 'z', ctrlKey: true });
    }
    press(document.body, { key: 'z', ctrlKey: true });
    expect(undo).toHaveBeenCalledTimes(3);
    const inField = press(document.getElementById('t')!, { key: 'z', ctrlKey: true });
    expect(undo).toHaveBeenCalledTimes(3);
    expect(inField.defaultPrevented).toBe(false);
    document.getElementById('p')!.setAttribute('role', 'menu');
    press(document.body, { key: 'z', ctrlKey: true });
    expect(undo).toHaveBeenCalledTimes(3);
    off2();
  });

  it('does not run when something already took the key', () => {
    const undo = vi.fn(() => true);
    const off2 = registerEditKeys('x', { undo });
    const take = (e: KeyboardEvent) => e.preventDefault();
    window.addEventListener('keydown', take, true);
    press(document.body, { key: 'z', ctrlKey: true });
    window.removeEventListener('keydown', take, true);
    expect(undo).not.toHaveBeenCalled();
    off2();
  });

  it('a key nobody wants is left to the browser', () => {
    const e = press(document.body, { key: 'a', ctrlKey: true });
    expect(e.defaultPrevented).toBe(false);
  });

  it('Undo with nothing else to undo takes back the newest Undo toast', async () => {
    const onUndo = vi.fn();
    toast({ title: 'Moved “A” to Trash', onUndo });
    toast({ title: 'Just a note' });
    const e = press(document.body, { key: 'z', ctrlKey: true });
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(e.defaultPrevented).toBe(true);
    // gone: a second press has nothing left to undo and leaves the key alone
    const again = press(document.body, { key: 'z', ctrlKey: true });
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(again.defaultPrevented).toBe(false);
  });

  it("a screen's own Undo comes before the toast", () => {
    const onUndo = vi.fn();
    const own = vi.fn(() => true);
    toast({ title: 'Moved to Trash', onUndo });
    const off2 = registerEditKeys('screen', { undo: own });
    press(document.body, { key: 'z', ctrlKey: true });
    expect(own).toHaveBeenCalledTimes(1);
    expect(onUndo).not.toHaveBeenCalled();
    off2();
  });

  it('runEditCommand (the Edit menu) leaves a focused text field its own commands', () => {
    const undo = vi.fn(() => true);
    const off2 = registerEditKeys('x', { undo });
    document.body.innerHTML = '<input id="t">';
    document.getElementById('t')!.focus();
    expect(runEditCommand('undo')).toBe(false);
    (document.activeElement as HTMLElement).blur();
    expect(runEditCommand('undo')).toBe(true);
    off2();
  });

  it('useEditKeys registers for the life of the component and follows the latest closure', () => {
    const seen: number[] = [];
    function Probe({ n }: { n: number }) {
      const handlers: EditHandlers = { selectAll: () => (seen.push(n), true) };
      useEditKeys(handlers);
      return null;
    }
    const { rerender, unmount } = render(<Probe n={1} />);
    press(document.body, { key: 'a', ctrlKey: true });
    rerender(<Probe n={2} />);
    press(document.body, { key: 'a', ctrlKey: true });
    unmount();
    const after = press(document.body, { key: 'a', ctrlKey: true });
    expect(seen).toEqual([1, 2]);
    expect(after.defaultPrevented).toBe(false);
  });
});

describe('lists answer Ctrl+A and Delete wherever the focus is', () => {
  let restore: () => void;
  let off: () => void;
  beforeEach(() => {
    restore = stubLayout(900, 600);
    off = bindEditKeys();
  });
  afterEach(() => {
    off();
    restore();
    clearToasts();
  });
  const items: LibraryItem[] = Array.from({ length: 4 }, (_, i) => ({
    id: `id-${i}`,
    title: `Row ${i}`,
    leading: 'texts' as const,
  }));
  const actions = (): MenuAction[] => [
    { id: 'open', label: 'Open' },
    { id: 'delete', label: 'Delete', danger: true },
  ];
  const cell = (title: string) =>
    screen
      .getByText(title, { selector: '.sp-row__title' })
      .closest<HTMLElement>('[role=gridcell]')!;

  function Screen({ onAction }: { onAction: (id: string, items: readonly LibraryItem[]) => void }) {
    return (
      <div>
        <button id="tool">Tool</button>
        <LibraryView items={items} label="Things" getActions={actions} onAction={onAction} />
      </div>
    );
  }

  it('Ctrl+A with the focus on a toolbar button selects every row; Delete then asks for all of them', async () => {
    const onAction = vi.fn();
    render(<Screen onAction={onAction} />);
    await screen.findByText('Row 0', { selector: '.sp-row__title' });
    const tool = document.getElementById('tool')!;
    tool.focus();
    fireEvent.keyDown(tool, { key: 'a', ctrlKey: true });
    expect(await screen.findByText('4 selected')).toBeTruthy();
    fireEvent.keyDown(tool, { key: 'Delete' });
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction.mock.calls[0]![0]).toBe('delete');
    expect((onAction.mock.calls[0]![1] as LibraryItem[]).map((i) => i.id)).toEqual(
      items.map((i) => i.id),
    );
  });

  it('Delete on the page body deletes the selected rows once, not twice from a row', async () => {
    const onAction = vi.fn();
    render(<Screen onAction={onAction} />);
    await screen.findByText('Row 1', { selector: '.sp-row__title' });
    fireEvent.click(cell('Row 1'));
    fireEvent.keyDown(document.body, { key: 'Delete' });
    expect(onAction).toHaveBeenCalledTimes(1);
    expect((onAction.mock.calls[0]![1] as LibraryItem[]).map((i) => i.id)).toEqual(['id-1']);
    onAction.mockClear();
    fireEvent.keyDown(cell('Row 1'), { key: 'Delete' });
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('Backspace does not delete a row, and nothing is deleted with no selection or in a text field', async () => {
    const onAction = vi.fn();
    render(
      <div>
        <input aria-label="Filter" />
        <Screen onAction={onAction} />
      </div>,
    );
    await screen.findByText('Row 0', { selector: '.sp-row__title' });
    fireEvent.keyDown(document.body, { key: 'Delete' });
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.click(cell('Row 0'));
    fireEvent.keyDown(document.body, { key: 'Backspace' });
    fireEvent.keyDown(screen.getByLabelText('Filter'), { key: 'Delete' });
    expect(onAction).not.toHaveBeenCalled();
  });

  it('does not delete when the list offers no delete for the selection', async () => {
    const onAction = vi.fn();
    render(
      <LibraryView
        items={items}
        label="Things"
        getActions={() => [{ id: 'open', label: 'Open' }]}
        onAction={onAction}
      />,
    );
    await screen.findByText('Row 0', { selector: '.sp-row__title' });
    fireEvent.click(cell('Row 0'));
    fireEvent.keyDown(document.body, { key: 'Delete' });
    expect(onAction).not.toHaveBeenCalled();
  });

  it('Ctrl+Z after a delete takes back its Undo toast', async () => {
    const onUndo = vi.fn();
    render(<Screen onAction={() => toast({ title: 'Moved “Row 1” to Trash', onUndo })} />);
    await screen.findByText('Row 1', { selector: '.sp-row__title' });
    fireEvent.click(cell('Row 1'));
    fireEvent.keyDown(document.body, { key: 'Delete' });
    await act(async () => undefined);
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    expect(onUndo).toHaveBeenCalledTimes(1);
  });
});
