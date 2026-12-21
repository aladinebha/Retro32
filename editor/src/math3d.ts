/**
 * Vectors, quaternions and 4×4 matrices for the 3D scene view. They follow the engine's conventions exactly: right-handed, y up,
 * -z is "forward", a quaternion is [x, y, z, w], a matrix is 16 numbers in column-major order as it is in the frame packet, and
 * clip depth runs from 0 at the near plane to 1 at the far plane. The tests compare them with numbers the engine itself writes
 * into its frame packets, so a change of convention on either side shows up there.
 */
import type { Quat, Vec3 } from './math.ts';

export type Mat4 = readonly number[];

export const ZERO: Vec3 = [0, 0, 0];
export const UP: Vec3 = [0, 1, 0];
export const AXES: readonly [Vec3, Vec3, Vec3] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const mulElem = (a: Vec3, b: Vec3): Vec3 => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const distance = (a: Vec3, b: Vec3): number => length(sub(a, b));
export const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** `a` scaled to length 1; `fallback` when it has no length (or is not a number). */
export function normalize(a: Vec3, fallback: Vec3 = [0, 0, -1]): Vec3 {
  const l = length(a);
  return l > 1e-12 && Number.isFinite(l) ? [a[0] / l, a[1] / l, a[2] / l] : fallback;
}

/** The component of `a` that is not along the unit vector `n`. */
export const reject = (a: Vec3, n: Vec3): Vec3 => sub(a, mul(n, dot(a, n)));

// -- quaternions -------------------------------------------------------------------------------------

export const Q_IDENTITY: Quat = [0, 0, 0, 1];

/** The product `a * b` (the turn `b` first, then `a`), as the engine writes `parent.rotation * local.rotation`. Normalised. */
export function qMul(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return qNormalize([
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]);
}

export function qNormalize(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  return l > 1e-12 && Number.isFinite(l) ? [q[0] / l, q[1] / l, q[2] / l, q[3] / l] : Q_IDENTITY;
}

/** The turn that undoes `q` (for a unit quaternion). */
export const qConjugate = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

/** The vector `v` turned by `q`. */
export function qRotate(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  // v + 2w (u × v) + 2 u × (u × v), with u the vector part.
  const u: Vec3 = [x, y, z];
  const t = mul(cross(u, v), 2);
  return add(add(v, mul(t, w)), cross(u, t));
}

/** A turn of `angle` radians about the unit vector `axis` (counter-clockwise when looking against the axis). */
export function qAxisAngle(axis: Vec3, angle: number): Quat {
  const n = normalize(axis, [0, 1, 0]);
  const s = Math.sin(angle / 2);
  return [n[0] * s, n[1] * s, n[2] * s, Math.cos(angle / 2)];
}

// -- matrices ----------------------------------------------------------------------------------------

export const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** `a * b` (so `b` is applied first). */
export function mulMat(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += (a[k * 4 + r] as number) * (b[c * 4 + k] as number);
      out[c * 4 + r] = s;
    }
  }
  return out;
}

/** The matrix of an entity: scale, then rotate, then move (the engine's `trs`). */
export function trs(t: Vec3, r: Quat, s: Vec3): Mat4 {
  const [x, y, z, w] = r;
  const [xx, yy, zz] = [x * x, y * y, z * z];
  const [xy, xz, yz] = [x * y, x * z, y * z];
  const [wx, wy, wz] = [w * x, w * y, w * z];
  return [
    (1 - 2 * (yy + zz)) * s[0],
    2 * (xy + wz) * s[0],
    2 * (xz - wy) * s[0],
    0,
    2 * (xy - wz) * s[1],
    (1 - 2 * (xx + zz)) * s[1],
    2 * (yz + wx) * s[1],
    0,
    2 * (xz + wy) * s[2],
    2 * (yz - wx) * s[2],
    (1 - 2 * (xx + yy)) * s[2],
    0,
    t[0],
    t[1],
    t[2],
    1,
  ];
}

/** Right-handed perspective with clip depth in [0, 1] (the engine's `perspective`). */
export function perspective(fovY: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovY / 2);
  const m = new Array<number>(16).fill(0);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = far / (near - far);
  m[11] = -1;
  m[14] = (near * far) / (near - far);
  return m;
}

/** The view matrix looking from `eye` at `target` (the engine's `look_at`, including what it does when looking straight along `up`). */
export function lookAt(eye: Vec3, target: Vec3, up: Vec3 = UP): Mat4 {
  const d = sub(target, eye);
  const f = dot(d, d) > 0 ? normalize(d) : ([0, 0, -1] as Vec3);
  let side = cross(f, up);
  if (dot(side, side) < 1e-12) {
    const alt: Vec3 = f[2] > -0.9 && f[2] < 0.9 ? [0, 0, -1] : [1, 0, 0];
    side = cross(f, alt);
  }
  const s = normalize(side);
  const u = cross(s, f);
  return [s[0], u[0], -f[0], 0, s[1], u[1], -f[1], 0, s[2], u[2], -f[2], 0, -dot(s, eye), -dot(u, eye), dot(f, eye), 1];
}

