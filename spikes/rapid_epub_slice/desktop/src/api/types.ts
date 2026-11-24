// Hand-written /v2 types, from docs/domain-spec.md, engine/wisp_slice/v2/README.md and the shapes
// the mock and the real engine both return (see tests/contract). When `npm run api:types` produces
// src/api/generated/schema.ts, replace these definitions with aliases of `components['schemas'][...]` one by one;
// every consumer imports from this file only, so nothing else changes.

import type { components } from './generated/schema';

export type Iso = string;
export type Metadata = Record<string, unknown>;

// ---------------------------------------------------------------------------------------------------------------
// Errors

/** The normalised error every failed call produces: matches SpResult (code, message, details, status). */
export interface ApiErrorInfo {
  code: string;
  message: string;
  details: unknown;
  /** HTTP status; 0 when the engine could not be reached. */
  status: number;
}

// ---------------------------------------------------------------------------------------------------------------
// Models

export interface ModelInfo {
  name: string;
  dimension: number;
  digest: string | null;
  available: boolean;
  /** The model has a clustering instruction, so a database can also be built with the second (clustering) vectors. */
  clustering?: boolean;
  error?: { code: string; message: string };
}
export interface ModelHealth {
  ok: boolean;
  endpoint: string;
  message: string;
}
export interface ModelsOut {
  models: ModelInfo[];
  healthy: boolean;
  health: ModelHealth;
}

// ---------------------------------------------------------------------------------------------------------------
// Sources

export type SourceFormat = 'txt' | 'epub' | 'pdf' | 'md' | 'docx' | (string & {});
export type SourceStatus = 'ok' | 'missing' | 'changed';

export interface Source {
  id: string;
  path: string;
  format: SourceFormat;
  sha256: string;
  size_bytes: number;
  title: string;
  authors: string[];
  tags: string[];
  metadata: Metadata;
  status: SourceStatus;
  imported_at: Iso;
  deleted_at: Iso | null;
  collections: { id: string; name: string }[];
  databases: { id: string; title: string }[];
  /** Only on import responses. */
  already_imported?: boolean;
  /** The source leaves out text of its own choosing (see the passage preview). */
  has_exclusions?: boolean;
}
export interface SourcePatch {
  title?: string;
  authors?: string[];
  tags?: string[];
  metadata?: Metadata;
}
export interface SourcesOut {
  sources: Source[];
}
export interface SourceOut {
  source: Source;
}
export interface ImportError {
  path: string;
  code: string;
  message: string;
  context?: unknown;
}
export interface ImportSourcesOut {
  sources: Source[];
  errors: ImportError[];
}
export interface ImportFolderOut extends ImportSourcesOut {
  collection: Collection;
  unsupported: string[];
  /** Files left out because the other format of the same book was preferred. */
  left_out?: string[];
  /** Kindle files (.mobi, .azw, .azw3) that were refused. */
  mobi?: string[];
}
/** Which copy of a book that comes in two formats a folder import keeps. */
export type FormatPreference = 'both' | 'epub' | 'txt';
export interface ImportFolderOptions {
  name?: string;
  prefer?: FormatPreference;
  /** Use the subfolder's name as the author of an imported file that has none. */
  author_from_folder?: boolean;
}
/** What importing a folder would do, before anything is imported. */
export interface FolderPreview {
  path: string;
  name: string;
  total_files: number;
  formats: Record<string, number>;
  subfolders: number;
  /** Books that sit in one folder under one name in more than one format. */
  same_book_pairs: number;
  unsupported: string[];
  unsupported_count: number;
  already_imported: number;
  /** How many files each preference would import. */
  would_import: Record<FormatPreference, number>;
  author_folders: string[];
  /** Kindle files (.mobi, .azw, .azw3): not imported, with advice to convert them to EPUB. */
  mobi?: string[];
  mobi_count?: number;
}
export interface TextsFolderOut {
  preview: boolean;
  found: number;
  would_add: { path: string; title: string | null; authors: string[] }[];
  texts: TextRow[];
  already_imported: string[];
  skipped: { path: string; reason: string }[];
  errors: ImportError[];
}
export interface CatalogMatch {
  row: number;
  title: string;
  author: string;
  by: 'path' | 'title';
  fields: Record<string, string>;
  sources: { id: string; title: string; format: string; path: string }[];
}
export interface CatalogOut {
  applied: boolean;
  rows: number;
  columns: string[];
  detail_columns: string[];
  matched_rows: number;
  matches: CatalogMatch[];
  unmatched: { row: number; title: string; author: string; reason: string }[];
  matched_sources: number;
  sources_changed: number;
  updated_sources: number;
}
export interface CatalogOptions {
  apply?: boolean;
  set_names?: boolean;
  overwrite?: boolean;
}
export interface EstimateOut {
  sources: { id: string; words: number; passages: number; skipped: number; error?: unknown }[];
  words: number;
  passages: number;
  skipped: number;
  /** Paragraph passages are counted exactly; sentence windows are a close estimate. */
  exact: boolean;
  /** 2 when the clustering vectors are made too: embedding takes about twice as long. */
  embedding_passes?: number;
  /** Disk the vectors will take (passages x dimensions x 4 bytes x passes), when the model is known. */
  vector_bytes?: number | null;
  hide_names?: boolean;
}
export interface CleanupDecision {
  scope: 'section' | 'passage';
  code: string;
  reason: string;
  section: string | null;
  ordinal: number | null;
  char_start: number | null;
  char_end: number | null;
  words: number;
  excerpt: string;
}
export interface CleanupOut {
  source_id: string;
  min_passage_words: number;
  passages: number;
  kept_passages: number;
  skipped_count: number;
  counts: Record<string, number>;
  skipped: CleanupDecision[];
  has_more: boolean;
}

// ---------------------------------------------------------------------------------------------------------------
// Passage preview: what a source leaves out, saved with the source (never with one database)

