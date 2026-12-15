import { EXT_HANDLERS } from './ext';
import { hasSavedExclusions, markPassagesCurrent, passagesOutOfDate } from './ext/passages';
// In-memory fake of the /v2 engine with invented fixture data.
// Every response has exactly the shape the real engine returns (tests/contract runs both through one suite).
// Vectors, retrieval and part-of-speech tagging are faked deterministically. Zines live in ./zines.ts.
import type {
  BuildOptions,
  Change,
  ChangeKind,
  Chunk,
  ChunkFull,
  Chunking,
  Database,
  EmbeddingJob,
  Hit,
  LexiconForm,
  Mark,
  ModelInfo,
  Page,
  ProjectItem,
  QuerySpec,
  Source,
  Token,
  TrashKind,
} from '../api/types';
import { buildMockRegions, type MockBridge, type MockRegions } from './regions';
import { fold, keynessWords } from './keywords';
import { changedWordCount } from '../lib/changedWords';
import { articleFix, sameNumber } from '../lib/grammar';
import { guessTag, inflect, keepFormCandidates, lemmaOf } from './language';
import { isSteerError, resolveSteer, steerInfo, steerOrder } from './steering';
import type { MockSteer } from './steering';
import type { MockCandidate } from './language';
import { MockZines } from './zines';
import { buildFacets, mustContainMatches } from './facets';
import { CatalogError, planCatalog, scanFiles } from './import-tools';
import {
  baseName,
  capitalize,
  clone,
  extension,
  fileName,
  hashString,
  isNum,
  joinPath,
  pad,
  snapped,
  str,
  type Body,
} from './util';

export interface MockResponse {
  status: number;
  body?: unknown;
  /** Binary payload (PNG preview). */
  binary?: { bytes: Uint8Array; contentType: string; headers: Record<string, string> };
}

export interface MockOptions {
  jobDurationMs?: number;
  /**
   * How long the similarity layout takes to "compute" the first time a database's map is asked for. 0 (the default)
   * means it is ready at once. The browser mock reads `?mockLayoutMs=` so e2e tests can watch the status.
   */
  layoutMs?: number;
  /**
   * Makes every embedded database's map (and regions) hold this many synthetic points instead of at most 30, for
   * performance checks. The browser mock reads `?mockPoints=`. Passages beyond the database's real rows cannot be opened.
   */
  mapPoints?: number;
  ollamaOk?: boolean;
  /** Starts with no sources, collections, databases, projects, texts, groups or zines (a first run). The browser mock reads `?mockEmpty=1`. */
  empty?: boolean;
  /** Epoch milliseconds. Injectable so tests can control job progress and timestamps. */
  now?: () => number;
  /** Lists a real folder (Node only). When absent or null, an invented folder listing is used. */
  listDir?: (
    folder: string,
    extensions?: readonly string[],
  ) => { files: string[]; unsupported: string[] } | null;
  /** Reads a text file such as a CSV catalog (Node only). */
  readText?: (path: string) => string | null;
  /** Writes the stand-in export file (Node only). */
  writeExport?: (path: string, text: string) => void;
  exportDir?: string;
}

export const POOL = [
  'The grey harbour keeps a patient lantern above the quiet water.',
  'Salt gathers on the pale window while the orchard hums with rain.',
  'A quiet engine turns beneath the harbour and the lantern glows.',
  'Rain follows the grey road through the orchard and the salt marsh.',
  'The patient lantern hums over the pale harbour all night.',
  'An orchard keeps the rain and the engine keeps the hour.',
];
export const LEXICON_POS: Record<string, string> = {
  harbour: 'NOUN',
  lantern: 'NOUN',
  water: 'NOUN',
  salt: 'NOUN',
  window: 'NOUN',
  orchard: 'NOUN',
  rain: 'NOUN',
  engine: 'NOUN',
  road: 'NOUN',
  marsh: 'NOUN',
  hour: 'NOUN',
  night: 'NOUN',
  grey: 'ADJ',
  patient: 'ADJ',
  quiet: 'ADJ',
  pale: 'ADJ',
  keeps: 'VERB',
  gathers: 'VERB',
  hums: 'VERB',
  turns: 'VERB',
  glows: 'VERB',
  follows: 'VERB',
  // Words for the language tools to show forms of: none of them is in the mock's passages, so their forms are all made.
  walked: 'VERB',
  drifted: 'VERB',
  saw: 'VERB',
  ran: 'VERB',
  towers: 'NOUN',
  lights: 'NOUN',
};
const MAX_CHUNKS = 30;
/** The engine keeps PCA below 50 passages. The mock's maps hold at most MAX_CHUNKS, so it lowers the bar to show both. */
const MOCK_MIN_LAYOUT = 20;
/** Formatting defaults of the engine's format layer (a variant with no formatting applied). */
const DEFAULT_BLOCK = {
  font: 'serif',
  size: 18,
  leading: 1.5,
  tracking: 0,
  align: 'left',
  color: '#1C1A17',
  effects: {},
};

/** numpy.percentile with linear interpolation. */
function percentile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = ((sorted.length - 1) * q) / 100;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}
const round8 = (n: number) => Math.round(n * 1e8) / 1e8;
const SOURCE_EXTENSIONS = ['txt', 'epub', 'pdf', 'docx', 'md', 'markdown'];
const MOBI_EXTENSIONS = ['mobi', 'azw', 'azw3'];
const isMobi = (p: string): boolean => MOBI_EXTENSIONS.includes(extension(p).toLowerCase());
const MOBI_MESSAGE =
  'MOBI and Kindle files (.mobi, .azw, .azw3) can’t be imported. Convert the book to EPUB first, for example with Calibre, then import the EPUB.';
/** Invented year and region for each seed source (the last source has no region), so the Filters panel has fields to chart. */
const SEED_META: Record<string, string>[] = [
  { year: '1962', region: 'UK' },
  { year: '1974', region: 'Ireland' },
  { year: '1978', region: 'UK' },
  { year: '1985', region: 'France' },
  { year: '1991', region: 'USA' },
  { year: '2004', region: 'UK' },
  { year: '2011', region: 'France' },
  { year: '2016' },
];

// ------------------------------------------------------------------ stored records
export interface SourceRec {
  id: string;
  title: string;
  authors: string[];
  format: string;
  tags: string[];
  status: string;
  path: string;
  sha256: string;
  size_bytes: number;
  metadata: Record<string, unknown>;
  imported_at: string;
}
interface CollectionRec {
  id: string;
  name: string;
  description: string;
  tags: string[];
  member_ids: string[];
  created_at: string;
}
interface DbRec {
  id: string;
  title: string;
  description: string;
  tags: string[];
  kind: 'sources' | 'collection';
  collection_id: string | null;
  model: string;
  chunking: Chunking;
  dimension: number;
  pinned: boolean;
  sort_order: number;
  chunk_count: number;
  embedded_ids: string[];
  created_at: string;
  building?: boolean;
  /** How it was built (3D). Absent = neither option. */
  options?: BuildOptions;
}
interface JobRec {
  id: string;
  kind: string;
  db_id: string;
  status: string;
  progress: number;
  stage: string;
  created_ms: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  updated_at: string;
  source_ids: string[];
  /** Layout jobs only: the arrangement it computes ("theme" = Group by theme; absent = the default). */
  mode?: string;
  /** Bring a database's passages in line with the saved exclusions (only changed passages are embedded). */
  refresh?: boolean;
  /** Re-embed the database's passages under these build options (the passages stay as they are). */
  rebuild?: BuildOptions;
  error: { code: string; message: string } | null;
}
interface ProjectRec {
  id: string;
  name: string;
  description: string;
  tags: string[];
  created_at: string;
  items: { item_kind: string; item_id: string; added_at: string }[];
}
interface Member {
  chunk_id: string;
  rank: number;
  score: number;
  excluded: boolean;
}
export interface GroupRec {
  id: string;
  name: string;
  description: string;
  db_id: string;
  query: QuerySpec;
  query_text: string;
  model: string;
  top_n: number;
  per_source: boolean;
  created_at: string;
  stored_members: Member[];
}
export interface TextRec {
  id: string;
  title: string;
  authors: string[];
  tags: string[];
  metadata: Record<string, unknown>;
  original_text: string;
  sha256: string;
  origin_path: string;
  page_breaks: number[];
  variant_ids: string[];
  created_at: string;
}
interface ChangeRec extends Change {
  undoes: string | null;
}
const SWAP_KINDS: readonly string[] = ['swap', 'cycle', 'revert'];
/** The word a swap is about: the whole text of an ordinary swap, the last word when an article came with it. */
const wordOf = (text: string): string => text.trim().split(/\s+/).pop() ?? text;
interface SwapPlan {
  groupId: string;
  span: [number, number];
  pos: string;
  original: string;
  mark: MarkRec | undefined;
  kind: ChangeKind;
  after: string;
  occ: LexiconForm['occurrences'][number] | null;
  occurrence: number;
  candidate: Record<string, unknown>;
}
interface MarkRec extends Mark {
  /** Duplicate of start/end kept for lookup. */
  [key: string]: unknown;
}
export interface VariantRec {
  id: string;
  text_id: string;
  parent_variant_id: string | null;
  name: string;
  group_id: string | null;
  revision: number;
  mark_theme: string;
  passage_theme: string;
  created_at: string;
  updated_at: string;
  current_text: string;
  page_breaks: number[];
  changes: ChangeRec[];
  seed_changes: number;
  /** The text the variant started from (the original, or the parent's text): its changes are counted against it. */
  base_text: string;
  marks: MarkRec[];
  counter?: number;
}
interface TrashRec {
  kind: TrashKind;
  id: string;
  name: string;
  deleted_at: string;
  restore: () => void;
}

type Query = Record<string, string>;
type Run =
  { ok: Record<string, unknown> & { results: Hit[]; query_id: string } } | { error: MockResponse };

export class MockEngine {
  jobDurationMs: number;
  layoutMs: number;
  mapPoints: number;
  ollamaOk: boolean;
  readonly sources: SourceRec[] = [];
  readonly collections: CollectionRec[] = [];
  readonly databases: DbRec[] = [];
  readonly models: { name: string; digest: string; dimension: number }[] = [];
  /** The models with a clustering instruction (nomic-embed-text, as in the real engine). */
  readonly clusteringModels = new Set(['nomic-embed-text']);
  readonly jobs = new Map<string, JobRec>();
  /** Databases whose similarity layout is done, and those whose layout job was cancelled or failed. */
  private readonly layoutReady = new Set<string>();
  private readonly layoutHalted = new Set<string>();
  private readonly regionCache = new Map<string, { count: number; value: MockRegions | null }>();
  readonly projects: ProjectRec[] = [];
  readonly texts: TextRec[] = [];
  readonly groups: GroupRec[] = [];
  readonly variantStore = new Map<string, VariantRec>();
  readonly trash: TrashRec[] = [];
  /** [{method, path, body}] for tests. */
  readonly requests: { method: string; path: string; body: unknown }[] = [];
  readonly zines: MockZines;
  readonly opts: MockOptions;
  private n = 0;
  readonly now: () => number;

  constructor(options: MockOptions = {}) {
    this.opts = options;
    this.jobDurationMs = options.jobDurationMs ?? 2400;
    this.layoutMs = options.layoutMs ?? 0;
    this.mapPoints = options.mapPoints ?? 0;
    this.ollamaOk = options.ollamaOk ?? true;
    this.now = options.now ?? (() => Date.now());
    this.seed();
    if (options.empty) this.clearSeed();
    this.zines = new MockZines(this);
  }

  // ------------------------------------------------------------------ ids and time
  id(prefix: string): string {
    this.n += 1;
    return `${prefix}_mock${pad(this.n, 4)}`;
  }
  get counter(): number {
    return this.n;
  }
  iso(ms = this.now()): string {
    return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
  }
  stamp(): string {
    return this.iso();
  }
  ago(hours: number): string {
    return this.iso(this.now() - hours * 3600_000);
  }

  // ------------------------------------------------------------------ seed
  /** A first run: nothing of the invented library, only the engine's models. */
  private clearSeed(): void {
    for (const list of [
      this.sources,
      this.collections,
      this.databases,
      this.projects,
      this.texts,
      this.groups,
    ])
      list.length = 0;
    this.jobs.clear();
    this.variantStore.clear();
    this.trash.length = 0;
  }

  private seed(): void {
    const specs: [string, string[], string, string[], string][] = [
      ['The Lantern Archive', ['Odile Marchetti'], 'txt', ['Essay', 'Light'], 'ok'],
      ['Salt Atlas', ['Tomas Verhoeven'], 'epub', ['Maps', 'Sea'], 'ok'],
      ['Letters from the Orchard', ['Ines Okonkwo-Hale'], 'pdf', ['Letters', 'Garden'], 'ok'],
      ['A Field Guide to Weather', ['Priya Lindqvist'], 'epub', ['Weather', 'Sea'], 'ok'],
      ['Harbour Hymns', ['Callum Reyes'], 'txt', ['Poetry', 'Sea'], 'missing'],
      ['The Quiet Engines', ['Odile Marchetti'], 'pdf', ['Machines'], 'changed'],
      // Two authors, so the Filters panel has a multi-valued field to show.
      [
        'Cartographies of Rain',
        ['Mei-Lin Abara', 'Priya Lindqvist'],
        'epub',
        ['Weather', 'Maps'],
        'ok',
      ],
      ['Almanac of Small Hours', ['Tomas Verhoeven'], 'txt', ['Essay', 'Garden'], 'ok'],
    ];
    for (const s of specs) {
      const id = this.id('src');
      this.sources.push({
        id,
        title: s[0],
        authors: s[1],
        format: s[2],
        tags: s[3],
        status: s[4],
        path: `C:/Users/example/Documents/Invented Texts/${s[0].toLowerCase().replace(/ /g, '_')}.${s[2]}`,
        sha256: pad(this.n, 64),
        size_bytes: 48000 + this.n * 1311,
        metadata: { language: 'en', ...SEED_META[this.n - 1] },
        imported_at: this.ago(24 * this.n),
      });
    }
    const S = this.sources;
    this.collections.push({
      id: this.id('col'),
      name: 'Weather and Water',
      description: 'Texts about weather, rain and the sea.',
      tags: ['Weather', 'Sea'],
      member_ids: [S[1]!.id, S[3]!.id, S[6]!.id],
      created_at: this.ago(72),
    });
    this.collections.push({
      id: this.id('col'),
      name: 'Orchard Papers',
      description: '',
      tags: ['Garden'],
      member_ids: [S[2]!.id, S[7]!.id],
      created_at: this.ago(60),
    });
    this.models.push(
      { name: 'nomic-embed-text', digest: '0a109f422b47', dimension: 768 },
      { name: 'mxbai-embed-large', digest: '468836162de7', dimension: 1024 },
      { name: 'all-minilm', digest: '1b226e2802db', dimension: 384 },
    );
    const C = this.collections;
    this.databases.push({
      id: this.id('edb'),
      title: 'Weather and Water',
      description: 'Collection snapshot, first two members.',
      tags: ['Weather'],
      kind: 'collection',
      collection_id: C[0]!.id,
      model: 'nomic-embed-text',
      chunking: { mode: 'paragraph' },
      dimension: 768,
      pinned: false,
      sort_order: 1,
      chunk_count: 412,
      embedded_ids: [S[1]!.id, S[3]!.id],
      created_at: this.ago(50),
    });
    this.databases.push({
      id: this.id('edb'),
      title: 'Orchard Letters and Almanac',
      description: '',
      tags: ['Garden', 'Letters'],
      kind: 'sources',
      collection_id: null,
      model: 'mxbai-embed-large',
      chunking: { mode: 'sentences', size: 4 },
      dimension: 1024,
      pinned: true,
      sort_order: 0,
      chunk_count: 268,
      embedded_ids: [S[2]!.id, S[7]!.id],
      created_at: this.ago(40),
    });
    this.databases.push({
      id: this.id('edb'),
      title: 'Lantern Archive draft',
      description: 'Single-text experiment.',
      tags: ['Light'],
      kind: 'sources',
      collection_id: null,
      model: 'nomic-embed-text',
      chunking: { mode: 'paragraph' },
      dimension: 768,
      pinned: false,
      sort_order: 2,
      chunk_count: 96,
      embedded_ids: [S[0]!.id],
      created_at: this.ago(20),
    });
    const D = this.databases;
    this.projects.push({
      id: this.id('prj'),
      name: 'Weather Studies',
      description: 'Close readings of weather language across the invented archive.',
      tags: ['Weather'],
      created_at: this.ago(90),
      items: [
        { item_kind: 'db', item_id: D[0]!.id, added_at: this.ago(80) },
        { item_kind: 'source', item_id: S[3]!.id, added_at: this.ago(80) },
        { item_kind: 'source', item_id: S[6]!.id, added_at: this.ago(79) },
      ],
    });
    this.projects.push({
      id: this.id('prj'),
      name: 'Orchard Zine',
      description: 'A small zine drawn from the orchard letters.',
      tags: ['Garden'],
      created_at: this.ago(30),
      items: [],
    });
    const rain = this.makeGroup(
      'Rain paragraphs',
      '',
      D[0]!,
      { kind: 'text', text: 'rain' },
      8,
      false,
      [],
    );
    rain.id = 'grp_mock_rain';
    this.groups.push(rain);
    const t1 = this.makeText(
      'Salt on the Windowsill',
      ['Rosalind Achebe-Wren'],
      'The tide kept the salt on the window glass.\n\nA grey lantern hummed beside the harbour.\n\nRain followed the road home.',
      'C:/Users/example/Documents/Drafts/salt_windowsill.txt',
      true,
    );
    this.texts.push(t1);
    this.newVariant(t1, 'Rain pass', 'grp_mock_rain', 14);
    this.newVariant(t1, 'Manual edits', null, 2);
    this.texts.push(
      this.makeText(
        'Notes toward a Tide Table',
        ['Rosalind Achebe-Wren'],
        'High water at the harbour.\n\nLow water by the orchard.',
        'C:/Users/example/Documents/Drafts/tide_notes.txt',
        false,
      ),
    );
    this.texts.push(
      this.makeText(
        'Small Hours',
        ['Anselm Duarte'],
        'The kettle ticks in the quiet kitchen.',
        '',
        false,
      ),
    );
    this.texts[1]!.tags = ['Draft'];
    this.texts[0]!.tags = ['Poetry', 'Sea'];
  }

