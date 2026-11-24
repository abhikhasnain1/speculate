// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { directMockApi } from '../contract/helpers';
import { MockEngine } from '../../src/mock/engine';
import {
  unwrap,
  RevisionConflictError,
  isRevisionConflict,
  toApiError,
} from '../../src/api/client';

describe('mock seed data (same ids and titles as mock_speculate_api.gd)', () => {
  it('seeds eight sources, two collections, three databases, two projects, three texts and three zines', async () => {
    const { api } = directMockApi();
    const sources = unwrap(await api.listSources()).sources;
    expect(sources.map((s) => s.id)).toEqual(
      Array.from({ length: 8 }, (_, i) => `src_mock000${i + 1}`),
    );
    expect(sources[0]).toMatchObject({ title: 'The Lantern Archive', format: 'txt', status: 'ok' });
    expect(sources[4]).toMatchObject({ title: 'Harbour Hymns', status: 'missing' });
    expect(sources[5]).toMatchObject({ title: 'The Quiet Engines', status: 'changed' });
    expect(
      unwrap(await api.listCollections()).collections.map((c) => [c.id, c.name, c.member_count]),
    ).toEqual([
      ['col_mock0009', 'Weather and Water', 3],
      ['col_mock0010', 'Orchard Papers', 2],
    ]);
    const dbs = unwrap(await api.listDatabases()).databases;
    // pinned first, then by sort_order
    expect(dbs.map((d) => d.title)).toEqual([
      'Orchard Letters and Almanac',
      'Weather and Water',
      'Lantern Archive draft',
    ]);
    expect(dbs.find((d) => d.id === 'edb_mock0011')).toMatchObject({
      kind: 'collection',
      out_of_date: true,
      pending_members: 1,
      collection_name: 'Weather and Water',
    });
    expect(unwrap(await api.listProjects()).projects.map((p) => p.name)).toEqual([
      'Weather Studies',
      'Orchard Zine',
    ]);
    expect(
      unwrap(await api.listTexts()).texts.map((t) => [t.id, t.title, t.variant_count]),
    ).toEqual([
      ['txt_mock0018', 'Salt on the Windowsill', 2],
      ['txt_mock0021', 'Notes toward a Tide Table', 0],
      ['txt_mock0022', 'Small Hours', 0],
    ]);
    expect(unwrap(await api.listZines()).zines.map((z) => z.title)).toEqual([
      'Orchard Letters',
      'Tide Notebook',
      'Weather Folio',
    ]);
    expect(unwrap(await api.listGroups()).groups[0]).toMatchObject({
      id: 'grp_mock_rain',
      name: 'Rain paragraphs',
    });
  });

  it('lists models as unavailable when Ollama is down and refuses to build a database', async () => {
    const { api, engine } = directMockApi();
    engine.ollamaOk = false;
    const models = unwrap(await api.listModels());
    expect(models.healthy).toBe(false);
    expect(models.models.every((m) => !m.available && m.digest === null)).toBe(true);
    const r = await api.createDatabase({
      title: 't',
      model: 'nomic-embed-text',
      chunking: { mode: 'paragraph' },
      source_ids: ['src_mock0001'],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: 'ollama_unavailable', status: 503 });
  });
});

describe('jobs', () => {
  it('progresses with the clock and then completes the database', async () => {
    let now = Date.UTC(2026, 0, 1);
    const engine = new MockEngine({ jobDurationMs: 1000, now: () => now });
    const { api } = directMockApi({ jobDurationMs: 1000, now: () => now });
    void engine;
    const created = unwrap(
      await api.createDatabase({
        title: 'New',
        model: 'nomic-embed-text',
        chunking: { mode: 'paragraph' },
        source_ids: ['src_mock0001', 'src_mock0002'],
      }),
    );
    expect(created.job.status).toBe('queued');
    now += 500;
    let job = unwrap(await api.getJob(created.job.id)).job;
    expect(job.status).toBe('running');
    expect(job.progress).toMatchObject({ completed: 1, total: 2 });
    expect(job.progress.stage).toBe(
      'embedding The Lantern Archive'.replace('The Lantern Archive', 'Salt Atlas'),
    );
    now += 600;
    job = unwrap(await api.getJob(created.job.id)).job;
    expect(job).toMatchObject({
      status: 'completed',
      progress: { stage: 'complete', completed: 2, total: 2 },
    });
    const db = unwrap(await api.getDatabase(created.database.id)).database;
    expect(db.chunk_count).toBe(80);
    expect(db.member_count).toBe(2);
  });

  it('a second job on a busy database is refused with database_busy', async () => {
    const { api } = directMockApi({ jobDurationMs: 60_000 });
    const first = unwrap(await api.addToDatabase('edb_mock0013', ['src_mock0002']));
    const second = await api.addToDatabase('edb_mock0013', ['src_mock0003']);
    expect(second.ok).toBe(false);
    if (!second.ok)
      expect(second.error).toMatchObject({
        code: 'database_busy',
        status: 409,
        details: { job_id: first.job.id },
      });
  });
});

