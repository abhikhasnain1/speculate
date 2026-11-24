// Library lists and details panel, release polish batch 2: loading counts, the selection model, the shared
// multi-selection inspector, the empty-list inspector, paths, tag filter pruning, groups used by variants.
import { fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiProvider } from '../../../src/api/provider';
import { CollectionsScreen } from '../../../src/features/collections/CollectionsScreen';
import { DatabasesScreen } from '../../../src/features/databases/DatabasesScreen';
import { GroupsScreen } from '../../../src/features/groups/GroupsScreen';
import { SourcesScreen } from '../../../src/features/sources/SourcesScreen';
import { TextsScreen } from '../../../src/features/texts/TextsScreen';
import { TrashScreen } from '../../../src/features/trash/TrashScreen';
import { PathValue } from '../../../src/features/library/common';
import { useTagFilter } from '../../../src/features/tags';
import { ActiveProjectProvider, prefsStore, DEFAULT_PREFS_FOR_TESTS } from '../../../src/shell';
import { directMockApi } from '../../contract/helpers';
import { setup } from './harness';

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
const bar = () => screen.queryByRole('toolbar', { name: 'Selection actions' });

describe('header counts while loading (item 49)', () => {
  it.each([
    ['Sources', <SourcesScreen key="s" />, /^Loading…$/],
    ['Collections', <CollectionsScreen key="c" />, /^Loading…$/],
    ['Databases', <DatabasesScreen key="d" />, /^Loading…$/],
    ['Texts', <TextsScreen key="t" />, /^Loading…$/],
    ['Groups', <GroupsScreen key="g" />, /^Loading…$/],
  ])('%s shows a placeholder, never "0", until the list arrives', async (_name, ui, re) => {
    open(ui);
    const sub = document.querySelector('.sp-pageheader__sub');
    expect(sub?.textContent).toMatch(re);
    expect(document.body.textContent).not.toMatch(
      /\b0 (source texts|collections|databases|texts|groups)\b/,
    );
    await waitFor(() =>
      expect(document.querySelectorAll('.sp-row__title').length).toBeGreaterThan(0),
    );
  });
});

describe('selection model (item 50) on a real screen', () => {
  it('one click selects and shows the inspector without the bulk bar; a second row with Ctrl brings the bar', async () => {
    const user = userEvent.setup();
    open(<SourcesScreen />);
    await screen.findByText('A Field Guide to Weather', { selector: '.sp-row__title' });
    await user.click(cell('A Field Guide to Weather'));
    expect(await screen.findByTestId('inspector-source')).toBeTruthy();
    expect(bar()).toBeNull();
    await user.keyboard('{Control>}');
    await user.click(cell('Salt Atlas'));
    await user.keyboard('{/Control}');
    expect(screen.getByText('2 selected')).toBeTruthy();
    expect(await screen.findByTestId('inspector-multi')).toBeTruthy();
  });

  it('Enter on a source row opens its details, not the Embed sheet', async () => {
    const user = userEvent.setup();
    open(<SourcesScreen />);
    await screen.findByText('A Field Guide to Weather', { selector: '.sp-row__title' });
    await user.click(cell('A Field Guide to Weather'));
    cell('A Field Guide to Weather').focus();
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('dialog', { name: /embed/i })).toBeNull();
    await waitFor(() =>
      expect(document.activeElement?.closest('.sp-lib__inspector') ?? null).not.toBeNull(),
    );
  });
});

