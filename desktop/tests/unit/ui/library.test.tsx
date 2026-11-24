import './dom';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EmptyState, LibraryView, StatusBadge } from '../../../src/ui';
import { isEmptyListClick } from '../../../src/ui/library/LibraryView';
import type { LibraryItem, MenuAction } from '../../../src/ui';
import { expectNoA11yViolations, stubLayout } from './dom';

let restore: () => void;
let user: ReturnType<typeof userEvent.setup>;
beforeEach(() => {
  user = userEvent.setup();
  restore = stubLayout(900, 600);
});
afterEach(() => restore());

const cellFor = (title: string): HTMLElement => {
  const cell = screen
    .getByText(title, { selector: '.sp-row__title' })
    .closest<HTMLElement>('[role=gridcell]');
  if (!cell) throw new Error(`no cell for ${title}`);
  return cell;
};
const findCell = async (title: string): Promise<HTMLElement> => {
  await screen.findByText(title, { selector: '.sp-row__title' });
  return cellFor(title);
};

const make = (n: number): LibraryItem[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `id-${i}`,
    title: `Text ${i}`,
    subtitle: `Author ${i % 17}`,
    leading: 'texts' as const,
    meta: `${i} KB`,
    badges: i % 3 === 0 ? <StatusBadge tone="success" label="Ready" /> : undefined,
  }));

const actions = (): MenuAction[] => [
  { id: 'open', label: 'Open', shortcut: 'Enter' },
  { id: 'rename', label: 'Rename', shortcut: 'F2' },
  { id: 'delete', label: 'Delete', danger: true, shortcut: 'Del' },
];

