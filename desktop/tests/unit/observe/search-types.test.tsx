import '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import type { Hit, QuerySpec } from '../../../src/api/types';
import { PassageCard } from '../../../src/features/observe/components/PassageCard';
import { QueryBar, type QueryBarHandle } from '../../../src/features/observe/components/QueryBar';
import { displayQuery, termScoresText } from '../../../src/features/observe/lib/format';
import { MAX_EXAMPLES, display, editState } from '../../../src/features/observe/lib/query';
import { resetObserveStore, useObserveStore } from '../../../src/features/observe/store';
import { directMockApi } from '../../contract/helpers';

const SOURCES = [
  { id: 's1', title: 'Salt Atlas' },
  { id: 's2', title: 'Harbour Lights' },
  { id: 's3', title: 'Field Notes' },
];

function Providers({ children }: { children: ReactNode }) {
  return (
    <ApiProvider
      api={directMockApi().api}
      queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {children}
    </ApiProvider>
  );
}

function bar() {
  const ref = createRef<QueryBarHandle>();
  const seen: QuerySpec[] = [];
  render(
    <QueryBar
      ref={ref}
      choice="db:x"
      choices={[{ value: 'db:x', label: 'X' }]}
      onChoose={() => undefined}
      dbId="x"
      sources={SOURCES}
      groups={[]}
      onSubmit={(s) => seen.push(s)}
      readOnly={false}
      busy={false}
    />,
    { wrapper: Providers },
  );
  return { ref, seen };
}

const search = () => userEvent.click(screen.getByRole('button', { name: 'Search' }));
const message = () => screen.queryByTestId('query-message')?.textContent ?? '';
async function pickMore(name: RegExp | string) {
  await userEvent.click(screen.getByTestId('more-modes'));
  await userEvent.click(await screen.findByRole('menuitem', { name }));
}

beforeEach(() => resetObserveStore());
afterEach(() => resetObserveStore());

describe('query bar: the four visible modes and the More menu', () => {
  it('shows Text, Arithmetic, Axis and Both, and the rest under More', async () => {
    bar();
    for (const n of ['Text', 'Arithmetic', 'Axis', 'Both'])
      expect(screen.getByRole('radio', { name: n })).toBeTruthy();
    expect(screen.queryByRole('radio', { name: /Surprise|Contrast|Like/ })).toBeNull();
    await userEvent.click(screen.getByTestId('more-modes'));
    for (const n of ['Like these, not those', 'Distinctive passages', 'Outliers'])
      expect(await screen.findByRole('menuitem', { name: n })).toBeTruthy();
  });

  it('every mode has a one-line hint', async () => {
    bar();
    expect(screen.getByTestId('query-hint').textContent).toMatch(/sea & grief/);
    await userEvent.click(screen.getByRole('radio', { name: 'Both' }));
    expect(screen.getByTestId('query-hint').textContent).toMatch(/match every term/);
    await pickMore('Like these, not those');
    expect(screen.getByTestId('query-hint').textContent).toMatch(/never appear in the results/);
    await pickMore('Distinctive passages');
    expect(screen.getByTestId('query-hint').textContent).toMatch(
      /Only passages from those sources/,
    );
    await pickMore('Outliers');
    expect(screen.getByTestId('query-hint').textContent).toMatch(/odd ones out/);
  });
});

