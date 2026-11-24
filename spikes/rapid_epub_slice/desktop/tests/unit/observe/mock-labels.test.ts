// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { directMockApi } from '../../contract/helpers';

async function setup() {
  const { api } = directMockApi();
  const dbs = await api.listDatabases('');
  if (!dbs.ok) throw new Error('no databases');
  const db = dbs.data.databases.find((d) => d.title === 'Weather and Water')!;
  const map = await api.getMap(db.id, { edges: false });
  if (!map.ok) throw new Error('no map');
  return { api, dbId: db.id, points: map.data.points };
}
const need = <T extends { ok: boolean }>(r: T) => {
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r as Extract<T, { ok: true }>;
};
async function code(p: Promise<{ ok: boolean; error?: { code: string } }>) {
  const r = await p;
  return r.ok ? 'ok' : r.error?.code;
}

describe('the mock engine: saved labels', () => {
  it('saves a label, scores every passage as a percentile and lists the top and bottom ten', async () => {
    const { api, dbId, points } = await setup();
    const like = points.slice(0, 3).map((p) => p.chunk_id);
    const made = need(await api.createLabel(dbId, { name: 'Wet', like })).data.label;
    expect(made.like_count).toBe(3);
    expect(made.unlike_count).toBe(0);
    expect(made.like).toEqual(like);
    const s = need(await api.labelScores(made.id)).data;
    expect(s.percentile).toHaveLength(points.length);
    expect(Math.min(...(s.percentile as number[]))).toBe(0);
    expect(Math.max(...(s.percentile as number[]))).toBe(100);
    expect(s.top).toHaveLength(10);
    expect(s.bottom).toHaveLength(10);
    expect(s.top[0]!.percentile).toBeGreaterThanOrEqual(s.top[9]!.percentile);
    expect(s.bottom[0]!.percentile).toBeLessThanOrEqual(s.bottom[9]!.percentile);
    expect(s.top.some((t) => like.includes(t.chunk_id))).toBe(false);
    expect(s.top[0]!.text).not.toBe('');
    expect(s.confidence.level).toBe('few');
    expect(s.confidence.notes.join(' ')).toContain('not these');
    expect(s.counts).toMatchObject({ like: 3, unlike: 0 });
    const listed = need(await api.listLabels(dbId)).data.labels;
    expect(listed.map((l) => l.name)).toEqual(['Wet']);
  });

  it('moves the scores when counter-examples are added, and says so in its notes', async () => {
    const { api, dbId, points } = await setup();
    const like = points.slice(0, 2).map((p) => p.chunk_id);
    const label = need(await api.createLabel(dbId, { name: 'A', like })).data.label;
    const before = need(await api.labelScores(label.id)).data;
    const unlike = points.slice(5, 9).map((p) => p.chunk_id);
    const after = need(await api.patchLabel(label.id, { unlike })).data.label;
    expect(after.unlike_count).toBe(4);
    const next = need(await api.labelScores(label.id)).data;
    expect(next.percentile).not.toEqual(before.percentile);
    expect(next.confidence.notes.join(' ')).not.toContain('not these');
  });

  it('seeds a label from a book tag, with the other books as counter-examples', async () => {
    const { api, dbId, points } = await setup();
    const facets = need(await api.getFacets(dbId)).data;
    const field = facets.fields.find((f) => f.key === 'tags' || f.key === 'authors')!;
    const value = field.values.find((v) => v.role === 'value')!;
    const made = need(
      await api.createLabel(dbId, {
        name: 'Seeded',
        seed: { field: field.key, value: value.value },
      }),
    ).data.label;
    expect(made.seed).toMatchObject({ value: value.value, others_as_counter: true });
    const s = need(await api.labelScores(made.id)).data;
    expect(s.confidence.level).toBe('book');
    expect(s.confidence.notes[0]).toContain('describes the book');
    expect(s.counts.seed_like_passages).toBeGreaterThan(0);
    expect(s.percentile).toHaveLength(points.length);
    expect(
      await code(
        api.createLabel(dbId, { name: 'Bad', seed: { field: 'tags', value: 'no such tag' } }),
      ),
    ).toBe('invalid_seed');
  });

  it('refuses what the engine refuses', async () => {
    const { api, dbId, points } = await setup();
    const id = points[0]!.chunk_id;
    expect(await code(api.createLabel(dbId, { name: '', like: [id] }))).toBe('invalid_request');
    expect(await code(api.createLabel(dbId, { name: 'x' }))).toBe('no_examples');
    expect(await code(api.createLabel(dbId, { name: 'x', like: ['chk_nope'] }))).toBe(
      'unknown_passage',
    );
    expect(await code(api.createLabel('edb_nope', { name: 'x', like: [id] }))).toBe(
      'database_not_found',
    );
    const a = need(await api.createLabel(dbId, { name: 'Same', like: [id] })).data.label;
    expect(await code(api.createLabel(dbId, { name: 'same', like: [id] }))).toBe(
      'label_name_taken',
    );
    expect(await code(api.patchLabel(a.id, { like: [] }))).toBe('no_examples');
    expect(await code(api.labelScores('lbl_nope'))).toBe('label_not_found');
  });

  it('renames, moves a passage between sides and deletes', async () => {
    const { api, dbId, points } = await setup();
    const [a, b] = [points[0]!.chunk_id, points[1]!.chunk_id];
    const label = need(await api.createLabel(dbId, { name: 'One', like: [a, b] })).data.label;
    const moved = need(await api.patchLabel(label.id, { unlike: [b], name: 'Two' })).data.label;
    expect(moved.name).toBe('Two');
    expect(moved.like).toEqual([a]);
    expect(moved.unlike).toEqual([b]);
    expect(need(await api.deleteLabel(label.id)).data).toMatchObject({
      kind: 'label',
      deleted: true,
    });
    expect(await code(api.getLabel(label.id))).toBe('label_not_found');
  });
});
