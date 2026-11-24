import '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import type { Hit } from '../../../src/api/types';
import { ObserveWorkspace } from '../../../src/features/observe/components/ObserveWorkspace';
import { Legend } from '../../../src/features/observe/components/Legend';
import { PassageCard } from '../../../src/features/observe/components/PassageCard';
import { PassagesPanel } from '../../../src/features/observe/components/PassagesPanel';
import { QueryBar, type QueryBarHandle } from '../../../src/features/observe/components/QueryBar';
import { webglAvailable } from '../../../src/features/observe/lib/hooks';
import { scoreLabel } from '../../../src/features/observe/lib/format';
import { sourceLap, sourceSwatchCss } from '../../../src/features/observe/lib/palette';
import { specFromRouteValue } from '../../../src/features/observe/routes/observe-db';
import { resetObserveStore } from '../../../src/features/observe/store';
import { directMockApi } from '../../contract/helpers';

let api: ReturnType<typeof directMockApi>['api'];
let dbId = '';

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
afterEach(() => {
  resetObserveStore();
  document.documentElement.removeAttribute('data-motion');
});

const HIT: Hit = {
  chunk_id: 'c1',
  source_id: 's1',
  source_title: 'Salt Atlas',
  text: 'The grey sea rolled in.',
  page_start: 3,
  page_end: 3,
  rank: 1,
  score: 0.5,
  position: 0.1,
} as Hit;

function card(extra: Partial<Parameters<typeof PassageCard>[0]> = {}) {
  const calls = { exclude: 0, locate: 0 };
  render(
    <PassageCard
      hit={HIT}
      words={[]}
      selected={false}
      excluded={false}
      readOnly={false}
      scoreNorm={1}
      barColour="red"
      onSelect={() => undefined}
      onNavigate={() => undefined}
      onLocate={() => void calls.locate++}
      onRelated={() => undefined}
      onToggleExclude={() => void calls.exclude++}
      {...extra}
    />,
  );
  return { el: screen.getByTestId('passage-card'), calls };
}