describe('query bar: Both', () => {
  it('builds a both spec from the term fields', async () => {
    const { seen } = bar();
    await userEvent.click(screen.getByRole('radio', { name: 'Both' }));
    await userEvent.type(screen.getByLabelText('Term 1'), 'sea');
    await userEvent.type(screen.getByLabelText('Term 2'), ' grief ');
    await search();
    expect(seen).toEqual([{ kind: 'both', terms: ['sea', 'grief'] }]);
  });
  it('one term is refused with a message; Add term stops at four', async () => {
    const { seen } = bar();
    await userEvent.click(screen.getByRole('radio', { name: 'Both' }));
    await userEvent.type(screen.getByLabelText('Term 1'), 'sea');
    await search();
    expect(seen).toHaveLength(0);
    expect(message()).toBe('Use 2\u20134 terms.');
    const add = screen.getByRole('button', { name: 'Add term' });
    await userEvent.click(add);
    await userEvent.click(add);
    expect(screen.getByLabelText('Term 4')).toBeTruthy();
    expect(
      add.getAttribute('aria-disabled') === 'true' || (add as HTMLButtonElement).disabled,
    ).toBe(true);
  });
  it('typing sea & grief in Text mode routes to Both', async () => {
    const { seen } = bar();
    await userEvent.type(screen.getByTestId('query-input'), 'sea & grief{Enter}');
    expect(seen).toEqual([{ kind: 'both', terms: ['sea', 'grief'] }]);
    expect(screen.getByRole('radio', { name: 'Both' }).getAttribute('aria-checked')).toBe('true');
    expect((screen.getByLabelText('Term 2') as HTMLInputElement).value).toBe('grief');
  });
  it('keeps what was typed when switching between Text and Both', async () => {
    bar();
    await userEvent.type(screen.getByTestId('query-input'), 'sea');
    await userEvent.click(screen.getByRole('radio', { name: 'Both' }));
    expect((screen.getByLabelText('Term 1') as HTMLInputElement).value).toBe('sea');
    await userEvent.type(screen.getByLabelText('Term 2'), 'grief');
    await userEvent.click(screen.getByRole('radio', { name: 'Text' }));
    expect((screen.getByTestId('query-input') as HTMLInputElement).value).toBe('sea & grief');
  });
});

describe('query bar: Surprise', () => {
  it('defaults to nearby passages; the whole source and about are options', async () => {
    const { seen } = bar();
    await pickMore('Outliers');
    await search();
    await userEvent.click(screen.getByRole('radio', { name: 'Compared with the whole source' }));
    await userEvent.type(screen.getByLabelText('Only passages about (optional)'), ' sea ');
    await search();
    expect(seen).toEqual([
      { kind: 'surprise', scope: 'neighbours' },
      { kind: 'surprise', scope: 'book', near: 'sea' },
    ]);
  });
});

describe('query bar: Contrast', () => {
  it('asks for sources, defaults to the rest of the database, and refuses overlap', async () => {
    const { seen } = bar();
    await pickMore('Distinctive passages');
    await search();
    expect(message()).toBe('Choose the source or sources to find distinctive passages in.');
    const panel = screen.getByTestId('contrast-panel');
    await userEvent.click(within(panel).getByRole('checkbox', { name: 'Salt Atlas' }));
    await search();
    expect(seen).toEqual([{ kind: 'contrast', target: ['s1'] }]);

    await userEvent.click(screen.getByRole('radio', { name: 'Chosen sources' }));
    await search();
    expect(message()).toBe('Choose what to contrast against.');
    expect(seen).toHaveLength(1);
    const against = screen.getByRole('group', { name: 'Against these sources' });
    await userEvent.click(within(against).getByRole('checkbox', { name: 'Salt Atlas' }));
    await search();
    expect(message()).toBe('A source cannot be on both sides of the comparison.');
    await userEvent.click(within(against).getByRole('checkbox', { name: 'Salt Atlas' }));
    await userEvent.click(within(against).getByRole('checkbox', { name: 'Harbour Lights' }));
    await search();
    expect(seen[1]).toEqual({ kind: 'contrast', target: ['s1'], against: ['s2'] });
  });
});

