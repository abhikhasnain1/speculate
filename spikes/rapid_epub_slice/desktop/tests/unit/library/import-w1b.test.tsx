import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ImportHost, openImport, useImportStore } from '../../../src/features/sources/ImportSheet';
import { SourcesScreen } from '../../../src/features/sources/SourcesScreen';
import { ImportDetailsSheet } from '../../../src/features/sources/ImportDetailsSheet';
import { formatBreakdown, folderSentence } from '../../../src/features/sources/FolderPreview';
import { NewTextSheet, useNewTextStore } from '../../../src/features/texts/NewTextSheet';
import { TextsScreen } from '../../../src/features/texts/TextsScreen';
import { HashRouter } from '../../../src/app/router';
import { resetShellEvents } from '../../../src/shell/events';
import { parseCsv, planCatalog, scanFiles } from '../../../src/mock/import-tools';
import { setup, names } from './harness';

let restore: () => void = () => undefined;
beforeEach(() => {
  resetShellEvents();
  useImportStore.getState().close();
  useNewTextStore.getState().close();
});
afterEach(() => {
  restore();
  document.body.style.pointerEvents = '';
});

const BOOKS = [
  'C:/lib/books/Mary Shelley/1826 - The Last Man.epub',
  'C:/lib/books/Mary Shelley/1826 - The Last Man.txt',
  'C:/lib/books/Cory Doctorow/2008 - Little Brother.epub',
  'C:/lib/books/Cory Doctorow/2008 - Little Brother.txt',
  'C:/lib/books/Cory Doctorow/Alone.txt',
];
const listBooks = (folder: string, extensions: readonly string[] = ['txt', 'epub', 'pdf']) =>
  folder.endsWith('books')
    ? {
        files: BOOKS.filter((f) => extensions.includes(f.split('.').pop()!)),
        unsupported: ['C:/lib/books/notes.docx'],
      }
    : null;

describe('folder preview helpers', () => {
  it('say how many files, in how many subfolders, in which formats', () => {
    expect(formatBreakdown({ epub: 84, txt: 84, pdf: 2 })).toBe('84 EPUB, 84 TXT, 2 PDF');
    const scan = scanFiles(BOOKS, 'C:/lib/books', 'both');
    expect(scan).toMatchObject({ pairs: 2, subfolders: 2, formats: { epub: 2, txt: 3 } });
    expect(
      folderSentence({
        path: 'x',
        name: 'x',
        total_files: 168,
        formats: { epub: 84, txt: 84 },
        subfolders: 30,
        same_book_pairs: 84,
        unsupported: [],
        unsupported_count: 0,
        already_imported: 0,
        would_import: { both: 168, epub: 84, txt: 84 },
        author_folders: [],
      }),
    ).toBe('168 files in 30 subfolders, subfolders included: 84 EPUB, 84 TXT.');
  });
  it('prefers one format of a book that comes in two, and keeps single files', () => {
    const epub = scanFiles(BOOKS, 'C:/lib/books', 'epub');
    expect(epub.keep.map((f) => f.split('/').pop())).toEqual([
      '1826 - The Last Man.epub',
      '2008 - Little Brother.epub',
      'Alone.txt',
    ]);
    expect(epub.leftOut).toHaveLength(2);
    expect(scanFiles(BOOKS, 'C:/lib/books', 'txt').keep.every((f) => f.endsWith('.txt'))).toBe(
      true,
    );
  });
});

describe('importing a folder', () => {
  it('shows a preview and imports the preferred format', async () => {
    const user = userEvent.setup();
    const ctx = setup(
      <HashRouter>
        <SourcesScreen />
      </HashRouter>,
      { listDir: listBooks },
    );
    restore = ctx.restore;
    await screen.findByText('Salt Atlas', { selector: '.sp-row__title' });
    openImport({ paths: ['C:/lib/books'] });
    const sheet = await screen.findByTestId('import-sheet');
    const preview = await within(sheet).findByTestId('folder-preview');
    expect(preview.textContent).toContain(
      '5 files in 2 subfolders, subfolders included: 3 TXT, 2 EPUB.',
    );
    expect(preview.textContent).toContain('2 books look like the same book in two formats');
    expect(preview.textContent).toContain('1 other file will be skipped');
    const choices = within(sheet).getByTestId('folder-choices');
    expect(within(choices).getByRole('radio', { name: 'Prefer EPUB (3)' })).toBeTruthy();
    await user.click(within(choices).getByRole('radio', { name: 'Prefer TXT (3)' }));
    await user.click(
      within(choices).getByRole('checkbox', { name: /subfolder name as the author/ }),
    );
    await user.click(screen.getByRole('button', { name: 'Import' }));
    await within(sheet)
      .findByText('Review imported texts', {}, { timeout: 3000 })
      .catch(() => undefined);
    await waitFor(() => expect(names(ctx.engine, 'POST', /import-folder$/)).toHaveLength(1));
    const sent = names(ctx.engine, 'POST', /import-folder$/)[0] as unknown as {
      body: Record<string, unknown>;
    };
    expect(sent.body).toMatchObject({
      path: 'C:/lib/books',
      prefer: 'txt',
      author_from_folder: true,
    });
    const added = ctx.engine.sources.filter((s) => s.path.startsWith('C:/lib/books'));
    expect(added.map((s) => s.format).sort()).toEqual(['txt', 'txt', 'txt']);
    expect(added.find((s) => s.path.endsWith('Alone.txt'))?.authors).toEqual(['Cory Doctorow']);
  });

  it('offers no format choice when no book is in two formats', async () => {
    const ctx = setup(<ImportHost />, {
      listDir: () => ({ files: ['C:/one/a.epub', 'C:/one/b.epub'], unsupported: [] }),
    });
    restore = ctx.restore;
    openImport({ paths: ['C:/one'] });
    const sheet = await screen.findByTestId('import-sheet');
    await within(sheet).findByTestId('folder-preview');
    expect(within(sheet).queryByTestId('folder-choices')).toBeNull();
  });
});