  /** Like the engine: a page break sits after a form feed or a run of 3+ line breaks (text unchanged). */
  private detectBreaks(body: string): number[] {
    const out: number[] = [];
    for (const m of body.matchAll(/\n{3,}|\f/g)) {
      const end = (m.index ?? 0) + m[0].length;
      if (end < body.length) out.push(end);
    }
    return out;
  }

  private makeText(
    title: string,
    authors: string[],
    body: string,
    origin: string,
    paged: boolean,
    detect = false,
  ): TextRec {
    const breaks = detect ? this.detectBreaks(body) : [];
    if (paged) {
      let at = body.indexOf('\n\n');
      while (at !== -1) {
        breaks.push(at + 2);
        at = body.indexOf('\n\n', at + 2);
      }
    }
    const id = this.id('txt');
    return {
      id,
      title,
      authors,
      tags: [],
      metadata: {},
      original_text: body,
      sha256: pad(this.n * 7, 64),
      origin_path: origin,
      page_breaks: breaks,
      variant_ids: [],
      created_at: this.ago(10),
    };
  }

  // ------------------------------------------------------------------ transport
  /** Routes one request. `path` includes the query string. */
  /** Per-area state for src/mock/ext modules. */
  ext: Record<string, unknown> = {};

  handle(method: string, path: string, body: unknown = null): MockResponse {
    this.requests.push({ method, path, body });
    const payload: Body =
      body && typeof body === 'object' && !Array.isArray(body) ? (body as Body) : {};
    return this.route(method.toUpperCase(), path, payload);
  }

  ok(body: unknown, status = 200): MockResponse {
    return { status, body };
  }
  err(code: string, message: string, status = 400, details: unknown = null): MockResponse {
    return { status, body: { error: { code, message, details }, detail: { code, message } } };
  }
  nf(kind: string, id = ''): MockResponse {
    return this.err(`${kind}_not_found`, `No such ${kind.replace(/_/g, ' ')}.`, 404, { id });
  }
  bad(message: string, field = ''): MockResponse {
    return this.err('invalid_request', message, 422, field !== '' ? { field } : null);
  }
  find<T extends { id: string }>(list: readonly T[], id: string): T | undefined {
    return list.find((e) => e.id === id);
  }