/** A stretch of the source's text, with a fingerprint so it can be found again if the file changes. */
export interface TextAnchor {
  start: number;
  end: number;
  hash?: string;
  probe?: string;
}
export interface SectionChoice extends TextAnchor {
  /** true: ticked back on although the cleanup step suggested leaving it out; false: ticked off. */
  include: boolean;
}
export interface Exclusions {
  version?: number;
  /** "The story starts here": everything before this anchor's start is left out. */
  start: TextAnchor | null;
  /** "The story ends here": everything after this anchor's end is left out. */
  end: TextAnchor | null;
  sections: SectionChoice[];
  passages: SectionChoice[];
}
export interface PassageCause {
  kind: 'start' | 'end' | 'section' | 'passage' | 'suggestion';
  reason: string;
  start: number;
  end: number;
  code: string | null;
  scope: 'section' | 'passage' | null;
  label: string | null;
}
export interface PassageCard {
  kind: 'passage';
  n: number;
  start: number;
  end: number;
  words: number;
  text: string;
  section: number;
  flags: ('short' | 'odd' | 'split')[];
  notes: string[];
  split: boolean;
}
/** A stretch of text between cards that is left out, and why. */
export interface PassageGap {
  kind: 'gap';
  start: number;
  end: number;
  words: number;
  excerpt: string;
  causes: PassageCause[];
}
export type PassageItem = PassageCard | PassageGap;
export interface PassageSection {
  index: number;
  label: string;
  kind: 'chapter' | 'page' | 'heading' | 'section';
  start: number;
  end: number;
  words: number;
  paragraphs: number;
  passages: number;
  state: 'in' | 'partly' | 'out';
  suggested: { code: string; reason: string } | null;
  put_back: boolean;
}
export interface PassageMarker {
  offset: number;
  excerpt: string;
}
export interface PassagePreview {
  source_id: string;
  title: string;
  format: string;
  chunking: Chunking;
  total_words: number;
  passage_count: number;
  passage_words: number;
  left_out_words: number;
  flagged: number;
  items: PassageItem[];
  truncated: boolean;
  outline: PassageSection[];
  markers: { start: PassageMarker | null; end: PassageMarker | null };
  /** The checked exclusions the preview applied, ready to be saved as they are. */
  exclusions: Exclusions;
  stale: { kind: string; start: number; end: number; probe: string }[];
  changed: boolean;
  text_length: number;
}
export interface SaveExclusionsOut {
  source_id: string;
  exclusions: Exclusions;
  stale: PassagePreview['stale'];
  has_exclusions: boolean;
  /** Databases whose passages of this source no longer match what it now leaves out. */
  databases: { id: string; title: string }[];
}
export interface PassageChange {
  source_id: string;
  title: string;
  kept: number;
  added: number;
  removed: number;
  blocked_by_groups: string[];
  error?: { code: string; message: string } | null;
}
export interface PassageChangesOut {
  db_id: string;
  up_to_date: boolean;
  sources: PassageChange[];
}
export interface SourceTextOut {
  source_id: string;
  text: string;
  offset: number;
  next_offset: number | null;
  total: number;
}

// ---------------------------------------------------------------------------------------------------------------
// Collections

export interface Collection {
  id: string;
  name: string;
  description: string;
  tags: string[];
  created_at: Iso;
  deleted_at: Iso | null;
  member_count: number;
  sources: Source[];
}
export interface CollectionPatch {
  name?: string;
  description?: string;
  tags?: string[];
}
export interface CollectionsOut {
  collections: Collection[];
}
export interface CollectionOut {
  collection: Collection;
}

// ---------------------------------------------------------------------------------------------------------------
// Databases and jobs

export type Chunking = { mode: 'paragraph' } | { mode: 'sentences'; size: number };
export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
export type JobKind = 'create' | 'add' | 'embed_changes' | 'layout' | (string & {});
export const TERMINAL_JOB_STATUSES: readonly JobStatus[] = [
  'completed',
  'failed',
  'cancelled',
  'interrupted',
];

export interface JobProgress {
  stage: string;
  completed: number;
  total: number;
  /** Project export and import jobs name what they work on (the project's name). */
  subject?: string;
  /** A rebuild job (new build options) says which options it is applying, so Retry can run it again. */
  rebuild?: BuildOptions;
}
export interface JobError {
  code: string;
  message: string;
}
interface JobBase {
  id: string;
  kind: JobKind;
  status: JobStatus;
  progress: JobProgress;
  error: JobError | null;
  created_at: Iso;
  started_at: Iso | null;
  finished_at: Iso | null;
  updated_at: Iso;
}
export interface EmbeddingJob extends JobBase {
  db_id: string;
}
export type Job = EmbeddingJob;
export interface JobOut {
  job: Job;
}

/**
 * What a database was built with. `hide_names`: names of people and places were replaced by neutral words in the text
 * the model read (passages are shown as written). `clustering`: every passage was also embedded under the model's
 * clustering instruction, a second set of vectors used only to arrange the map and its regions.
 */
export interface BuildOptions {
  hide_names: boolean;
  clustering: boolean;
}

export interface Database {
  id: string;
  title: string;
  description: string;
  tags: string[];
  kind: 'sources' | 'collection';
  collection_id: string | null;
  model: string;
  model_digest: string;
  chunking: Chunking;
  dimension: number;
  pinned: boolean;
  sort_order: number;
  created_at: Iso;
  deleted_at: Iso | null;
  member_count: number;
  chunk_count: number;
  out_of_date: boolean;
  pending_members: number;
  removed_members: number;
  latest_job: EmbeddingJob | null;
  /** Sources whose saved exclusions changed since this database's passages were made. */
  passages_out_of_date?: number;
  /** How the database was built. Absent only from older engines: read it with `buildOptions`. */
  options?: BuildOptions;
  source_titles: string[];
  collection_name: string | null;
}
export interface DatabasePatch {
  title?: string;
  description?: string;
  tags?: string[];
  pinned?: boolean;
  sort_order?: number;
}
/** Either `source_ids` or `collection_id`, never both. */
export interface CreateDatabaseIn {
  title: string;
  description?: string;
  tags?: string[];
  model: string;
  chunking: Chunking;
  source_ids?: string[];
  collection_id?: string;
  /** Left out unless one is chosen: neither is ever the default. */
  options?: BuildOptions;
}
export interface DatabasesOut {
  databases: Database[];
}
export interface DatabaseOut {
  database: Database;
}
export interface DatabaseJobOut {
  database: Database;
  job: EmbeddingJob;
}

