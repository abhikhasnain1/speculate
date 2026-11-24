import '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import axe from 'axe-core';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLabelScores, useLabels } from '../../../src/api/queries';
import { ApiProvider } from '../../../src/api/provider';
import { LabelsSection } from '../../../src/features/observe/components/LabelsSection';
import type { ActiveLabel } from '../../../src/features/observe/lib/labels';
import { resetObserveStore } from '../../../src/features/observe/store';
import { directMockApi } from '../../contract/helpers';

let api: ReturnType<typeof directMockApi>['api'];
let dbId = '';
let ids: string[] = [];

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

/** The section wired the way Observe wires it: the label list and the active label's scores come from the API. */
function Harness({ start = null }: { start?: ActiveLabel | null }) {
  const labels = useLabels(dbId);
  const [active, setActive] = useState<ActiveLabel | null>(start);
  const [colouring, setColouring] = useState(false);
  const scores = useLabelScores(active?.id);
  return (
    <>
      <LabelsSection
        dbId={dbId}
        labels={labels.data ?? []}
        loading={labels.isLoading}
        active={active}
        onActive={setActive}
        scores={{
          data: scores.data,
          loading: scores.isLoading,
          error: scores.isError ? scores.error.message : undefined,
          onRetry: () => void scores.refetch(),
        }}
        tray={{ like: 0, unlike: 0 }}
        onNewFromTray={() => undefined}
        onNewFromTag={() => undefined}
        onRename={() => undefined}
        colouring={colouring}
        onColouring={setColouring}
        selectedId=""
        onSelect={() => undefined}
      />
      <output data-testid="state">
        {active ? `${active.id}:${active.threshold}` : 'none'}:{colouring ? 'colour' : 'plain'}
      </output>
    </>
  );
}

beforeEach(async () => {
  resetObserveStore();
  api = directMockApi().api;
  const dbs = await api.listDatabases('');
  if (!dbs.ok) throw new Error('no databases');
  dbId = dbs.data.databases.find((d) => d.title === 'Weather and Water')!.id;
  const map = await api.getMap(dbId, { edges: false });
  if (!map.ok) throw new Error('no map');
  ids = map.data.points.map((p) => p.chunk_id);
});
afterEach(() => resetObserveStore());

