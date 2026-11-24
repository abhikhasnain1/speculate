import type { Chunk, RegionContour, RegionItem, RegionLevelName, RegionsOut } from '../api/types';

/**
 * Regions for the mock's synthetic blobs (the stand-in for the engine's density regions): one fine region per blob,
 * one coarse region per pair of neighbouring blobs, circles for outlines and hand-written words for labels. The
 * mock has no embeddings, so none of this is computed from text.
 */
export interface MockRegions {
  payload: Pick<
    RegionsOut,
    'grid' | 'levels' | 'regions' | 'point_region' | 'point_region_coarse' | 'points2d'
  >;
  point_region_ids(level: RegionLevelName): number[];
  /**
   * The mock's Bridges: a few passages planted between two regions (the two largest fine regions, and their coarse
   * regions when those differ), the way the engine finds passages whose neighbours split between two regions. Passage
   * index -> its two regions and their shares of its neighbours. `between` keeps the planted pair only.
   */
  bridges(level: RegionLevelName, between?: [number, number]): Map<number, MockBridge>;
}

export interface MockBridge {
  score: number;
  regions: [number, number];
  shares: [number, number];
}

/** How many passages are planted between the two regions. */
const PLANTED = 6;

const FINE_WORDS = [
  ['harbour', 'lantern', 'water'],
  ['salt', 'window', 'orchard'],
  ['engine', 'harbour', 'quiet'],
  ['rain', 'road', 'marsh'],
  ['lantern', 'pale', 'night'],
  ['orchard', 'rain', 'hour'],
];
const COARSE_WORDS = [
  ['harbour', 'lantern', 'salt'],
  ['engine', 'rain', 'road'],
  ['orchard', 'lantern', 'hour'],
];
const MIN_MEMBERS = 3;
const SEP = ' \u00b7 ';

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / Math.max(v.length, 1);

function circle(cx: number, cy: number, r: number): [number, number][] {
  const out: [number, number][] = [];
  for (let k = 0; k < 28; k++) {
    const a = (k / 28) * Math.PI * 2;
    out.push([+(cx + Math.cos(a) * r).toFixed(3), +(cy + Math.sin(a) * r).toFixed(3)]);
  }
  out.push(out[0]!);
  return out;
}

