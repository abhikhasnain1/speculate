import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { PassagePreview, PassageUpdate } from '../../../src/features/passages';
import { useDatabases } from '../../../src/api/queries';
import { names, setup } from '../library/harness';
import { expectNoA11yViolations } from '../ui/dom';

let restore: () => void = () => undefined;
afterEach(() => {
  restore();
  document.body.style.pointerEvents = '';
});

const SOURCE = 'src_mock0001';

function panel(extra: Partial<React.ComponentProps<typeof PassagePreview>['seed']> = {}) {
  const closed: boolean[] = [];
  const ctx = setup(
    <PassagePreview
      open
      onOpenChange={(o) => closed.push(o)}
      seed={{ sourceIds: [SOURCE], confirmLabel: 'Save', ...extra }}
    />,
  );
  restore = ctx.restore;
  return { ...ctx, closed };
}
const counts = () => screen.getByTestId('psg-counts').textContent ?? '';
const cardCount = () => Number(/^([\d,]+) passages/.exec(counts())?.[1]?.replace(',', '') ?? 0);
const outline = () => within(screen.getByTestId('psg-outline'));

describe('the passage preview', () => {
  it('shows numbered cards with word counts, and the outline with the cleanup reasons', async () => {
    panel();
    await screen.findAllByTestId('psg-card');
    const first = screen.getAllByTestId('psg-card')[0]!;
    expect(first.getAttribute('aria-label')).toBe('Passage 1');
    expect(within(first).getByText(/\d+ words?/)).toBeTruthy();
    // The cleanup step's guesses start unticked, each with its reason.
    const copyright = outline().getByRole('checkbox', {
      name: 'Include Copyright',
    }) as HTMLInputElement;
    expect(copyright.checked).toBe(false);
    expect(outline().getByText('Looks like a copyright page.')).toBeTruthy();
    expect(
      (outline().getByRole('checkbox', { name: 'Include Chapter one' }) as HTMLInputElement)
        .checked,
    ).toBe(true);
  });

  it('re-cuts the cards when the passage size changes, and nothing is saved', async () => {
    const user = userEvent.setup();
    const ctx = panel();
    await screen.findAllByTestId('psg-card');
    await waitFor(() => expect(cardCount()).toBeGreaterThan(0));
    const paragraphs = cardCount();
    await user.click(screen.getByRole('radio', { name: '3 sentences' }));
    await waitFor(() => expect(cardCount()).toBeGreaterThan(paragraphs));
    await user.click(screen.getByRole('radio', { name: 'Paragraph' }));
    await waitFor(() => expect(cardCount()).toBe(paragraphs));
    expect(names(ctx.engine, 'PUT', /exclusions/)).toHaveLength(0);
  });

  it('leaves out a card, keeps it out at another size, and saves it with the source', async () => {
    const user = userEvent.setup();
    const ctx = panel();
    await screen.findAllByTestId('psg-card');
    await waitFor(() => expect(cardCount()).toBeGreaterThan(0));
    const before = cardCount();
    await user.click(
      within(screen.getAllByTestId('psg-card')[0]!).getByRole('button', { name: 'Leave out' }),
    );
    await waitFor(() => expect(cardCount()).toBe(before - 1));
    expect(screen.getAllByTestId('psg-gap').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('radio', { name: '2 sentences' }));
    await waitFor(() => expect(cardCount()).toBeGreaterThan(before - 1));
    await user.click(screen.getByTestId('psg-confirm'));
    await waitFor(() =>
      expect(names(ctx.engine, 'PUT', /\/sources\/.*\/exclusions/)).toHaveLength(1),
    );
    const saved = await ctx.api.getExclusions(SOURCE);
    expect(saved.ok && saved.data.exclusions.passages).toHaveLength(1);
    expect(ctx.closed).toEqual([false]);
  });

  it('sets the start and end markers from a card and shows them above the list', async () => {
    const user = userEvent.setup();
    panel();
    await screen.findAllByTestId('psg-card');
    await waitFor(() => expect(cardCount()).toBeGreaterThan(0));
    const cards = () => screen.getAllByTestId('psg-card');
    await user.click(within(cards()[0]!).getByRole('button', { name: 'Story starts here' }));
    const markers = await screen.findByTestId('psg-markers');
    expect(within(markers).getByText(/Story starts at/)).toBeTruthy();
    await user.click(within(markers).getByRole('button', { name: 'Remove the start marker' }));
    await waitFor(() => expect(screen.queryByTestId('psg-markers')).toBeNull());
  });

  it('ticks a suggested section back on and a normal section off', async () => {
    const user = userEvent.setup();
    panel();
    await screen.findAllByTestId('psg-card');
    const copyright = () =>
      outline().getByRole('checkbox', { name: 'Include Copyright' }) as HTMLInputElement;
    await user.click(copyright());
    await waitFor(() => expect(copyright().checked).toBe(true));
    const chapter = () =>
      outline().getByRole('checkbox', { name: 'Include Chapter two' }) as HTMLInputElement;
    await user.click(chapter());
    await waitFor(() => expect(chapter().checked).toBe(false));
    // Back to the suggestions: both choices are gone.
    await user.click(screen.getByRole('button', { name: 'Back to suggestions' }));
    await waitFor(() => expect(copyright().checked).toBe(false));
    expect(chapter().checked).toBe(true);
  });

  it('works from the keyboard: arrows move, X leaves out, S marks the start', async () => {
    const ctx = panel();
    await screen.findAllByTestId('psg-card');
    await waitFor(() => expect(cardCount()).toBeGreaterThan(0));
    const before = cardCount();
    const list = screen.getByTestId('psg-list');
    list.focus();
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    fireEvent.keyDown(list, { key: 'x' });
    await waitFor(() => expect(cardCount()).toBe(before - 1));
    fireEvent.keyDown(list, { key: 's' });
    await screen.findByTestId('psg-markers');
    expect(names(ctx.engine, 'PUT', /exclusions/)).toHaveLength(0); // nothing is saved until confirmed
  });

  it('does not act on keys typed in a field of the panel', async () => {
    panel();
    await screen.findAllByTestId('psg-card');
    await waitFor(() => expect(cardCount()).toBeGreaterThan(0));
    const before = cardCount();
    const button = screen.getAllByRole('button', { name: 'Leave out' })[0]!;
    fireEvent.keyDown(button, { key: 'x' }); // a focused button is not the list
    expect(cardCount()).toBe(before);
  });

  it('says why a change cannot be applied and can undo it', async () => {
    const user = userEvent.setup();
    panel();
    await screen.findAllByTestId('psg-card');
    await waitFor(() => expect(cardCount()).toBeGreaterThan(0));
    // Leave every section out: the engine refuses an empty book.
    for (const name of ['Chapter one', 'Chapter two', 'Chapter three', 'Chapter four']) {
      const box = outline().getByRole('checkbox', { name: `Include ${name}` }) as HTMLInputElement;
      if (box.checked) await user.click(box);
      await waitFor(() => expect(screen.queryByTestId('psg-list')).toBeTruthy());
    }
    const error = await screen.findByTestId('psg-error');
    expect(error.textContent).toMatch(/Everything would be left out/);
    await user.click(within(error).getByRole('button', { name: 'Undo that change' }));
    await waitFor(() => expect(screen.queryByTestId('psg-error')).toBeNull());
    await waitFor(() => expect(cardCount()).toBeGreaterThan(0));
  });

  it('has no accessibility violations', async () => {
    panel();
    await screen.findAllByTestId('psg-card');
    await expectNoA11yViolations(document.body);
  });
});