export interface Chunk {
  id: string;
  db_id: string;
  source_id: string;
  seq: number;
  global_seq: number;
  text: string;
  char_start: number;
  char_end: number;
  page_start: number | null;
  page_end: number | null;
  section_label: string | null;
}
export interface ChunkFull extends Chunk {
  source_snapshot: { title: string; authors: string[]; tags: string[]; metadata: Metadata };
  vector_batch: string;
  vector_row: number;
  neighbours: {
    previous_id: string | null;
    next_id: string | null;
    global_previous_id: string | null;
    global_next_id: string | null;
  };
}
export interface ChunkPage {
  db_id: string;
  total: number;
  offset: number;
  limit: number;
  chunks: Chunk[];
}
export interface ChunkOut {
  chunk: ChunkFull;
}

export interface MapPoint {
  chunk_id: string;
  x: number;
  y: number;
  z: number;
  source_id: string;
  seq: number;
}
export interface MapOut {
  db_id: string;
  chunk_count: number;
  model: string;
  cached: boolean;
  points: MapPoint[];
  /** Index pairs into `points`. */
  edges?: [number, number][];
  k?: number;
  /** What `points` holds: "umap" (similar together) or "pca" (broad spread). Older engines leave it out (PCA). */
  layout?: 'umap' | 'pca';
  /** The similarity layout: ready, being computed, failed, or not available (too few passages, or cancelled). */
  layout_status?: 'ready' | 'computing' | 'failed' | 'unavailable';
  /** The running layout job while `layout_status` is "computing". */
  layout_job_id?: string | null;
  /** "theme": each source's own mean was set aside before the layout (Group by theme). Absent or "source": as stored. */
  grouping?: MapGrouping;
}
// ---------------------------------------------------------------------------------------------------------------
// Observe: regions of the 2D layout (the Overview) and their labels
export interface RegionContour {
  /** The region (an id in `regions`) this outline belongs to. */
  region: number;
  /** 0 is the region's edge; higher values lie nearer its density peak. */
  density: number;
  closed: boolean;
  /** [x, y] in the 2D layout's coordinates (the same as `RegionsOut.points2d`). */
  points: [number, number][];
}
export interface RegionLevel {
  level: RegionLevelName;
  threshold: number;
  sigma: number;
  contours: RegionContour[];
}
export interface RegionItem {
  /** Unique across both levels. */
  id: number;
  level: RegionLevelName;
  /** A fine region's coarse region. */
  parent: number | null;
  size: number;
  share: number;
  /** "machines · bodies · repair"; empty when no word stands out. */
  label: string;
  words: string[];
  center2: [number, number];
  center3: [number, number, number];
  peak: [number, number];
  /** The region's central passage: the member with the highest PageRank on the neighbour graph. */
  example: { chunk_id: string; source_id: string; text: string; pagerank?: number };
  sources: { source_id: string; title: string; count: number }[];
}
export interface RegionsOut {
  db_id: string;
  chunk_count: number;
  /** The arrangement these regions belong to: region ids are not the same in both. */
  grouping?: MapGrouping;
  /** Until "ready" the arrays are empty (a layout still computing, failed or cancelled, or too few passages). */
  status: 'ready' | 'computing' | 'failed' | 'unavailable';
  job_id?: string | null;
  grid?: { size: number; x0: number; y0: number; cell: number } | null;
  levels: RegionLevel[];
  regions: RegionItem[];
  /** Per passage in map order: the fine region id, or -1. */
  point_region: number[];
  point_region_coarse: number[];
  /** The 2D layout, flat x, y per passage in map order. */
  points2d: number[];
}

/** "source" (the default) lays out the stored vectors; "theme" first sets each source's own mean aside (Group by theme). */
export type MapGrouping = 'source' | 'theme';

/** Which layout to ask the map for: auto and umap give the similarity layout once it is ready, pca forces the spread. */
export type MapLayoutRequest = 'auto' | 'umap' | 'pca';

// ---------------------------------------------------------------------------------------------------------------
// Observe: queries, comparison, paragraph groups

export interface ArithmeticTerm {
  text: string;
  weight?: number;
}
export type QuerySpec =
  | { kind: 'text'; text: string }
  | { kind: 'arithmetic'; terms: ArithmeticTerm[] }
  | { kind: 'axis'; negative: string; positive: string; anchor?: string | null }
  /** A passage must match every term: the score is its lowest per-term similarity. 2-4 terms. */
  | { kind: 'both'; terms: string[] }
  /** "Like these, not those": passage ids (chunk_id) of this database, 1-20 liked and up to 20 unliked. */
  | { kind: 'examples'; like: string[]; unlike?: string[] }
  /** What sets the target sources apart from `against` (default: the rest of the database). Source ids. */
  | { kind: 'contrast'; target: string[]; against?: string[] }
  /** Passages least like what surrounds them (neighbours) or like their source as a whole (book). */
  | { kind: 'surprise'; scope: SurpriseScope; near?: string | null }
  /** The passages of one Overview region (ids from `RegionsOut`), most central first. `label` names it in the display. */
  | {
      kind: 'region';
      level: RegionLevelName;
      region: number;
      label?: string;
      /** The arrangement the region id belongs to; absent means the default. */
      grouping?: MapGrouping;
    }
  /**
   * Passages whose nearest neighbours split between two regions, best bridge first. `between` (two region ids at
   * `level`, default fine) keeps the passages that bridge exactly those two; `labels` name them in the display.
   */
  | {
      kind: 'bridge';
      level?: RegionLevelName;
      between?: [number, number];
      labels?: [string, string];
      grouping?: MapGrouping;
    };
export type SurpriseScope = 'neighbours' | 'book';
export type RegionLevelName = 'coarse' | 'fine';
export type QueryKind = QuerySpec['kind'];