export function buildMockRegions(
  chunks: Chunk[],
  pts: [number, number, number][],
  blobOf: (c: Chunk) => number,
): MockRegions | null {
  const n = chunks.length;
  const blob = chunks.map(blobOf);
  const groupsOf = (level: RegionLevelName): number[] =>
    blob.map((b) => (level === 'fine' ? b : Math.floor(b / 2)));
  const regions: RegionItem[] = [];
  const contours: Record<RegionLevelName, RegionContour[]> = { coarse: [], fine: [] };
  const point: Record<RegionLevelName, number[]> = {
    coarse: Array(n).fill(-1),
    fine: Array(n).fill(-1),
  };
  let nextId = 0;
  const coarseOfGroup = new Map<number, number>();
  for (const level of ['coarse', 'fine'] as const) {
    const group = groupsOf(level);
    const keys = [...new Set(group)].sort((a, b) => a - b);
    const found = keys
      .map((g) => ({ g, members: group.flatMap((x, i) => (x === g ? [i] : [])) }))
      .filter((x) => x.members.length >= MIN_MEMBERS)
      .sort((a, b) => b.members.length - a.members.length || a.g - b.g);
    for (const { g, members } of found) {
      const id = nextId++;
      const cx = mean(members.map((i) => pts[i]![0]));
      const cy = mean(members.map((i) => pts[i]![1]));
      const cz = mean(members.map((i) => pts[i]![2]));
      const reach = Math.max(...members.map((i) => Math.hypot(pts[i]![0] - cx, pts[i]![1] - cy)));
      const words = (level === 'fine' ? FINE_WORDS[g] : COARSE_WORDS[g]) ?? ['passages'];
      const nearest = members.reduce((a, b) =>
        Math.hypot(pts[b]![0] - cx, pts[b]![1] - cy) < Math.hypot(pts[a]![0] - cx, pts[a]![1] - cy)
          ? b
          : a,
      );
      for (const i of members) point[level][i] = id;
      if (level === 'coarse') coarseOfGroup.set(g, id);
      const radii = level === 'fine' ? [1, 0.7, 0.4] : [1, 0.6];
      radii.forEach((k, d) =>
        contours[level].push({
          region: id,
          density: d,
          closed: true,
          points: circle(cx, cy, (reach + (level === 'fine' ? 0.28 : 0.4)) * k),
        }),
      );
      const bySource = new Map<string, number>();
      for (const i of members)
        bySource.set(chunks[i]!.source_id, (bySource.get(chunks[i]!.source_id) ?? 0) + 1);
      regions.push({
        id,
        level,
        parent: level === 'fine' ? (coarseOfGroup.get(Math.floor(g / 2)) ?? null) : null,
        size: members.length,
        share: +(members.length / n).toFixed(4),
        label: words.join(SEP),
        words: [...words],
        center2: [+cx.toFixed(4), +cy.toFixed(4)],
        center3: [+cx.toFixed(4), +cy.toFixed(4), +cz.toFixed(4)],
        peak: [+cx.toFixed(4), +cy.toFixed(4)],
        example: {
          chunk_id: chunks[nearest]!.id,
          source_id: chunks[nearest]!.source_id,
          text: chunks[nearest]!.text,
          // The mock has no graph: its central passage is the one nearest the middle, with a made-up PageRank.
          pagerank: +(1.8 / Math.max(members.length, 1) / n).toFixed(8),
        },
        sources: [...bySource].map(([source_id, count]) => ({ source_id, title: '', count })),
      });
    }
  }
  if (regions.length === 0) return null;
  const fine = regions.filter((r) => r.level === 'fine');
  const planted = new Map<number, MockBridge>();
  const pair: [RegionItem, RegionItem] | null = fine.length >= 2 ? [fine[0]!, fine[1]!] : null;
  if (pair) {
    // Planted from both sides, so more than one source holds bridges (a region's passages often sit in one source):
    // six from the larger region towards the other, then three from the other towards it.
    [
      [pair[0], pair[1], PLANTED],
      [pair[1], pair[0], PLANTED / 2],
    ].forEach(([own, other, count]) => {
      const members = point.fine.flatMap((id, i) => (id === (own as RegionItem).id ? [i] : []));
      // Every other member: spread over the passages, never the whole region.
      members
        .filter((_, k) => k % 2 === 0)
        .slice(0, count as number)
        .forEach((i, k) => {
          const shareB = +(0.47 - 0.03 * k).toFixed(4);
          planted.set(i, {
            score: shareB,
            regions: [(own as RegionItem).id, (other as RegionItem).id],
            shares: [0.53, shareB],
          });
        });
    });
  }
  const parentOf = (id: number) => regions.find((r) => r.id === id)?.parent ?? -1;
  const bridges = (level: RegionLevelName, between?: [number, number]) => {
    const out = new Map<number, MockBridge>();
    for (const [i, b] of planted) {
      const regionsAt: [number, number] =
        level === 'fine' ? b.regions : [parentOf(b.regions[0]), parentOf(b.regions[1])];
      if (regionsAt[0] < 0 || regionsAt[1] < 0 || regionsAt[0] === regionsAt[1]) continue;
      if (
        between &&
        !(
          (between[0] === regionsAt[0] && between[1] === regionsAt[1]) ||
          (between[0] === regionsAt[1] && between[1] === regionsAt[0])
        )
      )
        continue;
      out.set(i, { ...b, regions: regionsAt });
    }
    return out;
  };
  const points2d: number[] = [];
  for (const p of pts) points2d.push(+p[0].toFixed(3), +p[1].toFixed(3));
  return {
    payload: {
      grid: { size: 256, x0: -4, y0: -4, cell: 8 / 256 },
      levels: (['coarse', 'fine'] as const).map((level) => ({
        level,
        threshold: level === 'coarse' ? 0.08 : 0.14,
        sigma: level === 'coarse' ? 5 : 2,
        contours: contours[level],
      })),
      regions,
      point_region: point.fine,
      point_region_coarse: point.coarse,
      points2d,
    },
    point_region_ids: (level) => point[level],
    bridges,
  };
}
