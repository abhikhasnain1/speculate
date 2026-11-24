// The words and the small decisions of project export and import. Pure, so the dialogs stay thin and these are tested.
import { formatBytes, plural } from '../library/format';

export const ARCHIVE_EXTENSION = 'speculate';

export interface ArchiveCounts {
  sources: number;
  collections: number;
  databases: number;
  groups: number;
  texts: number;
  zines: number;
  images: number;
}
export interface ExportPlan {
  project_id: string;
  name: string;
  counts: ArchiveCounts;
  book_files: number;
  book_file_bytes: number;
  passages: number;
  /** A database in the project has a saved theme and its word list prepared: the option is available. */
  theme_words: boolean;
  theme_words_databases: number;
  theme_words_bytes: number;
  /** Why the option is not available (when it is not). */
  theme_words_reason?: string | null;
  warnings: string[];
  /** Project items that are in the Trash or gone, named: the dialog offers to remove each from the project. */
  stale_items?: { kind: string; id: string; name: string }[];
}
export interface ExportResult {
  path: string;
  size_bytes: number;
  counts: Record<string, number>;
  project_id: string;
  project_name: string;
  include_book_files: boolean;
  book_files: number;
  passages: number;
  warnings: string[];
  app_version: string;
  format_version: number;
}
export interface PreviewCount {
  add: number;
  reuse: number;
  rename: number;
  missing_file: number;
}
export interface PreviewItem {
  kind: string;
  name: string;
  action: string;
  new_name?: string | null;
  note?: string | null;
}
export type ModelStatus = 'ready' | 'ollama_down' | 'not_installed' | 'not_configured' | (string & {});
export interface PreviewModel {
  model: string;
  databases: string[];
  status: ModelStatus;
  message?: string | null;
}
export interface ArchivePreview {
  path: string;
  size_bytes: number;
  format_version: number;
  app_version?: string | null;
  created_at?: string | null;
  include_book_files: boolean;
  project: {
    name: string;
    description: string;
    final_name: string;
    renamed: boolean;
    already_imported: boolean;
  };
  counts: Record<string, PreviewCount>;
  items: PreviewItem[];
  tags: { add: string[]; existing: number };
  book_file_bytes: number;
  passages: number;
  /** How many databases arrive with their theme words prepared (absent in older archives). */
  theme_words?: number;
  theme_words_bytes?: number;
  models: PreviewModel[];
  warnings: string[];
}
export interface ImportResult {
  project_id: string;
  project_name: string;
  already_imported: boolean;
  created: Record<string, number>;
  reused: Record<string, number>;
  renamed: { kind: string; from: string; to: string }[];
  missing_book_files: number;
  /** Databases whose prepared theme words came with the archive. */
  theme_words?: number;
  warnings: string[];
  models: PreviewModel[];
}

/** The quiet reminder in the export dialog. One line. */
export const COPYRIGHT_REMINDER =
  'Only share books and texts you have the right to share.';

/** What leaving out the book files does, said honestly. */
export function leaveOutNote(includeBookFiles: boolean, bytes: number): string {
  return includeBookFiles
    ? `Adds the original book files${bytes > 0 ? ` (about ${formatBytes(bytes)})` : ''}, so the sources open on the other computer.`
    : 'The file will be smaller, but passage text still travels inside the databases, so what you embedded can be read in it. Sources show as missing there until their files are relinked.';
}

/** What the theme-words option says: what it adds, or why it is not there. */
export function themeWordsNote(include: boolean, plan: Pick<ExportPlan, 'theme_words' | 'theme_words_bytes' | 'theme_words_reason'>): string {
  if (!plan.theme_words) return plan.theme_words_reason || 'No theme word list is prepared in this project.';
  const size = plan.theme_words_bytes > 0 ? ` (about ${formatBytes(plan.theme_words_bytes)})` : '';
  return include
    ? `Adds the prepared word list${size}, so a saved theme opens at once on the other computer.`
    : 'The file will be smaller. On the other computer the word list is prepared again the first time a saved theme is opened, which takes minutes.';
}