/** `m` applied to a point (w = 1), with the perspective divide when the matrix has one. */
export function transformPoint(m: Mat4, p: Vec3): Vec3 {
  const x = (m[0] as number) * p[0] + (m[4] as number) * p[1] + (m[8] as number) * p[2] + (m[12] as number);
  const y = (m[1] as number) * p[0] + (m[5] as number) * p[1] + (m[9] as number) * p[2] + (m[13] as number);
  const z = (m[2] as number) * p[0] + (m[6] as number) * p[1] + (m[10] as number) * p[2] + (m[14] as number);
  const w = (m[3] as number) * p[0] + (m[7] as number) * p[1] + (m[11] as number) * p[2] + (m[15] as number);
  return w !== 1 && Math.abs(w) > 1e-12 ? [x / w, y / w, z / w] : [x, y, z];
}

/** `m` applied to a direction (w = 0): turned and scaled, not moved. */
export function transformDir(m: Mat4, d: Vec3): Vec3 {
  return [
    (m[0] as number) * d[0] + (m[4] as number) * d[1] + (m[8] as number) * d[2],
    (m[1] as number) * d[0] + (m[5] as number) * d[1] + (m[9] as number) * d[2],
    (m[2] as number) * d[0] + (m[6] as number) * d[1] + (m[10] as number) * d[2],
  ];
}

// -- rays and shapes ---------------------------------------------------------------------------------

export interface Ray {
  origin: Vec3;
  /** A unit vector. */
  dir: Vec3;
}

/**
 * Where a ray meets the plane through `point` with the normal `n`: the distance along the ray, or undefined when the ray is
 * (nearly) parallel to the plane or the plane is behind it.
 */
export function rayPlane(ray: Ray, point: Vec3, n: Vec3): number | undefined {
  const denom = dot(ray.dir, n);
  if (Math.abs(denom) < 1e-9) return undefined;
  const t = dot(sub(point, ray.origin), n) / denom;
  return t >= 0 && Number.isFinite(t) ? t : undefined;
}

/**
 * The point of the line `p0 + s * d0` (d0 a unit vector) that is closest to the ray, as a distance `s` along the line; undefined
 * when the line and the ray are (nearly) parallel. This is what dragging a point along an axis means.
 */
export function closestOnLine(p0: Vec3, d0: Vec3, ray: Ray): number | undefined {
  const w = sub(p0, ray.origin);
  const b = dot(d0, ray.dir);
  const denom = 1 - b * b;
  if (denom < 1e-6) return undefined;
  const d = dot(d0, w);
  const e = dot(ray.dir, w);
  return (b * e - d) / denom;
}

/** The distance along `ray` where it first meets the sphere, or undefined. A ray that starts inside meets it at the far side. */
export function raySphere(ray: Ray, centre: Vec3, radius: number): number | undefined {
  const oc = sub(ray.origin, centre);
  const b = dot(oc, ray.dir);
  const c = dot(oc, oc) - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return undefined;
  const root = Math.sqrt(disc);
  const near = -b - root;
  if (near >= 0) return near;
  const far = -b + root;
  return far >= 0 ? far : undefined;
}

/** The distance along `ray` where it first meets the box `[min, max]` (slab test), or undefined. A ray that starts inside meets it at 0. */
export function rayBox(ray: Ray, min: Vec3, max: Vec3): number | undefined {
  let t0 = 0;
  let t1 = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 3; i++) {
    const o = ray.origin[i] as number;
    const d = ray.dir[i] as number;
    const lo = min[i] as number;
    const hi = max[i] as number;
    if (Math.abs(d) < 1e-12) {
      if (o < lo || o > hi) return undefined;
      continue;
    }
    let a = (lo - o) / d;
    let b = (hi - o) / d;
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, b);
    if (t0 > t1) return undefined;
  }
  return t0;
}

/** The distance along `ray` where it meets the triangle (Möller–Trumbore, both faces), or undefined. */
export function rayTriangle(ray: Ray, a: Vec3, b: Vec3, c: Vec3): number | undefined {
  const e1 = sub(b, a);
  const e2 = sub(c, a);
  const p = cross(ray.dir, e2);
  const det = dot(e1, p);
  if (Math.abs(det) < 1e-14) return undefined;
  const inv = 1 / det;
  const s = sub(ray.origin, a);
  const u = dot(s, p) * inv;
  if (u < 0 || u > 1) return undefined;
  const q = cross(s, e1);
  const v = dot(ray.dir, q) * inv;
  if (v < 0 || u + v > 1) return undefined;
  const t = dot(e2, q) * inv;
  return t >= 0 ? t : undefined;
}

/** The distance from `p` to the segment `a`–`b`, in whatever space they are in. */
export function distanceToSegment(p: readonly [number, number], a: readonly [number, number], b: readonly [number, number]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
