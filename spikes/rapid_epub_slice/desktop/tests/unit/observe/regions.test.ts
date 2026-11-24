// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { QuerySpec, RegionsOut } from '../../../src/api/types';
import {
  FINE_ZOOM,
  LABEL_H,
  levelForZoom,
  membersOf,
  placeRegionLabels,
  prepareRegions,
  regionAt,
  regionCentres3D,
  regionColour,
  regionPointColours,
  regionSpec,
  selectedRegion,
} from '../../../src/features/observe/lib/regions';
import { sourceColour } from '../../../src/features/observe/lib/palette';
import { display, kindLabel, validate } from '../../../src/features/observe/lib/query';
import { directMockApi } from '../../contract/helpers';

async function mockRegions(): Promise<{
  api: ReturnType<typeof directMockApi>['api'];
  dbId: string;
  data: RegionsOut;
}> {
  const { api } = directMockApi();
  const list = (await api.listDatabases()) as unknown as {
    data: { databases: { id: string; title: string }[] };
  };
  const dbId = list.data.databases.find((d) => d.title === 'Weather and Water')!.id;
  const res = (await api.getRegions(dbId)) as unknown as { data: RegionsOut };
  return { api, dbId, data: res.data };
}

describe('the mock serves regions in the engine shape', () => {
  it('ready: both levels, outlines, labels and one entry per passage', async () => {
    const { data } = await mockRegions();
    expect(data.status).toBe('ready');
    expect(data.levels.map((l) => l.level)).toEqual(['coarse', 'fine']);
    expect(data.points2d).toHaveLength(2 * data.chunk_count);
    expect(data.point_region).toHaveLength(data.chunk_count);
    expect(data.point_region_coarse).toHaveLength(data.chunk_count);
    const ids = data.regions.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of data.regions) {
      expect(r.label.split(' \u00b7 ').length).toBeGreaterThanOrEqual(2);
      expect(r.size).toBeGreaterThanOrEqual(3);
    }
    for (const lv of data.levels)
      for (const c of lv.contours) {
        expect(ids).toContain(c.region);
        expect(c.closed).toBe(true);
        expect(c.points[0]).toEqual(c.points[c.points.length - 1]);
      }
  });

  it('a region query returns that region, most central first, and its display names it', async () => {
    const { api, dbId, data } = await mockRegions();
    const r = data.regions.find((x) => x.level === 'coarse')!;
    const res = (await api.queryDatabase(dbId, {
      query: regionSpec(r),
      top_n: 100,
      per_source: false,
    })) as unknown as {
      data: { display: string; results: { chunk_id: string }[] };
    };
    const members = data.point_region_coarse.filter((v) => v === r.id).length;
    expect(res.data.results).toHaveLength(members);
    expect(res.data.display).toBe(`region: ${r.label}`);
    const bad = (await api.queryDatabase(dbId, {
      query: { kind: 'region', level: 'fine', region: 999 },
      top_n: 10,
      per_source: false,
    })) as unknown as { error?: { code: string } };
    expect(bad.error?.code).toBe('unknown_region');
  });
});

describe('filters apply to a region query', () => {
  it('only_sources and must_contain narrow the region before the best N, as in the engine', async () => {
    const { api, dbId, data } = await mockRegions();
    const r = data.regions.find((x) => x.level === 'coarse')!;
    type Run = { data: { results: { source_id: string; text: string }[]; filters?: unknown } };
    const run = async (extra: Record<string, unknown>) =>
      (await api.queryDatabase(dbId, {
        query: regionSpec(r),
        top_n: 100,
        per_source: false,
        ...extra,
      } as never)) as unknown as Run;
    const all = (await run({})).data.results;
    const sources = [...new Set(all.map((x) => x.source_id))];
    expect(sources.length).toBeGreaterThanOrEqual(2);
    const one = (await run({ only_sources: [sources[0]] })).data;
    expect(one.results).toHaveLength(all.filter((x) => x.source_id === sources[0]).length);
    expect(one.results.every((x) => x.source_id === sources[0])).toBe(true);
    expect(one.filters).toBeTruthy();
    expect((await run({ only_sources: [] })).data.results).toHaveLength(0);
  });
});

