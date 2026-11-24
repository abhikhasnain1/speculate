// @vitest-environment node
// The mock's theme words, in the engine's shapes (the engine's own behaviour is tested in pytest). Invented but steady
// numbers: the same theme gives the same lists, every word comes from the mock library and is traceable to its passages.
import { describe, expect, it } from 'vitest';
import type {
  ThemeAxisWordsOut,
  ThemeLeaveOneOutOut,
  ThemeVocabularyOut,
  ThemeWordPassagesOut,
  ThemeWordsOut,
} from '../../../src/api/types';
import { directMockApi } from '../../contract/helpers';

const theme = { phrases: ['harbour lantern', 'quiet water', 'salt and rain'] };

async function setup() {
  const { api, engine } = directMockApi();
  const list = (await api.listDatabases()) as unknown as {
    data: { databases: { id: string; title: string }[] };
  };
  const db = list.data.databases.find((d) => d.title === 'Weather and Water')!.id;
  const vocab = async () =>
    ((await api.getThemeVocabulary(db)) as unknown as { data: ThemeVocabularyOut }).data;
  const words = async (body: Record<string, unknown>) =>
    (await api.getThemeWords(db, { theme, ...body } as never)) as unknown as {
      data: ThemeWordsOut;
      error?: { code: string };
      status: number;
    };
  return { api, engine, db, vocab, words };
}

