import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { SourcesScreen } from '../../../src/features/sources/SourcesScreen';
import { expectNoA11yViolations } from '../ui/dom';
import { setup, names } from './harness';

let restore: () => void = () => undefined;
afterEach(() => {
  restore();
  document.body.style.pointerEvents = '';
});

const row = (title: string) =>
  screen.getByText(title, { selector: '.sp-row__title' }).closest<HTMLElement>('[role=gridcell]')!;

async function open() {
  const ctx = setup(<SourcesScreen />);
  restore = ctx.restore;
  await screen.findByText('Salt Atlas', { selector: '.sp-row__title' });
  return ctx;
}

describe('Sources', () => {
  it('Embed is a permanent slot of every row (not a hover overlay) and shows the state', async () => {
    await open();
    const rows = screen.getAllByRole('row');
    expect(rows.length).toBe(8);
    for (const r of rows) {
      const slot = r.querySelector('.sp-row__actions--slot');
      expect(slot).not.toBeNull();
      // a button that is there without hover or focus
      expect(slot!.querySelector('.sp-btn')).not.toBeNull();
    }
    expect(within(row('Harbour Hymns')).getByRole('button', { name: 'Embed…' })).toBeTruthy();
    expect(
      within(row('The Lantern Archive')).getByRole('button', { name: 'Embedded' }),
    ).toBeTruthy();
    // every row's slot is the same grid column, so the buttons line up
    expect(document.querySelector('.sp-lib__grid--has-action')).not.toBeNull();
  });

  it('lists every source with its status as a badge, and counts them', async () => {
    await open();
    expect(screen.getByTestId('source-count').textContent).toBe('8');
    expect(within(row('Harbour Hymns')).getByText('Missing file')).toBeTruthy();
    expect(within(row('The Quiet Engines')).getByText('Changed')).toBeTruthy();
    expect(within(row('Salt Atlas')).getByText('Ready')).toBeTruthy();
    expect(within(row('The Lantern Archive')).getByText(/in 1 database/)).toBeTruthy();
  });

  it('filters by search and by "Needs attention"', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: /Needs attention/ }));
    await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(2));
    await user.click(screen.getByRole('button', { name: /Needs attention/ }));
    fireEvent.change(screen.getByRole('searchbox', { name: /search/i }), {
      target: { value: 'orchard' },
    });
    await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(1));
    expect(
      screen.getByText('Letters from the Orchard', { selector: '.sp-row__title' }),
    ).toBeTruthy();
  });

  it('filters by several tags with Any (OR) and All (AND)', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(screen.getByRole('button', { name: /^Tags/ }));
    await user.click(await screen.findByRole('checkbox', { name: 'Sea' }));
    await user.click(screen.getByRole('checkbox', { name: 'Weather' }));
    // Any: Sea or Weather -> Salt Atlas, A Field Guide to Weather, Harbour Hymns (Sea), Cartographies of Rain (Weather)
    await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(4));
    await user.click(screen.getByRole('radio', { name: 'All' }));
    await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(1));
    expect(
      screen.getByText('A Field Guide to Weather', { selector: '.sp-row__title' }),
    ).toBeTruthy();
  });

  it('selecting a row opens the inspector; a changed file can be accepted', async () => {
    const user = userEvent.setup();
    const { engine } = await open();
    await user.click(row('The Quiet Engines'));
    const insp = await screen.findByTestId('inspector-source');
    expect(within(insp).getByTestId('source-banner').textContent).toMatch(
      /changed since it was imported/,
    );
    await user.click(within(insp).getByRole('button', { name: 'Accept change' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Accept change' }));
    await waitFor(() => expect(names(engine, 'POST', /relink$/)).toHaveLength(1));
    expect(names(engine, 'POST', /relink$/)[0]).toBeTruthy();
    const body = engine.requests.find((r) => /relink$/.test(r.path))!.body as {
      accept_changed: boolean;
    };
    expect(body.accept_changed).toBe(true);
    await waitFor(() => expect(within(row('The Quiet Engines')).getByText('Ready')).toBeTruthy());
  });

  it('edits the title inline and saves it', async () => {
    const user = userEvent.setup();
    const { engine } = await open();
    await user.click(row('Salt Atlas'));
    const insp = await screen.findByTestId('inspector-source');
    await user.click(within(insp).getByRole('button', { name: /^Title: Salt Atlas/ }));
    const field = within(insp).getByRole('textbox', { name: 'Title' });
    // (a pointer event in jsdom lands on the split view's separator and blurs the field, so type without clicking)
    fireEvent.change(field, { target: { value: 'Salt Atlas II' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(engine.sources.some((s) => s.title === 'Salt Atlas II')).toBe(true));
  });

  it('Delete moves to Trash at once and Undo brings it back', async () => {
    const user = userEvent.setup();
    const { engine } = await open();
    await user.click(row('Salt Atlas'));
    fireEvent.keyDown(row('Salt Atlas'), { key: 'Delete' });
    await waitFor(() => expect(engine.sources).toHaveLength(7));
    const toast = await screen.findByText(/Moved “Salt Atlas” to Trash/);
    expect(toast).toBeTruthy();
    await waitFor(() =>
      expect(screen.queryByText('Salt Atlas', { selector: '.sp-row__title' })).toBeNull(),
    );
    await user.click(screen.getByRole('button', { name: /Undo/ }));
    await waitFor(() => expect(engine.sources).toHaveLength(8));
    await screen.findByText('Salt Atlas', { selector: '.sp-row__title' });
  });

  it('the primary action opens the embed sheet for that source, at the model step', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(within(row('Salt Atlas')).getByRole('button', { name: /^Embed/ }));
    const sheet = await screen.findByTestId('embed-sheet');
    expect(within(sheet).getByTestId('embed-step-model')).toBeTruthy();
    expect(within(sheet).getByRole('textbox', { name: 'Database name' })).toHaveProperty(
      'value',
      'Salt Atlas',
    );
  });

  it('has no accessibility violations', async () => {
    await open();
    fireEvent.click(row('The Quiet Engines'));
    await screen.findByTestId('inspector-source');
    await act(async () => expectNoA11yViolations(document.body));
  });
});
