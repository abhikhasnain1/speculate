import { describe, expect, it } from 'vitest';
import {
  MAX_ZOOM,
  NO_KEYS,
  clipSegment,
  dragRotation,
  flyStep,
  lerpCamera,
  makeView,
  nearestPoints,
  orbit,
  panPixels,
  pickPoint,
  projectLikeShader,
  projectPoint,
  qAxisAngle,
  qMul,
  qRotate,
  shaderCamera,
  splitHiLo,
  zoomAt,
  type Camera,
  type Quat,
  type Vec3,
} from '../../../src/features/observe/lib/camera3d';
import { HOME_CAM, gizmoLines } from '../../../src/features/observe/lib/axis3d';

const W = 900,
  H = 600;
const deg = (d: number) => (d * Math.PI) / 180;
const close = (a: number, b: number, eps: number) => Math.abs(a - b) <= eps;
const start: Camera = { q: [0, 0, 0, 1], target: [0, 0, 0], zoom: 1 };
const screen = (p: Vec3, cam: Camera) => projectPoint(p, makeView(W, H, cam));

describe('free rotation (quaternion trackball)', () => {
  const axes: [string, Vec3][] = [
    ['x', [1, 0, 0]],
    ['y', [0, 1, 0]],
    ['z', [0, 0, 1]],
  ];
  for (const [name, axis] of axes) {
    it(`turns through 720 degrees about the view ${name} axis with no clamp, and comes back`, () => {
      let cam = HOME_CAM;
      const step = qAxisAngle(axis, deg(5));
      let total = 0;
      for (let i = 1; i <= 144; i++) {
        cam = orbit(cam, step);
        total += 5;
        // the turn is the same size at every step: nothing stops it at 90, 180 or 360 degrees
        const dq = qMul(cam.q, [-HOME_CAM.q[0], -HOME_CAM.q[1], -HOME_CAM.q[2], HOME_CAM.q[3]]);
        const w = Math.min(Math.abs(dq[3]), 1);
        const angle = (2 * Math.acos(w) * 180) / Math.PI;
        const expected = total % 360 > 180 ? 360 - (total % 360) : total % 360;
        expect(close(angle, expected, 1e-6), `${name} at ${total} deg`).toBe(true);
      }
      expect(Math.hypot(...cam.q)).toBeCloseTo(1, 12);
      const p = screen([0.3, -0.4, 0.5], cam);
      const p0 = screen([0.3, -0.4, 0.5], HOME_CAM);
      expect(close(p[0], p0[0], 1e-6) && close(p[1], p0[1], 1e-6)).toBe(true);
    });
  }

  it('dragging up and down forever never stops at the poles or flips', () => {
    // 6 full turns of vertical drag: the point on the map\'s +Y axis goes round and round
    let cam: Camera = start;
    const seen: number[] = [];
    for (let i = 0; i < 6 * 90; i++) {
      cam = orbit(cam, dragRotation(0, deg(4) / 0.008));
      seen.push(screen([0, 1, 0], cam)[1]);
    }
    // vertical screen position follows cos of the angle: it reaches both extremes more than once
    expect(Math.min(...seen)).toBeLessThan(H / 2 - 200);
    expect(Math.max(...seen)).toBeGreaterThan(H / 2 + 200);
    const crossings = seen.filter(
      (y, i) => i > 0 && (y - H / 2) * (seen[i - 1]! - H / 2) < 0,
    ).length;
    expect(crossings).toBeGreaterThanOrEqual(10);
  });

  it('a drag turns the map the way the pointer moves, whatever way up it is', () => {
    let cam = orbit(start, qAxisAngle([0, 0, 1], deg(180))); // upside down
    const before = screen([0, 0, 1], cam);
    cam = orbit(cam, dragRotation(30, 0));
    const after = screen([0, 0, 1], cam);
    expect(after[0]).toBeGreaterThan(before[0]); // the near side follows the pointer to the right
  });

  it('turns about a pivot without moving it on the screen, however far it turns', () => {
    const pivot: Vec3 = [0.4, 0.2, -0.3];
    let cam: Camera = { ...HOME_CAM, target: [0.1, -0.1, 0.05], zoom: 3 };
    const before = screen(pivot, cam);
    for (let i = 0; i < 200; i++) cam = orbit(cam, dragRotation(7, 3), pivot);
    const after = screen(pivot, cam);
    expect(close(after[0], before[0], 1e-6)).toBe(true);
    expect(close(after[1], before[1], 1e-6)).toBe(true);
  });

  it('without a pivot it turns about the view centre', () => {
    const cam = orbit({ ...HOME_CAM, target: [0.3, 0.2, 0.1] }, dragRotation(90, 40));
    const c = screen([0.3, 0.2, 0.1], cam);
    expect(close(c[0], W / 2, 1e-9) && close(c[1], H / 2, 1e-9)).toBe(true);
  });

  it('pan is unbounded and exact', () => {
    let cam = HOME_CAM;
    const v0 = makeView(W, H, cam);
    const p0 = projectPoint([0.2, 0.1, 0.4], v0);
    for (let i = 0; i < 5000; i++) cam = panPixels(cam, 40, -25, makeView(W, H, cam));
    const p1 = projectPoint([0.2, 0.1, 0.4], makeView(W, H, cam));
    expect(close(p1[0], p0[0] + 40 * 5000, 1e-3)).toBe(true);
    expect(close(p1[1], p0[1] - 25 * 5000, 1e-3)).toBe(true);
  });
});

