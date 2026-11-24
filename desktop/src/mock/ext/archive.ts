// Project export and import (.speculate archives). Mirrors engine/wisp_slice/v2/archive*.py:
// GET /v2/project-archives/export-plan, POST /v2/project-archives/{export,inspect,import}, and the `ajob_` jobs served
// through GET/DELETE /v2/jobs/:id. The mock never touches a disk: an "export" remembers what the project held under
// its path, so a later inspect or import of that path works, and one invented archive is there from the start
// (`MOCK_ARCHIVE_PATH`) so the import flow can be tried without exporting first.
// A path containing "newer" is refused as an archive from a newer Speculate, "damaged" as a damaged one, "junk" as
// not an archive at all.
import type { MockEngine, MockResponse } from '../engine';
import type { ExtContext } from './index';

export const MOCK_ARCHIVE_PATH = 'C:/Users/mock/Documents/Harbour notes.speculate';

interface SnapItem {
  kind: 'source' | 'collection' | 'database' | 'group' | 'text' | 'zine';
  name: string;
  /** Present for items the library already has (an id in the mock library). */
  id?: string;
  title?: string;
  model?: string;
}
interface Snap {
  name: string;
  description: string;
  tags: string[];
  items: SnapItem[];
  include_book_files: boolean;
  created_at: string;
  size_bytes: number;
  passages: number;
  /** Databases that carry their prepared theme words, and the bytes they add. */
  theme_words?: { databases: string[]; bytes: number }; // database ids (an invented archive: names)
}
interface AJob {
  id: string;
  kind: 'export_project' | 'import_project';
  subject: string;
  created_ms: number;
  created_at: string;
  cancelled: boolean;
  total: number;
  run: () => Record<string, unknown>;
  result: Record<string, unknown> | null;
  done: boolean;
}
interface State {
  files: Map<string, Snap>;
  jobs: Map<string, AJob>;
}

function state(engine: MockEngine): State {
  const ext = engine.ext as Record<string, unknown>;
  let s = ext['archive'] as State | undefined;
  if (!s) {
    s = { files: new Map(), jobs: new Map() };
    s.files.set(MOCK_ARCHIVE_PATH, {
      name: 'Weather Studies',
      description: 'Harbour weather, notes and a short poem. Invented for the mock.',
      tags: ['Weather', 'Harbour notes'],
      items: [
        { kind: 'source', name: 'A Field Guide to Weather', title: 'A Field Guide to Weather' },
        { kind: 'source', name: 'Tide Tables for a Small Harbour', title: 'Tide Tables for a Small Harbour' },
        { kind: 'source', name: 'The Lamp Keeper’s Almanac', title: 'The Lamp Keeper’s Almanac' },
        { kind: 'database', name: 'Harbour passages', model: 'nomic-embed-text' },
        { kind: 'text', name: 'Harbour Poem' },
      ],
      include_book_files: true,
      created_at: '2026-11-10T09:30:00Z',
      size_bytes: 18_400_000,
      passages: 412,
      theme_words: { databases: ['Harbour passages'], bytes: 1_200_000 },
    });
    ext['archive'] = s;
  }
  return s;
}

function absolute(p: unknown): p is string {
  return typeof p === 'string' && /^(?:[A-Za-z]:[\\/]|[/])/.test(p);
}

/** Databases with a saved theme and a prepared word list (the mock's Observe state), and what they would add. */
function themeWordsOf(engine: MockEngine, dbIds: string[]) {
  const t = (engine.ext as Record<string, unknown>)['themes'] as
    | { saved: { db_id: string }[]; vocab: Map<string, { state: string; words: number }> }
    | undefined;
  const ready = dbIds.filter(
    (id) => t?.saved.some((x) => x.db_id === id) && t.vocab.get(id)?.state === 'ready',
  );
  const bytes = ready.reduce((n, id) => n + (t?.vocab.get(id)?.words ?? 0) * 1536, 0);
  return { ready, bytes, saved: dbIds.filter((id) => t?.saved.some((x) => x.db_id === id)).length };
}