describe('multi-selection inspector (item 8)', () => {
  const pickTwo = async (a: string, b: string) => {
    const user = userEvent.setup();
    await screen.findByText(a, { selector: '.sp-row__title' });
    await user.click(cell(a));
    await user.keyboard('{Control>}');
    await user.click(cell(b));
    await user.keyboard('{/Control}');
    return { user, insp: await screen.findByTestId('inspector-multi') };
  };

  it('Sources: count, shared tags, add to project, and its own Embed and Add to collection', async () => {
    open(<SourcesScreen />);
    const { insp } = await pickTwo('Cartographies of Rain', 'Salt Atlas');
    expect(within(insp).getByText('2 source texts selected')).toBeTruthy();
    // both carry "Maps": it shows as the tag on all selected
    expect(within(insp).getByRole('group', { name: /Tags on all selected/ })).toBeTruthy();
    expect(within(insp).getByRole('button', { name: 'Add all to project' })).toBeTruthy();
    expect(within(insp).getByRole('button', { name: /Embed/ })).toBeTruthy();
    expect(within(insp).getByRole('button', { name: /Add to collection/ })).toBeTruthy();
    expect(within(insp).getByRole('button', { name: 'Delete' })).toBeTruthy();
  });

  it.each([
    [
      'Databases',
      <DatabasesScreen key="d" />,
      'Orchard Letters and Almanac',
      'Lantern Archive draft',
      'database',
    ],
    [
      'Collections',
      <CollectionsScreen key="c" />,
      'Orchard Papers',
      'Weather and Water',
      'collection',
    ],
    ['Texts', <TextsScreen key="t" />, 'Notes toward a Tide Table', 'Small Hours', 'text'],
  ])('%s shares the same inspector with tags, project and delete', async (_n, ui, a, b, noun) => {
    open(ui);
    const { insp } = await pickTwo(a, b);
    expect(within(insp).getByText(new RegExp(`2 ${noun}s selected`))).toBeTruthy();
    expect(within(insp).getByRole('group', { name: /Tags on all selected/ })).toBeTruthy();
    expect(within(insp).getByRole('button', { name: 'Add all to project' })).toBeTruthy();
    expect(within(insp).getByRole('button', { name: 'Delete' })).toBeTruthy();
  });

  it('adds every selected row to a project', async () => {
    const { engine, api } = open(<DatabasesScreen />);
    const { user, insp } = await pickTwo('Orchard Letters and Almanac', 'Lantern Archive draft');
    void api;
    await user.click(within(insp).getByRole('button', { name: 'Add all to project' }));
    const list = await screen.findByRole('list', { name: 'Projects' });
    const first = within(list).getAllByRole('button')[0]!;
    await user.click(first);
    await waitFor(() => expect(screen.getByText(/Added 2 items to/)).toBeTruthy());
    const attached = engine.projects.flatMap((p: { items: { item_kind: string }[] }) =>
      p.items.filter((i) => i.item_kind === 'db'),
    );
    expect(attached.length).toBeGreaterThanOrEqual(2);
  });
});

describe('empty lists (item 56)', () => {
  it('Trash draws its empty illustration once and has no details panel', async () => {
    open(<TrashScreen />);
    await screen.findByText('The trash is empty');
    expect(screen.queryByText('Select an item')).toBeNull();
    expect(
      document.querySelectorAll('.sp-illustration, [data-illustration]').length,
    ).toBeLessThanOrEqual(1);
    expect(document.querySelector('.sp-lib__split--noside')).not.toBeNull();
  });
});

describe('paths in an inspector (item 48)', () => {
  it('wraps at the separators and copies the whole path', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const path = 'C:/Users/example/Documents/Invented Texts/a_field_guide_to_weather.epub';
    const { container } = (await import('@testing-library/react')).render(
      <PathValue path={path} />,
    );
    const text = container.querySelector('.lib-path__text')!;
    expect(text.textContent).toBe(path);
    // a word-break opportunity after every separator, none inside a name
    expect(text.querySelectorAll('wbr').length).toBe(path.split('/').length - 1);
    fireEvent.click(screen.getByRole('button', { name: 'Copy path' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(path));
  });
});

describe('tag filter (P3)', () => {
  it('drops a tag that was deleted from the registry and offers a removable chip for each active tag', async () => {
    const { api, engine } = directMockApi({ jobDurationMs: 10 });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <ApiProvider api={api} queryClient={qc}>
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      </ApiProvider>
    );
    const { result } = renderHook(() => useTagFilter(), { wrapper });
    await waitFor(() => expect(qc.getQueryData(['tags', 'list'])).toBeTruthy());
    const live = (qc.getQueryData(['tags', 'list']) as { name: string }[])[0]!.name;
    const { act } = await import('@testing-library/react');
    act(() => {
      result.current.toggle(live);
      result.current.toggle('A tag that never existed');
    });
    // the unknown one is pruned as soon as the registry is known; the real one stays, with a chip
    await waitFor(() => expect(result.current.selected).toEqual([live]));
    expect(result.current.chips.map((c) => c.label)).toEqual([`Tag ▸ ${live}`]);
    act(() => result.current.chips[0]!.onToggle());
    expect(result.current.selected).toEqual([]);
    void engine;
  });
});

