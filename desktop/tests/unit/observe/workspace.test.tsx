import '../ui/dom';
import { stubLayout } from '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import { ObserveWorkspace } from '../../../src/features/observe/components/ObserveWorkspace';
import { Chooser } from '../../../src/features/observe/components/Chooser';
import ObserveRoute from '../../../src/features/observe/routes/observe';
import { HashRouter } from '../../../src/app/router';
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
  webglAvailable(false); // jsdom has no WebGL: the 3D view shows its fallback message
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

describe('chooser', () => {
  it('lists databases only, with a short recent-groups line, and filters them', async () => {
    const restore = stubLayout(900, 600);
    try {
      render(<Chooser />, { wrapper: Providers });
      expect(await screen.findByText('Weather and Water')).toBeTruthy();
      expect(screen.getByText('Orchard Letters and Almanac')).toBeTruthy();
      expect(screen.queryByText(/Saved group/)).toBeNull();
      const recent = await screen.findByTestId('recent-groups');
      expect(within(recent).getByText('Rain paragraphs')).toBeTruthy();
      expect(
        within(recent)
          .getByText(/All groups/)
          .getAttribute('href'),
      ).toBe('#/groups');
      await userEvent.type(screen.getByRole('searchbox'), 'orchard');
      await waitFor(() => expect(screen.queryByText('Weather and Water')).toBeNull());
    } finally {
      restore();
    }
  });
  it('opens a database with one click: no checkboxes and no selection bar', async () => {
    const restore = stubLayout(900, 600);
    try {
      render(<Chooser />, { wrapper: Providers });
      const title = await screen.findByText('Weather and Water', { selector: '.sp-row__title' });
      expect(document.querySelector('.sp-row__check')).toBeNull();
      await userEvent.click(title);
      expect(window.location.hash).toBe(`#/observe/${dbId}`);
      expect(screen.queryByText(/selected/)).toBeNull();
    } finally {
      restore();
    }
  });
});

