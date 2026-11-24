import '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { ObserveWorkspace } from '../../../src/features/observe/components/ObserveWorkspace';
import { useHistoryStore } from '../../../src/features/observe/historyStore';
import { webglAvailable } from '../../../src/features/observe/lib/hooks';
import { resetObserveStore, useObserveStore } from '../../../src/features/observe/store';
import { directMockApi } from '../../contract/helpers';

let dbId = '';
let api: ReturnType<typeof directMockApi>['api'];
let queryCalls: ReturnType<typeof vi.spyOn>;

function Providers({ children }: { children: ReactNode }) {
  return (
    <ApiProvider
      api={api}
      queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {children}
    </ApiProvider>
  );
}

beforeEach(async () => {
  resetObserveStore();
  window.location.hash = '';
  webglAvailable(false);
  api = directMockApi().api;
  queryCalls = vi.spyOn(api, 'queryDatabase');
  const r = (await api.listDatabases()) as unknown as {
    data: { databases: { id: string; title: string }[] };
  };
  dbId = r.data.databases.find((d) => d.title === 'Weather and Water')!.id;
});
afterEach(() => resetObserveStore());

const input = () => screen.findByTestId('query-input') as Promise<HTMLInputElement>;
async function search(text: string) {
  const el = await input();
  await userEvent.clear(el);
  await userEvent.type(el, `${text}{Enter}`);
  await waitFor(() => expect(screen.getByTestId('pills').textContent).toContain(`"${text}"`));
  await waitFor(() => expect(screen.getAllByTestId('passage-card').length).toBeGreaterThan(0));
}
const calls = () => queryCalls.mock.calls.length;
const rows = () => screen.getAllByTestId('history-query').map((e) => e.textContent);
async function openHistory() {
  await userEvent.click(screen.getByTestId('history-open'));
  return screen.findByTestId('history-panel');
}

describe('Back and Forward', () => {
  it('step through the queries, restoring the field and the results from the cache', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    const back = await screen.findByTestId('history-back');
    const forward = screen.getByTestId('history-forward');
    expect(back.getAttribute('aria-disabled')).toBe('true');
    await search('fog');
    await search('sea');
    expect(calls()).toBe(2);
    expect(back.getAttribute('aria-disabled')).toBeNull();
    await userEvent.click(back);
    await waitFor(() => expect(screen.getByTestId('pills').textContent).toContain('"fog"'));
    expect((await input()).value).toBe('fog');
    expect(forward.getAttribute('aria-disabled')).toBeNull();
    // the results came back at once: the engine was not asked again
    expect(calls()).toBe(2);
    await userEvent.click(forward);
    await waitFor(() => expect(screen.getByTestId('pills').textContent).toContain('"sea"'));
    expect(calls()).toBe(2);
  });

  it('Alt+Left and Alt+Right do the same, but not while typing in a field', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('fog');
    await search('sea');
    const el = await input();
    el.focus();
    await userEvent.keyboard('{Alt>}{ArrowLeft}{/Alt}');
    expect(screen.getByTestId('pills').textContent).toContain('"sea"');
    (document.activeElement as HTMLElement).blur();
    await userEvent.keyboard('{Alt>}{ArrowLeft}{/Alt}');
    await waitFor(() => expect(screen.getByTestId('pills').textContent).toContain('"fog"'));
    await userEvent.keyboard('{Alt>}{ArrowRight}{/Alt}');
    await waitFor(() => expect(screen.getByTestId('pills').textContent).toContain('"sea"'));
  });

  it('does nothing behind an open dialog or menu', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('fog');
    await search('sea');
    await openHistory();
    await userEvent.keyboard('{Alt>}{ArrowLeft}{/Alt}');
    expect(screen.getByTestId('pills').textContent).toContain('"sea"');
  });

  it('a new query after going back drops the ones ahead', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('fog');
    await search('sea');
    await userEvent.click(screen.getByTestId('history-back'));
    await waitFor(() => expect(screen.getByTestId('pills').textContent).toContain('"fog"'));
    await search('rain');
    expect(screen.getByTestId('history-forward').getAttribute('aria-disabled')).toBe('true');
  });
});

