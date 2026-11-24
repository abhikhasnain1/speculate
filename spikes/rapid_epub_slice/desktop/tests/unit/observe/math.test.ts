import { describe, expect, it } from 'vitest';
import {
  laneAt,
  laneHeight,
  map2d,
  scoreRange,
  xColumn,
  type LaneGeometry,
} from '../../../src/features/observe/lib/math';
import {
  cameraFromYawPitch,
  makeView,
  pickPoint as pick,
  projectPoint as project,
  type Vec3,
} from '../../../src/features/observe/lib/camera3d';
import { neighbours, normaliseMap, syntheticMap } from '../../../src/features/observe/lib/mapData';

// Ported from godot/speculate/tests/observe/test_observe_math.gd.
const near = (a: number, b: number, eps = 0.01) => Math.abs(a - b) < eps;
/** A view of the 800x600 canvas for a yaw and pitch, as the old tests had it. */
const makeCam = (
  yaw: number,
  pitch: number,
  zoom: number,
  target: Vec3 = [0, 0, 0],
  w = 800,
  h = 600,
) => makeView(w, h, { ...cameraFromYawPitch(yaw, pitch, zoom), target });
const pts = (...p: [number, number, number][]) => Float32Array.from(p.flat());

describe('3D camera', () => {
  const cam = makeCam(0, 0, 1);
  it('projects the origin to the view centre', () => {
    const c = project([0, 0, 0], cam);
    expect(near(c[0], 400, 0.001) && near(c[1], 300, 0.001)).toBe(true);
  });
  it('+x is right, scaled by 0.46 of the short side; +y is up', () => {
    const r = project([1, 0, 0], cam);
    expect(near(r[0], 400 + 600 * 0.46)).toBe(true);
    expect(near(r[1], 300)).toBe(true);
    expect(project([0, 1, 0], cam)[1]).toBeLessThan(300);
  });
  it("a quarter yaw turns +z to the right (shader: x' = cos*x + sin*z)", () => {
    const yawed = makeCam(Math.PI / 2, 0, 1);
    expect(near(project([0, 0, 1], yawed)[0], 400 + 600 * 0.46)).toBe(true);
  });
});

describe('picking', () => {
  const cam = makeCam(0, 0, 1);
  const p = pts([-0.5, 0, 0], [0, 0, 0], [0.5, 0, 0], [0.5, 0, 0.2]);
  it('overlapping points: the nearer one (larger depth) wins', () => {
    const at = project([0.5, 0, 0], cam);
    expect(pick(p, cam, [at[0] + 2, at[1] - 1], 12)).toBe(3);
  });
  it('nothing beyond the pick radius', () => {
    const at = project([0.5, 0, 0], cam);
    expect(pick(p, cam, [at[0] + 40, at[1]], 12)).toBe(-1);
  });
  it('the nearest point to the pointer is picked', () => {
    const n = project([-0.5, 0, 0], cam);
    expect(pick(p, cam, [n[0] + 3, n[1] + 3], 12)).toBe(0);
  });
  it('flagged results win ties', () => {
    const mid = project([0, 0, 0], cam);
    expect(pick(p, cam, [mid[0] + 6, mid[1]], 12, Uint8Array.from([0, 1, 0, 0]))).toBe(1);
  });
  it('agrees with the projection under rotation, zoom and pan', () => {
    const turned = makeCam(0.9, -0.4, 1.7, [0.02, 0.01, -0.03]);
    const p2 = project([0.3, -0.4, 0.6], turned);
    expect(pick(pts([0.3, -0.4, 0.6], [-0.3, 0.1, 0.1]), turned, [p2[0], p2[1]], 5)).toBe(0);
  });
  it('a camera targeting the point puts it at the centre', () => {
    const c = project([0.3, -0.4, 0.6], makeCam(0.9, -0.4, 1.7, [0.3, -0.4, 0.6]));
    expect(Math.hypot(c[0] - 400, c[1] - 300)).toBeLessThan(0.01);
  });
});