describe('details from a CSV file', () => {
  const CSV = [
    'author,title,year,decade,epub',
    'Mary Shelley,The Last Man,1826,1820s,books/Mary Shelley/1826 - The Last Man.epub',
    'Nobody,Missing Book,1900,1900s,books/none.epub',
  ].join('\n');

  it('matches rows, previews them, and writes the details', async () => {
    const user = userEvent.setup();
    const ctx = setup(<ImportDetailsSheet open onOpenChange={() => undefined} />, {
      readText: (p) => (p.endsWith('catalog.csv') ? CSV : null),
    });
    restore = ctx.restore;
    ctx.engine.sources.push({
      id: 'src_csv1',
      title: '1826 - The Last Man',
      authors: [],
      format: 'epub',
      tags: [],
      status: 'ok',
      path: 'C:/lib/books/Mary Shelley/1826 - The Last Man.epub',
      sha256: '0'.repeat(64),
      size_bytes: 10,
      metadata: {},
      imported_at: '2026-01-01T00:00:00Z',
    });
    const sheet = await screen.findByTestId('import-details-sheet');
    await user.type(within(sheet).getByLabelText('Or type a path'), 'C:/lib/catalog.csv');
    await user.click(within(sheet).getByRole('button', { name: 'Read' }));
    const preview = await within(sheet).findByTestId('import-details-preview');
    expect(preview.textContent).toContain('1 row of 2 matched 1 source text');
    expect(preview.textContent).toContain('Details: year, decade.');
    expect(within(sheet).getByTestId('import-details-unmatched').textContent).toContain(
      'Row 3: Missing Book',
    );
    expect(ctx.engine.sources.at(-1)!.metadata).toEqual({}); // nothing written yet
    await user.click(screen.getByRole('button', { name: /^Write details/ }));
    await waitFor(() =>
      expect(ctx.engine.sources.at(-1)!.metadata).toEqual({ year: '1826', decade: '1820s' }),
    );
    expect(ctx.engine.sources.at(-1)).toMatchObject({
      title: 'The Last Man',
      authors: ['Mary Shelley'],
    });
  });

  it('says why an unreadable file cannot be used', async () => {
    const user = userEvent.setup();
    const ctx = setup(<ImportDetailsSheet open onOpenChange={() => undefined} />, {
      readText: () => null,
    });
    restore = ctx.restore;
    const sheet = await screen.findByTestId('import-details-sheet');
    await user.type(within(sheet).getByLabelText('Or type a path'), 'C:/nope.csv');
    await user.click(within(sheet).getByRole('button', { name: 'Read' }));
    expect((await within(sheet).findByRole('alert')).textContent).toContain('not available');
    expect(screen.getByRole('button', { name: /^Write details/ })).toHaveProperty(
      'ariaDisabled',
      'true',
    );
  });

  it('parses quotes, doubled quotes and a byte-order mark; refuses a file with no key column', () => {
    expect(parseCsv('\uFEFFa,b\r\n"x, y","say ""hi"""\r\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
    ]);
    expect(() =>
      planCatalog('country,notes\nUK,x\n', [], { set_names: true, overwrite: true }),
    ).toThrow(/title column or a file-path column/);
  });
});

