import '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { ObserveWorkspace } from '../../../src/features/observe/components/ObserveWorkspace';
import { webglAvailable } from '../../../src/features/observe/lib/hooks';
import { resetObserveStore, useObserveStore } from '../../../src/features/observe/store';
import { directMockApi } from '../../contract/helpers';

let dbId = '';
let api: ReturnType<typeof directMockApi>['api'];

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
  const r = (await api.listDatabases()) as unknown as {
    data: { databases: { id: string; title: string }[] };
  };
  dbId = r.data.databases.find((d) => d.title === 'Weather and Water')!.id;
});
afterEach(() => resetObserveStore());

async function search(text: string) {
  const input = await screen.findByTestId('query-input');
  await userEvent.clear(input);
  await userEvent.type(input, `${text}{Enter}`);
}
const noResults = () => {
  expect(screen.queryAllByTestId('passage-card')).toHaveLength(0);
  expect(screen.queryAllByTestId('lane-hit')).toHaveLength(0);
  expect(document.querySelectorAll('.sp-obs-selring')).toHaveLength(0);
};

describe('clearing a search clears its results everywhere', () => {
  it('"Clear the query" removes cards, rings and the selection of a result', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await userEvent.click(await screen.findByRole('radio', { name: 'Positions' }));
    await search('rain');
    const cards = await screen.findAllByTestId('passage-card');
    await screen.findAllByTestId('lane-hit');
    await userEvent.click(cards[1]!);
    await waitFor(() => expect(document.querySelectorAll('.sp-obs-selring').length).toBe(1));
    await userEvent.click(screen.getByRole('button', { name: 'Clear the query' }));
    await waitFor(noResults);
    expect(useObserveStore.getState().explorers[dbId]?.spec).toBeNull();
    expect(useObserveStore.getState().explorers[dbId]?.selectedId).toBe('');
  });

  it('Search with an empty box clears the results too, and says what to type', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await userEvent.click(await screen.findByRole('radio', { name: 'Positions' }));
    await search('rain');
    await screen.findAllByTestId('lane-hit');
    const input = await screen.findByTestId('query-input');
    await userEvent.clear(input);
    await userEvent.type(input, '{Enter}');
    await waitFor(noResults);
    expect(screen.getByTestId('query-message').textContent).toMatch(/Type a word/);
  });

  it('stays cleared after leaving the space and coming back', async () => {
    const first = render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('rain');
    await screen.findAllByTestId('passage-card');
    await userEvent.click(screen.getByRole('button', { name: 'Clear the query' }));
    await waitFor(() => expect(screen.queryAllByTestId('passage-card')).toHaveLength(0));
    first.unmount();
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await screen.findByTestId('query-input');
    expect((screen.getByTestId('query-input') as HTMLInputElement).value).toBe('');
    expect(screen.queryAllByTestId('passage-card')).toHaveLength(0);
  });

  it('Axis: Clear takes the results away', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('calm <-> violent');
    await screen.findAllByTestId('passage-card');
    await userEvent.click(screen.getByRole('button', { name: 'Clear the query' }));
    await waitFor(() => expect(screen.queryAllByTestId('passage-card')).toHaveLength(0));
  });
});
