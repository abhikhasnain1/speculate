import '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import type { Database, Group } from '../../../src/api/types';
import { useAddCell } from '../../../src/features/observe/api';
import { QUERY_PLACEHOLDER } from '../../../src/features/observe/components/AddPanel';
import { CompareGrid } from '../../../src/features/observe/components/CompareGrid';
import {
  MAX_CELLS,
  computeShared,
  explainPair,
  jaccardAt,
  letter,
  overlapWord,
  summarise,
  type CellConfig,
} from '../../../src/features/observe/lib/compare';
import { resetObserveStore, useObserveStore } from '../../../src/features/observe/store';
import { directMockApi } from '../../contract/helpers';

// Ported from godot/speculate/tests/observe/test_observe_compare.gd (the grid logic, on the mock engine).
const q = (db_id: string, text: string, top_n = 8): CellConfig => ({
  kind: 'query',
  db_id,
  spec: { kind: 'text', text },
  top_n,
  per_source: false,
});

function setup() {
  const { api } = directMockApi();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ApiProvider api={api} queryClient={queryClient}>
      {children}
    </ApiProvider>
  );
  return { api, wrapper };
}

async function lists(api: ReturnType<typeof setup>['api']) {
  const databases = (await api.listDatabases()) as { ok: true; data: { databases: Database[] } };
  const groups = (await api.listGroups()) as { ok: true; data: { groups: Group[] } };
  return { databases: databases.data.databases, groups: groups.data.groups };
}

beforeEach(() => resetObserveStore());
afterEach(() => resetObserveStore());

describe('compare helpers', () => {
  const hit = (id: string, rank = 1) => ({ chunk_id: id, rank }) as never;
  it('marks passages that appear in several cells and counts them', () => {
    const shared = computeShared([
      { results: [hit('a'), hit('b')] },
      { results: [hit('b'), hit('c')] },
      { results: [hit('b'), hit('a')] },
    ]);
    expect(shared.get('b')?.count).toBe(3);
    expect(shared.get('a')?.count).toBe(2);
    expect(shared.has('c')).toBe(false);
  });
  it('reads Jaccard in plain language', () => {
    expect(overlapWord(1)).toBe('the same passages');
    expect(overlapWord(0)).toBe('no passages');
    expect(overlapWord(0.2)).toBe('only a few passages');
    expect(explainPair('A', 'B', 3, 10, 0.3)).toContain('3 passages in common out of 10');
  });
  it('summarises the closest and furthest pairs, and the all-same and none-shared cases', () => {
    const cells = (...sets: string[][]) =>
      sets.map((s, index) => ({ index, results: s.map((id) => ({ chunk_id: id })) })) as never;
    const mk = (sets: string[][], m: number[][], c: number[][]) => ({
      cells: cells(...sets),
      overlap: {
        size: sets.length,
        matrix: m.map((row, i) =>
          row.map((j, k) => ({ shared: [], count: c[i]![k]!, jaccard: j })),
        ),
      },
    });
    expect(
      summarise(
        mk(
          [['a'], ['a']],
          [
            [1, 1],
            [1, 1],
          ],
          [
            [1, 1],
            [1, 1],
          ],
        ),
      ),
    ).toEqual(['All 2 cells return the same passages.']);
    expect(
      summarise(
        mk(
          [['a'], ['b']],
          [
            [1, 0],
            [0, 1],
          ],
          [
            [1, 0],
            [0, 1],
          ],
        ),
      ),
    ).toEqual(['No two cells share a passage.']);
    const s = summarise(
      mk(
        [['a', 'b'], ['a', 'c'], ['z']],
        [
          [1, 1 / 3, 0],
          [1 / 3, 1, 0],
          [0, 0, 1],
        ],
        [
          [2, 1, 0],
          [1, 2, 0],
          [0, 0, 1],
        ],
      ),
    );
    expect(s[0]).toMatch(/^Closest: A and B share 1 of 3 passages \(Jaccard 0\.33\)/);
    expect(s[1]).toMatch(/^Furthest apart: B and C share 0 of 3/);
    expect(letter(0)).toBe('A');
    expect(jaccardAt(undefined, 0, 1)).toBe(0);
  });
});

