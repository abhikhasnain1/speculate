// The import helpers of the mock engine (folder preview, same-book pairs, details from a CSV), written to behave like
// the real engine's scan_folder and catalog_csv so the screens and the contract suite see the same answers.
import type { CatalogMatch, FormatPreference } from '../api/types';

const SEP = /[\\/]/;
const base = (p: string) => p.split(SEP).pop() ?? p;
const folderOf = (p: string) => p.split(SEP).slice(0, -1).join('/');
const extOf = (p: string) => {
  const n = base(p);
  const dot = n.lastIndexOf('.');
  return dot > 0 ? n.slice(dot + 1).toLowerCase() : '';
};
const stemOf = (p: string) => {
  const n = base(p);
  const dot = n.lastIndexOf('.');
  return dot > 0 ? n.slice(0, dot) : n;
};
const sameBookKey = (p: string) =>
  `${folderOf(p).toLowerCase()}|${stemOf(p).toLowerCase().replace(/\s+/g, ' ')}`;

export interface FolderScan {
  keep: string[];
  leftOut: string[];
  pairs: number;
  formats: Record<string, number>;
  subfolders: number;
}

/** Which of a folder's files an import keeps for a preference, and how many books come in two formats. */
export function scanFiles(files: string[], folder: string, prefer: FormatPreference): FolderScan {
  const groups = new Map<string, string[]>();
  for (const f of files) {
    const k = sameBookKey(f);
    groups.set(k, [...(groups.get(k) ?? []), f]);
  }
  const rank =
    prefer === 'epub'
      ? ['epub', 'docx', 'md', 'markdown', 'txt', 'pdf']
      : prefer === 'txt'
        ? ['txt', 'md', 'markdown', 'docx', 'epub', 'pdf']
        : null;
  const keep: string[] = [];
  const leftOut: string[] = [];
  for (const f of files) {
    const group = groups.get(sameBookKey(f))!;
    const formats = new Set(group.map(extOf));
    if (rank && formats.size > 1) {
      const best = [...group].sort((a, b) => rank.indexOf(extOf(a)) - rank.indexOf(extOf(b)))[0]!;
      if (extOf(f) !== extOf(best)) {
        leftOut.push(f);
        continue;
      }
    }
    keep.push(f);
  }
  const formats: Record<string, number> = {};
  for (const f of files) formats[extOf(f)] = (formats[extOf(f)] ?? 0) + 1;
  const root = folder.replace(/[\\/]+$/, '');
  const pairs = [...groups.values()].filter((g) => new Set(g.map(extOf)).size > 1).length;
  const subfolders = new Set(files.map(folderOf).filter((d) => d !== root)).size;
  return { keep, leftOut, pairs, formats, subfolders };
}

/** Parses CSV text (quotes, doubled quotes, CRLF, a BOM). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const normPath = (s: string) =>
  s
    .replace(/\\/g, '/')
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();
const titleKeys = (t: string) =>
  new Set([norm(t), norm(t.replace(/^\s*\d{3,4}\s*[-–—.:]\s*/, ''))].filter(Boolean));
const PATH_COLUMNS = ['epub', 'txt', 'pdf', 'path', 'file', 'filename', 'file_path', 'file path'];
const NAME_COLUMNS = ['title', 'author', 'authors'];

export interface CatalogSource {
  id: string;
  path: string;
  format: string;
  title: string;
  authors: string[];
  metadata: Record<string, unknown>;
}
export interface CatalogPlan {
  rows: number;
  columns: string[];
  detail_columns: string[];
  matches: CatalogMatch[];
  unmatched: { row: number; title: string; author: string; reason: string }[];
  updates: { id: string; title: string; authors: string[]; metadata: Record<string, string> }[];
  changed: number;
}

export class CatalogError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 422,
  ) {
    super(message);
  }
}

