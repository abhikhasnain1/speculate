/**
 * The Observe 3D camera, in one place. Everything that puts a point on the screen (the point shader's uniforms, the
 * SVG markers, hover picking, the axis arrow, the corner marker, zoom to the cursor) is built from the functions here,
 * so they cannot disagree.
 *
 * The camera is a unit quaternion (orientation), a target (the map point shown at the middle of the view) and a zoom.
 * Nothing is clamped: a quaternion has no gimbal lock and no poles, the target is unbounded, and the zoom only stops at
 * limits no one reaches (`MIN_ZOOM`, `MAX_ZOOM`). The projection is orthographic, so there is no near plane to clip
 * against: depth only shades the points.
 *
 * Precision: all maths here is double precision, and positions are taken relative to the target before anything is
 * scaled, which is what keeps points steady at a million times zoom. The shader does the same with positions split into
 * a high and a low float32 part (`splitHiLo`).
 */
import { CAM_SCALE } from './math';

export type Vec3 = [number, number, number];
/** x, y, z, w. */
export type Quat = [number, number, number, number];

export interface Camera {
  q: Quat;
  /** The map point at the middle of the view. */
  target: Vec3;
  /** 1 fits the map into 46% of the short side each way. No upper limit worth the name (`MAX_ZOOM`). */
  zoom: number;
}

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 1e9;
export const clampZoom = (z: number) => Math.min(Math.max(z, MIN_ZOOM), MAX_ZOOM);

// ------------------------------------------------------------------ quaternions
export const Q_IDENTITY: Quat = [0, 0, 0, 1];

/** a then b is `qMul(b, a)`: the product applies its right-hand rotation first. */
export function qMul(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}
export const qConj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
export function qNormalize(q: Quat): Quat {
  const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}
export function qAxisAngle(axis: Vec3, angle: number): Quat {
  const len = Math.hypot(axis[0], axis[1], axis[2]);
  if (len < 1e-12) return Q_IDENTITY;
  const s = Math.sin(angle / 2) / len;
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
}
/** Rotates a vector by a unit quaternion. */
export function qRotate(q: Quat, v: readonly [number, number, number]): Vec3 {
  const [x, y, z, w] = q;
  // t = 2 * cross(q.xyz, v); v' = v + w * t + cross(q.xyz, t)
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + (y * tz - z * ty),
    v[1] + w * ty + (z * tx - x * tz),
    v[2] + w * tz + (x * ty - y * tx),
  ];
}
export function qSlerp(a: Quat, b: Quat, t: number): Quat {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  let bb = b;
  if (d < 0) {
    d = -d;
    bb = [-b[0], -b[1], -b[2], -b[3]];
  }
  if (d > 0.9995)
    return qNormalize([
      a[0] + (bb[0] - a[0]) * t,
      a[1] + (bb[1] - a[1]) * t,
      a[2] + (bb[2] - a[2]) * t,
      a[3] + (bb[3] - a[3]) * t,
    ]);
  const th = Math.acos(Math.min(d, 1));
  const s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s;
  const wb = Math.sin(t * th) / s;
  return [
    a[0] * wa + bb[0] * wb,
    a[1] * wa + bb[1] * wb,
    a[2] * wa + bb[2] * wb,
    a[3] * wa + bb[3] * wb,
  ];
}
/** Row-major 3x3 rotation matrix of a unit quaternion. */
export function qMatrix(q: Quat): number[] {
  const [x, y, z, w] = q;
  return [
    1 - 2 * (y * y + z * z),
    2 * (x * y - z * w),
    2 * (x * z + y * w),
    2 * (x * y + z * w),
    1 - 2 * (x * x + z * z),
    2 * (y * z - x * w),
    2 * (x * z - y * w),
    2 * (y * z + x * w),
    1 - 2 * (x * x + y * y),
  ];
}

