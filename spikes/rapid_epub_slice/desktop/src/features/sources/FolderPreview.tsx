import { useEffect } from 'react';
import { Segmented } from '../../ui';
import { useFolderPreview } from '../../api/queries';
import type { FolderPreview as Preview, FormatPreference } from '../../api/types';
import { plural } from '../library/format';

/** "84 EPUB, 84 TXT": the formats a folder holds, most files first. */
export function formatBreakdown(formats: Record<string, number>): string {
  return Object.entries(formats)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([ext, n]) => `${n.toLocaleString('en-US')} ${ext.toUpperCase()}`)
    .join(', ');
}

/** One line about a folder: how many files, in how many subfolders, in which formats. */
export function folderSentence(p: Preview): string {
  const where = p.subfolders > 0 ? ` in ${plural(p.subfolders, 'subfolder')}` : '';
  const kinds = formatBreakdown(p.formats);
  if (p.total_files === 0)
    return 'No EPUB, Word, Markdown, TXT or PDF files found here, including subfolders.';
  return `${plural(p.total_files, 'file')}${where}, subfolders included${kinds ? `: ${kinds}` : ''}.`;
}

/**
 * What importing a folder would do, shown under the folder before anything is imported. It reports the previews it
 * loads so the sheet can offer the choices that apply (prefer EPUB or TXT, author from the subfolder).
 */
export function FolderSummary({
  path,
  onLoaded,
}: {
  path: string;
  onLoaded: (path: string, preview: Preview | null) => void;
}) {
  const preview = useFolderPreview(path);
  const data = preview.data;
  useEffect(() => {
    onLoaded(path, data ?? null);
    return () => onLoaded(path, null);
  }, [path, data]);

  if (preview.isPending)
    return (
      <p className="lib-folderprev t-meta" role="status">
        Counting the files…
      </p>
    );
  if (preview.isError)
    return (
      <p className="lib-folderprev lib-folderprev--error" role="alert">
        Could not read this folder: {(preview.error as Error).message}
      </p>
    );
  const p = preview.data;
  return (
    <div className="lib-folderprev" data-testid="folder-preview">
      <p>{folderSentence(p)}</p>
      {p.same_book_pairs > 0 ? (
        <p>
          {plural(p.same_book_pairs, 'book')} look like the same book in two formats (the same name
          in the same folder).
        </p>
      ) : null}
      {p.already_imported > 0 ? (
        <p className="t-meta">
          {p.already_imported.toLocaleString('en-US')} are already in your library.
        </p>
      ) : null}
      {(p.mobi_count ?? 0) > 0 ? (
        <p role="note" data-testid="folder-mobi">
          {plural(p.mobi_count ?? 0, 'MOBI or Kindle file')} can’t be imported. Convert{' '}
          {(p.mobi_count ?? 0) === 1 ? 'it' : 'them'} to EPUB first, for example with Calibre.
        </p>
      ) : null}
      {p.unsupported_count - (p.mobi_count ?? 0) > 0 ? (
        <p className="t-meta">
          {plural(p.unsupported_count - (p.mobi_count ?? 0), 'other file')} will be skipped (not
          EPUB, Word, Markdown, TXT or PDF).
        </p>
      ) : null}
    </div>
  );
}

/** The import choices a set of folder previews calls for. Empty when nothing needs choosing. */
export function FolderChoices({
  previews,
  prefer,
  onPrefer,
  authorFromFolder,
  onAuthorFromFolder,
}: {
  previews: readonly Preview[];
  prefer: FormatPreference;
  onPrefer: (v: FormatPreference) => void;
  authorFromFolder: boolean;
  onAuthorFromFolder: (v: boolean) => void;
}) {
  const pairs = previews.reduce((n, p) => n + p.same_book_pairs, 0);
  const folders = new Set(previews.flatMap((p) => p.author_folders));
  if (pairs === 0 && folders.size === 0) return null;
  const count = (key: FormatPreference) => previews.reduce((n, p) => n + p.would_import[key], 0);
  return (
    <div className="lib-field lib-folderchoices" data-testid="folder-choices">
      {pairs > 0 ? (
        <>
          <span className="t-label">When a book is in both formats, import</span>
          <Segmented
            label="Which format to import"
            value={prefer}
            onValueChange={onPrefer}
            options={[
              { value: 'epub', label: `Prefer EPUB (${count('epub').toLocaleString('en-US')})` },
              { value: 'txt', label: `Prefer TXT (${count('txt').toLocaleString('en-US')})` },
              { value: 'both', label: `Both (${count('both').toLocaleString('en-US')})` },
            ]}
          />
          <p className="t-meta">
            EPUB files carry their own title and author. TXT files take their title from the file
            name.
          </p>
        </>
      ) : null}
      {folders.size > 0 ? (
        <label className="lib-check">
          <input
            type="checkbox"
            checked={authorFromFolder}
            onChange={(e) => onAuthorFromFolder(e.target.checked)}
          />
          Use the subfolder name as the author when a file has none
        </label>
      ) : null}
    </div>
  );
}