export interface Hit {
  rank: number;
  score: number;
  chunk_id: string;
  source_id: string;
  source_title: string;
  authors: string[];
  page_start: number | null;
  page_end: number | null;
  seq: number;
  global_seq: number;
  position: number;
  /** The chapter or section the passage sits in, when the source has them. */
  section_label?: string | null;
  text: string;
  /** Axis queries only. */
  axis_value?: number;
  anchor_similarity?: number | null;
  /** `both` queries only: similarity to each term, in the order of the spec's terms. */
  term_scores?: number[];
  /** Bridges only: the two regions the passage's neighbours split between, and their shares of the neighbours. */
  bridge?: { regions: [number, number]; shares: [number, number] };
}
export interface QueryRun {
  query_id: string;
  db_id: string;
  display: string;
  query: QuerySpec;
  model: string;
  top_n: number;
  per_source: boolean;
  /** True when the results were re-ranked for variety (MMR); ranks are then the MMR order. */
  diversify: boolean;
  results: Hit[];
  /** Score range of every chunk (percentiles ignore outliers): the 2D chart scales itself with these. */
  score_min: number;
  score_max: number;
  score_p05: number;
  score_p95: number;
  /** Per source: how many chunks it has and how many the query retrieved. */
  sources: QuerySourceStat[];
  axis?: { negative: string; positive: string; anchor: string | null };
  /** One float per chunk in map order (the axis value for axis queries). */
  all_scores?: number[];
  /** Present when the query was filtered (`only_sources` or `must_contain`). */
  filters?: QueryFilters;
}
export interface QuerySourceStat {
  source_id: string;
  source_title: string;
  chunk_count: number;
  result_count: number;
  has_results: boolean;
  /** Where each chapter or section starts (position 0..1), for the 2D chart's tick marks. */
  sections?: { label: string; position: number }[];
}
/**
 * What POST /databases/{id}/keywords scores: one selection. A region (`region`), or the filters (`only_sources` and
 * `must_contain`, which may also narrow a region), or a saved group, or passages. Everything else is "the rest".
 */
export interface KeywordsIn {
  region?: { level: RegionLevelName; region: number; grouping?: MapGrouping };
  only_sources?: string[];
  must_contain?: MustContain;
  group_id?: string;
  chunk_ids?: string[];
  /** 1 to 100, default 30. */
  limit?: number;
  min_count?: number;
}
export interface KeywordItem {
  /** The most common form: "machine" counts "machines" too. */
  word: string;
  /** Occurrences in the selection, and in the rest of the database. */
  count: number;
  rest_count: number;
  /** Passages of the selection that use it. */
  passages: number;
  /** Weighted log-odds z-score: higher is more distinctive. */
  score: number;
}
export interface KeywordsOut {
  db_id: string;
  method: string;
  selection: { kind: 'region' | 'filters' | 'group' | 'chunks'; passages: number; words: number };
  rest: { passages: number; words: number };
  words: KeywordItem[];
}
export interface QueryIn {
  query: QuerySpec;
  top_n: number;
  per_source: boolean;
  /** Re-rank the top candidates so near-duplicates sit lower (any query kind). Default false. */
  diversify?: boolean;
  include_all_scores?: boolean;
  /** Only passages from these sources (applied before top N). An empty list matches nothing. */
  only_sources?: string[];
  /** Only passages that contain this word or phrase (applied before top N). */
  must_contain?: MustContain;
}

/** `word`: every word of the text appears as a whole word, in any order. `phrase`: the words appear one after the other. */
export type MustContainMode = 'word' | 'phrase';
export interface MustContain {
  text: string;
  mode: MustContainMode;
}
/** What the engine says about the filters it applied. */
export interface QueryFilters {
  only_sources: string[] | null;
  must_contain: MustContain | null;
  /** How many passages passed the filters (before top N). */
  matching_passages: number | null;
  /** The lowercase words of `must_contain`, for marking them in result cards. */
  must_contain_words?: string[];
}

// ---------------------------------------------------------------------------------------------------------------
// Observe: facets (the Filters panel)

export type FacetKind = 'categorical' | 'numeric' | 'year';
export type FacetRole = 'value' | 'other' | 'missing';
export interface FacetValue {
  /** What a filter stores: the value, a decade ("1970"), a bin start, or `__other__` / `__missing__`. */
  value: string;
  label: string;
  role: FacetRole;
  sources: number;
  passages: number;
  source_ids: string[];
}
export interface FacetField {
  /** `authors`, `tags` or `meta:<key>`. */
  key: string;
  label: string;
  kind: FacetKind;
  /** A source can carry several values (authors, tags). */
  multi: boolean;
  /** How many sources have a value for this field. */
  set_count: number;
  values: FacetValue[];
}
export interface FacetSource {
  id: string;
  title: string;
  authors: string[];
  tags: string[];
  metadata: Record<string, string>;
  chunk_count: number;
}
export interface Facets {
  db_id: string;
  source_count: number;
  passage_count: number;
  sources: FacetSource[];
  fields: FacetField[];
}

export type CompareCellIn =
  | { group_id: string }
  | {
      db_id: string;
      query: QuerySpec;
      top_n?: number;
      per_source?: boolean;
      diversify?: boolean;
      only_sources?: string[];
      must_contain?: MustContain;
    };
export interface CompareCell {
  index: number;
  group_id: string | null;
  db_id: string;
  display: string;
  model: string;
  top_n: number;
  results: Hit[];
  query_id?: string;
}
export interface OverlapEntry {
  shared: string[];
  count: number;
  jaccard: number;
}
export interface CompareOut {
  cells: CompareCell[];
  overlap: { size: number; matrix: OverlapEntry[][] };
}

