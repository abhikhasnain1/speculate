import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CollectionsScreen } from '../../../src/features/collections/CollectionsScreen';
import { TextsScreen } from '../../../src/features/texts/TextsScreen';
import { GroupsScreen, shortQuery } from '../../../src/features/groups/GroupsScreen';
import {
  countsLine,
  projectCounts,
  ProjectsScreen,
} from '../../../src/features/projects/ProjectsScreen';
import { ActiveProjectProvider, prefsStore, DEFAULT_PREFS_FOR_TESTS } from '../../../src/shell';
import type { Project } from '../../../src/api/types';
import { listSubtitle } from '../../../src/features/library/format';
import { names, setup } from './harness';

let restore: () => void = () => undefined;
beforeEach(() => prefsStore.set({ ...DEFAULT_PREFS_FOR_TESTS }));
afterEach(() => {
  restore();
  document.body.style.pointerEvents = '';
  localStorage.clear();
  prefsStore.set({ ...DEFAULT_PREFS_FOR_TESTS });
});
const cell = (title: string) =>
  screen.getByText(title, { selector: '.sp-row__title' }).closest<HTMLElement>('[role=gridcell]')!;
function open(ui: React.ReactElement) {
  const ctx = setup(<ActiveProjectProvider>{ui}</ActiveProjectProvider>);
  restore = ctx.restore;
  return ctx;
}

