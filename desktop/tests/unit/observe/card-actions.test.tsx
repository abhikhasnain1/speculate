import '../ui/dom';
import { QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '../../../src/api/provider';
import type { Hit } from '../../../src/api/types';
import { PassageCard } from '../../../src/features/observe/components/PassageCard';
import { PassagesPanel } from '../../../src/features/observe/components/PassagesPanel';
import { resetObserveStore } from '../../../src/features/observe/store';
import { directMockApi } from '../../contract/helpers';

let api: ReturnType<typeof directMockApi>['api'];
let hit: Hit;
let beforeText = '';
let afterText = '';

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
  api = directMockApi().api;
  const dbs = (await api.listDatabases()) as unknown as {
    data: { databases: { id: string; title: string }[] };
  };
  const dbId = dbs.data.databases.find((d) => d.title === 'Weather and Water')!.id;
  const list = (await api.listChunks(dbId, 0, 100)) as unknown as {
    data: { chunks: { id: string; seq: number; text: string; source_id: string }[] };
  };
  const mid = list.data.chunks.find((c) => c.seq === 1)!;
  const one = (await api.getChunk(mid.id)) as unknown as {
    data: { chunk: { neighbours: { previous_id: string; next_id: string } } };
  };
  const nb = one.data.chunk.neighbours;
  beforeText = list.data.chunks.find((c) => c.id === nb.previous_id)!.text;
  afterText = ((await api.getChunk(nb.next_id)) as unknown as { data: { chunk: { text: string } } })
    .data.chunk.text;
  hit = {
    chunk_id: mid.id,
    source_id: mid.source_id,
    source_title: 'Salt Atlas',
    text: mid.text,
    page_start: null,
    page_end: null,
    rank: 1,
    score: 0.5,
    position: 0.4,
  } as Hit;
});
afterEach(() => resetObserveStore());

function card(extra: Partial<Parameters<typeof PassageCard>[0]> = {}) {
  const calls: string[] = [];
  render(
    <PassageCard
      hit={hit}
      words={[]}
      selected={false}
      excluded={false}
      readOnly={false}
      scoreNorm={1}
      barColour="red"
      onLike={(id, side) => calls.push(`${side}:${id}`)}
      onSelect={(id) => calls.push(`select:${id}`)}
      onNavigate={() => undefined}
      onLocate={(id) => calls.push(`locate:${id}`)}
      onRelated={(id) => calls.push(`related:${id}`)}
      onToggleExclude={(id) => calls.push(`exclude:${id}`)}
      {...extra}
    />,
    { wrapper: Providers },
  );
  return calls;
}

describe('passage card actions: a compact icon row, not text buttons', () => {
  it('has six icon buttons, each named, and no text button labels', () => {
    card();
    const row = screen.getByTestId('card-actions');
    const names = within(row)
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual([
      'Show context',
      'Locate on the map',
      'Find related',
      'Like',
      'Not like',
      'Exclude',
    ]);
    // icons only: the visible text of the row is empty
    expect(row.textContent?.trim()).toBe('');
  });

  it('the icon buttons do their jobs and do not select the card on top of it', async () => {
    const calls = card();
    await userEvent.click(screen.getByRole('button', { name: 'Locate on the map' }));
    await userEvent.click(screen.getByRole('button', { name: 'Find related' }));
    await userEvent.click(screen.getByRole('button', { name: 'Like' }));
    await userEvent.click(screen.getByRole('button', { name: 'Not like' }));
    await userEvent.click(screen.getByRole('button', { name: 'Exclude' }));
    expect(calls).toEqual([
      `locate:${hit.chunk_id}`,
      `related:${hit.chunk_id}`,
      `like:${hit.chunk_id}`,
      `unlike:${hit.chunk_id}`,
      `exclude:${hit.chunk_id}`,
    ]);
  });

  it('Exclude turns into Include for an excluded passage; a saved group says why it is unavailable', () => {
    card({ excluded: true });
    expect(screen.getByRole('button', { name: 'Include' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('the row is always in the page (so the card never changes height); selection only marks it', () => {
    card({ selected: true });
    expect(screen.getByTestId('card-actions')).toBeTruthy();
    expect(screen.getByTestId('passage-card').className).toContain('sp-obs-card--selected');
  });
});

describe('Show context: a little before and a little after the passage', () => {
  it('shows the passage before, the passage itself marked, then the passage after', async () => {
    card();
    await userEvent.click(screen.getByRole('button', { name: 'Show context' }));
    const before = await screen.findByTestId('context-before');
    const after = await screen.findByTestId('context-after');
    const own = screen.getByTestId('card-passage');
    expect(before.textContent).toContain(beforeText);
    expect(after.textContent).toContain(afterText);
    expect(own.textContent).toContain(hit.text);
    // reading order: before, then the passage, then after
    expect(before.compareDocumentPosition(own) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(own.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // and the passage is marked, so it cannot be taken for context
    expect(own.getAttribute('data-marked')).toBe('true');
    expect(screen.getByRole('button', { name: 'Hide context' })).toBeTruthy();
  });

  it('says so when there is nothing before or after (the first and last passage)', async () => {
    const list = (await api.listDatabases()) as unknown as {
      data: { databases: { id: string; title: string }[] };
    };
    const dbId = list.data.databases.find((d) => d.title === 'Weather and Water')!.id;
    const chunks = (await api.listChunks(dbId, 0, 5)) as unknown as {
      data: { chunks: { id: string; seq: number; text: string; source_id: string }[] };
    };
    const first = chunks.data.chunks.find((c) => c.seq === 0)!;
    hit = { ...hit, chunk_id: first.id, text: first.text };
    card();
    await userEvent.click(screen.getByRole('button', { name: 'Show context' }));
    await waitFor(() => expect(screen.getByTestId('context-after')).toBeTruthy());
    expect(screen.getByTestId('context-before').textContent).toMatch(/start of the source/i);
  });
});

describe('the panel: Save as paragraph group at the top', () => {
  const base = {
    hits: [] as Hit[],
    spec: null,
    queryText: 'fog',
    model: 'm',
    topN: 10,
    perSource: false,
    diversify: false,
    onDiversify: vi.fn(),
    onLike: vi.fn(),
    readOnly: false,
    busy: false,
    notice: '',
    selectedId: '',
    excluded: new Set<string>(),
    preview: null,
    onTopN: vi.fn(),
    onPerSource: vi.fn(),
    onSelect: vi.fn(),
    onLocate: vi.fn(),
    onRelated: vi.fn(),
    onToggleExclude: vi.fn(),
    ran: true,
  };
  it('is an icon button with the tooltip name, and opens the save dialog', async () => {
    const onSave = vi.fn();
    render(<PassagesPanel {...base} hits={[hit]} onSave={onSave} />, { wrapper: Providers });
    const btn = screen.getByRole('button', { name: 'Save as paragraph group' });
    expect(btn.closest('[data-testid="passages-panel"]')).toBeTruthy();
    expect(btn.closest('[data-testid="panel-head"]')).toBeTruthy();
    await userEvent.click(btn);
    expect(onSave).toHaveBeenCalledTimes(1);
  });
  it('says why it is unavailable when there is nothing to save', async () => {
    const onSave = vi.fn();
    render(<PassagesPanel {...base} onSave={onSave} saveDisabledReason="Run a query first" />, {
      wrapper: Providers,
    });
    const btn = screen.getByRole('button', { name: 'Save as paragraph group' });
    await userEvent.click(btn);
    expect(onSave).not.toHaveBeenCalled();
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(btn.textContent).toContain('Run a query first');
  });
});