export interface GroupMember extends Hit {
  excluded: boolean;
}
export interface Group {
  id: string;
  name: string;
  description: string;
  db_id: string;
  query: QuerySpec;
  query_text: string;
  model: string;
  top_n: number;
  per_source: boolean;
  created_at: Iso;
  deleted_at: Iso | null;
  member_count: number;
  excluded_count: number;
  /** Detail responses only. */
  members?: GroupMember[];
}
export interface CreateGroupIn {
  name: string;
  description?: string;
  db_id: string;
  query: QuerySpec;
  top_n?: number;
  per_source?: boolean;
  /** Applies when the group's members are chosen; not stored on the group. */
  diversify?: boolean;
  excluded_chunk_ids?: string[];
  only_sources?: string[];
  must_contain?: MustContain;
}
export interface GroupPatch {
  name?: string;
  description?: string;
}
export interface GroupsOut {
  groups: Group[];
}
export interface GroupOut {
  group: Group;
}
// ---------------------------------------------------------------------------------------------------------------
// Saved labels (3B): a direction learned from examples and counter-examples, kept per database.

/** What a label was started from: a book tag or a source field value, standing for every passage of those books. */
export interface LabelSeed {
  field: string;
  field_label?: string | null;
  value: string;
  label?: string | null;
  others_as_counter: boolean;
  like_source_count: number;
  unlike_source_count: number;
}
/** What the engine takes for a seed (the sources are found from the database's own facets). */
export interface LabelSeedIn {
  field: string;
  value: string;
  others_as_counter?: boolean;
}
export interface SavedLabel {
  id: string;
  db_id: string;
  name: string;
  description: string;
  like_count: number;
  unlike_count: number;
  seed: LabelSeed | null;
  created_at: Iso;
  updated_at: Iso;
  /** Passage ids; detail responses only. */
  like?: string[];
  unlike?: string[];
}
export interface CreateLabelIn {
  name: string;
  description?: string;
  like?: string[];
  unlike?: string[];
  seed?: LabelSeedIn | null;
}
export interface LabelPatch {
  name?: string;
  description?: string;
  like?: string[];
  unlike?: string[];
  seed?: LabelSeedIn | null;
}
export interface LabelOut {
  label: SavedLabel;
}
export interface LabelsOut {
  labels: SavedLabel[];
}
/** few: under five examples; some: five to 24; many: 25 or more; book: started from a book tag. */
export type LabelConfidenceLevel = 'few' | 'some' | 'many' | 'book';
export interface LabelPassage {
  chunk_id: string;
  source_id: string;
  source_title: string;
  text: string;
  score: number;
  percentile: number;
}
export interface LabelScoresOut {
  label_id: string;
  db_id: string;
  model: string;
  passage_count: number;
  scored_count: number;
  counts: {
    like: number;
    unlike: number;
    seed_like_passages: number;
    seed_unlike_passages: number;
    gone: number;
    licence: number;
    used_like: number;
    used_unlike: number;
  };
  confidence: { level: LabelConfidenceLevel; notes: string[] };
  /** One per point of the database's map, in the map's order: 0 to 100, or null for a passage that is not scored. */
  percentile: (number | null)[];
  top: LabelPassage[];
  bottom: LabelPassage[];
}

export interface LexiconOccurrence {
  chunk_id: string;
  char_start: number;
  char_end: number;
  rank: number | null;
  score: number | null;
}
export interface LexiconForm {
  form: string;
  lemma: string;
  occurrences: LexiconOccurrence[];
}
export interface LexiconOut {
  group_id: string;
  /** Part of speech -> forms. */
  lexicon: Record<string, LexiconForm[]>;
}

// ---------------------------------------------------------------------------------------------------------------
// Texts and variants (Compose)

export interface TextRow {
  id: string;
  title: string;
  authors: string[];
  tags: string[];
  metadata: Metadata;
  sha256: string;
  page_breaks: number[];
  origin_path: string | null;
  created_at: Iso;
  deleted_at: Iso | null;
  length: number;
  variant_count?: number;
}
export interface Text extends TextRow {
  original_text: string;
}
export interface Page {
  index: number;
  char_start: number;
  char_end: number;
}
export interface VariantSummary {
  id: string;
  text_id: string;
  parent_variant_id: string | null;
  name: string;
  group_id: string | null;
  revision: number;
  mark_theme: MarkTheme;
  passage_theme: PassageTheme;
  created_at: Iso;
  updated_at: Iso;
  deleted_at: Iso | null;
  change_count: number;
  group_name: string | null;
}
export interface TextDetail extends Text {
  variants: VariantSummary[];
  pages: Page[];
}
/** The theme ids the engine accepts, taken from its OpenAPI schema. */
export type MarkTheme = NonNullable<components['schemas']['PatchVariantIn']['mark_theme']>;
export type PassageTheme = NonNullable<components['schemas']['PatchVariantIn']['passage_theme']>;

export interface Mark {
  start: number;
  end: number;
  original: string;
  current: string;
  pos: string;
  index: number;
  change_id: string;
  kind: ChangeKind;
  group_id: string;
  /**
   * The passage the word came from. Null for a form that is not in the passages (an inflection of a source word made
   * by the language tools): the word is marked "not in your sources".
   */
  chunk_id: string | null;
  chunk_char_start: number | null;
  chunk_char_end: number | null;
  rank: number | null;
  score: number | null;
}
export interface Token {
  occurrence_id: number;
  char_start: number;
  char_end: number;
  text: string;
  pos: string | null;
  is_word: boolean;
  /** True when the creator overrode the part of speech. */
  pos_override?: boolean | null;
  /** The automatic tag when overridden. */
  auto_pos?: string | null;
  /** The word's lemma (lower case), for the hover that lights every form of a word. Absent after a swap. */
  lemma?: string;
}
export interface Variant extends VariantSummary {
  current_text: string;
  page_breaks: number[];
  pages: Page[];
  marks: Mark[];
  can_undo: boolean;
  /** A change was undone and nothing new has been done since: Redo puts it back. */
  can_redo?: boolean;
  /** Block and run formatting (the engine's format layer). */
  format: VariantFormat;
  pos_overrides: PosOverride[];
  /** GET /v2/variants/:id only. */
  tokens?: Token[];
}
export interface VariantFormat {
  block: Record<string, unknown>;
  runs: Record<string, unknown>[];
}
export type PosOverride = Record<string, unknown>;
export type ChangeKind =
  | 'manual'
  | 'page_break'
  | 'undo'
  | 'redo'
  | 'swap'
  | 'cycle'
  | 'revert'
  | 'format'
  | 'revert_all'
  | 'pos_override';