  private route(method: string, fullPath: string, body: Body): MockResponse {
    const qIndex = fullPath.indexOf('?');
    const pathPart = qIndex === -1 ? fullPath : fullPath.slice(0, qIndex);
    const query: Query = {};
    if (qIndex !== -1) {
      for (const pair of fullPath.slice(qIndex + 1).split('&')) {
        if (!pair) continue;
        const eq = pair.indexOf('=');
        const k = decodeURIComponent((eq === -1 ? pair : pair.slice(0, eq)).replace(/\+/g, ' '));
        const val = eq === -1 ? '' : decodeURIComponent(pair.slice(eq + 1).replace(/\+/g, ' '));
        // a parameter that repeats (steer_phrases, one per phrase) is kept whole, joined by a line break
        query[k] = k === 'steer_phrases' && k in query ? `${query[k]}\n${val}` : val;
      }
    }
    const seg = pathPart.replace(/^\/v2\//, '').split('/');
    for (const ext of EXT_HANDLERS) {
      const r = ext(this, { method, path: pathPart, seg, query, body });
      if (r) return r;
    }
    switch (seg[0]) {
      case 'models':
        return this.modelsRoute();
      case 'sources':
        return this.sourcesRoute(method, seg, query, body);
      case 'collections':
        return this.collectionsRoute(method, seg, body);
      case 'databases':
        return this.databasesRoute(method, seg, query, body);
      case 'chunks':
        return this.chunkRoute(seg);
      case 'jobs':
        return this.jobsRoute(method, seg);
      case 'compare':
        return this.compare(body);
      case 'groups':
        return this.groupsRoute(method, seg, query, body);
      case 'projects':
        return this.projectsRoute(method, seg, body);
      case 'texts':
        return this.textsRoute(method, seg, query, body);
      case 'variants':
        return this.variantsRoute(method, seg, body);
      case 'trash':
        return this.trashRoute(method, seg, body);
      case 'zines':
        return this.zines.request(method, pathPart, body, query);
    }
    return this.err('not_found', `No such route: ${fullPath}`, 404);
  }

  // ------------------------------------------------------------------ models
  private modelsRoute(): MockResponse {
    const rows: ModelInfo[] = this.models.map((m) =>
      this.ollamaOk
        ? {
            name: m.name,
            dimension: m.dimension,
            digest: `${m.name}@${m.digest}`,
            available: true,
            clustering: this.clusteringModels.has(m.name),
          }
        : {
            name: m.name,
            dimension: m.dimension,
            digest: null,
            available: false,
            clustering: this.clusteringModels.has(m.name),
            error: {
              code: 'ollama_unavailable',
              message: 'Ollama is not reachable on the local loopback service.',
            },
          },
    );
    const health = {
      ok: this.ollamaOk,
      endpoint: 'http://127.0.0.1:11434',
      message: this.ollamaOk
        ? 'Ollama is running.'
        : 'Ollama is not reachable on the local loopback service.',
    };
    return this.ok({ models: rows, healthy: this.ollamaOk, health });
  }

  // ------------------------------------------------------------------ trash
  trashDelete<T extends { id: string }>(
    kind: TrashKind,
    list: T[],
    entity: T,
    label: string,
  ): MockResponse {
    const index = list.indexOf(entity);
    if (index !== -1) list.splice(index, 1);
    this.trash.push({
      kind,
      id: entity.id,
      name: label,
      deleted_at: this.stamp(),
      restore: () => {
        list.push(entity);
      },
    });
    return this.ok({ kind, id: entity.id, deleted: true });
  }

  /** POST /trash/bulk: one result per item; an item already in the wanted state is a success. */
  private trashBulk(body: Body): MockResponse {
    const action = body.action;
    const items = body.items;
    if ((action !== 'delete' && action !== 'restore') || !Array.isArray(items))
      return this.bad('Send an action (delete or restore) and a list of items.');
    const paths: Record<string, string> = {
      source: 'sources',
      collection: 'collections',
      db: 'databases',
      group: 'groups',
      text: 'texts',
      variant: 'variants',
      zine: 'zines',
      project: 'projects',
    };
    const results = (items as { kind?: unknown; id?: unknown }[]).map((raw) => {
      const kind = str(raw.kind);
      const id = str(raw.id);
      const fail = (code: string, message: string) => ({
        kind,
        id,
        ok: false,
        already: false,
        error: { code, message },
      });
      const path = paths[kind];
      if (!path) return fail('invalid_trash_kind', 'Unknown kind of item.');
      const live = this.route('GET', `/v2/${path}/${id}`, {}).status < 300;
      const inTrash = this.trash.some((t) => t.kind === kind && t.id === id);
      if (action === 'delete') {
        if (inTrash) return { kind, id, ok: true, already: true, error: null };
        if (!live) return fail(`${kind}_not_found`, `No such ${kind}.`);
        this.route('DELETE', `/v2/${path}/${id}`, {});
        return { kind, id, ok: true, already: false, error: null };
      }
      if (live) return { kind, id, ok: true, already: true, error: null };
      if (!inTrash) return fail(`${kind}_not_found`, `No such ${kind}.`);
      this.route('POST', `/v2/trash/${kind}/${id}/restore`, {});
      return { kind, id, ok: true, already: false, error: null };
    });
    const done = results.filter((r) => r.ok).length;
    return this.ok({
      action,
      results,
      done,
      already: results.filter((r) => r.ok && r.already).length,
      failed: results.length - done,
    });
  }

  private trashRoute(method: string, seg: string[], body: Body = {}): MockResponse {
    if (seg.length === 2 && seg[1] === 'bulk' && method === 'POST') return this.trashBulk(body);
    if (seg.length === 1 && method === 'GET') {
      const items = [...this.trash]
        .reverse()
        .map((t) => ({ kind: t.kind, id: t.id, name: t.name, deleted_at: t.deleted_at }));
      return this.ok({ items });
    }
    if (seg.length === 4 && seg[3] === 'restore' && method === 'POST') {
      const kind = seg[1]!;
      const id = seg[2]!;
      const idx = this.trash.findIndex((t) => t.kind === kind && t.id === id);
      if (idx !== -1) {
        this.trash[idx]!.restore();
        this.trash.splice(idx, 1);
        return this.ok({ kind, id, restored: true });
      }
      if (
        !['source', 'collection', 'db', 'group', 'text', 'variant', 'zine', 'project'].includes(
          kind,
        )
      )
        return this.err('invalid_trash_kind', 'Unknown kind of item.', 404, { kind });
      return this.nf(kind, id);
    }
    return this.err('not_found', 'No such trash route.', 404);
  }

  // ------------------------------------------------------------------ sources
  sourceView(s: SourceRec): Source {
    const collections = this.collections
      .filter((c) => c.member_ids.includes(s.id))
      .map((c) => ({ id: c.id, name: c.name }));
    const databases = this.databases
      .filter((d) => d.embedded_ids.includes(s.id))
      .map((d) => ({ id: d.id, title: d.title }));
    return {
      ...clone(s),
      format: s.format === 'markdown' ? 'md' : s.format,
      status: s.status as Source['status'],
      collections,
      databases,
      deleted_at: null,
      has_exclusions: hasSavedExclusions(this, s.id),
    };
  }

  private sourcesRoute(method: string, seg: string[], query: Query, body: Body): MockResponse {
    if (seg.length === 1 && method === 'GET') {
      const q = str(query.q).toLowerCase();
      const tag = str(query.tag);
      const out: Source[] = [];
      for (const s of this.sources) {
        const hay = `${s.title} ${s.path} ${s.authors.join(' ')} ${s.tags.join(' ')}`.toLowerCase();
        if (q !== '' && !hay.includes(q)) continue;
        if (tag !== '' && !s.tags.includes(tag)) continue;
        out.push(this.sourceView(s));
      }
      return this.ok({ sources: out });
    }
    if (seg.length === 2 && seg[1] === 'import' && method === 'POST') {
      const paths = body.paths;
      if (!Array.isArray(paths) || paths.length === 0 || paths.length > 500)
        return this.bad('paths must list 1–500 files.', 'paths');
      return this.ok(this.importPaths(paths.map(String)), 201);
    }
    if (seg.length === 2 && seg[1] === 'import-details' && method === 'POST')
      return this.importDetails(body);
    if (seg.length === 2 && seg[1] === 'estimate' && method === 'POST') {
      const ids = body.source_ids;
      if (!Array.isArray(ids))
        return this.bad('source_ids must be a list of source ids.', 'source_ids');
      // The mock's invented sources have 40 passages of about 80 words each (see the embed job).
      const rows = ids.map((id) => ({ id: String(id), words: 3200, passages: 40, skipped: 3 }));
      const options = this.buildOptions(body.options);
      if ('error' in options) return options.error;
      const passages = rows.reduce((n, r) => n + r.passages, 0);
      return this.ok({
        sources: rows,
        words: rows.reduce((n, r) => n + r.words, 0),
        passages,
        skipped: rows.reduce((n, r) => n + r.skipped, 0),
        exact: (body.chunking as { mode?: string } | undefined)?.mode !== 'sentences',
        ...this.estimateCost(body.model, passages, options.ok),
      });
    }
    if (seg.length >= 2) {
      const s = this.find(this.sources, seg[1]!);
      if (!s) return this.nf('source', seg[1]);
      if (seg.length === 3 && seg[2] === 'cleanup' && method === 'GET')
        return this.ok({
          source_id: s.id,
          min_passage_words: 8,
          passages: 43,
          kept_passages: 40,
          skipped_count: 3,
          counts: { publisher_page: 1, too_short: 2 },
          skipped: [
            {
              scope: 'passage',
              code: 'publisher_page',
              reason: 'Looks like a title, copyright or publisher page.',
              section: null,
              ordinal: 1,
              char_start: 0,
              char_end: 42,
              words: 6,
              excerpt: 'Copyright by the invented author',
            },
            {
              scope: 'passage',
              code: 'too_short',
              reason: 'Fewer than 8 words, too short to be a passage on its own.',
              section: null,
              ordinal: 2,
              char_start: 44,
              char_end: 53,
              words: 2,
              excerpt: 'CHAPTER I',
            },
            {
              scope: 'passage',
              code: 'too_short',
              reason: 'Fewer than 8 words, too short to be a passage on its own.',
              section: null,
              ordinal: 3,
              char_start: 55,
              char_end: 58,
              words: 1,
              excerpt: 'Yes.',
            },
          ],
          has_more: false,
        });
      if (seg.length === 2 && method === 'GET') return this.ok({ source: this.sourceView(s) });
      if (seg.length === 2 && method === 'PATCH') {
        for (const k of Object.keys(body)) {
          if (!['title', 'authors', 'tags', 'metadata'].includes(k))
            return this.bad(`Unknown field: ${k}.`);
        }
        if ('title' in body && (typeof body.title !== 'string' || body.title.trim() === ''))
          return this.bad('title must be text of 1–200 characters.', 'title');
        const target = s as unknown as Record<string, unknown>;
        for (const k of ['title', 'authors', 'tags', 'metadata'])
          if (k in body) target[k] = body[k];
        return this.ok({ source: this.sourceView(s) });
      }
      if (seg.length === 2 && method === 'DELETE')
        return this.trashDelete('source', this.sources, s, s.title);
      if (seg.length === 3 && seg[2] === 'relink' && method === 'POST') {
        const p = str(body.path);
        if (p === '') return this.bad('path must be a file path string.', 'path');
        if (s.status === 'changed' && body.accept_changed !== true)
          return this.err(
            'source_changed',
            "That file's content differs from the original. Relink with accept_changed to use it for future embeddings.",
            409,
            { expected_sha256: s.sha256, actual_sha256: pad(1, 64) },
          );
        s.path = p;
        s.status = 'ok';
        return this.ok({ source: this.sourceView(s) });
      }
      if (seg.length === 3 && seg[2] === 'verify' && method === 'POST')
        return this.ok({ source: this.sourceView(s) });
      if (seg.length === 3 && seg[2] === 'text' && method === 'GET') {
        let full = '';
        for (let i = 0; i < 6; i++)
          full += `An invented paragraph ${i + 1} of ${s.title} keeps its own quiet harbour.\n\n`;
        return this.sourceText(s, full, query);
      }
    }
    return this.err('not_found', 'No such source route.', 404);
  }

  private sourceText(s: SourceRec, full: string, query: Query): MockResponse {
    const offset = Math.trunc(Number(query.offset ?? 0));
    const limit = Math.trunc(Number(query.limit ?? 12000));
    if (offset > full.length)
      return this.err('invalid_source_page', 'That offset is beyond the source text.', 422);
    const end = Math.min(full.length, offset + limit);
    return this.ok({
      source_id: s.id,
      text: full.slice(offset, end),
      offset,
      next_offset: end < full.length ? end : null,
      total: full.length,
    });
  }

  private importOne(path: string): { source: Source } | { error: Record<string, unknown> } {
    const ext = extension(path).toLowerCase();
    if (MOBI_EXTENSIONS.includes(ext))
      return { error: { path, code: 'mobi_not_supported', message: MOBI_MESSAGE } };
    if (!SOURCE_EXTENSIONS.includes(ext))
      return {
        error: {
          path,
          code: 'unsupported_source',
          message: 'Choose an EPUB, Word (.docx), Markdown, TXT or text-bearing PDF file.',
        },
      };
    const existing = this.sources.find((s) => s.path === path);
    if (existing) return { source: { ...this.sourceView(existing), already_imported: true } };
    const id = this.id('src');
    const s: SourceRec = {
      id,
      title: capitalize(baseName(path).replace(/_/g, ' ')),
      authors: [],
      format: ext,
      tags: [],
      status: 'ok',
      path,
      sha256: pad(this.n, 64),
      size_bytes: 1000,
      metadata: {},
      imported_at: this.stamp(),
    };
    this.sources.push(s);
    return { source: { ...this.sourceView(s), already_imported: false } };
  }

  private importPaths(paths: string[]): { sources: Source[]; errors: Record<string, unknown>[] } {
    const sources: Source[] = [];
    const errors: Record<string, unknown>[] = [];
    for (const p of paths) {
      const r = this.importOne(p);
      if ('error' in r) errors.push(r.error);
      else sources.push(r.source);
    }
    return { sources, errors };
  }

  // ------------------------------------------------------------------ collections
  collectionView(c: CollectionRec) {
    const members = c.member_ids
      .map((id) => this.find(this.sources, id))
      .filter((s): s is SourceRec => s !== undefined)
      .map((s) => this.sourceView(s));
    return {
      id: c.id,
      name: c.name,
      description: c.description,
      tags: c.tags,
      created_at: c.created_at,
      deleted_at: null,
      member_count: members.length,
      sources: members,
    };
  }

  private newCollection(
    name: string,
    description: string,
    tags: string[],
    ids: string[],
  ): CollectionRec {
    const c: CollectionRec = {
      id: this.id('col'),
      name,
      description,
      tags,
      member_ids: [...ids],
      created_at: this.stamp(),
    };
    this.collections.push(c);
    return c;
  }

  private collectionsRoute(method: string, seg: string[], body: Body): MockResponse {
    if (seg.length === 1) {
      if (method === 'GET')
        return this.ok({ collections: this.collections.map((c) => this.collectionView(c)) });
      if (method === 'POST') {
        const name = str(body.name).trim();
        if (name === '') return this.bad('name must be text of 1–200 characters.', 'name');
        const ids: string[] = [];
        for (const id of (body.source_ids as unknown[]) ?? []) {
          if (!this.find(this.sources, String(id))) return this.nf('source', String(id));
          if (!ids.includes(String(id))) ids.push(String(id));
        }
        const c = this.newCollection(
          name,
          str(body.description),
          (body.tags as string[]) ?? [],
          ids,
        );
        return this.ok({ collection: this.collectionView(c) }, 201);
      }
    }
    if (seg.length === 2 && seg[1] === 'import-folder' && method === 'POST')
      return this.importFolder(body);
    if (seg.length === 3 && seg[1] === 'import-folder' && seg[2] === 'preview' && method === 'POST')
      return this.previewFolder(body);
    if (seg.length >= 2) {
      const c = this.find(this.collections, seg[1]!);
      if (!c) return this.nf('collection', seg[1]);
      if (seg.length === 2 && method === 'GET')
        return this.ok({ collection: this.collectionView(c) });
      if (seg.length === 2 && method === 'PATCH') {
        if ('name' in body && str(body.name).trim() === '')
          return this.bad('name must be text of 1–200 characters.', 'name');
        const target = c as unknown as Record<string, unknown>;
        for (const k of ['name', 'description', 'tags']) if (k in body) target[k] = body[k];
        return this.ok({ collection: this.collectionView(c) });
      }
      if (seg.length === 2 && method === 'DELETE')
        return this.trashDelete('collection', this.collections, c, c.name);
      if (seg.length === 3 && seg[2] === 'members' && method === 'POST') {
        const ids = body.source_ids;
        if (!Array.isArray(ids))
          return this.bad('source_ids must be a list of source ids.', 'source_ids');
        for (const id of ids)
          if (!this.find(this.sources, String(id))) return this.nf('source', String(id));
        for (const id of ids) if (!c.member_ids.includes(String(id))) c.member_ids.push(String(id));
        return this.ok({ collection: this.collectionView(c) });
      }
      if (seg.length === 4 && seg[2] === 'members' && method === 'DELETE') {
        if (!c.member_ids.includes(seg[3]!)) return this.nf('collection_member', seg[3]);
        c.member_ids = c.member_ids.filter((x) => x !== seg[3]);
        return this.ok({ collection: this.collectionView(c) });
      }
    }
    return this.err('not_found', 'No such collection route.', 404);
  }

  private folderFiles(folder: string): { files: string[]; unsupported: string[] } {
    const listing = this.opts.listDir?.(folder) ?? null;
    // Without a real folder listing (browser), invent the folder's contents.
    return (
      listing ?? {
        files: [joinPath(folder, 'one.txt'), joinPath(folder, 'two.epub')],
        unsupported: [],
      }
    );
  }

  private previewFolder(body: Body): MockResponse {
    const folder = str(body.path);
    if (folder === '') return this.bad('path must be a file path string.', 'path');
    const { files, unsupported } = this.folderFiles(folder);
    const both = scanFiles(files, folder, 'both');
    const authorFolders = new Set(
      files
        .filter((f) => extension(f).toLowerCase() === 'txt')
        .map((f) => f.split(/[\\/]/).slice(-2, -1)[0] ?? '')
        .filter((d) => d !== '' && d !== fileName(folder)),
    );
    return this.ok({
      path: folder,
      name: fileName(folder),
      total_files: files.length,
      formats: both.formats,
      subfolders: both.subfolders,
      same_book_pairs: both.pairs,
      unsupported: unsupported.slice(0, 50),
      unsupported_count: unsupported.length,
      mobi: unsupported.filter(isMobi).slice(0, 50),
      mobi_count: unsupported.filter(isMobi).length,
      already_imported: files.filter((f) => this.sources.some((s) => s.path === f)).length,
      would_import: {
        both: files.length,
        epub: scanFiles(files, folder, 'epub').keep.length,
        txt: scanFiles(files, folder, 'txt').keep.length,
      },
      author_folders: [...authorFolders].sort(),
    });
  }

  private importDetails(body: Body): MockResponse {
    const file = str(body.path);
    if (file === '') return this.bad('Choose the CSV file to import.', 'path');
    const text = this.opts.readText?.(file) ?? null;
    if (text === null) return this.err('csv_missing', 'That CSV file is not available.', 404);
    const flag = (k: string, d: boolean) =>
      typeof body[k] === 'boolean' ? (body[k] as boolean) : d;
    const apply = flag('apply', false);
    try {
      const plan = planCatalog(text, this.sources, {
        set_names: flag('set_names', true),
        overwrite: flag('overwrite', true),
      });
      if (apply)
        for (const u of plan.updates) {
          const s = this.find(this.sources, u.id);
          if (s) Object.assign(s, { title: u.title, authors: u.authors, metadata: u.metadata });
        }
      const matched = new Set(plan.matches.flatMap((m) => m.sources.map((x) => x.id)));
      return this.ok({
        applied: apply,
        rows: plan.rows,
        columns: plan.columns,
        detail_columns: plan.detail_columns,
        matched_rows: plan.matches.length,
        matches: plan.matches,
        unmatched: plan.unmatched,
        matched_sources: matched.size,
        sources_changed: plan.changed,
        updated_sources: apply ? plan.changed : 0,
      });
    } catch (e) {
      if (e instanceof CatalogError) return this.err(e.code, e.message, e.status);
      throw e;
    }
  }

  private importFolder(body: Body): MockResponse {
    const folder = str(body.path);
    if (folder === '') return this.bad('path must be a file path string.', 'path');
    const prefer = body.prefer === 'epub' || body.prefer === 'txt' ? body.prefer : 'both';
    const { files: allFiles, unsupported } = this.folderFiles(folder);
    const scan = scanFiles(allFiles, folder, prefer);
    const files = scan.keep;
    let name = 'name' in body ? str(body.name).trim() : fileName(folder);
    if (name === '') name = 'Imported folder';
    const res = this.importPaths(files);
    if (body.author_from_folder === true)
      for (const s of res.sources) {
        const src = this.find(this.sources, s.id);
        const parent = (src?.path ?? '').split(/[\\/]/).slice(-2, -1)[0] ?? '';
        if (
          src &&
          !s.already_imported &&
          src.authors.length === 0 &&
          parent !== '' &&
          parent !== fileName(folder)
        ) {
          src.authors = [parent];
          s.authors = [parent];
        }
      }
    const c = this.newCollection(
      name,
      '',
      [],
      res.sources.map((s) => s.id),
    );
    return this.ok(
      {
        collection: this.collectionView(c),
        sources: res.sources,
        unsupported,
        errors: res.errors,
        left_out: scan.leftOut,
        mobi: unsupported.filter(isMobi),
      },
      201,
    );
  }

  // ------------------------------------------------------------------ databases
  private activeMembers(db: DbRec): string[] {
    if (db.kind !== 'collection') return [];
    const c = this.find(this.collections, String(db.collection_id));
    return (c?.member_ids ?? []).filter((id) => this.find(this.sources, id));
  }
  private pending(db: DbRec): string[] {
    return this.activeMembers(db).filter((id) => !db.embedded_ids.includes(id));
  }
  private latestJob(dbId: string): EmbeddingJob | null {
    let found: JobRec | null = null;
    for (const j of this.jobs.values()) if (j.db_id === dbId && j.kind !== 'layout') found = j;
    return found ? this.publicJob(found) : null;
  }

  dbView(db: DbRec): Database {
    const pend = this.pending(db);
    let removed = 0;
    if (db.kind === 'collection') {
      const active = this.activeMembers(db);
      for (const id of db.embedded_ids) if (!active.includes(id)) removed++;
    }
    const names = db.embedded_ids.map((id) => this.find(this.sources, id)?.title ?? id);
    const collectionName =
      db.kind === 'collection'
        ? (this.find(this.collections, String(db.collection_id))?.name ?? '')
        : null;
    const model = this.models.find((m) => m.name === db.model);
    return {
      id: db.id,
      title: db.title,
      description: db.description,
      tags: db.tags,
      kind: db.kind,
      collection_id: db.collection_id,
      model: db.model,
      model_digest: `${db.model}@${model?.digest ?? '0'}`,
      chunking: db.chunking,
      dimension: db.dimension,
      pinned: db.pinned,
      sort_order: db.sort_order,
      created_at: db.created_at,
      deleted_at: null,
      member_count: db.embedded_ids.length,
      chunk_count: db.chunk_count,
      out_of_date: pend.length > 0,
      passages_out_of_date: passagesOutOfDate(this, db.id, db.embedded_ids),
      options: {
        hide_names: db.options?.hide_names ?? false,
        clustering: db.options?.clustering ?? false,
      },
      pending_members: pend.length,
      removed_members: removed,
      latest_job: this.latestJob(db.id),
      source_titles: names,
      collection_name: collectionName,
    };
  }

  private validChunking(ch: unknown): ch is Chunking {
    if (!ch || typeof ch !== 'object') return false;
    const c = ch as Record<string, unknown>;
    if (c.mode === 'paragraph') return Object.keys(c).length === 1;
    return (
      c.mode === 'sentences' &&
      Object.keys(c).length === 2 &&
      isNum(c.size) &&
      Math.trunc(c.size) >= 1 &&
      Math.trunc(c.size) <= 50
    );
  }

  busy(dbId: string): string {
    for (const [id, j] of this.jobs)
      if (j.db_id === dbId && j.kind !== 'layout' && ['queued', 'running'].includes(j.status))
        return id;
    return '';
  }

  private databasesRoute(method: string, seg: string[], query: Query, body: Body): MockResponse {
    if (seg.length === 1 && method === 'GET') {
      const q = str(query.q).toLowerCase();
      const tag = str(query.tag);
      const out: Database[] = [];
      for (const db of this.databases) {
        const d = this.dbView(db);
        if (q !== '' && !`${d.title} ${d.description}`.toLowerCase().includes(q)) continue;
        if (tag !== '' && !d.tags.includes(tag)) continue;
        out.push(d);
      }
      out.sort((a, b) =>
        a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : a.sort_order - b.sort_order,
      );
      return this.ok({ databases: out });
    }
    if (seg.length === 1 && method === 'POST') return this.createDb(body);
    if (seg.length >= 2) {
      const db = this.find(this.databases, seg[1]!);
      if (!db) return this.nf('database', seg[1]);
      if (seg.length === 2 && method === 'GET') return this.ok({ database: this.dbView(db) });
      if (seg.length === 2 && method === 'PATCH') {
        for (const k of Object.keys(body)) {
          if (!['title', 'description', 'tags', 'pinned', 'sort_order'].includes(k))
            return this.bad(`Unknown field: ${k}.`);
        }
        if ('title' in body && str(body.title).trim() === '')
          return this.bad('title must be text of 1–200 characters.', 'title');
        if ('pinned' in body && typeof body.pinned !== 'boolean')
          return this.bad('pinned must be true or false.');
        const target = db as unknown as Record<string, unknown>;
        for (const k of ['title', 'description', 'tags', 'pinned', 'sort_order'])
          if (k in body) target[k] = body[k];
        return this.ok({ database: this.dbView(db) });
      }
      if (seg.length === 2 && method === 'DELETE')
        return this.trashDelete('db', this.databases, db, db.title);
      if (seg.length === 3 && seg[2] === 'sources' && method === 'POST') {
        if ('model' in body || 'chunking' in body || 'collection_id' in body)
          return this.err(
            'db_settings_fixed',
            'Adding to a database always uses its own model and chunking.',
            422,
          );
        if (db.kind !== 'sources')
          return this.err(
            'collection_database_rejects_sources',
            'A collection database can only be extended through its collection.',
            409,
          );
        const requested = body.source_ids;
        if (!Array.isArray(requested) || requested.length === 0)
          return this.bad('source_ids must be a non-empty list of source ids.', 'source_ids');
        const ids: string[] = [];
        const dup: string[] = [];
        for (const raw of requested) {
          const id = String(raw);
          const s = this.find(this.sources, id);
          if (!s) return this.nf('source', id);
          if (s.status === 'missing')
            return this.err(
              'source_missing',
              'A selected source file is missing. Relink it first.',
              409,
              { source_id: id },
            );
          if (db.embedded_ids.includes(id)) dup.push(id);
          else if (!ids.includes(id)) ids.push(id);
        }
        if (dup.length > 0)
          return this.err(
            'source_already_in_database',
            'Some sources are already in this database.',
            409,
            { source_ids: dup },
          );
        if (this.busy(db.id) !== '')
          return this.err('database_busy', 'This database is still embedding.', 409, {
            job_id: this.busy(db.id),
          });
        return this.startJob('add', db.id, ids);
      }
      if (seg.length === 3 && seg[2] === 'rebuild' && method === 'POST') {
        for (const k of Object.keys(body))
          if (k !== 'options') return this.bad(`Unknown field: ${k}.`);
        const wanted = this.buildOptions(body.options);
        if ('error' in wanted) return wanted.error;
        const now = db.options ?? { hide_names: false, clustering: false };
        if (wanted.ok.hide_names === now.hide_names && wanted.ok.clustering === now.clustering)
          return this.err(
            'options_unchanged',
            'This database is already built with these options.',
            409,
          );
        if (wanted.ok.clustering && !this.clusteringModels.has(db.model))
          return this.err(
            'clustering_not_supported',
            `${db.model} has no clustering instruction, so it cannot make the second set of vectors.`,
            422,
            { model: db.model },
          );
        if (this.busy(db.id) !== '')
          return this.err('database_busy', 'This database is still embedding.', 409, {
            job_id: this.busy(db.id),
          });
        if (db.embedded_ids.length === 0)
          return this.err('database_empty', 'This database has no embedded chunks yet.', 409);
        return this.startJob('embed_changes', db.id, [...db.embedded_ids], false, wanted.ok);
      }
      if (seg.length === 3 && seg[2] === 'embed-changes' && method === 'POST') {
        if (db.kind !== 'collection')
          return this.err(
            'embed_changes_needs_collection',
            'Only a collection database can embed changes.',
            409,
          );
        const pend = this.pending(db);
        if (pend.length === 0)
          return this.err(
            'database_up_to_date',
            'This database already contains every collection member.',
            409,
          );
        if (this.busy(db.id) !== '')
          return this.err('database_busy', 'This database is still embedding.', 409, {
            job_id: this.busy(db.id),
          });
        return this.startJob('embed_changes', db.id, pend);
      }
      if (seg.length === 3 && seg[2] === 'facets' && method === 'GET') return this.facets(db);
      if (seg.length === 3 && seg[2] === 'chunks' && method === 'GET')
        return this.chunkList(db, query);
      if (seg.length === 3 && seg[2] === 'regions' && method === 'GET')
        return this.regionsRoute(db, str(query.grouping, 'source'));
      if (seg.length === 3 && seg[2] === 'keywords' && method === 'POST')
        return this.keywordsRoute(db, body);
      if (seg.length === 3 && seg[2] === 'map' && method === 'GET')
        return this.mapRoute(
          db,
          str(query.edges, 'true') !== 'false',
          str(query.layout, 'auto'),
          str(query.grouping, 'source'),
        );
      if (seg.length === 3 && seg[2] === 'query' && method === 'POST') {
        const run = this.runQuery(
          db,
          body.query,
          body.top_n ?? 10,
          body.per_source ?? false,
          body.include_all_scores ?? false,
          body.diversify ?? false,
          body.only_sources,
          body.must_contain,
        );
        return 'ok' in run ? this.ok(run.ok) : run.error;
      }
    }
    return this.err('not_found', 'No such database route.', 404);
  }

  private createDb(body: Body): MockResponse {
    for (const k of Object.keys(body)) {
      if (
        ![
          'title',
          'description',
          'tags',
          'model',
          'chunking',
          'source_ids',
          'collection_id',
          'options',
        ].includes(k)
      )
        return this.bad(`Unknown field: ${k}.`);
    }
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (title === '') return this.bad('title must be text of 1–200 characters.', 'title');
    const hasSources = body.source_ids !== undefined && body.source_ids !== null;
    const hasCollection = body.collection_id !== undefined && body.collection_id !== null;
    if (hasSources === hasCollection)
      return this.bad('Give either source_ids or collection_id, not both.');
    if (typeof body.model !== 'string') return this.bad('model is required.', 'model');
    const modelInfo = this.models.find((m) => m.name === body.model);
    if (!modelInfo)
      return this.err('model_not_configured', 'Choose a configured local embedding model.', 422, {
        model: body.model,
      });
    if (!this.validChunking(body.chunking))
      return this.bad(
        'chunking must be {"mode":"paragraph"} or {"mode":"sentences","size":N} with 1 ≤ N ≤ 50.',
        'chunking',
      );
    const options = this.buildOptions(body.options);
    if ('error' in options) return options.error;
    if (options.ok.clustering && !this.clusteringModels.has(modelInfo.name))
      return this.err(
        'clustering_not_supported',
        `${modelInfo.name} has no clustering instruction, so it cannot make the second set of vectors.`,
        422,
        { model: modelInfo.name },
      );
    if (!this.ollamaOk)
      return this.err(
        'ollama_unavailable',
        'Ollama is not reachable on the local loopback service.',
        503,
      );
    const ids: string[] = [];
    if (hasCollection) {
      const c = this.find(this.collections, String(body.collection_id));
      if (!c) return this.nf('collection', String(body.collection_id));
      for (const id of c.member_ids) if (this.find(this.sources, id)) ids.push(id);
      if (ids.length === 0)
        return this.err('empty_collection', 'That collection has no sources to embed.', 409);
    } else {
      if (!Array.isArray(body.source_ids) || body.source_ids.length === 0)
        return this.bad('source_ids must be a non-empty list of source ids.', 'source_ids');
      for (const raw of body.source_ids) {
        const id = String(raw);
        if (!this.find(this.sources, id)) return this.nf('source', id);
        if (!ids.includes(id)) ids.push(id);
      }
    }
    const db: DbRec = {
      id: this.id('edb'),
      title,
      description: str(body.description),
      tags: (body.tags as string[]) ?? [],
      kind: hasCollection ? 'collection' : 'sources',
      collection_id: hasCollection ? String(body.collection_id) : null,
      model: body.model,
      chunking: body.chunking,
      dimension: modelInfo.dimension,
      pinned: false,
      sort_order: this.databases.length,
      chunk_count: 0,
      embedded_ids: [],
      created_at: this.stamp(),
      building: true,
      ...(options.ok.hide_names || options.ok.clustering ? { options: options.ok } : {}),
    };
    this.databases.push(db);
    return this.startJob('create', db.id, ids);
  }

  /** The build options of a request: absent means neither; anything but two booleans is refused (as the engine does). */
  buildOptions(value: unknown): { ok: BuildOptions } | { error: MockResponse } {
    if (value === undefined || value === null)
      return { ok: { hide_names: false, clustering: false } };
    const bad = () =>
      ({
        error: this.bad(
          'options must be {"hide_names": true or false, "clustering": true or false}.',
          'options',
        ),
      }) as const;
    if (typeof value !== 'object' || Array.isArray(value)) return bad();
    const o = value as Record<string, unknown>;
    for (const [k, v] of Object.entries(o))
      if (!['hide_names', 'clustering'].includes(k) || typeof v !== 'boolean') return bad();
    return { ok: { hide_names: o.hide_names === true, clustering: o.clustering === true } };
  }

  /** What the options cost (the second set embeds every passage again), as the real estimate says it. */
  estimateCost(model: unknown, passages: number, options: BuildOptions): Record<string, unknown> {
    const dimension = this.models.find((m) => m.name === model)?.dimension;
    const passes = options.clustering ? 2 : 1;
    return {
      embedding_passes: passes,
      hide_names: options.hide_names,
      vector_bytes: dimension ? passages * dimension * 4 * passes : null,
    };
  }

  startJob(
    kind: string,
    dbId: string,
    ids: string[],
    refresh = false,
    rebuild?: BuildOptions,
  ): MockResponse {
    const job: JobRec = {
      id: this.id('job'),
      kind,
      db_id: dbId,
      status: 'queued',
      progress: 0,
      stage: 'queued',
      created_ms: this.now(),
      created_at: this.stamp(),
      started_at: null,
      finished_at: null,
      updated_at: this.stamp(),
      source_ids: ids,
      ...(refresh ? { refresh: true } : {}),
      ...(rebuild ? { rebuild } : {}),
      error: null,
    };
    this.jobs.set(job.id, job);
    return this.ok(
      { database: this.dbView(this.find(this.databases, dbId)!), job: this.publicJob(job) },
      202,
    );
  }

  private publicJob(job: JobRec): EmbeddingJob {
    if (job.kind === 'layout') {
      const done = job.status === 'completed' ? 100 : Math.trunc(job.progress * 100);
      return {
        id: job.id,
        db_id: job.db_id,
        kind: job.kind,
        status: job.status as EmbeddingJob['status'],
        progress: {
          stage: job.stage,
          completed: done,
          total: 100,
          ...(job.mode ? { mode: job.mode } : {}),
        },
        error: job.error,
        created_at: job.created_at,
        started_at: job.started_at,
        finished_at: job.finished_at,
        updated_at: job.updated_at,
      };
    }
    const total = job.source_ids.length;
    const done = job.status !== 'completed' ? Math.trunc(job.progress * total) : total;
    return {
      id: job.id,
      db_id: job.db_id,
      kind: job.kind,
      status: job.status as EmbeddingJob['status'],
      progress: {
        stage: job.stage,
        completed: done,
        total,
        ...(job.rebuild ? { rebuild: job.rebuild } : {}),
      },
      error: job.error,
      created_at: job.created_at,
      started_at: job.started_at,
      finished_at: job.finished_at,
      updated_at: job.updated_at,
    };
  }

  private advance(job: JobRec): void {
    if (!['queued', 'running'].includes(job.status)) return;
    if (job.status === 'queued') {
      job.status = 'running';
      job.started_at = this.stamp();
    }
    const layout = job.kind === 'layout';
    const p = Math.min(
      1,
      Math.max(
        0,
        (this.now() - job.created_ms) / Math.max(layout ? this.layoutMs : this.jobDurationMs, 1),
      ),
    );
    job.progress = p;
    const total = job.source_ids.length;
    const idx = Math.min(Math.trunc(p * total), total - 1);
    job.stage = layout
      ? p < 0.35
        ? 'neighbours'
        : p < 0.85
          ? 'layout_3d'
          : 'layout_2d'
      : p === 0
        ? 'starting'
        : `embedding ${this.find(this.sources, job.source_ids[idx] ?? '')?.title ?? ''}`;
    job.updated_at = this.stamp();
    if (p >= 1) {
      job.status = 'completed';
      job.stage = 'complete';
      if (layout) this.layoutReady.add(this.layoutKey(job.db_id, job.mode));
      job.finished_at = this.stamp();
      const db = this.find(this.databases, job.db_id);
      if (db) {
        delete db.building;
        for (const id of job.source_ids)
          if (!db.embedded_ids.includes(id)) db.embedded_ids.push(id);
        markPassagesCurrent(this, db.id, job.source_ids);
        if (job.rebuild) {
          db.options = job.rebuild;
          this.layoutReady.delete(this.layoutKey(db.id));
          this.layoutReady.delete(this.layoutKey(db.id, 'theme'));
          this.regionCache.clear();
        } else if (!job.refresh) db.chunk_count += 40 * total;
      }
    }
  }

  private jobsRoute(method: string, seg: string[]): MockResponse {
    if (seg.length !== 2) return this.err('not_found', 'No such job route.', 404);
    const job = this.jobs.get(seg[1]!);
    if (!job) return this.err('job_not_found', 'No such job.', 404);
    if (method === 'DELETE') {
      if (['queued', 'running'].includes(job.status)) {
        job.status = 'cancelled';
        job.finished_at = this.stamp();
        job.error = { code: 'job_cancelled', message: 'The job was cancelled.' };
        if (job.kind === 'layout') this.layoutHalted.add(this.layoutKey(job.db_id, job.mode));
        const db = this.find(this.databases, job.db_id);
        if (db?.building && job.kind === 'create')
          this.databases.splice(this.databases.indexOf(db), 1);
      }
      return this.ok({ job: this.publicJob(job) });
    }
    this.advance(job);
    return this.ok({ job: this.publicJob(job) });
  }

  // ------------------------------------------------------------------ chunks and map
  private effectiveChunks(db: DbRec): number {
    if (db.embedded_ids.length === 0) return 0;
    return this.mapPoints > 0 ? this.mapPoints : Math.min(db.chunk_count, MAX_CHUNKS);
  }

  private chunkAt(db: DbRec, i: number): Chunk {
    const ids = db.embedded_ids;
    const n = Math.max(ids.length, 1);
    const sid = ids.length > 0 ? ids[i % n]! : '';
    const seq = Math.floor(i / n);
    const at = (i * 7 + seq) % POOL.length;
    // Every fifth passage runs on for three sentences, so Observe's Compare cards meet text that needs Show more.
    const text =
      seq % 5 === 2
        ? [POOL[at]!, POOL[(at + 2) % POOL.length]!, POOL[(at + 4) % POOL.length]!].join(' ')
        : POOL[at]!;
    return {
      id: `chk_${db.id}_${pad(i, 3)}`,
      db_id: db.id,
      source_id: sid,
      seq,
      global_seq: i,
      text,
      char_start: seq * 100,
      char_end: seq * 100 + text.length,
      page_start: null,
      page_end: null,
      section_label: null,
    };
  }

  private chunkList(db: DbRec, query: Query): MockResponse {
    const offset = Math.trunc(Number(query.offset ?? 0));
    const limit = Math.trunc(Number(query.limit ?? 100));
    const total = db.chunk_count;
    const rows: Chunk[] = [];
    for (let i = offset; i < Math.min(total, offset + limit); i++) rows.push(this.chunkAt(db, i));
    return this.ok({ db_id: db.id, total, offset, limit, chunks: rows });
  }

  private chunkRoute(seg: string[]): MockResponse {
    if (seg.length !== 2 || !seg[1]!.startsWith('chk_')) return this.nf('chunk', seg[1] ?? '');
    const raw = seg[1]!.slice(4);
    const cut = raw.lastIndexOf('_');
    const db = cut > 0 ? this.find(this.databases, raw.slice(0, cut)) : undefined;
    const i = cut > 0 ? Number.parseInt(raw.slice(cut + 1), 10) : -1;
    if (!db || !(i >= 0) || i >= db.chunk_count) return this.nf('chunk', seg[1]);
    const c = this.chunkAt(db, i);
    const s = this.find(this.sources, c.source_id);
    const n = Math.max(db.embedded_ids.length, 1);
    const full: ChunkFull = {
      ...c,
      source_snapshot: {
        title: s?.title ?? '',
        authors: s?.authors ?? [],
        tags: s?.tags ?? [],
        metadata: s?.metadata ?? {},
      },
      vector_batch: 'bat_mock0001',
      vector_row: c.seq,
      neighbours: {
        previous_id: c.seq === 0 ? null : this.chunkAt(db, i - n).id,
        next_id: i + n < db.chunk_count ? this.chunkAt(db, i + n).id : null,
        global_previous_id: i === 0 ? null : this.chunkAt(db, i - 1).id,
        global_next_id: i + 1 < db.chunk_count ? this.chunkAt(db, i + 1).id : null,
      },
    };
    return this.ok({ chunk: full });
  }

  /** The state of a database's similarity layout for the map: ready, computing (with its job), or unavailable. */
  private layoutKey(dbId: string, mode?: string): string {
    return mode === 'theme' ? `${dbId}:theme` : dbId;
  }

  /** Group by theme needs two sources to mean anything (the engine says so with a 409). */
  private themeRefusal(db: DbRec, grouping: string): MockResponse | null {
    if (grouping !== 'source' && grouping !== 'theme')
      return this.err('invalid_request', 'grouping must be source or theme.', 422);
    if (grouping === 'theme' && db.embedded_ids.length < 2)
      return this.err(
        'theme_needs_sources',
        'Group by theme needs at least two sources: with one, there is no book flavour to set aside.',
        409,
      );
    return null;
  }

  private layoutState(
    db: DbRec,
    count: number,
    request: string,
    grouping = 'source',
  ): { status: string; job: string | null } {
    const key = this.layoutKey(db.id, grouping);
    const mode = grouping === 'theme' ? 'theme' : undefined;
    if (count < MOCK_MIN_LAYOUT) return { status: 'unavailable', job: null };
    if (this.layoutReady.has(key)) return { status: 'ready', job: null };
    for (const j of this.jobs.values()) {
      if (j.db_id !== db.id || j.kind !== 'layout' || j.mode !== mode) continue;
      this.advance(j);
      if (j.status === 'completed') return { status: 'ready', job: null };
      if (['queued', 'running'].includes(j.status)) return { status: 'computing', job: j.id };
    }
    if (request === 'umap') this.layoutHalted.delete(key);
    if (this.layoutHalted.has(key)) return { status: 'unavailable', job: null };
    if (request === 'pca') return { status: 'unavailable', job: null };
    if (this.layoutMs <= 0) {
      this.layoutReady.add(key);
      return { status: 'ready', job: null };
    }
    const started = this.startJob('layout', db.id, []);
    const id = (started.body as { job: { id: string } }).job.id;
    if (mode) this.jobs.get(id)!.mode = mode;
    return { status: 'computing', job: id };
  }

  /**
   * "Similar together": passages with the same text sit in the same blob, blobs spread around a ring. The mock has
   * no embeddings, so this stands in for UMAP the way the engine's cluster-shaped layout would look.
   */
  private blobOf(c: Chunk, themed: boolean): number {
    // Group by theme: the blobs follow what a passage is about, not which book it comes from (the mock stands in with
    // the passage's own position, so the same blob holds passages of several sources).
    return themed ? (c.seq * 5 + 3) % POOL.length : (c.global_seq * 7 + c.seq) % POOL.length;
  }

  private similarPoint(c: Chunk, themed = false): [number, number, number] {
    const blob = this.blobOf(c, themed);
    const turn = (blob / POOL.length) * Math.PI * 2;
    const jit = (axis: string) => ((hashString(`${c.id}|${axis}`) % 1000) / 1000 - 0.5) * 0.7;
    return [
      Math.cos(turn) * 2.4 + jit('x'),
      Math.sin(turn) * 2.4 + jit('y'),
      ((blob % 3) - 1) * 1.1 + jit('z'),
    ];
  }

  /** GET /databases/{id}/facets: the database's live sources (not in the trash) and their fields. */
  private facets(db: DbRec): MockResponse {
    const m = this.effectiveChunks(db);
    const counts = new Map<string, number>();
    for (let i = 0; i < m; i++) {
      const sid = this.chunkAt(db, i).source_id;
      counts.set(sid, (counts.get(sid) ?? 0) + 1);
    }
    const sources = db.embedded_ids
      .map((id) => this.find(this.sources, id))
      .filter((s): s is SourceRec => Boolean(s))
      .map((s) => ({
        id: s.id,
        title: s.title,
        authors: s.authors,
        tags: s.tags,
        metadata: s.metadata,
        chunk_count: counts.get(s.id) ?? 0,
      }));
    return this.ok(buildFacets(db.id, sources));
  }

  private mapRoute(
    db: DbRec,
    withEdges: boolean,
    layout = 'auto',
    grouping = 'source',
  ): MockResponse {
    if (!['auto', 'umap', 'pca'].includes(layout))
      return this.err('invalid_request', 'layout must be auto, umap or pca.', 422);
    const refused = this.themeRefusal(db, grouping);
    if (refused) return refused;
    const count = this.effectiveChunks(db);
    const state = this.layoutState(db, count, layout, grouping);
    const similar = layout !== 'pca' && state.status === 'ready';
    const themed = grouping === 'theme';
    const points = [];
    for (let i = 0; i < count; i++) {
      const c = this.chunkAt(db, i);
      const a = i * 0.7 + (themed ? 1.3 : 0);
      const [x, y, z] = similar
        ? this.similarPoint(c, themed)
        : [
            Math.cos(a) * (1 + (themed ? (i % 7) * 0.3 : i * 0.05)),
            Math.sin(a) * (1 + (themed ? (i % 7) * 0.3 : i * 0.05)),
            Math.sin(a * 0.5),
          ];
      points.push({ chunk_id: c.id, x, y, z, source_id: c.source_id, seq: c.seq });
    }
    const out: Record<string, unknown> = {
      db_id: db.id,
      chunk_count: count,
      model: db.model,
      cached: false,
      points,
      layout: similar ? 'umap' : 'pca',
      layout_status: state.status,
      layout_job_id: state.job,
      grouping,
    };
    if (withEdges) {
      const edges: [number, number][] = [];
      for (let i = 0; i < count; i++)
        for (const k of [1, 2, 3]) if (i + k < count) edges.push([i, i + k]);
      out.edges = edges;
      out.k = 3;
    }
    return this.ok(out);
  }

  // ------------------------------------------------------------------ regions
  /**
   * Regions for the synthetic blobs of the similarity layout: each fine region is one blob, each coarse region a pair
   * of neighbouring blobs. The mock has no embeddings, so outlines are circles around the blobs and the words are
   * written by hand. `null` until the layout is ready (it shares the map's layout state).
   */
  private regionsFor(db: DbRec, grouping = 'source'): MockRegions | null {
    const count = this.effectiveChunks(db);
    const themed = grouping === 'theme';
    if (count < MOCK_MIN_LAYOUT || this.layoutState(db, count, 'auto', grouping).status !== 'ready')
      return null;
    const key = this.layoutKey(db.id, grouping);
    const cache = this.regionCache.get(key);
    if (cache && cache.count === count) return cache.value;
    const chunks = Array.from({ length: count }, (_, i) => this.chunkAt(db, i));
    const blobOf = (c: Chunk) => this.blobOf(c, themed);
    const pts = chunks.map((c) => this.similarPoint(c, themed));
    const value = buildMockRegions(chunks, pts, blobOf);
    this.regionCache.set(key, { count, value });
    return value;
  }

  private regionsRoute(db: DbRec, grouping = 'source'): MockResponse {
    const refused = this.themeRefusal(db, grouping);
    if (refused) return refused;
    const count = this.effectiveChunks(db);
    const state = this.layoutState(db, count, 'auto', grouping);
    const empty = {
      db_id: db.id,
      chunk_count: count,
      grouping,
      status: state.status,
      job_id: state.job,
      grid: null,
      levels: [],
      regions: [],
      point_region: [],
      point_region_coarse: [],
      points2d: [],
    };
    if (state.status !== 'ready') return this.ok(empty);
    const found = this.regionsFor(db, grouping);
    if (!found) return this.ok({ ...empty, status: 'unavailable' });
    return this.ok({ ...empty, status: 'ready', job_id: null, ...found.payload });
  }

  // ------------------------------------------------------------------ keywords
  /** POST /databases/{id}/keywords: the words a selection uses more than the rest (see mock/keywords.ts). */
  private keywordsRoute(db: DbRec, body: Body): MockResponse {
    const allowed = [
      'region',
      'only_sources',
      'must_contain',
      'group_id',
      'chunk_ids',
      'limit',
      'min_count',
    ];
    const extra = Object.keys(body).filter((k) => !allowed.includes(k));
    if (extra.length > 0)
      return this.err('invalid_request', 'The request contains unsupported fields.', 422, {
        fields: extra,
      });
    const limit = body.limit ?? 30;
    if (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > 100)
      return this.bad('limit must be an integer from 1 to 100.', 'limit');
    const minCount = body.min_count;
    if (
      minCount !== undefined &&
      minCount !== null &&
      (!Number.isInteger(minCount) || (minCount as number) < 1 || (minCount as number) > 1000)
    )
      return this.bad('min_count must be an integer from 1 to 1000.', 'min_count');
    const m = this.effectiveChunks(db);
    if (m === 0)
      return this.err('database_empty', 'This database has no embedded chunks yet.', 409);
    const has = (k: string) => body[k] !== undefined && body[k] !== null;
    const filters = has('only_sources') || has('must_contain');
    const named = [has('region'), filters, has('group_id'), has('chunk_ids')].filter(
      Boolean,
    ).length;
    if (named === 0)
      return this.err(
        'invalid_selection',
        'Choose a selection: a region, filters, a saved group or passages.',
        422,
      );
    if (named > 1 && !(has('region') && filters && !has('group_id') && !has('chunk_ids')))
      return this.err(
        'invalid_selection',
        'Choose one selection: a region (with filters), a saved group or passages.',
        422,
      );
    const texts = Array.from({ length: m }, (_, i) => this.chunkAt(db, i).text);
    const ids = Array.from({ length: m }, (_, i) => this.chunkAt(db, i).id);
    let kind: 'region' | 'filters' | 'group' | 'chunks' = 'filters';
    let rows: boolean[] = Array(m).fill(true);
    if (has('group_id')) {
      kind = 'group';
      const g = this.find(this.groups, String(body.group_id));
      if (!g) return this.nf('group', String(body.group_id));
      if (g.db_id !== db.id)
        return this.err('invalid_selection', 'That group belongs to another database.', 422);
      const mine = new Set(g.stored_members.filter((x) => !x.excluded).map((x) => x.chunk_id));
      rows = ids.map((id) => mine.has(id));
    } else if (has('chunk_ids')) {
      kind = 'chunks';
      const list = body.chunk_ids;
      if (!Array.isArray(list) || list.some((x) => typeof x !== 'string'))
        return this.err('invalid_selection', 'chunk_ids must be a list of passage ids.', 422);
      const known = new Set(ids);
      const unknown = (list as string[]).filter((x) => !known.has(x));
      if (unknown.length > 0)
        return this.err('unknown_passage', 'Some passages are not in this database.', 422, {
          passage_ids: unknown.slice(0, 20),
        });
      const chosen = new Set(list as string[]);
      rows = ids.map((id) => chosen.has(id));
    } else {
      if (has('region')) {
        kind = 'region';
        const sel = body.region as Record<string, unknown>;
        if (!sel || typeof sel !== 'object' || (sel.level !== 'coarse' && sel.level !== 'fine'))
          return this.err('invalid_selection', 'region.level must be coarse or fine.', 422);
        if (!Number.isInteger(sel.region) || (sel.region as number) < 0)
          return this.err('invalid_selection', 'region.region must be a region id.', 422);
        const found = this.regionsFor(db, sel.grouping === 'theme' ? 'theme' : 'source');
        if (!found) return this.err('regions_unavailable', 'The regions are not ready yet.', 409);
        rows = found.point_region_ids(sel.level).map((id) => id === sel.region);
        if (!rows.some(Boolean))
          return this.err(
            'unknown_region',
            'That region no longer exists. Open the Overview again.',
            422,
          );
      }
      if (has('only_sources')) {
        const only = body.only_sources;
        if (!Array.isArray(only) || only.some((x) => typeof x !== 'string' || x === ''))
          return this.bad('only_sources must be a list of source ids.', 'only_sources');
        const unknown = (only as string[]).filter((x) => !db.embedded_ids.includes(x));
        if (unknown.length > 0)
          return this.err('unknown_source', 'Some sources are not in this database.', 422, {
            source_ids: unknown,
          });
        rows = rows.map((v, i) => v && (only as string[]).includes(this.chunkAt(db, i).source_id));
      }
      if (has('must_contain')) {
        const mc = body.must_contain as Record<string, unknown>;
        const text = typeof mc?.text === 'string' ? mc.text.trim().split(/\s+/).join(' ') : '';
        const mode = mc?.mode ?? 'word';
        if (
          !mc ||
          typeof mc !== 'object' ||
          text === '' ||
          text.length > 200 ||
          (mode !== 'word' && mode !== 'phrase')
        )
          return this.err(
            'invalid_must_contain',
            'must_contain needs text of 1–200 characters and a mode of word or phrase.',
            422,
            { field: 'must_contain' },
          );
        rows = rows.map((v, i) => v && mustContainMatches(texts[i]!, { text, mode }));
      }
    }
    const size = rows.filter(Boolean).length;
    const empty = size === 0 || size === m;
    const found = empty
      ? { words: [], selectionWords: 0, restWords: 0 }
      : keynessWords(
          texts,
          rows,
          limit as number,
          typeof minCount === 'number' ? minCount : undefined,
        );
    return this.ok({
      db_id: db.id,
      method: 'weighted_log_odds',
      selection: { kind, passages: size, words: found.selectionWords },
      rest: { passages: m - size, words: found.restWords },
      words: found.words,
    });
  }

  // ------------------------------------------------------------------ observe
  private queryDisplay(spec: QuerySpec): string {
    if (spec.kind === 'text') return `"${spec.text}"`;
    if (spec.kind === 'arithmetic') {
      const parts: string[] = [];
      spec.terms.forEach((t, i) => {
        const w = t.weight ?? 1;
        const num = Math.abs(w);
        const text =
          num === 1
            ? t.text
            : `${Number.isInteger(num) ? num.toFixed(1).replace(/\.0$/, '') : String(num)} × ${t.text}`;
        parts.push(i === 0 ? (w < 0 ? `−${text}` : text) : `${w < 0 ? '− ' : '+ '}${text}`);
      });
      return parts.join(' ');
    }
    if (spec.kind === 'axis') {
      let s = `${spec.negative} ↔ ${spec.positive}`;
      if (spec.anchor !== undefined && spec.anchor !== null) s += `, about "${spec.anchor}"`;
      return s;
    }
    if (spec.kind === 'both') return spec.terms.join(' & ');
    if (spec.kind === 'examples') {
      const n = spec.like.length;
      const s = `like ${n} ${n === 1 ? 'passage' : 'passages'}`;
      return spec.unlike && spec.unlike.length > 0 ? `${s}, not ${spec.unlike.length}` : s;
    }
    if (spec.kind === 'contrast') {
      const names = (ids: string[]) =>
        ids.map((id) => this.find(this.sources, id)?.title ?? id).join(', ');
      return `distinctive passages: ${names(spec.target)} vs ${spec.against && spec.against.length > 0 ? names(spec.against) : 'the rest'}`;
    }
    if (spec.kind === 'region')
      return spec.label ? `region: ${spec.label}` : `region ${spec.region}`;
    if (spec.kind === 'bridge') {
      if (!spec.between) return 'bridges between regions';
      const names = spec.between.map((r, k) => spec.labels?.[k]?.trim() || `region ${r}`);
      return `bridges between ${names[0]} and ${names[1]}`;
    }
    const s = `outliers (${spec.scope === 'book' ? 'compared with the whole source' : 'compared with nearby passages'})`;
    return spec.near ? `${s} about "${spec.near}"` : s;
  }

  runQuery(
    db: DbRec,
    raw: unknown,
    topNRaw: unknown,
    perSourceRaw: unknown,
    includeAll: unknown = false,
    diversifyRaw: unknown = false,
    onlyRaw: unknown = null,
    mustRaw: unknown = null,
  ): Run {
    const e = (r: MockResponse): Run => ({ error: r });
    if (!isNum(topNRaw) || Math.trunc(topNRaw) < 1 || Math.trunc(topNRaw) > 100)
      return e(this.bad('top_n must be an integer from 1 to 100.', 'top_n'));
    if (typeof perSourceRaw !== 'boolean') return e(this.bad('per_source must be true or false.'));
    if (typeof includeAll !== 'boolean')
      return e(this.bad('include_all_scores must be true or false.'));
    if (typeof diversifyRaw !== 'boolean') return e(this.bad('diversify must be true or false.'));
    // Filters (Observe update): only_sources and must_contain narrow the candidates before top N.
    let only: string[] | null = null;
    if (onlyRaw !== null && onlyRaw !== undefined) {
      if (!Array.isArray(onlyRaw) || onlyRaw.some((x) => typeof x !== 'string' || x === ''))
        return e(this.bad('only_sources must be a list of source ids.', 'only_sources'));
      only = [...new Set(onlyRaw as string[])];
      const unknown = only.filter((id) => !db.embedded_ids.includes(id));
      if (unknown.length > 0)
        return e(
          this.err('unknown_source', 'Some sources are not in this database.', 422, {
            source_ids: unknown,
          }),
        );
    }
    let must: { text: string; mode: string } | null = null;
    if (mustRaw !== null && mustRaw !== undefined) {
      const mc = mustRaw as Record<string, unknown>;
      const text = typeof mc?.text === 'string' ? mc.text.trim().split(/\s+/).join(' ') : '';
      const mode = mc?.mode ?? 'word';
      const badKey =
        mc && typeof mc === 'object' && Object.keys(mc).some((k) => k !== 'text' && k !== 'mode');
      if (
        !mc ||
        typeof mc !== 'object' ||
        Array.isArray(mc) ||
        text === '' ||
        text.length > 200 ||
        badKey ||
        (mode !== 'word' && mode !== 'phrase')
      )
        return e(
          this.err(
            'invalid_must_contain',
            'must_contain needs text of 1–200 characters and a mode of word or phrase.',
            422,
            { field: 'must_contain' },
          ),
        );
      must = { text, mode };
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      return e(this.bad('query must be an object.'));
    const r = raw as Record<string, unknown>;
    let spec: QuerySpec;
    let regionMembers: Set<number> | null = null;
    let bridgeInfo: Map<number, MockBridge> | null = null;
    switch (r.kind) {
      case 'text':
        if (typeof r.text !== 'string' || r.text.trim() === '')
          return e(this.bad('text must be text of 1–2000 characters.', 'text'));
        spec = { kind: 'text', text: r.text };
        break;
      case 'arithmetic': {
        if (!Array.isArray(r.terms) || r.terms.length === 0)
          return e(this.err('invalid_arithmetic', 'Use 1–8 terms.', 422));
        const terms: { text: string; weight: number }[] = [];
        for (const t of r.terms as Record<string, unknown>[]) {
          const weight = t && typeof t === 'object' && 'weight' in t ? Number(t.weight) : 1;
          if (!t || typeof t !== 'object' || str(t.text).trim() === '' || weight === 0)
            return e(
              this.err('invalid_arithmetic', 'Each term needs text and a non-zero weight.', 422),
            );
          terms.push({ text: String(t.text), weight });
        }
        spec = { kind: 'arithmetic', terms };
        break;
      }
      case 'axis': {
        if (str(r.negative).trim() === '' || str(r.positive).trim() === '')
          return e(this.bad('negative and positive are required.'));
        spec = { kind: 'axis', negative: String(r.negative), positive: String(r.positive) };
        if (r.anchor !== undefined && r.anchor !== null) spec.anchor = String(r.anchor);
        break;
      }
      case 'both': {
        const terms = r.terms;
        if (
          !Array.isArray(terms) ||
          terms.length < 2 ||
          terms.length > 4 ||
          terms.some((t) => typeof t !== 'string' || t.trim() === '')
        )
          return e(this.err('invalid_query', 'Use 2–4 terms.', 422));
        spec = { kind: 'both', terms: (terms as string[]).map(String) };
        break;
      }
      case 'examples': {
        const ids = (v: unknown, low: number): string[] | null =>
          Array.isArray(v) &&
          v.length >= low &&
          v.length <= 20 &&
          v.every((x) => typeof x === 'string' && x !== '')
            ? [...new Set(v as string[])]
            : null;
        const like = ids(r.like, 1);
        const unlike = r.unlike === undefined ? [] : ids(r.unlike, 0);
        if (!like || !unlike) return e(this.err('invalid_query', 'like needs 1–20 ids.', 422));
        const valid = new Set<string>();
        for (let i = 0; i < this.effectiveChunks(db); i++) valid.add(this.chunkAt(db, i).id);
        const unknown = [...like, ...unlike].filter((x) => !valid.has(x));
        if (unknown.length > 0)
          return e(
            this.err('unknown_passage', 'Some passages are not in this database.', 422, {
              passage_ids: unknown,
            }),
          );
        spec = { kind: 'examples', like };
        if (unlike.length > 0) spec.unlike = unlike;
        break;
      }
      case 'contrast': {
        const bad = (msg: string) => e(this.err('invalid_contrast', msg, 422));
        const list = (v: unknown): string[] | null =>
          Array.isArray(v) && v.every((x) => typeof x === 'string' && x !== '')
            ? [...new Set(v as string[])]
            : null;
        const target = list(r.target);
        if (!target || target.length === 0) return bad('Choose at least one source to contrast.');
        const against = r.against === undefined || r.against === null ? null : list(r.against);
        if (r.against !== undefined && r.against !== null && (!against || against.length === 0))
          return bad('against must be a non-empty list of sources.');
        const known = new Set(db.embedded_ids);
        if ([...target, ...(against ?? [])].some((x) => !known.has(x)))
          return bad('Some sources are not in this database.');
        if (against?.some((x) => target.includes(x)))
          return bad('A source cannot be on both sides of a contrast.');
        if (!against && db.embedded_ids.every((x) => target.includes(x)))
          return bad('There is nothing to contrast against.');
        spec = { kind: 'contrast', target };
        if (against) spec.against = against;
        break;
      }
      case 'surprise': {
        if (r.scope !== 'neighbours' && r.scope !== 'book')
          return e(this.err('invalid_query', 'scope must be neighbours or book.', 422));
        spec = { kind: 'surprise', scope: r.scope };
        if (r.near !== undefined && r.near !== null) {
          if (typeof r.near !== 'string' || r.near.trim() === '')
            return e(this.bad('near must be text of 1–500 characters.', 'near'));
          spec.near = r.near;
        }
        break;
      }
      case 'region': {
        if (r.level !== 'coarse' && r.level !== 'fine')
          return e(this.err('invalid_query', 'level must be coarse or fine.', 422));
        if (!Number.isInteger(r.region) || (r.region as number) < 0)
          return e(this.err('invalid_query', 'region must be a region id.', 422));
        if (![undefined, null, 'source', 'theme'].includes(r.grouping as string | null | undefined))
          return e(this.err('invalid_query', 'grouping must be source or theme.', 422));
        const found = this.regionsFor(db, r.grouping === 'theme' ? 'theme' : 'source');
        if (!found)
          return e(this.err('regions_unavailable', 'The regions are not ready yet.', 409));
        const mine = found.point_region_ids(r.level).map((id) => id === r.region);
        if (!mine.some(Boolean))
          return e(
            this.err(
              'unknown_region',
              'That region no longer exists. Open the Overview again.',
              422,
            ),
          );
        spec = {
          kind: 'region',
          level: r.level,
          region: r.region as number,
          ...(r.grouping === 'theme' ? { grouping: 'theme' } : {}),
        };
        if (typeof r.label === 'string' && r.label.trim() !== '') spec.label = r.label.trim();
        regionMembers = new Set(mine.flatMap((v, i) => (v ? [i] : [])));
        break;
      }
      case 'bridge': {
        const extra = Object.keys(r).filter(
          (k) => !['kind', 'level', 'between', 'labels', 'grouping'].includes(k),
        );
        if (extra.length > 0)
          return e(
            this.err('invalid_request', 'The request contains unsupported fields.', 422, {
              fields: extra,
            }),
          );
        const level = r.level ?? 'fine';
        if (level !== 'coarse' && level !== 'fine')
          return e(this.err('invalid_query', 'level must be coarse or fine.', 422));
        if (![undefined, null, 'source', 'theme'].includes(r.grouping as string | null | undefined))
          return e(this.err('invalid_query', 'grouping must be source or theme.', 422));
        let between: [number, number] | undefined;
        if (r.between !== undefined && r.between !== null) {
          const b = r.between;
          if (
            !Array.isArray(b) ||
            b.length !== 2 ||
            b.some((x) => !Number.isInteger(x) || (x as number) < 0) ||
            b[0] === b[1]
          )
            return e(this.err('invalid_query', 'between must be two different region ids.', 422));
          between = [b[0] as number, b[1] as number];
        }
        spec = { kind: 'bridge', level, ...(r.grouping === 'theme' ? { grouping: 'theme' } : {}) };
        if (between) {
          spec.between = between;
          const l = r.labels;
          if (l !== undefined && l !== null) {
            if (!Array.isArray(l) || l.length !== 2 || l.some((t) => typeof t !== 'string'))
              return e(this.err('invalid_query', 'labels must be two names.', 422));
            spec.labels = [String(l[0]).trim(), String(l[1]).trim()];
          }
        }
        const found = this.regionsFor(db, r.grouping === 'theme' ? 'theme' : 'source');
        if (!found)
          return e(this.err('regions_unavailable', 'The regions are not ready yet.', 409));
        if (between && !between.every((id) => found.point_region_ids(level).includes(id)))
          return e(
            this.err(
              'unknown_region',
              'That region no longer exists. Open the Overview again.',
              422,
            ),
          );
        bridgeInfo = found.bridges(level, between);
        break;
      }
      default:
        return e(
          this.err(
            'invalid_query',
            'query.kind must be text, arithmetic, axis, both, examples, contrast, surprise, region or bridge.',
            422,
          ),
        );
    }
    const topN = Math.trunc(topNRaw);
    const display = this.queryDisplay(spec);
    const m = this.effectiveChunks(db);
    const sourceOf = (i: number) => this.chunkAt(db, i).source_id;
    const hash01 = (key: string) => (hashString(key) % 1000) / 1000;
    const scored: { i: number; score: number; axis: number; terms?: number[] }[] = [];
    const allScores: number[] = [];
    // Which passages may be ranked at all, and (for surprise) which have neighbours.
    const perSourceCount = new Map<string, number>();
    for (let i = 0; i < m; i++)
      perSourceCount.set(sourceOf(i), (perSourceCount.get(sourceOf(i)) ?? 0) + 1);
    const passes = (i: number): boolean =>
      (only === null || only.includes(sourceOf(i))) &&
      (must === null || mustContainMatches(this.chunkAt(db, i).text, must));
    const nearPool =
      spec.kind === 'surprise' && spec.near
        ? new Set(
            Array.from({ length: m }, (_, i) => i)
              .filter(passes)
              .sort(
                (a, b) =>
                  hash01(`near|${spec.near}|${b}`) - hash01(`near|${spec.near}|${a}`) || a - b,
              )
              .slice(0, 200),
          )
        : null;
    const taken = new Set<number>();
    if (spec.kind === 'examples') {
      const ids = new Set([...spec.like, ...(spec.unlike ?? [])]);
      for (let i = 0; i < m; i++) if (ids.has(this.chunkAt(db, i).id)) taken.add(i);
    }
    const eligible = (i: number): boolean => {
      if (!passes(i)) return false;
      if (spec.kind === 'examples') return !taken.has(i);
      if (spec.kind === 'region') return regionMembers?.has(i) ?? false;
      if (spec.kind === 'bridge') return bridgeInfo?.has(i) ?? false;
      if (spec.kind === 'contrast') return spec.target.includes(sourceOf(i));
      if (spec.kind === 'surprise')
        return (
          (spec.scope === 'book' || (perSourceCount.get(sourceOf(i)) ?? 0) > 1) &&
          (nearPool === null || nearPool.has(i))
        );
      return true;
    };
    for (let i = 0; i < m; i++) {
      let score: number;
      let axis = 0;
      let terms: number[] | undefined;
      if (spec.kind === 'both') {
        terms = spec.terms.map((t) => 0.9 - (hashString(`${t}|${i}`) % 1000) / 2000);
        score = Math.min(...terms);
      } else if (spec.kind === 'axis') {
        // The engine ranks toward the positive pole: rank 1 is the highest axis value.
        axis = (hashString(`${display}|${i}`) % 1000) / 500 - 1;
        score = axis;
      } else if (spec.kind === 'surprise') {
        score = hash01(`${display}|${i}`);
      } else if (spec.kind === 'bridge') {
        score = bridgeInfo?.get(i)?.score ?? 0;
      } else {
        score = 0.9 - (hashString(`${display}|${i}`) % 1000) / 2000;
      }
      scored.push({ i, score, axis, terms });
      allScores.push(snapped(score, 0.0001));
    }
    const ranked = scored
      .filter((sc) => eligible(sc.i))
      .sort((a, b) => (a.score !== b.score ? b.score - a.score : a.i - b.i));
    // Stand-in for passage similarity: identical text is 1, neighbours in one book are alike, the rest are not.
    const textOf = new Map<number, string>();
    const similar = (a: number, b: number): number => {
      const ta = textOf.get(a) ?? (textOf.set(a, this.chunkAt(db, a).text), textOf.get(a)!);
      const tb = textOf.get(b) ?? (textOf.set(b, this.chunkAt(db, b).text), textOf.get(b)!);
      if (ta === tb) return 1;
      if (sourceOf(a) !== sourceOf(b)) return 0.1;
      return Math.abs(this.chunkAt(db, a).seq - this.chunkAt(db, b).seq) <= 1 ? 0.4 : 0.2;
    };
    const poolSize = Math.min(10 * topN, 1000);
    const choose = (rows: typeof ranked): typeof ranked => {
      if (!diversifyRaw) return rows.slice(0, topN);
      const pool = rows.slice(0, poolSize);
      if (pool.length <= 1) return pool.slice(0, topN);
      const lo = Math.min(...pool.map((x) => x.score));
      const hi = Math.max(...pool.map((x) => x.score));
      const out: typeof ranked = [];
      const left = [...pool];
      while (out.length < Math.min(topN, pool.length)) {
        let best = 0;
        let bestV = -Infinity;
        left.forEach((c, k) => {
          const norm = hi - lo > 1e-12 ? (c.score - lo) / (hi - lo) : 0;
          const pen = out.length === 0 ? 0 : Math.max(...out.map((o) => similar(c.i, o.i)));
          const v = 0.7 * norm - 0.3 * pen;
          if (v > bestV + 1e-12) {
            bestV = v;
            best = k;
          }
        });
        out.push(left.splice(best, 1)[0]!);
      }
      return out;
    };
    const picks: { i: number; score: number; axis: number; terms?: number[]; rank: number }[] = [];
    if (perSourceRaw) {
      for (const sid of db.embedded_ids)
        choose(ranked.filter((sc) => sourceOf(sc.i) === sid)).forEach((sc, k) =>
          picks.push({ ...sc, rank: k + 1 }),
        );
    } else choose(ranked).forEach((sc, k) => picks.push({ ...sc, rank: k + 1 }));
    const results: Hit[] = picks.map((p) => {
      const row = this.memberRow(db, p.i, p.rank, p.score, false) as Hit & { excluded?: boolean };
      delete row.excluded;
      if (spec.kind === 'axis') {
        row.axis_value = p.axis;
        row.anchor_similarity = spec.anchor !== undefined ? 0.5 : null;
      }
      if (p.terms) row.term_scores = p.terms;
      const bridge = spec.kind === 'bridge' ? bridgeInfo?.get(p.i) : undefined;
      if (bridge) row.bridge = { regions: bridge.regions, shares: bridge.shares };
      return row;
    });
    const out: Record<string, unknown> & { results: Hit[]; query_id: string } = {
      query_id: this.id('qry'),
      db_id: db.id,
      display,
      query: spec,
      model: db.model,
      top_n: topN,
      per_source: perSourceRaw,
      diversify: diversifyRaw,
      results,
    };
    if (spec.kind === 'axis')
      out.axis = { negative: spec.negative, positive: spec.positive, anchor: spec.anchor ?? null };
    if (only !== null || must !== null) {
      let matching = 0;
      for (let i = 0; i < m; i++) if (passes(i)) matching++;
      out.filters = {
        only_sources: only,
        must_contain: must,
        matching_passages: matching,
        ...(must ? { must_contain_words: [...new Set(must.text.toLowerCase().split(/\s+/))] } : {}),
      };
    }
    // What the 2D chart needs to scale itself: the score range (5th/95th percentile ignore outliers) and, per source,
    // how many chunks it has and whether the query retrieved any of them.
    const values = scored.map((sc) => sc.score).sort((x, y) => x - y);
    Object.assign(out, {
      score_min: round8(values[0] ?? 0),
      score_max: round8(values[values.length - 1] ?? 0),
      score_p05: round8(percentile(values, 5)),
      score_p95: round8(percentile(values, 95)),
      sources: db.embedded_ids.map((sid) => {
        const resultCount = results.filter((r) => r.source_id === sid).length;
        let chunkCount = 0;
        for (let i = 0; i < m; i++) if (this.chunkAt(db, i).source_id === sid) chunkCount++;
        return {
          source_id: sid,
          source_title: this.find(this.sources, sid)?.title ?? '',
          chunk_count: chunkCount,
          result_count: resultCount,
          has_results: resultCount > 0,
          sections: this.sectionMarks(chunkCount),
        };
      }),
    });
    if (includeAll) out.all_scores = allScores;
    return { ok: out };
  }

  /** The mock's invented chapters: four passages to a chapter. */
  private sectionOf(seq: number): string {
    return `Chapter ${Math.floor(seq / 4) + 1}`;
  }

  private sectionMarks(chunkCount: number): { label: string; position: number }[] {
    const marks: { label: string; position: number }[] = [];
    for (let seq = 0; seq < chunkCount; seq += 4)
      marks.push({
        label: this.sectionOf(seq),
        position: chunkCount > 1 ? seq / (chunkCount - 1) : 0,
      });
    return marks;
  }

  private memberRow(
    db: DbRec,
    i: number,
    rank: number,
    score: number,
    excluded: boolean,
  ): Hit & { excluded: boolean } {
    const c = this.chunkAt(db, i);
    const s = this.find(this.sources, c.source_id);
    const n = Math.max(
      1,
      Math.ceil(this.effectiveChunks(db) / Math.max(db.embedded_ids.length, 1)),
    );
    return {
      rank,
      score,
      excluded,
      chunk_id: c.id,
      source_id: c.source_id,
      source_title: s?.title ?? '',
      authors: s?.authors ?? [],
      page_start: null,
      page_end: null,
      seq: c.seq,
      global_seq: c.global_seq,
      position: n > 1 ? c.seq / (n - 1) : 0,
      section_label: this.sectionOf(c.seq),
      text: c.text,
    };
  }

  private compare(body: Body): MockResponse {
    const cells = body.cells;
    if (!Array.isArray(cells) || cells.length === 0 || cells.length > 9)
      return this.bad('Compare 1–9 cells.', 'cells');
    const out: Record<string, unknown>[] = [];
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i] as Record<string, unknown>;
      if (!cell || typeof cell !== 'object') return this.bad('Each cell must be an object.');
      if ('group_id' in cell) {
        const g = this.find(this.groups, String(cell.group_id));
        if (!g) return this.nf('group', String(cell.group_id));
        const members = this.groupMembers(g).filter((r) => !r.excluded);
        out.push({
          index: i,
          group_id: g.id,
          db_id: g.db_id,
          display: g.query_text,
          model: g.model,
          top_n: g.top_n,
          results: members,
        });
      } else {
        const db = this.find(this.databases, str(cell.db_id));
        if (!db) return this.bad('Each cell needs db_id or group_id.');
        const run = this.runQuery(
          db,
          cell.query,
          cell.top_n ?? 10,
          cell.per_source ?? false,
          false,
          cell.diversify ?? false,
          cell.only_sources,
          cell.must_contain,
        );
        if ('error' in run) return run.error;
        const r = run.ok;
        out.push({
          ...(r.filters ? { filters: r.filters } : {}),
          index: i,
          group_id: null,
          db_id: r.db_id,
          display: r.display,
          model: r.model,
          top_n: r.top_n,
          results: r.results,
          query_id: r.query_id,
        });
      }
    }
    const sets = out.map((c) => (c.results as Hit[]).map((r) => r.chunk_id));
    const matrix = sets.map((a) =>
      sets.map((b) => {
        const shared = a.filter((x) => b.includes(x)).sort();
        const union = a.length + b.length - shared.length;
        return { shared, count: shared.length, jaccard: union > 0 ? shared.length / union : 0 };
      }),
    );
    return this.ok({ cells: out, overlap: { size: out.length, matrix } });
  }

