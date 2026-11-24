// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
// Project export and import: the words and decisions (archiveLogic) and the mock engine's side of the flow.
import { describe, expect, it } from 'vitest';
import { MockEngine } from '../../../src/mock/engine';
import { MOCK_ARCHIVE_PATH } from '../../../src/mock/ext/archive';
import {
  COPYRIGHT_REMINDER,
  exportFileName,
  importSummary,
  leaveOutNote,
  modelNotes,
  planSummary,
  previewRows,
  themeWordsNote,
  projectRoute,
  type ArchivePreview,
  type ImportResult,
} from '../../../src/features/projects/archiveLogic';
import { finishedToast, jobLabel } from '../../../src/shell/jobs';
import type { Job } from '../../../src/api/types';

describe('archive wording', () => {
  it('names the file after the project: lower case, hyphens, the extension', () => {
    expect(exportFileName('Weather Studies')).toBe('weather-studies.speculate');
    expect(exportFileName('  Écrits & Notes / 2026 ')).toBe('ecrits-notes-2026.speculate');
    expect(exportFileName('???')).toBe('project.speculate');
  });

  it('drops apostrophes from the file name instead of turning them into hyphens', () => {
    expect(exportFileName("What's in a Sci-Fi Poem")).toBe('whats-in-a-sci-fi-poem.speculate');
    expect(exportFileName('Poe’s “Raven”')).toBe('poes-raven.speculate');
  });

  it('keeps the copyright reminder to one quiet line', () => {
    expect(COPYRIGHT_REMINDER).not.toContain('\n');
    expect(COPYRIGHT_REMINDER.length).toBeLessThan(80);
  });

  it('says honestly what leaving the book files out does', () => {
    const left = leaveOutNote(false, 5_000_000);
    expect(left).toMatch(/passage text still travels inside the databases/);
    expect(left).toMatch(/missing/);
    expect(leaveOutNote(true, 5_000_000)).toMatch(/4\.8 MB|5\.0 MB/);
    expect(leaveOutNote(true, 0)).not.toMatch(/about/);
  });

  it('summarises what a project holds, and an empty one', () => {
    expect(
      planSummary({
        counts: { sources: 3, collections: 0, databases: 2, groups: 1, texts: 1, zines: 0, images: 4 },
        passages: 1200,
      }),
    ).toBe('3 sources · 2 databases (1,200 passages) · 1 paragraph group · 1 text · 4 images');
    expect(
      planSummary({
        counts: { sources: 0, collections: 0, databases: 0, groups: 0, texts: 0, zines: 0, images: 0 },
        passages: 0,
      }),
    ).toMatch(/empty/);
  });

  const preview = (over: Partial<ArchivePreview> = {}): ArchivePreview => ({
    path: '/x.speculate',
    size_bytes: 1000,
    format_version: 1,
    include_book_files: true,
    project: { name: 'A', description: '', final_name: 'A (2)', renamed: true, already_imported: false },
    counts: {
      source: { add: 2, reuse: 1, rename: 0, missing_file: 0 },
      text: { add: 1, reuse: 0, rename: 1, missing_file: 0 },
      database: { add: 0, reuse: 0, rename: 0, missing_file: 0 },
    },
    items: [],
    tags: { add: [], existing: 0 },
    book_file_bytes: 0,
    passages: 0,
    models: [],
    warnings: [],
    ...over,
  });

  it('lists what will be added, reused and renamed, kind by kind, skipping what is not there', () => {
    const rows = previewRows(preview());
    expect(rows.map((r) => r.label)).toEqual(['Sources', 'Text']);
    expect(rows[0]!.text).toBe('2 new, 1 already in your library');
    expect(rows[1]!.notes[0]).toMatch(/1 name will get a number/);
    const missing = previewRows(
      preview({ counts: { source: { add: 2, reuse: 0, rename: 0, missing_file: 2 } } }),
    );
    expect(missing[0]!.notes[0]).toMatch(/2 book files not in the archive, so they will show as missing/);
  });

  it('says what the theme-words option adds, or why it is not there', () => {
    const ready = { theme_words: true, theme_words_bytes: 44_000_000, theme_words_reason: null };
    expect(themeWordsNote(true, ready)).toMatch(/about 4\d(\.\d)? MB/);
    expect(themeWordsNote(true, ready)).toMatch(/opens at once/);
    expect(themeWordsNote(false, ready)).toMatch(/prepared again.*minutes/);
    const none = { theme_words: false, theme_words_bytes: 0, theme_words_reason: 'No database in this project has a saved theme.' };
    expect(themeWordsNote(false, none)).toBe('No database in this project has a saved theme.');
  });

  it('lists "theme words prepared" in the import preview only when the archive has them', () => {
    expect(previewRows(preview()).map((r) => r.kind)).not.toContain('theme_words');
    const rows = previewRows(preview({ theme_words: 1 }));
    expect(rows.at(-1)).toMatchObject({ kind: 'theme_words', label: 'Theme words', text: 'prepared' });
    expect(previewRows(preview({ theme_words: 2 })).at(-1)!.text).toBe('prepared for 2 databases');
  });

  it('treats the models as a note, never a stop: ready says nothing, the rest says what still works', () => {
    expect(modelNotes([{ model: 'm', databases: ['D'], status: 'ready' }])).toEqual([]);
    const [down] = modelNotes([{ model: 'nomic-embed-text', databases: ['D'], status: 'ollama_down' }]);
    expect(down!.action).toBe('check-ollama');
    expect(down!.text).toMatch(/map, regions, groups and compositions now/);
    const [missing] = modelNotes([{ model: 'nomic-embed-text', databases: ['A', 'B'], status: 'not_installed' }]);
    expect(missing!.action).toBe('install');
    expect(missing!.text).toMatch(/2 databases need that model|2 databases/);
    const [other] = modelNotes([{ model: 'x', databases: ['A'], status: 'not_configured', message: 'No x here.' }]);
    expect(other).toMatchObject({ tone: 'info', action: null, text: 'No x here.' });
  });

  it('writes the toast after an import in one sentence, and says when nothing was added', () => {
    const r: ImportResult = {
      project_id: 'prj_1',
      project_name: 'Harbour',
      already_imported: false,
      created: { sources: 2, texts: 1, databases: 0 },
      reused: { sources: 1 },
      renamed: [{ kind: 'project', from: 'Harbour', to: 'Harbour (2)' }],
      missing_book_files: 2,
      warnings: [],
      models: [],
    };
    const s = importSummary(r);
    expect(s.title).toBe('Imported “Harbour”');
    expect(s.description).toBe(
      'Added 2 sources, 1 text. 1 item you already had were reused. Renamed: “Harbour (2)”. 2 book files to relink in Sources.',
    );
    expect(importSummary({ ...r, already_imported: true }).description).toBe('Nothing was added.');
    expect(projectRoute('prj_a b')).toBe('/projects?focus=prj_a%20b');
  });
});

