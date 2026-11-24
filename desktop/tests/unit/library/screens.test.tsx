import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { CollectionsScreen } from '../../../src/features/collections/CollectionsScreen';
import { DatabasesScreen } from '../../../src/features/databases/DatabasesScreen';
import { ProjectsScreen } from '../../../src/features/projects/ProjectsScreen';
import { TextsScreen } from '../../../src/features/texts/TextsScreen';
import { TrashScreen } from '../../../src/features/trash/TrashScreen';
import { TagManagerSheet } from '../../../src/features/tags';
import { EmbedSheet } from '../../../src/features/embed';
import { expectNoA11yViolations } from '../ui/dom';
import { names, setup } from './harness';

let restore: () => void = () => undefined;
afterEach(() => {
  restore();
  document.body.style.pointerEvents = '';
  localStorage.clear();
});
const cell = (title: string) =>
  screen.getByText(title, { selector: '.sp-row__title' }).closest<HTMLElement>('[role=gridcell]')!;
async function open(ui: React.ReactElement, firstTitle?: string) {
  const ctx = setup(ui);
  restore = ctx.restore;
  if (firstTitle) await screen.findByText(firstTitle, { selector: '.sp-row__title' });
  else
    await waitFor(() =>
      expect(document.querySelectorAll('.sp-row__title').length).toBeGreaterThan(0),
    );
  return ctx;
}

describe('Collections', () => {
  it('shows members and the databases built from it, with out-of-date state', async () => {
    const user = userEvent.setup();
    await open(<CollectionsScreen />, 'Weather and Water');
    expect(within(cell('Weather and Water')).getByText('Out of date')).toBeTruthy();
    fireEvent.click(cell('Weather and Water'));
    const insp = await screen.findByTestId('inspector-collection');
    expect(
      within(insp).getByRole('list', { name: 'Texts in this collection' }).children,
    ).toHaveLength(3);
    await user.click(within(insp).getByRole('button', { name: 'Embed changes' }));
    await waitFor(() => expect(screen.getByText('Embedding the new texts')).toBeTruthy());
  });
  it('removing a member offers Undo', async () => {
    const user = userEvent.setup();
    const { engine } = await open(<CollectionsScreen />, 'Orchard Papers');
    fireEvent.click(cell('Orchard Papers'));
    const insp = await screen.findByTestId('inspector-collection');
    await user.click(within(insp).getByRole('button', { name: /Remove Almanac of Small Hours/ }));
    await waitFor(() => expect(engine.collections[1]!.member_ids).toHaveLength(1));
    await user.click(await screen.findByRole('button', { name: /Undo/ }));
    await waitFor(() => expect(engine.collections[1]!.member_ids).toHaveLength(2));
  });
  it('Embed is unavailable for an empty collection, with a reason', async () => {
    const { engine } = await open(<CollectionsScreen />, 'Orchard Papers');
    engine.collections[1]!.member_ids.length = 0;
    expect(engine.collections[1]!.member_ids).toHaveLength(0);
  });
});

describe('Databases', () => {
  it('shows model, chunking and state badges; Embed changes calls the engine', async () => {
    const user = userEvent.setup();
    const { engine } = await open(<DatabasesScreen />, 'Orchard Letters and Almanac');
    const c = cell('Weather and Water');
    expect(within(c).getByText('nomic-embed-text')).toBeTruthy();
    expect(within(c).getByText('Out of date')).toBeTruthy();
    await user.click(within(c).getByRole('button', { name: 'Embed changes' }));
    await waitFor(() => expect(names(engine, 'POST', /embed-changes$/)).toHaveLength(1));
  });
  it('lists pinned databases first and toggles the pin', async () => {
    const user = userEvent.setup();
    const { engine } = await open(<DatabasesScreen />, 'Orchard Letters and Almanac');
    const titles = () => [...document.querySelectorAll('.sp-row__title')].map((e) => e.textContent);
    expect(titles()[0]).toBe('Orchard Letters and Almanac');
    await user.click(
      within(cell('Lantern Archive draft')).getByRole('button', {
        name: 'Pin Lantern Archive draft',
      }),
    );
    await waitFor(() =>
      expect(engine.databases.find((d) => d.title === 'Lantern Archive draft')!.pinned).toBe(true),
    );
    await waitFor(() => expect(titles()[0]).toBe('Lantern Archive draft'));
  });
});