export interface Change {
  id: string;
  variant_id: string;
  revision: number;
  kind: ChangeKind;
  char_start: number | null;
  char_end: number | null;
  before: string;
  after: string;
  pos: string | null;
  group_id: string | null;
  chunk_id: string | null;
  chunk_char_start: number | null;
  chunk_char_end: number | null;
  rank: number | null;
  score: number | null;
  undoes: string | null;
  created_at: Iso;
  /** Change list only. */
  undone?: boolean;
}
export interface CreateTextIn {
  title?: string;
  authors?: string[];
  text?: string;
  path?: string;
  detect_pages?: boolean;
}
export interface TextPatch {
  title?: string;
  authors?: string[];
  tags?: string[];
  metadata?: Metadata;
  page_breaks?: number[];
}
export interface CreateVariantIn {
  name?: string;
  group_id?: string | null;
  parent_variant_id?: string | null;
}
export interface VariantPatch {
  name?: string;
  mark_theme?: MarkTheme;
  passage_theme?: PassageTheme;
}
export interface EditVariantIn {
  expected_revision: number;
  char_start: number;
  char_end: number;
  replacement: string;
}
export interface CycleVariantIn {
  expected_revision: number;
  char_start: number;
  char_end: number;
  group_id: string;
  direction: 'next' | 'prev';
  /** Offer candidates in the tense and number of the word they replace (opt-in). */
  keep_form?: boolean;
  /** Lean the candidates toward a theme (opt-in, R11 3C). Absent: the click is exactly what it was. */
  steer?: SteerIn;
}
/** Steering: exactly one of a saved theme, a saved label or typed phrases, and how firmly (0 to 1, default 0.6). */
export type SteerIn = {
  strength?: number;
} & ({ theme_id: string } | { label_id: string } | { phrases: string[] });
/** The steer as the engine reports it back. */
export interface SteerInfo {
  kind: 'theme' | 'label' | 'phrases';
  name: string;
  strength: number;
}
export interface TextsOut {
  texts: TextRow[];
}
export interface TextOut {
  text: Text;
}
export interface TextDetailOut {
  text: TextDetail;
}
export interface VariantOut {
  variant: Variant;
}
export interface TagOut {
  variant_id: string;
  revision: number;
  tokens: Token[];
}
/** edit, page-breaks, undo and cycle responses. */
export interface ChangedOut {
  variant: Variant;
  revision: number;
  change: Change;
}
export interface CycleOut extends ChangedOut {
  candidate: {
    position: number;
    count: number;
    form: string;
    original: string;
    pos: string;
    /** True when the form was made from a source word and is not in the passages. */
    generated?: boolean;
    /** With steering: the candidates were leaned toward a theme (R11 3C). */
    steered?: boolean;
    fit?: number | null;
    steer?: SteerInfo;
  };
  source_chunk: {
    chunk_id: string;
    char_start: number;
    char_end: number;
    rank: number | null;
    score: number | null;
  } | null;
}
export interface ChangesOut {
  variant_id: string;
  changes: Change[];
}

// ---------------------------------------------------------------------------------------------------------------
// Projects

export type ProjectItemKind =
  'source' | 'collection' | 'db' | 'group' | 'text' | 'variant' | 'zine';
export interface ProjectItem {
  item_kind: ProjectItemKind;
  item_id: string;
  added_at: Iso;
  name: string | null;
  trashed: boolean;
  missing: boolean;
}
export interface Project {
  id: string;
  name: string;
  description: string;
  tags: string[];
  created_at: Iso;
  deleted_at: Iso | null;
  items: ProjectItem[];
}
export interface ProjectPatch {
  name?: string;
  description?: string;
  tags?: string[];
}
export interface ProjectsOut {
  projects: Project[];
}
export interface ProjectOut {
  project: Project;
}

// ---------------------------------------------------------------------------------------------------------------
// Trash and deletes

export type TrashKind =
  'source' | 'collection' | 'db' | 'group' | 'text' | 'variant' | 'zine' | 'project';
export interface TrashItem {
  kind: TrashKind;
  id: string;
  name: string;
  deleted_at: Iso;
}
export interface TrashOut {
  items: TrashItem[];
}
export interface DeleteOut {
  kind: TrashKind;
  id: string;
  deleted: true;
}
export interface RestoreOut {
  kind: TrashKind;
  id: string;
  restored: true;
}

/** One item's outcome in a bulk request. `already` means it was already in the wanted state (a success). */
export interface BulkItemResult {
  kind: string;
  id: string;
  ok: boolean;
  already: boolean;
  error: { code: string; message: string } | null;
}
export interface BulkOut {
  results: BulkItemResult[];
  done: number;
  already: number;
  failed: number;
}
export interface TrashBulkOut extends BulkOut {
  action: 'delete' | 'restore';
}
export interface ProjectBulkOut extends BulkOut {
  project_id: string;
}

// ---------------------------------------------------------------------------------------------------------------
// Zines

