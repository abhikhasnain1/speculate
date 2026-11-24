// Which dropped or typed paths Import can take: EPUB, Word, Markdown, plain text and PDF files, and whole folders. Shared by the
// shell (a drop on the window) and the Import sheet, so both agree on what is a folder and what is skipped.
import type { PathKind } from './platform';

export const IMPORT_EXTENSIONS = ['txt', 'epub', 'pdf', 'docx', 'md', 'markdown'] as const;
/** Kindle files: refused with a reason (the usual readers for them are GPL), never skipped silently. */
const MOBI = /\.(mobi|azw3?)$/i;
const SUPPORTED = new RegExp(`\\.(${IMPORT_EXTENSIONS.join('|')})$`, 'i');
const HAS_EXTENSION = /\.[A-Za-z0-9]{1,5}$/;

export interface ImportPath {
  path: string;
  folder: boolean;
}

export interface ClassifiedPaths {
  accepted: ImportPath[];
  /** Paths Import cannot take (a picture, a spreadsheet), for the notice. */
  skipped: string[];
}

const baseName = (p: string) => p.split(/[/\\]/).filter(Boolean).pop() ?? p;

/**
 * Sorts paths into importable files, folders and skipped ones. `kinds` is what the platform found on disk (same order
 * as `paths`). Without it (the browser, or a path the platform could not read) a path with no extension is taken to
 * be a folder, which is only a guess: a file can have no extension and a folder can have a dot in its name.
 */
export function classifyImportPaths(
  paths: readonly string[],
  kinds?: readonly (PathKind | undefined)[],
): ClassifiedPaths {
  const accepted: ImportPath[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();
  paths.forEach((path, i) => {
    if (seen.has(path)) return;
    seen.add(path);
    const kind = kinds?.[i];
    if (kind === 'folder') accepted.push({ path, folder: true });
    else if (SUPPORTED.test(path)) accepted.push({ path, folder: false });
    else if (kind === undefined || kind === 'missing') {
      if (!HAS_EXTENSION.test(baseName(path))) accepted.push({ path, folder: true });
      else skipped.push(path);
    } else skipped.push(path);
  });
  return { accepted, skipped };
}

/**
 * Classifies with the platform's help when it has any, and calls `done` with the result: at once when there is no
 * platform (so tests and the browser stay synchronous), after the lookup otherwise. A failed lookup falls back to
 * the guess.
 */
export function resolveImportPaths(
  paths: readonly string[],
  done: (r: ClassifiedPaths) => void,
): void {
  const platform = window.speculate;
  if (!platform?.pathKinds || paths.length === 0) {
    done(classifyImportPaths(paths));
    return;
  }
  platform.pathKinds([...paths]).then(
    (kinds) => done(classifyImportPaths(paths, kinds)),
    () => done(classifyImportPaths(paths)),
  );
}

/** "notes.png, scan.tiff and 3 more", for the notice that names what was left out. */
export function describeSkipped(skipped: readonly string[], max = 3): string {
  const names = skipped.slice(0, max).map(baseName);
  const more = skipped.length - names.length;
  return more > 0 ? `${names.join(', ')} and ${more} more` : names.join(', ');
}

export const IMPORT_TAKES = 'EPUB, Word (.docx), Markdown, TXT and PDF files and folders';
export const MOBI_ADVICE =
  'MOBI and Kindle files can’t be imported. Convert the book to EPUB first, for example with Calibre.';

/** Whether a path is a Kindle file (.mobi, .azw, .azw3). */
export const isMobiPath = (path: string): boolean => MOBI.test(path);

/** The toast for paths Import left out: names the Kindle ones plainly and says what Import does take. */
export function skippedNotice(
  skipped: readonly string[],
  nothingAccepted = false,
): { title: string; description: string } {
  const mobi = skipped.filter(isMobiPath);
  const lead = mobi.length > 0 ? `${MOBI_ADVICE} ` : '';
  return {
    title:
      mobi.length > 0
        ? 'MOBI files can’t be imported'
        : nothingAccepted
          ? 'Nothing to import'
          : 'Some files were left out',
    description: `${lead}Import takes ${IMPORT_TAKES}. Left out: ${describeSkipped(skipped)}.`,
  };
}