/** The imported database gets its saved themes and its word list already prepared, as the real import restores them. */
function carryThemeWords(engine: MockEngine, from: string | undefined, to: string): void {
  const ext = engine.ext as Record<string, unknown>;
  // Observe's mock state is made on first use; an import that arrives first makes it (same shape as mock/ext/themes.ts).
  const t = (ext['themes'] ??= { saved: [], vocab: new Map(), jobs: new Map(), corpora: new Map(), seq: 0 }) as {
    saved: { id: string; db_id: string }[];
    vocab: Map<string, unknown>;
    seq: number;
  };
  const v = from ? t.vocab.get(from) : undefined;
  if (from) {
    for (const th of t.saved.filter((x) => x.db_id === from)) {
      t.seq += 1;
      t.saved.push({ ...th, id: `thm_mock${String(t.seq).padStart(4, '0')}`, db_id: to });
    }
  }
  t.vocab.set(to, { ...((v as object | undefined) ?? { state: 'ready', job: null, words: 640, built_at: engine.iso() }) });
}

function plan(engine: MockEngine, projectId: string) {
  const p = engine.projects.find((x) => x.id === projectId);
  if (!p) return null;
  const sources = new Set<string>();
  let passages = 0;
  let databases = 0;
  const dbIds: string[] = [];
  const kinds = { collections: 0, groups: 0, texts: 0, zines: 0 };
  const stale: { kind: string; id: string; name: string }[] = [];
  for (const it of p.items) {
    if (it.item_kind === 'variant' && !engine.variantStore.has(it.item_id)) {
      // in the Trash (or gone): named like the real engine names it
      const name = engine.trash.find((x) => x.kind === 'variant' && x.id === it.item_id)?.name;
      stale.push({ kind: 'variant', id: it.item_id, name: name ? `“${name}”` : '' });
    } else if (it.item_kind === 'source') sources.add(it.item_id);
    else if (it.item_kind === 'db') {
      const d = engine.databases.find((x) => x.id === it.item_id);
      if (d) {
        databases += 1;
        dbIds.push(d.id);
        passages += d.chunk_count;
        for (const id of d.embedded_ids) sources.add(id);
      }
    } else if (it.item_kind === 'collection') kinds.collections += 1;
    else if (it.item_kind === 'group') kinds.groups += 1;
    else if (it.item_kind === 'zine') kinds.zines += 1;
    else kinds.texts += 1;
  }
  const bytes = [...sources].reduce(
    (n, id) => n + (engine.sources.find((s) => s.id === id)?.size_bytes ?? 0),
    0,
  );
  const words = themeWordsOf(engine, dbIds);
  return {
    project: p,
    sources,
    words,
    body: {
      project_id: p.id,
      name: p.name,
      counts: {
        sources: sources.size,
        collections: kinds.collections,
        databases,
        groups: kinds.groups,
        texts: kinds.texts,
        zines: kinds.zines,
        images: 0,
      },
      book_files: sources.size,
      book_file_bytes: bytes,
      passages,
      theme_words: words.ready.length > 0,
      theme_words_databases: words.ready.length,
      theme_words_bytes: words.bytes,
      theme_words_reason:
        words.ready.length > 0
          ? null
          : dbIds.length === 0
            ? 'This project has no database.'
            : words.saved === 0
              ? 'No database in this project has a saved theme.'
              : 'The word list has not been prepared yet. Open a saved theme in Observe to prepare it.',
      warnings: stale.map(
        (x) =>
          `${x.name ? `The ${x.kind} ${x.name}` : `A ${x.kind}`} in this project is in the Trash or gone, so it is not in the export. Remove it from the project, or restore it from the Trash.`,
      ),
      stale_items: stale,
    },
  };
}

function uniqueName(names: Set<string>, name: string): [string, boolean] {
  if (!names.has(name.toLowerCase())) return [name, false];
  const base = name.replace(/\s*\(\d+\)$/, '');
  let n = 2;
  while (names.has(`${base} (${n})`.toLowerCase())) n += 1;
  return [`${base} (${n})`, true];
}

function refuse(engine: MockEngine, path: string): MockResponse | null {
  if (/junk/i.test(path))
    return engine.err(
      'archive_invalid',
      'This file is not a Speculate project. It is not a valid archive, or it did not finish copying.',
      422,
      null,
    );
  if (/newer/i.test(path))
    return engine.err(
      'archive_newer_format',
      'This project was saved by a newer version of Speculate (9.0.0) and cannot be opened by this one. Update Speculate, then open it again.',
      409,
      { found: 2, supported: 1 },
    );
  if (/damaged/i.test(path))
    return engine.err(
      'archive_corrupt',
      'This project is damaged: a part does not match its checksum, so nothing was imported. Copy or export it again.',
      422,
      null,
    );
  return null;
}