export type ZineFormat = NonNullable<components['schemas']['CreateZineIn']['format']>;
export interface ZineTheme {
  mark_theme: MarkTheme;
  passage_theme: PassageTheme;
  typography: 'compact' | 'standard' | 'large';
  page_numbers: boolean;
}
export interface ZineRisoSettings {
  enabled: boolean;
  inks: string[];
  paper: string;
}
/** One thing a zine's pages use: a pinned composition, a paragraph group or a picture. */
export interface ZineReference {
  kind: 'variant' | 'group' | 'asset';
  id: string;
  page_index: number;
  frame_id?: string;
  revision?: number | null;
  latest_revision?: number | null;
  trashed?: boolean;
  missing?: boolean;
}
/** A zine as the list and detail endpoints return it (always the freeform model, version 2). */
export interface Zine {
  id: string;
  title: string;
  description: string;
  format: ZineFormat;
  page_size: string;
  revision: number;
  created_at: Iso;
  updated_at: Iso;
  deleted_at: Iso | null;
  custom_mm: { w_mm: number; h_mm: number } | null;
  theme: ZineTheme;
  version: 2;
  riso: ZineRisoSettings;
  page_count: number;
  export_count: number;
  finished_size_mm: { w_mm: number; h_mm: number } | null;
  /** Detail responses only. The page model lives in `features/zines/model`. */
  pages?: Record<string, unknown>[];
  references?: ZineReference[];
}
export interface CreateZineIn {
  title: string;
  description?: string;
  format: ZineFormat;
  page_size: string;
  custom_mm?: { w_mm: number; h_mm: number };
  pages?: Record<string, unknown>[];
  theme?: Partial<ZineTheme>;
  riso?: Partial<ZineRisoSettings>;
  /** Only 2 is accepted; omit it and the engine picks 2. */
  version?: 2;
}
export interface ZinePatch {
  expected_revision: number;
  title?: string;
  description?: string;
  format?: ZineFormat;
  page_size?: string;
  custom_mm?: { w_mm: number; h_mm: number } | null;
  pages?: Record<string, unknown>[];
  theme?: Partial<ZineTheme>;
  riso?: Partial<ZineRisoSettings>;
}
export interface ZineExport {
  id: string;
  zine_id: string;
  revision: number;
  kind: 'reader' | 'imposed';
  paper: string | null;
  path: string;
  sha256: string;
  created_at: Iso;
}
export interface ZineAsset {
  sha256: string;
  ext: 'png' | 'jpg';
  size_bytes: number;
  width: number;
  height: number;
}
export interface ZinesOut {
  zines: Zine[];
}
export interface ZineOut {
  zine: Zine;
}
export interface ZineAssetOut {
  asset: ZineAsset;
}
export interface ZineExportsOut {
  exports: ZineExport[];
}

// ---------------------------------------------------------------------------------------------------------------
// Compose language tools (engine v2/language.py)

/** One inflection of a word. `in_sources` is null when no group is chosen. */
export interface WordForm {
  form: string;
  tags: string[];
  label: string;
  /** "dictionary" (irregulars come from here), "rules" (suffix rules for an unknown word: can be wrong) or "text". */
  made_by: 'dictionary' | 'rules' | 'text';
  in_sources: boolean | null;
  passages: number;
  rank: number | null;
  current: boolean;
  original: boolean;
}
export interface WordRole {
  dep: string;
  label: string;
  text: string;
  head: string | null;
}
export interface LemmaForm {
  form: string;
  pos: string;
  count: number;
}
export interface LanguageOut {
  variant_id: string;
  revision: number;
  char_start: number;
  char_end: number;
  word: string;
  original: string | null;
  pos: string;
  pos_name: string;
  tag: string;
  detail: string | null;
  lemma: string | null;
  morph: Record<string, string>;
  /** "verb · past tense · lemma see" */
  line: string;
  role: WordRole | null;
  forms: WordForm[];
  lemma_forms: LemmaForm[];
  group_id: string | null;
  /** The word on the page is a made form of a source word. */
  generated: boolean;
  /** With keep_form: the forms a click cycles through, in order. */
  cycle_forms?: string[] | null;
}
export interface CandidateItem {
  form: string;
  lemma: string;
  pos: string;
  rank: number | null;
  score: number | null;
  count: number;
  in_sources: boolean;
  generated: boolean;
  form_match: boolean;
  current: boolean;
  /** With ranking "theme": how well the word fits the theme among these words, 0 to 1. */
  fit?: number | null;
}
export interface CandidateListOut {
  variant_id: string;
  revision: number;
  pos: string;
  original: string;
  word: string;
  group_id: string;
  ranking: string;
  keep_form: boolean;
  query: string;
  total: number;
  offset: number;
  steer?: SteerInfo | null;
  items: CandidateItem[];
}
/** The poem drift meter (R11 3C): how far a version moved toward a theme, against what random swaps would do. */
export type DriftStatus = 'none' | 'computing' | 'ready' | 'failed';
export type DriftVerdict = 'toward' | 'away' | 'none';
export interface DriftMover {
  char_start: number;
  char_end: number;
  before: string;
  after: string;
  pos: string;
  effect: number;
  units: number;
}
export interface DriftOut {
  variant_id: string;
  revision: number;
  status: DriftStatus;
  swaps: number;
  /** Noise units a change must pass to count as movement. */
  threshold: number;
  theme?: SteerInfo;
  words?: number;
  /** A long poem: the signal is weaker. */
  long?: boolean;
  progress?: { done: number; total: number };
  error?: { code: string; message: string };
  delta?: number;
  /** The change in noise units, after the drift random swaps have. */
  units?: number;
  verdict?: DriftVerdict;
  noise?: { mean: number; sd: number; trials: number; low: number; high: number };
  movers?: DriftMover[];
  measured?: number;
  seconds?: number;
}
export interface StructureMatch {
  chunk_id: string;
  char_start: number;
  char_end: number;
  score: number;
  exact: boolean;
  rank: number | null;
  pattern: string[];
}
export interface StructureOut {
  variant_id: string;
  revision: number;
  char_start: number;
  char_end: number;
  pattern: { text: string; pos: string }[];
  group_id: string | null;
  needs_group: boolean;
  matches: StructureMatch[];
  checked: number;
}

// ---------------------------------------------------------------------------------------------------------------
// Observe: theme words (R11 package 3A). A theme is "like this, not that": an anchor (phrases, and/or the library's top
// passages for a search) and a contrast. See engine/wisp_slice/v2/themes.py and theme_words.py.

export type ContrastMode = 'default' | 'phrases' | 'library' | 'none';
export interface ThemeContrast {
  mode: ContrastMode;
  phrases: string[];
}
export interface ThemeSpec {
  /** Typed phrases, embedded as search queries (8 to 12 differently worded ones make a steadier anchor). */
  phrases: string[];
  /** The anchor is the centre of the library's top passages for this search (default 200, 20 to 1,000). */
  search: { text: string; top?: number } | null;
  /** Or these passages. */
  passage_ids: string[] | null;
  contrast: ThemeContrast;
}
export interface SavedTheme {
  id: string;
  db_id: string;
  name: string;
  spec: ThemeSpec;
  created_at: Iso;
  updated_at: Iso;
}
export interface ThemesOut {
  themes: SavedTheme[];
}
export interface ThemeOut {
  theme: SavedTheme;
}