// ------------------------------------------------------------------ the camera and its view of a canvas
/** A camera for a yaw and pitch (radians): yaw about +Y first, then pitch about +X. */
export function cameraFromYawPitch(yaw: number, pitch: number, zoom: number): Camera {
  return {
    q: qNormalize(qMul(qAxisAngle([1, 0, 0], pitch), qAxisAngle([0, 1, 0], yaw))),
    target: [0, 0, 0],
    zoom,
  };
}

export interface View {
  cam: Camera;
  width: number;
  height: number;
  /** Side of the square the camera maps onto, in px. */
  extent: number;
  /** Screen px per map unit. */
  scale: number;
  /** Row-major rotation matrix (map to view). */
  m: number[];
}

export function makeView(width: number, height: number, cam: Camera): View {
  const extent = Math.max(Math.min(width, height), 1);
  return {
    cam,
    width,
    height,
    extent,
    scale: extent * CAM_SCALE * cam.zoom,
    m: qMatrix(cam.q),
  };
}

/** Screen x, y (px, y down) and depth (larger is nearer the viewer) of a map point. */
export function projectPoint(p: readonly [number, number, number], view: View): Vec3 {
  const t = view.cam.target;
  const dx = p[0] - t[0],
    dy = p[1] - t[1],
    dz = p[2] - t[2];
  const m = view.m;
  const vx = m[0]! * dx + m[1]! * dy + m[2]! * dz;
  const vy = m[3]! * dx + m[4]! * dy + m[5]! * dz;
  const vz = m[6]! * dx + m[7]! * dy + m[8]! * dz;
  return [view.width * 0.5 + vx * view.scale, view.height * 0.5 - vy * view.scale, vz];
}

/**
 * Index of the point nearest to the pointer (in screen space) within `maxDist` px. Flagged points (query results) win
 * ties and get a small bonus; among near ties the point closer to the viewer wins. -1 when none.
 */
export function pickPoint(
  pos: ArrayLike<number>,
  view: View,
  at: readonly [number, number],
  maxDist = 12,
  flags?: Uint8Array,
): number {
  const n = pos.length / 3;
  const t = view.cam.target;
  const m = view.m;
  const sc = view.scale;
  const ox = view.width * 0.5 - at[0];
  const oy = view.height * 0.5 - at[1];
  const limit = maxDist * maxDist;
  const hasFlags = flags !== undefined && flags.length === n;
  let best = -1;
  let bestScore = Infinity;
  for (let i = 0; i < n; i++) {
    const dx = pos[i * 3]! - t[0],
      dy = pos[i * 3 + 1]! - t[1],
      dz = pos[i * 3 + 2]! - t[2];
    const sx = (m[0]! * dx + m[1]! * dy + m[2]! * dz) * sc + ox;
    if (sx * sx > limit) continue;
    const sy = oy - (m[3]! * dx + m[4]! * dy + m[5]! * dz) * sc;
    const d2 = sx * sx + sy * sy;
    if (d2 > limit) continue;
    const vz = m[6]! * dx + m[7]! * dy + m[8]! * dz;
    let s = d2 - vz * 6;
    if (hasFlags && flags![i] !== 0) s -= 60;
    if (s < bestScore) {
      bestScore = s;
      best = i;
    }
  }
  return best;
}

// ------------------------------------------------------------------ moving the camera
/**
 * Turns the camera by `dq`, a rotation about the VIEW's axes (so a drag to the right always turns the map to the right,
 * whatever way up it is). With a `pivot` the map turns about that point: it stays where it is on the screen.
 */
export function orbit(
  cam: Camera,
  dq: Quat,
  pivot?: readonly [number, number, number] | null,
): Camera {
  const q = qNormalize(qMul(dq, cam.q));
  if (!pivot) return { ...cam, q };
  // The pivot's view position must not change: R'(P - t') = R(P - t).
  const rel = qRotate(qMul(qConj(q), cam.q), [
    pivot[0] - cam.target[0],
    pivot[1] - cam.target[1],
    pivot[2] - cam.target[2],
  ]);
  return { ...cam, q, target: [pivot[0] - rel[0], pivot[1] - rel[1], pivot[2] - rel[2]] };
}