function preview(engine: MockEngine, path: string, snap: Snap) {
  const projectNames = new Set(engine.projects.map((p) => p.name.toLowerCase()));
  const [finalName, renamed] = uniqueName(projectNames, snap.name);
  const counts: Record<string, { add: number; reuse: number; rename: number; missing_file: number }> = {};
  const items: { kind: string; name: string; action: string; new_name: string | null; note: string | null }[] = [];
  const have = new Set(engine.sources.map((s) => (s.title ?? '').toLowerCase()));
  const dbNames = new Set(engine.databases.map((d) => d.title.toLowerCase()));
  const textNames = new Set(engine.texts.map((t) => t.title.toLowerCase()));
  for (const it of snap.items) {
    const c = (counts[it.kind] ??= { add: 0, reuse: 0, rename: 0, missing_file: 0 });
    let action = 'add';
    let newName: string | null = null;
    let note: string | null = null;
    if (it.kind === 'source') {
      if (have.has((it.title ?? it.name).toLowerCase())) {
        action = 'reuse';
        note = 'already in your library';
      } else if (!snap.include_book_files) {
        c.missing_file += 1;
        note = 'book file not in the archive';
      }
    } else if (it.kind === 'database' || it.kind === 'text') {
      const [n, r] = uniqueName(it.kind === 'database' ? dbNames : textNames, it.name);
      if (r) {
        c.rename += 1;
        newName = n;
      }
    }
    if (action === 'reuse') c.reuse += 1;
    else c.add += 1;
    items.push({ kind: it.kind, name: it.name, action, new_name: newName, note });
  }
  const tagSet = new Set<string>();
  for (const t of engine.sources) for (const x of t.tags) tagSet.add(x.toLowerCase());
  const known = snap.tags.filter((t) => tagSet.has(t.toLowerCase()));
  const models: { model: string; databases: string[]; status: string; message: string | null }[] = [];
  for (const it of snap.items) {
    if (it.kind !== 'database' || !it.model) continue;
    const down = !engine.ollamaOk;
    models.push({
      model: it.model,
      databases: [it.name],
      status: down ? 'ollama_down' : 'ready',
      message: down
        ? 'Ollama is not running, so new searches are not possible until you start it.'
        : null,
    });
  }
  return {
    path,
    size_bytes: snap.size_bytes,
    format_version: 1,
    app_version: '0.10.0',
    created_at: snap.created_at,
    include_book_files: snap.include_book_files,
    project: {
      name: snap.name,
      description: snap.description,
      final_name: finalName,
      renamed,
      already_imported: false,
    },
    counts,
    items,
    tags: { add: snap.tags.filter((t) => !known.includes(t)), existing: known.length },
    book_file_bytes: snap.include_book_files ? Math.round(snap.size_bytes * 0.8) : 0,
    passages: snap.passages,
    theme_words: snap.theme_words?.databases.length ?? 0,
    theme_words_bytes: snap.theme_words?.bytes ?? 0,
    models,
    warnings: [] as string[],
  };
}

function publicJob(engine: MockEngine, j: AJob) {
  const elapsed = engine.now() - j.created_ms;
  const p = Math.min(1, Math.max(0, elapsed / Math.max(engine.jobDurationMs, 1)));
  let status = 'running';
  let error: { code: string; message: string } | null = null;
  if (j.cancelled) {
    status = 'cancelled';
    error = { code: 'job_cancelled', message: 'The job was cancelled.' };
  } else if (p >= 1) {
    status = 'completed';
    if (!j.done) {
      j.done = true;
      j.result = j.run();
    }
  }
  const stamp = engine.iso();
  return {
    id: j.id,
    db_id: '',
    zine_id: null,
    kind: j.kind,
    status,
    progress: {
      stage:
        status === 'completed'
          ? 'complete'
          : j.kind === 'import_project'
            ? p < 0.4
              ? 'checking'
              : 'writing'
            : 'sources',
      completed: status === 'completed' ? j.total : Math.floor(p * j.total),
      total: j.total,
      subject: j.subject,
    },
    error,
    result: status === 'completed' ? j.result : null,
    created_at: j.created_at,
    started_at: j.created_at,
    finished_at: status === 'running' ? null : stamp,
    updated_at: stamp,
  };
}