describe('Groups', () => {
  it('lists each group with its query, database, passage count and age', async () => {
    open(<GroupsScreen />);
    await screen.findByText('Rain paragraphs', { selector: '.sp-row__title' });
    const row = cell('Rain paragraphs');
    expect(within(row).getByText(/"rain"/)).toBeTruthy();
    expect(within(row).getByText(/Weather and Water/)).toBeTruthy();
    expect(within(row).getByText(/8 passages/)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Groups' })).toBeTruthy();
  });

  it('shortens a long query to one line', () => {
    const long = 'the long grey afternoon\n' + 'x'.repeat(200);
    const s = shortQuery(long);
    expect(s.length).toBeLessThanOrEqual(70);
    expect(s.endsWith('…')).toBe(true);
    expect(s).not.toContain('\n');
    expect(shortQuery('rain')).toBe('rain');
  });

  it('filters by search', async () => {
    open(<GroupsScreen />);
    await screen.findByText('Rain paragraphs', { selector: '.sp-row__title' });
    fireEvent.change(screen.getByRole('searchbox', { name: /search/i }), {
      target: { value: 'zzzz' },
    });
    expect(await screen.findByText('No groups match')).toBeTruthy();
  });

  it('shows the inspector: database link, full query, passages with Show more, actions', async () => {
    open(<GroupsScreen />);
    await screen.findByText('Rain paragraphs', { selector: '.sp-row__title' });
    fireEvent.click(cell('Rain paragraphs'));
    const insp = await screen.findByTestId('inspector-group');
    expect(within(insp).getByRole('button', { name: 'Weather and Water' })).toBeTruthy();
    expect(within(insp).getByTestId('group-query').textContent).toBe('"rain"');
    const list = await within(insp).findByRole('list', { name: 'First passages of this group' });
    expect(list.children.length).toBeGreaterThan(0);
    expect(list.children.length).toBeLessThanOrEqual(5);
    const more = within(list).queryAllByRole('button', { name: /Show more of/ });
    if (more.length) {
      await userEvent.click(more[0]!);
      expect(within(list).getAllByRole('button', { name: /Show less of/ }).length).toBe(1);
    }
    await userEvent.click(within(insp).getByRole('button', { name: 'Open in Observe' }));
    expect(window.location.hash).toMatch(/^#\/observe\/[^?]+\?group=grp_mock_rain$/);
    await userEvent.click(within(insp).getByRole('button', { name: 'Open in Compose' }));
    expect(window.location.hash).toBe('#/compose/new?group_id=grp_mock_rain');
    await userEvent.click(within(insp).getByRole('button', { name: 'Weather and Water' }));
    expect(window.location.hash).toMatch(/^#\/databases\?focus=/);
  });

  it('renames inline through patchGroup', async () => {
    const { engine } = open(<GroupsScreen />);
    await screen.findByText('Rain paragraphs', { selector: '.sp-row__title' });
    fireEvent.click(cell('Rain paragraphs'));
    const insp = await screen.findByTestId('inspector-group');
    await userEvent.click(within(insp).getByRole('button', { name: /Name/ }));
    const input = await within(insp).findByRole('textbox', { name: 'Name' });
    // (a pointer event in jsdom lands on the split view's separator and blurs the field, so type without clicking)
    fireEvent.change(input, { target: { value: 'Downpours' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(names(engine, 'PATCH', /\/v2\/groups\//)).toHaveLength(1));
    await screen.findByText('Downpours', { selector: '.sp-row__title' });
    expect(engine.groups[0]!.name).toBe('Downpours');
  });

  it('deletes to Trash and offers Undo', async () => {
    const { engine } = open(<GroupsScreen />);
    await screen.findByText('Rain paragraphs', { selector: '.sp-row__title' });
    fireEvent.click(cell('Rain paragraphs'));
    const insp = await screen.findByTestId('inspector-group');
    await userEvent.click(within(insp).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(names(engine, 'POST', /\/v2\/trash\/bulk$/)).toHaveLength(1));
    expect(await screen.findByText('No groups yet')).toBeTruthy();
    await userEvent.click(await screen.findByRole('button', { name: /Undo/ }));
    await screen.findByText('Rain paragraphs', { selector: '.sp-row__title' });
  });

  it('explains where groups come from when there are none, with a way to Observe', async () => {
    const ctx = open(<GroupsScreen />);
    await screen.findByText('Rain paragraphs', { selector: '.sp-row__title' });
    ctx.engine.groups.length = 0;
    await act(async () => {
      await ctx.queryClient.invalidateQueries();
    });
    expect(await screen.findByText('No groups yet')).toBeTruthy();
    expect(screen.getByText(/save its passages as a group/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Go to Observe' }));
    expect(window.location.hash).toBe('#/observe');
  });
});

describe('The active project never hides the library by surprise (F31, F79)', () => {
  it('an empty active project filters nothing, and the chip says so', async () => {
    const ctx = open(<CollectionsScreen />);
    const project = ctx.engine.projects.find((p) => p.items.length === 0)!;
    prefsStore.set({ activeProjectId: project.id });
    await screen.findByText('Weather and Water', { selector: '.sp-row__title' });
    await screen.findByRole('button', {
      name: `Active project ▸ ${project.name} (empty, showing everything)`,
    });
    expect(screen.queryByText(`No collections in “${project.name}”`)).toBeNull();
  });

  it('Clear filters keeps the project; Show whole library ends it', async () => {
    const ctx = open(<CollectionsScreen />);
    await screen.findByText('Weather and Water', { selector: '.sp-row__title' });
    const project = ctx.engine.projects.find((p) => p.items.length === 0)!;
    // The project holds one source, so it narrows Collections to nothing.
    project.items.push({
      item_kind: 'source',
      item_id: ctx.engine.sources[0]!.id,
      added_at: '2026-01-01T00:00:00.000Z',
    });
    await act(async () => {
      await ctx.queryClient.invalidateQueries();
    });
    prefsStore.set({ activeProjectId: project.id });
    expect(await screen.findByText(`No collections in “${project.name}”`)).toBeTruthy();
    // Nothing but the project is filtering, so the only way out is the explicit one.
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzz' } });
    await userEvent.click(await screen.findByRole('button', { name: 'Clear filters' }));
    expect(prefsStore.get().activeProjectId).toBe(project.id);
    await userEvent.click(screen.getByRole('button', { name: 'Show whole library' }));
    expect(prefsStore.get().activeProjectId).toBeNull();
    await screen.findByText('Weather and Water', { selector: '.sp-row__title' });
  });

  it('Texts: the same', async () => {
    const ctx = open(<TextsScreen />);
    await screen.findByText('Small Hours', { selector: '.sp-row__title' });
    const project = ctx.engine.projects.find((p) => p.items.length === 0)!;
    project.items.push({
      item_kind: 'source',
      item_id: ctx.engine.sources[0]!.id,
      added_at: '2026-01-01T00:00:00.000Z',
    });
    await act(async () => {
      await ctx.queryClient.invalidateQueries();
    });
    prefsStore.set({ activeProjectId: project.id });
    expect(await screen.findByText(`No texts in “${project.name}”`)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Show whole library' }));
    expect(prefsStore.get().activeProjectId).toBeNull();
    await screen.findByText('Small Hours', { selector: '.sp-row__title' });
  });
});

describe('Header counts agree with the filtered list', () => {
  it('Texts says "N of M texts" while the active project narrows the list', async () => {
    const ctx = open(<TextsScreen />);
    await screen.findByText('Small Hours', { selector: '.sp-row__title' });
    const total = ctx.engine.texts.length;
    const project = ctx.engine.projects.find((p) => p.items.length === 0)!;
    project.items.push({
      item_kind: 'text',
      item_id: ctx.engine.texts.find((t) => t.title === 'Small Hours')!.id,
      added_at: '2026-01-01T00:00:00.000Z',
    });
    await act(async () => {
      await ctx.queryClient.invalidateQueries();
    });
    prefsStore.set({ activeProjectId: project.id });
    await waitFor(() => expect(screen.getByText(new RegExp(`^1 of ${total} texts`))).toBeTruthy());
  });

  it('listSubtitle names the shown count only when it differs', () => {
    expect(listSubtitle(false, 36, 'text', '.', 4)).toBe('4 of 36 texts.');
    expect(listSubtitle(false, 36, 'text', '.', 36)).toBe('36 texts.');
    expect(listSubtitle(false, 36, 'text', '.')).toBe('36 texts.');
    expect(listSubtitle(true, 36, 'text', '.', 4)).toBe('Loading…');
  });
});

describe('Collections empty state', () => {
  it('has one New collection button (the header) and offers Import a folder', async () => {
    const ctx = open(<CollectionsScreen />);
    ctx.engine.collections.length = 0;
    await screen.findByText('Weather and Water', { selector: '.sp-row__title' });
    await act(async () => {
      await ctx.queryClient.invalidateQueries();
    });
    expect(await screen.findByText('No collections yet')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'New collection' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Import a folder' })).toBeTruthy();
    expect(screen.queryByTestId('drop-zone')).toBeNull();
  });
});

describe('Projects as a home', () => {
  const p = (items: { item_kind: string; trashed?: boolean }[]) =>
    ({ items: items.map((i, n) => ({ item_id: `i${n}`, ...i })) }) as unknown as Project;
  it('counts sources, texts, groups and zines, ignoring trashed items', () => {
    const c = projectCounts(
      p([
        { item_kind: 'source' },
        { item_kind: 'source', trashed: true },
        { item_kind: 'text' },
        { item_kind: 'variant' },
        { item_kind: 'group' },
        { item_kind: 'db' },
      ]),
    );
    expect(c).toEqual({ sources: 1, texts: 2, groups: 1, zines: 0 });
    expect(countsLine(c)).toBe('1 source · 2 texts · 1 group · 0 zines');
  });

  it('shows each project’s contents in its row and inspector', async () => {
    open(<ProjectsScreen />);
    await screen.findByText('Weather Studies', { selector: '.sp-row__title, .lib-card__title' });
    expect(screen.getAllByText('2 sources').length).toBeGreaterThan(0);
  });
});