export function planCatalog(
  csv: string,
  sources: CatalogSource[],
  flags: { set_names: boolean; overwrite: boolean },
): CatalogPlan {
  const table = parseCsv(csv);
  if (table.length === 0) throw new CatalogError('csv_empty', 'That CSV file is empty.');
  const columns = table[0]!.map((h) => h.trim().replace(/\s+/g, ' ')).filter(Boolean);
  const lower = new Map(columns.map((c) => [c.toLowerCase(), c]));
  if (lower.size !== columns.length)
    throw new CatalogError('csv_header', 'The first row of the CSV must name each column once.');
  const pathCols = PATH_COLUMNS.filter((c) => lower.has(c)).map((c) => lower.get(c)!);
  const titleCol = lower.get('title');
  const authorCol = lower.get('author') ?? lower.get('authors');
  const detail = columns.filter(
    (c) => !PATH_COLUMNS.includes(c.toLowerCase()) && !NAME_COLUMNS.includes(c.toLowerCase()),
  );
  if (pathCols.length === 0 && !titleCol)
    throw new CatalogError(
      'csv_no_key',
      'The CSV needs a title column or a file-path column (such as epub or txt) to match rows to sources.',
    );
  const matches: CatalogMatch[] = [];
  const unmatched: CatalogPlan['unmatched'] = [];
  table.slice(1).forEach((record, i) => {
    const row = Object.fromEntries(columns.map((c, j) => [c, (record[j] ?? '').trim()]));
    const found = new Map<string, CatalogSource>();
    let by: 'path' | 'title' = 'path';
    for (const col of pathCols) {
      const rel = normPath(row[col] ?? '');
      if (!rel) continue;
      for (const s of sources) {
        const p = normPath(s.path);
        if (p === rel || p.endsWith(`/${rel}`)) found.set(s.id, s);
      }
    }
    const title = titleCol ? (row[titleCol] ?? '') : '';
    const author = authorCol ? (row[authorCol] ?? '') : '';
    if (found.size === 0 && title) {
      by = 'title';
      const keys = titleKeys(title);
      const ak = norm(author);
      for (const s of sources) {
        const sk = new Set([...titleKeys(s.title), ...titleKeys(stemOf(s.path))]);
        const exact = [...keys].some((k) => sk.has(k));
        const near = [...keys].some(
          (k) => k.length >= 8 && [...sk].some((j) => j.startsWith(k) || k.startsWith(j)),
        );
        if (!exact && !near) continue;
        if (
          ak &&
          s.authors.length &&
          !s.authors.some((a) => norm(a).includes(ak) || ak.includes(norm(a)))
        )
          continue;
        found.set(s.id, s);
      }
    }
    const label = { row: i + 2, title, author };
    if (found.size === 0) {
      unmatched.push({
        ...label,
        reason: 'No source has this file path or this title and author.',
      });
      return;
    }
    matches.push({
      ...label,
      by,
      fields: Object.fromEntries(detail.filter((c) => row[c]).map((c) => [c, row[c]!])),
      sources: [...found.values()].map((s) => ({
        id: s.id,
        title: s.title,
        format: s.format,
        path: s.path,
      })),
    });
  });
  const plan = new Map<string, CatalogMatch>();
  for (const m of matches) for (const s of m.sources) plan.set(s.id, m);
  const byId = new Map(sources.map((s) => [s.id, s]));
  const updates: CatalogPlan['updates'] = [];
  let changed = 0;
  for (const [id, m] of plan) {
    const s = byId.get(id)!;
    const metadata: Record<string, string> = { ...(s.metadata as Record<string, string>) };
    for (const [k, v] of Object.entries(m.fields))
      if (flags.overwrite || !(k in metadata)) metadata[k] = v;
    let title = s.title;
    let authors = [...s.authors];
    if (flags.set_names) {
      if (m.title) title = m.title.slice(0, 200);
      if (m.author) authors = [m.author.slice(0, 500)];
    }
    if (
      JSON.stringify(metadata) !== JSON.stringify(s.metadata) ||
      title !== s.title ||
      JSON.stringify(authors) !== JSON.stringify(s.authors)
    )
      changed++;
    updates.push({ id, title, authors, metadata });
  }
  return {
    rows: table.length - 1,
    columns,
    detail_columns: detail,
    matches,
    unmatched,
    updates,
    changed,
  };
}
