// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { MockEngine } from '../../../src/mock/engine';
import { nodeMockOptions } from '../../../src/mock/node';

const engine = () => new MockEngine(nodeMockOptions({ jobDurationMs: 300 }));
const call = (e: MockEngine, method: string, path: string, body?: unknown) => {
  const r = e.handle(method, path, body ?? null);
  return { status: r.status, body: r.body as Record<string, any> };
};

describe('mock tag registry', () => {
  it('lists the tags in use with counts per kind', () => {
    const e = engine();
    const { body } = call(e, 'GET', '/v2/tags');
    const sea = body.tags.find((t: { name: string }) => t.name === 'Sea');
    expect(sea.counts.source).toBeGreaterThanOrEqual(2);
    expect(sea.total).toBe(
      Object.values(sea.counts as Record<string, number>).reduce((a, b) => a + b, 0),
    );
  });
  it('recolours, renames and merges ignoring case', () => {
    const e = engine();
    expect(call(e, 'PATCH', '/v2/tags/Sea', { color: '#112233' }).body.tag.color).toBe('#112233');
    const renamed = call(e, 'PATCH', '/v2/tags/Sea', { name: 'Ocean' });
    expect(renamed.body.merged).toBe(false);
    expect(e.sources.some((s) => s.tags.includes('Ocean'))).toBe(true);
    expect(e.sources.some((s) => s.tags.includes('Sea'))).toBe(false);
    const merged = call(e, 'PATCH', '/v2/tags/Ocean', { name: 'weather' });
    expect(merged.body.merged).toBe(true);
    expect(merged.body.tag.name).toBe('Weather');
    const names = call(e, 'GET', '/v2/tags').body.tags.map((t: { name: string }) => t.name);
    expect(names).not.toContain('Ocean');
  });
  it('rejects a bad name and a duplicate create', () => {
    const e = engine();
    expect(call(e, 'POST', '/v2/tags', { name: 'a/b' }).status).toBe(422);
    expect(call(e, 'POST', '/v2/tags', { name: 'sea' }).status).toBe(409);
    expect(call(e, 'POST', '/v2/tags', { name: 'Fresh', color: '#AABBCC' }).status).toBe(201);
  });
  it('delete is undoable: restore brings the tag back onto the same records', () => {
    const e = engine();
    const before = e.sources.filter((s) => s.tags.includes('Garden')).map((s) => s.id);
    const del = call(e, 'DELETE', '/v2/tags/Garden');
    expect(del.body.affected_ids.length).toBeGreaterThan(0);
    expect(e.sources.some((s) => s.tags.includes('Garden'))).toBe(false);
    const back = call(e, 'POST', '/v2/tags/Garden/restore');
    expect(back.status).toBe(200);
    expect(e.sources.filter((s) => s.tags.includes('Garden')).map((s) => s.id)).toEqual(before);
    expect(call(e, 'POST', '/v2/tags/Garden/restore').status).toBe(404);
  });
});

describe('mock trash additions', () => {
  it('purges one item and empties the rest', () => {
    const e = engine();
    const a = e.sources[0]!.id;
    const b = e.sources[1]!.id;
    call(e, 'DELETE', `/v2/sources/${a}`);
    call(e, 'DELETE', `/v2/sources/${b}`);
    expect(call(e, 'GET', '/v2/trash').body.items).toHaveLength(2);
    expect(call(e, 'DELETE', `/v2/trash/source/${a}`).body.purged).toBe(true);
    expect(call(e, 'POST', `/v2/trash/source/${a}/restore`).status).toBe(404);
    const emptied = call(e, 'DELETE', '/v2/trash');
    expect(emptied.body.purged).toHaveLength(1);
    expect(call(e, 'GET', '/v2/trash').body.items).toHaveLength(0);
    expect(call(e, 'DELETE', `/v2/trash/source/${b}`).status).toBe(404);
  });
});

describe('mock variant revert', () => {
  it('returns a variant to the original text in one change', () => {
    const e = engine();
    const text = e.texts[0]!;
    const v = call(e, 'POST', `/v2/texts/${text.id}/variants`, { name: 'Draft' }).body.variant;
    const edited = call(e, 'POST', `/v2/variants/${v.id}/edit`, {
      expected_revision: v.revision,
      char_start: 0,
      char_end: 3,
      replacement: 'XYZ',
    });
    expect(edited.status).toBe(200);
    expect(call(e, 'POST', `/v2/variants/${v.id}/revert`, { expected_revision: 0 }).status).toBe(
      409,
    );
    const rev = call(e, 'POST', `/v2/variants/${v.id}/revert`, {
      expected_revision: edited.body.revision,
    });
    expect(rev.status).toBe(200);
    expect(rev.body.variant.current_text).toBe(text.original_text);
    expect(['revert', 'revert_all']).toContain(rev.body.change.kind);
    expect(
      call(e, 'POST', `/v2/variants/${v.id}/revert`, { expected_revision: rev.body.revision })
        .status,
    ).toBe(422);
  });
});
