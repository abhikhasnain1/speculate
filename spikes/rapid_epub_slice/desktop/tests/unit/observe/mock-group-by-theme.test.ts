// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Api } from '../../../src/api';
import { directMockApi } from '../../contract/helpers';

async function dbIds(api: Api) {
  const r = await api.listDatabases('');
  if (!r.ok) throw new Error('no databases');
  const list = r.data.databases;
  return {
    two: list.find((d) => d.title === 'Weather and Water')!.id,
    one: list.find((d) => d.title === 'Lantern Archive draft')!.id,
  };
}

describe('the mock engine: Group by theme', () => {
  it('lays the same passages out differently, and says which arrangement it is', async () => {
    const { api } = directMockApi();
    const { two } = await dbIds(api);
    const plain = await api.getMap(two, { edges: false });
    const themed = await api.getMap(two, { edges: false, grouping: 'theme' });
    if (!plain.ok || !themed.ok) throw new Error('map failed');
    expect(plain.data.grouping).toBe('source');
    expect(themed.data.grouping).toBe('theme');
    expect(themed.data.points.map((p) => p.chunk_id)).toEqual(
      plain.data.points.map((p) => p.chunk_id),
    );
    expect(themed.data.layout_status).toBe('ready');
    const moved = themed.data.points.some((p, i) => p.x !== plain.data.points[i]!.x);
    expect(moved).toBe(true);
  });

  it('works out the regions for each arrangement, with their own ids and members', async () => {
    const { api } = directMockApi();
    const { two } = await dbIds(api);
    const plain = await api.getRegions(two);
    const themed = await api.getRegions(two, { grouping: 'theme' });
    if (!plain.ok || !themed.ok) throw new Error('regions failed');
    expect(plain.data.grouping).toBe('source');
    expect(themed.data.grouping).toBe('theme');
    expect(themed.data.status).toBe('ready');
    expect(themed.data.point_region.length).toBe(plain.data.point_region.length);
    expect(themed.data.point_region).not.toEqual(plain.data.point_region);
    // a region query names the arrangement its ids belong to
    const fine = themed.data.regions.find((r) => r.level === 'fine')!;
    const run = await api.queryDatabase(two, {
      query: { kind: 'region', level: 'fine', region: fine.id, grouping: 'theme' },
      top_n: 5,
      per_source: false,
    });
    if (!run.ok) throw new Error(JSON.stringify(run));
    expect(run.data.results.length).toBeGreaterThan(0);
    const kw = await api.getKeywords(two, {
      region: { level: 'fine', region: fine.id, grouping: 'theme' },
    });
    expect(kw.ok).toBe(true);
  });

  it('is computed as a job of its own, with the same progress note, when the layout takes time', async () => {
    const { api } = directMockApi({ layoutMs: 400 });
    const { two } = await dbIds(api);
    const first = await api.getMap(two, { edges: false });
    if (!first.ok) throw new Error('map failed');
    expect(first.data.layout_status).toBe('computing');
    const themed = await api.getMap(two, { edges: false, grouping: 'theme' });
    if (!themed.ok) throw new Error('map failed');
    expect(themed.data.layout_status).toBe('computing');
    expect(themed.data.layout_job_id).toBeTruthy();
    expect(themed.data.layout_job_id).not.toBe(first.data.layout_job_id);
    const job = await api.getJob(themed.data.layout_job_id!);
    if (!job.ok) throw new Error('job failed');
    expect(job.data.job.kind).toBe('layout');
    expect((job.data.job.progress as { mode?: string }).mode).toBe('theme');
    await new Promise((r) => setTimeout(r, 450));
    const done = await api.getMap(two, { edges: false, grouping: 'theme' });
    if (!done.ok) throw new Error('map failed');
    expect(done.data.layout_status).toBe('ready');
  });

  it('means nothing with one source: refused with a reason', async () => {
    const { api } = directMockApi();
    const { one } = await dbIds(api);
    const map = await api.getMap(one, { grouping: 'theme' });
    expect(map.ok).toBe(false);
    if (!map.ok) {
      expect(map.error.code).toBe('theme_needs_sources');
      expect(map.error.status).toBe(409);
    }
    const regions = await api.getRegions(one, { grouping: 'theme' });
    expect(regions.ok).toBe(false);
    const fine = await api.getMap(one, { grouping: 'sideways' as never });
    expect(fine.ok).toBe(false);
  });
});
