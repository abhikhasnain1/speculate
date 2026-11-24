import { describe, expect, it } from 'vitest';
import {
  IMPORT_EXTENSIONS,
  classifyImportPaths,
  isMobiPath,
  skippedNotice,
} from '../../../src/lib/import-paths';
import { directMockApi } from '../../contract/helpers';
import { SOURCE_EXTENSIONS, TEXT_EXTENSIONS } from '../../../src/features/library/shell-adapter';
import { folderSentence } from '../../../src/features/sources/FolderPreview';

describe('formats Import takes (2B)', () => {
  it('adds Word and Markdown to sources and Word to texts', () => {
    expect(IMPORT_EXTENSIONS).toEqual(
      expect.arrayContaining(['docx', 'md', 'markdown', 'epub', 'txt', 'pdf']),
    );
    expect(SOURCE_EXTENSIONS).toEqual(expect.arrayContaining(['docx', 'md', 'markdown']));
    expect(TEXT_EXTENSIONS).toEqual(expect.arrayContaining(['docx', 'md', 'txt']));
    const r = classifyImportPaths([
      'C:/b/a.docx',
      'C:/b/b.MD',
      'C:/b/c.markdown',
      'C:/b/d.mobi',
      'C:/b/e.azw3',
    ]);
    expect(r.accepted.map((a) => a.path)).toEqual(['C:/b/a.docx', 'C:/b/b.MD', 'C:/b/c.markdown']);
    expect(r.skipped).toEqual(['C:/b/d.mobi', 'C:/b/e.azw3']);
  });

  it('refuses Kindle files with a message that suggests EPUB and Calibre', () => {
    expect(['a.mobi', 'a.AZW', 'a.azw3'].map(isMobiPath)).toEqual([true, true, true]);
    expect(isMobiPath('a.epub')).toBe(false);
    const n = skippedNotice(['C:/b/d.mobi'], true);
    expect(n.title).toBe('MOBI files can’t be imported');
    expect(n.description).toMatch(/Convert the book to EPUB first, for example with Calibre/);
    expect(n.description).toMatch(/Left out: d\.mobi/);
    expect(skippedNotice(['C:/b/shot.png'], true).title).toBe('Nothing to import');
    expect(skippedNotice(['C:/b/shot.png']).description).toMatch(/Word \(\.docx\), Markdown/);
  });

  it('the folder sentence and the mock refuse MOBI too', async () => {
    expect(
      folderSentence({
        path: 'x',
        name: 'x',
        total_files: 0,
        formats: {},
        subfolders: 0,
        same_book_pairs: 0,
        unsupported: [],
        unsupported_count: 0,
        already_imported: 0,
        would_import: { both: 0, epub: 0, txt: 0 },
        author_folders: [],
      }),
    ).toMatch(/Word, Markdown/);
    const { api } = directMockApi();
    const out = await api.importSources(['C:/lib/old.mobi', 'C:/lib/new.docx']);
    expect(out.ok && out.data.sources.map((s) => s.format)).toEqual(['docx']);
    expect(out.ok && out.data.errors[0]).toMatchObject({ code: 'mobi_not_supported' });
    expect(out.ok && out.data.errors[0]!.message).toMatch(/EPUB/);
    const text = await api.createText({ path: 'C:/lib/old.azw3' });
    expect(!text.ok && text.error.code).toBe('mobi_not_supported');
  });
});