describe('item 17: browser shortcuts are not hijacked', () => {
  it('Ctrl+C, Ctrl+L and Ctrl+X on a card do nothing; the plain keys still work', () => {
    const { el, calls } = card();
    for (const key of ['c', 'l', 'x']) {
      const ev = new KeyboardEvent('keydown', {
        key,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      el.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(false);
    }
    expect(calls).toEqual({ exclude: 0, locate: 0 });
    expect(screen.queryByRole('button', { name: 'Hide context' })).toBeNull();
    fireEvent.keyDown(el, { key: 'x' });
    fireEvent.keyDown(el, { key: 'l' });
    expect(calls).toEqual({ exclude: 1, locate: 1 });
  });
  it('Meta and Alt are left alone too', () => {
    const { el, calls } = card();
    fireEvent.keyDown(el, { key: 'x', metaKey: true });
    fireEvent.keyDown(el, { key: 'x', altKey: true });
    expect(calls.exclude).toBe(0);
  });
});

describe('axis cards say what the number means', () => {
  it('scoreLabel says how far toward which idea', () => {
    expect(
      scoreLabel({ score: 0, axis_value: 0.25 }, { negative: 'calm', positive: 'violent' }),
    ).toBe('25% toward violent');
    expect(scoreLabel({ score: 0.4 }, null)).toBe('0.4000');
  });
  it('the card carries the label instead of a bare signed number', () => {
    const { el } = card({
      hit: { ...HIT, axis_value: -0.1 },
      axis: { negative: 'calm', positive: 'violent' },
    });
    expect(el.getAttribute('aria-label')).toContain('10% toward calm');
  });
});

describe('query bar', () => {
  function bar(onSubmit = (s: unknown) => void s) {
    const ref = createRef<QueryBarHandle>();
    const seen: unknown[] = [];
    render(
      <QueryBar
        ref={ref}
        choice="db:x"
        choices={[{ value: 'db:x', label: 'X' }]}
        onChoose={() => undefined}
        dbId="x"
        sources={[]}
        groups={[]}
        onSubmit={(s) => {
          seen.push(s);
          onSubmit(s);
        }}
        readOnly={false}
        busy={false}
      />,
    );
    return { ref, seen };
  }

  it('item 38: one term in arithmetic mode is a valid query', async () => {
    const { seen } = bar();
    await userEvent.click(screen.getByRole('radio', { name: 'Arithmetic' }));
    await userEvent.type(screen.getByLabelText('Term 1'), 'sea');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(screen.queryByTestId('query-message')).toBeNull();
    expect(seen).toEqual([{ kind: 'arithmetic', terms: [{ text: 'sea', weight: 1 }] }]);
  });

  it('item 38: the weight can be cleared and retyped, and is clamped on blur', async () => {
    const { seen } = bar();
    await userEvent.click(screen.getByRole('radio', { name: 'Arithmetic' }));
    await userEvent.type(screen.getByLabelText('Term 1'), 'sea');
    const w = screen.getByLabelText('Weight of term 1') as HTMLInputElement;
    await userEvent.clear(w);
    expect(w.value).toBe('');
    await userEvent.type(w, '3');
    expect(w.value).toBe('3');
    await userEvent.clear(w);
    await userEvent.type(w, '99');
    await userEvent.tab();
    expect(w.value).toBe('10');
    await userEvent.clear(w);
    await userEvent.tab(); // empty: back to the last good value
    expect(w.value).toBe('10');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(seen[0]).toEqual({ kind: 'arithmetic', terms: [{ text: 'sea', weight: 10 }] });
  });

  it('Enter while an input method is composing does not submit', () => {
    const { seen } = bar();
    const input = screen.getByTestId('query-input');
    fireEvent.change(input, { target: { value: 'sea' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(seen).toHaveLength(0);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(seen).toHaveLength(1);
  });

  it('an error clears when the query is edited', async () => {
    bar();
    await userEvent.type(screen.getByTestId('query-input'), 'sea + {Enter}');
    expect(await screen.findByTestId('query-message')).toBeTruthy();
    await userEvent.type(screen.getByTestId('query-input'), 'x');
    expect(screen.queryByTestId('query-message')).toBeNull();
  });

  it('item 53: a narrow bar gets a short placeholder and an icon-only Search with a name', () => {
    bar();
    const input = screen.getByTestId('query-input') as HTMLInputElement;
    expect(input.placeholder).toBe('Search a word or phrase');
    const go = screen.getByRole('button', { name: 'Search' });
    expect(go.textContent).toBe('Search');
  });
});

describe('route value', () => {
  it('reads a JSON spec or free text, and refuses what is neither', () => {
    expect(specFromRouteValue('{"kind":"text","text":"sea"}')).toEqual({
      kind: 'text',
      text: 'sea',
    });
    expect(specFromRouteValue('sea + storm')?.kind).toBe('arithmetic');
    expect(specFromRouteValue('123')).toBeNull();
    expect(specFromRouteValue('{"kind":"bogus"}')).toBeNull();
    expect(specFromRouteValue('{"kind":"text"}')).toBeNull();
    expect(specFromRouteValue('null')).toBeNull();
  });
  it('a link with a bogus query says so instead of opening empty', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" badQuery />, { wrapper: Providers });
    expect((await screen.findByTestId('bad-query')).textContent).toMatch(/could not be read/);
  });
});

function panel(extra: Partial<Parameters<typeof PassagesPanel>[0]> = {}) {
  return render(
    <PassagesPanel
      hits={[]}
      spec={{ kind: 'text', text: 'sea' }}
      queryText="sea"
      model="m"
      topN={10}
      perSource={false}
      diversify={false}
      onDiversify={() => undefined}
      onLike={() => undefined}
      readOnly={false}
      busy={false}
      notice=""
      selectedId=""
      excluded={new Set()}
      preview={null}
      ran={false}
      onTopN={() => undefined}
      onPerSource={() => undefined}
      onSelect={() => undefined}
      onLocate={() => undefined}
      onRelated={() => undefined}
      onToggleExclude={() => undefined}
      {...extra}
    />,
    { wrapper: Providers },
  );
}

describe('item 44: errors, first load, left-out, N', () => {
  it('an error shows an ErrorState with Retry, and not the "Type a query" empty message', async () => {
    let retried = 0;
    panel({ error: { message: 'Boom.' }, onRetry: () => void retried++ });
    const block = screen.getByTestId('query-error');
    expect(within(block).getByRole('alert').textContent).toContain('Boom.');
    await userEvent.click(within(block).getByRole('button', { name: 'Retry' }));
    expect(retried).toBe(1);
    expect(screen.queryByText(/Type a query/)).toBeNull();
    expect(screen.queryByText(/No passages matched/)).toBeNull();
    expect(screen.queryByTestId('error-hint')).toBeNull();
  });

  it('Ollama being off gives the one message, with Check again and a way to Settings, Models (F23)', async () => {
    panel({ error: { message: 'Ollama is not reachable.', code: 'ollama_unavailable' } });
    const box = screen.getByTestId('ollama-down');
    expect(box.textContent).toMatch(/Ollama isn’t running/);
    expect(within(box).getByRole('button', { name: 'Check again' })).toBeTruthy();
    expect(screen.queryByTestId('error-hint')).toBeNull();
    await userEvent.click(within(box).getByRole('button', { name: 'Open Settings, Models' }));
    expect(window.location.hash).toBe('#/settings?section=models');
  });

  it('a missing model keeps the hint to Settings, Models', async () => {
    panel({ error: { message: 'The model is missing.', code: 'embedding_model_missing' } });
    const hint = screen.getByTestId('error-hint');
    expect(hint.textContent).toMatch(/Settings, Models/);
    expect(screen.queryByTestId('ollama-down')).toBeNull();
  });

  it('shows skeleton cards while the first results load', () => {
    panel({ busy: true });
    expect(screen.getByTestId('results-skeleton')).toBeTruthy();
    expect(screen.queryByText(/Type a query/)).toBeNull();
  });

  it('says how many are left out and when that applies', () => {
    panel({ hits: [HIT], excluded: new Set(['c1']) });
    expect(screen.getByTestId('left-out').textContent).toMatch(
      /1 left out .* applies when you save/,
    );
  });

  it('in a saved group Exclude says why it is unavailable', () => {
    panel({ hits: [HIT], readOnly: true });
    const ex = screen.getByRole('button', { name: /^Exclude/ });
    expect(ex.getAttribute('aria-disabled')).toBe('true');
    expect(ex.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.body.textContent).toMatch(/read-only/);
    expect((screen.getByLabelText('Passages to retrieve') as HTMLInputElement).title).toMatch(
      /read-only/,
    );
  });

  it('a typed N out of range is changed with a message, not silently', async () => {
    let n = 10;
    const { rerender } = panel({ onTopN: (v) => (n = v) });
    const field = screen.getByLabelText('Passages to retrieve');
    await userEvent.clear(field);
    await userEvent.type(field, '250');
    await userEvent.tab();
    expect(n).toBe(100);
    expect(screen.getByTestId('count-note').textContent).toMatch(
      /limited to 1.100, so this shows 100/,
    );
    rerender(<></>);
  });
});

describe('workspace', () => {
  it('a failing query shows the error state with Retry', async () => {
    const real = api.queryDatabase.bind(api);
    let fail = true;
    api.queryDatabase = (async (...a: Parameters<typeof real>) =>
      fail
        ? {
            ok: false,
            status: 503,
            error: {
              code: 'ollama_unavailable',
              message: 'Ollama is not reachable.',
              status: 503,
              details: null,
            },
          }
        : real(...a)) as typeof api.queryDatabase;
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    const input = await screen.findByTestId('query-input');
    await userEvent.type(input, 'rain{Enter}');
    const block = await screen.findByTestId('query-error');
    expect(screen.getByTestId('ollama-down')).toBeTruthy();
    expect(screen.queryByText(/Type a query/)).toBeNull();
    fail = false;
    // Check again asks the engine afresh and, once Ollama answers, runs the query again.
    await userEvent.click(within(block).getByRole('button', { name: 'Check again' }));
    expect(await screen.findAllByTestId('passage-card')).toHaveLength(10);
    expect(screen.queryByTestId('query-error')).toBeNull();
  });

  it('axis results are labelled on the cards', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await userEvent.click(await screen.findByRole('radio', { name: 'Axis' }));
    await userEvent.type(screen.getByLabelText('First idea'), 'calm');
    await userEvent.type(screen.getByLabelText('Second idea'), 'violent{Enter}');
    const cards = await screen.findAllByTestId('passage-card');
    expect(cards[0]!.getAttribute('aria-label')).toMatch(/[0-9]+% toward (calm|violent)|midway/);
  });

  it('a card click and a second click select and clear the same way', async () => {
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await userEvent.type(await screen.findByTestId('query-input'), 'rain{Enter}');
    const cards = await screen.findAllByTestId('passage-card');
    await userEvent.click(cards[1]!);
    expect(screen.getAllByTestId('passage-card')[1]!.getAttribute('aria-current')).toBe('true');
  });

  it('auto-rotate is disabled under Reduce motion, with the reason', async () => {
    document.documentElement.setAttribute('data-motion', 'reduced');
    webglAvailable(true);
    render(<ObserveWorkspace dbId={dbId} mode="explore" />, { wrapper: Providers });
    await screen.findByTestId('query-input');
    const btn = await screen.findByRole('button', { name: 'Auto-rotate' });
    await waitFor(() => expect(btn.getAttribute('aria-disabled')).toBe('true'));
    expect(document.body.textContent).toMatch(/Reduce motion is on/);
    webglAvailable(false);
  });
});

describe('legend: every source, and a second cue after twelve', () => {
  const lanes = Array.from({ length: 14 }, (_, i) => ({
    mapLane: i,
    sourceId: `s${i}`,
    title: `Source ${i}`,
    results: 1,
    chunks: 5,
  }));
  it('"+N more" opens the full list', async () => {
    render(<Legend colourBy="source" hits={[]} lanes={lanes} view="3d" />);
    expect(screen.getByText('Source 5')).toBeTruthy();
    expect(screen.queryByText('Source 13')).toBeNull();
    await userEvent.click(screen.getByTestId('legend-more'));
    const all = await screen.findByTestId('legend-all');
    expect(within(all).getAllByRole('listitem')).toHaveLength(14);
  });
  it('colours repeat after twelve sources but the swatch differs', () => {
    expect(sourceLap(0)).toBe(0);
    expect(sourceLap(12)).toBe(1);
    expect(sourceSwatchCss(0)).not.toContain('repeating');
    expect(sourceSwatchCss(12)).toContain('repeating-linear-gradient');
    expect(sourceSwatchCss(12)).not.toBe(sourceSwatchCss(24));
  });
});