  // ------------------------------------------------------------------ groups
  makeGroup(
    name: string,
    description: string,
    db: DbRec,
    query: unknown,
    topN: number,
    perSource: boolean,
    excluded: string[],
    diversify = false,
    only: unknown = null,
    must: unknown = null,
  ): GroupRec {
    const run = this.runQuery(db, query, topN, perSource, false, diversify, only, must);
    if ('error' in run) throw new Error('makeGroup: invalid query');
    const r = run.ok;
    const members: Member[] = r.results.map((row) => ({
      chunk_id: row.chunk_id,
      rank: row.rank,
      score: row.score,
      excluded: excluded.includes(row.chunk_id),
    }));
    return {
      id: this.id('grp'),
      name,
      description,
      db_id: db.id,
      query: r.query as QuerySpec,
      query_text:
        String(r.display) +
        (r.filters
          ? [
              (r.filters as { only_sources: string[] | null }).only_sources
                ? ` · in ${(r.filters as { only_sources: string[] }).only_sources.length} source${(r.filters as { only_sources: string[] }).only_sources.length === 1 ? '' : 's'}`
                : '',
              (r.filters as { must_contain: { text: string } | null }).must_contain
                ? ` · containing "${(r.filters as { must_contain: { text: string } }).must_contain.text}"`
                : '',
            ].join('')
          : ''),
      model: db.model,
      top_n: topN,
      per_source: perSource,
      created_at: this.stamp(),
      stored_members: members,
    };
  }