describe('the History list', () => {
  it('lists queries newest first under This session, each with type, full text, database, count and time', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('fog');
    await search('sea');
    const panel = await openHistory();
    expect(within(panel).getByRole('region', { name: 'This session' })).toBeTruthy();
    expect(rows()).toEqual(['"sea"', '"fog"']);
    const first = screen.getAllByTestId('history-row')[0]!;
    expect(first.textContent).toContain('Text');
    expect(first.textContent).toContain('Weather and Water');
    expect(first.textContent).toMatch(/\d+ passages?/);
    expect(first.textContent).toMatch(/just now/);
  });

  it('puts an identical query at the top instead of listing it twice', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('fog');
    await search('sea');
    await search('fog');
    expect(useHistoryStore.getState().entries[dbId]!.map((e) => e.display)).toEqual([
      '"fog"',
      '"sea"',
    ]);
    // searching again for what is already showing counts too
    await userEvent.type(await input(), '{Enter}');
    await search('sea');
    await userEvent.type(await input(), '{Enter}');
    expect(useHistoryStore.getState().entries[dbId]).toHaveLength(2);
    expect(useHistoryStore.getState().entries[dbId]![0]!.display).toBe('"sea"');
  });

  it('one click restores the type, fields, options and results; a cached one asks the engine for nothing', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('fog');
    await userEvent.click(await screen.findByRole('switch', { name: 'Per source' }));
    await userEvent.click(screen.getByRole('switch', { name: 'Spread out' }));
    await waitFor(() => expect(calls()).toBeGreaterThanOrEqual(3));
    await userEvent.click(screen.getByRole('radio', { name: 'Arithmetic' }));
    await userEvent.type(screen.getByTestId('query-input'), 'sea + storm{Enter}');
    await waitFor(() => expect(screen.getByTestId('pills').textContent).toContain('sea + storm'));
    const before = calls();
    // the fog query, with its options, comes back from the list
    await openHistory();
    const fog = screen.getAllByTestId('history-row').find((r) => r.textContent!.includes('"fog"'))!;
    await userEvent.click(within(fog).getByRole('button', { name: /Run it again/ }));
    await waitFor(() => expect(screen.getByTestId('pills').textContent).toContain('"fog"'));
    expect(screen.getByRole('radio', { name: 'Text' }).getAttribute('aria-checked')).toBe('true');
    expect((await input()).value).toBe('fog');
    expect(screen.getByRole('switch', { name: 'Per source' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(screen.getByRole('switch', { name: 'Spread out' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(screen.queryByTestId('history-panel')).toBeNull(); // the list closes
    expect(calls()).toBe(before);
  });

  it('filters, pins and removes', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('fog');
    await search('sea');
    const panel = await openHistory();
    await userEvent.type(within(panel).getByRole('searchbox'), 'fo');
    expect(rows()).toEqual(['"fog"']);
    await userEvent.clear(within(panel).getByRole('searchbox'));
    await userEvent.click(
      within(screen.getAllByTestId('history-row')[1]!).getByRole('button', {
        name: 'Pin this query',
      }),
    );
    expect(within(panel).getByRole('region', { name: 'Pinned' })).toBeTruthy();
    expect(rows()[0]).toBe('"fog"');
    await userEvent.click(
      within(screen.getAllByTestId('history-row')[0]!).getByRole('button', {
        name: 'Remove from history',
      }),
    );
    expect(rows()).toEqual(['"sea"']);
    expect(useHistoryStore.getState().entries[dbId]).toHaveLength(2 - 1);
  });

  it('keeps earlier sessions apart, and restores one by running it again', async () => {
    useHistoryStore.getState().record(dbId, {
      id: 'old1',
      key: JSON.stringify([{ kind: 'text', text: 'lantern' }, false, false]),
      spec: { kind: 'text', text: 'lantern' },
      topN: 5,
      perSource: false,
      diversify: false,
      display: '"lantern"',
      dbId,
      dbTitle: 'Weather and Water',
      count: 5,
      at: 1000,
      pinned: false,
    });
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('fog');
    const panel = await openHistory();
    expect(within(panel).getByRole('region', { name: 'Earlier' })).toBeTruthy();
    const old = screen
      .getAllByTestId('history-row')
      .find((r) => r.textContent!.includes('lantern'))!;
    const before = calls();
    await userEvent.click(within(old).getByRole('button', { name: /Run it again/ }));
    await waitFor(() => expect(screen.getByTestId('pills').textContent).toContain('"lantern"'));
    expect(calls()).toBe(before + 1); // not in the cache: it ran again, with its own count
    expect(screen.getByRole('spinbutton', { name: 'Passages to retrieve' })).toHaveProperty(
      'value',
      '5',
    );
  });

  it('puts the Like these tray back with the query', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('fog');
    const cards = screen.getAllByTestId('passage-card');
    await userEvent.click(within(cards[0]!).getByRole('button', { name: 'Like' }));
    await userEvent.click(within(cards[1]!).getByRole('button', { name: 'Not like' }));
    await userEvent.click(await screen.findByTestId('tray-run'));
    await waitFor(() => expect(screen.getByTestId('pills').textContent).toMatch(/like 1 passage/));
    await userEvent.click(screen.getByRole('radio', { name: 'Text' }));
    await search('sea');
    expect(useObserveStore.getState().examples.like).toHaveLength(1); // the tray is still there, but this is Text
    act(() => useObserveStore.getState().clearExamples());
    await openHistory();
    const row = screen.getAllByTestId('history-row').find((r) => r.dataset.kind === 'examples')!;
    await userEvent.click(within(row).getByRole('button', { name: /Run it again/ }));
    await waitFor(() => expect(screen.getByTestId('pills').textContent).toMatch(/like 1 passage/));
    expect(screen.getByTestId('tray-like-count').textContent).toBe('Like (1 of 20)');
    expect(screen.getByTestId('tray-unlike-count').textContent).toBe('Not like (1 of 20)');
    const stored = useHistoryStore
      .getState()
      .entries[dbId]!.find((e) => e.spec.kind === 'examples')!;
    expect(stored.like).toHaveLength(1);
    expect(stored.like![0]!.text).not.toBe('');
  });

  it('is remembered per database, covering every query type', async () => {
    const specs = [
      { kind: 'text', text: 'a' },
      { kind: 'arithmetic', terms: [{ text: 'a', weight: 1 }] },
      { kind: 'axis', negative: 'calm', positive: 'violent' },
      { kind: 'both', terms: ['a', 'b'] },
      { kind: 'examples', like: ['c1'] },
      { kind: 'contrast', target: ['s1'] },
      { kind: 'surprise', scope: 'book' },
    ] as const;
    specs.forEach((spec, i) =>
      useHistoryStore.getState().record(dbId, {
        id: `e${i}`,
        key: `k${i}`,
        spec: spec as never,
        topN: 10,
        perSource: false,
        diversify: false,
        display: spec.kind,
        dbId,
        dbTitle: 'Weather and Water',
        count: i,
        at: 2000 + i,
        pinned: false,
      }),
    );
    const raw = window.localStorage.getItem('speculate.observe.history.v1')!;
    const parsed = JSON.parse(raw).state.entries[dbId] as { spec: { kind: string } }[];
    expect(parsed.map((e) => e.spec.kind).sort()).toEqual(
      ['arithmetic', 'axis', 'both', 'contrast', 'examples', 'surprise', 'text'].sort(),
    );
    expect(useHistoryStore.getState().entries.other).toBeUndefined();
  });
});