describe('zoom to the cursor', () => {
  const cams: Camera[] = [
    HOME_CAM,
    { q: qAxisAngle([0.3, 1, 0.2], 2.4), target: [0.2, -0.3, 0.1], zoom: 7 },
    { q: qAxisAngle([1, 0, 0], deg(200)), target: [-1.5, 0.4, 2], zoom: 0.3 },
  ];
  for (const [k, cam0] of cams.entries()) {
    it(`keeps the point under the cursor fixed, from camera ${k}`, () => {
      const cursor: [number, number] = [W * 0.8, H * 0.15];
      // a map point that is exactly under the cursor (at some depth)
      const v = makeView(W, H, cam0);
      const rel = qRotate(
        [-cam0.q[0], -cam0.q[1], -cam0.q[2], cam0.q[3]],
        [(cursor[0] - W / 2) / v.scale, -(cursor[1] - H / 2) / v.scale, 0.37],
      );
      const p: Vec3 = [cam0.target[0] + rel[0], cam0.target[1] + rel[1], cam0.target[2] + rel[2]];
      let cam = cam0;
      for (let i = 0; i < 40; i++) {
        cam = zoomAt(cam, i % 7 === 6 ? 0.6 : 1.5, cursor, W, H);
        const s = projectPoint(p, makeView(W, H, cam));
        expect(close(s[0], cursor[0], 1e-4) && close(s[1], cursor[1], 1e-4), `step ${i}`).toBe(
          true,
        );
      }
    });
  }

  it('reaches a million times and keeps going to the (very distant) limit', () => {
    let cam: Camera = HOME_CAM;
    for (let i = 0; i < 80; i++) cam = zoomAt(cam, 1.5, [W / 2 + 100, H / 2 - 50], W, H);
    expect(cam.zoom).toBeGreaterThan(1e6);
    cam = zoomAt(cam, 1e30, [0, 0], W, H);
    expect(cam.zoom).toBe(MAX_ZOOM);
    cam = zoomAt(cam, 1e-30, [0, 0], W, H);
    expect(cam.zoom).toBeGreaterThan(0);
  });
});

describe('precision at 1,000,000x', () => {
  it('a point a millionth of a map unit from the target lands where the exact maths says, in float32 too', () => {
    const target: Vec3 = [0.123456789012345, -0.456789012345678, 0.789012345678901];
    const cam: Camera = { q: qAxisAngle([0.2, 0.9, 0.4], 1.1), target, zoom: 1e6 };
    const view = makeView(W, H, cam);
    const offsets: Vec3[] = [
      [1e-6, 0, 0],
      [0, -2e-6, 1e-6],
      [-3e-7, 1e-6, -1e-6],
      [1.5e-6, 1.5e-6, 1.5e-6],
    ];
    const pts = offsets.map((o) => [target[0] + o[0], target[1] + o[1], target[2] + o[2]] as Vec3);
    const flat = Float64Array.from(pts.flat());
    const { hi, lo } = splitHiLo(flat);
    const sc = shaderCamera(view);
    let naiveWorst = 0;
    pts.forEach((p, i) => {
      const exact = projectPoint(p, view);
      const gpu = projectLikeShader(
        [hi[i * 3]!, hi[i * 3 + 1]!, hi[i * 3 + 2]!],
        [lo[i * 3]!, lo[i * 3 + 1]!, lo[i * 3 + 2]!],
        sc,
      );
      expect(close(gpu[0] + W / 2, exact[0], 0.01), `x of point ${i}`).toBe(true);
      expect(close(H / 2 + gpu[1], exact[1], 0.01), `y of point ${i}`).toBe(true);
      // the plain float32 way (no camera-relative split) is visibly off: this is what the split prevents
      const f = Math.fround;
      const naive = [0, 1, 2].map((j) => f(f(p[j]!) - f(target[j]!)));
      const m = sc.rot;
      const nx = (m[0]! * naive[0]! + m[1]! * naive[1]! + m[2]! * naive[2]!) * sc.scale;
      naiveWorst = Math.max(naiveWorst, Math.abs(nx + W / 2 - exact[0]));
    });
    expect(naiveWorst).toBeGreaterThan(1);
  });

  it('a point 300 px from the middle stays within a hundredth of a pixel at 1e6x', () => {
    const target: Vec3 = [-0.9876543210987, 0.1234567890123, 0.5555555555555];
    const cam: Camera = { q: qAxisAngle([1, 1, 0], 0.7), target, zoom: 1e6 };
    const view = makeView(W, H, cam);
    const away = 300 / view.scale;
    const p: Vec3 = [target[0] + away, target[1] - away * 0.5, target[2] + away * 0.2];
    const { hi, lo } = splitHiLo(p);
    const g = projectLikeShader(
      [hi[0]!, hi[1]!, hi[2]!],
      [lo[0]!, lo[1]!, lo[2]!],
      shaderCamera(view),
    );
    const e = projectPoint(p, view);
    expect(close(g[0] + W / 2, e[0], 0.01) && close(H / 2 + g[1], e[1], 0.01)).toBe(true);
  });

  it('picking agrees with the projection at 1e6x', () => {
    const target: Vec3 = [0.3333333333333, 0.6666666666666, -0.1111111111111];
    const cam: Camera = { q: qAxisAngle([0, 1, 0], 0.4), target, zoom: 1e6 };
    const view = makeView(W, H, cam);
    const d = 20 / view.scale;
    const pos = Float64Array.from([
      target[0],
      target[1],
      target[2],
      target[0] + d,
      target[1],
      target[2],
      target[0] + 3 * d,
      target[1],
      target[2],
    ]);
    const at = projectPoint([pos[3]!, pos[4]!, pos[5]!], view);
    expect(pickPoint(pos, view, [at[0] + 1, at[1] - 1], 6)).toBe(1);
    expect(pickPoint(pos, view, [W / 2, H / 2], 6)).toBe(0);
  });
});