  groupMembers(g: GroupRec): (Hit & { excluded: boolean })[] {
    const db = this.find(this.databases, g.db_id)!;
    return g.stored_members.map((m) => {
      const i = Number.parseInt(m.chunk_id.slice(m.chunk_id.lastIndexOf('_') + 1), 10);
      return this.memberRow(db, i, m.rank, m.score, m.excluded);
    });
  }

  private groupView(g: GroupRec, withMembers = false) {
    const excluded = g.stored_members.filter((m) => m.excluded).length;
    const out: Record<string, unknown> = {
      id: g.id,
      name: g.name,
      description: g.description,
      db_id: g.db_id,
      query: g.query,
      query_text: g.query_text,
      model: g.model,
      top_n: g.top_n,
      per_source: g.per_source,
      created_at: g.created_at,
      deleted_at: null,
      member_count: g.stored_members.length - excluded,
      excluded_count: excluded,
    };
    if (withMembers) out.members = this.groupMembers(g);
    return out;
  }

  /**
   * The group's swap words, as the engine orders them (observe.py `lexicon`): every word of every passage (no cap), the
   * best-ranked passage a word comes from first, then the words most distinctive to the group's passages against the
   * rest of the database (the same keyness as Distinctive words), then the order the words were met in.
   */
  lexicon(g: GroupRec): Record<string, LexiconForm[]> {
    const lex: Record<string, LexiconForm[]> = {};
    const seen = new Map<string, LexiconForm>();
    for (const r of this.groupMembers(g)) {
      if (r.excluded) continue;
      for (const mt of r.text.matchAll(/[A-Za-z]+/g)) {
        const w = mt[0].toLowerCase();
        const pos = LEXICON_POS[w];
        if (!pos) continue;
        lex[pos] ??= [];
        const key = `${pos}:${w}`;
        let entry = seen.get(key);
        if (!entry) {
          entry = { form: w, lemma: lemmaOf(w, pos), occurrences: [] };
          seen.set(key, entry);
          lex[pos]!.push(entry);
        }
        const start = mt.index ?? 0;
        entry.occurrences.push({
          chunk_id: r.chunk_id,
          char_start: start,
          char_end: start + mt[0].length,
          rank: r.rank,
          score: r.score,
        });
      }
    }
    const z = this.groupKeyness(g);
    const keyOf = (f: LexiconForm) => {
      const score = z.get(fold(f.form.toLowerCase())) ?? 0;
      return [Math.min(...f.occurrences.map((o) => o.rank ?? 1e9)), score > 0 ? 0 : 1, -score];
    };
    for (const pos of Object.keys(lex)) {
      const keyed = lex[pos]!.map((f) => ({ f, k: keyOf(f) }));
      keyed.sort((a, b) => a.k[0]! - b.k[0]! || a.k[1]! - b.k[1]! || a.k[2]! - b.k[2]!); // stable
      lex[pos] = keyed.map((x) => x.f);
    }
    return lex;
  }