describe('updating a database whose source now leaves out different text', () => {
  it('says what changes and re-embeds only that', async () => {
    const user = userEvent.setup();
    function Harness() {
      const dbs = useDatabases();
      const db = dbs.data?.find((d) => (d.passages_out_of_date ?? 0) > 0);
      return db ? <PassageUpdate database={db} /> : <p>All passages are current.</p>;
    }
    const ctx = setup(<Harness />);
    restore = ctx.restore;
    await screen.findByText('All passages are current.');
    const sources = await ctx.api.listSources();
    const source = sources.ok ? sources.data.sources.find((s) => s.databases.length > 0)! : null;
    const preview = await ctx.api.previewPassages(source!.id, { chunking: { mode: 'paragraph' } });
    const card = preview.ok ? preview.data.items.find((i) => i.kind === 'passage')! : null;
    await ctx.api.saveExclusions(source!.id, {
      start: null,
      end: null,
      sections: [],
      passages: [{ start: card!.start, end: card!.end, include: false }],
    });
    await ctx.queryClient.invalidateQueries();
    await screen.findByTestId('db-passages-changed');
    await waitFor(() => expect(screen.getByText(/stay as they are/)).toBeTruthy());
    await user.click(screen.getByRole('button', { name: 'Update passages' }));
    await waitFor(() => expect(names(ctx.engine, 'POST', /refresh-passages/)).toHaveLength(1));
    // Jobs move on when they are asked about (the shell does that while one runs).
    await waitFor(
      async () => {
        for (const id of ctx.engine.jobs.keys()) await ctx.api.getJob(id);
        await ctx.queryClient.invalidateQueries();
        expect(screen.queryByTestId('db-passages-changed')).toBeNull();
      },
      { timeout: 5000 },
    );
  });
});