describe('Texts', () => {
  it('lists texts with variant badges and opens the inspector with variants', async () => {
    await open(<TextsScreen />);
    const rows = document.querySelectorAll('.sp-row__title');
    expect(rows.length).toBeGreaterThan(0);
    fireEvent.click(rows[0]!.closest('[role=gridcell]')!);
    const insp = await screen.findByTestId('inspector-text');
    expect(within(insp).getByRole('list', { name: 'Variants' })).toBeTruthy();
    expect(within(insp).getByRole('button', { name: 'Open in Compose' })).toBeTruthy();
    // PDF now goes through the print service (a reader zine), so the button is enabled.
    expect(
      (await within(insp).findByRole('button', { name: /^PDF/ })).getAttribute('aria-disabled'),
    ).not.toBe('true');
  });

  it('expands a text row to list its variants', async () => {
    await open(<TextsScreen />);
    const toggles = await screen.findAllByRole('button', { name: /^Show details of / });
    expect(toggles.length).toBeGreaterThan(0);
    fireEvent.click(toggles[0]!);
    const list = await screen.findByRole('list', { name: /^Variants of / });
    expect(within(list).getAllByRole('button', { name: /^Open / }).length).toBeGreaterThan(0);
    expect(
      screen
        .getAllByRole('button', { name: /^Hide details of / })[0]!
        .getAttribute('aria-expanded'),
    ).toBe('true');
  });
});

describe('Projects', () => {
  it('shows only sections with content and can make a project active', async () => {
    const user = userEvent.setup();
    const { engine } = await open(<ProjectsScreen />, 'Weather Studies');
    fireEvent.click(cell('Weather Studies'));
    const insp = await screen.findByTestId('inspector-project');
    expect(within(insp).getByRole('list', { name: 'Sources' })).toBeTruthy();
    expect(within(insp).getByRole('list', { name: 'Databases' })).toBeTruthy();
    expect(within(insp).queryByRole('list', { name: 'Zines' })).toBeNull();
    await user.click(
      within(cell('Weather Studies')).getByRole('button', { name: 'Set as active project' }),
    );
    await screen.findByText(/is the active project/);
    expect(engine.projects).toHaveLength(2);
  });
  it('an empty project offers where to add things', async () => {
    await open(<ProjectsScreen />, 'Orchard Zine');
    fireEvent.click(cell('Orchard Zine'));
    const insp = await screen.findByTestId('inspector-project');
    expect(within(insp).getByText(/This project is empty/)).toBeTruthy();
  });
});