  /** Folded word -> keyness of the group's passages against the rest of its database (only words that stand out). */
  private groupKeyness(g: GroupRec): Map<string, number> {
    const db = this.find(this.databases, g.db_id);
    if (!db) return new Map();
    const m = this.effectiveChunks(db);
    const mine = new Set(g.stored_members.filter((x) => !x.excluded).map((x) => x.chunk_id));
    const rows = Array.from({ length: m }, (_, i) => mine.has(this.chunkAt(db, i).id));
    const size = rows.filter(Boolean).length;
    if (size === 0 || size === m) return new Map();
    const texts = Array.from({ length: m }, (_, i) => this.chunkAt(db, i).text);
    const found = keynessWords(texts, rows, Number.POSITIVE_INFINITY);
    return new Map(found.words.map((w) => [fold(w.word.toLowerCase()), w.score]));
  }

  private groupsRoute(method: string, seg: string[], query: Query, body: Body): MockResponse {
    if (seg.length === 1 && method === 'POST') {
      for (const k of Object.keys(body)) {
        if (
          ![
            'name',
            'description',
            'db_id',
            'query',
            'top_n',
            'per_source',
            'diversify',
            'excluded_chunk_ids',
            'only_sources',
            'must_contain',
          ].includes(k)
        )
          return this.bad(`Unknown field: ${k}.`);
      }
      if (str(body.name).trim() === '')
        return this.bad('name must be text of 1–200 characters.', 'name');
      if (typeof body.db_id !== 'string') return this.bad('db_id is required.', 'db_id');
      const db = this.find(this.databases, body.db_id);
      if (!db) return this.nf('database', body.db_id);
      const run = this.runQuery(
        db,
        body.query,
        body.top_n ?? 10,
        body.per_source ?? false,
        false,
        body.diversify ?? false,
        body.only_sources,
        body.must_contain,
      );
      if ('error' in run) return run.error;
      const excluded = ((body.excluded_chunk_ids as string[]) ?? []).map(String);
      const inResults = run.ok.results.map((r) => r.chunk_id);
      const stray = excluded.filter((x) => !inResults.includes(x));
      if (stray.length > 0)
        return this.err(
          'excluded_not_in_results',
          'Only chunks from the query results can be excluded.',
          422,
          { chunk_ids: stray },
        );
      const g = this.makeGroup(
        str(body.name).trim(),
        str(body.description),
        db,
        body.query,
        Math.trunc(Number(body.top_n ?? 10)),
        body.per_source === true,
        excluded,
        body.diversify === true,
        body.only_sources,
        body.must_contain,
      );
      this.groups.push(g);
      return this.ok({ group: this.groupView(g, true) }, 201);
    }
    if (seg.length === 1 && method === 'GET') {
      const dbId = str(query.db_id);
      return this.ok({
        groups: this.groups
          .filter((g) => dbId === '' || g.db_id === dbId)
          .map((g) => this.groupView(g)),
      });
    }
    if (seg.length >= 2) {
      const g = this.find(this.groups, seg[1]!);
      if (!g) return this.nf('group', seg[1]);
      if (seg.length === 2 && method === 'GET') return this.ok({ group: this.groupView(g, true) });
      if (seg.length === 2 && method === 'PATCH') {
        for (const k of Object.keys(body))
          if (!['name', 'description'].includes(k)) return this.bad(`Unknown field: ${k}.`);
        if ('name' in body && str(body.name).trim() === '')
          return this.bad('name must be text of 1–200 characters.', 'name');
        if ('name' in body) g.name = str(body.name);
        if ('description' in body) g.description = str(body.description);
        return this.ok({ group: this.groupView(g, true) });
      }
      if (seg.length === 2 && method === 'DELETE')
        return this.trashDelete('group', this.groups, g, g.name);
      if (seg.length === 3 && seg[2] === 'lexicon' && method === 'GET')
        return this.ok({ group_id: g.id, lexicon: this.lexicon(g) });
    }
    return this.err('not_found', 'No such group route.', 404);
  }

  // ------------------------------------------------------------------ projects
  itemTarget(kind: string, id: string): { label: string } | null {
    if (kind === 'variant') {
      const v = this.variantStore.get(id);
      return v ? { label: v.name } : null;
    }
    if (kind === 'zine') {
      const z = this.zines.find(id);
      return z ? { label: z.title } : null;
    }
    const lists: Record<string, { id: string }[]> = {
      source: this.sources,
      collection: this.collections,
      db: this.databases,
      group: this.groups,
      text: this.texts,
    };
    const list = lists[kind];
    if (!list) return null;
    const e = list.find((x) => x.id === id) as Record<string, unknown> | undefined;
    return e ? { label: str(e.title ?? e.name ?? id) } : null;
  }

