/* eslint-disable @typescript-eslint/no-explicit-any */
// Port of godot/speculate/tests/contract/contract_suite.gd. Calls every endpoint once with invented data and asserts
// the shape of each result. The same sections run against the mock (MSW) and against a real engine over HTTP, so the
// two cannot drift apart. Canonical shapes: "Response shapes" in engine/wisp_slice/v2/README.md.
//
// Shape spec: {key: type}. Types: s string, i integer, n number, b bool, a array, o object, * anything; a trailing ?
// allows null. Every listed key must be present. Extra keys are allowed here; the runner also compares the exact key
// sets the mock and the engine returned (see compareShapes).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Api } from '../../src/api';
import type { ApiResult } from '../../src/api/client';
import type { ThemeSpec } from '../../src/api/types';
import { newCompositionFrame } from '../../src/features/zines/model';

type Spec = Record<string, string>;
type J = any;

const SOURCE: Spec = {
  id: 's',
  path: 's',
  format: 's',
  sha256: 's',
  size_bytes: 'i',
  title: 's',
  authors: 'a',
  tags: 'a',
  metadata: 'o',
  status: 's',
  imported_at: 's',
  deleted_at: 's?',
  collections: 'a',
  databases: 'a',
};
const FOLDER_PREVIEW: Spec = {
  path: 's',
  name: 's',
  total_files: 'i',
  formats: 'o',
  subfolders: 'i',
  same_book_pairs: 'i',
  unsupported: 'a',
  unsupported_count: 'i',
  already_imported: 'i',
  would_import: 'o',
  author_folders: 'a',
};
const CATALOG: Spec = {
  applied: 'b',
  rows: 'i',
  columns: 'a',
  detail_columns: 'a',
  matched_rows: 'i',
  matches: 'a',
  unmatched: 'a',
  matched_sources: 'i',
  sources_changed: 'i',
  updated_sources: 'i',
};
const ESTIMATE: Spec = {
  sources: 'a',
  words: 'i',
  passages: 'i',
  skipped: 'i',
  exact: 'b',
  embedding_passes: 'i',
  vector_bytes: 'i?',
  hide_names: 'b',
};
const CLEANUP: Spec = {
  source_id: 's',
  min_passage_words: 'i',
  passages: 'i',
  kept_passages: 'i',
  skipped_count: 'i',
  counts: 'o',
  skipped: 'a',
  has_more: 'b',
};
const PASSAGE_PREVIEW: Spec = {
  source_id: 's',
  title: 's',
  format: 's',
  chunking: 'o',
  total_words: 'i',
  passage_count: 'i',
  passage_words: 'i',
  left_out_words: 'i',
  flagged: 'i',
  items: 'a',
  truncated: 'b',
  outline: 'a',
  markers: 'o',
  exclusions: 'o',
  stale: 'a',
  changed: 'b',
  text_length: 'i',
};
const PASSAGE_CARD: Spec = {
  kind: 's',
  n: 'i',
  start: 'i',
  end: 'i',
  words: 'i',
  text: 's',
  section: 'i',
  flags: 'a',
  notes: 'a',
  split: 'b',
};
const PASSAGE_GAP: Spec = {
  kind: 's',
  start: 'i',
  end: 'i',
  words: 'i',
  excerpt: 's',
  causes: 'a',
};
const PASSAGE_CAUSE: Spec = {
  kind: 's',
  reason: 's',
  start: 'i',
  end: 'i',
  code: 's?',
  scope: 's?',
  label: 's?',
};
const PASSAGE_SECTION: Spec = {
  index: 'i',
  label: 's',
  kind: 's',
  start: 'i',
  end: 'i',
  words: 'i',
  paragraphs: 'i',
  passages: 'i',
  state: 's',
  suggested: 'o?',
  put_back: 'b',
};
const SAVED_EXCLUSIONS: Spec = {
  source_id: 's',
  exclusions: 'o',
  stale: 'a',
  has_exclusions: 'b',
  databases: 'a',
};
const PASSAGE_CHANGES: Spec = { db_id: 's', up_to_date: 'b', sources: 'a' };
const PASSAGE_CHANGE: Spec = {
  source_id: 's',
  title: 's',
  kept: 'i',
  added: 'i',
  removed: 'i',
  blocked_by_groups: 'a',
  error: 'o?',
};
const TEXTS_FOLDER: Spec = {
  preview: 'b',
  found: 'i',
  would_add: 'a',
  texts: 'a',
  already_imported: 'a',
  skipped: 'a',
  errors: 'a',
};
const TEXT_SUMMARY: Spec = {
  id: 's',
  title: 's',
  authors: 'a',
  tags: 'a',
  metadata: 'o',
  sha256: 's',
  page_breaks: 'a',
  origin_path: 's?',
  created_at: 's',
  deleted_at: 's?',
  length: 'i',
};
const COLLECTION: Spec = {
  id: 's',
  name: 's',
  description: 's',
  tags: 'a',
  created_at: 's',
  deleted_at: 's?',
  member_count: 'i',
  sources: 'a',
};
const JOB: Spec = {
  id: 's',
  db_id: 's',
  kind: 's',
  status: 's',
  progress: 'o',
  error: 'o?',
  created_at: 's',
  started_at: 's?',
  finished_at: 's?',
  updated_at: 's',
};
const DATABASE: Spec = {
  id: 's',
  title: 's',
  description: 's',
  tags: 'a',
  kind: 's',
  collection_id: 's?',
  model: 's',
  model_digest: 's',
  chunking: 'o',
  dimension: 'i',
  pinned: 'b',
  sort_order: 'i',
  created_at: 's',
  deleted_at: 's?',
  member_count: 'i',
  chunk_count: 'i',
  out_of_date: 'b',
  pending_members: 'i',
  removed_members: 'i',
  latest_job: 'o?',
  options: 'o',
  source_titles: 'a',
  collection_name: 's?',
};
const CHUNK: Spec = {
  id: 's',
  db_id: 's',
  source_id: 's',
  seq: 'i',
  global_seq: 'i',
  text: 's',
  char_start: 'i',
  char_end: 'i',
  page_start: 'i?',
  page_end: 'i?',
  section_label: 's?',
};
const HIT: Spec = {
  rank: 'i',
  score: 'n',
  chunk_id: 's',
  source_id: 's',
  source_title: 's',
  authors: 'a',
  page_start: 'i?',
  page_end: 'i?',
  seq: 'i',
  global_seq: 'i',
  position: 'n',
  text: 's',
};
const GROUP: Spec = {
  id: 's',
  name: 's',
  description: 's',
  db_id: 's',
  query: 'o',
  query_text: 's',
  model: 's',
  top_n: 'i',
  per_source: 'b',
  created_at: 's',
  deleted_at: 's?',
  member_count: 'i',
  excluded_count: 'i',
};
const LABEL: Spec = {
  id: 's',
  db_id: 's',
  name: 's',
  description: 's',
  like_count: 'i',
  unlike_count: 'i',
  seed: 'o?',
  created_at: 's',
  updated_at: 's',
};
const LABEL_SEED: Spec = {
  field: 's',
  field_label: 's',
  value: 's',
  label: 's',
  others_as_counter: 'b',
  like_source_count: 'i',
  unlike_source_count: 'i',
};
const LABEL_SCORES: Spec = {
  label_id: 's',
  db_id: 's',
  model: 's',
  passage_count: 'i',
  scored_count: 'i',
  counts: 'o',
  confidence: 'o',
  percentile: 'a',
  top: 'a',
  bottom: 'a',
};
const LABEL_COUNTS: Spec = {
  like: 'i',
  unlike: 'i',
  seed_like_passages: 'i',
  seed_unlike_passages: 'i',
  gone: 'i',
  licence: 'i',
  used_like: 'i',
  used_unlike: 'i',
};
const LABEL_PASSAGE: Spec = {
  chunk_id: 's',
  source_id: 's',
  source_title: 's',
  text: 's',
  score: 'n',
  percentile: 'n',
};
const TEXT: Spec = {
  id: 's',
  title: 's',
  authors: 'a',
  tags: 'a',
  metadata: 'o',
  sha256: 's',
  page_breaks: 'a',
  origin_path: 's?',
  created_at: 's',
  deleted_at: 's?',
  length: 'i',
};
const VARIANT: Spec = {
  id: 's',
  text_id: 's',
  parent_variant_id: 's?',
  name: 's',
  group_id: 's?',
  revision: 'i',
  mark_theme: 's',
  passage_theme: 's',
  created_at: 's',
  updated_at: 's',
  deleted_at: 's?',
  change_count: 'i',
  group_name: 's?',
  current_text: 's',
  page_breaks: 'a',
  pages: 'a',
  marks: 'a',
  can_undo: 'b',
};
const CHANGE: Spec = {
  id: 's',
  variant_id: 's',
  revision: 'i',
  kind: 's',
  char_start: 'i?',
  char_end: 'i?',
  before: 's',
  after: 's',
  pos: 's?',
  group_id: 's?',
  chunk_id: 's?',
  chunk_char_start: 'i?',
  chunk_char_end: 'i?',
  rank: 'i?',
  score: 'n?',
  undoes: 's?',
  created_at: 's',
};
const PROJECT: Spec = {
  id: 's',
  name: 's',
  description: 's',
  tags: 'a',
  created_at: 's',
  deleted_at: 's?',
  items: 'a',
};
const TERMINAL = ['completed', 'failed', 'cancelled', 'interrupted'];
const merged = (a: Spec, b: Spec): Spec => ({ ...a, ...b });
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface ContractOptions {
  /** Folder holding harbour.txt, lantern.txt, orchard.txt and notes.rtf. */
  dir: string;
  jobTimeoutS?: number;
}

export class ContractSuite {
  readonly failures: string[] = [];
  checks = 0;
  /** label -> sorted key list (compared mock vs engine by compareShapes). */
  readonly observed: Record<string, string[]> = {};
  readonly dir: string;
  readonly jobTimeoutS: number;
  /** State shared between sections: ids created by earlier sections. */
  readonly s: Record<string, any> = {};

  constructor(
    readonly api: Api,
    options: ContractOptions,
  ) {
    this.dir = options.dir.replace(/[\\/]+$/, '');
    this.jobTimeoutS = options.jobTimeoutS ?? 120;
  }

  // ------------------------------------------------------------------ assertions
  fail(message: string): void {
    this.failures.push(message);
  }
  expect(cond: unknown, message: string): boolean {
    this.checks++;
    if (!cond) this.fail(message);
    return Boolean(cond);
  }
  private typeOk(v: unknown, t: string): boolean {
    switch (t) {
      case 's':
        return typeof v === 'string';
      case 'i':
        return typeof v === 'number' && Number.isInteger(v);
      case 'n':
        return typeof v === 'number';
      case 'b':
        return typeof v === 'boolean';
      case 'a':
        return Array.isArray(v);
      case 'o':
        return v !== null && typeof v === 'object' && !Array.isArray(v);
    }
    return true;
  }
  shape(v: J, spec: Spec, label: string, observe = true): boolean {
    this.checks++;
    if (v === null || typeof v !== 'object' || Array.isArray(v)) {
      this.fail(`${label} is not an object (${String(JSON.stringify(v)).slice(0, 80)})`);
      return false;
    }
    let good = true;
    for (const [key, raw] of Object.entries(spec)) {
      const nullable = raw.endsWith('?');
      const t = raw.replace(/\?$/, '');
      if (!(key in v)) {
        this.fail(`${label} lacks '${key}'`);
        good = false;
        continue;
      }
      if (v[key] === null) {
        if (!nullable) {
          this.fail(`${label}.${key} is null`);
          good = false;
        }
        continue;
      }
      if (!this.typeOk(v[key], t)) {
        this.fail(
          `${label}.${key} should be ${t} but is ${String(JSON.stringify(v[key])).slice(0, 60)}`,
        );
        good = false;
      }
    }
    if (observe) this.observed[label] = Object.keys(v).sort();
    return good;
  }
  /** Success with a non-empty body (and the expected status). Returns the data, or null after recording a failure. */
  ok<T>(r: ApiResult<T>, label: string, status = -1): any {
    this.checks++;
    if (!r.ok) {
      this.fail(`${label} failed: ${r.error.code} ${r.error.message} (HTTP ${r.status})`);
      return null;
    }
    if (Object.keys(r.data as object).length === 0) {
      this.fail(`${label} returned an empty object`);
      return null;
    }
    if (status !== -1 && r.status !== status) {
      this.fail(`${label} status ${r.status}, want ${status}`);
      return null;
    }
    return r.data;
  }
  err(r: ApiResult<unknown>, label: string, code: string, status: number): void {
    this.checks++;
    if (r.ok) {
      this.fail(`${label} unexpectedly succeeded`);
      return;
    }
    if (r.error.code !== code || r.status !== status || r.error.message === '')
      this.fail(
        `${label}: got ${r.error.code}/${r.status}/'${r.error.message}', want ${code}/${status} with a message`,
      );
  }
  listOf(data: J, key: string, spec: Spec, label: string, min = 0): any[] {
    this.checks++;
    const rows = data?.[key];
    if (!Array.isArray(rows)) {
      this.fail(`${label}: '${key}' is not an array`);
      return [];
    }
    if (rows.length < min)
      this.fail(`${label}: expected at least ${min} '${key}', got ${rows.length}`);
    for (let i = 0; i < Math.min(rows.length, 3); i++) this.shape(rows[i], spec, label, i === 0);
    return rows;
  }
  async waitJob(jobId: string, label: string): Promise<J> {
    const deadline = Date.now() + this.jobTimeoutS * 1000;
    let last: J = {};
    while (Date.now() < deadline) {
      const d = this.ok(await this.api.getJob(jobId), `${label} get_job`);
      if (!d) return {};
      last = d.job;
      if (TERMINAL.includes(last.status)) break;
      await sleep(150);
    }
    this.shape(last, JOB, 'job');
    if (last.status !== 'completed')
      this.fail(`${label} did not complete: ${JSON.stringify(last.error ?? last.status)}`);
    return last;
  }
  get paths() {
    return {
      a: `${this.dir}/harbour.txt`,
      b: `${this.dir}/lantern.txt`,
      c: `${this.dir}/orchard.txt`,
      x: `${this.dir}/notes.rtf`,
    };
  }

  summary(): string {
    return `${this.checks} checks, ${this.failures.length} failures`;
  }

  // ------------------------------------------------------------------ the sections, in dependency order
  readonly sections: { name: string; run: () => Promise<void> }[] = [
    { name: 'models', run: () => this.models() },
    { name: 'sources', run: () => this.sources() },
    { name: 'collections', run: () => this.collections() },
    { name: 'databases and jobs', run: () => this.databasesAndJobs() },
    { name: 'chunks and map', run: () => this.chunksAndMap() },
    { name: 'observe', run: () => this.observe() },
    { name: 'theme words (3A)', run: () => this.themeWords() },
    { name: 'paragraph groups', run: () => this.groups() },
    { name: 'saved labels (3B)', run: () => this.labels() },
    { name: 'editable texts and variants', run: () => this.textsAndVariants() },
    { name: 'zines (pinned versions)', run: () => this.zinePins() },
    { name: 'projects', run: () => this.projects() },
    { name: 'project archives (export, inspect, import)', run: () => this.archives() },
    { name: 'trash and deletes', run: () => this.trashAndDeletes() },
    { name: 'zines (list only)', run: () => this.zines() },
    { name: 'import tools (preview, details, estimate)', run: () => this.importTools() },
    { name: 'passage preview and formats (2B)', run: () => this.passagePreview() },
    { name: 'build options (3D)', run: () => this.buildOptions() },
  ];

  async models(): Promise<void> {
    const { api, s } = this;
    const d = this.ok(await api.listModels(), 'list_models', 200);
    this.expect(typeof d?.healthy === 'boolean' && d.healthy, 'list_models: healthy');
    this.shape(d?.health, { ok: 'b', endpoint: 's', message: 's' }, 'health');
    const models = this.listOf(
      d,
      'models',
      { name: 's', dimension: 'i', digest: 's?', available: 'b', clustering: 'b' },
      'model',
      1,
    );
    s.model = '';
    s.clustering = false;
    for (const m of models) {
      if (m.available === true) {
        s.model = String(m.name);
        s.clustering = m.clustering === true;
        break;
      }
    }
    this.expect(s.model !== '', 'list_models: a model is available');
  }

