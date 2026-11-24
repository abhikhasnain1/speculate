import type { MapOut } from '../../../api/types';

/**
 * One database's /v2/databases/{id}/map, normalised for drawing (port of sp_map_data.gd): positions centred and
 * scaled into [-1,1], a lane per source (first appearance) and a 0..1 position within each source (seq / max seq).
 * The layout coordinates come from the engine unchanged apart from that normalisation.
 */
export interface MapData {
  dbId: string;
  model: string;
  k: number;
  ids: string[];
  /** x,y,z per point, flat. */
  pos: Float32Array;
  /** The same positions in double precision, when known: the 3D camera works from these so deep zoom stays exact. */
  pos64?: Float64Array;
  sourceIdx: Int32Array;
  seq: Int32Array;
  position: Float32Array;
  /** Which arrangement the positions are: "umap" (similar together) or "pca" (broad spread). */
  layout: 'umap' | 'pca';
  /** Source ids in lane order. */
  sources: string[];
  laneCounts: number[];
  /** Flat pairs of point indices. */
  edges: Uint32Array;
  indexOf: Map<string, number>;
}

export function normaliseMap(data: MapOut): MapData {
  const pts = data.points ?? [];
  const n = pts.length;
  const m: MapData = {
    dbId: data.db_id ?? '',
    model: data.model ?? '',
    k: data.k ?? 0,
    layout: data.layout === 'umap' ? 'umap' : 'pca',
    ids: new Array<string>(n),
    pos: new Float32Array(n * 3),
    pos64: new Float64Array(n * 3),
    sourceIdx: new Int32Array(n),
    seq: new Int32Array(n),
    position: new Float32Array(n),
    sources: [],
    laneCounts: [],
    edges: new Uint32Array(0),
    indexOf: new Map(),
  };
  const laneOf = new Map<string, number>();
  const maxSeq: number[] = [];
  let lox = Infinity,
    loy = Infinity,
    loz = Infinity,
    hix = -Infinity,
    hiy = -Infinity,
    hiz = -Infinity;
  for (let i = 0; i < n; i++) {
    const p = pts[i]!;
    const x = Number(p.x ?? 0),
      y = Number(p.y ?? 0),
      z = Number(p.z ?? 0);
    m.pos64![i * 3] = x;
    m.pos64![i * 3 + 1] = y;
    m.pos64![i * 3 + 2] = z;
    lox = Math.min(lox, x);
    loy = Math.min(loy, y);
    loz = Math.min(loz, z);
    hix = Math.max(hix, x);
    hiy = Math.max(hiy, y);
    hiz = Math.max(hiz, z);
    m.ids[i] = p.chunk_id;
    m.indexOf.set(p.chunk_id, i);
    let lane = laneOf.get(p.source_id);
    if (lane === undefined) {
      lane = m.sources.length;
      laneOf.set(p.source_id, lane);
      m.sources.push(p.source_id);
      m.laneCounts.push(0);
      maxSeq.push(0);
    }
    m.sourceIdx[i] = lane;
    m.laneCounts[lane]! += 1;
    const s = Math.trunc(Number(p.seq ?? 0));
    m.seq[i] = s;
    if (s > maxSeq[lane]!) maxSeq[lane] = s;
  }
  if (n > 0) {
    const cx = (lox + hix) / 2,
      cy = (loy + hiy) / 2,
      cz = (loz + hiz) / 2;
    const half = Math.max(hix - lox, hiy - loy, hiz - loz, 0.000001) / 2;
    for (let i = 0; i < n; i++) {
      m.pos64![i * 3] = (m.pos64![i * 3]! - cx) / half;
      m.pos64![i * 3 + 1] = (m.pos64![i * 3 + 1]! - cy) / half;
      m.pos64![i * 3 + 2] = (m.pos64![i * 3 + 2]! - cz) / half;
      const mx = maxSeq[m.sourceIdx[i]!]!;
      m.position[i] = mx > 0 ? m.seq[i]! / mx : 0.5;
    }
  }
  m.pos.set(m.pos64!);
  const raw = data.edges ?? [];
  const edges: number[] = [];
  for (const e of raw) {
    const a = Math.trunc(Number(e[0])),
      b = Math.trunc(Number(e[1]));
    if (a >= 0 && b >= 0 && a < n && b < n) edges.push(a, b);
  }
  m.edges = Uint32Array.from(edges);
  return m;
}

export function indexOfChunk(m: MapData, id: string): number {
  return m.indexOf.get(id) ?? -1;
}

/** Indices of points joined to `i` by a kNN edge. */
export function neighbours(m: MapData, i: number): number[] {
  const out: number[] = [];
  for (let j = 0; j < m.edges.length; j += 2) {
    if (m.edges[j] === i) out.push(m.edges[j + 1]!);
    else if (m.edges[j + 1] === i) out.push(m.edges[j]!);
  }
  return out;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A synthetic clustered map for tests and performance checks: `n` points in 12 blobs over `nSources` sources. */
export function syntheticMap(n: number, nSources = 6, kEdges = 3, seed = 7): MapOut {
  const rnd = mulberry32(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
  const centres = Array.from({ length: 12 }, () => [rnd() * 6 - 3, rnd() * 6 - 3, rnd() * 6 - 3]);
  const perSource = Math.max(Math.floor(n / nSources), 1);
  const points: MapOut['points'] = [];
  for (let i = 0; i < n; i++) {
    const c = centres[Math.floor(rnd() * centres.length)]!;
    points.push({
      chunk_id: `chk_syn_${String(i).padStart(5, '0')}`,
      x: c[0]! + gauss() * 0.5,
      y: c[1]! + gauss() * 0.5,
      z: c[2]! + gauss() * 0.5,
      source_id: `src_syn_${Math.min(Math.floor(i / perSource), nSources - 1)}`,
      seq: i % perSource,
    });
  }
  const edges: [number, number][] = [];
  for (let i = 0; i < n; i++)
    for (let j = 0; j < kEdges; j++) edges.push([i, (i + 1 + Math.floor(rnd() * 40)) % n]);
  return {
    db_id: 'edb_syn',
    chunk_count: n,
    model: 'synthetic',
    cached: false,
    points,
    edges,
    k: kEdges,
  };
}

/**
 * The same map with every point moved so the centroid of the cloud sits at the origin. The 3D view orbits about
 * the origin, so this makes a drag turn the whole space about its middle, not about the bounding-box centre.
 */
export function centreOnCentroid(map: MapData): MapData {
  const n = map.ids.length;
  if (n === 0) return map;
  const src = map.pos64 ?? map.pos;
  let cx = 0,
    cy = 0,
    cz = 0;
  for (let i = 0; i < n; i++) {
    cx += src[i * 3]!;
    cy += src[i * 3 + 1]!;
    cz += src[i * 3 + 2]!;
  }
  cx /= n;
  cy /= n;
  cz /= n;
  if (Math.abs(cx) + Math.abs(cy) + Math.abs(cz) < 1e-9) return map;
  const pos64 = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    pos64[i * 3] = src[i * 3]! - cx;
    pos64[i * 3 + 1] = src[i * 3 + 1]! - cy;
    pos64[i * 3 + 2] = src[i * 3 + 2]! - cz;
  }
  return { ...map, pos: Float32Array.from(pos64), pos64 };
}