describe('groups: variants that use the group (item 6)', () => {
  it('lists the variants made from the group, each linking to Compose', async () => {
    const user = userEvent.setup();
    open(<GroupsScreen />);
    await screen.findByText('Rain paragraphs', { selector: '.sp-row__title' });
    await user.click(cell('Rain paragraphs'));
    const insp = await screen.findByTestId('inspector-group');
    const use = await within(insp).findByTestId('group-use');
    await user.click(within(use).getByRole('button'));
    expect(window.location.hash).toMatch(/^#\/compose\/[^?]+\?variant=/);
  });
});

describe('groups in use by variants: Trash says so (R12 wiki)', () => {
  it('deleting a used group warns in the toast, and Empty trash names what it kept and why', async () => {
    const user = userEvent.setup();
    const ctx = open(<GroupsScreen />);
    await screen.findByText('Rain paragraphs', { selector: '.sp-row__title' });
    await user.click(cell('Rain paragraphs'));
    const insp = await screen.findByTestId('inspector-group');
    const use = await within(insp).findByTestId('group-use');
    const usedBy = within(use).getAllByRole('button')[0]!.textContent!;
    await user.click(within(insp).getByRole('button', { name: 'Delete' }));
    const warn = await screen.findAllByText(/“Rain paragraphs” is still used by/);
    expect(warn.length).toBeGreaterThan(0);
    expect(warn[0]!.textContent).toContain(usedBy);
    expect(warn[0]!.textContent).toMatch(/Empty trash keeps it/);
    // and what Empty trash says afterwards
    const out = ctx.engine.handle('DELETE', '/v2/trash', null) as { body: { skipped: unknown[] } };
    expect(JSON.stringify(out.body.skipped)).toContain('Rain paragraphs');
  });
});

describe('shared queries (P3)', () => {
  const wrap = (api: ReturnType<typeof directMockApi>['api']) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <ApiProvider api={api} queryClient={qc}>
        {children}
      </ApiProvider>
    );
    return { qc, wrapper };
  };

  it('the databases query polls while a job runs and stops when it is done, for every screen that uses it', async () => {
    const { api } = directMockApi({ jobDurationMs: 10 });
    const real = api.listDatabases.bind(api);
    let calls = 0;
    api.listDatabases = async (...args: Parameters<typeof real>) => {
      const r = await real(...args);
      calls += 1;
      if (r.ok)
        r.data.databases[0]!.latest_job = {
          id: 'job_x',
          status: calls < 3 ? 'running' : 'succeeded',
          progress: { completed: calls, total: 3, stage: 'embedding' },
        } as never;
      return r;
    };
    const { wrapper } = wrap(api);
    const { renderHook } = await import('@testing-library/react');
    const { useDatabases } = await import('../../../src/api/queries');
    renderHook(() => useDatabases(), { wrapper });
    await waitFor(() => expect(calls).toBeGreaterThanOrEqual(3), { timeout: 4000 });
    const settled = calls;
    await new Promise((r) => setTimeout(r, 1000));
    expect(calls).toBe(settled);
  });

  it('selecting texts reads zines from one cached query, not one request per zine per click', async () => {
    const user = userEvent.setup();
    const { engine } = open(<TextsScreen />);
    await screen.findByText('Salt on the Windowsill', { selector: '.sp-row__title' });
    const zineGets = () =>
      engine.requests.filter((r) => r.method === 'GET' && /^\/v2\/zines\/[^/?]+$/.test(r.path))
        .length;
    await user.click(cell('Salt on the Windowsill'));
    await screen.findByTestId('inspector-text');
    await waitFor(() => expect(zineGets()).toBeGreaterThanOrEqual(0));
    await new Promise((r) => setTimeout(r, 200));
    const afterFirst = zineGets();
    await user.click(cell('Small Hours'));
    await user.click(cell('Salt on the Windowsill'));
    await user.click(cell('Notes toward a Tide Table'));
    await new Promise((r) => setTimeout(r, 200));
    expect(zineGets()).toBe(afterFirst);
  });
});
