import '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { useMap } from '../../../src/api/queries';
import { LayoutSwitch } from '../../../src/features/observe/components/LayoutSwitch';
import { MapJobCard, mapJobView } from '../../../src/features/observe/components/MapJobCard';
import {
  LAYOUT_STORE_KEY,
  requestOf,
  resetLayoutStore,
  useLayoutChoice,
  useLayoutStore,
} from '../../../src/features/observe/layoutStore';
import { normaliseMap } from '../../../src/features/observe/lib/mapData';
import { directMockApi } from '../../contract/helpers';

beforeEach(() => resetLayoutStore());
afterEach(() => resetLayoutStore());

describe('layout choice', () => {
  it('starts on Similar together and is remembered for each database on its own', () => {
    expect(useLayoutStore.getState().byDb).toEqual({});
    const s = useLayoutStore.getState();
    s.setMode('edb_a', 'spread');
    expect(useLayoutStore.getState().byDb).toEqual({ edb_a: 'spread' });
    expect(JSON.parse(localStorage.getItem(LAYOUT_STORE_KEY)!).state.byDb).toEqual({
      edb_a: 'spread',
    });
    expect(requestOf('spread')).toBe('pca');
    expect(requestOf('similar')).toBe('auto');
  });

  it('keeps only valid stored choices', async () => {
    localStorage.setItem(
      LAYOUT_STORE_KEY,
      JSON.stringify({ state: { byDb: { a: 'spread', b: 'weird', c: 3 } }, version: 1 }),
    );
    await useLayoutStore.persist.rehydrate();
    expect(useLayoutStore.getState().byDb).toEqual({ a: 'spread' });
  });
});

describe('status words', () => {
  const pca = (layout_status: 'computing' | 'failed' | 'unavailable' | 'ready') =>
    ({ layout: 'pca', layout_status }) as const;
  it('says nothing unless an arrangement is being waited for', () => {
    expect(
      mapJobView(
        'map',
        'source',
        'similar',
        { layout: 'umap', layout_status: 'ready' },
        undefined,
        null,
      ),
    ).toBeNull();
    expect(mapJobView('map', 'source', 'spread', pca('computing'), undefined, 10)).toBeNull();
    expect(mapJobView('map', 'source', 'similar', undefined, undefined, null)).toBeNull();
  });
  it('names what it is doing in plain words, with progress when known', () => {
    const a = mapJobView('map', 'source', 'similar', pca('computing'), undefined, 40)!;
    expect(a).toMatchObject({
      state: 'running',
      title: 'Arranging passages by similarity…',
      percent: 40,
    });
    expect(a.detail).toMatch(/updates by itself/);
    const b = mapJobView('map', 'theme', 'similar', pca('computing'), undefined, null)!;
    expect(b).toMatchObject({ title: 'Grouping passages by theme…', percent: null });
    const c = mapJobView('regions', 'theme', 'similar', undefined, { status: 'computing' }, 5)!;
    expect(c.title).toBe('Grouping passages by theme and naming regions…');
  });
  it('tells a failure and a too-small database', () => {
    expect(mapJobView('map', 'source', 'similar', pca('failed'), undefined, null)).toMatchObject({
      state: 'failed',
      title: expect.stringMatching(/could not be arranged/),
    });
    expect(mapJobView('map', 'theme', 'similar', pca('failed'), undefined, null)?.title).toMatch(
      /grouped by theme/,
    );
    expect(
      mapJobView('map', 'source', 'similar', pca('unavailable'), undefined, null),
    ).toMatchObject({
      state: 'note',
      title: expect.stringMatching(/Too few passages/),
    });
  });
});

describe('the switch has its words', () => {
  const choice = (mode: 'similar' | 'spread') => ({
    mode,
    setMode: () => {},
    request: 'auto' as const,
  });
  const draw = (
    props: { compact?: boolean; selectedOnly?: boolean; showMethod?: boolean },
    mode: 'similar' | 'spread' = 'similar',
  ) =>
    render(
      <ApiProvider api={directMockApi().api} queryClient={new QueryClient()}>
        <LayoutSwitch choice={choice(mode)} {...props} />
      </ApiProvider>,
    );
  it('shows both phrases and names the method quietly', () => {
    draw({ showMethod: true });
    const group = screen.getByRole('radiogroup', { name: 'Map arrangement' });
    expect(group.textContent).toBe('Similar togetherBroad spread');
    expect(screen.getByTestId('layout-method').textContent).toBe('UMAP');
    expect(
      within(group).getByRole('radio', { name: 'Broad spread' }).getAttribute('title'),
    ).toMatch(/PCA/);
  });
  it('names PCA for Broad spread', () => {
    draw({ showMethod: true }, 'spread');
    expect(screen.getByTestId('layout-method').textContent).toBe('PCA');
  });
  it('keeps the chosen phrase when it is tight, and icons with both names as tooltips when it is tighter', () => {
    const a = draw({ selectedOnly: true });
    let group = screen.getByRole('radiogroup', { name: 'Map arrangement' });
    expect(group.textContent).toBe('Similar together');
    expect(within(group).getByRole('radio', { name: 'Broad spread (PCA)' })).toBeTruthy();
    a.unmount();
    draw({ compact: true });
    group = screen.getByRole('radiogroup', { name: 'Map arrangement' });
    expect(group.textContent).toBe('');
    expect(within(group).getByRole('radio', { name: 'Similar together (UMAP)' })).toBeTruthy();
    expect(within(group).getByRole('radio', { name: 'Broad spread (PCA)' })).toBeTruthy();
  });
});

