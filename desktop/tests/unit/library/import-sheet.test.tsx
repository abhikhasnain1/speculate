import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportHost, openImport, useImportStore } from '../../../src/features/sources/ImportSheet';
import { SourcesScreen } from '../../../src/features/sources/SourcesScreen';
import { HashRouter } from '../../../src/app/router';
import { classifyImportPaths } from '../../../src/lib/import-paths';
import { handleDrop } from '../../../src/shell/DropOverlay';
import { resetShellEvents } from '../../../src/shell/events';
import type { SpeculatePlatform } from '../../../src/lib/platform';
import { setup } from './harness';

let restore: () => void = () => undefined;
beforeEach(() => {
  resetShellEvents();
  useImportStore.getState().close();
});
afterEach(() => {
  restore();
  document.body.style.pointerEvents = '';
  delete (window as { speculate?: unknown }).speculate;
});

const sheet = () => screen.findByTestId('import-sheet');
const listed = () =>
  within(screen.getByRole('list', { name: 'Files to import' }))
    .getAllByRole('listitem')
    .map((li) => li.textContent);

describe('classifying dropped paths', () => {
  it('takes EPUB, TXT and PDF files and folders, and names what it skips', () => {
    const r = classifyImportPaths([
      'C:/b/a.epub',
      'C:/b/b.TXT',
      'C:/b/c.pdf',
      'C:/b/pics',
      'C:/b/shot.png',
      'C:/b/sheet.xlsx',
      'C:/b/a.epub',
    ]);
    expect(r.accepted).toEqual([
      { path: 'C:/b/a.epub', folder: false },
      { path: 'C:/b/b.TXT', folder: false },
      { path: 'C:/b/c.pdf', folder: false },
      { path: 'C:/b/pics', folder: true },
    ]);
    expect(r.skipped).toEqual(['C:/b/shot.png', 'C:/b/sheet.xlsx']);
  });

  it('asks the platform: a folder with a dot in its name is a folder, a file without an extension is skipped', () => {
    const r = classifyImportPaths(
      ['C:/b/Vol.2', 'C:/b/README', 'C:/b/notes'],
      ['folder', 'file', 'missing'],
    );
    expect(r.accepted).toEqual([
      { path: 'C:/b/Vol.2', folder: true },
      { path: 'C:/b/notes', folder: true },
    ]);
    expect(r.skipped).toEqual(['C:/b/README']);
  });
});