  async sources(): Promise<void> {
    const { api, s } = this;
    const { a, b, x } = this.paths;
    let d = this.ok(await api.importSources([a, b, x]), 'import_sources', 201);
    const srcs = this.listOf(d, 'sources', SOURCE, 'source', 2);
    this.expect(
      srcs.length === 2 && srcs[0].already_imported === false,
      'import_sources: two new sources',
    );
    const errs = this.listOf(
      d,
      'errors',
      { path: 's', code: 's', message: 's' },
      'import_error',
      1,
    );
    this.expect(
      errs.length === 1 && errs[0].code === 'unsupported_source',
      'import_sources: .docx refused as unsupported_source',
    );
    this.expect(
      d?.sources.filter((q: J) => !q.already_imported).length === 2 &&
        d.sources.filter((q: J) => q.already_imported).length === 0,
      'imported_sources / existing_sources',
    );
    s.ids = { a: String(srcs[0].id), b: String(srcs[1].id) };
    d = this.ok(await api.importSources([a]), 'import_sources (again)', 201);
    this.expect(
      d?.sources.filter((q: J) => q.already_imported).length === 1 && d.sources[0].id === s.ids.a,
      'import_sources: re-import is already_imported',
    );
    d = this.ok(
      await api.importFolder(this.dir, { name: 'Folder collection' }),
      'import_folder',
      201,
    );
    this.shape(d?.collection, COLLECTION, 'collection');
    this.expect(d?.sources.length === 3, 'import_folder: three sources (two already imported)');
    this.expect(
      d?.sources.filter((q: J) => q.already_imported).length === 2 &&
        d.sources.filter((q: J) => !q.already_imported).length === 1,
      'import_folder: already_imported flags',
    );
    this.expect(
      Array.isArray(d?.unsupported) && d.unsupported.length === 1,
      'import_folder: unsupported list',
    );
    this.expect(Array.isArray(d?.errors) && d.errors.length === 0, 'import_folder: no errors');
    this.expect(d?.collection.member_count === 3, 'import_folder: collection has three members');
    for (const q of d?.sources ?? []) if (!q.already_imported) s.ids.c = String(q.id);
    s.folderCollection = String(d?.collection?.id ?? '');
    d = this.ok(await api.listSources(), 'list_sources', 200);
    this.listOf(d, 'sources', SOURCE, 'source', 3);
    const withBoth = (d?.sources ?? []).filter((q: J) => q.id === s.ids.a);
    this.expect(
      withBoth.length === 1 &&
        withBoth[0].collections.length === 1 &&
        'name' in withBoth[0].collections[0],
      'list_sources: source.collections [{id,name}]',
    );
    let r: ApiResult<J> = await api.listSources('harbour.txt');
    this.expect(r.ok && r.data.sources.length === 1, 'list_sources: q filters');
    r = await api.listSources('', 'no-such-tag');
    this.expect(r.ok && r.data.sources.length === 0, 'list_sources: tag filters');
    d = this.ok(
      await api.patchSource(s.ids.a, {
        title: 'Harbour Notes',
        tags: ['sea'],
        authors: ['Ada Invented'],
        metadata: { k: 'v' },
      }),
      'patch_source',
      200,
    );
    this.shape(d?.source, SOURCE, 'source');
    this.expect(
      d?.source.title === 'Harbour Notes' &&
        isDeepStrictEqual(d.source.tags, ['sea']) &&
        isDeepStrictEqual(d.source.metadata, { k: 'v' }),
      'patch_source: fields saved',
    );
    d = this.ok(await api.verifySource(s.ids.a), 'verify_source', 200);
    this.expect(d?.source.status === 'ok', 'verify_source: status ok');
    d = this.ok(await api.relinkSource(s.ids.a, a, false), 'relink_source', 200);
    this.shape(d?.source, SOURCE, 'source');
    d = this.ok(await api.getSourceText(s.ids.a, 0, 120), 'get_source_text', 200);
    this.shape(
      d,
      { source_id: 's', text: 's', offset: 'i', next_offset: 'i?', total: 'i' },
      'source_text',
    );
    this.expect(
      String(d?.text ?? '').length <= 120 && d?.next_offset !== null,
      'get_source_text: paginates',
    );
    this.err(
      await api.getSourceText(s.ids.a, 99999999, 10),
      'get_source_text beyond the end',
      'invalid_source_page',
      422,
    );
    this.err(
      await api.patchSource('src_nope', { title: 'x' }),
      'patch_source unknown',
      'source_not_found',
      404,
    );
  }

  async collections(): Promise<void> {
    const { api, s } = this;
    let d = this.ok(
      await api.createCollection('Coastal', 'Sea texts', ['t']),
      'create_collection',
      201,
    );
    this.shape(d?.collection, COLLECTION, 'collection');
    s.coastal = String(d?.collection?.id);
    d = this.ok(
      await api.patchCollection(s.coastal, { name: 'Coastal papers' }),
      'patch_collection',
      200,
    );
    this.expect(d?.collection.name === 'Coastal papers', 'patch_collection: renamed');
    d = this.ok(
      await api.addCollectionMembers(s.coastal, [s.ids.a, s.ids.b]),
      'add_collection_members',
      200,
    );
    this.expect(
      d?.collection.member_count === 2 && d.collection.sources.length === 2,
      'add_collection_members: two members',
    );
    this.shape(d?.collection.sources[0], SOURCE, 'source');
    d = this.ok(
      await api.removeCollectionMember(s.coastal, s.ids.b),
      'remove_collection_member',
      200,
    );
    this.expect(d?.collection.member_count === 1, 'remove_collection_member: one member left');
    d = this.ok(await api.listCollections(), 'list_collections', 200);
    this.listOf(d, 'collections', COLLECTION, 'collection', 2);
    this.err(
      await api.removeCollectionMember(s.coastal, s.ids.b),
      'remove_collection_member twice',
      'collection_member_not_found',
      404,
    );
  }

  async databasesAndJobs(): Promise<void> {
    const { api, s } = this;
    const chunking = { mode: 'paragraph' } as const;
    this.err(
      await api.createDatabase({
        title: 'x',
        model: s.model,
        chunking,
        source_ids: [s.ids.a],
        collection_id: s.coastal,
      }),
      'create_database with sources and collection',
      'invalid_request',
      422,
    );
    this.err(
      await api.createDatabase({
        title: 'x',
        model: 'no-such-model',
        chunking,
        source_ids: [s.ids.a],
      }),
      'create_database with unknown model',
      'model_not_configured',
      422,
    );
    let d = this.ok(
      await api.createDatabase({
        title: 'Contract DB',
        description: 'd',
        tags: ['x'],
        model: s.model,
        chunking,
        source_ids: [s.ids.a, s.ids.b],
      }),
      'create_database',
      202,
    );
    this.shape(d?.database, DATABASE, 'database');
    this.shape(d?.job, JOB, 'job');
    s.dbId = String(d?.database?.id);
    await this.waitJob(String(d?.job?.id), 'create_database');
    d = this.ok(await api.listDatabases('contract'), 'list_databases', 200);
    const dbs = this.listOf(d, 'databases', DATABASE, 'database', 1);
    const db = dbs[0] ?? {};
    this.expect(
      db.member_count === 2 &&
        Number(db.chunk_count ?? 0) > 0 &&
        (db.source_titles ?? []).length === 2,
      'list_databases: counts and source_titles',
    );
    this.expect(
      db.collection_name === null && db.out_of_date === false && db.kind === 'sources',
      'list_databases: sources database',
    );
    const r: ApiResult<J> = await api.listDatabases('', 'no-such-tag');
    this.expect(r.ok && r.data.databases.length === 0, 'list_databases: tag filters');
    d = this.ok(
      await api.patchDatabase(s.dbId, {
        title: 'Contract DB 2',
        description: 'd2',
        tags: ['x', 'y'],
        pinned: true,
        sort_order: 1,
      }),
      'patch_database',
      200,
    );
    this.shape(d?.database, DATABASE, 'database');
    this.expect(
      d?.database.pinned === true && d.database.title === 'Contract DB 2',
      'patch_database: fields saved',
    );
    d = this.ok(await api.addToDatabase(s.dbId, [s.ids.c]), 'add_to_database', 202);
    this.shape(d?.job, JOB, 'job');
    await this.waitJob(String(d?.job?.id), 'add_to_database');
    d = this.ok(await api.listDatabases(), 'list_databases', 200);
    const grown = (d?.databases ?? []).filter((q: J) => q.id === s.dbId);
    this.expect(
      grown.length === 1 && grown[0].member_count === 3 && grown[0].source_titles.length === 3,
      'add_to_database: three sources embedded',
    );
    this.err(
      await api.addToDatabase(s.dbId, [s.ids.c]),
      'add_to_database duplicate',
      'source_already_in_database',
      409,
    );
    this.err(
      await api.embedChanges(s.dbId),
      'embed_changes on a sources database',
      'embed_changes_needs_collection',
      409,
    );
    // collection database: out of date, then embed changes
    d = this.ok(await api.createCollection('Live', '', []), 'create_collection (Live)');
    const live = String(d?.collection?.id ?? '');
    await api.addCollectionMembers(live, [s.ids.a]);
    d = this.ok(
      await api.createDatabase({
        title: 'Live DB',
        model: s.model,
        chunking: { mode: 'sentences', size: 2 },
        collection_id: live,
      }),
      'create_database from a collection',
      202,
    );
    this.expect(
      d?.database.kind === 'collection' && d.database.collection_name === 'Live',
      'create_database: collection kind and name',
    );
    s.liveDb = String(d?.database?.id ?? '');
    await this.waitJob(String(d?.job?.id ?? ''), 'create collection database');
    await api.addCollectionMembers(live, [s.ids.b]);
    d = this.ok(await api.listDatabases(), 'list_databases');
    const stale = (d?.databases ?? []).filter((q: J) => q.id === s.liveDb);
    this.expect(
      stale.length === 1 && stale[0].out_of_date === true && stale[0].pending_members === 1,
      'collection database is out of date after a member is added',
    );
    d = this.ok(await api.embedChanges(s.liveDb), 'embed_changes', 202);
    this.shape(d?.database, DATABASE, 'database');
    this.shape(d?.job, JOB, 'job');
    const embedJobId = String(d?.job?.id);
    await this.waitJob(embedJobId, 'embed_changes');
    d = this.ok(await api.listDatabases(), 'list_databases');
    const fresh = (d?.databases ?? []).filter((q: J) => q.id === s.liveDb);
    this.expect(
      fresh.length === 1 && fresh[0].out_of_date === false && fresh[0].member_count === 2,
      'embed_changes brings the database up to date',
    );
    this.err(
      await api.embedChanges(s.liveDb),
      'embed_changes when up to date',
      'database_up_to_date',
      409,
    );
    d = this.ok(await api.cancelJob(embedJobId), 'cancel_job (finished job)', 200);
    this.shape(d?.job, JOB, 'job');
    this.expect(d?.job.status === 'completed', 'cancel_job: a finished job is returned unchanged');
    // cancel a job while it may still run
    d = this.ok(
      await api.createDatabase({
        title: 'Cancel me',
        model: s.model,
        chunking,
        source_ids: [s.ids.a],
      }),
      'create_database (to cancel)',
      202,
    );
    const doomedDb = String(d?.database?.id);
    const doomedJob = String(d?.job?.id);
    this.ok(await api.cancelJob(doomedJob), 'cancel_job', 200);
    let seen = '';
    for (let i = 0; i < 200; i++) {
      const rj = await api.getJob(doomedJob);
      seen = rj.ok ? String(rj.data.job.status) : '';
      if (TERMINAL.includes(seen)) break;
      await sleep(100);
    }
    this.expect(
      ['cancelled', 'completed'].includes(seen),
      `cancelled job reaches a terminal state (got ${seen})`,
    );
    d = this.ok(await api.listDatabases(), 'list_databases');
    const still = (d?.databases ?? []).filter((q: J) => q.id === doomedDb);
    this.expect(
      (still.length === 0) === (seen === 'cancelled'),
      'a cancelled create job leaves no database; a finished one keeps it',
    );
    if (still.length > 0) await api.deleteDatabase(doomedDb);
    this.err(await api.getJob('job_nope'), 'get_job unknown', 'job_not_found', 404);
  }

  async chunksAndMap(): Promise<void> {
    const { api, s } = this;
    let d = this.ok(await api.listChunks(s.dbId, 0, 2), 'list_chunks', 200);
    this.shape(d, { db_id: 's', total: 'i', offset: 'i', limit: 'i', chunks: 'a' }, 'chunk_page');
    const chunks = this.listOf(d, 'chunks', CHUNK, 'chunk', 2);
    this.expect(chunks.length === 2 && (d?.total ?? 0) >= 2, 'list_chunks: page of two');
    d = this.ok(await api.getChunk(String(chunks[0].id)), 'get_chunk', 200);
    const full = d?.chunk;
    this.shape(
      full,
      merged(CHUNK, { source_snapshot: 'o', vector_batch: 's', vector_row: 'i', neighbours: 'o' }),
      'chunk_full',
    );
    this.shape(
      full?.neighbours,
      { previous_id: 's?', next_id: 's?', global_previous_id: 's?', global_next_id: 's?' },
      'chunk_neighbours',
    );
    this.shape(
      full?.source_snapshot,
      { title: 's', authors: 'a', tags: 'a', metadata: 'o' },
      'chunk_snapshot',
    );
    this.err(await api.getChunk('chk_nope'), 'get_chunk unknown', 'chunk_not_found', 404);
    d = this.ok(await api.getMap(s.dbId), 'get_map', 200);
    this.shape(
      d,
      {
        db_id: 's',
        chunk_count: 'i',
        model: 's',
        cached: 'b',
        points: 'a',
        edges: 'a',
        k: 'i',
        layout: 's',
        layout_status: 's',
        layout_job_id: 's?',
        grouping: 's',
      },
      'map',
    );
    this.expect(d?.grouping === 'source', 'get_map: the default arrangement says "source"');
    this.expect(
      ['umap', 'pca'].includes(d?.layout) &&
        ['ready', 'computing', 'failed', 'unavailable'].includes(d?.layout_status),
      'get_map: layout and layout_status are in their sets',
    );
    if ((d?.points ?? []).length > 0) {
      this.shape(
        d.points[0],
        { chunk_id: 's', x: 'n', y: 'n', z: 'n', source_id: 's', seq: 'i' },
        'map_point',
      );
      this.expect(d.points.length === d.chunk_count, 'get_map: one point per chunk');
    }
    if ((d?.edges ?? []).length > 0)
      this.expect(
        Array.isArray(d.edges[0]) && d.edges[0].length === 2,
        'get_map: edges are index pairs',
      );
    await this.groupByTheme(d);
  }

  /**
   * Group by theme (package 2C): the map and the regions can be asked for with each source's own mean set aside. The
   * same passages come back in the same order, the answer says which arrangement it is, and an unknown arrangement is
   * refused. (The contract database has two or more sources, and too few passages for a layout or regions.)
   */
  private async groupByTheme(plain: J): Promise<void> {
    const { api, s } = this;
    const themed = this.ok(await api.getMap(s.dbId, { grouping: 'theme' }), 'get_map (theme)', 200);
    this.expect(
      themed?.grouping === 'theme' &&
        themed.chunk_count === plain?.chunk_count &&
        themed.points.every((p: J, i: number) => p.chunk_id === plain.points[i].chunk_id),
      'get_map (theme): the same passages in the same order, labelled as the theme arrangement',
    );
    this.expect(
      ['umap', 'pca'].includes(themed?.layout) &&
        ['ready', 'computing', 'failed', 'unavailable'].includes(themed?.layout_status),
      'get_map (theme): layout and layout_status are in their sets',
    );
    const regions = this.ok(
      await api.getRegions(s.dbId, { grouping: 'theme' }),
      'get_regions (theme)',
      200,
    );
    this.expect(
      regions?.grouping === 'theme' &&
        ['ready', 'computing', 'failed', 'unavailable'].includes(regions.status),
      'get_regions (theme): says which arrangement the regions belong to',
    );
    const own = this.ok(await api.getRegions(s.dbId), 'get_regions (default)', 200);
    this.expect(own?.grouping === 'source', 'get_regions: the default arrangement says "source"');
    this.err(
      await api.getMap(s.dbId, { grouping: 'sideways' as never }),
      'get_map with an unknown arrangement',
      'invalid_request',
      422,
    );
    this.err(
      await api.queryDatabase(s.dbId, {
        query: { kind: 'region', level: 'fine', region: 0, grouping: 'sideways' as never },
        top_n: 3,
        per_source: false,
      }),
      'query_database (region) with an unknown arrangement',
      'invalid_query',
      422,
    );
  }