function Probe({ dbId }: { dbId: string }) {
  const choice = useLayoutChoice(dbId);
  const q = useMap(dbId, choice.request);
  const data = q.data ? normaliseMap(q.data) : null;
  return (
    <div>
      <LayoutSwitch choice={choice} />
      <MapJobCard
        dbId={dbId}
        grouping="source"
        mode={choice.mode}
        view="map"
        map={q.data}
        regions={undefined}
      />
      <output data-testid="shown" data-layout={data?.layout ?? ''} data-x={data?.pos[0] ?? ''} />
    </div>
  );
}

async function setup(layoutMs: number, clock: { t: number }) {
  const { api, engine } = directMockApi({ layoutMs, now: () => clock.t, jobDurationMs: 50 });
  const list = (await api.listDatabases()) as unknown as {
    data: { databases: { id: string; title: string }[] };
  };
  const dbId = list.data.databases.find((d) => d.title === 'Weather and Water')!.id;
  const view = render(
    <ApiProvider
      api={api}
      queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Probe dbId={dbId} />
    </ApiProvider>,
  );
  return { ...view, engine, dbId };
}
const shown = () => screen.getByTestId('shown');

describe('LayoutSwitch with the mock engine', () => {
  it('shows the broad spread and a quiet status while arranging, then swaps to the similarity layout', async () => {
    const clock = { t: 1_000_000 };
    const { engine } = await setup(2000, clock);
    await waitFor(() => expect(screen.getByTestId('map-job-card')).toBeTruthy());
    expect(screen.getByTestId('map-job-title').textContent).toMatch(
      /^Arranging passages by similarity…/,
    );
    expect(shown().dataset.layout).toBe('pca');
    const spreadX = shown().dataset.x;
    clock.t += 1000; // half way
    await waitFor(() => expect(screen.getByTestId('map-job-card').textContent).toMatch(/50 %/), {
      timeout: 3000,
    });
    clock.t += 1500; // done
    await waitFor(() => expect(shown().dataset.layout).toBe('umap'), { timeout: 3000 });
    expect(screen.getByTestId('map-job-card').dataset.state).toBe('done');
    expect(screen.getByTestId('map-job-title').textContent).toMatch(/Arranged by similarity/);
    expect(shown().dataset.x).not.toBe(spreadX);
    expect(engine.requests.some((r) => /\/jobs\/job_/.test(r.path))).toBe(true);
  });

  it('switches both ways, asks for the spread explicitly, and remembers the choice', async () => {
    const clock = { t: 1_000_000 };
    const { engine, dbId } = await setup(0, clock);
    await waitFor(() => expect(shown().dataset.layout).toBe('umap'));
    const group = screen.getByRole('radiogroup', { name: 'Map arrangement' });
    await userEvent.click(within(group).getByRole('radio', { name: 'Broad spread' }));
    await waitFor(() => expect(shown().dataset.layout).toBe('pca'));
    expect(engine.requests.some((r) => /\/map\?.*layout=pca/.test(r.path))).toBe(true);
    expect(useLayoutStore.getState().byDb[dbId]).toBe('spread');
    await userEvent.click(within(group).getByRole('radio', { name: 'Similar together' }));
    await waitFor(() => expect(shown().dataset.layout).toBe('umap'));
    expect(useLayoutStore.getState().byDb[dbId]).toBe('similar');
  });

  it('opens on the remembered choice', async () => {
    const clock = { t: 1_000_000 };
    const { api } = directMockApi({ layoutMs: 0 });
    const list = (await api.listDatabases()) as unknown as {
      data: { databases: { id: string; title: string }[] };
    };
    const dbId = list.data.databases[0]!.id;
    useLayoutStore.getState().setMode(dbId, 'spread');
    render(
      <ApiProvider
        api={api}
        queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <Probe dbId={dbId} />
      </ApiProvider>,
    );
    await waitFor(() => expect(shown().dataset.layout).toBe('pca'));
    expect(
      within(screen.getByRole('radiogroup', { name: 'Map arrangement' }))
        .getByRole('radio', { name: 'Broad spread' })
        .getAttribute('aria-checked'),
    ).toBe('true');
    void clock;
  });

  it('offers Try again when the arrangement failed', async () => {
    const { api, engine } = directMockApi();
    const choice = { mode: 'similar' as const, setMode: () => {}, request: 'auto' as const };
    await act(async () => {
      render(
        <ApiProvider
          api={api}
          queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <MapJobCard
            dbId="edb_x"
            grouping="source"
            mode={choice.mode}
            view="map"
            regions={undefined}
            map={{
              db_id: 'edb_x',
              chunk_count: 0,
              model: 'm',
              cached: false,
              points: [],
              layout: 'pca',
              layout_status: 'failed',
            }}
          />
        </ApiProvider>,
      );
    });
    expect(screen.getByTestId('map-job-card').textContent).toMatch(/could not be arranged/);
    await userEvent.click(screen.getByTestId('map-job-retry'));
    await waitFor(() =>
      expect(
        engine.requests.some((r) => /\/databases\/edb_x\/map\?.*layout=umap/.test(r.path)),
      ).toBe(true),
    );
  });
});

describe('the mock engine for a first run', () => {
  it('starts with no library when asked to', async () => {
    const { api } = directMockApi({ empty: true });
    const sources = (await api.listSources()) as unknown as { data: { sources: unknown[] } };
    const dbs = (await api.listDatabases()) as unknown as { data: { databases: unknown[] } };
    expect(sources.data.sources).toEqual([]);
    expect(dbs.data.databases).toEqual([]);
  });
});