  private projectView(p: ProjectRec) {
    const items: ProjectItem[] = p.items.map((it) => {
      const target = this.itemTarget(it.item_kind, it.item_id);
      return {
        item_kind: it.item_kind as ProjectItem['item_kind'],
        item_id: it.item_id,
        added_at: it.added_at,
        name: target ? target.label : null,
        trashed: false,
        missing: target === null,
      };
    });
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      tags: p.tags,
      created_at: p.created_at,
      deleted_at: null,
      items,
    };
  }

  private projectsRoute(method: string, seg: string[], body: Body): MockResponse {
    if (seg.length === 1) {
      if (method === 'GET')
        return this.ok({ projects: this.projects.map((p) => this.projectView(p)) });
      if (method === 'POST') {
        const name = str(body.name).trim();
        if (name === '') return this.bad('name must be text of 1–200 characters.', 'name');
        const p: ProjectRec = {
          id: this.id('prj'),
          name,
          description: str(body.description),
          tags: (body.tags as string[]) ?? [],
          created_at: this.stamp(),
          items: [],
        };
        this.projects.push(p);
        return this.ok({ project: this.projectView(p) }, 201);
      }
    }
    if (seg.length >= 2) {
      const p = this.find(this.projects, seg[1]!);
      if (!p) return this.nf('project', seg[1]);
      if (seg.length === 2 && method === 'GET') return this.ok({ project: this.projectView(p) });
      if (seg.length === 2 && method === 'PATCH') {
        if ('name' in body && str(body.name).trim() === '')
          return this.bad('name must be text of 1–200 characters.', 'name');
        const target = p as unknown as Record<string, unknown>;
        for (const k of ['name', 'description', 'tags']) if (k in body) target[k] = body[k];
        return this.ok({ project: this.projectView(p) });
      }
      if (seg.length === 2 && method === 'DELETE')
        return this.trashDelete('project', this.projects, p, p.name);
      if (seg.length === 4 && seg[2] === 'items' && seg[3] === 'bulk' && method === 'POST') {
        const items = body.items;
        if (!Array.isArray(items)) return this.bad('items must be a list.', 'items');
        const kinds = ['source', 'collection', 'db', 'group', 'text', 'variant', 'zine'];
        const results = (items as { item_kind?: unknown; item_id?: unknown }[]).map((raw) => {
          const kind = str(raw.item_kind);
          const id = str(raw.item_id);
          if (!kinds.includes(kind) || id === '')
            return {
              kind,
              id,
              ok: false,
              already: false,
              error: {
                code: 'invalid_request',
                message: `item_kind must be one of ${kinds.join(', ')}.`,
              },
            };
          if (!this.itemTarget(kind, id))
            return {
              kind,
              id,
              ok: false,
              already: false,
              error: { code: `${kind}_not_found`, message: `No such ${kind}.` },
            };
          const already = p.items.some((it) => it.item_kind === kind && it.item_id === id);
          if (!already) p.items.push({ item_kind: kind, item_id: id, added_at: this.stamp() });
          return { kind, id, ok: true, already, error: null };
        });
        const done = results.filter((r) => r.ok).length;
        return this.ok({
          project_id: p.id,
          results,
          done,
          already: results.filter((r) => r.ok && r.already).length,
          failed: results.length - done,
        });
      }
      if (seg.length === 3 && seg[2] === 'items') {
        const kind = str(body.item_kind);
        const iid = str(body.item_id);
        if (
          !['source', 'collection', 'db', 'group', 'text', 'variant', 'zine'].includes(kind) ||
          iid === ''
        )
          return this.bad(
            'item_kind must be one of collection, db, group, source, text, variant, zine.',
          );
        if (method === 'POST') {
          if (!this.itemTarget(kind, iid)) return this.nf(kind, iid);
          if (p.items.some((it) => it.item_kind === kind && it.item_id === iid))
            return this.ok({ project: this.projectView(p) });
          p.items.push({ item_kind: kind, item_id: iid, added_at: this.stamp() });
          return this.ok({ project: this.projectView(p) });
        }
        if (method === 'DELETE') {
          const before = p.items.length;
          p.items = p.items.filter((it) => !(it.item_kind === kind && it.item_id === iid));
          if (p.items.length === before) return this.nf('project_item', iid);
          return this.ok({ project: this.projectView(p) });
        }
      }
    }
    return this.err('not_found', 'No such project route.', 404);
  }

  // ------------------------------------------------------------------ texts
  private textView(t: TextRec, full: boolean) {
    const d: Record<string, unknown> = {
      id: t.id,
      title: t.title,
      authors: t.authors,
      tags: t.tags,
      metadata: t.metadata,
      sha256: t.sha256,
      page_breaks: t.page_breaks,
      origin_path: t.origin_path !== '' ? t.origin_path : null,
      created_at: t.created_at,
      deleted_at: null,
      length: t.original_text.length,
    };
    if (full) d.original_text = t.original_text;
    return d;
  }

  pagesOf(breaks: number[], length: number): Page[] {
    const bounds = [0, ...breaks, length];
    const out: Page[] = [];
    for (let i = 0; i < bounds.length - 1; i++)
      out.push({ index: i, char_start: bounds[i]!, char_end: bounds[i + 1]! });
    return out;
  }

  private textDetail(t: TextRec) {
    return {
      ...this.textView(t, true),
      variants: t.variant_ids.map((vid) => this.variantSummary(this.variantStore.get(vid)!)),
      pages: this.pagesOf(t.page_breaks, t.original_text.length),
    };
  }

  /** Every TXT, Markdown or Word file in a folder becomes a text (the title and poet come from the file name and folder here). */
  private importTextsFolder(body: Body): MockResponse {
    const folder = str(body.path);
    if (folder === '') return this.bad('path must be a file path string.', 'path');
    const listing = this.opts.listDir?.(folder, ['txt', 'md', 'markdown', 'docx']) ?? null;
    if (!listing) return this.err('folder_missing', 'That folder is not available.', 404);
    const have = new Set(this.texts.map((t) => t.origin_path));
    const fresh = listing.files.filter((f) => !have.has(f));
    const already = listing.files.filter((f) => have.has(f));
    const skipped = listing.unsupported.map((p) => ({
      path: p,
      reason: ['epub', 'pdf'].includes(extension(p).toLowerCase())
        ? 'Books go in Sources. Texts take TXT, Markdown and Word files.'
        : isMobi(p)
          ? 'MOBI files can’t be imported. Convert to EPUB first, for example with Calibre.'
          : 'Not a TXT, Markdown or Word file.',
    }));
    const describe = (f: string) => ({
      path: f,
      title: capitalize(baseName(f).replace(/^\d{3,4}\s*-\s*/, '')),
      authors:
        extension(f).toLowerCase() === 'txt'
          ? []
          : [f.split(/[\\/]/).slice(-2, -1)[0] ?? ''].filter(Boolean),
    });
    if (body.preview === true)
      return this.ok({
        preview: true,
        found: listing.files.length,
        would_add: fresh.map(describe),
        texts: [],
        already_imported: already,
        skipped,
        errors: [],
      });
    const texts = fresh.map((f) => {
      const d = describe(f);
      const t = this.makeText(
        d.title,
        d.authors,
        'Imported invented text.\n\nA second invented paragraph.',
        f,
        false,
        true,
      );
      this.texts.push(t);
      return this.textView(t, false);
    });
    return this.ok({
      preview: false,
      found: listing.files.length,
      would_add: [],
      texts,
      already_imported: already,
      skipped,
      errors: [],
    });
  }

  private textsRoute(method: string, seg: string[], query: Query, body: Body): MockResponse {
    if (seg.length === 1) {
      if (method === 'GET') {
        const q = str(query.q).toLowerCase();
        const tag = str(query.tag);
        const out: Record<string, unknown>[] = [];
        for (const t of this.texts) {
          if (q !== '' && !`${t.title} ${t.authors.join(' ')}`.toLowerCase().includes(q)) continue;
          if (tag !== '' && !t.tags.includes(tag)) continue;
          out.push({ ...this.textView(t, false), variant_count: t.variant_ids.length });
        }
        return this.ok({ texts: out });
      }
      if (method === 'POST') {
        if ('text' in body === 'path' in body) return this.bad('Give either text or path.');
        let title = str(body.title).trim();
        let text = str(body.text);
        let origin = '';
        if ('path' in body) {
          origin = str(body.path);
          if (isMobi(origin)) return this.err('mobi_not_supported', MOBI_MESSAGE, 422);
          if (title === '') title = capitalize(baseName(origin));
          text = 'Imported invented text.\n\nA second invented paragraph.';
        }
        if (title === '') return this.bad('title is required.', 'title');
        if (text.trim() === '') return this.err('invalid_text', 'The text is empty.', 422);
        const t = this.makeText(
          title,
          (body.authors as string[]) ?? [],
          text,
          origin,
          false,
          body.detect_pages !== false,
        );
        this.texts.push(t);
        return this.ok({ text: this.textView(t, true) }, 201);
      }
    }
    if (seg.length === 2 && seg[1] === 'import-folder' && method === 'POST')
      return this.importTextsFolder(body);
    if (seg.length >= 2) {
      const t = this.find(this.texts, seg[1]!);
      if (!t) return this.nf('text', seg[1]);
      if (seg.length === 2 && method === 'GET') return this.ok({ text: this.textDetail(t) });
      if (seg.length === 2 && method === 'PATCH') {
        const keys = ['title', 'authors', 'tags', 'metadata', 'page_breaks'];
        for (const k of Object.keys(body))
          if (!keys.includes(k)) return this.bad(`Unknown field: ${k}.`);
        const target = t as unknown as Record<string, unknown>;
        for (const k of keys) if (k in body) target[k] = body[k];
        return this.ok({ text: this.textDetail(t) });
      }
      if (seg.length === 2 && method === 'DELETE')
        return this.trashDelete('text', this.texts, t, t.title);
      if (seg.length === 3 && seg[2] === 'variants' && method === 'POST') {
        let gid: string | null =
          body.group_id === undefined || body.group_id === null ? null : String(body.group_id);
        const parent =
          body.parent_variant_id === undefined || body.parent_variant_id === null
            ? null
            : String(body.parent_variant_id);
        if (gid !== null && !this.find(this.groups, gid)) return this.nf('group', gid);
        if (parent !== null) {
          const pv = this.variantStore.get(parent);
          if (!pv) return this.nf('variant', parent);
          if (gid !== null && pv.group_id !== null && pv.group_id !== gid)
            return this.err(
              'variant_bound_to_other_group',
              'The parent variant is bound to a different paragraph group.',
              409,
              {
                bound_group_id: pv.group_id,
              },
            );
          if (gid === null) gid = pv.group_id;
        }
        const name =
          body.name === undefined || body.name === null
            ? `Variant ${t.variant_ids.length + 1}`
            : String(body.name);
        const v = this.newVariant(t, name, gid, 0, parent);
        return this.ok({ variant: this.variantView(v, false) }, 201);
      }
    }
    return this.err('not_found', 'No such text route.', 404);
  }

  // ------------------------------------------------------------------ variants
  newVariant(
    t: TextRec,
    name: string,
    groupId: string | null,
    seedChanges = 0,
    parent: string | null = null,
  ): VariantRec {
    const pv = parent !== null ? this.variantStore.get(parent) : undefined;
    if (pv) {
      // As the engine: a copy is the whole variant (text, change log, marks, themes) under new change ids.
      const copy = structuredClone(pv);
      const ids = new Map(copy.changes.map((c) => [c.id, this.id('chg')] as const));
      for (const c of copy.changes) {
        c.id = ids.get(c.id) ?? c.id;
        if (c.undoes) c.undoes = ids.get(c.undoes) ?? c.undoes;
      }
      for (const m of copy.marks)
        if (typeof m.change_id === 'string') m.change_id = ids.get(m.change_id) ?? m.change_id;
      const v: VariantRec = {
        ...copy,
        id: this.id('var'),
        parent_variant_id: parent,
        name,
        group_id: groupId,
        created_at: this.stamp(),
        updated_at: this.stamp(),
      };
      for (const c of v.changes) c.variant_id = v.id;
      // undo of a page break on the copy needs the breaks it replaced, kept per change id
      for (const [was, now] of ids) {
        const prev = this.breaksBefore.get(was);
        if (prev) this.breaksBefore.set(now, [...prev]);
      }
      this.variantStore.set(v.id, v);
      t.variant_ids.push(v.id);
      return v;
    }
    const base = t.original_text;
    const breaks = [...t.page_breaks];
    const v: VariantRec = {
      id: this.id('var'),
      text_id: t.id,
      parent_variant_id: parent,
      name,
      group_id: groupId,
      revision: 0,
      mark_theme: 'underline',
      passage_theme: 'hover_all',
      created_at: this.stamp(),
      updated_at: this.stamp(),
      current_text: base,
      page_breaks: breaks,
      changes: [],
      seed_changes: seedChanges,
      base_text: base,
      marks: [],
    };
    this.variantStore.set(v.id, v);
    t.variant_ids.push(v.id);
    return v;
  }

  variantSummary(v: VariantRec) {
    const g = v.group_id !== null ? this.find(this.groups, v.group_id) : undefined;
    return {
      id: v.id,
      text_id: v.text_id,
      parent_variant_id: v.parent_variant_id,
      name: v.name,
      group_id: v.group_id,
      revision: v.revision,
      mark_theme: v.mark_theme,
      passage_theme: v.passage_theme,
      created_at: v.created_at,
      updated_at: v.updated_at,
      deleted_at: null,
      change_count: this.changeCount(v),
      group_name: g ? g.name : null,
    };
  }

  /** Changed words, not clicks (F54): five candidates cycled through on one word are one change. */
  private changeCount(v: VariantRec): number {
    const words = changedWordCount(v.base_text, v.current_text);
    const other = words === 0 && v.current_text !== v.base_text ? 1 : 0;
    return v.seed_changes + words + other;
  }

  private isUndone(v: VariantRec, changeId: string): boolean {
    // The last word in the log about a change decides: an undo takes it away, a redo puts it back.
    let undone = false;
    for (const c of v.changes) {
      if (c.undoes !== changeId) continue;
      if (c.kind === 'undo') undone = true;
      else if (c.kind === 'redo') undone = false;
    }
    return undone;
  }
  private canUndo(v: VariantRec): boolean {
    return v.changes.some((c) => c.kind !== 'undo' && c.kind !== 'redo' && !this.isUndone(v, c.id));
  }

  variantView(v: VariantRec, withTokens: boolean) {
    const d: Record<string, unknown> = {
      ...this.variantSummary(v),
      current_text: v.current_text,
      page_breaks: v.page_breaks,
      pages: this.pagesOf(v.page_breaks, v.current_text.length),
      marks: v.marks,
      can_undo: this.canUndo(v),
      format: { block: { ...DEFAULT_BLOCK }, runs: [] },
      pos_overrides: [],
    };
    if (withTokens) d.tokens = this.tokens(v.current_text);
    return d;
  }

  tokens(text: string): Token[] {
    const out: Token[] = [];
    let pos = 0;
    let idx = 0;
    for (const m of text.matchAll(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)) {
      const start = m.index ?? 0;
      if (start > pos) {
        out.push({
          occurrence_id: idx++,
          char_start: pos,
          char_end: start,
          text: text.slice(pos, start),
          pos: null,
          is_word: false,
        });
      }
      const wordPos = LEXICON_POS[m[0].toLowerCase()] ?? 'X';
      out.push({
        occurrence_id: idx++,
        char_start: start,
        char_end: start + m[0].length,
        text: m[0],
        pos: wordPos,
        is_word: true,
        lemma: lemmaOf(m[0], wordPos),
      });
      pos = start + m[0].length;
    }
    if (pos < text.length) {
      out.push({
        occurrence_id: idx,
        char_start: pos,
        char_end: text.length,
        text: text.slice(pos),
        pos: null,
        is_word: false,
      });
    }
    return out;
  }

  private record(v: VariantRec, change: Partial<ChangeRec>): ChangeRec {
    v.revision += 1;
    const full: ChangeRec = {
      id: this.id('chg'),
      variant_id: v.id,
      revision: v.revision,
      kind: 'manual',
      char_start: null,
      char_end: null,
      before: '',
      after: '',
      pos: null,
      group_id: null,
      chunk_id: null,
      chunk_char_start: null,
      chunk_char_end: null,
      rank: null,
      score: null,
      undoes: null,
      created_at: this.stamp(),
      ...change,
    };
    v.changes.push(full);
    v.updated_at = full.created_at;
    return full;
  }

  private checkRevision(v: VariantRec, body: Body): MockResponse | null {
    const rev = body.expected_revision;
    if (!isNum(rev) || Math.trunc(rev) < 0)
      return this.bad('expected_revision must be a non-negative integer.', 'expected_revision');
    if (Math.trunc(rev) !== v.revision)
      return this.err('stale_revision', 'The variant changed since it was loaded.', 409, {
        current_revision: v.revision,
      });
    return null;
  }

  private span(v: VariantRec, body: Body): [number, number] | null {
    const cs = body.char_start;
    const ce = body.char_end;
    if (
      !isNum(cs) ||
      !isNum(ce) ||
      Math.trunc(cs) < 0 ||
      Math.trunc(cs) > Math.trunc(ce) ||
      Math.trunc(ce) > v.current_text.length
    )
      return null;
    return [Math.trunc(cs), Math.trunc(ce)];
  }

  private changed(
    v: VariantRec,
    change: ChangeRec,
    extra: Record<string, unknown> = {},
  ): MockResponse {
    return this.ok({ variant: this.variantView(v, false), revision: v.revision, change, ...extra });
  }

  private variantsRoute(method: string, seg: string[], body: Body): MockResponse {
    if (seg.length < 2) return this.err('not_found', 'No such variant route.', 404);
    const v = this.variantStore.get(seg[1]!);
    if (!v) return this.nf('variant', seg[1]);
    if (seg.length === 2 && method === 'GET')
      return this.ok({ variant: this.variantView(v, true) });
    if (seg.length === 2 && method === 'PATCH') {
      for (const k of Object.keys(body))
        if (!['name', 'mark_theme', 'passage_theme'].includes(k))
          return this.bad(`Unknown field: ${k}.`);
      if (
        'mark_theme' in body &&
        !['underline', 'block', 'rounded', 'cite_sup', 'cite_sub', 'strike_ghost'].includes(
          str(body.mark_theme),
        )
      )
        return this.bad('mark_theme is not a known theme.');
      if (
        'passage_theme' in body &&
        !['hover_all', 'trail', 'outline', 'margin_index'].includes(str(body.passage_theme))
      )
        return this.bad('passage_theme is not a known theme.');
      for (const k of ['name', 'mark_theme', 'passage_theme'] as const)
        if (k in body) v[k] = str(body[k]);
      return this.ok({ variant: this.variantView(v, false) });
    }
    if (seg.length === 2 && method === 'DELETE') {
      const t = this.find(this.texts, v.text_id);
      this.variantStore.delete(v.id);
      if (t) t.variant_ids = t.variant_ids.filter((x) => x !== v.id);
      this.trash.push({
        kind: 'variant',
        id: v.id,
        name: v.name,
        deleted_at: this.stamp(),
        restore: () => {
          this.variantStore.set(v.id, v);
          if (t && !t.variant_ids.includes(v.id)) t.variant_ids.push(v.id);
        },
      });
      return this.ok({ kind: 'variant', id: v.id, deleted: true });
    }
    if (seg.length === 3 && seg[2] === 'tag' && method === 'POST')
      return this.ok({
        variant_id: v.id,
        revision: v.revision,
        tokens: this.tokens(v.current_text),
      });
    if (seg.length === 3 && seg[2] === 'changes' && method === 'GET')
      return this.ok({
        variant_id: v.id,
        changes: v.changes.map((c) => ({ ...c, undone: this.isUndone(v, c.id) })),
      });
    if (seg.length === 3 && seg[2] === 'edit' && method === 'POST') return this.edit(v, body);
    if (seg.length === 3 && seg[2] === 'page-breaks' && method === 'POST')
      return this.pageBreaks(v, body);
    if (seg.length === 3 && seg[2] === 'undo' && method === 'POST') return this.undo(v, body);
    if (seg.length === 3 && seg[2] === 'cycle' && method === 'POST') return this.cycle(v, body);
    if (seg.length === 3 && seg[2] === 'choose' && method === 'POST') return this.choose(v, body);
    return this.err('not_found', 'No such variant route.', 404);
  }

  /** Page breaks as they were before each text-changing change, so undo restores them (the engine's replay stack). */
  private breaksBefore = new Map<string, number[]>();

  /**
   * The engine's rule (text_ops.VariantState.apply): a break at or before the edit start stays, one at or after
   * the edit end moves by the length delta, one strictly inside the replaced span lands at the end of the
   * replacement; only breaks strictly inside the new text survive, deduplicated and sorted.
   */
  private shiftBreaks(v: VariantRec, cs: number, ce: number, afterLen: number): void {
    const delta = afterLen - (ce - cs);
    const len = v.current_text.length;
    const out = new Set<number>();
    for (const b of v.page_breaks) {
      const nb = b <= cs ? b : b >= ce ? b + delta : cs + afterLen;
      if (nb > 0 && nb < len) out.add(nb);
    }
    v.page_breaks = [...out].sort((a, b) => a - b);
  }

  private edit(v: VariantRec, body: Body): MockResponse {
    const stale = this.checkRevision(v, body);
    if (stale) return stale;
    if (typeof body.replacement !== 'string')
      return this.bad('replacement must be a string.', 'replacement');
    const span = this.span(v, body);
    if (!span)
      return this.err(
        'invalid_span',
        'char_start and char_end must be integer offsets within the text.',
        422,
      );
    const text = v.current_text;
    const before = text.slice(span[0], span[1]);
    if (before === body.replacement)
      return this.err('no_change', 'The replacement is identical to the existing text.', 422);
    const prevBreaks = [...v.page_breaks];
    v.current_text = text.slice(0, span[0]) + body.replacement + text.slice(span[1]);
    this.shiftBreaks(v, span[0], span[1], body.replacement.length);
    const change = this.record(v, {
      kind: 'manual',
      char_start: span[0],
      char_end: span[1],
      before,
      after: body.replacement,
    });
    this.breaksBefore.set(change.id, prevBreaks);
    return this.changed(v, change);
  }

  private pageBreaks(v: VariantRec, body: Body): MockResponse {
    const stale = this.checkRevision(v, body);
    if (stale) return stale;
    const offsets = body.offsets;
    if (!Array.isArray(offsets))
      return this.bad('offsets must be a list of character offsets.', 'offsets');
    const clean: number[] = [];
    let last = 0;
    for (const o of offsets) {
      if (!isNum(o) || Math.trunc(o) <= last || Math.trunc(o) >= v.current_text.length)
        return this.err(
          'invalid_page_breaks',
          'Page breaks must be strictly increasing offsets inside the text.',
          422,
        );
      last = Math.trunc(o);
      clean.push(last);
    }
    if (JSON.stringify(clean) === JSON.stringify(v.page_breaks))
      return this.err('no_change', "Those are already this variant's page breaks.", 422);
    const change = this.record(v, {
      kind: 'page_break',
      before: JSON.stringify(v.page_breaks),
      after: JSON.stringify(clean),
    });
    v.page_breaks = clean;
    return this.changed(v, change);
  }

  private undo(v: VariantRec, body: Body): MockResponse {
    if ('expected_revision' in body) {
      const stale = this.checkRevision(v, body);
      if (stale) return stale;
    }
    let target: ChangeRec | null = null;
    for (let i = v.changes.length - 1; i >= 0; i--) {
      const c = v.changes[i]!;
      if (c.kind !== 'undo' && c.kind !== 'redo' && !this.isUndone(v, c.id)) {
        target = c;
        break;
      }
    }
    if (!target) return this.err('nothing_to_undo', 'There is nothing left to undo.', 409);
    let change: ChangeRec;
    if (target.kind === 'page_break') {
      change = this.record(v, {
        kind: 'undo',
        before: target.after,
        after: target.before,
        undoes: target.id,
      });
      v.page_breaks = JSON.parse(target.before) as number[];
    } else {
      const cs = Number(target.char_start);
      const text = v.current_text;
      const afterLen = target.after.length;
      v.current_text = text.slice(0, cs) + target.before + text.slice(cs + afterLen);
      change = this.record(v, {
        kind: 'undo',
        char_start: cs,
        char_end: cs + afterLen,
        before: target.after,
        after: target.before,
        undoes: target.id,
      });
      v.marks = v.marks.filter((m) => m.change_id !== target.id);
      const prev = this.breaksBefore.get(target.id);
      if (prev) v.page_breaks = [...prev];
    }
    return this.changed(v, change);
  }

  private cycleStart(
    variantId: string,
    original: string,
    occurrence: number,
    count: number,
  ): number {
    if (count <= 0) return 0;
    return hashString(`${variantId}|${original.toLowerCase()}|${occurrence}`) % count;
  }

  private cycle(v: VariantRec, body: Body): MockResponse {
    const groupId = body.group_id;
    if (typeof groupId !== 'string') return this.bad('group_id is required.', 'group_id');
    if (v.group_id !== null && v.group_id !== groupId)
      return this.err(
        'variant_bound_to_other_group',
        'This variant is bound to a different paragraph group.',
        409,
        { bound_group_id: v.group_id },
      );
    const direction = body.direction;
    if (direction !== 'next' && direction !== 'prev')
      return this.bad('direction must be next or prev.', 'direction');
    const stale = this.checkRevision(v, body);
    if (stale) return stale;
    const g = this.find(this.groups, groupId);
    if (!g) return this.nf('group', groupId);
    const span = this.span(v, body);
    if (!span)
      return this.err(
        'invalid_span',
        'char_start and char_end must be integer offsets within the text.',
        422,
      );
    if (span[0] === span[1]) return this.err('not_a_word', 'Choose a word to cycle.', 422);
    const mark = v.marks.find((m) => m.start === span[0] && m.end === span[0] + m.current.length);
    const text = v.current_text;
    const currentWord = text.slice(span[0], span[1]);
    let pos: string;
    let original: string;
    if (!mark) {
      const token = this.tokens(text).find(
        (t) => t.char_start === span[0] && t.char_end === span[1],
      );
      if (!token || !token.is_word)
        return this.err('not_a_word', 'That span is not exactly one word.', 422);
      pos = String(token.pos);
      original = currentWord;
    } else {
      pos = mark.pos;
      original = mark.original;
    }
    // The same rules as the engine: a plural noun is swapped for plural nouns, a singular one for singular ones.
    let cands: MockCandidate[] = sameNumber(
      (this.lexicon(g)[pos] ?? []).filter((f) => f.form !== original),
      original,
      pos,
    );
    // Keep the form (opt-in): candidates in the tense and number of the word they replace; made forms have no passage.
    if (body.keep_form === true && cands.length > 0)
      cands = keepFormCandidates(
        this.lexicon(g)[pos] ?? [],
        pos,
        original,
        guessTag(original, pos),
        currentWord,
        cands,
      );
    if (cands.length === 0)
      return this.err('no_candidates', `This group has no ${pos} words to swap in.`, 409, { pos });
    // Theme steering (opt-in, 3C): the same candidates, softly re-ranked; a click then starts among the best few.
    let steered: MockSteer | null = null;
    if (body.steer !== undefined && body.steer !== null) {
      const r = resolveSteer(this, g.db_id, body.steer);
      if (isSteerError(r)) return this.err(r.error.code, r.error.message, r.error.status);
      const o = steerOrder(
        r,
        cands.map((c) => c.form),
      );
      cands = o.order.map((i) => ({ ...cands[i]!, fit: o.fit[i] ?? null }));
      steered = r;
    }
    const forms = cands.map((f) => f.form);
    // Same rule as the engine: each occurrence starts the cycle at a deterministic offset into the candidate list,
    // keyed by a stable per-variant occurrence counter (not the character offset).
    const n = cands.length;
    const occurrence = mark ? mark.index : (v.counter ?? 0);
    let start = this.cycleStart(v.id, original, occurrence, n);
    if (steered) start %= Math.min(n, 4);
    let position = -1;
    if (mark && forms.includes(currentWord))
      position = (((forms.indexOf(currentWord) - start) % n) + n) % n;
    let newPosition: number;
    if (direction === 'next') newPosition = position + 1 < n ? position + 1 : -1;
    else newPosition = position === -1 ? n - 1 : position - 1;
    let kind: ChangeKind = 'revert';
    let after = original;
    let occ: LexiconForm['occurrences'][number] | null = null;
    let shown = -1;
    if (newPosition !== -1) {
      kind = position === -1 ? 'swap' : 'cycle';
      shown = (start + newPosition) % n;
      after = cands[shown]!.form;
      occ = cands[shown]!.occurrences[0] ?? null;
    }
    return this.applySwap(v, {
      groupId,
      span,
      pos,
      original,
      mark,
      kind,
      after,
      occ,
      occurrence,
      candidate: {
        position: shown,
        count: n,
        form: after,
        original,
        pos,
        generated: shown >= 0 ? Boolean(cands[shown]!.generated) : false,
        ...(steered
          ? {
              steered: true,
              fit: shown >= 0 ? ((cands[shown] as { fit?: number | null }).fit ?? null) : null,
              steer: steerInfo(steered),
            }
          : {}),
      },
    });
  }

  /**
   * The change a click makes, shared with choosing a word or form: the article before the word is fixed in the same
   * change, the log, the breaks and the marks follow, and the variant binds to its group on the first swap.
   */
  private applySwap(v: VariantRec, p: SwapPlan): MockResponse {
    const last = v.changes[v.changes.length - 1];
    const mark = p.mark;
    // One run of clicks on one word is one step of history (the engine's rule, VariantState.apply): when the newest
    // change is a swap of this same word, the new one takes its place and keeps its `before`; a run that comes back to
    // the word it began with leaves no step.
    if (!mark || !last || !SWAP_KINDS.includes(last.kind) || mark.change_id !== last.id) {
      const done = this.swapStep(v, p);
      return this.changed(v, done.change, done.extra);
    }
    const text = v.current_text;
    const visible = this.swapText(v, text, p.span, p.after);
    const start = last.char_start as number;
    const baseWord = wordOf(last.before);
    const wordStart = start + last.before.length - baseWord.length;
    const wordEnd = start + last.before.length;
    const grown = last.after.length - last.before.length;
    v.current_text = text.slice(0, start) + last.before + text.slice(start + last.after.length);
    v.page_breaks = [...(this.breaksBefore.get(last.id) ?? v.page_breaks)];
    v.changes.pop();
    v.marks = v.marks.filter((m) => m !== mark);
    for (const m of v.marks) {
      if (m.start < p.span[1]) continue;
      m.start -= grown;
      m.end -= grown;
    }
    const baseMark: MarkRec | undefined =
      last.kind === 'swap'
        ? undefined
        : { ...mark, start: wordStart, end: wordEnd, current: baseWord, change_id: '' };
    if (baseMark) v.marks.push(baseMark);
    else v.counter = mark.index;
    if (p.after === baseWord) {
      v.revision += 1;
      v.updated_at = this.stamp();
      return this.changed(
        v,
        { ...last, ...visible.step, kind: p.kind, revision: v.revision },
        { candidate: p.candidate, source_chunk: null },
      );
    }
    const kind: ChangeKind = !baseMark
      ? 'swap'
      : p.after === baseMark.original
        ? 'revert'
        : 'cycle';
    const done = this.swapStep(v, {
      ...p,
      span: [wordStart, wordEnd],
      mark: baseMark,
      kind,
      occ: kind === 'revert' ? null : p.occ,
      occurrence: baseMark ? baseMark.index : (v.counter ?? 0),
    });
    return this.changed(v, { ...done.change, ...visible.step }, done.extra);
  }

  /** What a swap of the word at `span` for `after` does to `text`: the article before it follows, in the same change. */
  private swapText(v: VariantRec, text: string, span: [number, number], after: string) {
    const fix = articleFix(text, span[0], after);
    const fixArticle =
      fix && !v.marks.some((m) => m.start === fix.start && m.end === fix.end) ? fix : null;
    const changeStart = fixArticle ? fixArticle.start : span[0];
    const changeAfter = fixArticle
      ? `${fixArticle.article}${text.slice(fixArticle.end, span[0])}${after}`
      : after;
    const changeBefore = text.slice(changeStart, span[1]);
    return {
      changeStart,
      changeAfter,
      changeBefore,
      step: {
        char_start: changeStart,
        char_end: span[1],
        before: changeBefore,
        after: changeAfter,
      } as Partial<ChangeRec>,
    };
  }

  private swapStep(
    v: VariantRec,
    p: SwapPlan,
  ): { change: ChangeRec; extra: Record<string, unknown> } {
    const { groupId, span, pos, original, mark, kind, after, occ, occurrence } = p;
    const text = v.current_text;
    const prevBreaks = [...v.page_breaks];
    // "an apple" swapped for "craft" reads "a craft": the article before the word is fixed in the same change, so Undo
    // and the history see one step. An article the person swapped themselves is theirs and stays.
    const { changeStart, changeAfter, changeBefore } = this.swapText(v, text, span, after);
    const wordStart = changeStart + (changeAfter.length - after.length);
    v.current_text = text.slice(0, changeStart) + changeAfter + text.slice(span[1]);
    this.shiftBreaks(v, changeStart, span[1], changeAfter.length);
    const shift = changeAfter.length - changeBefore.length;
    const chg: Partial<ChangeRec> = {
      kind,
      char_start: changeStart,
      char_end: span[1],
      before: changeBefore,
      after: changeAfter,
      pos,
      group_id: groupId,
    };
    if (occ) {
      Object.assign(chg, {
        chunk_id: occ.chunk_id,
        chunk_char_start: occ.char_start,
        chunk_char_end: occ.char_end,
        rank: occ.rank,
        score: occ.score,
      });
    }
    const change = this.record(v, chg);
    this.breaksBefore.set(change.id, prevBreaks);
    if (v.group_id === null) v.group_id = groupId;
    v.marks = v.marks.filter((m) => m.start !== span[0]);
    if (shift !== 0) {
      for (const m of v.marks) {
        if (m.start < span[1]) continue;
        m.start += shift;
        m.end += shift;
      }
    }
    if (kind !== 'revert') {
      if (!mark) v.counter = occurrence + 1;
      v.marks.push({
        start: wordStart,
        end: wordStart + after.length,
        original,
        current: after,
        pos,
        index: occurrence,
        change_id: change.id,
        kind,
        group_id: groupId,
        chunk_id: occ ? occ.chunk_id : null,
        chunk_char_start: occ ? occ.char_start : null,
        chunk_char_end: occ ? occ.char_end : null,
        rank: occ ? occ.rank : null,
        score: occ ? occ.score : null,
      });
    }
    const sourceChunk = occ
      ? {
          chunk_id: occ.chunk_id,
          char_start: occ.char_start,
          char_end: occ.char_end,
          rank: occ.rank,
          score: occ.score,
        }
      : null;
    return { change, extra: { candidate: p.candidate, source_chunk: sourceChunk } };
  }

  /**
   * POST /v2/variants/:id/choose: the same swap a click makes, for a chosen word of the ranked list (via "list") or
   * another form of the word (via "forms"). A form the passages lack is made from the lemma and has no passage.
   */
  private choose(v: VariantRec, body: Body): MockResponse {
    for (const k of Object.keys(body))
      if (!['expected_revision', 'char_start', 'char_end', 'group_id', 'form', 'via'].includes(k))
        return this.err('invalid_request', 'The request contains unsupported fields.', 422, {
          fields: [k],
        });
    const groupId = body.group_id;
    if (typeof groupId !== 'string') return this.bad('group_id is required.', 'group_id');
    if (v.group_id !== null && v.group_id !== groupId)
      return this.err(
        'variant_bound_to_other_group',
        'This variant is bound to a different paragraph group.',
        409,
        { bound_group_id: v.group_id },
      );
    const via = body.via ?? 'list';
    const form = typeof body.form === 'string' ? body.form.trim() : '';
    if (!form || form.length > 80 || /\s/.test(form))
      return this.bad('form must be one word.', 'form');
    if (via !== 'list' && via !== 'forms') return this.bad('via must be list or forms.', 'via');
    const stale = this.checkRevision(v, body);
    if (stale) return stale;
    const g = this.find(this.groups, groupId);
    if (!g) return this.nf('group', groupId);
    const span = this.span(v, body);
    if (!span)
      return this.err(
        'invalid_span',
        'char_start and char_end must be integer offsets within the text.',
        422,
      );
    if (span[0] === span[1]) return this.err('not_a_word', 'Choose a word.', 422);
    const mark = v.marks.find((m) => m.start === span[0] && m.end === span[0] + m.current.length);
    const text = v.current_text;
    const currentWord = text.slice(span[0], span[1]);
    let pos: string;
    let original: string;
    if (!mark) {
      const token = this.tokens(text).find(
        (t) => t.char_start === span[0] && t.char_end === span[1],
      );
      if (!token || !token.is_word)
        return this.err('not_a_word', 'That span is not exactly one word.', 422);
      pos = String(token.pos);
      original = currentWord;
    } else {
      pos = mark.pos;
      original = mark.original;
    }
    const lex = this.lexicon(g);
    let after: string;
    let occ: LexiconForm['occurrences'][number] | null;
    let generated = false;
    const mirror = (f: string) =>
      currentWord[0] === currentWord[0]!.toUpperCase() &&
      currentWord[0] !== currentWord[0]!.toLowerCase()
        ? f[0]!.toUpperCase() + f.slice(1)
        : f;
    if (via === 'list') {
      const e = (lex[pos] ?? []).find((f) => f.form.toLowerCase() === form.toLowerCase());
      if (!e)
        return this.err(
          'not_a_candidate',
          `\u201c${form}\u201d is not one of this group's ${pos} words.`,
          422,
          {
            form,
            pos,
          },
        );
      after = e.form;
      occ = e.occurrences[0] ?? null;
    } else {
      const lemma = lemmaOf(currentWord, pos);
      const made = inflect(lemma, pos).find((f) => f.form === form.toLowerCase());
      const e = Object.values(lex)
        .flat()
        .find(
          (f) =>
            f.form.toLowerCase() === form.toLowerCase() &&
            (f.lemma === lemma || (lex[pos] ?? []).includes(f)),
        );
      if (!e && !made)
        return this.err(
          'not_a_form',
          `\u201c${form}\u201d is not a form of \u201c${lemma}\u201d.`,
          422,
          {
            form,
            lemma,
          },
        );
      after = mirror(e ? e.form : made!.form);
      occ = e ? (e.occurrences[0] ?? null) : null;
      generated = !e;
    }
    if (after === currentWord) return this.err('no_change', 'The word is already that.', 422);
    const kind: ChangeKind = mark && after === mark.original ? 'revert' : mark ? 'cycle' : 'swap';
    if (kind === 'revert') occ = null;
    return this.applySwap(v, {
      groupId,
      span,
      pos,
      original,
      mark,
      kind,
      after,
      occ,
      occurrence: mark ? mark.index : (v.counter ?? 0),
      candidate: {
        position: -1,
        count: (lex[pos] ?? []).length,
        form: after,
        original,
        pos,
        via,
        generated,
      },
    });
  }
}