/** "The file name for this project": lower-case words joined by hyphens, with the extension. */
export function exportFileName(projectName: string): string {
  const stem = projectName
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['‘’ʼ`]/g, '') // "What's" is "whats", not "what-s"
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${stem || 'project'}.${ARCHIVE_EXTENSION}`;
}

/** "3 sources · 2 databases (412 passages) · 1 text": only what the project has. */
export function planSummary(plan: Pick<ExportPlan, 'counts' | 'passages'>): string {
  const c = plan.counts;
  const parts = [
    c.sources ? plural(c.sources, 'source') : '',
    c.collections ? plural(c.collections, 'collection') : '',
    c.databases
      ? `${plural(c.databases, 'database')}${plan.passages ? ` (${plural(plan.passages, 'passage')})` : ''}`
      : '',
    c.groups ? plural(c.groups, 'paragraph group') : '',
    c.texts ? plural(c.texts, 'text') : '',
    c.zines ? plural(c.zines, 'zine') : '',
    c.images ? plural(c.images, 'image') : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Nothing yet: the project is empty.';
}

const KIND_NAMES: Record<string, [string, string]> = {
  source: ['Source', 'Sources'],
  collection: ['Collection', 'Collections'],
  database: ['Database', 'Databases'],
  group: ['Paragraph group', 'Paragraph groups'],
  text: ['Text', 'Texts'],
  zine: ['Zine', 'Zines'],
};
export const PREVIEW_KINDS = ['source', 'collection', 'database', 'group', 'text', 'zine'] as const;

export interface PreviewRow {
  kind: string;
  label: string;
  /** "2 new, 1 already in your library". */
  text: string;
  /** Extra things to know about the row, in words. */
  notes: string[];
}

/** One row per kind of thing the archive holds, in the order people think in. */
export function previewRows(p: Pick<ArchivePreview, 'counts' | 'theme_words'>): PreviewRow[] {
  const rows: PreviewRow[] = [];
  for (const kind of PREVIEW_KINDS) {
    const c = p.counts[kind];
    if (!c || c.add + c.reuse === 0) continue;
    const names = KIND_NAMES[kind]!;
    const parts: string[] = [];
    if (c.add) parts.push(`${c.add} new`);
    if (c.reuse) parts.push(`${c.reuse} already in your library`);
    const notes: string[] = [];
    if (c.rename)
      notes.push(`${plural(c.rename, 'name')} will get a number because you already have one with that name`);
    if (c.missing_file)
      notes.push(
        `${plural(c.missing_file, 'book file')} not in the archive, so ${c.missing_file === 1 ? 'it' : 'they'} will show as missing`,
      );
    rows.push({ kind, label: c.add + c.reuse === 1 ? names[0] : names[1], text: parts.join(', '), notes });
  }
  if ((p.theme_words ?? 0) > 0)
    rows.push({
      kind: 'theme_words',
      label: 'Theme words',
      text: p.theme_words === 1 ? 'prepared' : `prepared for ${p.theme_words} databases`,
      notes: ['saved themes open at once'],
    });
  return rows;
}

/** True when importing would write nothing: everything is in the library already. */
export function addsNothing(p: ArchivePreview): boolean {
  return p.project.already_imported;
}

export interface ModelNote {
  tone: 'info' | 'warning';
  text: string;
  /** The model is not usable here and the user can do something about it. */
  action: 'check-ollama' | 'install' | null;
}

/**
 * What to say about the embedding models. The map, regions, groups and compositions work at once; only new searches
 * need the model, so this is a note, never a reason to stop.
 */
export function modelNotes(models: readonly PreviewModel[]): ModelNote[] {
  const out: ModelNote[] = [];
  for (const m of models) {
    if (m.status === 'ready') continue;
    if (m.status === 'ollama_down')
      out.push({
        tone: 'warning',
        text: `${m.databases.length === 1 ? m.databases[0] : plural(m.databases.length, 'database')} ${m.databases.length === 1 ? 'was' : 'were'} embedded with ${m.model}. You can open the map, regions, groups and compositions now. New searches need Ollama.`,
        action: 'check-ollama',
      });
    else if (m.status === 'not_installed')
      out.push({
        tone: 'warning',
        text: `${m.model} is not installed in Ollama. You can open the map, regions, groups and compositions now. New searches in ${plural(m.databases.length, 'database')} need that model.`,
        action: 'install',
      });
    else
      out.push({
        tone: 'info',
        text: m.message ?? `This version of Speculate does not include ${m.model}.`,
        action: null,
      });
  }
  return out;
}

/** The toast after an import: what was added, in one sentence. */
export function importSummary(r: ImportResult): { title: string; description: string } {
  if (r.already_imported)
    return {
      title: `“${r.project_name}” was already in your library`,
      description: 'Nothing was added.',
    };
  const kinds: [string, string, string][] = [
    ['sources', 'source', 'sources'],
    ['texts', 'text', 'texts'],
    ['databases', 'database', 'databases'],
    ['groups', 'group', 'groups'],
    ['zines', 'zine', 'zines'],
    ['collections', 'collection', 'collections'],
  ];
  const added = kinds
    .filter(([k]) => (r.created[k] ?? 0) > 0)
    .map(([k, one, many]) => plural(r.created[k]!, one, many));
  const reused = Object.values(r.reused).reduce((a, b) => a + b, 0);
  const bits = [
    added.length ? `Added ${added.join(', ')}.` : 'Added the project.',
    reused ? `${plural(reused, 'item')} you already had were reused.` : '',
    r.renamed.length
      ? `Renamed: ${r.renamed.map((x) => `“${x.to}”`).join(', ')}.`
      : '',
    r.missing_book_files
      ? `${plural(r.missing_book_files, 'book file')} to relink in Sources.`
      : '',
  ].filter(Boolean);
  return { title: `Imported “${r.project_name}”`, description: bits.join(' ') };
}

/** Where the imported project is shown: the Projects screen, with it selected. */
export function projectRoute(projectId: string): string {
  return `/projects?focus=${encodeURIComponent(projectId)}`;
}

export function previewHeadline(p: ArchivePreview): string {
  const bits = [
    p.app_version ? `Saved by Speculate ${p.app_version}` : 'Saved by Speculate',
    p.created_at ? new Date(p.created_at).toLocaleDateString('en-US', { dateStyle: 'medium' }) : '',
    formatBytes(p.size_bytes),
  ].filter(Boolean);
  return bits.join(' · ');
}