describe('compose rules', () => {
  it('binds a variant to a group on its first swap and refuses another group', async () => {
    const { api } = directMockApi();
    const v = unwrap(await api.createVariant('txt_mock0021', { name: 'Fresh' })).variant;
    expect(v.group_id).toBeNull();
    const tokens = unwrap(await api.tagVariant(v.id)).tokens;
    const noun = tokens.find((t) => t.pos === 'NOUN')!;
    const first = unwrap(
      await api.cycleVariant(v.id, {
        expected_revision: 0,
        char_start: noun.char_start,
        char_end: noun.char_end,
        group_id: 'grp_mock_rain',
        direction: 'next',
      }),
    );
    expect(first.variant.group_id).toBe('grp_mock_rain');
    expect(first.variant.group_name).toBe('Rain paragraphs');
    expect(first.change.kind).toBe('swap');
    const created = unwrap(
      await api.createGroup({
        name: 'Other',
        db_id: 'edb_mock0011',
        query: { kind: 'text', text: 'engine' },
        top_n: 4,
      }),
    ).group;
    const other = await api.cycleVariant(v.id, {
      expected_revision: 1,
      char_start: noun.char_start,
      char_end: noun.char_end,
      group_id: created.id,
      direction: 'next',
    });
    expect(other.ok).toBe(false);
    if (!other.ok)
      expect(other.error).toMatchObject({
        code: 'variant_bound_to_other_group',
        status: 409,
        details: { bound_group_id: 'grp_mock_rain' },
      });
  });

  it('cycles deterministically through the candidates, then reverts to the original word', async () => {
    const run = async () => {
      const { api } = directMockApi();
      const v = unwrap(await api.createVariant('txt_mock0018', {})).variant;
      const noun = unwrap(await api.tagVariant(v.id)).tokens.find((t) => t.pos === 'NOUN')!;
      const forms: string[] = [];
      let revision = 0;
      for (let i = 0; i < 12; i++) {
        const cur = unwrap(await api.getVariant(v.id)).variant;
        const word =
          noun.char_start === 0
            ? cur.current_text.slice(noun.char_start)
            : cur.current_text.slice(noun.char_start);
        void word;
        const r = unwrap(
          await api.cycleVariant(v.id, {
            expected_revision: revision,
            char_start: noun.char_start,
            char_end:
              noun.char_start +
              (forms.length === 0 ? noun.text.length : forms[forms.length - 1]!.length),
            group_id: 'grp_mock_rain',
            direction: 'next',
          }),
        );
        revision = r.revision;
        forms.push(r.candidate.form);
        if (r.change.kind === 'revert') break;
      }
      return { forms, original: noun.text };
    };
    const a = await run();
    const b = await run();
    expect(a).toEqual(b); // deterministic offset
    expect(a.forms.at(-1)).toBe(a.original); // wraps back to the original on revert
    expect(new Set(a.forms.slice(0, -1)).size).toBe(a.forms.length - 1);
  });

  it('edits with stale revisions raise a typed RevisionConflictError', async () => {
    const { api } = directMockApi();
    const v = unwrap(await api.createVariant('txt_mock0022', {})).variant;
    unwrap(
      await api.editVariant(v.id, {
        expected_revision: 0,
        char_start: 0,
        char_end: 3,
        replacement: 'A',
      }),
    );
    const stale = await api.editVariant(v.id, {
      expected_revision: 0,
      char_start: 0,
      char_end: 1,
      replacement: 'B',
    });
    expect(stale.ok).toBe(false);
    if (stale.ok) return;
    const error = toApiError(stale.error);
    expect(error).toBeInstanceOf(RevisionConflictError);
    expect(isRevisionConflict(error)).toBe(true);
    expect((error as RevisionConflictError).currentRevision).toBe(1);
    expect(error).toMatchObject({
      code: 'stale_revision',
      status: 409,
      details: { current_revision: 1 },
    });
    expect(() => unwrap(stale)).toThrow(RevisionConflictError);
  });

  it('keeps undo order and drops the mark of an undone swap', async () => {
    const { api } = directMockApi();
    const v = unwrap(await api.createVariant('txt_mock0018', {})).variant;
    const noun = unwrap(await api.tagVariant(v.id)).tokens.find((t) => t.pos === 'NOUN')!;
    const swapped = unwrap(
      await api.cycleVariant(v.id, {
        expected_revision: 0,
        char_start: noun.char_start,
        char_end: noun.char_end,
        group_id: 'grp_mock_rain',
        direction: 'next',
      }),
    );
    expect(swapped.variant.marks).toHaveLength(1);
    const undone = unwrap(await api.undoVariant(v.id));
    expect(undone.variant.marks).toHaveLength(0);
    expect(undone.variant.current_text).toBe(
      unwrap(await api.getText('txt_mock0018')).text.original_text,
    );
    const nothing = await api.undoVariant(v.id);
    expect(nothing.ok).toBe(false);
    if (!nothing.ok) expect(nothing.error.code).toBe('nothing_to_undo');
  });
});

describe('trash', () => {
  it('moves deleted entities to the trash newest first and restores them (including variants)', async () => {
    const { api } = directMockApi();
    unwrap(await api.deleteSource('src_mock0001'));
    const variants = unwrap(await api.getText('txt_mock0018')).text.variants;
    unwrap(await api.deleteVariant(variants[0]!.id));
    const items = unwrap(await api.listTrash()).items;
    expect(items.map((i) => [i.kind, i.id])).toEqual([
      ['variant', variants[0]!.id],
      ['source', 'src_mock0001'],
    ]);
    unwrap(await api.restoreTrash('variant', variants[0]!.id));
    expect(unwrap(await api.getText('txt_mock0018')).text.variants).toHaveLength(2);
    const unknown = await api.restoreTrash('banana' as never, 'x');
    expect(unknown.ok).toBe(false);
    if (!unknown.ok)
      expect(unknown.error).toMatchObject({ code: 'invalid_trash_kind', status: 404 });
  });
});