  /** Facets for the Filters panel, and `only_sources` / `must_contain` on queries, compare cells and groups. */
  private async filters(): Promise<void> {
    const { api, s } = this;
    const q = { kind: 'text', text: 'the sea and the harbour light' } as const;
    let d = this.ok(await api.getFacets(s.dbId), 'get_facets', 200);
    this.shape(
      d,
      { db_id: 's', source_count: 'i', passage_count: 'i', sources: 'a', fields: 'a' },
      'facets',
    );
    this.shape(
      d?.sources?.[0],
      { id: 's', title: 's', authors: 'a', tags: 'a', metadata: 'o', chunk_count: 'i' },
      'facet_source',
    );
    const fields: J[] = d?.fields ?? [];
    this.expect(fields.length > 0, 'get_facets: the sources carry fields');
    if (fields[0]) {
      this.shape(
        fields[0],
        { key: 's', label: 's', kind: 's', multi: 'b', set_count: 'i', values: 'a' },
        'facet_field',
      );
      this.shape(
        fields[0].values[0],
        { value: 's', label: 's', role: 's', sources: 'i', passages: 'i', source_ids: 'a' },
        'facet_value',
      );
    }
    this.expect(
      fields.every((f: J) => ['categorical', 'numeric', 'year'].includes(f.kind)) &&
        fields.every((f: J) =>
          f.values.every((v: J) => v.sources === v.source_ids.length && v.passages >= v.sources),
        ),
      'get_facets: kinds are known and counts add up',
    );
    this.err(await api.getFacets('edb_nope'), 'get_facets unknown db', 'database_not_found', 404);
    const ids: string[] = (d?.sources ?? []).map((x: J) => x.id);
    const one = ids.slice(0, 1);
    d = this.ok(
      await api.queryDatabase(s.dbId, {
        query: q,
        top_n: 10,
        per_source: false,
        only_sources: one,
      }),
      'query_database (only_sources)',
      200,
    );
    this.expect(
      d?.results.every((h: J) => h.source_id === one[0]) &&
        isDeepStrictEqual(d?.filters?.only_sources, one) &&
        typeof d?.filters?.matching_passages === 'number',
      'query_database (only_sources): only that source, and the filters are echoed',
    );
    d = this.ok(
      await api.queryDatabase(s.dbId, { query: q, top_n: 10, per_source: false, only_sources: [] }),
      'query_database (only_sources empty)',
      200,
    );
    this.expect(
      d?.results.length === 0 && d.filters?.matching_passages === 0,
      'query_database (only_sources []): an empty result, not an error',
    );
    this.err(
      await api.queryDatabase(s.dbId, {
        query: q,
        top_n: 3,
        per_source: false,
        only_sources: ['src_nope'],
      }),
      'query_database unknown source',
      'unknown_source',
      422,
    );
    d = this.ok(
      await api.queryDatabase(s.dbId, {
        query: q,
        top_n: 10,
        per_source: false,
        must_contain: { text: 'SEA', mode: 'word' },
      }),
      'query_database (must_contain)',
      200,
    );
    this.expect(
      d?.results.every((h: J) => /(^|[^\p{L}\p{N}_])sea($|[^\p{L}\p{N}_])/iu.test(h.text)) &&
        d.filters?.must_contain?.text === 'SEA',
      'query_database (must_contain): every result has the word',
    );
    d = this.ok(
      await api.queryDatabase(s.dbId, {
        query: q,
        top_n: 10,
        per_source: true,
        diversify: true,
        must_contain: { text: 'zzyzx qwv', mode: 'phrase' },
      }),
      'query_database (must_contain, no match)',
      200,
    );
    this.expect(
      d?.results.length === 0,
      'query_database (must_contain): no match is an empty result',
    );
    for (const bad of [{ text: '' }, { text: 'sea', mode: 'regex' }, { mode: 'word' }]) {
      this.err(
        await api.queryDatabase(s.dbId, {
          query: q,
          top_n: 3,
          per_source: false,
          must_contain: bad as never,
        }),
        'query_database bad must_contain',
        'invalid_must_contain',
        422,
      );
    }
    d = this.ok(
      await api.compare([
        {
          db_id: s.dbId,
          query: q,
          top_n: 5,
          only_sources: one,
          must_contain: { text: 'sea', mode: 'word' },
        },
      ]),
      'compare (filters)',
      200,
    );
    this.expect(
      d?.cells[0].results.every((h: J) => h.source_id === one[0]),
      'compare: a cell can carry only_sources and must_contain',
    );
  }

  /**
   * Distinctive words for a selection and the Bridges search. The contract database is far too small for regions (the
   * engine needs 50 passages), so a region selection and Bridges both report that, the same in the mock.
   */
  private async keywordsAndBridges(): Promise<void> {
    const { api, s } = this;
    const facets = this.ok(await api.getFacets(s.dbId), 'get_facets (for keywords)', 200);
    const ids: string[] = (facets?.sources ?? []).map((x: J) => x.id);
    const q = { kind: 'text', text: 'the sea and the harbour light' } as const;
    let d = this.ok(
      await api.getKeywords(s.dbId, { only_sources: ids.slice(0, 1), min_count: 1 }),
      'get_keywords',
      200,
    );
    this.shape(d, { db_id: 's', method: 's', selection: 'o', rest: 'o', words: 'a' }, 'keywords');
    this.shape(d?.selection, { kind: 's', passages: 'i', words: 'i' }, 'keywords_selection');
    this.shape(d?.rest, { passages: 'i', words: 'i' }, 'keywords_rest');
    const words = this.listOf(
      d,
      'words',
      { word: 's', count: 'i', rest_count: 'i', passages: 'i', score: 'n' },
      'keyword',
      1,
    );
    this.expect(
      d?.selection.kind === 'filters' &&
        d.selection.passages > 0 &&
        words.every((w: J, i: number) => w.score > 0 && (i === 0 || words[i - 1].score >= w.score)),
      'get_keywords: a source filter is a selection, and the words are ranked best first',
    );
    d = this.ok(
      await api.getKeywords(s.dbId, { only_sources: [] }),
      'get_keywords (nothing selected)',
      200,
    );
    this.expect(
      d?.words.length === 0 && d.selection.passages === 0,
      'get_keywords: an empty selection is an empty list, not an error',
    );
    const pool = this.listOf(
      this.ok(
        await api.queryDatabase(s.dbId, { query: q, top_n: 3, per_source: false }),
        'query_database (for keywords)',
        200,
      ),
      'results',
      HIT,
      'hit',
      1,
    );
    d = this.ok(
      await api.getKeywords(s.dbId, { chunk_ids: pool.map((h: J) => h.chunk_id), limit: 5 }),
      'get_keywords (passages)',
      200,
    );
    this.expect(
      d?.selection.kind === 'chunks' && d.selection.passages === pool.length && d.words.length <= 5,
      'get_keywords: passages are a selection, and limit caps the list',
    );
    d = this.ok(
      await api.getKeywords(s.dbId, { must_contain: { text: 'sea', mode: 'word' }, limit: 3 }),
      'get_keywords (must contain)',
      200,
    );
    this.expect(d?.selection.kind === 'filters', 'get_keywords: Must contain is a selection');
    for (const [body, code, status] of [
      [{}, 'invalid_selection', 422],
      [{ group_id: 'grp_nope' }, 'group_not_found', 404],
      [{ chunk_ids: ['chk_nope'] }, 'unknown_passage', 422],
      [{ only_sources: ['src_nope'] }, 'unknown_source', 422],
      [{ only_sources: ids, limit: 0 }, 'invalid_request', 422],
      [{ only_sources: ids, surprise: 1 }, 'invalid_request', 422],
      [{ must_contain: { text: '' } }, 'invalid_must_contain', 422],
      [{ region: { level: 'huge', region: 0 } }, 'invalid_selection', 422],
      [{ region: { level: 'fine', region: -1 } }, 'invalid_selection', 422],
    ] as [J, string, number][])
      this.err(await api.getKeywords(s.dbId, body), `get_keywords ${code}`, code, status);
    this.err(
      await api.getKeywords('edb_nope', { only_sources: ids }),
      'get_keywords unknown db',
      'database_not_found',
      404,
    );
    // Regions exist once the similarity layout has run: the engine needs 50 passages for one, the mock fewer. Until
    // then a region selection and Bridges both say so.
    const regions = this.ok(await api.getRegions(s.dbId), 'get_regions (for keywords)', 200);
    if (regions?.status === 'ready') {
      const region = regions.regions.find((r: J) => r.level === 'fine') ?? regions.regions[0];
      d = this.ok(
        await api.getKeywords(s.dbId, { region: { level: region.level, region: region.id } }),
        'get_keywords (region)',
        200,
      );
      this.expect(
        d?.selection.kind === 'region' && d.selection.passages === region.size,
        'get_keywords: a region is a selection',
      );
      d = this.ok(
        await api.queryDatabase(s.dbId, {
          query: { kind: 'bridge', level: region.level },
          top_n: 5,
          per_source: false,
        }),
        'query_database (bridge)',
        200,
      );
      const bridged: J[] = d?.results ?? [];
      this.expect(
        d?.display === 'bridges between regions' &&
          bridged.every(
            (h: J, i: number) =>
              h.score >= 0.3 - 1e-6 &&
              h.bridge.regions.length === 2 &&
              h.bridge.shares.length === 2 &&
              (i === 0 || bridged[i - 1].score >= h.score),
          ),
        'query_database (bridge): ranked by bridge score, each result names its two regions',
      );
    } else {
      this.err(
        await api.getKeywords(s.dbId, { region: { level: 'fine', region: 0 } }),
        'get_keywords (region) without regions',
        'regions_unavailable',
        409,
      );
      this.err(
        await api.queryDatabase(s.dbId, { query: { kind: 'bridge' }, top_n: 3, per_source: false }),
        'query_database (bridge) without regions',
        'regions_unavailable',
        409,
      );
    }
    for (const [query, code] of [
      [{ kind: 'bridge', level: 'huge' }, 'invalid_query'],
      [{ kind: 'bridge', between: [1, 1] }, 'invalid_query'],
      [{ kind: 'bridge', between: [1] }, 'invalid_query'],
      [{ kind: 'bridge', surprise: true }, 'invalid_request'],
    ] as [J, string][])
      this.err(
        await api.queryDatabase(s.dbId, { query, top_n: 3, per_source: false }),
        `query_database bad bridge (${code})`,
        code,
        422,
      );
  }

  /** both / examples / contrast / surprise and the diversify option. */
  private async observeKinds(): Promise<void> {
    const { api, s } = this;
    const query = async (query: J, label: string, extra: J = {}) =>
      this.ok(
        await api.queryDatabase(s.dbId, { query, top_n: 4, per_source: false, ...extra }),
        `query_database (${label})`,
        200,
      );
    let d = await query({ kind: 'both', terms: ['sea', 'light'] }, 'both');
    this.expect(d?.display === 'sea & light', 'query_database (both): display');
    const bothHits = this.listOf(d, 'results', merged(HIT, { term_scores: 'a' }), 'both_hit', 1);
    this.expect(
      bothHits.every(
        (h: J) =>
          h.term_scores.length === 2 &&
          Math.abs(h.score - Math.min(...h.term_scores)) < 1e-3 &&
          h.term_scores.every((v: unknown) => typeof v === 'number'),
      ) && bothHits.every((h: J, i: number) => i === 0 || bothHits[i - 1].score >= h.score),
      'query_database (both): score is the minimum of term_scores, ranked high to low',
    );
    const pool = this.listOf(
      await query({ kind: 'text', text: 'the sea and the harbour light' }, 'text', { top_n: 6 }),
      'results',
      HIT,
      'hit',
      3,
    );
    const ids: string[] = pool.map((h: J) => String(h.chunk_id));
    const sourceIds: string[] = [...new Set(pool.map((h: J) => String(h.source_id)))] as string[];
    d = await query(
      { kind: 'examples', like: ids.slice(0, 2), unlike: ids.slice(2, 3) },
      'examples',
    );
    this.expect(d?.display === 'like 2 passages, not 1', 'query_database (examples): display');
    this.expect(
      d.results.length > 0 && d.results.every((h: J) => !ids.slice(0, 3).includes(h.chunk_id)),
      'query_database (examples): the example passages are left out',
    );
    this.err(
      await api.queryDatabase(s.dbId, {
        query: { kind: 'examples', like: ['chk_nope'] },
        top_n: 4,
        per_source: false,
      }),
      'query_database unknown passage',
      'unknown_passage',
      422,
    );
    if (sourceIds.length > 0) {
      d = await query({ kind: 'contrast', target: [sourceIds[0]] }, 'contrast', { top_n: 20 });
      this.expect(d?.display?.endsWith(' vs the rest'), 'query_database (contrast): display');
      this.expect(
        d.results.length > 0 && d.results.every((h: J) => h.source_id === sourceIds[0]),
        'query_database (contrast): only target passages are ranked',
      );
    }
    this.err(
      await api.queryDatabase(s.dbId, {
        query: { kind: 'contrast', target: [] },
        top_n: 4,
        per_source: false,
      }),
      'query_database empty contrast',
      'invalid_contrast',
      422,
    );
    d = await query({ kind: 'surprise', scope: 'neighbours', near: 'sea' }, 'surprise');
    this.expect(
      d?.display === 'outliers (compared with nearby passages) about "sea"',
      'query_database (surprise): display',
    );
    this.expect(
      d.results.length > 0 &&
        d.results.every((h: J, i: number) => i === 0 || d.results[i - 1].score >= h.score),
      'query_database (surprise): ranked by oddness, high to low',
    );
    d = await query({ kind: 'surprise', scope: 'book' }, 'surprise (book)');
    this.expect(
      d?.display === 'outliers (compared with the whole source)',
      'query_database (surprise): book',
    );
    d = await query({ kind: 'text', text: 'the sea and the harbour light' }, 'diversify', {
      diversify: true,
    });
    this.expect(
      d?.diversify === true &&
        d.results.length > 0 &&
        d.results.every((h: J, i: number) => h.rank === i + 1),
      'query_database (diversify): echoed and ranked in order',
    );
    this.err(
      await api.queryDatabase(s.dbId, {
        query: { kind: 'text', text: 'sea' },
        top_n: 4,
        per_source: false,
        diversify: 'yes' as never,
      }),
      'query_database bad diversify',
      'invalid_request',
      422,
    );
  }