describe('new text from files and folders', () => {
  it('Create and add another keeps the sheet open and clears the fields', async () => {
    const user = userEvent.setup();
    const ctx = setup(<NewTextSheet />);
    restore = ctx.restore;
    useNewTextStore.getState().open({});
    const sheet = await screen.findByTestId('new-text-sheet');
    const another = screen.getByRole('button', { name: /^Create and add another/ });
    expect(another).toHaveProperty('ariaDisabled', 'true');
    await user.type(within(sheet).getByLabelText('Title'), 'First poem');
    await user.type(within(sheet).getByLabelText('Authors'), 'Amy Levy');
    await user.type(within(sheet).getByLabelText('Text'), 'Line one{Enter}Line two');
    await user.click(screen.getByRole('button', { name: /^Create and add another/ }));
    await waitFor(() => expect(ctx.engine.texts.some((t) => t.title === 'First poem')).toBe(true));
    expect((within(sheet).getByLabelText('Title') as HTMLInputElement).value).toBe('');
    expect((within(sheet).getByLabelText('Text') as HTMLTextAreaElement).value).toBe('');
    expect(screen.getByTestId('new-text-sheet')).toBeTruthy();
  });

  it('From folder previews what it will add, then adds it and says what it skipped', async () => {
    const user = userEvent.setup();
    const ctx = setup(<NewTextSheet />, {
      listDir: (folder, extensions = ['txt', 'epub', 'pdf']) =>
        folder.endsWith('poems')
          ? {
              files: [
                'C:/p/poems/Amy Levy/1889 - A London Plane-Tree.md',
                'C:/p/poems/Anne Finch/1713 - The Spleen.md',
              ].filter((f) => extensions.includes(f.split('.').pop()!)),
              unsupported: ['C:/p/poems/cover.png', 'C:/p/poems/book.epub'],
            }
          : null,
    });
    restore = ctx.restore;
    useNewTextStore.getState().open({});
    const sheet = await screen.findByTestId('new-text-sheet');
    await user.click(within(sheet).getByRole('radio', { name: 'From folder' }));
    expect(screen.getByRole('button', { name: /^Create/ })).toHaveProperty('ariaDisabled', 'true');
    await user.type(within(sheet).getByLabelText('Or type a folder path'), 'C:/p/poems');
    await user.click(within(sheet).getByRole('button', { name: 'Read' }));
    const preview = await within(sheet).findByTestId('texts-folder-preview');
    expect(preview.textContent).toContain('2 files found: 2 to add');
    expect(preview.textContent).toContain('2 skipped');
    expect(preview.textContent).toContain('A London Plane-tree');
    expect(ctx.engine.texts.some((t) => t.title === 'A London Plane-tree')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Create 2 texts' }));
    const outcome = await within(sheet).findByTestId('texts-folder-outcome');
    expect(outcome.textContent).toContain('Added 2 texts');
    expect(ctx.engine.texts.find((t) => t.title === 'The Spleen')?.authors).toEqual(['Anne Finch']);
    expect(screen.getAllByRole('button', { name: 'Close' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /^Create 2/ })).toBeNull();
  });

  it('refuses a folder that is not there, with the engine message', async () => {
    const user = userEvent.setup();
    const ctx = setup(<NewTextSheet />);
    restore = ctx.restore;
    useNewTextStore.getState().open({});
    const sheet = await screen.findByTestId('new-text-sheet');
    await user.click(within(sheet).getByRole('radio', { name: 'From folder' }));
    await user.type(within(sheet).getByLabelText('Or type a folder path'), 'C:/gone');
    await user.click(within(sheet).getByRole('button', { name: 'Read' }));
    expect((await within(sheet).findByRole('alert')).textContent).toContain('not available');
  });
});

describe('texts and their details', () => {
  it('the text list search looks in the details (decade, gender, country)', async () => {
    const ctx = setup(
      <HashRouter>
        <TextsScreen />
      </HashRouter>,
    );
    restore = ctx.restore;
    await waitFor(() =>
      expect(document.querySelectorAll('.sp-row__title').length).toBeGreaterThan(1),
    );
    const first = ctx.engine.texts[0]!;
    first.metadata = { decade: '1880s', gender: 'female' };
    await ctx.queryClient.invalidateQueries();
    fireEvent.change(screen.getByRole('searchbox', { name: /search/i }), {
      target: { value: 'female' },
    });
    await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(1));
    expect(screen.getByText(first.title, { selector: '.sp-row__title' })).toBeTruthy();
  });
  it('Edit metadata sets a detail on every selected text', async () => {
    const user = userEvent.setup();
    const ctx = setup(
      <HashRouter>
        <TextsScreen />
      </HashRouter>,
    );
    restore = ctx.restore;
    await waitFor(() =>
      expect(document.querySelectorAll('.sp-row__title').length).toBeGreaterThan(1),
    );
    const rows = document.querySelectorAll<HTMLElement>('[role=row]');
    fireEvent.click(rows[1]!.querySelector('[role=gridcell]') ?? rows[1]!);
    fireEvent.click(rows[2]!.querySelector('[role=gridcell]') ?? rows[2]!, { ctrlKey: true });
    await user.click(await screen.findByTestId('bulk-meta-open'));
    const dialog = await screen.findByTestId('bulk-meta');
    await user.type(within(dialog).getByLabelText('New field 1: name'), 'decade');
    await user.type(within(dialog).getByLabelText('New field 1: value'), '1960s');
    await user.click(screen.getByTestId('bulk-meta-apply'));
    await waitFor(() =>
      expect(ctx.engine.texts.filter((t) => t.metadata['decade'] === '1960s').length).toBe(2),
    );
  });
});