describe('chooser: databases that are not ready (F33)', () => {
  const job = (status: string, completed = 4, total = 10) => ({
    id: 'job_x',
    db_id: 'x',
    kind: 'create',
    status,
    progress: { stage: 'embed', completed, total },
    error: null,
    created_at: '',
    started_at: null,
    finished_at: null,
    updated_at: '',
  });
  function withStates(states: Record<string, unknown>) {
    const base = api;
    api = {
      ...base,
      listDatabases: async (...a: Parameters<typeof base.listDatabases>) => {
        const r = (await base.listDatabases(...a)) as unknown as {
          data: { databases: { title: string; latest_job: unknown }[] };
        };
        for (const d of r.data.databases) if (d.title in states) d.latest_job = states[d.title];
        return r as never;
      },
    } as typeof api;
  }
  it('shows what is wrong and does not open an embedding or a failed database', async () => {
    withStates({
      'Weather and Water': job('running', 4, 10),
      'Orchard Letters and Almanac': job('failed'),
    });
    const restore = stubLayout(900, 600);
    try {
      render(<Chooser />, { wrapper: Providers });
      const water = (
        await screen.findByText('Weather and Water', { selector: '.sp-row__title' })
      ).closest('.sp-row') as HTMLElement;
      expect(water.textContent).toContain('Embedding 40%');
      const orchard = screen
        .getByText('Orchard Letters and Almanac', { selector: '.sp-row__title' })
        .closest('.sp-row') as HTMLElement;
      expect(orchard.textContent).toContain('Failed');
      for (const row of [water, orchard]) {
        const open = within(row).getByText('Open').closest('button')!;
        expect(open.getAttribute('aria-disabled')).toBe('true');
        await userEvent.click(open);
      }
      expect(window.location.hash.startsWith('#/observe/')).toBe(false);
      // Enter on the row does not get round it either
      await userEvent.click(water);
      expect(window.location.hash.startsWith('#/observe/')).toBe(false);
    } finally {
      restore();
    }
  });
  it('a failed database opened by link shows why, not a broken map', async () => {
    withStates({ 'Weather and Water': job('failed') });
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    expect(await screen.findByText(/Embedding Weather and Water failed/)).toBeTruthy();
    expect(screen.queryByTestId('query-input')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Explore what was embedded' }));
    expect(await screen.findByTestId('query-input')).toBeTruthy();
  });
});

describe('explore', () => {
  it('runs a text query: pills, one result-count stepper, passage cards with highlighted words', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    expect(await screen.findByTestId('intro')).toBeTruthy();
    await search('rain');
    const cards = await screen.findAllByTestId('passage-card');
    expect(cards).toHaveLength(10);
    const pills = screen.getByTestId('pills').textContent;
    expect(pills).toContain('Query: "rain"');
    expect(pills).toContain('Model: nomic-embed-text');
    // a single stepper for the result count
    expect(screen.getAllByLabelText('Passages to retrieve')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Fewer passages' }));
    await waitFor(() => expect(screen.getAllByTestId('passage-card')).toHaveLength(9));
    expect(screen.getByTestId('result-count').textContent).toBe('9 passages');
  });

  it('F45: Enter in Must contain runs what is in the query box, not the previous query', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('rain');
    await screen.findAllByTestId('passage-card');
    const input = screen.getByTestId('query-input');
    await userEvent.clear(input);
    await userEvent.type(input, 'sea');
    await userEvent.type(screen.getByTestId('must-input'), 'the{Enter}');
    await waitFor(() => expect(screen.getByTestId('pills').textContent).toContain('Query: "sea"'));
    expect(screen.getByTestId('pills').textContent).not.toContain('Query: "rain"');
    expect(screen.getByTestId('filter-chips').textContent).toMatch(/the/);
  });

  it('F40: a word picked from Distinctive words does not stay on as Must contain for the next query', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('rain');
    await screen.findAllByTestId('passage-card');
    await userEvent.type(screen.getByTestId('must-input'), 'rain{Enter}');
    const words = await screen.findAllByTestId('kw-word');
    const word = words[0]!.getAttribute('data-word')!;
    await userEvent.click(words[0]!);
    await waitFor(() => expect(screen.getByTestId('filter-chips').textContent).toContain(word));
    // the same query again keeps the word
    await search('rain');
    expect(screen.getByTestId('filter-chips').textContent).toContain(word);
    // a different query lets go of it
    await search('sea');
    await waitFor(() => expect(screen.getByTestId('pills').textContent).toContain('Query: "sea"'));
    expect(screen.queryByTestId('filter-chips')).toBeNull();
    expect((screen.getByTestId('must-input') as HTMLInputElement).value).toBe('');
  });

  it('F40: a word the person typed into Must contain stays for the next query', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('rain');
    await screen.findAllByTestId('passage-card');
    await userEvent.type(screen.getByTestId('must-input'), 'the{Enter}');
    await search('sea');
    await waitFor(() => expect(screen.getByTestId('pills').textContent).toContain('Query: "sea"'));
    expect(screen.getByTestId('filter-chips').textContent).toContain('the');
  });

  it('detects arithmetic in free text and shows the terms with weights', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('2*sea + storm - calm');
    await waitFor(() =>
      expect(screen.getByTestId('query-message').textContent).toMatch(/Read as arithmetic/),
    );
    const rows = screen.getAllByTestId('term-row');
    expect(rows).toHaveLength(3);
    expect((within(rows[0]!).getByLabelText('Weight of term 1') as HTMLInputElement).value).toBe(
      '2',
    );
    expect(within(rows[2]!).getByLabelText('Add or subtract term 3').textContent).toBe('\u2212');
    await waitFor(() =>
      expect(screen.getByTestId('pills').textContent).toContain('2 \u00d7 sea + storm \u2212 calm'),
    );
    await screen.findAllByTestId('passage-card');
  });

  it('runs an axis query', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await userEvent.click(await screen.findByRole('radio', { name: 'Axis' }));
    await userEvent.type(screen.getByLabelText('First idea'), 'calm');
    await userEvent.type(screen.getByLabelText('Second idea'), 'violent{Enter}');
    await waitFor(() =>
      expect(screen.getByTestId('pills').textContent).toContain('calm \u2194 violent'),
    );
    await screen.findAllByTestId('passage-card');
  });

  it('the third axis field is "about", not an axis', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await userEvent.click(await screen.findByRole('radio', { name: 'Axis' }));
    const about = screen.getByLabelText('Only passages about (optional)');
    expect(about.getAttribute('placeholder')).toBe('about\u2026 (optional)');
    expect(about.getAttribute('title')).toBe('Only rank passages about this word');
    expect(screen.getByLabelText('First idea').getAttribute('placeholder')).toBe('one idea (calm)');
    expect(screen.getByLabelText('Second idea').getAttribute('placeholder')).toBe(
      'the other idea (violent)',
    );
    await userEvent.type(screen.getByLabelText('First idea'), 'calm');
    await userEvent.type(screen.getByLabelText('Second idea'), 'violent');
    await userEvent.type(about, 'sea{Enter}');
    await screen.findAllByTestId('passage-card');
    const shown = document.body.textContent ?? '';
    expect(shown).toContain('calm \u2194 violent, about "sea"');
    expect(shown).not.toMatch(/\(near "sea"\)|Position [+-]|negative end|positive end/i);
  });

  it('refuses an invalid expression with a message and no request', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('sea + ');
    expect((await screen.findByTestId('query-message')).textContent).toMatch(
      /ends with an operator/,
    );
    expect(screen.queryAllByTestId('passage-card')).toHaveLength(0);
  });

  it('3D view: the canvas has an accessible description, or says plainly that WebGL is missing', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    expect((await screen.findByTestId('webgl-fallback')).textContent).toMatch(/needs WebGL/);
  });

  it('Positions view: a position-in-book chart, score axis from the lowest to the highest score shown', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await userEvent.click(await screen.findByRole('radio', { name: 'Positions' }));
    await search('rain');
    await screen.findAllByTestId('passage-card');
    await screen.findAllByTestId('lane-hit');
    const total = screen.getAllByTestId('lane').length;
    const hits = screen.getAllByTestId('lane-hit');
    expect(hits.length).toBeGreaterThan(0);
    expect(screen.getByTestId('scale-caption').textContent).toBe('Score');
    expect(screen.getByTestId('x-axis-label').textContent).toBe('Position in the source');
    // the score ticks are the real values: the top one is the best score on the list
    const best = Math.max(
      ...screen
        .getAllByTestId('passage-card')
        .map((c) => Number(/(d.d{4})/.exec(c.textContent ?? '')?.[1] ?? 0)),
    );
    const ticks = screen.getAllByTestId('score-tick').map((t) => t.textContent);
    expect(Number(ticks[0])).toBeGreaterThanOrEqual(best - 0.006);
    expect(screen.getAllByTestId('x-tick').map((t) => t.textContent)).toEqual([
      '0%',
      '25%',
      '50%',
      '75%',
      '100%',
    ]);
    // the chart has stems, and the mock's chapters show as marks along each lane
    expect(document.querySelectorAll('.sp-obs-stem').length).toBe(hits.length);
    expect(screen.getAllByTestId('chapter-mark').length).toBeGreaterThan(0);
    // per-source off: a source with no results is hidden behind "Show all sources"
    const toggle = screen.queryByTestId('show-all-sources');
    if (toggle) {
      await userEvent.click(toggle);
      expect(screen.getAllByTestId('lane').length).toBeGreaterThan(total);
      expect(screen.getByTestId('show-all-sources').textContent).toMatch(
        /Hide sources without results/,
      );
    }
  });

  it('Positions view: clicking a point selects its card, selecting a card rings its point', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await userEvent.click(await screen.findByRole('radio', { name: 'Positions' }));
    await search('rain');
    const cards = await screen.findAllByTestId('passage-card');
    await screen.findAllByTestId('lane-hit');
    await userEvent.click(cards[2]!);
    await waitFor(() => expect(document.querySelectorAll('.sp-obs-selring').length).toBe(1));
    const ring = document.querySelector('.sp-obs-selring')!;
    const hit3 = document.querySelector('[data-testid="lane-hit"][data-rank="3"] circle')!;
    expect(ring.getAttribute('cx')).toBe(hit3.getAttribute('cx'));
    expect(ring.getAttribute('cy')).toBe(hit3.getAttribute('cy'));
  });

  it('an axis query names both poles in the legend of the 3D view', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('calm <-> violent');
    await screen.findAllByTestId('passage-card');
    const bar = await screen.findByTestId('legend-axis');
    expect(bar.textContent).toContain('calm');
    expect(bar.textContent).toContain('violent');
  });

  it('colour by source changes the legend to source names', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('rain');
    await screen.findAllByTestId('passage-card');
    expect(within(screen.getByTestId('legend')).getByText(/1 best/)).toBeTruthy();
    await userEvent.click(screen.getByRole('combobox', { name: 'Colour by' }));
    await userEvent.click(screen.getByRole('option', { name: 'Colour: source' }));
    await waitFor(() =>
      expect(screen.getByTestId('legend').querySelectorAll('li').length).toBeGreaterThan(0),
    );
  });

  it('cards: arrow keys move selection, actions show with the selection, context and exclude work', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('rain');
    const cards = await screen.findAllByTestId('passage-card');
    cards[0]!.focus();
    fireEvent.keyDown(cards[0]!, { key: 'ArrowDown' });
    await waitFor(() =>
      expect(screen.getAllByTestId('passage-card')[1]!.getAttribute('aria-current')).toBe('true'),
    );
    fireEvent.keyDown(screen.getAllByTestId('passage-card')[1]!, { key: 'ArrowUp' });
    await waitFor(() =>
      expect(screen.getAllByTestId('passage-card')[0]!.getAttribute('aria-current')).toBe('true'),
    );
    const first = screen.getAllByTestId('passage-card')[0]!;
    await userEvent.click(within(first).getByRole('button', { name: 'Exclude' }));
    expect(within(first).getByRole('button', { name: 'Include' })).toBeTruthy();
    expect(first.className).toContain('excluded');
    await userEvent.click(within(first).getByRole('button', { name: 'Show context' }));
    await waitFor(() => expect(first.querySelector('.sp-obs-card__ctx')).toBeTruthy());
    expect(within(first).getByRole('button', { name: 'Hide context' })).toBeTruthy();
  });

  it('find related runs the passage as a new text query', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('rain');
    const cards = await screen.findAllByTestId('passage-card');
    const text = cards[0]!.querySelector('.sp-obs-card__text')!.textContent!.slice(0, 20);
    await userEvent.click(within(cards[0]!).getByRole('button', { name: 'Find related' }));
    await waitFor(() =>
      expect((screen.getByTestId('query-input') as HTMLInputElement).value.startsWith(text)).toBe(
        true,
      ),
    );
  });

  it('save group: names it, leaves out an excluded passage, and the group opens read-only', async () => {
    const { rerender } = render(<ObserveWorkspace dbId={dbId} mode="explore" />, {
      wrapper: Providers,
    });
    await search('rain');
    const cards = await screen.findAllByTestId('passage-card');
    await userEvent.click(within(cards[1]!).getByRole('button', { name: 'Exclude' }));
    await userEvent.click(screen.getByRole('button', { name: /Save group/ }));
    const dialog = await screen.findByRole('dialog');
    const name = within(dialog).getByDisplayValue(/rain/) as HTMLInputElement;
    await userEvent.clear(name);
    await userEvent.type(name, 'Rain set');
    const boxes = within(dialog).getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes.filter((b) => !b.checked)).toHaveLength(1); // the excluded passage is unticked
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save group' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const list = (await api.listGroups(dbId)) as unknown as {
      data: { groups: { id: string; name: string; member_count: number }[] };
    };
    const saved = list.data.groups.find((g) => g.name === 'Rain set')!;
    expect(saved.member_count).toBe(9);
    rerender(<ObserveWorkspace dbId={dbId} groupId={saved.id} mode="explore" />);
    expect(await screen.findByTestId('group-banner')).toBeTruthy();
    expect((screen.getByTestId('query-input') as HTMLInputElement).readOnly).toBe(true);
    // a saved group is read-only: Exclude is still on the card, but unavailable, and says why
    const excludes = screen.queryAllByRole('button', { name: 'Exclude' });
    expect(excludes.length).toBeGreaterThan(0);
    for (const b of excludes) expect(b.getAttribute('aria-disabled')).toBe('true');
  });

  it('pressing Save twice creates one group, and the default name is short', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('rain over the harbour at night and the long grey sea beyond');
    await screen.findAllByTestId('passage-card');
    await userEvent.click(screen.getByRole('button', { name: /Save group/ }));
    const dialog = await screen.findByRole('dialog');
    const name = within(dialog).getByPlaceholderText('Name this group') as HTMLInputElement;
    expect(name.value).toBe('rain over the harbour at…');
    await userEvent.type(name, ' x{Enter}{Enter}');
    await userEvent.dblClick(within(dialog).getByRole('button', { name: 'Save group' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const list = (await api.listGroups(dbId)) as unknown as {
      data: { groups: { name: string }[] };
    };
    expect(list.data.groups.filter((g) => g.name.startsWith('rain over the harbour'))).toHaveLength(
      1,
    );
  });

  it('the save dialog says why it cannot save an empty name', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await search('rain');
    await screen.findAllByTestId('passage-card');
    await userEvent.click(screen.getByRole('button', { name: /Save group/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.clear(within(dialog).getByPlaceholderText('Name this group'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save group' }));
    expect((await within(dialog).findByTestId('save-error')).textContent).toBe(
      'Give the group a name.',
    );
  });

  it('has no axe violations in the explorer or the compare view', async () => {
    const { container, rerender } = render(<ObserveWorkspace dbId={dbId} mode="explore" />, {
      wrapper: Providers,
    });
    await search('rain');
    await screen.findAllByTestId('passage-card');
    await act(async () => {});
    const run = async (el: Element) =>
      (
        await axe.run(el, {
          rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
        })
      ).violations;
    expect((await run(container)).map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
    rerender(<ObserveWorkspace mode="compare" />);
    expect(await screen.findByText('Nothing to compare yet.')).toBeTruthy();
    expect((await run(container)).map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  });
});

describe('Observe remembers where you were', () => {
  it('a database comes back with its view, query, filters and selection after the explorer is closed', async () => {
    const first = render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await userEvent.click(await screen.findByRole('radio', { name: 'Positions' }));
    await search('rain');
    const cards = await screen.findAllByTestId('passage-card');
    await userEvent.type(screen.getByTestId('must-input'), 'the{Enter}');
    await waitFor(() => expect(screen.getByTestId('filter-chips').textContent).toMatch(/the/));
    const wanted = (await screen.findAllByTestId('passage-card'))[1]!;
    const id = wanted.getAttribute('data-chunk-id');
    await userEvent.click(wanted);
    await userEvent.click(screen.getByTestId('filters-toggle'));
    first.unmount();
    expect(useObserveStore.getState().lastRoute).toBe(`/observe/${dbId}`);
    expect(cards.length).toBeGreaterThan(0);

    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    expect(
      (await screen.findByRole('radio', { name: 'Positions' })).getAttribute('aria-checked'),
    ).toBe('true');
    expect((screen.getByTestId('query-input') as HTMLInputElement).value).toBe('rain');
    expect((screen.getByTestId('must-input') as HTMLInputElement).value).toBe('the');
    await screen.findAllByTestId('passage-card');
    expect(screen.getByTestId('filters-toggle').getAttribute('aria-expanded')).toBe('true');
    if (id)
      await waitFor(() =>
        expect(
          document
            .querySelector(`[data-testid="passage-card"][data-chunk-id="${id}"]`)
            ?.getAttribute('aria-current'),
        ).toBe('true'),
      );
  });

  it('a saved group or a query in the link starts clean, with only the view kept', async () => {
    useObserveStore.getState().saveExplorer(dbId, {
      view: 'overview',
      spec: { kind: 'text', text: 'rain' },
      must: { text: 'the', mode: 'word' },
    });
    render(
      <ObserveWorkspace dbId={dbId} mode="explore" initialSpec={{ kind: 'text', text: 'sea' }} />,
      { wrapper: Providers },
    );
    expect(await screen.findByRole('radio', { name: 'Overview' })).toBeTruthy();
    await waitFor(() =>
      expect((screen.getByTestId('query-input') as HTMLInputElement).value).toBe('sea'),
    );
    expect((screen.getByTestId('must-input') as HTMLInputElement).value).toBe('');
  });

  it('plain /observe returns to the open database; a deleted one falls back to the chooser', async () => {
    useObserveStore.getState().rememberRoute(`/observe/${dbId}`);
    window.location.hash = '#/observe';
    const view = render(
      <HashRouter>
        <ObserveRoute />
      </HashRouter>,
      { wrapper: Providers },
    );
    await waitFor(() => expect(window.location.hash).toBe(`#/observe/${dbId}`));
    view.unmount();

    useObserveStore.getState().rememberRoute('/observe/edb_gone');
    window.location.hash = '#/observe';
    const restore = stubLayout(900, 600);
    render(
      <HashRouter>
        <ObserveRoute />
      </HashRouter>,
      { wrapper: Providers },
    );
    expect(
      await screen.findByText('Weather and Water', { selector: '.sp-row__title' }),
    ).toBeTruthy();
    expect(window.location.hash).toBe('#/observe');
    await waitFor(() => expect(useObserveStore.getState().lastRoute).toBe(''));
    restore();
  });
});