describe('2D lanes', () => {
  const L: LaneGeometry = {
    left: 20,
    width: 800,
    top: 50,
    laneH: 100,
    padT: 20,
    padB: 10,
    smin: 0,
    smax: 1,
    zoom: 1,
    pan: 0,
    scrollY: 0,
  };
  it('pads the score range', () => {
    const r = scoreRange([0.4, 0.9, 0.6]);
    expect(r.lo).toBeLessThan(0.4);
    expect(r.hi).toBeGreaterThan(0.9);
  });
  it('position 0..1 spans the lane width', () => {
    expect(near(map2d(0, 0.5, 0, L)[0], 20, 0.001)).toBe(true);
    expect(near(map2d(1, 0.5, 0, L)[0], 820, 0.001)).toBe(true);
  });
  it('a higher score sits higher in its lane, and lane 1 occupies y 150..250', () => {
    const hi = map2d(0.5, 0.9, 1, L);
    const lo = map2d(0.5, 0.1, 1, L);
    expect(hi[1]).toBeLessThan(lo[1]);
    expect(lo[1]).toBeGreaterThan(150);
    expect(hi[1]).toBeLessThan(250);
  });
  it('lane_at finds the lane, and rejects y above the lanes', () => {
    expect(laneAt(160, 3, L)).toBe(1);
    expect(laneAt(40, 3, L)).toBe(-1);
  });
  it('zoom and pan: the window starts at pan', () => {
    expect(near(map2d(0.5, 0.5, 0, { ...L, zoom: 4, pan: 0.5 })[0], 20, 0.001)).toBe(true);
    expect(xColumn(0.5, { ...L, zoom: 4, pan: 0.5 })).toBe(20);
  });
  it('lanes share the height but keep a minimum', () => {
    expect(laneHeight(2, 600, 64)).toBe(300);
    expect(laneHeight(30, 600, 64)).toBe(64);
  });
});

describe('score axis', () => {
  it('a value outside the axis is held at the lane edge', () => {
    const L: LaneGeometry = {
      left: 0,
      width: 100,
      top: 0,
      laneH: 100,
      padT: 20,
      padB: 10,
      smin: 0.1,
      smax: 0.6,
      zoom: 1,
      pan: 0,
      scrollY: 0,
    };
    expect(map2d(0.5, 0.9, 0, L)[1]).toBe(20);
    expect(map2d(0.5, 0.0, 0, L)[1]).toBe(90);
  });
});

describe('map data', () => {
  const map = normaliseMap(syntheticMap(600, 4));
  it('has a lane per source and positions that run 0..1', () => {
    expect(map.ids).toHaveLength(600);
    expect(map.sources).toHaveLength(4);
    expect(map.position[0]).toBe(0);
    expect(map.position[149]).toBe(1);
  });
  it('normalises points into the unit cube', () => {
    let bound = 0;
    for (const v of map.pos) bound = Math.max(bound, Math.abs(v));
    expect(bound).toBeLessThanOrEqual(1.0001);
    expect(bound).toBeGreaterThan(0.99);
  });
  it('neighbours come from the edge list', () => {
    expect(neighbours(map, 0).length).toBeGreaterThanOrEqual(1);
  });
  it('drops edges that point outside the map', () => {
    const m = normaliseMap({
      db_id: 'd',
      chunk_count: 2,
      model: 'm',
      cached: false,
      points: [
        { chunk_id: 'a', x: 0, y: 0, z: 0, source_id: 's', seq: 0 },
        { chunk_id: 'b', x: 1, y: 1, z: 1, source_id: 's', seq: 1 },
      ],
      edges: [
        [0, 1],
        [0, 5],
        [-1, 1],
      ],
    });
    expect(Array.from(m.edges)).toEqual([0, 1]);
  });
});

describe('20k performance smoke', () => {
  it('parses and picks quickly', () => {
    const data = syntheticMap(20000, 8, 3);
    const t0 = performance.now();
    const big = normaliseMap(data);
    const parseMs = performance.now() - t0;
    expect(big.ids).toHaveLength(20000);
    expect(parseMs).toBeLessThan(2500);
    let worst = 0;
    for (let i = 0; i < 5; i++) {
      const t1 = performance.now();
      pick(big.pos, makeCam(0.4 + i * 0.3, -0.2, 1, [0, 0, 0], 900, 700), [450, 350], 12);
      worst = Math.max(worst, performance.now() - t1);
    }
    expect(worst).toBeLessThan(120);
    const c = makeCam(0.4, -0.2, 1, [0, 0, 0], 900, 700);
    const k = 5000;
    const at = project([big.pos[k * 3]!, big.pos[k * 3 + 1]!, big.pos[k * 3 + 2]!], c);
    expect(pick(big.pos, c, [at[0], at[1]], 12)).toBeGreaterThanOrEqual(0);
  });
});
