import './dom';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  InlineEdit,
  LibraryView,
  MAX_TOASTS,
  Toaster,
  clearToasts,
  toast,
  toastUndo,
} from '../../../src/ui';
import type { LibraryItem, MenuAction } from '../../../src/ui';
import { stubLayout } from './dom';

describe('InlineEdit focus and error state', () => {
  it('returns focus to the display button after Enter and after Escape', async () => {
    const user = userEvent.setup();
    render(<InlineEdit label="Title" value="Dune" onCommit={() => undefined} />);
    await user.click(screen.getByRole('button', { name: /Title: Dune/ }));
    await user.type(screen.getByRole('textbox', { name: 'Title' }), 'x{Enter}');
    await waitFor(() => expect(screen.getByRole('button', { name: /^Title: / })).toHaveFocus());
    await user.keyboard('{F2}');
    await user.type(screen.getByRole('textbox', { name: 'Title' }), 'y{Escape}');
    await waitFor(() => expect(screen.getByRole('button', { name: /^Title: / })).toHaveFocus());
  });

  it('blur after an error reverts and closes instead of committing the same value again', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn(() => Promise.reject(new Error('Offline')));
    render(
      <>
        <InlineEdit label="Title" value="Dune" onCommit={onCommit} />
        <button>elsewhere</button>
      </>,
    );
    await user.click(screen.getByRole('button', { name: /Title: Dune/ }));
    await user.type(screen.getByRole('textbox', { name: 'Title' }), 'x{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Offline');
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'elsewhere' }));
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('button', { name: /Title: Dune\./ })).toBeInTheDocument();
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('blur after a validation error reverts and closes', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(
      <>
        <InlineEdit
          label="Title"
          value="Dune"
          onCommit={onCommit}
          validate={(v) => (v ? null : 'A title is needed')}
        />
        <button>elsewhere</button>
      </>,
    );
    await user.click(screen.getByRole('button', { name: /Title: Dune/ }));
    await user.clear(screen.getByRole('textbox', { name: 'Title' }));
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('A title is needed');
    await user.click(screen.getByRole('button', { name: 'elsewhere' }));
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(onCommit).not.toHaveBeenCalled();
  });
});

describe('Toasts: undo, timers, alerts', () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => {
    act(() => clearToasts());
    vi.useRealTimers();
  });

  it('never evicts a toast that has an Undo before its time is up', () => {
    render(<Toaster />);
    act(() => {
      toastUndo('Moved “A” to Trash', vi.fn());
      for (let i = 1; i <= MAX_TOASTS + 2; i++) toast({ title: `T${i}` });
    });
    expect(screen.getByText('Moved “A” to Trash')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    expect(screen.queryByText('T1')).toBeNull();
    expect(screen.getByText(`T${MAX_TOASTS + 2}`)).toBeInTheDocument();
  });

  it('restarts the timer when a toast is issued again with the same id', () => {
    render(<Toaster />);
    act(() => void toast({ id: 'x', title: 'Saved', durationMs: 1000 }));
    act(() => void vi.advanceTimersByTime(800));
    act(() => void toast({ id: 'x', title: 'Saved', durationMs: 1000 }));
    act(() => void vi.advanceTimersByTime(800));
    expect(screen.getByText('Saved')).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(300));
    expect(screen.queryByText('Saved')).toBeNull();
  });

  it('announces danger toasts as alerts and others politely', () => {
    const { container } = render(<Toaster />);
    act(() => {
      toast({ title: 'Fine', tone: 'success' });
      toast({ title: 'Broken', tone: 'danger' });
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Broken');
    expect(screen.getByRole('alert')).not.toHaveTextContent('Fine');
    expect(container.querySelector('[aria-live=polite]')).toHaveTextContent('Fine');
  });

  it('reports an Undo that fails', async () => {
    render(<Toaster />);
    act(() => void toastUndo('Moved to Trash', () => Promise.reject(new Error('Gone'))));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Could not undo')).toBeInTheDocument();
    expect(screen.getByText('Gone')).toBeInTheDocument();
  });
});

describe('LibraryView keys on a row’s own buttons, and the cursor after a delete', () => {
  let restore: () => void;
  beforeEach(() => {
    restore = stubLayout(900, 600);
  });
  afterEach(() => restore());

  const actions = (): MenuAction[] => [
    { id: 'rename', label: 'Rename', shortcut: 'F2' },
    { id: 'delete', label: 'Delete', danger: true, shortcut: 'Del' },
  ];
  const make = (ids: string[], onClick = vi.fn()): LibraryItem[] =>
    ids.map((id) => ({
      id,
      title: `Text ${id}`,
      leading: 'texts' as const,
      primaryAction: { label: 'Open', onClick },
    }));
  const cell = (id: string) =>
    document.querySelector<HTMLElement>(`[data-item-id="${id}"]`) as HTMLElement;

  it('ignores Space, arrows, F2 and Delete when the target is a row button', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(
      <LibraryView
        items={make(['a', 'b', 'c'])}
        label="Texts"
        getActions={actions}
        onAction={onAction}
      />,
    );
    act(() => cell('a').focus());
    await user.keyboard('{ArrowDown}'); // cursor on b (selected)
    expect(cell('b')).toHaveFocus();
    await user.tab(); // the Open button of row b
    const open = screen.getAllByRole('button', { name: 'Open' })[1]!;
    expect(open).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(cell('c').getAttribute('aria-selected')).toBe('false');
    expect(cell('b').getAttribute('aria-selected')).toBe('true');
    await user.keyboard(' '); // clicks Open; must not toggle the row off
    expect(cell('b').getAttribute('aria-selected')).toBe('true');
    await user.keyboard('{F2}{Delete}');
    expect(onAction).not.toHaveBeenCalled();
  });

  it('moves the cursor to the neighbouring row after a delete so keys keep working', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    const { rerender } = render(
      <LibraryView
        items={make(['a', 'b', 'c'])}
        label="Texts"
        getActions={actions}
        onAction={onAction}
      />,
    );
    act(() => cell('b').focus());
    expect(cell('b')).toHaveFocus();
    rerender(
      <LibraryView
        items={make(['a', 'c'])}
        label="Texts"
        getActions={actions}
        onAction={onAction}
      />,
    );
    await waitFor(() => expect(cell('c')).toHaveFocus());
    await user.keyboard('{F2}');
    expect(onAction).toHaveBeenCalledWith('rename', [expect.objectContaining({ id: 'c' })]);
    await user.keyboard('{ArrowUp}');
    expect(cell('a')).toHaveFocus();
  });

  it('falls back to the previous row when the last row is deleted', async () => {
    const { rerender } = render(
      <LibraryView items={make(['a', 'b', 'c'])} label="Texts" getActions={actions} />,
    );
    act(() => cell('c').focus());
    rerender(<LibraryView items={make(['a', 'b'])} label="Texts" getActions={actions} />);
    await waitFor(() => expect(cell('b')).toHaveFocus());
  });
});