  async observe(): Promise<void> {
    const { api, s } = this;
    const qText = { kind: 'text', text: 'the sea and the harbour light' } as const;
    let d = this.ok(
      await api.queryDatabase(s.dbId, { query: qText, top_n: 5, per_source: false }),
      'query_database (text)',
      200,
    );
    this.shape(
      d,
      {
        query_id: 's',
        db_id: 's',
        display: 's',
        query: 'o',
        model: 's',
        top_n: 'i',
        per_source: 'b',
        diversify: 'b',
        results: 'a',
      },
      'query_run',
    );
    const hits = this.listOf(d, 'results', HIT, 'hit', 3);
    this.expect(
      hits.length <= 5 &&
        (hits.length < 2 || hits[0].score >= hits[1].score) &&
        hits[0]?.rank === 1,
      'query_database: ranked by score',
    );
    s.firstChunk = hits.length > 0 ? String(hits[0].chunk_id) : '';
    d = this.ok(
      await api.queryDatabase(s.dbId, {
        query: {
          kind: 'arithmetic',
          terms: [
            { text: 'sea', weight: 1 },
            { text: 'light', weight: -0.5 },
          ],
        },
        top_n: 4,
        per_source: false,
      }),
      'query_database (arithmetic)',
      200,
    );
    this.listOf(d, 'results', HIT, 'hit', 1);
    d = this.ok(
      await api.queryDatabase(s.dbId, {
        query: { kind: 'axis', negative: 'cold', positive: 'warm', anchor: 'water' },
        top_n: 4,
        per_source: false,
      }),
      'query_database (axis)',
      200,
    );
    this.shape(d?.axis, { negative: 's', positive: 's', anchor: 's?' }, 'axis');
    const axisHits = this.listOf(
      d,
      'results',
      merged(HIT, { axis_value: 'n', anchor_similarity: 'n?' }),
      'axis_hit',
      1,
    );
    this.expect(axisHits.length > 0, 'query_database (axis): results carry axis_value');
    this.expect(
      axisHits.every((h: J, i: number) => i === 0 || axisHits[i - 1].axis_value >= h.axis_value),
      'query_database (axis): rank 1 is the highest axis value (toward the positive pole)',
    );
    await this.observeKinds();
    await this.filters();
    await this.keywordsAndBridges();
    d = this.ok(
      await api.queryDatabase(s.dbId, { query: qText, top_n: 2, per_source: true }),
      'query_database (per source)',
      200,
    );
    this.expect(
      d?.per_source === true && d.results.length >= 2,
      'query_database: per_source gives results from several sources',
    );
    this.err(
      await api.queryDatabase(s.dbId, {
        query: { kind: 'banana' } as never,
        top_n: 5,
        per_source: false,
      }),
      'query_database bad kind',
      'invalid_query',
      422,
    );
    this.err(
      await api.queryDatabase('edb_nope', { query: qText, top_n: 5, per_source: false }),
      'query_database unknown db',
      'database_not_found',
      404,
    );
    d = this.ok(
      await api.compare([
        { db_id: s.dbId, query: qText, top_n: 3 },
        { db_id: s.dbId, query: { kind: 'text', text: 'orchard rain' }, top_n: 3 },
      ]),
      'compare',
      200,
    );
    this.shape(d?.overlap, { size: 'i', matrix: 'a' }, 'overlap');
    const cells = this.listOf(
      d,
      'cells',
      {
        index: 'i',
        group_id: 's?',
        db_id: 's',
        display: 's',
        model: 's',
        top_n: 'i',
        results: 'a',
        query_id: 's',
      },
      'compare_cell',
      2,
    );
    this.expect(
      cells.length === 2 && d?.overlap.matrix.length === 2,
      'compare: two cells and a 2x2 matrix',
    );
    this.shape(d?.overlap.matrix[0][1], { shared: 'a', count: 'i', jaccard: 'n' }, 'overlap_entry');
  }

  async groups(): Promise<void> {
    const { api, s } = this;
    const qText = { kind: 'text', text: 'the sea and the harbour light' } as const;
    let d = this.ok(
      await api.createGroup({
        name: 'Sea paragraphs',
        description: 'g',
        db_id: s.dbId,
        query: qText,
        top_n: 5,
        per_source: false,
        excluded_chunk_ids: [s.firstChunk],
      }),
      'create_group',
      201,
    );
    const grp = d?.group ?? {};
    this.shape(grp, merged(GROUP, { members: 'a' }), 'group');
    this.expect(
      grp.excluded_count === 1 && grp.member_count === (grp.members ?? []).length - 1,
      'create_group: exclusion counted',
    );
    if ((grp.members ?? []).length > 0)
      this.shape(grp.members[0], merged(HIT, { excluded: 'b' }), 'group_member');
    s.groupId = String(grp.id ?? '');
    d = this.ok(await api.listGroups(s.dbId), 'list_groups', 200);
    this.listOf(d, 'groups', GROUP, 'group', 1);
    d = this.ok(await api.getGroup(s.groupId), 'get_group', 200);
    this.shape(d?.group, merged(GROUP, { members: 'a' }), 'group');
    d = this.ok(
      await api.patchGroup(s.groupId, { name: 'Sea paragraphs 2', description: 'g2' }),
      'patch_group',
      200,
    );
    this.expect(d?.group.name === 'Sea paragraphs 2', 'patch_group: renamed');
    d = this.ok(await api.groupLexicon(s.groupId), 'group_lexicon', 200);
    this.expect(
      d?.group_id === s.groupId &&
        d.lexicon &&
        typeof d.lexicon === 'object' &&
        Object.keys(d.lexicon).length > 0,
      'group_lexicon: POS -> forms',
    );
    for (const [pos, forms] of Object.entries<any>(d?.lexicon ?? {})) {
      this.expect(Array.isArray(forms) && forms.length > 0, `group_lexicon: ${pos} has forms`);
      this.shape(forms[0], { form: 's', lemma: 's', occurrences: 'a' }, 'lexicon_form');
      this.shape(
        forms[0].occurrences[0],
        { chunk_id: 's', char_start: 'i', char_end: 'i', rank: 'i?', score: 'n?' },
        'lexicon_occurrence',
      );
      break;
    }
    d = this.ok(
      await api.compare([{ group_id: s.groupId }, { db_id: s.dbId, query: qText, top_n: 3 }]),
      'compare with a group cell',
      200,
    );
    this.shape(
      d?.cells[0],
      { index: 'i', group_id: 's', db_id: 's', display: 's', model: 's', top_n: 'i', results: 'a' },
      'compare_group_cell',
    );
    this.err(await api.getGroup('grp_nope'), 'get_group unknown', 'group_not_found', 404);
  }

  async labels(): Promise<void> {
    const { api, s } = this;
    const page = this.ok(await api.listChunks(s.dbId, 0, 12), 'labels: list_chunks', 200);
    const ids: string[] = (page?.chunks ?? []).map((c: J) => String(c.id));
    this.expect(ids.length >= 6, 'labels: the database has passages to pick');
    let d = this.ok(
      await api.createLabel(s.dbId, {
        name: 'Water',
        description: 'wet things',
        like: ids.slice(0, 2),
        unlike: ids.slice(2, 3),
      }),
      'create_label',
      201,
    );
    const label = d?.label ?? {};
    this.shape(label, merged(LABEL, { like: 'a', unlike: 'a' }), 'label');
    this.expect(
      label.like_count === 2 && label.unlike_count === 1 && label.seed === null,
      'create_label: counts and no seed',
    );
    s.labelId = String(label.id ?? '');
    d = this.ok(await api.listLabels(s.dbId), 'list_labels', 200);
    this.listOf(d, 'labels', LABEL, 'label_summary', 1);
    d = this.ok(await api.getLabel(s.labelId), 'get_label', 200);
    this.expect(
      isDeepStrictEqual(d?.label.like, ids.slice(0, 2)) &&
        isDeepStrictEqual(d?.label.unlike, ids.slice(2, 3)),
      'get_label: the example ids',
    );
    d = this.ok(await api.labelScores(s.labelId), 'label_scores', 200);
    this.shape(d, LABEL_SCORES, 'label_scores');
    this.shape(d?.counts, LABEL_COUNTS, 'label_counts');
    this.shape(d?.confidence, { level: 's', notes: 'a' }, 'label_confidence');
    const map = this.ok(await api.getMap(s.dbId, { edges: false }), 'labels: map', 200);
    this.expect(
      Array.isArray(d?.percentile) && d.percentile.length === (map?.points ?? []).length,
      'label_scores: one percentile per point of the map, in the map order',
    );
    this.expect(
      (d?.percentile ?? []).every((p: J) => p === null || (p >= 0 && p <= 100)),
      'label_scores: percentiles run from 0 to 100',
    );
    this.expect(
      (d?.top ?? []).length > 0 && (d?.top ?? []).length <= 10 && (d?.bottom ?? []).length > 0,
      'label_scores: a top and a bottom list',
    );
    if ((d?.top ?? []).length > 0) this.shape(d.top[0], LABEL_PASSAGE, 'label_passage');
    this.expect(
      !(d?.top ?? []).some((t: J) => ids.slice(0, 3).includes(t.chunk_id)),
      'label_scores: the ticked passages are not listed back',
    );
    this.expect(
      d?.counts.like === 2 && d?.counts.unlike === 1 && d?.confidence.level === 'few',
      'label_scores: example counts, and few examples say so',
    );
    d = this.ok(
      await api.patchLabel(s.labelId, {
        name: 'Water 2',
        like: ids.slice(0, 4),
        unlike: ids.slice(4, 5),
      }),
      'patch_label',
      200,
    );
    this.expect(
      d?.label.name === 'Water 2' && d.label.like_count === 4 && d.label.unlike_count === 1,
      'patch_label: renamed and the examples replaced',
    );
    // a label from a book tag or field, when this database has one to start from
    const facets = this.ok(await api.getFacets(s.dbId), 'labels: get_facets', 200);
    const field = (facets?.fields ?? []).find((f: J) =>
      f.values.some((v: J) => v.role === 'value'),
    );
    if (field) {
      const value = field.values.find((v: J) => v.role === 'value');
      d = this.ok(
        await api.createLabel(s.dbId, {
          name: 'From a tag',
          seed: { field: field.key, value: value.value },
        }),
        'create_label (seed)',
        201,
      );
      this.shape(d?.label.seed, LABEL_SEED, 'label_seed');
      const seeded = this.ok(await api.labelScores(d?.label.id), 'label_scores (seed)', 200);
      this.expect(
        seeded?.confidence.level === 'book' && seeded.counts.seed_like_passages > 0,
        'label_scores: a seeded label says it was learned from books',
      );
      this.ok(await api.deleteLabel(d?.label.id), 'delete_label (seed)', 200);
    }
    this.err(
      await api.createLabel(s.dbId, { name: 'Water 2', like: ids.slice(0, 1) }),
      'create_label name taken',
      'label_name_taken',
      409,
    );
    this.err(
      await api.createLabel(s.dbId, { name: 'Empty' }),
      'create_label no examples',
      'no_examples',
      422,
    );
    this.err(
      await api.createLabel(s.dbId, { name: 'Odd', like: ['chk_nope'] }),
      'create_label unknown passage',
      'unknown_passage',
      422,
    );
    this.err(
      await api.createLabel(s.dbId, { name: 'Odd', seed: { field: 'tags', value: 'zzz no such' } }),
      'create_label unknown seed',
      'invalid_seed',
      422,
    );
    this.err(await api.getLabel('lbl_nope'), 'get_label unknown', 'label_not_found', 404);
    this.err(await api.labelScores('lbl_nope'), 'label_scores unknown', 'label_not_found', 404);
    d = this.ok(await api.deleteLabel(s.labelId), 'delete_label', 200);
    this.expect(d?.kind === 'label' && d.deleted === true, 'delete_label: deleted');
    this.err(await api.getLabel(s.labelId), 'get_label after delete', 'label_not_found', 404);
  }

  async textsAndVariants(): Promise<void> {
    const { api, s } = this;
    let d = this.ok(
      await api.createText({
        title: 'Harbour draft',
        authors: ['Ada Invented'],
        text: 'The harbour lantern watched the orchard.\n\nA quiet sea kept the light while the engine hummed.',
      }),
      'create_text',
      201,
    );
    this.shape(d?.text, merged(TEXT, { original_text: 's' }), 'text');
    s.textId = String(d?.text?.id);
    d = this.ok(await api.listTexts(), 'list_texts', 200);
    const rows = this.listOf(d, 'texts', merged(TEXT, { variant_count: 'i' }), 'text_row', 1);
    this.expect(
      rows.length > 0 && !('original_text' in rows[0]),
      'list_texts: no original_text in rows',
    );
    d = this.ok(
      await api.patchText(s.textId, { title: 'Harbour draft 2', tags: ['draft'] }),
      'patch_text',
      200,
    );
    this.shape(
      d?.text,
      merged(TEXT, { original_text: 's', variants: 'a', pages: 'a' }),
      'text_detail',
    );
    d = this.ok(await api.getText(s.textId), 'get_text', 200);
    this.shape(
      d?.text,
      merged(TEXT, { original_text: 's', variants: 'a', pages: 'a' }),
      'text_detail',
    );
    d = this.ok(await api.createVariant(s.textId, { name: 'First pass' }), 'create_variant', 201);
    this.shape(d?.variant, VARIANT, 'variant');
    s.variantId = String(d?.variant?.id);
    d = this.ok(await api.getVariant(s.variantId), 'get_variant', 200);
    this.shape(d?.variant, merged(VARIANT, { tokens: 'a' }), 'variant_tokens');
    d = this.ok(
      await api.patchVariant(s.variantId, { name: 'Second name', mark_theme: 'block' }),
      'patch_variant',
      200,
    );
    this.expect(
      d?.variant.mark_theme === 'block' && d.variant.name === 'Second name',
      'patch_variant: fields saved',
    );
    d = this.ok(await api.tagVariant(s.variantId), 'tag_variant', 200);
    this.shape(d, { variant_id: 's', revision: 'i', tokens: 'a' }, 'tag');
    const noun = (d?.tokens ?? []).find((t: J) => t.is_word === true && t.pos === 'NOUN');
    const tokens = this.listOf(
      d,
      'tokens',
      { occurrence_id: 'i', char_start: 'i', char_end: 'i', text: 's', pos: 's?', is_word: 'b' },
      'token',
      3,
    );
    this.expect(tokens.length > 0 && noun, 'tag_variant: finds a NOUN to cycle');
    d = this.ok(
      await api.editVariant(s.variantId, {
        expected_revision: 0,
        char_start: 0,
        char_end: 3,
        replacement: 'One',
      }),
      'edit_variant',
      200,
    );
    this.shape(d?.variant, VARIANT, 'variant');
    this.shape(d?.change, CHANGE, 'change');
    this.expect(
      d?.revision === 1 &&
        d.change.kind === 'manual' &&
        String(d.variant.current_text).startsWith('One harbour'),
      'edit_variant: text changed, revision 1',
    );
    this.err(
      await api.editVariant(s.variantId, {
        expected_revision: 0,
        char_start: 0,
        char_end: 3,
        replacement: 'Two',
      }),
      'edit_variant stale',
      'stale_revision',
      409,
    );
    d = this.ok(await api.setPageBreaks(s.variantId, 1, [20]), 'set_page_breaks', 200);
    this.expect(
      d?.revision === 2 &&
        isDeepStrictEqual(d.variant.page_breaks.map(Number), [20]) &&
        d.change.kind === 'page_break',
      'set_page_breaks: one break',
    );
    // the variant as it was right after an older revision (zine frames pin one)
    d = this.ok(await api.getVariantAt(s.variantId, 1), 'get_variant_at', 200);
    this.shape(d?.variant, VARIANT, 'variant');
    this.expect(
      d?.variant.revision === 1 &&
        String(d.variant.current_text).startsWith('One harbour') &&
        isDeepStrictEqual(d.variant.page_breaks, []),
      'get_variant_at: revision 1 has the edit but not the page break',
    );
    d = this.ok(await api.getVariantAt(s.variantId, 0), 'get_variant_at 0', 200);
    this.expect(
      d?.variant.revision === 0 && !String(d.variant.current_text).startsWith('One harbour'),
      'get_variant_at: revision 0 is the original text',
    );
    this.err(
      await api.getVariantAt(s.variantId, 99),
      'get_variant_at missing',
      'revision_not_found',
      404,
    );
    d = this.ok(await api.variantChanges(s.variantId), 'variant_changes', 200);
    this.expect(d?.variant_id === s.variantId, 'variant_changes: variant_id');
    this.listOf(d, 'changes', merged(CHANGE, { undone: 'b' }), 'change_row', 2);
    d = this.ok(await api.undoVariant(s.variantId), 'undo_variant', 200);
    this.expect(
      d?.change.kind === 'undo' && d.revision === 3 && isDeepStrictEqual(d.variant.page_breaks, []),
      'undo_variant: page break undone, revision 3',
    );
    if (noun) {
      d = this.ok(
        await api.cycleVariant(s.variantId, {
          expected_revision: 3,
          char_start: Number(noun.char_start),
          char_end: Number(noun.char_end),
          group_id: s.groupId,
          direction: 'next',
        }),
        'cycle_variant',
        200,
      );
      this.shape(d?.variant, VARIANT, 'variant');
      this.shape(d?.change, CHANGE, 'change');
      this.shape(
        d?.candidate,
        { position: 'i', count: 'i', form: 's', original: 's', pos: 's' },
        'candidate',
      );
      if (d?.source_chunk !== null && d?.source_chunk !== undefined)
        this.shape(
          d.source_chunk,
          { chunk_id: 's', char_start: 'i', char_end: 'i', rank: 'i?', score: 'n?' },
          'source_chunk',
        );
      this.expect(
        d?.variant.group_id === s.groupId && d.variant.group_name === 'Sea paragraphs 2',
        'cycle_variant: binds the variant to the group',
      );
      // Changed words, not log entries: the edited first word and the swapped noun (the page break and its undo are no words).
      this.expect(
        d?.variant.change_count === 2 && d.variant.marks.length === 1,
        'cycle_variant: two changed words, one mark',
      );
      const other = await api.createGroup({
        name: 'Other',
        db_id: s.dbId,
        query: { kind: 'text', text: 'orchard rain' },
        top_n: 3,
      });
      const otherId = other.ok ? String(other.data.group.id) : '';
      this.err(
        await api.cycleVariant(s.variantId, {
          expected_revision: 4,
          char_start: Number(noun.char_start),
          char_end: Number(noun.char_end),
          group_id: otherId,
          direction: 'next',
        }),
        'cycle_variant with another group',
        'variant_bound_to_other_group',
        409,
      );
      await this.steeringTools();
      await this.languageTools();
    }
    this.err(await api.getVariant('var_nope'), 'get_variant unknown', 'variant_not_found', 404);
  }