describe('fly, tween and helpers', () => {
  it('strafing moves a constant number of screen pixels per second at any zoom', () => {
    for (const zoom of [1, 50, 5e5]) {
      const cam: Camera = { ...HOME_CAM, zoom };
      const next = flyStep(cam, { ...NO_KEYS, right: true }, 0.5, W, H);
      const p = [0.1, 0.2, 0.3] as Vec3;
      const moved = Math.abs(screen(p, next)[0] - screen(p, cam)[0]);
      expect(close(moved, 240, 1e-3)).toBe(true);
    }
  });
  it('W zooms in towards the middle and S zooms out, Q and E move down and up', () => {
    const w = flyStep(HOME_CAM, { ...NO_KEYS, forward: true }, 0.5, W, H);
    expect(w.zoom).toBeGreaterThan(HOME_CAM.zoom);
    const s = flyStep(HOME_CAM, { ...NO_KEYS, back: true }, 0.5, W, H);
    expect(s.zoom).toBeLessThan(HOME_CAM.zoom);
    const up = flyStep(HOME_CAM, { ...NO_KEYS, up: true }, 0.2, W, H);
    expect(screen([0, 0, 0], up)[1]).toBeGreaterThan(screen([0, 0, 0], HOME_CAM)[1]); // the map slides down
  });
  it('lerpCamera eases the zoom on a log scale and ends exactly on the goal', () => {
    const far: Camera = { ...HOME_CAM, zoom: 1e6 };
    const mid = lerpCamera(HOME_CAM, far, 0.5);
    expect(mid.zoom).toBeGreaterThan(500);
    expect(mid.zoom).toBeLessThan(2000);
    const end = lerpCamera(far, HOME_CAM, 1);
    expect(end.zoom).toBeCloseTo(HOME_CAM.zoom, 9);
    expect(end.q.every((v, i) => close(v, (HOME_CAM.q as Quat)[i]!, 1e-12))).toBe(true);
  });
  it('the corner marker is computed from the same orientation', () => {
    const lines = gizmoLines(HOME_CAM.q, 30);
    expect(lines).toHaveLength(3);
    for (const l of lines) expect(l.length).toBeGreaterThan(10);
    const flipped = gizmoLines(orbit(HOME_CAM, qAxisAngle([1, 0, 0], deg(180))).q, 30);
    expect(flipped[0]!.dx).toBeCloseTo(lines[0]!.dx, 9); // x unchanged by a half turn about x
    expect(flipped[1]!.dy).toBeCloseTo(-lines[1]!.dy, 9);
  });
  it('finds the nearest points and clips segments to the view', () => {
    const pos = Float64Array.from([0, 0, 0, 1, 0, 0, 0.1, 0, 0, 5, 5, 5, 0.2, 0, 0]);
    expect(nearestPoints(pos, 0, 2)).toEqual([2, 4]);
    expect(clipSegment([-1e8, 100], [1e8, 100], 800, 600)).not.toBeNull();
    const c = clipSegment([-1e8, 100], [1e8, 100], 800, 600)!;
    expect(c.a[0]).toBeGreaterThanOrEqual(-40);
    expect(c.b[0]).toBeLessThanOrEqual(840);
    expect(clipSegment([-1e8, -1e8], [-1e8, 1e8], 800, 600)).toBeNull();
  });
});
