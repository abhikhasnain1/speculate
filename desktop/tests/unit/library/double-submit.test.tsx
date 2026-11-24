import '../ui/dom';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabasesScreen } from '../../../src/features/databases/DatabasesScreen';
import { PromptDialog } from '../../../src/features/library/common';
import { ProjectsScreen } from '../../../src/features/projects/ProjectsScreen';
import { AddToCollectionDialog } from '../../../src/features/sources/dialogs';
import { TextsScreen } from '../../../src/features/texts/TextsScreen';
import { TrashScreen } from '../../../src/features/trash/TrashScreen';
import { ActiveProjectProvider, prefsStore, DEFAULT_PREFS_FOR_TESTS } from '../../../src/shell';
import { useSources } from '../../../src/api/queries';
import type { Database } from '../../../src/api/types';
import { names, setup } from './harness';

let restore: () => void = () => undefined;
beforeEach(() => prefsStore.set({ ...DEFAULT_PREFS_FOR_TESTS }));
afterEach(() => {
  restore();
  document.body.style.pointerEvents = '';
  localStorage.clear();
  vi.restoreAllMocks();
  window.location.hash = '';
});
const cell = (title: string) =>
  screen.getByText(title, { selector: '.sp-row__title' }).closest<HTMLElement>('[role=gridcell]')!;
/** A promise the test settles by hand, to hold a request open. */
const gate = () => {
  let open: () => void = () => undefined;
  const wait = new Promise<void>((r) => (open = r));
  return { wait, open };
};

describe('PromptDialog', () => {
  it('submits once when Enter and the button are used while it is saving', async () => {
    const user = userEvent.setup();
    const g = gate();
    const onSubmit = vi.fn(() => g.wait);
    render(
      <PromptDialog
        open
        onOpenChange={() => undefined}
        title="Rename"
        label="Name"
        initial="Dune"
        confirmLabel="Rename"
        onSubmit={onSubmit}
      />,
    );
    const field = screen.getByRole('textbox', { name: 'Name' });
    await user.type(field, '{Enter}{Enter}');
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await act(async () => g.open());
  });
});

describe('New project', () => {
  it('creates one project however many times Create is pressed', async () => {
    const user = userEvent.setup();
    const ctx = setup(
      <ActiveProjectProvider>
        <ProjectsScreen />
      </ActiveProjectProvider>,
    );
    restore = ctx.restore;
    const g = gate();
    const real = ctx.api.createProject.bind(ctx.api);
    const create = vi.spyOn(ctx.api, 'createProject').mockImplementation(async (...a) => {
      await g.wait;
      return real(...a);
    });
    await screen.findByText('Weather Studies', { selector: '.sp-row__title' });
    await user.click(screen.getAllByRole('button', { name: /^New project/ })[0]!);
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: /name/i }), 'Fresh');
    const submit = within(dialog).getByRole('button', { name: 'Create project' });
    await user.click(submit);
    await user.click(submit);
    fireEvent.submit(dialog.querySelector('form') ?? submit);
    expect(create).toHaveBeenCalledTimes(1);
    await act(async () => g.open());
  });
});

function FirstSourceDialog() {
  const sources = useSources();
  return (
    <AddToCollectionDialog sources={(sources.data ?? []).slice(0, 1)} onClose={() => undefined} />
  );
}

describe('Add to collection', () => {
  it('adds once, and a retry after a failed add reuses the collection it created', async () => {
    const user = userEvent.setup();
    const ctx = setup(<FirstSourceDialog />);
    restore = ctx.restore;
    const createCollection = vi.spyOn(ctx.api, 'createCollection');
    const real = ctx.api.addCollectionMembers.bind(ctx.api);
    let calls = 0;
    const g = gate();
    const add = vi.spyOn(ctx.api, 'addCollectionMembers').mockImplementation(async (...a) => {
      calls += 1;
      if (calls === 1)
        return {
          ok: false,
          status: 500,
          error: { code: 'x', message: 'Engine hiccup', details: null, status: 500 },
        };
      await g.wait;
      return real(...a);
    });
    await user.click(await screen.findByRole('combobox', { name: 'Collection' }));
    await user.click(await screen.findByRole('option', { name: 'New collection…' }));
    await user.type(screen.getByRole('textbox', { name: 'New collection name' }), 'Fresh shelf');
    const addButton = screen.getByRole('button', { name: 'Add' });
    await user.click(addButton);
    expect(await screen.findByRole('alert')).toHaveTextContent('Engine hiccup');
    await user.click(addButton);
    await user.click(addButton);
    expect(add).toHaveBeenCalledTimes(2);
    expect(createCollection).toHaveBeenCalledTimes(1);
    await act(async () => g.open());
  });
});