describe('example tray', () => {
  const p = (id: string) => ({ id, text: `Passage text ${id}`, source_title: 'Salt Atlas' });
  it('adds, moves between lists, removes, and stops at 20 each', () => {
    const { addExample, removeExample } = useObserveStore.getState();
    expect(addExample('x', 'like', p('a'))).toBe('');
    expect(addExample('x', 'like', p('a'))).toBe(''); // twice is once
    expect(useObserveStore.getState().examples.like).toHaveLength(1);
    addExample('x', 'unlike', p('a')); // moves
    expect(useObserveStore.getState().examples.like).toHaveLength(0);
    expect(useObserveStore.getState().examples.unlike.map((x) => x.id)).toEqual(['a']);
    removeExample('unlike', 'a');
    expect(useObserveStore.getState().examples.unlike).toHaveLength(0);
    for (let i = 0; i < MAX_EXAMPLES; i++) expect(addExample('x', 'like', p(`l${i}`))).toBe('');
    expect(addExample('x', 'like', p('extra'))).toMatch(/up to 20/);
    expect(useObserveStore.getState().examples.like).toHaveLength(MAX_EXAMPLES);
    expect(addExample('x', 'unlike', p('u1'))).toBe('');
  });
  it('a different database starts a fresh tray', () => {
    const { addExample } = useObserveStore.getState();
    addExample('x', 'like', p('a'));
    addExample('y', 'like', p('b'));
    expect(useObserveStore.getState().examples.dbId).toBe('y');
    expect(useObserveStore.getState().examples.like.map((q) => q.id)).toEqual(['b']);
  });
  it('shows chips with counts, removes one, and runs the spec', async () => {
    const { seen } = bar();
    await pickMore('Like these, not those');
    await search();
    expect(message()).toBe('Pick 1\u201320 passages you like.');
    const s = useObserveStore.getState();
    s.addExample('x', 'like', p('a'));
    s.addExample('x', 'like', p('b'));
    s.addExample('x', 'unlike', p('c'));
    expect(await screen.findAllByTestId('example-chip-like')).toHaveLength(2);
    expect(screen.getByTestId('tray-like-count').textContent).toBe('Like (2 of 20)');
    expect(screen.getByTestId('tray-unlike-count').textContent).toBe('Not like (1 of 20)');
    expect(screen.getAllByTestId('example-chip-like')[0]!.getAttribute('title')).toMatch(
      /Passage text a/,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Remove liked passage 2' }));
    expect(screen.getAllByTestId('example-chip-like')).toHaveLength(1);
    await userEvent.click(screen.getByTestId('tray-run'));
    expect(seen).toEqual([{ kind: 'examples', like: ['a'], unlike: ['c'] }]);
  });
  it('Like on a card is offered, and Both scores show on it', async () => {
    const calls: string[] = [];
    const hit = {
      chunk_id: 'c1',
      source_id: 's1',
      source_title: 'Salt Atlas',
      text: 'The grey sea rolled in.',
      page_start: 3,
      page_end: 3,
      rank: 1,
      score: 0.64,
      term_scores: [0.71, 0.64],
      position: 0.1,
    } as Hit;
    render(
      <PassageCard
        hit={hit}
        words={[]}
        selected
        excluded={false}
        readOnly={false}
        spec={{ kind: 'both', terms: ['sea', 'grief'] }}
        scoreNorm={1}
        barColour="red"
        onLike={(id, side) => calls.push(`${side}:${id}`)}
        onSelect={() => undefined}
        onNavigate={() => undefined}
        onLocate={() => undefined}
        onRelated={() => undefined}
        onToggleExclude={() => undefined}
      />,
      { wrapper: Providers },
    );
    expect(screen.getByTestId('term-scores').textContent).toBe('sea 0.71 \u00b7 grief 0.64');
    await userEvent.click(screen.getByRole('button', { name: 'Like' }));
    await userEvent.click(screen.getByRole('button', { name: 'Not like' }));
    expect(calls).toEqual(['like:c1', 'unlike:c1']);
  });
});

describe('display of every kind', () => {
  const titles = { s1: 'Salt Atlas', s2: 'Harbour Lights' };
  it('text, arithmetic, axis, both, examples, contrast, surprise', () => {
    const cases: [QuerySpec, string][] = [
      [{ kind: 'text', text: 'fog' }, '"fog"'],
      [
        { kind: 'axis', negative: 'calm', positive: 'violent', anchor: 'sea' },
        'calm \u2194 violent, about "sea"',
      ],
      [{ kind: 'both', terms: ['sea', 'grief'] }, 'sea & grief'],
      [{ kind: 'examples', like: ['a', 'b'], unlike: ['c'] }, 'like 2 passages, not 1'],
      [{ kind: 'contrast', target: ['s1'] }, 'distinctive passages: Salt Atlas vs the rest'],
      [
        { kind: 'contrast', target: ['s1'], against: ['s2'] },
        'distinctive passages: Salt Atlas vs Harbour Lights',
      ],
      [
        { kind: 'surprise', scope: 'book', near: 'sea' },
        'outliers (compared with the whole source) about "sea"',
      ],
    ];
    for (const [spec, text] of cases) {
      expect(display(spec, titles)).toBe(text);
      expect(displayQuery(spec, titles)).toBe(text);
    }
  });
  it('term scores read "sea 0.71 · grief 0.64" only for both', () => {
    expect(
      termScoresText({ term_scores: [0.714, 0.6] }, { kind: 'both', terms: ['sea', 'grief'] }),
    ).toBe('sea 0.71 \u00b7 grief 0.60');
    expect(termScoresText({ term_scores: [0.7] }, { kind: 'text', text: 'x' })).toBe('');
  });
  it('the editor state carries every kind', () => {
    expect(editState({ kind: 'contrast', target: ['s1'], against: ['s2'] })).toMatchObject({
      mode: 'contrast',
      target: ['s1'],
      against: ['s2'],
    });
    expect(editState({ kind: 'surprise', scope: 'book', near: 'sea' })).toMatchObject({
      mode: 'surprise',
      scope: 'book',
      near: 'sea',
    });
    expect(editState({ kind: 'examples', like: ['a'], unlike: ['b'] })).toMatchObject({
      mode: 'examples',
      like: ['a'],
      unlike: ['b'],
    });
    expect(editState({ kind: 'both', terms: ['a', 'b'] })).toMatchObject({
      mode: 'both',
      both: ['a', 'b'],
    });
  });
});

describe('axis results from the mock rank toward the second idea', () => {
  it('rank 1 gets the tallest bar and the Positions view is not flipped, with and without per-source', async () => {
    const { hitsRankedTowardNegative } = await import('../../../src/features/observe/lib/chart2d');
    const { plotValue, towardPole } = await import('../../../src/features/observe/lib/format');
    const { unwrap } = await import('../../../src/api/client');
    const { api } = directMockApi();
    const dbs = unwrap(await api.listDatabases()).databases;
    const db = dbs.find((d) => d.title === 'Weather and Water')!;
    for (const perSource of [false, true]) {
      const run = unwrap(
        await api.queryDatabase(db.id, {
          query: { kind: 'axis', negative: 'calm', positive: 'violent' },
          top_n: 6,
          per_source: perSource,
        }),
      );
      const values = run.results.map(plotValue);
      // rank 1 is the most violent (the second idea); with per-source, each source's own rank 1 is
      const bySource = new Map<string, number[]>();
      for (const h of run.results)
        bySource.set(h.source_id, [...(bySource.get(h.source_id) ?? []), plotValue(h)]);
      for (const vs of bySource.values()) expect(vs[0]).toBe(Math.max(...vs));
      if (!perSource) expect(values[0]).toBe(Math.max(...values));
      expect(hitsRankedTowardNegative(run.results)).toBe(false);
      expect(towardPole(values[0]!, { negative: 'calm', positive: 'violent' })).toMatch(
        /% toward violent$/,
      );
    }
  });
});