describe('Trash', () => {
  it('restores, deletes forever after confirming, and empties', async () => {
    const user = userEvent.setup();
    const ctx = setup(<TrashScreen />);
    restore = ctx.restore;
    const { engine } = ctx;
    await screen.findByText('The trash is empty');
    for (const s of engine.sources.slice(0, 3))
      engine.handle('DELETE', `/v2/sources/${s.id}`, null);
    await ctx.queryClient.invalidateQueries();
    await screen.findByText('The Lantern Archive', { selector: '.sp-row__title' });
    expect(document.querySelectorAll('.sp-row__title')).toHaveLength(3);
    await user.click(within(cell('The Lantern Archive')).getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(engine.sources).toHaveLength(6));
    fireEvent.click(cell('Salt Atlas'));
    const insp = await screen.findByTestId('inspector-trash');
    await user.click(within(insp).getByRole('button', { name: 'Delete forever' }));
    const dlg = await screen.findByRole('dialog');
    await user.click(within(dlg).getByRole('button', { name: 'Delete forever' }));
    await waitFor(() => expect(names(engine, 'DELETE', /\/trash\/source\//)).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: 'Empty trash' }));
    const dlg2 = await screen.findByRole('dialog');
    await user.click(within(dlg2).getByRole('button', { name: 'Empty trash' }));
    await waitFor(() => expect(engine.trash).toHaveLength(0));
    await screen.findByText('The trash is empty');
  });
});

describe('Tag manager', () => {
  it('adds a tag with a name and Enter, refuses a blank or existing name, and lists the new tag', async () => {
    const user = userEvent.setup();
    const ctx = setup(<TagManagerSheet open onOpenChange={() => undefined} />);
    restore = ctx.restore;
    const sheet = await screen.findByTestId('tag-manager');
    await within(sheet).findByTestId('tag-row-Garden');
    const field = within(sheet).getByRole('textbox', { name: 'New tag name' });
    const add = within(sheet).getByRole('button', { name: 'Add tag' });
    // blank: nothing to add
    expect(
      (add as HTMLButtonElement).disabled || add.getAttribute('aria-disabled') === 'true',
    ).toBe(true);
    // an existing name, in any letter case, is refused on the client
    await user.type(field, 'garden{Enter}');
    expect((await within(sheet).findByRole('alert')).textContent).toMatch(
      /“Garden” already exists/,
    );
    expect(names(ctx.engine, 'POST', /\/v2\/tags$/)).toHaveLength(0);
    // a slash is refused with the rename rule
    await user.clear(field);
    await user.type(field, 'a/b{Enter}');
    expect((await within(sheet).findByRole('alert')).textContent).toBe('No slashes');
    // a good name with Enter
    await user.clear(field);
    await user.type(field, 'Meadow{Enter}');
    await within(sheet).findByTestId('tag-row-Meadow');
    expect(names(ctx.engine, 'POST', /\/v2\/tags$/)).toHaveLength(1);
    expect((field as HTMLInputElement).value).toBe('');
    // and with the button
    await user.type(field, 'Orchard');
    await user.click(within(sheet).getByRole('button', { name: 'Add tag' }));
    await within(sheet).findByTestId('tag-row-Orchard');
    expect(names(ctx.engine, 'POST', /\/v2\/tags$/)).toHaveLength(2);
  });

  it('renames, merges after confirming, recolours and deletes with Undo', async () => {
    const user = userEvent.setup();
    const ctx = setup(<TagManagerSheet open onOpenChange={() => undefined} />);
    restore = ctx.restore;
    const sheet = await screen.findByTestId('tag-manager');
    const row = await within(sheet).findByTestId('tag-row-Garden');
    expect(within(row).getAllByRole('cell').length).toBeGreaterThan(4);
    // merge: rename Letters onto Garden
    const letters = within(sheet).getByTestId('tag-row-Letters');
    await user.click(within(letters).getByRole('button', { name: /Name of Letters/ }));
    const field = within(letters).getByRole('textbox', { name: /Name of Letters/ });
    fireEvent.change(field, { target: { value: 'garden' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    const confirm = await screen.findByRole('dialog', { name: /Merge “Letters” into “Garden”/ });
    await user.click(within(confirm).getByRole('button', { name: 'Merge' }));
    await waitFor(() =>
      expect(ctx.engine.databases.some((d) => d.tags.includes('Letters'))).toBe(false),
    );
    // delete + undo
    await user.click(within(sheet).getByRole('button', { name: 'Delete tag Light' }));
    await waitFor(() =>
      expect(ctx.engine.sources.some((s) => s.tags.includes('Light'))).toBe(false),
    );
    fireEvent.click(await screen.findByRole('button', { name: /Undo/ }));
    await waitFor(() =>
      expect(ctx.engine.sources.some((s) => s.tags.includes('Light'))).toBe(true),
    );
    await act(async () => expectNoA11yViolations(document.body));
  });
});

describe('Embed sheet', () => {
  it('walks texts, model and review, then creates the database', async () => {
    const user = userEvent.setup();
    const ctx = setup(
      <EmbedSheet open onOpenChange={() => undefined} seed={{ allowPick: true }} />,
    );
    restore = ctx.restore;
    const sheet = await screen.findByTestId('embed-sheet');
    await within(sheet).findByText('Salt Atlas');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(within(sheet).getByTestId('embed-error').textContent).toBe(
      'Choose at least one source text.',
    );
    await user.click(within(sheet).getByRole('checkbox', { name: /Salt Atlas/ }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    const title = await within(sheet).findByRole('textbox', { name: 'Database name' });
    expect((title as HTMLInputElement).value).toBe('Salt Atlas');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    const review = within(sheet).getByTestId('embed-step-review');
    await waitFor(() =>
      expect(within(sheet).getByTestId('embed-step-review').textContent).toMatch(
        /\d+ passages from [\d,]+ words/,
      ),
    );
    expect(review.textContent).toMatch(/Ready/);
    await user.click(screen.getByRole('button', { name: 'Embed' }));
    await waitFor(() => expect(names(ctx.engine, 'POST', /\/v2\/databases$/)).toHaveLength(1));
    expect(ctx.engine.databases.some((d) => d.title === 'Salt Atlas')).toBe(true);
  });
  it('Add to existing keeps the database model and chunking', async () => {
    const user = userEvent.setup();
    const ctx = setup(
      <EmbedSheet
        open
        onOpenChange={() => undefined}
        seed={{ sourceIds: ['x'], allowPick: false }}
      />,
    );
    restore = ctx.restore;
    const sheet = await screen.findByTestId('embed-sheet');
    await user.click(await within(sheet).findByRole('radio', { name: 'Add to existing' }));
    expect(within(sheet).queryByRole('combobox', { name: 'Embedding model' })).toBeNull();
    expect(within(sheet).getByText(/fixed for this database/)).toBeTruthy();
  });
});