describe('prepared regions', () => {
  it('normalises the layout and the outlines into one space', async () => {
    const { data } = await mockRegions();
    const view = prepareRegions(data)!;
    expect(view.n).toBe(data.chunk_count);
    expect(Math.max(...view.pos.map(Math.abs))).toBeLessThanOrEqual(1 + 1e-6);
    expect(view.outlines.coarse.length).toBeGreaterThan(0);
    // the centre of a region (layout coordinates) lands inside its own outline
    for (const r of data.regions.filter((x) => x.level === 'fine')) {
      const x = (r.center2[0] - view.cx) / view.half,
        y = (r.center2[1] - view.cy) / view.half;
      expect(regionAt(view, 'fine', x, y)).toBe(r.id);
    }
    expect(regionAt(view, 'fine', 5, 5)).toBe(-1);
  });

  it('is empty until the regions are ready', () => {
    const base = {
      db_id: 'x',
      chunk_count: 0,
      levels: [],
      regions: [],
      point_region: [],
      point_region_coarse: [],
      points2d: [],
    };
    for (const status of ['computing', 'failed', 'unavailable'] as const)
      expect(prepareRegions({ ...base, status })).toBeNull();
    expect(prepareRegions(undefined)).toBeNull();
  });

  it('region selection gives its passages and a spec the engine understands', async () => {
    const { data } = await mockRegions();
    const view = prepareRegions(data)!;
    const r = data.regions.find((x) => x.level === 'fine')!;
    const members = membersOf(view, r);
    expect(members).toHaveLength(r.size);
    expect(members.every((i) => data.point_region[i] === r.id)).toBe(true);
    const spec = regionSpec(r);
    expect(spec).toEqual({ kind: 'region', level: 'fine', region: r.id, label: r.label });
    expect(selectedRegion(spec, view)?.id).toBe(r.id);
    expect(selectedRegion({ kind: 'text', text: 'x' }, view)).toBeNull();
    expect(
      selectedRegion(
        { ...(spec as Extract<QuerySpec, { kind: 'region' }>), level: 'coarse' },
        view,
      ),
    ).toBeNull();
    expect(validate(spec)).toBe('');
    expect(validate({ kind: 'region', level: 'fine', region: -1 })).not.toBe('');
    expect(display(spec)).toBe(`region: ${r.label}`);
    expect(display({ kind: 'region', level: 'fine', region: 4 })).toBe('region 4');
    expect(kindLabel('region')).toBe('Region');
  });

  it('colours by region in order of size, grey outside every region', async () => {
    const { data } = await mockRegions();
    const view = prepareRegions(data)!;
    const coarse = data.regions.filter((r) => r.level === 'coarse').sort((a, b) => b.size - a.size);
    expect(regionColour(view, coarse[0]!.id, '#999999')).toBe(sourceColour(0));
    expect(regionColour(view, coarse[1]!.id, '#999999')).toBe(sourceColour(1));
    expect(regionColour(view, -1, '#999999')).toBe('#999999');
    expect(regionColour(null, 0, '#999999')).toBe('#999999');
  });

  it('gives the views one colour per passage, from the coarse region it sits in', async () => {
    const { data } = await mockRegions();
    const view = prepareRegions(data)!;
    const colours = regionPointColours(view, '#999999');
    for (let i = 0; i < view.n; i++)
      expect(colours(i)).toBe(regionColour(view, view.pointCoarse[i]!, '#999999'));
    expect(colours(view.n + 5)).toBe('#999999');
  });
});

describe('level switching', () => {
  it('shows coarse regions zoomed out and fine regions zoomed in', () => {
    expect(levelForZoom(1)).toBe('coarse');
    expect(levelForZoom(FINE_ZOOM - 0.01)).toBe('coarse');
    expect(levelForZoom(FINE_ZOOM)).toBe('fine');
    expect(levelForZoom(40)).toBe('fine');
    expect(levelForZoom(2, 1.5)).toBe('fine');
  });
});

describe('label placement', () => {
  const item = (
    id: number,
    x: number,
    y: number,
    size: number,
    text = 'machines \u00b7 bodies \u00b7 repair',
  ) => ({
    id,
    x,
    y,
    size,
    text,
  });

  it('keeps the larger region when two labels would overlap, and places both when they do not', () => {
    const out = placeRegionLabels(
      [item(1, 300, 200, 50), item(2, 320, 205, 400), item(3, 300, 400, 10)],
      800,
      600,
    );
    expect(out.map((l) => l.id)).toEqual([2, 3]);
    for (const a of out)
      for (const b of out)
        if (a !== b)
          expect(
            a.box.x < b.box.x + b.box.w &&
              b.box.x < a.box.x + a.box.w &&
              a.box.y < b.box.y + b.box.h &&
              b.box.y < a.box.y + a.box.h,
          ).toBe(false);
  });

  it('centres a label on its region, nudges it inside the view, drops far-away ones', () => {
    const [centred] = placeRegionLabels([item(1, 400, 300, 5, 'sea')], 800, 600);
    expect(centred!.box.x + centred!.box.w / 2).toBeCloseTo(400, 5);
    expect(centred!.box.h).toBe(LABEL_H);
    const [edge] = placeRegionLabels([item(1, 2, 300, 5)], 800, 600);
    expect(edge!.box.x).toBeGreaterThanOrEqual(4);
    expect(placeRegionLabels([item(1, -500, 300, 5), item(2, 300, 5000, 5)], 800, 600)).toEqual([]);
  });

  it('avoids blocked rectangles (result markers)', () => {
    const out = placeRegionLabels([item(1, 400, 300, 5, 'sea')], 800, 600, [
      { x: 380, y: 280, w: 40, h: 40 },
    ]);
    expect(out).toEqual([]);
  });

  it('is deterministic for equal sizes (by id)', () => {
    const a = placeRegionLabels([item(2, 300, 200, 9), item(1, 310, 200, 9)], 800, 600);
    const b = placeRegionLabels([item(1, 310, 200, 9), item(2, 300, 200, 9)], 800, 600);
    expect(a.map((l) => l.id)).toEqual(b.map((l) => l.id));
    expect(a.map((l) => l.id)).toEqual([1]);
  });
});

describe('3D label centres', () => {
  it('are the mean of the members in the layout on screen, skipping passages without a region', () => {
    const pos = [0, 0, 0, 2, 0, 0, 10, 10, 10, 4, 4, 4];
    const c = regionCentres3D(pos, [0, 0, -1, 1]);
    expect(c.get(0)).toEqual([1, 0, 0]);
    expect(c.get(1)).toEqual([4, 4, 4]);
    expect(c.has(-1)).toBe(false);
  });
});