export function handle(engine: MockEngine, ctx: ExtContext): MockResponse | null {
  const [head, second] = ctx.seg;
  const s = state(engine);
  if (head === 'jobs' && second?.startsWith('ajob_') && ctx.seg.length === 2) {
    const j = s.jobs.get(second);
    if (!j) return engine.err('job_not_found', 'No such job.', 404, null);
    if (ctx.method === 'DELETE' && !j.done) j.cancelled = true;
    return engine.ok({ job: publicJob(engine, j) });
  }
  if (head !== 'project-archives') return null;
  const body = ctx.body ?? {};
  if (second === 'export-plan' && ctx.method === 'GET') {
    const p = plan(engine, ctx.query['project_id'] ?? '');
    return p ? engine.ok(p.body) : engine.nf('project', ctx.query['project_id']);
  }
  if (second === 'export' && ctx.method === 'POST') {
    const path = body['path'];
    if (!absolute(path) || !/\.speculate$/i.test(path))
      return engine.err('invalid_path', 'A Speculate project file ends in .speculate.', 400, null);
    const p = plan(engine, String(body['project_id'] ?? ''));
    if (!p) return engine.nf('project', String(body['project_id'] ?? ''));
    const include = body['include_book_files'] !== false;
    const withWords = body['include_theme_words'] !== false && p.words.ready.length > 0;
    const items: SnapItem[] = [];
    for (const id of p.sources) {
      const src = engine.sources.find((x) => x.id === id);
      if (src) items.push({ kind: 'source', name: src.title, id, title: src.title });
    }
    for (const it of p.project.items) {
      if (it.item_kind === 'db') {
        const d = engine.databases.find((x) => x.id === it.item_id);
        if (d) items.push({ kind: 'database', name: d.title, id: d.id, model: d.model });
      } else if (it.item_kind === 'text') {
        const t = engine.texts.find((x) => x.id === it.item_id);
        if (t) items.push({ kind: 'text', name: t.title, id: t.id });
      }
    }
    const snap: Snap = {
      name: p.project.name,
      description: p.project.description,
      tags: [...p.project.tags],
      items,
      include_book_files: include,
      created_at: engine.stamp(),
      size_bytes:
        Math.max(40_000, include ? p.body.book_file_bytes : 0) +
        p.body.passages * 900 +
        (withWords ? p.words.bytes : 0),
      passages: p.body.passages,
      theme_words: withWords ? { databases: p.words.ready, bytes: p.words.bytes } : undefined,
    };
    const j: AJob = {
      id: engine.id('ajob'),
      kind: 'export_project',
      subject: p.project.name,
      created_ms: engine.now(),
      created_at: engine.stamp(),
      cancelled: false,
      total: Math.max(1, items.length + 2),
      done: false,
      result: null,
      run: () => {
        s.files.set(path, snap);
        return {
          path,
          size_bytes: snap.size_bytes,
          counts: p.body.counts,
          project_id: p.project.id,
          project_name: p.project.name,
          include_book_files: include,
          book_files: include ? p.body.book_files : 0,
          theme_words: snap.theme_words?.databases.length ?? 0,
          passages: snap.passages,
          warnings: [],
          app_version: '0.10.0',
          format_version: 1,
        };
      },
    };
    s.jobs.set(j.id, j);
    return engine.ok({ job: publicJob(engine, j) }, 202);
  }
  if ((second === 'inspect' || second === 'import') && ctx.method === 'POST') {
    const path = body['path'];
    if (!absolute(path) || !/\.speculate$/i.test(path))
      return engine.err('invalid_path', 'A Speculate project file ends in .speculate.', 400, null);
    const refused = refuse(engine, path);
    if (refused) return refused;
    const snap = s.files.get(path);
    if (!snap) return engine.err('archive_not_found', 'That project file does not exist.', 404, { path });
    const pv = preview(engine, path, snap);
    const existing = engine.projects.find((p) => p.name === snap.name && p.description === snap.description);
    const exact = existing !== undefined && snap.items.every((i) => i.id !== undefined);
    if (exact) pv.project.already_imported = true;
    if (second === 'inspect') return engine.ok(pv);
    const j: AJob = {
      id: engine.id('ajob'),
      kind: 'import_project',
      subject: snap.name,
      created_ms: engine.now(),
      created_at: engine.stamp(),
      cancelled: false,
      total: snap.items.length + 3,
      done: false,
      result: null,
      run: () => {
        if (exact && existing)
          return {
            project_id: existing.id,
            project_name: existing.name,
            already_imported: true,
            created: {},
            reused: {},
            renamed: [],
            missing_book_files: 0,
            warnings: [],
            models: pv.models,
          };
        const stamp = engine.stamp();
        const itemsOut: { item_kind: string; item_id: string; added_at: string }[] = [];
        for (const it of pv.items) {
          const src = snap.items.find((x) => x.kind === it.kind && x.name === it.name);
          if (!src) continue;
          if (it.kind === 'source') {
            if (it.action === 'reuse') {
              const have = engine.sources.find((x) => x.title === (src.title ?? src.name));
              if (have) itemsOut.push({ item_kind: 'source', item_id: have.id, added_at: stamp });
              continue;
            }
            const id = engine.id('src');
            engine.sources.push({
              id,
              title: src.name,
              authors: ['Imported'],
              format: 'epub',
              tags: [],
              status: snap.include_book_files ? 'ok' : 'missing',
              path: `C:/Users/mock/AppData/Local/Speculate/data-v2/imported/${id}.epub`,
              sha256: id.padEnd(64, '0'),
              size_bytes: 1_200_000,
              metadata: {},
              imported_at: stamp,
            });
            itemsOut.push({ item_kind: 'source', item_id: id, added_at: stamp });
          } else if (it.kind === 'text') {
            const id = engine.id('txt');
            engine.texts.push({
              id,
              title: it.new_name ?? it.name,
              authors: [],
              tags: [],
              metadata: {},
              original_text: 'The harbour kept its own weather.\nGulls wrote the forecast.',
              sha256: id.padEnd(64, '0'),
              origin_path: '',
              page_breaks: [],
              variant_ids: [],
              created_at: stamp,
            });
            itemsOut.push({ item_kind: 'text', item_id: id, added_at: stamp });
          } else if (it.kind === 'database') {
            const id = engine.id('edb');
            engine.databases.push({
              id,
              title: it.new_name ?? it.name,
              description: '',
              tags: [],
              kind: 'sources',
              collection_id: null,
              model: src.model ?? 'nomic-embed-text',
              chunking: { mode: 'paragraph' },
              dimension: 768,
              pinned: false,
              sort_order: 0,
              chunk_count: snap.passages,
              embedded_ids: [],
              created_at: stamp,
            });
            itemsOut.push({ item_kind: 'db', item_id: id, added_at: stamp });
            if (snap.theme_words?.databases.includes(src.id ?? src.name)) carryThemeWords(engine, src.id, id);
          }
        }
        const id = engine.id('prj');
        engine.projects.push({
          id,
          name: pv.project.final_name,
          description: snap.description,
          tags: [...snap.tags],
          created_at: stamp,
          items: itemsOut,
        });
        const created: Record<string, number> = {};
        const reused: Record<string, number> = {};
        for (const [kind, c] of Object.entries(pv.counts)) {
          created[`${kind}s`] = c.add;
          reused[`${kind}s`] = c.reuse;
        }
        return {
          project_id: id,
          project_name: pv.project.final_name,
          already_imported: false,
          created,
          reused,
          renamed: pv.project.renamed
            ? [{ kind: 'project', from: snap.name, to: pv.project.final_name }]
            : [],
          missing_book_files: snap.include_book_files
            ? 0
            : (pv.counts['source']?.add ?? 0),
          theme_words: snap.theme_words?.databases.length ?? 0,
          warnings: [],
          models: pv.models,
        };
      },
    };
    s.jobs.set(j.id, j);
    return engine.ok({ job: publicJob(engine, j) }, 202);
  }
  return engine.err('not_found', 'No such route.', 404, null);
}