describe('compare grid on the mock engine', () => {
  it('starts empty, adds four cells and shows the overlap matrix and summary', async () => {
    const { api, wrapper } = setup();
    const { databases } = await lists(api);
    const { result } = renderHook(() => useAddCell(), { wrapper });
    const db0 = databases.find((d) => d.title === 'Weather and Water')!.id;
    const db1 = databases.find((d) => d.title === 'Orchard Letters and Almanac')!.id;
    for (const cfg of [
      q(db0, 'rain'),
      q(db0, 'rain', 9),
      q(db1, 'lantern', 5),
      { kind: 'group', group_id: 'grp_mock_rain' } as CellConfig,
    ]) {
      const r = await act(() => result.current(cfg));
      expect(r.ok).toBe(true);
    }
    const { groups } = await lists(api);
    render(<CompareGrid databases={databases} groups={groups} />, { wrapper });
    await waitFor(() => expect(screen.getAllByTestId('compare-cell')).toHaveLength(4));
    const cells = screen.getAllByTestId('compare-cell');
    expect(within(cells[0]!).getByText('"rain"')).toBeTruthy();
    expect(cells[0]!.querySelector('[data-role="model"]')?.textContent).toBe('nomic-embed-text');
    expect(cells[0]!.querySelector('[data-role="count"]')?.textContent).toBe('8 passages');
    expect(cells[2]!.querySelector('[data-role="model"]')?.textContent).toBe('mxbai-embed-large');
    expect(cells[2]!.querySelector('[data-role="database"]')?.textContent).toBe(
      'Orchard Letters and Almanac',
    );
    // overlap is off until asked for: no matrix, no badges
    expect(screen.queryByTestId('matrix')).toBeNull();
    expect(screen.queryAllByTestId('shared-badge')).toHaveLength(0);
    await userEvent.click(screen.getByRole('switch', { name: 'Show overlap' }));
    await userEvent.click(screen.getByRole('button', { name: 'Overlap table' }));
    // 4x4 matrix, symmetric, with a diagonal of dashes
    const matrix = await screen.findByTestId('matrix');
    const jac = within(matrix)
      .getAllByTestId('matrix-cell')
      .map((c) => Number(c.getAttribute('data-jaccard')));
    expect(jac).toHaveLength(12);
    const grid = (i: number, j: number) => {
      const row = Array.from({ length: 4 }, (_, k) => k).filter((k) => k !== i);
      return jac[i * 3 + row.indexOf(j)]!;
    };
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 4; j++) if (i !== j) expect(grid(i, j)).toBeCloseTo(grid(j, i), 4);
    expect(grid(0, 1)).toBeGreaterThan(0.8); // the same query, one more passage: nearly the same
    expect(grid(0, 2)).toBeLessThan(1); // different databases overlap less
    // plain-language summary and hover explanations
    expect(screen.getByTestId('overlap-summary').textContent).toMatch(
      /Closest: [A-D] and [A-D] share \d+ of \d+ passages/,
    );
    expect(within(matrix).getAllByTestId('matrix-cell')[0]!.getAttribute('aria-label')).toMatch(
      /Jaccard/,
    );
    // shared passages say which other cells hold them
    const badges = screen.getAllByTestId('shared-badge');
    expect(badges.length).toBeGreaterThanOrEqual(16);
    expect(badges[0]!.textContent).toMatch(/^also in [A-D](, [A-D])*$/);
  });

  it('removes a cell and the matrix shrinks; the empty grid explains itself', async () => {
    const { api, wrapper } = setup();
    const { databases, groups } = await lists(api);
    const { result } = renderHook(() => useAddCell(), { wrapper });
    await act(() => result.current(q(databases[0]!.id, 'rain')));
    await act(() => result.current(q(databases[0]!.id, 'harbour')));
    await act(() => result.current(q(databases[0]!.id, 'lantern')));
    render(<CompareGrid databases={databases} groups={groups} />, { wrapper });
    await waitFor(() => expect(screen.getAllByTestId('compare-cell')).toHaveLength(3));
    await userEvent.click(screen.getAllByTestId('remove-cell')[1]!);
    await waitFor(() => expect(screen.getAllByTestId('compare-cell')).toHaveLength(2));
    await userEvent.click(screen.getByRole('switch', { name: 'Show overlap' }));
    await userEvent.click(screen.getByRole('button', { name: 'Overlap table' }));
    expect(within(await screen.findByTestId('matrix')).getAllByTestId('matrix-cell')).toHaveLength(
      2,
    );
    act(() => useObserveStore.getState().clearCells());
    expect(await screen.findByText('Nothing to compare yet.')).toBeTruthy();
  });

  it('Delete on a focused cell header removes the cell; on one of its buttons it does not', async () => {
    const { api, wrapper } = setup();
    const { databases, groups } = await lists(api);
    const { result } = renderHook(() => useAddCell(), { wrapper });
    await act(() => result.current(q(databases[0]!.id, 'rain')));
    await act(() => result.current(q(databases[0]!.id, 'harbour')));
    render(<CompareGrid databases={databases} groups={groups} />, { wrapper });
    await waitFor(() => expect(screen.getAllByTestId('compare-cell')).toHaveLength(2));
    screen.getAllByTestId('collapse-cell')[0]!.focus();
    await userEvent.keyboard('{Delete}');
    expect(screen.getAllByTestId('compare-cell')).toHaveLength(2);
    screen.getAllByTestId('card-head')[0]!.focus();
    await userEvent.keyboard('{Delete}');
    await waitFor(() => expect(screen.getAllByTestId('compare-cell')).toHaveLength(1));
  });

  it('adds a cell through the dialog, and duplicates one with N changed', async () => {
    const { api, wrapper } = setup();
    const { databases, groups } = await lists(api);
    const { result } = renderHook(() => useAddCell(), { wrapper });
    await act(() => result.current(q(databases[0]!.id, 'rain', 8)));
    render(<CompareGrid databases={databases} groups={groups} />, { wrapper });
    await waitFor(() => expect(screen.getAllByTestId('compare-cell')).toHaveLength(1));
    await userEvent.click(
      screen.getByRole('button', { name: 'Duplicate with one parameter changed' }),
    );
    const dialog = await screen.findByRole('dialog');
    // an unchanged copy is refused with a reason
    expect(within(dialog).getByTestId('add-reason').textContent).toMatch(
      /Already on the board as cell A/,
    );
    const n = within(dialog).getByLabelText('Passages') as HTMLInputElement;
    expect(n.value).toBe('8'); // prefilled
    await userEvent.clear(n);
    await userEvent.type(n, '3');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add copy' }));
    await waitFor(() => expect(screen.getAllByTestId('compare-cell')).toHaveLength(2));
    await userEvent.click(screen.getByRole('switch', { name: 'Show overlap' }));
    await userEvent.click(screen.getByRole('button', { name: 'Overlap table' }));
    const second = useObserveStore.getState().cells[1]!.cfg;
    expect(second.kind === 'query' && second.top_n).toBe(3);
    expect(second.kind === 'query' && second.db_id).toBe(databases[0]!.id);
    await waitFor(() => {
      const m = Number(screen.getAllByTestId('matrix-cell')[0]!.getAttribute('data-jaccard'));
      expect(m).toBeGreaterThan(0);
      expect(m).toBeLessThan(1);
    });
  });

  it('every query card can be saved as a group or opened in Compose; a saved-group card composes directly', async () => {
    const { api, wrapper } = setup();
    const { databases, groups } = await lists(api);
    const { result } = renderHook(() => useAddCell(), { wrapper });
    await act(() => result.current(q(databases[0]!.id, 'rain', 4)));
    await act(() => result.current({ kind: 'group', group_id: groups[0]!.id }));
    window.location.hash = '';
    render(<CompareGrid databases={databases} groups={groups} />, { wrapper });
    await waitFor(() => expect(screen.getAllByTestId('compare-cell')).toHaveLength(2));
    const cells = screen.getAllByTestId('compare-cell');
    // the group card has no Save, but opens in Compose at once
    expect(within(cells[1]!).queryByTestId('save-cell')).toBeNull();
    // off until the passages have loaded
    await waitFor(() => expect(within(cells[0]!).getByTestId('save-cell')).toBeTruthy());
    await waitFor(() =>
      expect(within(cells[0]!).getByTestId('save-cell').getAttribute('aria-disabled')).toBeNull(),
    );
    await userEvent.click(within(cells[0]!).getByTestId('save-cell'));
    const dlg = await screen.findByRole('dialog', { name: 'Save as paragraph group' });
    await userEvent.click(within(dlg).getByRole('button', { name: 'Save group' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Compose now opens the group just saved, without asking again
    await userEvent.click(within(cells[0]!).getByTestId('compose-cell'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.hash).toMatch(/^#\/compose\/new\?group_id=/);
    window.location.hash = '';
    await userEvent.click(within(cells[1]!).getByTestId('compose-cell'));
    expect(window.location.hash).toBe(`#/compose/new?group_id=${groups[0]!.id}`);
  });

  it('Compose on a query card that is not saved yet asks to save first, then opens it', async () => {
    const { api, wrapper } = setup();
    const { databases, groups } = await lists(api);
    const { result } = renderHook(() => useAddCell(), { wrapper });
    await act(() => result.current(q(databases[0]!.id, 'harbour', 4)));
    window.location.hash = '';
    render(<CompareGrid databases={databases} groups={groups} />, { wrapper });
    await waitFor(() =>
      expect(screen.getByTestId('compose-cell').getAttribute('aria-disabled')).toBeNull(),
    );
    await userEvent.click(screen.getByTestId('compose-cell'));
    const dlg = await screen.findByRole('dialog', { name: 'Save the group to compose with it' });
    await userEvent.click(within(dlg).getByRole('button', { name: 'Save and open Compose' }));
    await waitFor(() => expect(window.location.hash).toMatch(/^#\/compose\/new\?group_id=/));
  });

  it('duplicating a single-term arithmetic cell keeps it arithmetic', async () => {
    const { api, wrapper } = setup();
    const { databases, groups } = await lists(api);
    const { result } = renderHook(() => useAddCell(), { wrapper });
    const cfg: CellConfig = {
      kind: 'query',
      db_id: databases[0]!.id,
      spec: { kind: 'arithmetic', terms: [{ text: 'rain', weight: 1 }] },
      top_n: 8,
      per_source: false,
    };
    await act(() => result.current(cfg));
    render(<CompareGrid databases={databases} groups={groups} />, { wrapper });
    await waitFor(() => expect(screen.getAllByTestId('compare-cell')).toHaveLength(1));
    await userEvent.click(
      screen.getByRole('button', { name: 'Duplicate with one parameter changed' }),
    );
    const dialog = await screen.findByRole('dialog');
    const n = within(dialog).getByLabelText('Passages') as HTMLInputElement;
    await userEvent.clear(n);
    await userEvent.type(n, '3');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add copy' }));
    await waitFor(() => expect(useObserveStore.getState().cells).toHaveLength(2));
    const copy = useObserveStore.getState().cells[1]!.cfg;
    expect(copy.kind === 'query' && copy.spec).toEqual({
      kind: 'arithmetic',
      terms: [{ text: 'rain', weight: 1 }],
    });
  });

  it('caps the grid at nine cells and rolls back a cell the engine refuses', async () => {
    const { api, wrapper } = setup();
    const { databases } = await lists(api);
    const { result } = renderHook(() => useAddCell(), { wrapper });
    const db0 = databases[0]!.id;
    for (let i = 0; i < MAX_CELLS; i++) {
      const r = await act(() => result.current(q(db0, `lantern ${i}`, 4)));
      expect(r.ok).toBe(true);
    }
    const tenth = await act(() => result.current(q(db0, 'one too many')));
    expect(tenth.ok).toBe(false);
    expect(tenth.ok === false && tenth.error).toMatch(/up to 9 cells/);
    expect(useObserveStore.getState().cells).toHaveLength(9);
    act(() => useObserveStore.getState().clearCells());
    const bad = await act(() =>
      result.current({
        kind: 'query',
        db_id: db0,
        spec: { kind: 'arithmetic', terms: [{ text: '', weight: 1 }] },
        top_n: 5,
        per_source: false,
      }),
    );
    expect(bad.ok).toBe(false);
    expect(useObserveStore.getState().cells).toHaveLength(0);
  });
});

describe('adding to the board', () => {
  it('refuses an exact duplicate, and checks the limit again after the engine answers', async () => {
    const { api, wrapper } = setup();
    const { databases } = await lists(api);
    const { result } = renderHook(() => useAddCell(), { wrapper });
    const db0 = databases[0]!.id;
    expect((await act(() => result.current(q(db0, 'rain', 8)))).ok).toBe(true);
    const dup = await act(() => result.current(q(db0, 'rain', 8)));
    expect(dup.ok === false && dup.error).toMatch(/already on the board as cell A/);
    expect(useObserveStore.getState().cells).toHaveLength(1);
    // eight more fill the board, then two adds race for the last place
    for (let i = 0; i < 7; i++) await act(() => result.current(q(db0, `fill ${i}`, 3)));
    expect(useObserveStore.getState().cells).toHaveLength(8);
    const both = await act(() =>
      Promise.all([result.current(q(db0, 'racer one', 3)), result.current(q(db0, 'racer two', 3))]),
    );
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect(useObserveStore.getState().cells).toHaveLength(9);
  });

  it('opens the panel from the header; New query starts on the current database with real symbols', async () => {
    const { api, wrapper } = setup();
    const { databases, groups } = await lists(api);
    const second = databases[1]!;
    render(<CompareGrid databases={databases} groups={groups} currentDbId={second.id} />, {
      wrapper,
    });
    await userEvent.click(screen.getByRole('button', { name: 'Add to compare\u2026' }));
    const panel = await screen.findByRole('dialog', { name: 'Add to compare' });
    expect(within(panel).getByTestId('capacity').textContent).toBe('0 of 9 cells on the board');
    expect(within(panel).getByRole('combobox', { name: 'Database' }).textContent).toContain(
      second.title,
    );
    const input = within(panel).getByPlaceholderText(QUERY_PLACEHOLDER) as HTMLInputElement;
    expect(input.placeholder).toBe(
      'A word, a phrase, sea + storm \u2212 calm, sea & grief, or calm <-> violent',
    );
    expect(input.placeholder).not.toMatch(/\\u/);
    // `<->` reads as an axis and adds one cell
    await userEvent.type(input, 'calm <-> violent');
    await userEvent.click(within(panel).getByRole('button', { name: 'Add cell' }));
    await waitFor(() => expect(useObserveStore.getState().cells).toHaveLength(1));
    const cfg = useObserveStore.getState().cells[0]!.cfg;
    expect(cfg.kind === 'query' && cfg.db_id).toBe(second.id);
    expect(cfg.kind === 'query' && cfg.spec.kind).toBe('axis');
  });

  it('offers the current results, previews them, and adds several saved groups at once', async () => {
    const { api, wrapper } = setup();
    await api.createGroup({
      name: 'Second set',
      db_id: (await lists(api)).databases[0]!.id,
      query: { kind: 'text', text: 'harbour' },
      top_n: 4,
      per_source: false,
    });
    const { databases, groups } = await lists(api);
    expect(groups.length).toBeGreaterThanOrEqual(2);
    act(() =>
      useObserveStore.getState().setCurrent({
        cfg: q(databases[0]!.id, 'rain', 6),
        label: 'rain',
      }),
    );
    render(<CompareGrid databases={databases} groups={groups} />, { wrapper });
    await userEvent.click(screen.getByRole('button', { name: 'Add\u2026' }));
    const panel = await screen.findByRole('dialog', { name: 'Add to compare' });
    expect(within(panel).getByTestId('current-label').textContent).toContain('rain');
    expect((await within(panel).findAllByRole('listitem')).length).toBe(5); // the top five passages
    await userEvent.click(within(panel).getByRole('radio', { name: 'Saved group' }));
    const boxes = within(panel).getAllByRole('checkbox') as HTMLInputElement[];
    await userEvent.click(boxes[0]!);
    await userEvent.click(boxes[1]!);
    await userEvent.click(within(panel).getByRole('button', { name: 'Add 2 cells' }));
    await waitFor(() => expect(useObserveStore.getState().cells).toHaveLength(2));
    expect(useObserveStore.getState().cells.every((c) => c.cfg.kind === 'group')).toBe(true);
  });

  it('shows 9 of 9, disables Add and says why at the limit', async () => {
    const { api, wrapper } = setup();
    const { databases, groups } = await lists(api);
    const { result } = renderHook(() => useAddCell(), { wrapper });
    for (let i = 0; i < MAX_CELLS; i++)
      await act(() => result.current(q(databases[0]!.id, `full ${i}`, 3)));
    render(<CompareGrid databases={databases} groups={groups} />, { wrapper });
    expect(screen.getByTestId('cell-count').textContent).toBe('9 of 9 cells');
    const add = screen.getByRole('button', { name: /^Add…/ });
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(add.textContent).toMatch(/The board is full \(9 of 9\)/);
  });
});

describe('the board', () => {
  const card = (i: number) => screen.getAllByTestId('compare-cell')[i]!;
  const seed = async (n: number) => {
    const { api, wrapper } = setup();
    const { databases, groups } = await lists(api);
    const { result } = renderHook(() => useAddCell(), { wrapper });
    for (let i = 0; i < n; i++)
      await act(() => result.current(q(databases[0]!.id, `board ${i}`, 4)));
    render(<CompareGrid databases={databases} groups={groups} />, { wrapper });
    await waitFor(() => expect(screen.getAllByTestId('compare-cell')).toHaveLength(n));
    return { api, wrapper, databases, groups };
  };

  it('moves a card with Alt+arrows, resizes with Alt+Shift+arrows, announces it, and never overlaps', async () => {
    await seed(2);
    const head = within(card(0)).getByTestId('card-head');
    head.focus();
    const before = { x: card(0).dataset.x, w: card(0).dataset.w };
    await userEvent.keyboard('{Alt>}{ArrowRight}{/Alt}');
    expect(Number(card(0).dataset.x)).toBe(Number(before.x) + 1);
    expect(screen.getByTestId('board-announce').textContent).toMatch(/Cell A moved: column 2/);
    await userEvent.keyboard('{Alt>}{Shift>}{ArrowRight}{/Shift}{/Alt}');
    expect(Number(card(0).dataset.w)).toBe(Number(before.w) + 1);
    expect(screen.getByTestId('board-announce').textContent).toMatch(/Cell A resized/);
    const [a, b] = useObserveStore.getState().cells.map((c) => c.box);
    expect(
      a!.x < b!.x + b!.w && b!.x < a!.x + a!.w && a!.y < b!.y + b!.h && b!.y < a!.y + a!.h,
    ).toBe(false);
  });

  it('collapses a card to its header and expands it again', async () => {
    await seed(1);
    await userEvent.click(within(card(0)).getByRole('button', { name: 'Collapse cell A' }));
    expect(card(0).dataset.collapsed).toBe('true');
    expect(card(0).dataset.h).toBe('1');
    expect(within(card(0)).queryByTestId('resize-handle')).toBeNull();
    await userEvent.click(within(card(0)).getByRole('button', { name: 'Expand cell A' }));
    expect(card(0).dataset.collapsed).toBe('false');
  });

  it('shows an error with Retry when the cells fail to load', async () => {
    const { api, wrapper } = setup();
    const { databases, groups } = await lists(api);
    const { result } = renderHook(() => useAddCell(), { wrapper });
    await act(() => result.current(q(databases[0]!.id, 'rain', 3)));
    // a cell the engine can no longer answer (its saved group is gone) and a cold cache
    act(() => useObserveStore.getState().addCell({ kind: 'group', group_id: 'grp_missing' }));
    render(<CompareGrid databases={databases} groups={groups} />, { wrapper });
    expect((await screen.findAllByTestId('cell-error'))[0]).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Retry' }).length).toBeGreaterThan(0);
    expect(screen.queryAllByText('\u2026')).toHaveLength(0);
  });
});