describe('Trash', () => {
  async function trashed() {
    const ctx = setup(<TrashScreen />);
    restore = ctx.restore;
    await screen.findByText('The trash is empty');
    for (const s of ctx.engine.sources.slice(0, 2))
      ctx.engine.handle('DELETE', `/v2/sources/${s.id}`, null);
    await ctx.queryClient.invalidateQueries();
    await screen.findByText('The Lantern Archive', { selector: '.sp-row__title' });
    return ctx;
  }

  it('Restore runs once for a click, Enter and the button, and the buttons say they are working', async () => {
    const user = userEvent.setup();
    const ctx = await trashed();
    const g = gate();
    const real = ctx.api.trashBulk.bind(ctx.api);
    const spy = vi.spyOn(ctx.api, 'trashBulk').mockImplementation(async (...a) => {
      await g.wait;
      return real(...a);
    });
    const button = within(cell('The Lantern Archive')).getByRole('button', { name: 'Restore' });
    await user.click(button);
    await user.click(button);
    fireEvent.keyDown(cell('The Lantern Archive'), { key: 'Enter' });
    expect(spy).toHaveBeenCalledTimes(1);
    const working = await screen.findAllByRole('button', { name: /^Restore/ });
    expect(working.every((b) => b.getAttribute('aria-disabled') === 'true')).toBe(true);
    expect(screen.getByRole('button', { name: /^Empty trash/ }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    await act(async () => g.open());
    await waitFor(() => expect(ctx.engine.sources).toHaveLength(7));
  });

  it('Empty trash runs once', async () => {
    const user = userEvent.setup();
    const ctx = await trashed();
    const g = gate();
    const real = ctx.api.client.request.bind(ctx.api.client);
    const spy = vi
      .spyOn(ctx.api.client, 'request')
      .mockImplementation(async (method: string, path: string, body?: unknown) => {
        if (method === 'DELETE' && path === '/v2/trash') await g.wait;
        return real(method as 'DELETE', path, body);
      });
    await user.click(screen.getByRole('button', { name: 'Empty trash' }));
    const dlg = await screen.findByRole('dialog');
    await user.click(within(dlg).getByRole('button', { name: 'Empty trash' }));
    await user.click(screen.getByRole('button', { name: /^Empty trash/ }));
    expect(spy.mock.calls.filter((c) => c[0] === 'DELETE' && c[1] === '/v2/trash')).toHaveLength(1);
    await act(async () => g.open());
    await screen.findByText('The trash is empty');
  });
});

describe('Texts: Export as PDF', () => {
  it('makes one reader zine however often PDF is pressed, and says what it makes', async () => {
    const user = userEvent.setup();
    const ctx = setup(<TextsScreen />);
    restore = ctx.restore;
    await waitFor(() =>
      expect(document.querySelectorAll('.sp-row__title').length).toBeGreaterThan(0),
    );
    fireEvent.click(document.querySelector('.sp-row__title')!.closest('[role=gridcell]')!);
    const insp = await screen.findByTestId('inspector-text');
    expect(within(insp).getByText(/reader zine/)).toBeInTheDocument();
    const g = gate();
    const real = ctx.api.getText.bind(ctx.api);
    const getText = vi.spyOn(ctx.api, 'getText').mockImplementation(async (...a) => {
      await g.wait;
      return real(...a);
    });
    const pdf = await within(insp).findByRole('button', { name: /^PDF/ });
    getText.mockClear();
    await user.click(pdf);
    await user.click(pdf);
    expect(getText).toHaveBeenCalledTimes(1);
    expect(pdf.getAttribute('aria-disabled')).toBe('true');
    await act(async () => g.open());
    await waitFor(() => expect(window.location.hash).toMatch(/^#\/zines\/.+\?export=1$/));
    expect(names(ctx.engine, 'POST', /\/v2\/zines$/)).toHaveLength(1);
  });
});

describe('Databases that are still embedding', () => {
  it('does not open on Enter or double-click, and says why', async () => {
    const user = userEvent.setup();
    const ctx = setup(<DatabasesScreen />);
    restore = ctx.restore;
    const real = ctx.api.listDatabases.bind(ctx.api);
    vi.spyOn(ctx.api, 'listDatabases').mockImplementation(async (...a) => {
      const r = await real(...a);
      if (!r.ok) return r;
      const databases = r.data.databases.map((d): Database =>
        d.title === 'Weather and Water'
          ? ({
              ...d,
              latest_job: {
                id: 'job_1',
                kind: 'embed',
                status: 'running',
                progress: { stage: 'embedding', completed: 3, total: 10 },
              },
            } as unknown as Database)
          : d,
      );
      return { ...r, data: { ...r.data, databases } };
    });
    await screen.findByText('Weather and Water', { selector: '.sp-row__title' });
    await ctx.queryClient.invalidateQueries();
    await screen.findByText('Embedding 30%');
    window.location.hash = '#/databases';
    const row = cell('Weather and Water');
    row.focus();
    fireEvent.keyDown(row, { key: 'Enter' });
    fireEvent.doubleClick(row);
    await user.keyboard('{Enter}');
    expect(window.location.hash).toBe('#/databases');
    const note = await screen.findByText('“Weather and Water” is still embedding');
    expect(note).toBeInTheDocument();
    expect(screen.getByText(/30% done/)).toBeInTheDocument();
  });
});