describe('the Labels section', () => {
  it('explains what a label is when there is none, and offers the two ways to make one', async () => {
    render(<Harness />, { wrapper: Providers });
    expect(await screen.findByTestId('labels-empty')).toHaveTextContent('ranks every passage');
    await userEvent.click(screen.getByTestId('label-new'));
    expect(
      await screen.findByRole('menuitem', { name: /From the examples I picked/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /From a book tag or field/ })).toBeInTheDocument();
  });

  it('shows how sure a label with few examples is, and asks for counter-examples', async () => {
    const r = await api.createLabel(dbId, { name: 'Wet', like: ids.slice(0, 2) });
    if (!r.ok) throw new Error('create failed');
    render(<Harness start={{ id: r.data.label.id, threshold: 0 }} />, { wrapper: Providers });
    const sure = await screen.findByTestId('label-confidence');
    expect(sure).toHaveAttribute('data-level', 'few');
    expect(sure).toHaveTextContent('Only 2 examples: the ranking is rough');
    expect(screen.getByTestId('label-evidence')).toHaveTextContent(
      '2 examples, 0 counter-examples',
    );
    expect(screen.getByTestId('label-ask-counter')).toBeInTheDocument();
  });

  it('lists the top ten and the bottom ten, each with its percentile', async () => {
    const r = await api.createLabel(dbId, { name: 'Wet', like: ids.slice(0, 2) });
    if (!r.ok) throw new Error('create failed');
    render(<Harness start={{ id: r.data.label.id, threshold: 0 }} />, { wrapper: Providers });
    const top = await screen.findByTestId('label-top');
    expect(within(top).getAllByTestId('label-row')).toHaveLength(10);
    expect(within(top).getAllByTestId('label-row-pct')[0]).toHaveTextContent('percentile');
    await userEvent.click(screen.getByRole('radio', { name: 'Bottom 10' }));
    const bottom = await screen.findByTestId('label-bottom');
    expect(within(bottom).getAllByTestId('label-row')).toHaveLength(10);
  });

  it('adds a top passage as a counter-example and scores the label again', async () => {
    const r = await api.createLabel(dbId, { name: 'Wet', like: ids.slice(0, 2) });
    if (!r.ok) throw new Error('create failed');
    render(<Harness start={{ id: r.data.label.id, threshold: 0 }} />, { wrapper: Providers });
    const top = await screen.findByTestId('label-top');
    await userEvent.click(within(top).getAllByTestId('label-add-unlike')[0]!);
    await waitFor(() =>
      expect(screen.getByTestId('label-evidence')).toHaveTextContent(
        '2 examples, 1 counter-example',
      ),
    );
    await waitFor(() => expect(screen.queryByTestId('label-ask-counter')).not.toBeInTheDocument());
  });

  it('removes an example from the edit list', async () => {
    const r = await api.createLabel(dbId, { name: 'Wet', like: ids.slice(0, 3) });
    if (!r.ok) throw new Error('create failed');
    render(<Harness start={{ id: r.data.label.id, threshold: 0 }} />, { wrapper: Providers });
    await userEvent.click(await screen.findByTestId('label-examples-toggle'));
    const rows = await screen.findAllByTestId('label-example-like');
    expect(rows).toHaveLength(3);
    await userEvent.click(within(rows[0]!).getByRole('button', { name: /Remove/ }));
    await waitFor(() => expect(screen.getAllByTestId('label-example-like')).toHaveLength(2));
  });

  it('Delete on a focused example removes it, as its button does', async () => {
    const r = await api.createLabel(dbId, { name: 'Wet', like: ids.slice(0, 3) });
    if (!r.ok) throw new Error('create failed');
    render(<Harness start={{ id: r.data.label.id, threshold: 0 }} />, { wrapper: Providers });
    await userEvent.click(await screen.findByTestId('label-examples-toggle'));
    const rows = await screen.findAllByTestId('label-example-like');
    rows[0]!.focus();
    await userEvent.keyboard('{Delete}');
    await waitFor(() => expect(screen.getAllByTestId('label-example-like')).toHaveLength(2));
  });

  it('says what the threshold keeps, and a book-tag label says a tag describes the book', async () => {
    const facets = await api.getFacets(dbId);
    if (!facets.ok) throw new Error('no facets');
    const field = facets.data.fields.find((f) => f.key === 'tags' || f.key === 'authors')!;
    const value = field.values.find((v) => v.role === 'value')!;
    const r = await api.createLabel(dbId, {
      name: 'Tagged',
      seed: { field: field.key, value: value.value },
    });
    if (!r.ok) throw new Error('create failed');
    render(<Harness start={{ id: r.data.label.id, threshold: 60 }} />, { wrapper: Providers });
    expect(await screen.findByTestId('label-seed-note')).toHaveTextContent('describes the book');
    expect(await screen.findByTestId('label-threshold-note')).toHaveTextContent(
      'passages rank at the 60th percentile or higher',
    );
    expect(screen.getByTestId('label-confidence')).toHaveAttribute('data-level', 'book');
  });

  it('chooses a label: it goes on the map and colours it, and "No label" lets go', async () => {
    const r = await api.createLabel(dbId, { name: 'Wet', like: ids.slice(0, 2) });
    if (!r.ok) throw new Error('create failed');
    render(<Harness />, { wrapper: Providers });
    await userEvent.click(await screen.findByRole('combobox', { name: 'Label on the map' }));
    await userEvent.click(await screen.findByRole('option', { name: /Wet/ }));
    await waitFor(() =>
      expect(screen.getByTestId('state')).toHaveTextContent(`${r.data.label.id}:0:colour`),
    );
    await userEvent.click(screen.getByRole('combobox', { name: 'Label on the map' }));
    await userEvent.click(await screen.findByRole('option', { name: 'No label' }));
    await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('none:plain'));
  });

  it('has no axe violations with a label open, its examples listed and the menu closed', async () => {
    const r = await api.createLabel(dbId, {
      name: 'Wet',
      like: ids.slice(0, 2),
      unlike: ids.slice(2, 3),
    });
    if (!r.ok) throw new Error('create failed');
    const { container } = render(<Harness start={{ id: r.data.label.id, threshold: 30 }} />, {
      wrapper: Providers,
    });
    await screen.findByTestId('label-top');
    await userEvent.click(screen.getByTestId('label-examples-toggle'));
    await screen.findAllByTestId('label-example-like');
    const found = (
      await axe.run(container, {
        rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
      })
    ).violations;
    expect(found.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  });
});