/** The rotation a mouse drag of (dx, dy) px makes: a trackball about the view's own axes. */
export function dragRotation(dx: number, dy: number, rate = 0.008): Quat {
  const len = Math.hypot(dx, dy);
  if (len === 0) return Q_IDENTITY;
  return qAxisAngle([dy, dx, 0], len * rate);
}

/** Moves the camera by (dx, dy) px in the view plane, so the map follows the pointer. Unbounded. */
export function panPixels(cam: Camera, dx: number, dy: number, view: View): Camera {
  const d = qRotate(qConj(cam.q), [dx / view.scale, -dy / view.scale, 0]);
  return { ...cam, target: [cam.target[0] - d[0], cam.target[1] - d[1], cam.target[2] - d[2]] };
}

/** Moves the camera along its own axes by view-space distances (map units): x right, y up, z towards the viewer. */
export function moveLocal(cam: Camera, dx: number, dy: number, dz = 0): Camera {
  const d = qRotate(qConj(cam.q), [dx, dy, dz]);
  return { ...cam, target: [cam.target[0] + d[0], cam.target[1] + d[1], cam.target[2] + d[2]] };
}

/** Zooms by `factor` keeping the map point under screen position `at` exactly where it is. */
export function zoomAt(
  cam: Camera,
  factor: number,
  at: readonly [number, number],
  width: number,
  height: number,
): Camera {
  const zoom = clampZoom(cam.zoom * factor);
  const f = zoom / cam.zoom;
  if (f === 1) return cam;
  const sc = Math.max(Math.min(width, height), 1) * CAM_SCALE * cam.zoom;
  const ax = (at[0] - width * 0.5) / sc;
  const ay = -(at[1] - height * 0.5) / sc;
  // The view-plane offset of the cursor shrinks by f; the camera moves by the difference.
  const d = qRotate(qConj(cam.q), [ax / f - ax, ay / f - ay, 0]);
  return {
    ...cam,
    zoom,
    target: [cam.target[0] - d[0], cam.target[1] - d[1], cam.target[2] - d[2]],
  };
}

export interface FlyKeys {
  forward: boolean;
  back: boolean;
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
}
export const NO_KEYS: FlyKeys = {
  forward: false,
  back: false,
  left: false,
  right: false,
  up: false,
  down: false,
};
/** Strafing speed in screen px per second: the same on screen at every zoom, so in the map it scales with 1/zoom. */
export const FLY_PX_PER_S = 480;
/** Forward and back: e-folds of zoom per second. */
export const FLY_ZOOM_RATE = 1.4;

/** One frame of W/A/S/D/Q/E movement. Forward moves into the view (zoom in), the rest strafe. */
export function flyStep(
  cam: Camera,
  keys: FlyKeys,
  dt: number,
  width: number,
  height: number,
): Camera {
  const dir = (neg: boolean, pos: boolean) => (pos ? 1 : 0) - (neg ? 1 : 0);
  let c = cam;
  const dz = dir(keys.back, keys.forward);
  if (dz !== 0)
    c = zoomAt(c, Math.exp(dz * FLY_ZOOM_RATE * dt), [width * 0.5, height * 0.5], width, height);
  const sx = dir(keys.left, keys.right);
  const sy = dir(keys.down, keys.up);
  if (sx !== 0 || sy !== 0) {
    const sc = Math.max(Math.min(width, height), 1) * CAM_SCALE * c.zoom;
    const step = (FLY_PX_PER_S * dt) / sc;
    c = moveLocal(c, sx * step, sy * step);
  }
  return c;
}

/** In between two cameras: orientation by slerp, position by lerp, zoom by its logarithm so deep zooms ease evenly. */
export function lerpCamera(a: Camera, b: Camera, t: number): Camera {
  return {
    q: qSlerp(a.q, b.q, t),
    target: [
      a.target[0] + (b.target[0] - a.target[0]) * t,
      a.target[1] + (b.target[1] - a.target[1]) * t,
      a.target[2] + (b.target[2] - a.target[2]) * t,
    ],
    zoom: Math.exp(Math.log(a.zoom) + (Math.log(b.zoom) - Math.log(a.zoom)) * t),
  };
}