describe('Jobs panel and toasts for export and import jobs', () => {
  const job = (kind: string, status: Job['status'], result?: unknown): Job =>
    ({
      id: 'ajob_1',
      db_id: '',
      kind,
      status,
      progress: { stage: 'complete', completed: 1, total: 1, subject: 'Harbour' },
      error: null,
      result,
    }) as unknown as Job;
  const view = (j: Job) => ({ job: j, label: jobLabel(j.kind, 'Harbour'), fraction: 1, active: false });

  it('labels them by project name', () => {
    expect(jobLabel('export_project', 'Harbour')).toBe('Exporting “Harbour”');
    expect(jobLabel('import_project', 'Harbour')).toBe('Importing “Harbour”');
  });

  it('a finished import says what it added and offers to open the project', () => {
    const t = finishedToast(
      view(
        job('import_project', 'completed', {
          project_id: 'prj_9',
          project_name: 'Harbour',
          already_imported: false,
          created: { sources: 1 },
          reused: {},
          renamed: [],
          missing_book_files: 0,
          warnings: [],
          models: [],
        }),
      ),
    );
    expect(t?.title).toBe('Imported “Harbour”');
    expect(t?.action?.label).toBe('Open project');
  });

  it('a failed import keeps the engine’s plain words', () => {
    const j = job('import_project', 'failed');
    j.error = { code: 'archive_corrupt', message: 'This project is damaged: a part does not match its checksum.' };
    expect(finishedToast(view(j))).toMatchObject({
      tone: 'danger',
      description: 'This project is damaged: a part does not match its checksum.',
    });
  });

  it('a finished export names the file', () => {
    const t = finishedToast(view(job('export_project', 'completed', { path: 'C:/x/h.speculate', warnings: [] })));
    expect(t?.description).toContain('C:/x/h.speculate');
  });
});