  /**
   * 2D language tools on the swapped word of the variant: the language line, its forms and role, the ranked candidate list,
   * choosing a form (a change like any other, undone again) and the structure of a stretch. Nothing is left changed.
   */
  async languageTools(): Promise<void> {
    const { api, s } = this;
    const request = <T>(method: string, path: string, body?: unknown) =>
      api.client.request<T>(method, path, body);
    const here = this.ok(await api.getVariant(s.variantId), 'language: get_variant', 200);
    const mark = here?.variant.marks[0];
    if (!mark) return;
    const at = `char_start=${mark.start}&char_end=${mark.end}&group_id=${s.groupId}`;
    const FORM: Spec = {
      form: 's',
      tags: 'a',
      label: 's',
      made_by: 's',
      in_sources: 'b?',
      passages: 'i',
      rank: 'i?',
      current: 'b',
      original: 'b',
    };
    let d = this.ok(
      await request<J>('GET', `/v2/variants/${s.variantId}/language?${at}`),
      'variant_language',
      200,
    );
    this.shape(
      d,
      {
        variant_id: 's',
        revision: 'i',
        char_start: 'i',
        char_end: 'i',
        word: 's',
        original: 's?',
        pos: 's',
        pos_name: 's',
        tag: 's',
        detail: 's?',
        lemma: 's?',
        morph: 'o',
        line: 's',
        role: 'o?',
        forms: 'a',
        lemma_forms: 'a',
        group_id: 's?',
        generated: 'b',
      },
      'language',
    );
    this.expect(
      d?.word === mark.current &&
        d.original === mark.original &&
        d.line.startsWith(String(d.pos_name)),
      'variant_language: describes the word on the page, with its original',
    );
    this.listOf(d, 'forms', FORM, 'word_form', d?.lemma ? 1 : 0);
    if (d?.role) this.shape(d.role, { dep: 's', label: 's', text: 's', head: 's?' }, 'word_role');
    this.expect(
      (d?.forms as J[]).every((f) => f.in_sources === true || f.in_sources === false),
      'variant_language: with a group every form says whether the sources have it',
    );
    const form = (d?.forms as J[]).find((f) => !f.current && !f.original);
    // the Original has no variant yet: its text id answers too (for its first word), and a bad id is a 404
    const original = this.ok(await api.getText(s.textId), 'language: get_text', 200);
    const first = /[A-Za-z]+/.exec(String(original?.text.original_text));
    if (first) {
      const from = first.index;
      const to = from + first[0].length;
      d = this.ok(
        await request<J>(
          'GET',
          `/v2/variants/${s.textId}/language?char_start=${from}&char_end=${to}`,
        ),
        'variant_language by text id',
        200,
      );
      this.expect(
        d?.revision === 0 && d?.group_id === null,
        'variant_language by text id: revision 0, no group',
      );
      this.err(
        await request<J>(
          'GET',
          `/v2/variants/${s.textId}/candidates?char_start=${from}&char_end=${to}`,
        ),
        'variant_candidates by text id without a group',
        'invalid_request',
        422,
      );
    }
    this.err(
      await request<J>('GET', `/v2/variants/${s.variantId}/language?char_start=3&char_end=3`),
      'variant_language empty span',
      'not_a_word',
      422,
    );
    this.err(
      await request<J>('GET', '/v2/variants/var_nope/language?char_start=0&char_end=3'),
      'variant_language unknown',
      'variant_not_found',
      404,
    );
    d = this.ok(
      await request<J>('GET', `/v2/variants/${s.variantId}/candidates?${at}`),
      'variant_candidates',
      200,
    );
    this.shape(
      d,
      {
        variant_id: 's',
        revision: 'i',
        pos: 's',
        original: 's',
        word: 's',
        group_id: 's',
        ranking: 's',
        keep_form: 'b',
        query: 's',
        total: 'i',
        offset: 'i',
        steer: 'o?',
        items: 'a',
      },
      'candidate_list',
    );
    this.listOf(
      d,
      'items',
      {
        form: 's',
        lemma: 's',
        pos: 's',
        rank: 'i?',
        score: 'n?',
        count: 'i',
        in_sources: 'b',
        generated: 'b',
        form_match: 'b',
        current: 'b',
      },
      'candidate_item',
      1,
    );
    this.err(
      await request<J>('GET', `/v2/variants/${s.variantId}/candidates?${at}&ranking=nope`),
      'variant_candidates unknown ranking',
      'invalid_request',
      422,
    );
    d = this.ok(
      await request<J>('POST', `/v2/variants/${s.variantId}/structure`, {
        char_start: mark.start,
        char_end: mark.end,
        group_id: s.groupId,
      }),
      'variant_structure',
      200,
    );
    this.shape(
      d,
      {
        variant_id: 's',
        revision: 'i',
        char_start: 'i',
        char_end: 'i',
        pattern: 'a',
        group_id: 's?',
        needs_group: 'b',
        matches: 'a',
        checked: 'i',
      },
      'structure',
    );
    this.listOf(d, 'pattern', { text: 's', pos: 's' }, 'structure_word', 1);
    this.listOf(
      d,
      'matches',
      {
        chunk_id: 's',
        char_start: 'i',
        char_end: 'i',
        score: 'n',
        exact: 'b',
        rank: 'i?',
        pattern: 'a',
      },
      'structure_match',
    );
    const gap = (here?.variant.tokens ?? []).find((t: J) => !t.is_word && t.text.trim() === '');
    this.err(
      await request<J>('POST', `/v2/variants/${s.variantId}/structure`, {
        char_start: gap?.char_start ?? 0,
        char_end: gap?.char_end ?? 0,
      }),
      'variant_structure empty',
      'not_a_word',
      422,
    );
    // choosing: refusals write nothing; a form is a change like any other and undo takes it back
    const revision = Number(here?.variant.revision);
    const body = {
      expected_revision: revision,
      char_start: mark.start,
      char_end: mark.end,
      group_id: s.groupId,
    };
    this.err(
      await request<J>('POST', `/v2/variants/${s.variantId}/choose`, {
        ...body,
        form: 'zzzzqq',
        via: 'list',
      }),
      'variant_choose not a candidate',
      'not_a_candidate',
      422,
    );
    this.err(
      await request<J>('POST', `/v2/variants/${s.variantId}/choose`, {
        ...body,
        expected_revision: revision + 7,
        form: 'x',
        via: 'list',
      }),
      'variant_choose stale',
      'stale_revision',
      409,
    );
    if (!form) return;
    d = this.ok(
      await request<J>('POST', `/v2/variants/${s.variantId}/choose`, {
        ...body,
        form: form.form,
        via: 'forms',
      }),
      'variant_choose',
      200,
    );
    this.shape(d?.variant, VARIANT, 'variant');
    this.shape(d?.change, CHANGE, 'change');
    this.shape(
      d?.candidate,
      { position: 'i', count: 'i', form: 's', original: 's', pos: 's', via: 's', generated: 'b' },
      'candidate',
    );
    this.expect(
      d?.change.kind === 'cycle' &&
        d.revision === revision + 1 &&
        d.variant.marks[0]?.original === mark.original,
      'variant_choose: a cycle on the same word, one revision on',
    );
    this.expect(
      d?.variant.marks.length === 1 && d.variant.change_count === here?.variant.change_count,
      'variant_choose: still one mark and the same changed words',
    );
    d = this.ok(await api.undoVariant(s.variantId), 'variant_choose: undo', 200);
    this.expect(
      d?.variant.current_text === here?.variant.current_text,
      'variant_choose: undo puts the text back',
    );
  }