/** Camera that shows `p` at the middle of the view. */
export const lookAt = (cam: Camera, p: readonly [number, number, number]): Camera => ({
  ...cam,
  target: [p[0], p[1], p[2]],
});

// ------------------------------------------------------------------ the shader's side
/** A position split into a float32 high part and the float32 remainder, so a GPU can subtract the camera exactly. */
export function splitHiLo(src: ArrayLike<number>): { hi: Float32Array; lo: Float32Array } {
  const hi = new Float32Array(src.length);
  const lo = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) {
    const h = Math.fround(src[i]!);
    hi[i] = h;
    lo[i] = src[i]! - h;
  }
  return { hi, lo };
}

export interface ShaderCamera {
  /** Row-major rotation, as float32. */
  rot: number[];
  tHi: Vec3;
  tLo: Vec3;
  scale: number;
}

export function shaderCamera(view: View): ShaderCamera {
  const t = view.cam.target;
  const tHi: Vec3 = [Math.fround(t[0]), Math.fround(t[1]), Math.fround(t[2])];
  return {
    rot: view.m.map(Math.fround),
    tHi,
    tLo: [t[0] - tHi[0], t[1] - tHi[1], t[2] - tHi[2]],
    scale: Math.fround(view.scale),
  };
}

/** What the vertex shader computes, in float32 arithmetic: screen offset from the view centre in px. Used by tests. */
export function projectLikeShader(hi: Vec3, lo: Vec3, s: ShaderCamera): [number, number, number] {
  const f = Math.fround;
  const d = [0, 1, 2].map((i) => f(f(hi[i]! - s.tHi[i]!) + f(f(lo[i]!) - f(s.tLo[i]!))));
  const m = s.rot;
  const row = (r: number) => f(f(f(m[r]! * d[0]!) + f(m[r + 1]! * d[1]!)) + f(m[r + 2]! * d[2]!));
  return [f(row(0) * s.scale), f(-row(3) * s.scale), row(6)];
}

// ------------------------------------------------------------------ neighbours
/** The `k` points nearest to point `i` in the map (double precision), nearest first. */
export function nearestPoints(pos: ArrayLike<number>, i: number, k: number): number[] {
  const n = pos.length / 3;
  const x = pos[i * 3]!,
    y = pos[i * 3 + 1]!,
    z = pos[i * 3 + 2]!;
  const best: { j: number; d: number }[] = [];
  for (let j = 0; j < n; j++) {
    if (j === i) continue;
    const d = (pos[j * 3]! - x) ** 2 + (pos[j * 3 + 1]! - y) ** 2 + (pos[j * 3 + 2]! - z) ** 2;
    if (best.length < k || d < best[best.length - 1]!.d) {
      best.push({ j, d });
      best.sort((a, b) => a.d - b.d);
      if (best.length > k) best.pop();
    }
  }
  return best.map((b) => b.j);
}

/** Clips a segment to the rectangle (Liang-Barsky); null when none of it is inside. Keeps huge coordinates out of SVG. */
export function clipSegment(
  a: readonly [number, number],
  b: readonly [number, number],
  w: number,
  h: number,
  margin = 40,
): { a: [number, number]; b: [number, number]; clippedEnd: boolean } | null {
  let t0 = 0,
    t1 = 1;
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  const p = [-dx, dx, -dy, dy];
  const q = [a[0] + margin, w + margin - a[0], a[1] + margin, h + margin - a[1]];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i]! < 0) return null;
    } else {
      const r = q[i]! / p[i]!;
      if (p[i]! < 0) {
        if (r > t1) return null;
        t0 = Math.max(t0, r);
      } else {
        if (r < t0) return null;
        t1 = Math.min(t1, r);
      }
    }
  }
  return {
    a: [a[0] + dx * t0, a[1] + dy * t0],
    b: [a[0] + dx * t1, a[1] + dy * t1],
    clippedEnd: t1 < 1,
  };
}