describe('mock engine: project archives', () => {
  const run = async (e: MockEngine, method: string, path: string, body: unknown = null) =>
    e.handle(method, path, body);
  const settle = async (e: MockEngine, id: string) => {
    for (let i = 0; i < 40; i += 1) {
      const r = (await run(e, 'GET', `/v2/jobs/${id}`)).body as { job: { status: string } };
      if (r.job.status !== 'running') return r.job as Record<string, any>;
      await new Promise((ok) => setTimeout(ok, 10));
    }
    throw new Error('the job did not finish');
  };
  const engine = () => new MockEngine({ jobDurationMs: 20 });

  it('previews the invented archive: clashes become “Name (2)”, books the library has are reused', async () => {
    const e = engine();
    const r = await run(e, 'POST', '/v2/project-archives/inspect', { path: MOCK_ARCHIVE_PATH });
    expect(r.status).toBe(200);
    const p = r.body as ArchivePreview;
    expect(p.project).toMatchObject({ name: 'Weather Studies', final_name: 'Weather Studies (2)', renamed: true });
    expect(p.counts['source']).toMatchObject({ add: 2, reuse: 1 });
    expect(p.models[0]).toMatchObject({ model: 'nomic-embed-text', status: 'ready' });
    e.ollamaOk = false;
    const down = (await run(e, 'POST', '/v2/project-archives/inspect', { path: MOCK_ARCHIVE_PATH })).body as ArchivePreview;
    expect(down.models[0]!.status).toBe('ollama_down');
  });

  it('imports as a job, then the project is in the library with its items', async () => {
    const e = engine();
    const before = e.projects.length;
    const r = await run(e, 'POST', '/v2/project-archives/import', { path: MOCK_ARCHIVE_PATH });
    expect(r.status).toBe(202);
    const job = await settle(e, (r.body as any).job.id);
    expect(job.status).toBe('completed');
    expect(job.result.project_name).toBe('Weather Studies (2)');
    expect(e.projects.length).toBe(before + 1);
    const made = e.projects.find((p) => p.id === job.result.project_id)!;
    expect(made.items.map((i) => i.item_kind).sort()).toEqual(['db', 'source', 'source', 'source', 'text']);
  });

  it('an export can be inspected and imported again: already here while the project is, a new project once it is gone', async () => {
    const e = engine();
    const project = e.projects[0]!;
    const path = 'C:/Users/mock/Documents/weather.speculate';
    const plan = (await run(e, 'GET', `/v2/project-archives/export-plan?project_id=${project.id}`)).body as any;
    expect(plan.counts.databases).toBe(1);
    const started = await run(e, 'POST', '/v2/project-archives/export', { project_id: project.id, path, include_book_files: false });
    expect(started.status).toBe(202);
    expect((await settle(e, (started.body as any).job.id)).result.path).toBe(path);
    expect(((await run(e, 'POST', '/v2/project-archives/inspect', { path })).body as ArchivePreview).project.already_imported).toBe(true);
    e.projects.splice(e.projects.indexOf(project), 1);
    const again = (await run(e, 'POST', '/v2/project-archives/inspect', { path })).body as ArchivePreview;
    expect(again.project.already_imported).toBe(false);
    expect(again.include_book_files).toBe(false);
  });

  it('offers the theme words only when a database has a saved theme and a prepared list, and carries them through export and import', async () => {
    const e = engine();
    const project = e.projects[0]!;
    const dbId = project.items.find((i) => i.item_kind === 'db')!.item_id;
    const planOf = async () =>
      (await run(e, 'GET', `/v2/project-archives/export-plan?project_id=${project.id}`)).body as any;
    expect((await planOf()).theme_words).toBe(false);
    expect((await planOf()).theme_words_reason).toMatch(/saved theme/);
    await run(e, 'POST', `/v2/databases/${dbId}/themes`, { name: 'Sea', spec: { phrases: ['sea', 'harbour'] } });
    expect((await planOf()).theme_words_reason).toMatch(/not been prepared/);
    const vocab = await run(e, 'POST', `/v2/databases/${dbId}/theme-vocabulary`);
    await settle(e, (vocab.body as any).job.id);
    await run(e, 'GET', `/v2/databases/${dbId}/theme-vocabulary`);
    const plan = await planOf();
    expect(plan).toMatchObject({ theme_words: true, theme_words_databases: 1, theme_words_reason: null });
    expect(plan.theme_words_bytes).toBeGreaterThan(0);
    const start = async (path: string, include: boolean) => {
      const r = await run(e, 'POST', '/v2/project-archives/export', { project_id: project.id, path, include_theme_words: include });
      return (await settle(e, (r.body as any).job.id)).result;
    };
    const withWords = await start('C:/Users/mock/Documents/with.speculate', true);
    const without = await start('C:/Users/mock/Documents/without.speculate', false);
    expect(withWords.theme_words).toBe(1);
    expect(without.theme_words).toBe(0);
    expect(withWords.size_bytes).toBeGreaterThan(without.size_bytes);
    const pw = (await run(e, 'POST', '/v2/project-archives/inspect', { path: 'C:/Users/mock/Documents/with.speculate' })).body as ArchivePreview;
    expect(pw.theme_words).toBe(1);
    expect(((await run(e, 'POST', '/v2/project-archives/inspect', { path: 'C:/Users/mock/Documents/without.speculate' })).body as ArchivePreview).theme_words).toBe(0);
    e.projects.splice(e.projects.indexOf(project), 1);
    const imported = await run(e, 'POST', '/v2/project-archives/import', { path: 'C:/Users/mock/Documents/with.speculate' });
    const done = await settle(e, (imported.body as any).job.id);
    expect(done.result.theme_words).toBe(1);
    const made = e.projects.find((p) => p.id === done.result.project_id)!;
    const newDb = made.items.find((i) => i.item_kind === 'db')!.item_id;
    expect(((await run(e, 'GET', `/v2/databases/${newDb}/theme-vocabulary`)).body as any).status).toBe('ready');
    expect(((await run(e, 'GET', `/v2/databases/${newDb}/themes`)).body as any).themes).toHaveLength(1);
  });

  it('refuses a newer, damaged or missing archive in plain words, and a bad path or export target', async () => {
    const e = engine();
    const code = async (path: string) =>
      ((await run(e, 'POST', '/v2/project-archives/inspect', { path })).body as any).error?.code;
    expect(await code('C:/x/newer.speculate')).toBe('archive_newer_format');
    expect(await code('C:/x/damaged.speculate')).toBe('archive_corrupt');
    expect(await code('C:/x/none.speculate')).toBe('archive_not_found');
    expect(await code('relative.speculate')).toBe('invalid_path');
    const bad = await run(e, 'POST', '/v2/project-archives/export', { project_id: e.projects[0]!.id, path: 'C:/x/a.zip' });
    expect(bad.status).toBe(400);
  });

  it('a running job can be cancelled', async () => {
    const e = new MockEngine({ jobDurationMs: 60_000 });
    const r = await run(e, 'POST', '/v2/project-archives/import', { path: MOCK_ARCHIVE_PATH });
    const id = (r.body as any).job.id;
    const cancelled = (await run(e, 'DELETE', `/v2/jobs/${id}`)).body as any;
    expect(cancelled.job.status).toBe('cancelled');
  });
});