  /**
   * 3C: theme-steered swaps and the poem drift meter on the swapped word of the variant. Steering is opt-in: the ranked list
   * can be re-ranked toward typed phrases (`ranking=theme`), a click can carry a steer and is then an ordinary swap, and the
   * meter measures the version against random swapping. Nothing is left changed.
   */
  async steeringTools(): Promise<void> {
    const { api, s } = this;
    const request = <T>(method: string, path: string, body?: unknown) =>
      api.client.request<T>(method, path, body);
    const here = this.ok(await api.getVariant(s.variantId), 'steering: get_variant', 200);
    const mark = here?.variant.marks[0];
    if (!mark) return;
    const at = `char_start=${mark.start}&char_end=${mark.end}&group_id=${s.groupId}`;
    const plain = this.ok(
      await request<J>('GET', `/v2/variants/${s.variantId}/candidates?${at}`),
      'steering: plain candidates',
      200,
    );
    const steered = this.ok(
      await request<J>(
        'GET',
        `/v2/variants/${s.variantId}/candidates?${at}&ranking=theme&steer_phrases=rain%20on%20the%20harbour&steer_phrases=salt%20and%20storm`,
      ),
      'variant_candidates by theme',
      200,
    );
    this.shape(steered?.steer, { kind: 's', name: 's', strength: 'n' }, 'steer');
    this.expect(
      steered?.ranking === 'theme' &&
        steered.steer?.kind === 'phrases' &&
        plain?.steer === null &&
        plain.items.every((i: J) => !('fit' in i) || i.fit === null),
      'variant_candidates by theme: says it ranked by theme; the plain list says nothing of one',
    );
    this.expect(
      JSON.stringify(steered?.items.map((i: J) => i.form).sort()) ===
        JSON.stringify(plain?.items.map((i: J) => i.form).sort()) &&
        steered.items.every((i: J) => typeof i.fit === 'number' && i.fit >= 0 && i.fit <= 1),
      'variant_candidates by theme: the same words, each with a fit from 0 to 1',
    );
    this.err(
      await request<J>('GET', `/v2/variants/${s.variantId}/candidates?${at}&ranking=theme`),
      'variant_candidates by theme without a theme',
      'invalid_steer',
      422,
    );
    this.err(
      await request<J>(
        'GET',
        `/v2/variants/${s.variantId}/candidates?${at}&ranking=theme&steer_theme_id=thm_nope`,
      ),
      'variant_candidates by an unknown theme',
      'theme_not_found',
      404,
    );
    // a steered click on another noun is a change like any other, and undo takes it back
    const revision = Number(here?.variant.revision);
    const other = (here?.variant.tokens ?? []).find(
      (t: J) =>
        t.is_word && t.pos === 'NOUN' && (t.char_end <= mark.start || t.char_start >= mark.end),
    );
    if (other) {
      const click = (extra: object) =>
        request<J>('POST', `/v2/variants/${s.variantId}/cycle`, {
          expected_revision: revision,
          char_start: other.char_start,
          char_end: other.char_end,
          group_id: s.groupId,
          direction: 'next',
          ...extra,
        });
      this.err(
        await click({ steer: { theme_id: 'thm_nope' } }),
        'cycle by an unknown theme',
        'theme_not_found',
        404,
      );
      this.err(
        await click({ steer: { phrases: [] } }),
        'cycle by empty phrases',
        'theme_needs_anchor',
        422,
      );
      const d = this.ok(
        await click({ steer: { phrases: ['rain on the harbour', 'salt and storm'] } }),
        'cycle_variant steered',
        200,
      );
      this.expect(
        d?.candidate.steered === true &&
          d.candidate.steer?.kind === 'phrases' &&
          d.revision === revision + 1 &&
          d.variant.marks.length === here?.variant.marks.length + 1,
        'cycle_variant steered: an ordinary change on another word, marked as steered',
      );
      this.ok(await api.undoVariant(s.variantId), 'cycle_variant steered: undo', 200);
    }
    const now = this.ok(await api.getVariant(s.variantId), 'steering: get_variant after undo', 200);
    const current = Number(now?.variant.revision);
    // the meter: a version with a swap is measured in the background; asking again returns the progress, then the result
    const ask = (body: object) => request<J>('POST', `/v2/variants/${s.variantId}/drift`, body);
    const steer = { phrases: ['rain on the harbour', 'salt and storm'] };
    this.err(await ask({}), 'variant_drift without a theme', 'invalid_steer', 422);
    this.err(
      await ask({ steer, expected_revision: current + 5 }),
      'variant_drift stale',
      'stale_revision',
      409,
    );
    this.err(
      await request<J>('POST', '/v2/variants/var_nope/drift', { steer }),
      'variant_drift unknown',
      'variant_not_found',
      404,
    );
    let drift: J | null = null;
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      drift = this.ok(await ask({ steer, expected_revision: current }), 'variant_drift', 200);
      if (!drift || drift.status !== 'computing') break;
      await new Promise((r) => setTimeout(r, 300));
    }
    this.shape(
      drift,
      {
        variant_id: 's',
        revision: 'i',
        status: 's',
        swaps: 'i',
        threshold: 'n',
        theme: 'o',
        words: 'i',
        long: 'b',
        delta: 'n',
        units: 'n',
        verdict: 's',
        noise: 'o',
        movers: 'a',
        measured: 'i',
        seconds: 'n',
      },
      'drift',
    );
    this.shape(
      drift?.noise,
      { mean: 'n', sd: 'n', trials: 'i', low: 'n', high: 'n' },
      'drift_noise',
    );
    this.expect(
      drift?.status === 'ready' &&
        drift.swaps === here?.variant.marks.length &&
        ['toward', 'away', 'none'].includes(drift.verdict) &&
        drift.noise.trials >= 50 &&
        drift.noise.low < drift.noise.high &&
        drift.movers.length <= 3,
      'variant_drift: a verdict against a noise band from 50 to 100 random swap sets, at most three swaps named',
    );
    for (const m of drift?.movers ?? [])
      this.expect(
        Math.abs(Number(m.units)) >= Number(drift?.threshold),
        'variant_drift: only swaps above the noise are named',
      );
    if ((drift?.movers ?? []).length)
      this.shape(
        drift?.movers[0],
        {
          char_start: 'i',
          char_end: 'i',
          before: 's',
          after: 's',
          pos: 's',
          effect: 'n',
          units: 'n',
        },
        'drift_mover',
      );
  }

  async projects(): Promise<void> {
    const { api, s } = this;
    let d = this.ok(await api.createProject('Contract project', 'd', ['t']), 'create_project', 201);
    this.shape(d?.project, PROJECT, 'project');
    s.projectId = String(d?.project?.id);
    this.ok(
      await api.patchProject(s.projectId, { name: 'Contract project 2' }),
      'patch_project',
      200,
    );
    d = this.ok(await api.addProjectItem(s.projectId, 'db', s.dbId), 'add_project_item', 200);
    this.expect(d?.project.items.length === 1, 'add_project_item: one item');
    this.shape(
      d?.project.items[0],
      { item_kind: 's', item_id: 's', added_at: 's', name: 's?', trashed: 'b', missing: 'b' },
      'project_item',
    );
    d = this.ok(await api.listProjects(), 'list_projects', 200);
    this.listOf(d, 'projects', PROJECT, 'project', 1);
    d = this.ok(await api.removeProjectItem(s.projectId, 'db', s.dbId), 'remove_project_item', 200);
    this.expect(d?.project.items.length === 0, 'remove_project_item: no items left');
    this.err(
      await api.addProjectItem(s.projectId, 'db', 'edb_nope'),
      'add_project_item unknown',
      'db_not_found',
      404,
    );
    // Bulk add: one request, a result per item, "already there" is a success, a bad item fails alone.
    const RESULT: Spec = { kind: 's', id: 's', ok: 'b', already: 'b', error: 'o?' };
    d = this.ok(
      await api.addProjectItems(s.projectId, [
        { kind: 'db', id: s.dbId },
        { kind: 'db', id: 'edb_nope' },
      ]),
      'add_project_items',
      200,
    );
    this.expect(
      d?.project_id === s.projectId && d?.done === 1 && d?.already === 0 && d?.failed === 1,
      'add_project_items: counts',
    );
    this.listOf(d, 'results', RESULT, 'bulk_item', 2);
    this.expect(
      d?.results[1].ok === false && d?.results[1].error?.code === 'db_not_found',
      'add_project_items: the bad item names its error',
    );
    d = this.ok(
      await api.addProjectItems(s.projectId, [{ kind: 'db', id: s.dbId }]),
      'add_project_items again',
      200,
    );
    this.expect(
      d?.done === 1 && d?.already === 1 && d?.failed === 0,
      'add_project_items: already there is done',
    );
    this.ok(await api.removeProjectItem(s.projectId, 'db', s.dbId), 'remove_project_item', 200);
  }

  async trashAndDeletes(): Promise<void> {
    const { api, s } = this;
    let d = this.ok(await api.deleteProject(s.projectId), 'delete_project', 200);
    this.expect(
      isDeepStrictEqual(d, { kind: 'project', id: s.projectId, deleted: true }),
      'delete_project: {kind,id,deleted}',
    );
    d = this.ok(await api.listTrash(), 'list_trash', 200);
    const trashed = this.listOf(
      d,
      'items',
      { kind: 's', id: 's', name: 's', deleted_at: 's' },
      'trash_item',
      1,
    );
    this.expect(
      trashed.some((t: J) => t.id === s.projectId && t.kind === 'project'),
      'list_trash: the deleted project',
    );
    d = this.ok(await api.restoreTrash('project', s.projectId), 'restore_trash', 200);
    this.expect(
      isDeepStrictEqual(d, { kind: 'project', id: s.projectId, restored: true }),
      'restore_trash: {kind,id,restored}',
    );
    // Bulk trash and restore: one request, a result per item, already-in-state is done.
    const BULK: Spec = { action: 's', done: 'i', already: 'i', failed: 'i' };
    d = this.ok(
      await api.trashBulk('delete', [
        { kind: 'project', id: s.projectId },
        { kind: 'project', id: 'prj_nope' },
      ]),
      'trash_bulk delete',
      200,
    );
    this.shape(d, BULK, 'trash_bulk');
    this.expect(
      d?.done === 1 && d?.failed === 1 && d?.results[1].error?.code === 'project_not_found',
      'trash_bulk delete: one done, one not found',
    );
    d = this.ok(
      await api.trashBulk('delete', [{ kind: 'project', id: s.projectId }]),
      'trash_bulk delete again',
      200,
    );
    this.expect(
      d?.done === 1 && d?.already === 1,
      'trash_bulk delete: already in the trash is done',
    );
    d = this.ok(
      await api.trashBulk('restore', [{ kind: 'project', id: s.projectId }]),
      'trash_bulk restore',
      200,
    );
    this.expect(d?.done === 1 && d?.already === 0, 'trash_bulk restore: restored');
    const deletes: [string, ApiResult<unknown>, string, string][] = [
      ['delete_text', await api.deleteText(s.textId), 'text', s.textId],
      ['delete_group', await api.deleteGroup(s.groupId), 'group', s.groupId],
      ['delete_database', await api.deleteDatabase(s.liveDb), 'db', s.liveDb],
      [
        'delete_collection',
        await api.deleteCollection(s.folderCollection),
        'collection',
        s.folderCollection,
      ],
      ['delete_source', await api.deleteSource(s.ids.c), 'source', s.ids.c],
    ];
    for (const [label, r, kind, id] of deletes) {
      const dr = this.ok(r, label, 200);
      this.expect(
        isDeepStrictEqual(dr, { kind, id, deleted: true }),
        `${label}: {kind,id,deleted}`,
      );
    }
    this.err(await api.deleteSource(s.ids.c), 'delete_source twice', 'source_not_found', 404);
  }

  /**
   * A zine frame pins `{variant_id, revision}`: the engine shows the poem as it was (`getVariantAt`), reports that a newer
   * revision exists (`references[].latest_revision`) and accepts a save that moves the pin. Zines are always version 2:
   * `version` defaults to 2, version 1 is refused, and the template preview/export endpoints are gone.
   */
  async zinePins(): Promise<void> {
    const { api, s } = this;
    const request = (method: string, path: string, body?: unknown) =>
      api.client.request<J>(method, path, body);
    const cur = this.ok(await api.getVariant(s.variantId), 'pins: get_variant', 200);
    const latest = Number(cur?.variant.revision);
    const pinned = 1;
    this.expect(latest > pinned, 'pins: the variant has moved past revision 1');

    const base = { title: 'Pinned contract zine', format: 'reader', page_size: 'A6' };
    const made = await request('POST', '/v2/zines', base);
    const created = this.ok(made, 'create_zine (no version)', 201);
    this.expect(
      created?.zine.version === 2 && created.zine.revision === 0,
      'create_zine: version defaults to 2',
    );
    const refused = await request('POST', '/v2/zines', { ...base, version: 1 });
    this.err(refused, 'create_zine version 1', 'invalid_request', 422);
    if (!refused.ok)
      this.expect(
        (refused.error.details as J)?.field === 'version',
        'create_zine version 1: details.field is version',
      );
    for (const gone of ['preview', 'export'] as const)
      this.expect(
        !(await request('POST', `/v2/zines/${created?.zine.id}/${gone}`, {})).ok,
        `zine ${gone} no longer exists`,
      );

    const zineId = String(created?.zine.id);
    const frame = {
      ...newCompositionFrame({ x: 0.1, y: 0.1, w: 0.8, h: 0.5 }),
      id: 'pinned',
      variant_id: s.variantId,
      revision: pinned,
    };
    const page = { ...created?.zine.pages[0], frames: [frame] };
    let d = this.ok(
      await request('PATCH', `/v2/zines/${zineId}`, { expected_revision: 0, pages: [page] }),
      'patch_zine: pin a variant',
      200,
    );
    const refOf = (z: J) =>
      (z?.references as J[] | undefined)?.find((r) => r.kind === 'variant' && r.id === s.variantId);
    this.expect(
      refOf(d?.zine)?.revision === pinned && refOf(d?.zine)?.latest_revision === latest,
      'zine references: pinned revision and latest revision',
    );
    d = this.ok(await request('GET', `/v2/zines/${zineId}`), 'get_zine pinned', 200);
    this.expect(
      d?.zine.pages[0].frames[0].revision === pinned && refOf(d.zine)?.missing === false,
      'get_zine: the pin survives a save',
    );

    // the pinned revision still reads as it was; the latest one has moved on
    const then = this.ok(await api.getVariantAt(s.variantId, pinned), 'pins: get_variant_at', 200);
    this.expect(
      then?.variant.revision === pinned && then.variant.current_text !== cur?.variant.current_text,
      'pins: the pinned revision shows the older text',
    );

    // "Update to latest" is a save that moves the pin
    const moved = { ...page, frames: [{ ...frame, revision: latest }] };
    d = this.ok(
      await request('PATCH', `/v2/zines/${zineId}`, { expected_revision: 1, pages: [moved] }),
      'patch_zine: update the pin',
      200,
    );
    this.expect(
      refOf(d?.zine)?.revision === latest && refOf(d?.zine)?.latest_revision === latest,
      'zine references: the pin is up to date after the update',
    );
  }

  /** 0.9.1: the folder preview, details from a CSV, the embed estimate, the cleanup record and texts from a folder. */
  async importTools(): Promise<void> {
    const { api } = this;
    // Earlier sections may have trashed their sources, so this one imports the orchard file for itself.
    let d = this.ok(
      await api.importSources([`${this.dir}/orchard.txt`]),
      'import_sources (orchard)',
      201,
    );
    const orchardId = String(d?.sources[0]?.id ?? '');
    d = this.ok(await api.previewFolder(this.dir), 'preview_folder', 200);
    this.shape(d, FOLDER_PREVIEW, 'folder_preview');
    this.expect(
      d?.total_files === 3 && d.formats.txt === 3 && d.unsupported_count === 1,
      'preview_folder: counts the three TXT files and the one unsupported file',
    );
    this.expect(
      d?.same_book_pairs === 0 && d.would_import.epub === 3,
      'preview_folder: no doubled books',
    );

    // Details from a CSV, matched by file path (the orchard file); the second row matches nothing.
    const csv = path.join(os.tmpdir(), `speculate-catalog-${Date.now()}.csv`);
    fs.writeFileSync(
      csv,
      'title,year,txt\nOrchard,1999,orchard.txt\nNo Such Book,1900,none.txt\n',
      'utf8',
    );
    d = this.ok(
      await api.importDetails(csv, { set_names: false }),
      'import_details (preview)',
      200,
    );
    this.shape(d, CATALOG, 'catalog');
    this.expect(
      d?.applied === false &&
        d.matched_rows === 1 &&
        d.unmatched.length === 1 &&
        d.sources_changed === 1,
      'import_details: previews one match and one unmatched row',
    );
    this.shape(
      d?.matches[0],
      { row: 'i', title: 's', author: 's', by: 's', fields: 'o', sources: 'a' },
      'catalog_match',
    );
    this.shape(
      d?.unmatched[0],
      { row: 'i', title: 's', author: 's', reason: 's' },
      'catalog_unmatched',
    );
    d = this.ok(
      await api.importDetails(csv, { apply: true, set_names: false }),
      'import_details (apply)',
      200,
    );
    this.expect(d?.applied === true && d.updated_sources === 1, 'import_details: applied');
    d = this.ok(await api.getSource(orchardId), 'get_source after details', 200);
    this.expect(d?.source.metadata.year === '1999', 'import_details: the year is on the source');
    this.ok(
      await api.patchSource(orchardId, { metadata: {} }),
      'patch_source (clear details)',
      200,
    );
    fs.rmSync(csv, { force: true });
    const noFile = await api.importDetails(`${this.dir}/none.csv`);
    this.expect(!noFile.ok && noFile.status === 404, 'import_details: a missing CSV is 404');

    d = this.ok(await api.estimateSources([orchardId], { mode: 'paragraph' }), 'estimate', 200);
    this.shape(d, ESTIMATE, 'estimate');
    this.shape(
      d?.sources[0],
      { id: 's', words: 'i', passages: 'i', skipped: 'i' },
      'estimate_source',
    );
    this.expect(
      d?.passages > 0 && d.words > 0,
      'estimate: counts passages and words from the text',
    );
    d = this.ok(await api.getSourceCleanup(orchardId), 'source cleanup', 200);
    this.shape(d, CLEANUP, 'cleanup');

    // Texts from a folder: previewed, then added; a second run adds nothing.
    const poems = fs.mkdtempSync(path.join(os.tmpdir(), 'speculate-poems-'));
    fs.mkdirSync(path.join(poems, 'Amy Levy'));
    fs.writeFileSync(
      path.join(poems, 'Amy Levy', 'plane.md'),
      '# A London Plane-Tree\n\n*Amy Levy*\n\nGreen is the plane-tree in the square,\nThe other trees are brown;\n',
      'utf8',
    );
    fs.writeFileSync(path.join(poems, 'cover.png'), 'x', 'utf8');
    const folder = poems.replace(/\\/g, '/');
    d = this.ok(await api.importTextsFolder(folder, true), 'import_texts_folder (preview)', 200);
    this.shape(d, TEXTS_FOLDER, 'texts_folder');
    this.expect(
      d?.preview === true &&
        d.would_add.length === 1 &&
        d.skipped.length === 1 &&
        d.texts.length === 0,
      'import_texts_folder: previews one text and skips the picture',
    );
    d = this.ok(await api.importTextsFolder(folder), 'import_texts_folder', 200);
    this.expect(
      d?.texts.length === 1 && d.errors.length === 0,
      'import_texts_folder: one text added',
    );
    this.shape(d?.texts[0], TEXT_SUMMARY, 'texts_folder_item');
    d = this.ok(await api.importTextsFolder(folder), 'import_texts_folder (again)', 200);
    this.expect(
      d?.texts.length === 0 && d.already_imported.length === 1,
      'import_texts_folder: a second run adds nothing',
    );
    fs.rmSync(poems, { recursive: true, force: true });
  }

  /** Project export and import (.speculate): plan, export job, preview, import job, refusals. */
  async archives(): Promise<void> {
    const { api, s } = this;
    const c = api.client;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'speculate-contract-archive-'));
    const file = path.join(dir, 'contract-project.speculate').replace(/\\/g, '/');
    let d = this.ok(
      await api.createProject('Archive project', 'for export', ['t']),
      'create_project (archive)',
      201,
    );
    const pid = String(d?.project?.id);
    this.ok(await api.addProjectItem(pid, 'db', s.dbId), 'add_project_item (archive)', 200);
    const COUNTS: Spec = {
      sources: 'i',
      collections: 'i',
      databases: 'i',
      groups: 'i',
      texts: 'i',
      zines: 'i',
      images: 'i',
    };
    d = this.ok(
      await c.request('GET', `/v2/project-archives/export-plan?project_id=${pid}`),
      'archive_export_plan',
      200,
    );
    this.shape(
      d,
      {
        project_id: 's',
        name: 's',
        counts: 'o',
        book_files: 'i',
        book_file_bytes: 'i',
        passages: 'i',
        warnings: 'a',
      },
      'archive_export_plan',
    );
    this.shape(d?.counts, COUNTS, 'archive_counts');
    this.expect(
      d?.counts.databases === 1 && d?.counts.sources >= 1,
      'archive_export_plan: the database and its sources',
    );
    this.err(
      await c.request('GET', '/v2/project-archives/export-plan?project_id=prj_nope'),
      'archive_export_plan unknown',
      'project_not_found',
      404,
    );
    this.err(
      await c.request('POST', '/v2/project-archives/export', {
        project_id: pid,
        path: 'relative.speculate',
      }),
      'archive_export relative path',
      'invalid_path',
      400,
    );
    d = this.ok(
      await c.request('POST', '/v2/project-archives/export', {
        project_id: pid,
        path: file,
        include_book_files: true,
      }),
      'archive_export',
      202,
    );
    this.shape(d?.job, JOB, 'archive_job');
    this.expect(d?.job?.kind === 'export_project', 'archive_export: an export_project job');
    const exported = await this.waitJob(String(d?.job?.id), 'archive_export');
    this.shape(
      exported.result,
      {
        path: 's',
        size_bytes: 'i',
        counts: 'o',
        project_id: 's',
        project_name: 's',
        include_book_files: 'b',
        book_files: 'i',
        passages: 'i',
        warnings: 'a',
        app_version: 's',
        format_version: 'i',
      },
      'archive_export_result',
    );
    this.expect(
      exported.result?.format_version === 1 && exported.result?.size_bytes > 0,
      'archive_export: a file was written',
    );
    const PREVIEW: Spec = {
      path: 's',
      size_bytes: 'i',
      format_version: 'i',
      app_version: 's?',
      created_at: 's?',
      include_book_files: 'b',
      project: 'o',
      counts: 'o',
      items: 'a',
      tags: 'o',
      book_file_bytes: 'i',
      passages: 'i',
      models: 'a',
      warnings: 'a',
    };
    d = this.ok(
      await c.request('POST', '/v2/project-archives/inspect', { path: file }),
      'archive_inspect',
      200,
    );
    this.shape(d, PREVIEW, 'archive_preview');
    this.shape(
      d?.project,
      { name: 's', description: 's', final_name: 's', renamed: 'b', already_imported: 'b' },
      'archive_preview_project',
    );
    this.expect(
      d?.project.already_imported === true,
      'archive_inspect: the project is already here',
    );
    for (const [kind, count] of Object.entries(d?.counts ?? {}))
      this.shape(
        count,
        { add: 'i', reuse: 'i', rename: 'i', missing_file: 'i' },
        `archive_preview_count ${kind}`,
        kind === 'database',
      );
    this.shape(d?.tags, { add: 'a', existing: 'i' }, 'archive_preview_tags');
    this.listOf(
      d,
      'items',
      { kind: 's', name: 's', action: 's', new_name: 's?', note: 's?' },
      'archive_preview_item',
      1,
    );
    // gone from the library, the same file adds the project again, with nothing duplicated
    this.ok(await api.deleteProject(pid), 'delete_project (archive)', 200);
    d = this.ok(
      await c.request('POST', '/v2/project-archives/inspect', { path: file }),
      'archive_inspect (project in Trash)',
      200,
    );
    this.expect(
      d?.project.already_imported === false,
      'archive_inspect: not here once it is in the Trash',
    );
    d = this.ok(
      await c.request('POST', '/v2/project-archives/import', { path: file }),
      'archive_import',
      202,
    );
    this.expect(d?.job?.kind === 'import_project', 'archive_import: an import_project job');
    const imported = await this.waitJob(String(d?.job?.id), 'archive_import');
    this.shape(
      imported.result,
      {
        project_id: 's',
        project_name: 's',
        already_imported: 'b',
        created: 'o',
        reused: 'o',
        renamed: 'a',
        missing_book_files: 'i',
        warnings: 'a',
        models: 'a',
      },
      'archive_import_result',
    );
    this.expect(imported.result?.already_imported === false, 'archive_import: a project was added');
    d = this.ok(await api.listProjects(), 'list_projects (after archive import)', 200);
    this.expect(
      (d?.projects ?? []).some(
        (p: J) => p.id === imported.result?.project_id && p.items.length >= 1,
      ),
      'archive_import: the imported project is listed with its items',
    );
    // refusals
    this.err(
      await c.request('POST', '/v2/project-archives/inspect', {
        path: `${dir}/none.speculate`.replace(/\\/g, '/'),
      }),
      'archive_inspect missing',
      'archive_not_found',
      404,
    );
    this.err(
      await c.request('POST', '/v2/project-archives/inspect', {
        path: file.replace('.speculate', '.zip'),
      }),
      'archive_inspect extension',
      'invalid_path',
      400,
    );
    const junk = `${dir}/junk.speculate`.replace(/\\/g, '/');
    fs.writeFileSync(junk, 'not a zip');
    this.err(
      await c.request('POST', '/v2/project-archives/inspect', { path: junk }),
      'archive_inspect not an archive',
      'archive_invalid',
      422,
    );
  }

  /**
   * 0.10.0 (2B): the passage preview, what a source leaves out (saved with the source, reused by every database, changed
   * for an existing database by re-embedding only what changed), Markdown sources and the MOBI refusal. Word files are
   * covered by the engine's own tests: a .docx cannot be written here without a zip library.
   */
  async passagePreview(): Promise<void> {
    const { api, s } = this;
    const essay = `${this.dir}/essay.md`;
    fs.writeFileSync(
      essay,
      [
        '# Contract Essay',
        '## Morning',
        'The first paragraph of the morning has plenty of words to be kept as a passage. Its second sentence follows right after.',
        'Another paragraph in the morning section also has enough words to be kept as it is today.',
        '## Evening',
        'The evening paragraph has plenty of words to count as a passage on its own, indeed it does.',
        'The last paragraph of the evening also has plenty of words to count as a passage here.',
      ].join('\n\n'),
      'utf8',
    );
    let d = this.ok(await api.importSources([essay]), 'import_sources (Markdown)', 201);
    this.expect(
      d?.sources.length === 1 && d.sources[0].format === 'md' && d.errors.length === 0,
      'import_sources: a Markdown file is a source of format md',
    );
    const id = String(d?.sources[0]?.id ?? '');
    this.shape(d?.sources[0], { ...SOURCE, has_exclusions: 'b' }, 'source_with_exclusions');

    d = this.ok(
      await api.previewPassages(id, { chunking: { mode: 'paragraph' } }),
      'preview_passages',
      200,
    );
    this.shape(d, PASSAGE_PREVIEW, 'passage_preview');
    const cards = (p: J) => (p?.items ?? []).filter((i: J) => i.kind === 'passage');
    const first = cards(d);
    this.expect(
      first.length >= 3 && d.passage_count === first.length,
      'preview_passages: numbered cards',
    );
    this.shape(first[0], PASSAGE_CARD, 'passage_card');
    this.expect(
      first.every((c: J, i: number) => c.n === i + 1 && c.words > 0 && c.text !== ''),
      'preview_passages: cards are numbered in reading order with word counts',
    );
    this.expect(d.outline.length >= 2, 'preview_passages: an outline of the sections');
    this.shape(d.outline[0], PASSAGE_SECTION, 'passage_section');
    this.expect(
      d.outline.every((o: J) => ['in', 'partly', 'out'].includes(o.state)),
      'preview_passages: every section is in, partly in or out',
    );
    const frontMatter = d.items.find((i: J) => i.kind === 'gap');
    if (frontMatter) {
      this.shape(frontMatter, PASSAGE_GAP, 'passage_gap');
      this.shape(frontMatter.causes[0], PASSAGE_CAUSE, 'passage_cause');
    }
    this.expect(
      d.changed === false && d.exclusions.sections.length === 0,
      'preview_passages: nothing saved yet',
    );
    const before = d.passage_count;

    // Passage size: sentence windows re-cut the same text.
    d = this.ok(
      await api.previewPassages(id, { chunking: { mode: 'sentences', size: 2 } }),
      'preview_passages (2 sentences)',
      200,
    );
    this.expect(
      d?.passage_count >= before,
      'preview_passages: two-sentence windows cut at least as many passages',
    );
    this.err(
      await api.previewPassages(id, { chunking: { mode: 'sentences', size: 0 } }),
      'preview_passages (bad size)',
      'invalid_request',
      422,
    );

    // Markers are text positions; the end cannot come before the start.
    const second = first[1];
    const third = first[2];
    d = this.ok(
      await api.previewPassages(id, {
        chunking: { mode: 'paragraph' },
        exclusions: {
          start: { start: second.start, end: second.end },
          end: null,
          sections: [],
          passages: [],
        },
      }),
      'preview_passages (start marker)',
      200,
    );
    this.expect(
      d?.markers.start?.offset === second.start &&
        cards(d)[0].start >= second.start &&
        d.changed === true,
      'preview_passages: the start marker leaves out what comes before it',
    );
    this.shape(d?.markers.start, { offset: 'i', excerpt: 's' }, 'passage_marker');
    this.err(
      await api.previewPassages(id, {
        chunking: { mode: 'paragraph' },
        exclusions: {
          start: { start: third.start, end: third.end },
          end: { start: second.start, end: second.end },
          sections: [],
          passages: [],
        },
      }),
      'preview_passages (end before start)',
      'invalid_request',
      422,
    );

    // Saved with the source: left out by text, still left out when the size changes.
    const baseline = this.ok(
      await api.estimateSources([id], { mode: 'paragraph' }),
      'estimate (before exclusions)',
      200,
    );
    d = this.ok(
      await api.saveExclusions(id, {
        start: null,
        end: null,
        sections: [],
        passages: [{ start: second.start, end: second.end, include: false }],
      }),
      'save_exclusions',
      200,
    );
    this.shape(d, SAVED_EXCLUSIONS, 'saved_exclusions');
    this.expect(
      d?.has_exclusions === true && d.databases.length === 0,
      'save_exclusions: saved, no database differs yet',
    );
    d = this.ok(await api.getExclusions(id), 'get_exclusions', 200);
    this.shape(d, SAVED_EXCLUSIONS, 'saved_exclusions');
    this.expect(d?.exclusions.passages.length === 1, 'get_exclusions: the saved choice');
    d = this.ok(await api.getSource(id), 'get_source (with exclusions)', 200);
    this.expect(d?.source.has_exclusions === true, 'get_source: has_exclusions');
    d = this.ok(
      await api.previewPassages(id, { chunking: { mode: 'paragraph' } }),
      'preview_passages (saved)',
      200,
    );
    this.expect(
      d?.passage_count === before - 1 && d.changed === false,
      'preview_passages: the saved choice applies and is not a change',
    );
    d = this.ok(
      await api.previewPassages(id, { chunking: { mode: 'sentences', size: 3 } }),
      'preview_passages (saved, 3 sentences)',
      200,
    );
    this.expect(
      cards(d).every((c: J) => c.end <= second.start || c.start >= second.end),
      'preview_passages: a passage left out stays out at another size',
    );
    d = this.ok(
      await api.estimateSources([id], { mode: 'paragraph' }),
      'estimate (with exclusions)',
      200,
    );
    this.expect(d?.passages === baseline?.passages - 1, 'estimate: counts what is not left out');
    this.err(
      await api.saveExclusions(id, {
        start: null,
        end: null,
        sections: [],
        passages: [{ start: 0, end: 10 ** 9, include: false }],
      }),
      'save_exclusions (outside the text)',
      'invalid_request',
      422,
    );
    d = this.ok(await api.saveExclusions(id, null), 'save_exclusions (clear)', 200);
    this.expect(d?.has_exclusions === false, 'save_exclusions: cleared');

    // A database made from the source follows the saved exclusions; changing them re-embeds only what changed.
    d = this.ok(
      await api.createDatabase({
        title: 'Passages DB',
        model: s.model,
        chunking: { mode: 'paragraph' },
        source_ids: [id],
      }),
      'create_database (passages)',
      202,
    );
    const dbId = String(d?.database?.id);
    await this.waitJob(String(d?.job?.id), 'create_database (passages)');
    d = this.ok(await api.getDatabase(dbId), 'get_database (passages)', 200);
    this.expect(d?.database.passages_out_of_date === 0, 'get_database: passages match the source');
    d = this.ok(
      await api.saveExclusions(id, {
        start: null,
        end: null,
        sections: [],
        passages: [{ start: second.start, end: second.end, include: false }],
      }),
      'save_exclusions (after the database)',
      200,
    );
    this.expect(
      d?.databases.length === 1 && d.databases[0].id === dbId,
      'save_exclusions: names the database that now differs',
    );
    d = this.ok(await api.getDatabase(dbId), 'get_database (differs)', 200);
    this.expect(
      d?.database.passages_out_of_date === 1,
      'get_database: passages_out_of_date counts the source',
    );
    d = this.ok(await api.getPassageChanges(dbId), 'passage_changes', 200);
    this.shape(d, PASSAGE_CHANGES, 'passage_changes');
    this.shape(d?.sources[0], PASSAGE_CHANGE, 'passage_change');
    this.expect(
      d?.up_to_date === false &&
        d.sources[0].removed === 1 &&
        d.sources[0].added === 0 &&
        d.sources[0].kept === before - 1,
      'passage_changes: one passage goes, none is new, the rest stay as they are',
    );
    d = this.ok(await api.refreshPassages(dbId), 'refresh_passages', 202);
    this.shape(d?.job, JOB, 'job');
    await this.waitJob(String(d?.job?.id), 'refresh_passages');
    d = this.ok(await api.getPassageChanges(dbId), 'passage_changes (after)', 200);
    this.expect(d?.up_to_date === true, 'passage_changes: up to date after the update');
    this.err(
      await api.refreshPassages(dbId),
      'refresh_passages (nothing to do)',
      'passages_up_to_date',
      409,
    );
    this.ok(await api.saveExclusions(id, null), 'save_exclusions (clear again)', 200);

    // MOBI is refused with advice, wherever files are chosen.
    const mobi = `${this.dir}/old.mobi`;
    fs.writeFileSync(mobi, 'BOOKMOBI', 'utf8');
    d = this.ok(await api.importSources([mobi]), 'import_sources (MOBI)', 201);
    this.expect(
      d?.sources.length === 0 &&
        d.errors[0]?.code === 'mobi_not_supported' &&
        /EPUB/.test(d.errors[0].message) &&
        /Calibre/.test(d.errors[0].message),
      'import_sources: MOBI is refused and the message suggests converting to EPUB',
    );
    this.err(await api.createText({ path: mobi }), 'create_text (MOBI)', 'mobi_not_supported', 422);
    const kindle = fs.mkdtempSync(path.join(os.tmpdir(), 'speculate-kindle-'));
    fs.writeFileSync(path.join(kindle, 'one.mobi'), 'x', 'utf8');
    fs.writeFileSync(
      path.join(kindle, 'two.txt'),
      'A short text file with a few words in it.',
      'utf8',
    );
    d = this.ok(await api.previewFolder(kindle.replace(/\\/g, '/')), 'preview_folder (MOBI)', 200);
    this.expect(
      d?.mobi_count === 1 && d.mobi.length === 1 && d.total_files === 1,
      'preview_folder: names the MOBI file',
    );
    fs.rmSync(kindle, { recursive: true, force: true });
    fs.rmSync(mobi, { force: true });
    fs.rmSync(essay, { force: true });
  }

  /**
   * 0.11.0 (3D): options chosen when a database is built (hide names, the clustering vectors): the estimate's cost, the
   * database's options, the refusals, and rebuilding an existing database (same passages, new vectors).
   */
  async buildOptions(): Promise<void> {
    const { api, s } = this;
    const chunking = { mode: 'paragraph' } as const;
    const plain = this.ok(
      await api.estimateSources([s.ids.a], chunking, s.model),
      'estimate (plain)',
      200,
    );
    this.shape(plain, ESTIMATE, 'estimate');
    this.expect(
      plain?.embedding_passes === 1 && plain.hide_names === false,
      'estimate: one pass, names kept, by default',
    );
    let d = this.ok(
      await api.estimateSources([s.ids.a], chunking, s.model, undefined, {
        hide_names: true,
        clustering: true,
      }),
      'estimate (both options)',
      200,
    );
    this.shape(d, ESTIMATE, 'estimate');
    this.expect(
      d?.embedding_passes === 2 &&
        d.hide_names === true &&
        d.vector_bytes === 2 * Number(plain?.vector_bytes),
      'estimate: the second set doubles the vectors',
    );
    this.err(
      await api.estimateSources([s.ids.a], chunking, s.model, undefined, { nope: true } as J),
      'estimate (unknown option)',
      'invalid_request',
      422,
    );
    this.err(
      await api.createDatabase({
        title: 'x',
        model: s.model,
        chunking,
        source_ids: [s.ids.a],
        options: { hide_names: 'yes' } as J,
      }),
      'create_database (options not booleans)',
      'invalid_request',
      422,
    );
    d = this.ok(
      await api.createDatabase({
        title: 'Names hidden DB',
        model: s.model,
        chunking,
        source_ids: [s.ids.a, s.ids.b],
        options: { hide_names: true, clustering: false },
      }),
      'create_database (hide names)',
      202,
    );
    this.shape(d?.database, DATABASE, 'database');
    this.expect(
      d?.database.options?.hide_names === true && d.database.options.clustering === false,
      'create_database: the options are stored',
    );
    const hidden = String(d?.database?.id ?? '');
    await this.waitJob(String(d?.job?.id ?? ''), 'create_database (hide names)');
    d = this.ok(await api.listDatabases(), 'list_databases');
    const own = (d?.databases ?? []).find((q: J) => q.id === hidden);
    this.expect(
      own?.options?.hide_names === true && own.options.clustering === false && own.chunk_count > 0,
      'list_databases: the options show on the database',
    );
    const standard = (d?.databases ?? []).find((q: J) => q.id === s.dbId);
    this.expect(
      standard?.options?.hide_names === false && standard.options.clustering === false,
      'list_databases: neither option is the default',
    );

    // rebuild: same passages, other options
    this.err(
      await api.rebuildDatabase(hidden, { hide_names: true, clustering: false }),
      'rebuild_database (nothing changes)',
      'options_unchanged',
      409,
    );
    this.err(
      await api.rebuildDatabase(hidden, { hide_names: 1 } as J),
      'rebuild_database (options not booleans)',
      'invalid_request',
      422,
    );
    this.err(
      await api.rebuildDatabase('edb_nope', { hide_names: true, clustering: false }),
      'rebuild_database (unknown database)',
      'database_not_found',
      404,
    );
    const before = Number(own?.chunk_count ?? 0);
    const want = { hide_names: false, clustering: s.clustering === true };
    d = this.ok(await api.rebuildDatabase(hidden, want), 'rebuild_database', 202);
    this.shape(d?.database, DATABASE, 'database');
    this.shape(d?.job, JOB, 'job');
    await this.waitJob(String(d?.job?.id ?? ''), 'rebuild_database');
    d = this.ok(await api.listDatabases(), 'list_databases');
    const after = (d?.databases ?? []).find((q: J) => q.id === hidden);
    this.expect(
      after?.options?.hide_names === false &&
        after.options.clustering === want.clustering &&
        after.chunk_count === before,
      'rebuild_database: the new options, the same passages',
    );
    if (s.clustering === true) {
      d = this.ok(
        await api.createDatabase({
          title: 'Clustered DB',
          model: s.model,
          chunking,
          source_ids: [s.ids.a],
          options: { hide_names: false, clustering: true },
        }),
        'create_database (clustering)',
        202,
      );
      const clustered = String(d?.database?.id ?? '');
      await this.waitJob(String(d?.job?.id ?? ''), 'create_database (clustering)');
      d = this.ok(await api.getDatabase(clustered), 'get_database (clustering)', 200);
      this.expect(d?.database.options?.clustering === true, 'get_database: clustering is on');
      this.ok(await api.deleteDatabase(clustered), 'delete_database (clustering)', 200);
    }
    this.ok(await api.deleteDatabase(hidden), 'delete_database (hide names)', 200);
  }

  /** Theme words (3A): the word list's state and its job, saved themes, the three lists, click-through, leave-one-out, other books, the axis. */
  async themeWords(): Promise<void> {
    const { api, s } = this;
    const db = s.dbId;
    const ITEM: Spec = {
      word: 's',
      uses: 'i',
      passages: 'i',
      percentile: 'n',
      score: 'n',
      name: 'b',
      once: 'b',
      steady: 'b?',
    };
    const theme: Partial<ThemeSpec> = {
      phrases: ['the sea', 'harbour light', 'a lantern in the rain'],
      contrast: { mode: 'default', phrases: [] },
    };
    let d = this.ok(await api.getThemeVocabulary(db), 'theme_vocabulary', 200);
    this.shape(
      d,
      {
        db_id: 's',
        status: 's',
        words: 'i',
        bytes: 'i',
        built_at: 's?',
        seconds: 'n?',
        model: 's',
        estimated_words: 'i',
        estimated_seconds: 'i',
        passages: 'i',
        job: 'o?',
        error: 'o?',
      },
      'theme_vocabulary',
    );
    this.expect(
      d?.status === 'none' && d.estimated_words > 0,
      'theme_vocabulary: not prepared yet, with an estimate',
    );

    // without the word list: two lists work, the first says why it cannot
    d = this.ok(await api.getThemeWords(db, { theme }), 'theme_words (no vocabulary)', 200);
    this.shape(
      d,
      {
        db_id: 's',
        theme_id: 's?',
        theme: 'o',
        scope: 'o',
        vocabulary: 'o',
        licence: 'o',
        settings: 'o',
        lists: 'o',
        top_passages: 'a',
        weak: 'o?',
        stability: 'o?',
        best_in_book: 'o?',
      },
      'theme_words',
    );
    this.shape(
      d.theme,
      {
        phrases: 'a',
        search: 'o?',
        passages: 'i',
        contrast: 'o',
        anchor_items: 'i',
        recommended_phrases: 'a',
      },
      'theme_info',
    );
    this.shape(
      d.scope,
      { kind: 's', source_id: 's?', title: 's?', passages: 'i', books: 'i' },
      'theme_scope',
    );
    this.shape(
      d.vocabulary,
      { status: 's', words: 'i', estimated_seconds: 'i', estimated_words: 'i' },
      'theme_vocabulary_brief',
    );
    this.shape(d.licence, { passages_left_out: 'i', reasons: 'o' }, 'theme_licence');
    this.shape(d.settings, { limit: 'i', include_once: 'b', hide_names: 'b' }, 'theme_settings');
    this.expect(
      d.lists.sounds_like.available === false &&
        d.lists.sounds_like.words.length === 0 &&
        String(d.lists.sounds_like.reason).length > 0 &&
        d.lists.used_where.available === true &&
        d.lists.stands_out.available === true,
      'theme_words: sounds_like needs the word list, the others do not',
    );
    this.expect(
      d.theme.contrast.mode === 'default' && d.scope.kind === 'library',
      'theme_words: default contrast, whole library',
    );
    this.shape(
      d.stability,
      { label: 's', agreement: 'n?', shared: 'i?', draws: 'i', note: 's' },
      'theme_stability',
    );
    const tops = this.listOf(
      d,
      'top_passages',
      {
        rank: 'i',
        chunk_id: 's',
        source_id: 's',
        source_title: 's',
        seq: 'i',
        score: 'n',
        text: 's',
      },
      'theme_top_passage',
      1,
    );

    // preparing the word list is a job served through /jobs
    const started = this.ok(await api.buildThemeVocabulary(db), 'theme_vocabulary_build', 202);
    this.shape(started?.job, { ...JOB, zine_id: 's?', result: 'o?' }, 'theme_job');
    const jobId = String(started?.job?.id ?? '');
    this.expect(
      /^tjob_/.test(jobId) && started?.job?.kind === 'theme_vocabulary',
      'theme_vocabulary_build: a theme_vocabulary job',
    );
    const deadline = Date.now() + this.jobTimeoutS * 1000;
    let job: J = {};
    while (Date.now() < deadline) {
      job = this.ok(await api.getJob(jobId), 'theme_vocabulary get_job')?.job ?? {};
      if (TERMINAL.includes(job.status)) break;
      await sleep(150);
    }
    this.expect(
      job.status === 'completed',
      `theme_vocabulary job completed (${JSON.stringify(job.error ?? job.status)})`,
    );
    d = this.ok(await api.getThemeVocabulary(db), 'theme_vocabulary (ready)', 200);
    this.expect(
      d?.status === 'ready' && d.words > 10 && d.bytes > 0 && d.error === null,
      'theme_vocabulary: ready with words and size',
    );

    // the three lists
    d = this.ok(await api.getThemeWords(db, { theme, limit: 8 }), 'theme_words', 200);
    for (const key of ['sounds_like', 'used_where']) {
      const list = d.lists[key];
      this.expect(
        list.available === true && list.words.length > 0 && list.words.length <= 8,
        `theme_words: ${key} has words`,
      );
      this.shape(list.words[0], ITEM, 'theme_word');
    }
    this.shape(
      d.lists.stands_out.words[0] ?? {},
      { ...ITEM, rest_uses: 'i' },
      'theme_word_keyness',
    );
    this.expect(
      d.lists.sounds_like.words.every(
        (w: J) =>
          w.percentile >= 0 && w.percentile <= 100 && w.uses >= w.passages && w.passages >= 1,
      ),
      'theme_words: uses, passages and a percentile on every word',
    );
    const word = String(d.lists.used_where.words[0]?.word ?? '');
    const once = this.ok(
      await api.getThemeWords(db, { theme, limit: 100, include_once: true }),
      'theme_words (include once)',
      200,
    );
    this.expect(
      once?.lists.sounds_like.words.length >= d.lists.sounds_like.words.length,
      'theme_words: include_once only adds words',
    );
    this.err(
      await api.getThemeWords(db, { theme: {} }),
      'theme_words (no anchor)',
      'theme_needs_anchor',
      422,
    );
    this.err(
      await api.getThemeWords(db, { theme, limit: 0 }),
      'theme_words (limit)',
      'invalid_request',
      422,
    );
    this.err(
      await api.getThemeWords(db, { theme, source_id: 'src_nope' }),
      'theme_words (unknown book)',
      'unknown_source',
      422,
    );
    this.err(
      await api.getThemeWords(db, { theme_id: 'thm_nope' }),
      'theme_words (unknown theme)',
      'theme_not_found',
      404,
    );

    // one book: its own list and a weak-match reading
    const book = await api.getThemeWords(db, { theme, source_id: s.ids.a, include_once: true });
    const b = this.ok(book, 'theme_words (one book)', 200);
    this.expect(
      b?.scope.kind === 'book' && b.scope.source_id === s.ids.a,
      'theme_words: scoped to the book',
    );
    this.shape(
      b?.weak,
      {
        strength: 'n',
        middle: 'n',
        strong: 'n',
        relative: 'n',
        rank: 'i',
        of: 'i',
        weak: 'b',
        reason: 's',
      },
      'theme_weak',
    );
    this.expect(
      b?.best_in_book?.available === true && b.best_in_book.words.length > 0,
      'theme_words: the book has its own best list',
    );
    this.shape(b?.best_in_book?.words?.[0], { ...ITEM, context: 'n' }, 'theme_word_in_book');

    // click-through, the same word in other books, leave-one-out
    d = this.ok(
      await api.getThemeWordPassages(db, { theme, word, limit: 3 }),
      'theme_word_passages',
      200,
    );
    this.shape(
      d,
      { db_id: 's', word: 's', total: 'i', uses: 'i', name: 'b', passages: 'a' },
      'theme_word_passages',
    );
    const ps = this.listOf(
      d,
      'passages',
      {
        chunk_id: 's',
        source_id: 's',
        source_title: 's',
        seq: 'i',
        lift: 'n',
        score: 'n',
        text: 's',
      },
      'theme_word_passage',
      1,
    );
    this.expect(
      ps.length <= 3 && ps.every((p: J, i: number) => i === 0 || ps[i - 1].lift >= p.lift),
      'theme_word_passages: most on-theme first',
    );
    this.err(
      await api.getThemeWordPassages(db, { theme, word: 'zzyzx' }),
      'theme_word_passages (unknown word)',
      'word_not_found',
      404,
    );
    d = this.ok(
      await api.getThemeWordBooks(db, { theme, word, min_passages: 1 }),
      'theme_word_books',
      200,
    );
    this.shape(
      d,
      {
        db_id: 's',
        word: 's',
        name: 'b',
        books: 'a',
        skipped_books: 'i',
        min_passages: 'i',
        noise: 'n',
        spread: 'n',
      },
      'theme_word_books',
    );
    this.listOf(
      d,
      'books',
      {
        source_id: 's',
        source_title: 's',
        passages: 'i',
        uses: 'i',
        lift: 'n',
        mean: 'n',
        reliable: 'b',
        best: 'o',
      },
      'theme_word_book',
      1,
    );
    const chunk = String(tops[0]?.chunk_id ?? '');
    d = this.ok(
      await api.getThemeLeaveOneOut(db, { theme, chunk_id: chunk }),
      'theme_leave_one_out',
      200,
    );
    this.shape(
      d,
      {
        db_id: 's',
        chunk_id: 's',
        source_id: 's',
        source_title: 's',
        text: 's',
        base: 'n',
        percentile: 'n',
        noise: 'o',
        words: 'a',
      },
      'theme_leave_one_out',
    );
    this.shape(d?.noise, { mean: 'n', sd: 'n', words: 'i', sds: 'n' }, 'theme_noise');
    const loo = this.listOf(
      d,
      'words',
      { word: 's', drop: 'n', count: 'i', spans: 'a', name: 'b', clear: 'b' },
      'theme_leave_one_out_word',
      1,
    );
    this.expect(
      loo.every((w: J, i: number) => i === 0 || loo[i - 1].drop >= w.drop),
      'theme_leave_one_out: biggest drop first',
    );
    this.err(
      await api.getThemeLeaveOneOut(db, { theme, chunk_id: 'nope' }),
      'theme_leave_one_out (unknown passage)',
      'unknown_passage',
      422,
    );

    // words along an axis
    d = this.ok(
      await api.getThemeAxisWords(db, {
        negative: 'orchard garden',
        positive: 'harbour sea',
        bins: 5,
        per_bin: 2,
      }),
      'theme_axis_words',
      200,
    );
    this.shape(
      d,
      {
        db_id: 's',
        negative: 's',
        positive: 's',
        lo: 'n',
        hi: 'n',
        bins: 'i',
        per_bin: 'i',
        scope: 'o',
        words: 'a',
      },
      'theme_axis_words',
    );
    const aw = this.listOf(
      d,
      'words',
      { word: 's', value: 'n', uses: 'i', passages: 'i', name: 'b', bin: 'i' },
      'theme_axis_word',
      1,
    );
    this.expect(
      d.lo < d.hi &&
        aw.length <= 10 &&
        aw.every((w: J, i: number) => i === 0 || aw[i - 1].value <= w.value),
      'theme_axis_words: ordered along the line, a few per part of it',
    );
    this.err(
      await api.getThemeAxisWords(db, { negative: 'same', positive: 'same' }),
      'theme_axis_words (no axis)',
      'undefined_query',
      422,
    );

    // saved themes
    const T: Spec = { id: 's', db_id: 's', name: 's', spec: 'o', created_at: 's', updated_at: 's' };
    d = this.ok(await api.createTheme(db, { name: 'Harbour', spec: theme }), 'create_theme', 201);
    this.shape(d?.theme, T, 'theme');
    this.shape(
      d?.theme?.spec,
      { phrases: 'a', search: 'o?', passage_ids: 'a?', contrast: 'o' },
      'theme_spec',
    );
    const id = String(d?.theme?.id ?? '');
    this.err(
      await api.createTheme(db, { name: 'harbour', spec: theme }),
      'create_theme (name taken)',
      'theme_name_taken',
      409,
    );
    this.err(
      await api.createTheme(db, { name: 'Empty', spec: {} }),
      'create_theme (no anchor)',
      'theme_needs_anchor',
      422,
    );
    const listed = this.ok(await api.listThemes(db), 'list_themes', 200);
    this.expect(
      this.listOf(listed, 'themes', T, 'theme', 1).some((t: J) => t.id === id),
      'list_themes: the saved theme',
    );
    d = this.ok(
      await api.patchTheme(id, { name: 'Harbour light', spec: { phrases: ['the sea'] } }),
      'patch_theme',
      200,
    );
    this.expect(
      d?.theme?.name === 'Harbour light' && d.theme.spec.phrases.length === 1,
      'patch_theme: renamed and re-defined',
    );
    d = this.ok(
      await api.getThemeWords(db, { theme_id: id, limit: 3 }),
      'theme_words (saved theme)',
      200,
    );
    this.expect(
      d?.theme_id === id && d.lists.used_where.words.length > 0,
      'theme_words: a saved theme by id',
    );
    this.err(
      await api.patchTheme('thm_nope', { name: 'x' }),
      'patch_theme (unknown)',
      'theme_not_found',
      404,
    );
    d = this.ok(await api.deleteTheme(id), 'delete_theme', 200);
    this.expect(d?.id === id && d.deleted === true, 'delete_theme: {id, deleted}');
    this.err(await api.deleteTheme(id), 'delete_theme (again)', 'theme_not_found', 404);
  }

  /** Zines are owned by the engine's zines module (S2); the shared contract only checks the list. */
  async zines(): Promise<void> {
    const r = await this.api.listZines();
    if (r.ok) this.expect(Array.isArray((r.data as J).zines), 'list_zines: {zines: []}');
  }
}

/** Fails when the mock and the real engine returned different key sets for the same labelled object. */
/**
 * Shapes that only appear when the data calls for them, so one side may legitimately not see them in a run: a drift mover
 * is named only when one swap stands above the noise, which depends on the embedder. When both sides see one, its keys
 * are still compared exactly.
 */
const MAY_BE_ABSENT = new Set(['drift_mover']);

export function compareShapes(
  mock: Record<string, string[]>,
  real: Record<string, string[]>,
): string[] {
  const problems: string[] = [];
  for (const label of [...new Set([...Object.keys(mock), ...Object.keys(real)])].sort()) {
    const m = mock[label];
    const r = real[label];
    if ((!m || !r) && MAY_BE_ABSENT.has(label)) continue;
    if (!m || !r) problems.push(`${label}: only seen by the ${m ? 'mock' : 'engine'}`);
    else if (!isDeepStrictEqual(m, r))
      problems.push(
        `${label}: mock-only keys ${JSON.stringify(m.filter((k) => !r.includes(k)))}, engine-only keys ${JSON.stringify(r.filter((k) => !m.includes(k)))}`,
      );
  }
  return problems;
}