describe('the mock’s theme words', () => {
  it('prepares the word list as a job and says so in the status', async () => {
    const { api, engine, db, vocab } = await setup();
    expect((await vocab()).status).toBe('none');
    const started = (await api.buildThemeVocabulary(db)) as unknown as {
      data: { job: { id: string; kind: string } };
      status: number;
    };
    expect(started.status).toBe(202);
    expect(started.data.job).toMatchObject({ kind: 'theme_vocabulary' });
    expect(started.data.job.id).toMatch(/^tjob_/);
    expect((await vocab()).status).toBe('building');
    expect((await vocab()).job?.progress.total).toBeGreaterThan(5);
    engine.jobDurationMs = 0;
    const done = (
      (await api.getJob(started.data.job.id)) as unknown as { data: { job: { status: string } } }
    ).data.job;
    expect(done.status).toBe('completed');
    const ready = await vocab();
    expect(ready).toMatchObject({ status: 'ready' });
    expect(ready.words).toBeGreaterThan(5);
    expect(ready.bytes).toBeGreaterThan(0);
  });

  it('gives three lists with every word’s uses, passages and percentile, and says what needs the word list', async () => {
    const { api, engine, db, words } = await setup();
    let out = (await words({})).data;
    expect(out.lists.sounds_like).toMatchObject({ available: false });
    expect(out.lists.sounds_like.reason).toMatch(/not been prepared/);
    expect(out.lists.used_where.words.length).toBeGreaterThan(3);
    expect(out.lists.stands_out.words.length).toBeGreaterThan(3);
    engine.jobDurationMs = 0;
    await api.buildThemeVocabulary(db);
    out = (await words({})).data;
    for (const key of ['sounds_like', 'used_where', 'stands_out'] as const) {
      const l = out.lists[key];
      expect(l.available).toBe(true);
      for (const w of l.words) {
        expect(w.uses).toBeGreaterThanOrEqual(w.passages);
        expect(w.passages).toBeGreaterThanOrEqual(1);
        expect(w.percentile).toBeGreaterThanOrEqual(0);
        expect(w.percentile).toBeLessThanOrEqual(100);
      }
    }
    expect(out.lists.stands_out.words[0]).toHaveProperty('rest_uses');
    // steady: the same theme gives the same lists
    const again = (await words({})).data;
    expect(again.lists).toEqual(out.lists);
    // the theme's own words lead
    const lead = out.lists.sounds_like.words.slice(0, 6).map((w) => w.word);
    expect(lead.some((w) => ['harbour', 'lantern', 'water', 'salt', 'rain'].includes(w))).toBe(
      true,
    );
    expect(out.stability?.label).toMatch(/steady|wobbly/);
    expect(out.theme.contrast.label).toBe('plain everyday writing');
  });

  it('flags one phrase as wobbly, leaves one-offs behind a switch, and refuses bad requests', async () => {
    const { db, api, words } = await setup();
    const single = (await api.getThemeWords(db, { theme: { phrases: ['rain'] } })) as unknown as {
      data: ThemeWordsOut;
    };
    expect(single.data.stability).toMatchObject({ label: 'wobbly', agreement: null });
    expect((await words({ limit: 0 })).error?.code).toBe('invalid_request');
    expect((await words({ source_id: 'nope' })).error?.code).toBe('unknown_source');
    const none = (await api.getThemeWords(db, { theme: {} } as never)) as unknown as {
      error?: { code: string };
    };
    expect(none.error?.code).toBe('theme_needs_anchor');
    const noTheme = (await api.getThemeWords(db, {} as never)) as unknown as {
      error?: { code: string };
    };
    expect(noTheme.error?.code).toBe('invalid_request');
  });

  it('scopes to one book with its own list and a weak-match reading', async () => {
    const { engine, api, db, words } = await setup();
    engine.jobDurationMs = 0;
    await api.buildThemeVocabulary(db);
    const lib = (await words({})).data;
    const books = engine.sources.filter((s) => s.status === 'ok').map((s) => s.id);
    const scoped = await Promise.all(
      books.map(async (id) => (await words({ source_id: id })).data),
    );
    const real = scoped.filter((o) => o?.scope.kind === 'book');
    expect(real.length).toBeGreaterThan(0);
    for (const o of real) {
      expect(o.best_in_book?.available).toBe(true);
      expect(o.weak).toMatchObject({ weak: expect.any(Boolean), of: expect.any(Number) });
      expect(o.weak!.rank).toBeGreaterThanOrEqual(1);
    }
    expect(lib.best_in_book).toBeNull();
    expect(lib.weak).toBeNull();
  });

  it('opens a word’s passages, the same word in each book and leave-one-out on a top passage', async () => {
    const { api, engine, db, words } = await setup();
    engine.jobDurationMs = 0;
    const out = (await words({})).data;
    const word = out.lists.used_where.words[0]!.word;
    const ps = (
      (await api.getThemeWordPassages(db, { theme, word, limit: 3 })) as unknown as {
        data: ThemeWordPassagesOut;
      }
    ).data;
    expect(ps.passages.length).toBeLessThanOrEqual(3);
    expect(ps.passages.every((p) => p.text.length > 0)).toBe(true);
    const lifts = ps.passages.map((p) => p.lift);
    expect(lifts).toEqual([...lifts].sort((a, b) => b - a));
    const bad = (await api.getThemeWordPassages(db, { theme, word: 'zebra' })) as unknown as {
      error?: { code: string };
      status: number;
    };
    expect(bad.status).toBe(404);
    const loo = (
      (await api.getThemeLeaveOneOut(db, {
        theme,
        chunk_id: out.top_passages[0]!.chunk_id,
      })) as unknown as { data: ThemeLeaveOneOutOut }
    ).data;
    expect(loo.words.length).toBeGreaterThan(2);
    expect(loo.words.some((w) => w.clear)).toBe(true);
    const drops = loo.words.map((w) => w.drop);
    expect(drops).toEqual([...drops].sort((a, b) => b - a));
    const unknown = (await api.getThemeLeaveOneOut(db, { theme, chunk_id: 'nope' })) as unknown as {
      error?: { code: string };
    };
    expect(unknown.error?.code).toBe('unknown_passage');
  });

  it('places words along an axis once the word list is ready, a few per part of the line', async () => {
    const { api, engine, db } = await setup();
    const missing = (await api.getThemeAxisWords(db, {
      negative: 'garden',
      positive: 'harbour',
    })) as unknown as { error?: { code: string } };
    expect(missing.error?.code).toBe('vocabulary_missing');
    engine.jobDurationMs = 0;
    await api.buildThemeVocabulary(db);
    const out = (
      (await api.getThemeAxisWords(db, {
        negative: 'orchard rain',
        positive: 'harbour lantern',
        bins: 5,
        per_bin: 2,
      })) as unknown as { data: ThemeAxisWordsOut }
    ).data;
    expect(out.lo).toBeLessThan(out.hi);
    expect(out.words.length).toBeGreaterThan(0);
    expect(out.words.length).toBeLessThanOrEqual(10);
    const values = out.words.map((w) => w.value);
    expect(values).toEqual([...values].sort((a, b) => a - b));
  });

  it('keeps saved themes per database: create, list, rename, refuse a repeated name, delete', async () => {
    const { api, db } = await setup();
    const made = (await api.createTheme(db, { name: 'Harbour', spec: theme })) as unknown as {
      data: { theme: { id: string; spec: { contrast: { mode: string } } } };
      status: number;
    };
    expect(made.status).toBe(201);
    expect(made.data.theme.spec.contrast.mode).toBe('default');
    const dupe = (await api.createTheme(db, { name: 'harbour', spec: theme })) as unknown as {
      error?: { code: string };
    };
    expect(dupe.error?.code).toBe('theme_name_taken');
    const listed = ((await api.listThemes(db)) as unknown as { data: { themes: { id: string }[] } })
      .data.themes;
    expect(listed.map((t) => t.id)).toContain(made.data.theme.id);
    const patched = (
      (await api.patchTheme(made.data.theme.id, { name: 'Salt' })) as unknown as {
        data: { theme: { name: string } };
      }
    ).data.theme;
    expect(patched.name).toBe('Salt');
    const viaId = (await api.getThemeWords(db, { theme_id: made.data.theme.id })) as unknown as {
      data: ThemeWordsOut;
    };
    expect(viaId.data.theme_id).toBe(made.data.theme.id);
    const gone = (await api.deleteTheme(made.data.theme.id)) as unknown as {
      data: { deleted: boolean };
    };
    expect(gone.data.deleted).toBe(true);
    expect(
      ((await api.deleteTheme(made.data.theme.id)) as unknown as { status: number }).status,
    ).toBe(404);
  });
});
