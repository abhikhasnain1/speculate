import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CollectionsScreen } from '../../../src/features/collections/CollectionsScreen';
import { DatabasesScreen } from '../../../src/features/databases/DatabasesScreen';
import { GroupsScreen } from '../../../src/features/groups/GroupsScreen';
import { ProjectsScreen } from '../../../src/features/projects/ProjectsScreen';
import { SourcesScreen, saveBulkTags } from '../../../src/features/sources/SourcesScreen';
import { TextsScreen } from '../../../src/features/texts/TextsScreen';
import { ActiveProjectProvider, prefsStore, DEFAULT_PREFS_FOR_TESTS } from '../../../src/shell';
import { setup } from './harness';

let restore: () => void = () => undefined;
beforeEach(() => prefsStore.set({ ...DEFAULT_PREFS_FOR_TESTS }));
afterEach(() => {
  restore();
  document.body.style.pointerEvents = '';
  localStorage.clear();
  vi.restoreAllMocks();
});

const refuse = (what: string) => ({
  ok: false as const,
  status: 500,
  error: { code: 'save_failed', message: `${what} refused`, details: null, status: 500 },
});
const cell = (title: string) =>
  screen.getByText(title, { selector: '.sp-row__title' }).closest<HTMLElement>('[role=gridcell]')!;

type Api = ReturnType<typeof setup>['api'];
const cases: {
  name: string;
  ui: ReactElement;
  row: string;
  inspector: string;
  field: string;
  value: string;
  fail: (api: Api) => void;
}[] = [
  {
    name: 'Sources',
    ui: <SourcesScreen />,
    row: 'Salt Atlas',
    inspector: 'inspector-source',
    field: 'Title',
    value: 'Salt Atlas II',
    fail: (api) => void vi.spyOn(api, 'patchSource').mockResolvedValue(refuse('Source')),
  },
  {
    name: 'Collections',
    ui: <CollectionsScreen />,
    row: 'Weather and Water',
    inspector: 'inspector-collection',
    field: 'Name',
    value: 'Weather and Wind',
    fail: (api) => void vi.spyOn(api, 'patchCollection').mockResolvedValue(refuse('Collection')),
  },
  {
    name: 'Databases',
    ui: <DatabasesScreen />,
    row: 'Weather and Water',
    inspector: 'inspector-database',
    field: 'Title',
    value: 'Weather and Wind',
    fail: (api) => void vi.spyOn(api, 'patchDatabase').mockResolvedValue(refuse('Database')),
  },
  {
    name: 'Projects',
    ui: <ProjectsScreen />,
    row: 'Weather Studies',
    inspector: 'inspector-project',
    field: 'Name',
    value: 'Weather Studies II',
    fail: (api) => void vi.spyOn(api, 'patchProject').mockResolvedValue(refuse('Project')),
  },
  {
    name: 'Groups',
    ui: <GroupsScreen />,
    row: 'Rain paragraphs',
    inspector: 'inspector-group',
    field: 'Name',
    value: 'Rain pages',
    fail: (api) => void vi.spyOn(api, 'patchGroup').mockResolvedValue(refuse('Group')),
  },
];

describe('a failed inspector edit shows the error and puts the old value back', () => {
  it.each(cases)('$name', async (c) => {
    const user = userEvent.setup();
    const ctx = setup(<ActiveProjectProvider>{c.ui}</ActiveProjectProvider>);
    restore = ctx.restore;
    c.fail(ctx.api);
    await screen.findByText(c.row, { selector: '.sp-row__title' });
    fireEvent.click(cell(c.row));
    const insp = await screen.findByTestId(c.inspector);
    await user.click(
      within(insp).getByRole('button', { name: new RegExp(`^${c.field}: ${c.row}`) }),
    );
    const input = within(insp).getByRole('textbox', { name: c.field });
    fireEvent.change(input, { target: { value: c.value } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(await within(insp).findByRole('alert')).toHaveTextContent('refused');
    // Blur gives up: the field closes on the value that was saved.
    await user.click(document.body);
    await waitFor(() => expect(within(insp).queryByRole('textbox', { name: c.field })).toBeNull());
    expect(
      within(insp).getByRole('button', { name: new RegExp(`^${c.field}: ${c.row}`) }),
    ).toBeTruthy();
  });
});

describe('Texts', () => {
  it('shows the error for a failed title edit', async () => {
    const user = userEvent.setup();
    const ctx = setup(<TextsScreen />);
    restore = ctx.restore;
    vi.spyOn(ctx.api, 'patchText').mockResolvedValue(refuse('Text'));
    await waitFor(() =>
      expect(document.querySelectorAll('.sp-row__title').length).toBeGreaterThan(0),
    );
    fireEvent.click(document.querySelector('.sp-row__title')!.closest('[role=gridcell]')!);
    const insp = await screen.findByTestId('inspector-text');
    await user.click(within(insp).getByRole('button', { name: /^Title: / }));
    const input = within(insp).getByRole('textbox', { name: 'Title' });
    fireEvent.change(input, { target: { value: 'A new title' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(await within(insp).findByRole('alert')).toHaveTextContent('Text refused');
  });
});

describe('tags and metadata', () => {
  it('toasts when a tag save fails instead of dropping the error', async () => {
    const user = userEvent.setup();
    const ctx = setup(<SourcesScreen />);
    restore = ctx.restore;
    vi.spyOn(ctx.api, 'patchSource').mockResolvedValue(refuse('Tags'));
    await screen.findByText('Salt Atlas', { selector: '.sp-row__title' });
    fireEvent.click(cell('Salt Atlas'));
    const insp = await screen.findByTestId('inspector-source');
    await user.click(within(insp).getByRole('button', { name: 'Add tag' }));
    await user.type(await screen.findByRole('combobox', { name: 'New tag' }), 'fresh{Enter}');
    expect(await screen.findByText('Could not save the tags')).toBeInTheDocument();
    expect(screen.getByText('Tags refused')).toBeInTheDocument();
  });

  it('bulk tag edits save what they can and report how many failed', async () => {
    const save = vi.fn((id: string) =>
      id === 'b' ? Promise.reject(new Error('Offline')) : Promise.resolve(),
    );
    const failed = await saveBulkTags(
      [
        { id: 'a', tags: ['x'] },
        { id: 'b', tags: ['x'] },
        { id: 'c', tags: ['x'] },
      ],
      save,
    );
    expect(save).toHaveBeenCalledTimes(3);
    expect(failed).toBe(1);
  });
});