export type VocabularyState = 'none' | 'building' | 'ready' | 'stale' | 'failed';
export interface ThemeVocabularyOut {
  db_id: string;
  status: VocabularyState;
  words: number;
  bytes: number;
  built_at: Iso | null;
  seconds: number | null;
  model: string;
  /** Rough size and time before the words are counted (about 230 words a second on a GPU). */
  estimated_words: number;
  estimated_seconds: number;
  passages: number;
  job: Job | null;
  error: { code: string; message: string } | null;
}

export interface ThemeWordsIn {
  /** A theme as typed, or the id of a saved one. */
  theme?: Partial<ThemeSpec>;
  theme_id?: string;
  /** Scope to one book (a source id). */
  source_id?: string;
  /** 1 to 100, default 30. */
  limit?: number;
  include_once?: boolean;
  hide_names?: boolean;
  /** Re-score with resampled anchors for the steady / wobbly marks (default true). */
  stability?: boolean;
}
export interface ThemeWordItem {
  word: string;
  uses: number;
  passages: number;
  /** Among the library's words, 0 to 100. */
  percentile: number;
  score: number;
  /** A name is flagged, not dropped. */
  name: boolean;
  /** Used once in the whole library: a one-off (a coinage, a slip, or the plasma sword). */
  once: boolean;
  /** Stayed in the top 50 when the anchor was resampled (null: not measured). */
  steady: boolean | null;
  /** The mean closeness of the passages that use it (a book's own list). */
  context?: number;
  /** Uses elsewhere (the keyness list). */
  rest_uses?: number;
}
export interface ThemeWordList {
  available: boolean;
  words: ThemeWordItem[];
  reason?: string;
  selection?: { passages: number; of: number };
}
export interface ThemeTopPassage {
  rank: number;
  chunk_id: string;
  source_id: string;
  source_title: string;
  seq: number;
  score: number;
  text: string;
}
export type StabilityLabel = 'steady' | 'fairly steady' | 'wobbly';
export interface ThemeStability {
  label: StabilityLabel;
  agreement: number | null;
  shared: number | null;
  draws: number;
  note: string;
}
export interface ThemeWeak {
  strength: number;
  middle: number;
  strong: number;
  relative: number;
  rank: number;
  of: number;
  weak: boolean;
  reason: string;
}
export interface ThemeScope {
  kind: 'library' | 'book';
  source_id: string | null;
  title: string | null;
  passages: number;
  books: number;
}
export interface ThemeWordsOut {
  db_id: string;
  theme_id: string | null;
  theme: {
    phrases: string[];
    search: { text: string; top: number; passages: number } | null;
    passages: number;
    anchor_items: number;
    contrast: { mode: ContrastMode; label: string; phrases: string[] };
    recommended_phrases: [number, number];
  };
  scope: ThemeScope;
  vocabulary: {
    status: VocabularyState;
    words?: number;
    estimated_seconds?: number;
    estimated_words?: number;
  };
  licence: { passages_left_out: number; reasons: Record<string, number> };
  settings: { limit: number; include_once: boolean; hide_names: boolean };
  lists: { sounds_like: ThemeWordList; used_where: ThemeWordList; stands_out: ThemeWordList };
  top_passages: ThemeTopPassage[];
  weak: ThemeWeak | null;
  stability: ThemeStability | null;
  best_in_book: ThemeWordList | null;
}

export interface ThemeWordPassagesIn {
  theme?: Partial<ThemeSpec>;
  theme_id?: string;
  word: string;
  source_id?: string;
  limit?: number;
}
export interface ThemeWordPassage {
  chunk_id: string;
  source_id: string;
  source_title: string;
  seq: number;
  /** How much more on-theme than the rest of its own book. */
  lift: number;
  score: number;
  text: string;
}
export interface ThemeWordPassagesOut {
  db_id: string;
  word: string;
  total: number;
  uses: number;
  name: boolean;
  passages: ThemeWordPassage[];
}
export interface ThemeWordBook {
  source_id: string;
  source_title: string;
  passages: number;
  uses: number;
  lift: number;
  mean: number;
  /** Five or more passages: one book's number is steadier. */
  reliable: boolean;
  best: { chunk_id: string; text: string; score: number };
}
export interface ThemeWordBooksOut {
  db_id: string;
  word: string;
  name: boolean;
  books: ThemeWordBook[];
  skipped_books: number;
  min_passages: number;
  /** Differences smaller than this between books are noise. */
  noise: number;
  spread: number;
}
export interface LeaveOneOutWord {
  word: string;
  /** How far the passage's closeness falls when this word is taken out. */
  drop: number;
  count: number;
  spans: [number, number][];
  name: boolean;
  /** Above the noise floor (two standard deviations of what function words do). */
  clear: boolean;
}
export interface ThemeLeaveOneOutOut {
  db_id: string;
  chunk_id: string;
  source_id: string;
  source_title: string;
  text: string;
  base: number;
  percentile: number;
  noise: { mean: number; sd: number; words: number; sds: number };
  words: LeaveOneOutWord[];
}
export interface ThemeAxisWordsIn {
  negative: string;
  positive: string;
  source_id?: string;
  bins?: number;
  per_bin?: number;
  include_once?: boolean;
  hide_names?: boolean;
}
export interface AxisWord {
  word: string;
  /** Closeness to the positive end minus closeness to the negative end. */
  value: number;
  uses: number;
  passages: number;
  name: boolean;
  bin: number;
}
export interface ThemeAxisWordsOut {
  db_id: string;
  negative: string;
  positive: string;
  /** The 1st and 99th percentile of the library's words on this axis: the span the words are drawn across. */
  lo: number;
  hi: number;
  bins: number;
  per_bin: number;
  scope: ThemeScope;
  words: AxisWord[];
}