describe('dropping files on the window', () => {
  it('ends with the dropped files in the sheet, after the route action runs', async () => {
    const ctx = setup(
      <HashRouter>
        <SourcesScreen />
      </HashRouter>,
    );
    restore = ctx.restore;
    await screen.findByText('Salt Atlas', { selector: '.sp-row__title' });
    act(() => handleDrop('/', ['C:/books/new-one.txt']));
    await sheet();
    // `?import=1` runs openImport() with nothing; it must not wipe the seed.
    await waitFor(() => expect(window.location.hash).toBe('#/sources'));
    expect(listed()).toEqual([expect.stringContaining('new-one.txt')]);
  });

  it('ends with the files in the sheet when Sources was not mounted yet', async () => {
    window.location.hash = '#/texts';
    handleDrop('/texts', ['C:/books/early.epub']);
    const ctx = setup(
      <HashRouter>
        <SourcesScreen />
      </HashRouter>,
    );
    restore = ctx.restore;
    await sheet();
    expect(listed()).toEqual([expect.stringContaining('early.epub')]);
  });

  it('adds a second drop to the list instead of resetting it', async () => {
    const ctx = setup(
      <HashRouter>
        <SourcesScreen />
      </HashRouter>,
    );
    restore = ctx.restore;
    await screen.findByText('Salt Atlas', { selector: '.sp-row__title' });
    act(() => handleDrop('/', ['C:/books/one.txt']));
    await sheet();
    act(() => handleDrop('/', ['C:/books/two.txt', 'C:/books/one.txt']));
    await waitFor(() => expect(listed()).toHaveLength(2));
    expect(listed()[1]).toContain('two.txt');
  });

  it('adds a drop on the review step to the imported texts', async () => {
    const user = userEvent.setup();
    const ctx = setup(
      <HashRouter>
        <SourcesScreen />
      </HashRouter>,
    );
    restore = ctx.restore;
    await screen.findByText('Salt Atlas', { selector: '.sp-row__title' });
    act(() => handleDrop('/', ['C:/books/one.txt']));
    await sheet();
    await user.click(screen.getByRole('button', { name: 'Import' }));
    await screen.findByRole('list', { name: 'Imported texts' });
    act(() => handleDrop('/', ['C:/books/two.txt']));
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'Imported texts' })).getAllByRole('listitem'),
      ).toHaveLength(2),
    );
    expect(screen.getByRole('button', { name: /Title of One/ })).toBeInTheDocument();
  });

  it('leaves out unsupported files with a notice that names them', async () => {
    const ctx = setup(
      <HashRouter>
        <SourcesScreen />
      </HashRouter>,
    );
    restore = ctx.restore;
    await screen.findByText('Salt Atlas', { selector: '.sp-row__title' });
    act(() => handleDrop('/', ['C:/books/ok.txt', 'C:/pics/photo.png']));
    await sheet();
    expect(listed()).toEqual([expect.stringContaining('ok.txt')]);
    expect(await screen.findByText(/Left out: photo\.png/)).toBeInTheDocument();
  });

  it('shows only a notice when nothing dropped can be imported', async () => {
    const ctx = setup(
      <HashRouter>
        <SourcesScreen />
      </HashRouter>,
    );
    restore = ctx.restore;
    await screen.findByText('Salt Atlas', { selector: '.sp-row__title' });
    act(() => handleDrop('/', ['C:/pics/photo.png']));
    expect(await screen.findByText('Nothing to import')).toBeInTheDocument();
    expect(screen.queryByTestId('import-sheet')).toBeNull();
  });

  it('asks the platform which dropped paths are folders', async () => {
    const pathKinds = vi.fn().mockResolvedValue(['folder', 'file']);
    (window as { speculate?: unknown }).speculate = { pathKinds } as unknown as SpeculatePlatform;
    const ctx = setup(
      <HashRouter>
        <SourcesScreen />
      </HashRouter>,
    );
    restore = ctx.restore;
    await screen.findByText('Salt Atlas', { selector: '.sp-row__title' });
    act(() => handleDrop('/', ['C:/books/Vol.2', 'C:/books/real.txt']));
    await sheet();
    await waitFor(() => expect(listed()).toHaveLength(2));
    expect(pathKinds).toHaveBeenCalled();
    expect(listed()[0]).toContain('Folder');
    expect(listed()[1]).toContain('File');
  });
});

describe('import failing part-way', () => {
  it('keeps what a folder import already brought in and names the folder that failed', async () => {
    const user = userEvent.setup();
    const ctx = setup(<ImportHost />);
    restore = ctx.restore;
    const real = ctx.api.importFolder.bind(ctx.api);
    vi.spyOn(ctx.api, 'importFolder').mockImplementation(async (path, name) =>
      path.includes('locked')
        ? {
            ok: false,
            status: 500,
            error: {
              code: 'folder_locked',
              message: 'The folder is locked',
              details: null,
              status: 500,
            },
          }
        : real(path, name),
    );
    act(() => openImport({ paths: ['C:/lib/fine.txt', 'C:/lib/shelf', 'C:/lib/locked'] }));
    await sheet();
    await user.click(screen.getByRole('button', { name: 'Import' }));
    const imported = await screen.findByRole('list', { name: 'Imported texts' });
    expect(within(imported).getAllByRole('listitem').length).toBeGreaterThanOrEqual(3);
    expect(await screen.findByRole('alert')).toHaveTextContent('locked: The folder is locked');
  });
});
