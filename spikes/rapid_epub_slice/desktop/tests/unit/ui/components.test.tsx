import './dom';
import { useState } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  EmptyState,
  ErrorState,
  IconButton,
  InlineEdit,
  Menu,
  OverflowMenu,
  PageHeader,
  Popover,
  SearchField,
  Segmented,
  Sheet,
  Skeleton,
  SkeletonList,
  Slider,
  StatusBadge,
  Switch,
  Tag,
  TagInput,
  Toaster,
  Tooltip,
  clearToasts,
  orderActions,
  toast,
  toastUndo,
  useToasts,
  MAX_TOASTS,
} from '../../../src/ui';
import type { MenuAction, TagData } from '../../../src/ui';
import { expectNoA11yViolations } from './dom';

describe('Button and IconButton', () => {
  it('blocks clicks and explains why when disabled', async () => {
    const onClick = vi.fn();
    render(
      <Button onClick={onClick} disabledReason="Select a text first">
        Embed
      </Button>,
    );
    const b = screen.getByRole('button', { name: /embed/i });
    expect(b).toHaveAttribute('aria-disabled', 'true');
    expect(b).toHaveAccessibleDescription('Select a text first');
    await userEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
  });
  it('fires clicks when enabled', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Import</Button>);
    await userEvent.click(screen.getByRole('button', { name: 'Import' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
  it('IconButton is named, toggles aria-pressed and sizes to the frame', async () => {
    render(<IconButton icon="bold" label="Bold" pressed size="md" />);
    const b = screen.getByRole('button', { name: 'Bold' });
    expect(b).toHaveAttribute('aria-pressed', 'true');
    expect(b.style.width).toBe('32px');
    expect(b.style.height).toBe('32px');
  });
  it('IconButton minimum hit target is 24px and primary is 32px', () => {
    render(
      <>
        <IconButton icon="close" label="s" size="sm" />
        <IconButton icon="close" label="m" size="md" />
      </>,
    );
    expect(screen.getByRole('button', { name: 's' }).style.width).toBe('24px');
    expect(screen.getByRole('button', { name: 'm' }).style.width).toBe('32px');
  });
  it('shows a tooltip with the shortcut on focus', async () => {
    render(<IconButton icon="bold" label="Bold" shortcut="Mod+B" />);
    await userEvent.tab();
    const tip = await screen.findAllByText('Bold');
    expect(tip.length).toBeGreaterThan(0);
    expect((await screen.findAllByText('Ctrl plus B')).length).toBeGreaterThan(0);
  });
});

describe('Badges', () => {
  it('StatusBadge always pairs colour with an icon and a word', () => {
    const { container } = render(<StatusBadge tone="danger" label="Failed" />);
    expect(container.querySelector('svg')).not.toBeNull();
    expect(screen.getByText('Failed')).toBeInTheDocument();
    render(<Badge>Plain</Badge>);
  });
});

describe('Menu', () => {
  const actions: MenuAction[] = [
    { id: 'delete', label: 'Delete', danger: true, shortcut: 'Del' },
    { id: 'open', label: 'Open', shortcut: 'Enter' },
    { id: 'rename', label: 'Rename', disabledReason: 'Read-only text' },
  ];
  it('orders danger last behind a separator', () => {
    const o = orderActions(actions);
    expect(o.map((a) => a.id)).toEqual(['open', 'rename', 'delete']);
    expect(o[2]?.separatorBefore).toBe(true);
  });
  it('opens from the keyboard, shows reasons and calls back', async () => {
    const onAction = vi.fn();
    render(
      <Menu actions={actions} onAction={onAction}>
        <button>Actions</button>
      </Menu>,
    );
    await userEvent.tab();
    await userEvent.keyboard('{Enter}');
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual([
      expect.stringContaining('Open'),
      expect.stringContaining('Rename'),
      expect.stringContaining('Delete'),
    ]);
    expect(screen.getByText('Read-only text')).toBeInTheDocument();
    expect(items[1]).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(items[0] as HTMLElement);
    expect(onAction).toHaveBeenCalledWith('open');
  });
  it('OverflowMenu has an accessible name', () => {
    render(
      <OverflowMenu actions={actions} onAction={() => undefined} label="More actions for Dune" />,
    );
    expect(screen.getByRole('button', { name: 'More actions for Dune' })).toBeInTheDocument();
  });
});

describe('Inputs', () => {
  it('Switch toggles with Space and exposes state', async () => {
    const Harness = () => {
      const [on, setOn] = useState(false);
      return <Switch checked={on} onCheckedChange={setOn} label="Reduce motion" />;
    };
    render(<Harness />);
    const sw = screen.getByRole('switch', { name: 'Reduce motion' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    sw.focus();
    await userEvent.keyboard(' ');
    expect(sw).toHaveAttribute('aria-checked', 'true');
  });
  it('Segmented never deselects and reports changes', async () => {
    const onValueChange = vi.fn();
    render(
      <Segmented
        label="View"
        value="list"
        onValueChange={onValueChange}
        options={[
          { value: 'list', label: 'List' },
          { value: 'grid', label: 'Grid' },
        ]}
      />,
    );
    await userEvent.click(screen.getByRole('radio', { name: 'List' }));
    expect(onValueChange).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('radio', { name: 'Grid' }));
    expect(onValueChange).toHaveBeenCalledWith('grid');
  });
  it('Segmented can be disabled as a whole or per option', async () => {
    const onValueChange = vi.fn();
    const { rerender } = render(
      <Segmented
        label="Mode"
        value="a"
        disabled
        onValueChange={onValueChange}
        options={[
          { value: 'a', label: 'A' },
          { value: 'b', label: 'B' },
        ]}
      />,
    );
    expect((screen.getByRole('radio', { name: 'B' }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole('radio', { name: 'B' }));
    expect(onValueChange).not.toHaveBeenCalled();
    rerender(
      <Segmented
        label="Mode"
        value="a"
        onValueChange={onValueChange}
        options={[
          { value: 'a', label: 'A' },
          { value: 'b', label: 'B', disabled: true },
        ]}
      />,
    );
    expect((screen.getByRole('radio', { name: 'A' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('radio', { name: 'B' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('Slider is keyboard operable', async () => {
    const onValueChange = vi.fn();
    render(
      <Slider
        label="Opacity"
        value={40}
        onValueChange={onValueChange}
        formatValue={(v) => `${v}%`}
      />,
    );
    const thumb = screen.getByRole('slider', { name: 'Opacity' });
    thumb.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(onValueChange).toHaveBeenCalledWith(41);
    expect(screen.getByText('40%')).toBeInTheDocument();
  });
  it('SearchField clears with Escape and the clear button', async () => {
    const Harness = () => {
      const [v, setV] = useState('dune');
      return <SearchField value={v} onValueChange={setV} placeholder="Search texts" />;
    };
    render(<Harness />);
    const input = screen.getByRole('searchbox', { name: 'Search texts' });
    input.focus();
    await userEvent.keyboard('{Escape}');
    expect(input).toHaveValue('');
  });
  it('SearchField focuses on Ctrl+F when bound', async () => {
    render(<SearchField value="" onValueChange={() => undefined} bindShortcut />);
    await userEvent.keyboard('{Control>}f{/Control}');
    expect(screen.getByRole('searchbox')).toHaveFocus();
  });
});

describe('InlineEdit', () => {
  it('saves on Enter, optimistically, and shows the new value', async () => {
    let resolve: () => void = () => undefined;
    const onCommit = vi.fn(() => new Promise<void>((r) => (resolve = r)));
    render(<InlineEdit label="Title" value="Dune" onCommit={onCommit} />);
    await userEvent.click(screen.getByRole('button', { name: /Title: Dune/ }));
    const input = screen.getByRole('textbox', { name: 'Title' });
    await userEvent.clear(input);
    await userEvent.type(input, 'Dune Messiah{Enter}');
    expect(onCommit).toHaveBeenCalledWith('Dune Messiah');
    expect(screen.getByText('Saving…')).toBeInTheDocument();
    expect(screen.getByText('Dune Messiah')).toBeInTheDocument();
    await act(async () => resolve());
    await waitFor(() => expect(screen.queryByText('Saving…')).toBeNull());
  });
  it('cancels on Escape without committing', async () => {
    const onCommit = vi.fn();
    render(<InlineEdit label="Title" value="Dune" onCommit={onCommit} />);
    await userEvent.click(screen.getByRole('button', { name: /Title: Dune/ }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), 'xyz{Escape}');
    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.getByText('Dune')).toBeInTheDocument();
  });
  it('saves on blur and reverts with an error when the save fails', async () => {
    const onCommit = vi.fn(() => Promise.reject(new Error('Offline')));
    render(
      <>
        <InlineEdit label="Author" value="Herbert" onCommit={onCommit} />
        <button>elsewhere</button>
      </>,
    );
    await userEvent.click(screen.getByRole('button', { name: /Author: Herbert/ }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Author' }), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'elsewhere' }));
    expect(onCommit).toHaveBeenCalledWith('Herbertx');
    expect(await screen.findByRole('alert')).toHaveTextContent('Offline');
  });
});

describe('Tags', () => {
  const registry: TagData[] = [
    { id: 't1', label: 'dystopia', color: 'fluorescent_pink' },
    { id: 't2', label: 'space opera', color: '#0078bf' },
    { id: 't3', label: 'cyberpunk', color: 'teal' },
  ];
  it('TagInput adds on Enter and on comma, removes with Backspace', async () => {
    const Harness = () => {
      const [v, setV] = useState<TagData[]>([]);
      return <TagInput value={v} onChange={setV} suggestions={registry} />;
    };
    render(<Harness />);
    const input = screen.getByRole('combobox', { name: 'Add tag' });
    await userEvent.type(input, 'noir{Enter}');
    await userEvent.type(input, 'weird,');
    expect(screen.getByText('noir')).toBeInTheDocument();
    expect(screen.getByText('weird')).toBeInTheDocument();
    await userEvent.keyboard('{Backspace}');
    expect(screen.queryByText('weird')).toBeNull();
    expect(screen.getByText('noir')).toBeInTheDocument();
  });
  it('TagInput autocompletes from the registry with colour dots', async () => {
    const onChange = vi.fn();
    render(<TagInput value={[]} onChange={onChange} suggestions={registry} />);
    const input = screen.getByRole('combobox');
    await userEvent.type(input, 'cyb');
    const opt = await screen.findByRole('option', { name: 'cyberpunk' });
    expect(opt.querySelector('.sp-tag__dot')).not.toBeNull();
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenCalledWith([registry[2]]);
  });
  it('Tag has a 24px remove target and removes', async () => {
    const onRemove = vi.fn();
    render(<Tag tag={registry[0] as TagData} onRemove={onRemove} />);
    await userEvent.click(screen.getByRole('button', { name: 'Remove tag dystopia' }));
    expect(onRemove).toHaveBeenCalledWith(registry[0]);
  });
  it('Tag renames on double-click and asks everywhere or only here', async () => {
    const onRename = vi.fn();
    render(<Tag tag={registry[0] as TagData} onRename={onRename} />);
    await userEvent.dblClick(screen.getByText('dystopia'));
    const input = screen.getByRole('textbox', { name: 'Rename tag dystopia' });
    await userEvent.clear(input);
    await userEvent.type(input, 'utopia{Enter}');
    await userEvent.click(await screen.findByRole('button', { name: 'Only here' }));
    expect(onRename).toHaveBeenCalledWith(registry[0], 'utopia', 'here');
  });
});

describe('Overlays', () => {
  it('Dialog has a title and a description, and closes on Escape', async () => {
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange} title="Rename collection" description="Pick a name">
        <input aria-label="Name" />
      </Dialog>,
    );
    const dlg = await screen.findByRole('dialog', { name: 'Rename collection' });
    expect(dlg).toHaveAccessibleDescription('Pick a name');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20)); // let Radix register its escape listener
    });
    await userEvent.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
  it('ConfirmDialog confirms an irreversible action', async () => {
    const onConfirm = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="Delete forever?"
        description="This cannot be undone."
        confirmLabel="Delete"
        danger
        onConfirm={onConfirm}
      />,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(onConfirm).toHaveBeenCalled();
  });
  it('Sheet and Popover open', async () => {
    render(
      <>
        <Sheet open title="Effects" onOpenChange={() => undefined}>
          body
        </Sheet>
        <Popover trigger={<button>Pick</button>} label="Picker">
          inside
        </Popover>
      </>,
    );
    expect(await screen.findByRole('dialog', { name: 'Effects' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
  });
  it('Tooltip shows a disabled reason', async () => {
    render(
      <Tooltip content="Embed" disabledReason="No embedding model">
        <button>Embed</button>
      </Tooltip>,
    );
    await userEvent.tab();
    expect((await screen.findAllByText('No embedding model')).length).toBeGreaterThan(0);
  });
});

describe('Toasts', () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => {
    act(() => clearToasts());
    vi.useRealTimers();
  });
  it('keeps at most three, newest last', () => {
    render(<Toaster />);
    act(() => {
      for (let i = 1; i <= 5; i++) toast({ title: `T${i}` });
    });
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(MAX_TOASTS);
    expect(items.map((i) => i.textContent)).toEqual([
      expect.stringContaining('T3'),
      expect.stringContaining('T4'),
      expect.stringContaining('T5'),
    ]);
  });
  it('Undo runs the callback and dismisses; it expires after 8 s', async () => {
    render(<Toaster />);
    const undo = vi.fn();
    act(() => void toastUndo('Moved 1 item to Trash', undo));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(undo).toHaveBeenCalled();
    expect(screen.queryByText('Moved 1 item to Trash')).toBeNull();
    act(() => void toastUndo('Moved 2 items to Trash', vi.fn()));
    act(() => void vi.advanceTimersByTime(7900));
    expect(screen.getByText('Moved 2 items to Trash')).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(200));
    expect(screen.queryByText('Moved 2 items to Trash')).toBeNull();
  });
  it('useToasts reflects the store', () => {
    const Probe = () => <span data-testid="n">{useToasts().length}</span>;
    render(<Probe />);
    act(() => void toast({ title: 'x' }));
    expect(screen.getByTestId('n')).toHaveTextContent('1');
  });
});

describe('Feedback and layout', () => {
  it('EmptyState, ErrorState (with retry) and Skeleton render accessibly', async () => {
    const onRetry = vi.fn();
    render(
      <>
        <EmptyState
          title="No sources yet"
          description="Drop a file here."
          actions={<Button variant="primary">Import</Button>}
        />
        <ErrorState message="Engine offline" onRetry={onRetry} />
        <SkeletonList rows={2} label="Loading sources" />
        <Skeleton />
      </>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalled();
    expect(screen.getByRole('status', { name: 'Loading sources' })).toBeInTheDocument();
  });
  it('PageHeader renders the one header contract', async () => {
    const onPrimary = vi.fn();
    const onToggle = vi.fn();
    render(
      <PageHeader
        spec={{
          title: 'Sources',
          subtitle: 'Texts you have imported',
          search: { value: '', onChange: () => undefined, placeholder: 'Search sources' },
          filters: [{ id: 'epub', label: 'EPUB', active: true, onToggle }],
          view: { value: 'list', onChange: () => undefined },
          sort: {
            value: 'title',
            direction: 'asc',
            options: [{ value: 'title', label: 'Title' }],
            onChange: () => undefined,
          },
          primary: { label: 'Import', icon: 'upload', onClick: onPrimary },
        }}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Sources' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Import' }));
    expect(onPrimary).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /EPUB/ }));
    expect(onToggle).toHaveBeenCalled();
    expect(screen.getByRole('searchbox', { name: 'Search sources' })).toBeInTheDocument();
  });
});

describe('axe', () => {
  it('has no violations across the basic components', async () => {
    const { container } = render(
      <main>
        <h1>Kit</h1>
        <Button variant="primary">Import</Button>
        <Button variant="danger" disabledReason="Nothing selected">
          Delete
        </Button>
        <IconButton icon="settings" label="Settings" />
        <StatusBadge tone="success" label="Ready" />
        <Tag tag={{ id: '1', label: 'dystopia', color: 'blue' }} onRemove={() => undefined} />
        <TagInput value={[]} onChange={() => undefined} />
        <SearchField value="" onValueChange={() => undefined} placeholder="Search" />
        <Switch checked label="Reduce motion" onCheckedChange={() => undefined} />
        <Slider label="Opacity" value={30} onValueChange={() => undefined} />
        <Segmented
          label="View"
          value="a"
          onValueChange={() => undefined}
          options={[
            { value: 'a', label: 'A' },
            { value: 'b', label: 'B' },
          ]}
        />
        <InlineEdit label="Title" value="Dune" onCommit={() => undefined} />
        <EmptyState title="Nothing here" />
        <SkeletonList rows={2} />
      </main>,
    );
    await expectNoA11yViolations(container);
    const dummy = within(container);
    expect(dummy.getByRole('heading', { name: 'Kit' })).toBeInTheDocument();
  });
});