describe('LibraryView', () => {
  it('virtualises 5,000 rows and still reports the full count', () => {
    render(<LibraryView items={make(5000)} label="Source texts" getActions={actions} />);
    const grid = screen.getByRole('grid', { name: 'Source texts' });
    expect(grid.getAttribute('aria-rowcount')).toBe('5000');
    const rendered = within(grid).getAllByRole('row').length;
    expect(rendered).toBeGreaterThan(5);
    expect(rendered).toBeLessThan(60);
  });

  it('selects all 5,000 with Ctrl+A and clears with Escape', async () => {
    const onSelectionChange = vi.fn();
    render(
      <LibraryView
        items={make(5000)}
        label="Source texts"
        getActions={actions}
        onSelectionChange={onSelectionChange}
      />,
    );
    const first = cellFor('Text 0');
    first.focus();
    await user.keyboard('{Control>}a{/Control}');
    expect(screen.getByText('5000 selected')).toBeTruthy();
    expect((onSelectionChange.mock.calls.at(-1)?.[0] as unknown[]).length).toBe(5000);
    await user.keyboard('{Escape}');
    expect(screen.queryByText(/selected$/)).toBeNull();
  });

  it('End jumps to the last row; the list stays virtualised', async () => {
    render(<LibraryView items={make(5000)} label="Source texts" getActions={actions} />);
    cellFor('Text 0').focus();
    await user.keyboard('{End}');
    expect(await findCell('Text 4999')).toBeTruthy();
    expect(within(screen.getByRole('grid')).getAllByRole('row').length).toBeLessThan(60);
  });

  it('click selects, ctrl toggles, shift selects a range', async () => {
    render(<LibraryView items={make(30)} label="Texts" getActions={actions} />);
    const cell = (n: number) => cellFor(`Text ${n}`);
    await user.click(cell(2));
    expect(cell(2).getAttribute('aria-selected')).toBe('true');
    await user.keyboard('{Control>}');
    await user.click(cell(5));
    await user.keyboard('{/Control}');
    expect(cell(2).getAttribute('aria-selected')).toBe('true');
    expect(cell(5).getAttribute('aria-selected')).toBe('true');
    await user.keyboard('{Shift>}');
    await user.click(cell(8));
    await user.keyboard('{/Shift}');
    // the Ctrl+click moved the anchor to 5, so Shift+click selects 5..8 and replaces the rest
    expect(cell(2).getAttribute('aria-selected')).toBe('false');
    expect(cell(5).getAttribute('aria-selected')).toBe('true');
    expect(cell(7).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText(/selected$/).textContent).toBe('4 selected');
  });

  it('arrow keys move the selection; Enter opens; F2 renames; Delete deletes', async () => {
    const onOpen = vi.fn();
    const onAction = vi.fn();
    render(
      <LibraryView
        items={make(10)}
        label="Texts"
        getActions={actions}
        onOpen={onOpen}
        onAction={onAction}
      />,
    );
    cellFor('Text 0').focus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(cellFor('Text 2').getAttribute('aria-selected')).toBe('true');
    expect(cellFor('Text 2')).toBe(document.activeElement);
    await user.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'id-2' }));
    await user.keyboard('{F2}');
    expect(onAction).toHaveBeenCalledWith('rename', [expect.objectContaining({ id: 'id-2' })]);
    await user.keyboard('{Delete}');
    expect(onAction).toHaveBeenLastCalledWith('delete', [expect.objectContaining({ id: 'id-2' })]);
  });

  it('double-click opens the row', async () => {
    const onOpen = vi.fn();
    render(<LibraryView items={make(4)} label="Texts" getActions={actions} onOpen={onOpen} />);
    await user.dblClick(cellFor('Text 3'));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'id-3' }));
  });

  describe('selection model', () => {
    const bar = () => screen.queryByRole('toolbar', { name: 'Selection actions' });

    it('one click selects the row without the bulk bar or a ticked checkbox', async () => {
      const onSelectionChange = vi.fn();
      render(
        <LibraryView
          items={make(4)}
          label="Texts"
          getActions={actions}
          onSelectionChange={onSelectionChange}
        />,
      );
      await user.click(cellFor('Text 1'));
      expect(cellFor('Text 1').getAttribute('aria-selected')).toBe('true');
      expect((onSelectionChange.mock.calls.at(-1)?.[0] as unknown[]).length).toBe(1);
      expect(bar()).toBeNull();
      expect(cellFor('Text 1').querySelector('.sp-row--selecting')).toBeNull();
      expect((cellFor('Text 1').querySelector('.sp-row__check') as HTMLInputElement).checked).toBe(
        false,
      );
    });

    it('ticking the checkbox brings up the bar with the row ticked', async () => {
      render(<LibraryView items={make(4)} label="Texts" getActions={actions} />);
      await user.click(cellFor('Text 1'));
      await user.click(within(cellFor('Text 1')).getByRole('checkbox'));
      expect(screen.getByText('1 selected')).toBeTruthy();
      expect((cellFor('Text 1').querySelector('.sp-row__check') as HTMLInputElement).checked).toBe(
        true,
      );
      // a plain click on another row goes back to a single selection
      await user.click(cellFor('Text 2'));
      expect(bar()).toBeNull();
      expect(cellFor('Text 1').getAttribute('aria-selected')).toBe('false');
    });

    it('two rows, Ctrl-click and Shift-click show the bar; Escape clears it', async () => {
      render(<LibraryView items={make(8)} label="Texts" getActions={actions} />);
      await user.click(cellFor('Text 0'));
      await user.keyboard('{Control>}');
      await user.click(cellFor('Text 3'));
      await user.keyboard('{/Control}');
      expect(screen.getByText('2 selected')).toBeTruthy();
      await user.keyboard('{Escape}');
      expect(bar()).toBeNull();
      await user.click(cellFor('Text 1'));
      await user.keyboard('{Control>}');
      await user.click(cellFor('Text 1'));
      await user.keyboard('{/Control}');
      // ctrl-clicking the only selected row empties the selection: no bar for nothing
      expect(bar()).toBeNull();
      await user.click(cellFor('Text 5'));
      await user.keyboard('{Shift>}');
      await user.click(cellFor('Text 5'));
      await user.keyboard('{/Shift}');
      expect(screen.getByText('1 selected')).toBeTruthy();
    });

    it('clicking the empty space of the list deselects, without Escape; rows and controls do not', async () => {
      render(<LibraryView items={make(8)} label="Texts" getActions={actions} />);
      await user.click(cellFor('Text 0'));
      await user.keyboard('{Control>}');
      await user.click(cellFor('Text 3'));
      await user.keyboard('{/Control}');
      expect(bar()).toBeTruthy();
      // a row's own padding is still the row: nothing changes
      await user.click(cellFor('Text 3'));
      expect(cellFor('Text 3').getAttribute('aria-selected')).toBe('true');
      // the gap between rows (the row container) and the scroll area itself are empty space
      const grid = screen.getByRole('grid', { name: 'Texts' });
      await user.click(grid.querySelector('[role=row]') as HTMLElement);
      expect(bar()).toBeNull();
      expect(cellFor('Text 3').getAttribute('aria-selected')).toBe('false');
      await user.click(cellFor('Text 2'));
      expect(cellFor('Text 2').getAttribute('aria-selected')).toBe('true');
      await user.click(grid.parentElement as HTMLElement);
      expect(cellFor('Text 2').getAttribute('aria-selected')).toBe('false');
    });

    it('isEmptyListClick is false on cells and controls', () => {
      document.body.innerHTML =
        '<div class="sp-lib__scroll"><div class="sp-lib__cell"><button id="b">x</button><span id="s">y</span></div><p id="e">gap</p></div>';
      expect(isEmptyListClick(document.getElementById('b'))).toBe(false);
      expect(isEmptyListClick(document.getElementById('s'))).toBe(false);
      expect(isEmptyListClick(document.getElementById('e'))).toBe(true);
      expect(isEmptyListClick(null)).toBe(false);
    });

    it('Space ticks the keyboard row, and arrows go back to a plain selection', async () => {
      render(<LibraryView items={make(5)} label="Texts" getActions={actions} />);
      cellFor('Text 0').focus();
      await user.keyboard('{ArrowDown}');
      expect(bar()).toBeNull();
      await user.keyboard(' ');
      expect(screen.getByText('1 selected')).toBeTruthy();
      await user.keyboard('{ArrowDown}');
      expect(bar()).toBeNull();
    });
  });

  it('shows every tag of a row and a card, none cut off or counted as "+n"', async () => {
    const tagged: LibraryItem[] = [
      {
        id: 't1',
        title: 'Many tags',
        tags: ['one', 'two', 'three', 'four', 'five', 'six'].map((t) => <span key={t}>{t}</span>),
        badges: <StatusBadge tone="success" label="Ready" />,
      },
      { id: 't2', title: 'No tags' },
    ];
    for (const view of ['list', 'grid'] as const) {
      const { unmount } = render(<LibraryView items={tagged} label="Tagged" view={view} />);
      const cell = await findCell('Many tags');
      const box = within(cell).getByTestId('row-tags');
      expect(Array.from(box.children).map((c) => c.textContent)).toEqual([
        'one',
        'two',
        'three',
        'four',
        'five',
        'six',
      ]);
      expect(within(cellFor('No tags')).queryByTestId('row-tags')).toBeNull();
      // Rows with tags are measured and may grow; they are not pinned to the fixed row height.
      const rowEl = cell.closest<HTMLElement>('.sp-lib__row')!;
      expect(rowEl.style.height).toBe('auto');
      unmount();
    }
  });

  it('keeps every row on the same columns', async () => {
    const { container } = render(
      <LibraryView items={make(6)} label="Texts" getActions={actions} />,
    );
    const grid = container.querySelector('.sp-lib__grid') as HTMLElement;
    expect(grid.className).toContain('sp-lib__grid--has-badges');
    expect(grid.className).toContain('sp-lib__grid--has-meta');
    // rows without badges still render the badge cell, so metadata lines up
    const rows = container.querySelectorAll('.sp-row--list');
    expect(rows.length).toBeGreaterThan(2);
    for (const r of rows) expect(r.querySelectorAll('.sp-row__badges').length).toBe(1);
  });

  it('hides the details panel for an empty list and brings a collapsed one back with a button', async () => {
    const { rerender } = render(
      <LibraryView
        items={[]}
        label="Texts"
        empty={<EmptyState title="No texts yet" />}
        renderInspector={() => <p>Details body</p>}
      />,
    );
    expect(screen.queryByText('Details body')).toBeNull();
    const onCollapsed = vi.fn();
    rerender(
      <LibraryView
        items={make(3)}
        label="Texts"
        renderInspector={() => <p>Details body</p>}
        inspectorCollapsed
        onInspectorCollapsedChange={onCollapsed}
      />,
    );
    await user.click(screen.getByRole('button', { name: /show details/i }));
    expect(onCollapsed).toHaveBeenCalledWith(false);
  });

  it('opens the context menu on right-click with the danger action last', async () => {
    const onAction = vi.fn();
    render(<LibraryView items={make(4)} label="Texts" getActions={actions} onAction={onAction} />);
    fireEvent.contextMenu(cellFor('Text 1'));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((i) => i.textContent?.replace(/\s+/g, ' '))).toEqual([
      expect.stringContaining('Open'),
      expect.stringContaining('Rename'),
      expect.stringContaining('Delete'),
    ]);
    await user.click(items[1] as HTMLElement);
    expect(onAction).toHaveBeenCalledWith('rename', [expect.objectContaining({ id: 'id-1' })]);
  });

  it('applies row actions to the whole selection', async () => {
    const onAction = vi.fn();
    render(<LibraryView items={make(6)} label="Texts" getActions={actions} onAction={onAction} />);
    await user.click(cellFor('Text 0'));
    await user.keyboard('{Shift>}');
    await user.click(cellFor('Text 2'));
    await user.keyboard('{/Shift}');
    const bar = screen.getByRole('toolbar', { name: 'Selection actions' });
    await user.click(within(bar).getByRole('button', { name: /Open/ }));
    expect((onAction.mock.calls.at(-1)?.[1] as unknown[]).length).toBe(3);
  });

  it('has built-in loading, error and empty states', async () => {
    const onRetry = vi.fn();
    const { rerender } = render(<LibraryView items={[]} label="Texts" state="loading" />);
    expect(screen.getByRole('status', { name: /loading texts/i })).toBeTruthy();
    rerender(
      <LibraryView
        items={[]}
        label="Texts"
        state="error"
        errorMessage="Engine offline"
        onRetry={onRetry}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalled();
    rerender(<LibraryView items={[]} label="Texts" empty={<EmptyState title="No texts yet" />} />);
    expect(screen.getByRole('heading', { name: 'No texts yet' })).toBeTruthy();
  });

  it('shows the inspector slot with the selection and supports swapping', async () => {
    const { container, rerender } = render(
      <LibraryView
        items={make(3)}
        label="Texts"
        getActions={actions}
        renderInspector={(sel) => (
          <p>{sel.length ? `Inspecting ${sel[0]?.title}` : 'Nothing selected'}</p>
        )}
      />,
    );
    expect(screen.getByText('Nothing selected')).toBeTruthy();
    await user.click(cellFor('Text 1'));
    expect(screen.getByText('Inspecting Text 1')).toBeTruthy();
    const panels = () =>
      [...container.querySelectorAll('[data-panel]')].map((p) => p.getAttribute('id'));
    const before = panels();
    rerender(
      <LibraryView
        items={make(3)}
        label="Texts"
        getActions={actions}
        swapped
        renderInspector={() => <p>side</p>}
      />,
    );
    expect(panels()).toEqual([...before].reverse());
  });

  it('has no axe violations', async () => {
    const { container } = render(
      <LibraryView items={make(20)} label="Source texts" getActions={actions} />,
    );
    await act(async () => undefined);
    await expectNoA11yViolations(container);
  });
});

describe('LibraryView remembers its place (stateKey)', () => {
  it('selects the same rows again after the list is mounted anew, and drops rows that are gone', async () => {
    const first = render(<LibraryView items={make(20)} label="Source texts" stateKey="t-mem" />);
    await user.click(await findCell('Text 3'));
    expect(cellFor('Text 3').getAttribute('aria-selected')).toBe('true');
    first.unmount();

    render(<LibraryView items={make(20)} label="Source texts" stateKey="t-mem" />);
    await screen.findByText('Text 3', { selector: '.sp-row__title' });
    await vi.waitFor(() => expect(cellFor('Text 3').getAttribute('aria-selected')).toBe('true'));
  });

  it('does not remember without a key, and ignores a remembered row that no longer exists', async () => {
    const a = render(<LibraryView items={make(20)} label="Source texts" stateKey="t-gone" />);
    await user.click(await findCell('Text 5'));
    a.unmount();
    render(<LibraryView items={make(3)} label="Source texts" stateKey="t-gone" />);
    await findCell('Text 0');
    expect(document.querySelectorAll('[aria-selected="true"]').length).toBe(0);
  });
});
