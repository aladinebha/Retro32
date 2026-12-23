/**
 * The handles of the 3D tools and what dragging them means. A gizmo is worked out in the world, at a size that stays the same on the
 * screen (so it can be hit at any distance), and everything about a drag is a function of where the pointer was when it began and
 * where it is now, so it is tested without a browser.
 *
 * Moving along an axis follows the pointer: the point of the axis that is nearest to the pointer's ray stays under the pointer.
 * Turning about an axis follows the pointer along the ring. Scaling follows the pointer along the axis, away from the middle.
 */

import type { Snapping } from './geometry2d.ts';
import { circleSegments, type Seg3, screenDistance, type T3, toLocal3 } from './geometry3d.ts';
import type { Quat, Vec3 } from './math.ts';
import { AXES, add, closestOnLine, dot, mul, normalize, qAxisAngle, qMul, qNormalize, qRotate, type Ray, rayPlane, raySphere, sub } from './math3d.ts';
import { type Cam, pixelSize, projectPoint, rayAt } from './view3d.ts';

export type Tool3 = 'move' | 'rotate' | 'scale' | 'pan';

export type HandleId3 =
  | 'move-x'
  | 'move-y'
  | 'move-z'
  | 'rotate-x'
  | 'rotate-y'
  | 'rotate-z'
  | 'scale-x'
  | 'scale-y'
  | 'scale-z'
  | 'scale-all'
  | 'aim'
  | 'body'
  | 'slide'
  | 'swing';

/** What a gizmo works on: an entity's transform, the eye of a camera that follows something, or the direction of a light. */
export type GizmoSubject =
  | { kind: 'transform'; origin: Vec3; rotation: Quat }
  | { kind: 'eye'; origin: Vec3 }
  | { kind: 'light'; origin: Vec3; direction: Vec3 };

/** CSS pixels: the length of an axis, and the radius of a ring. */
export const GIZMO_PX = 96;
export const RING_PX = 80;
/** CSS pixels of the end of a handle that can be hit besides its line. */
export const HEAD_PX = 7;

export interface GizmoHandle {
  id: HandleId3;
  /** The lines of the handle in the world, for drawing and for hitting. */
  segments: Seg3[];
  /** Where its head (an arrowhead, a box, a dot) is. */
  tip: Vec3 | undefined;
  /** 0, 1 or 2 for the handles of an axis. */
  axis: 0 | 1 | 2 | undefined;
}

export interface Gizmo {
  tool: 'move' | 'rotate' | 'scale';
  subject: GizmoSubject;
  origin: Vec3;
  /** The world length of GIZMO_PX pixels at the origin. */
  unit: number;
  /** The directions of the axes: the world's for moving and turning, the entity's own for scaling. */
  axes: readonly [Vec3, Vec3, Vec3];
  handles: GizmoHandle[];
}

const IDS = {
  move: ['move-x', 'move-y', 'move-z'],
  rotate: ['rotate-x', 'rotate-y', 'rotate-z'],
  scale: ['scale-x', 'scale-y', 'scale-z'],
} as const;

export const AXIS_NAMES = ['x', 'y', 'z'] as const;

/** The world length of `px` CSS pixels at the depth of `at`. */
export const worldLength = (cam: Cam, at: Vec3, px: number): number =>
  px * pixelSize(cam, (at[0] - cam.eye[0]) * cam.forward[0] + (at[1] - cam.eye[1]) * cam.forward[1] + (at[2] - cam.eye[2]) * cam.forward[2]);

/** The handles of a tool for a subject, or undefined when the tool has none for it (a light has only a direction, an eye only a place). */
export function gizmoFor(tool: Tool3, subject: GizmoSubject, cam: Cam): Gizmo | undefined {
  if (tool === 'pan') return undefined;
  const origin = subject.origin;
  const unit = worldLength(cam, origin, GIZMO_PX);
  if (subject.kind === 'light') {
    if (tool !== 'rotate') return undefined;
    const tip = add(origin, mul(subject.direction, unit));
    return { tool, subject, origin, unit, axes: AXES, handles: [{ id: 'aim', segments: [[origin, tip]], tip, axis: undefined }] };
  }
  if (subject.kind === 'eye' && tool !== 'move') return undefined;
  const own = subject.kind === 'transform' && tool === 'scale';
  const axes: readonly [Vec3, Vec3, Vec3] = own
    ? [qRotate(subject.rotation, AXES[0]), qRotate(subject.rotation, AXES[1]), qRotate(subject.rotation, AXES[2])]
    : AXES;
  const handles: GizmoHandle[] = [];
  for (const i of [0, 1, 2] as const) {
    const id = IDS[tool][i];
    if (tool === 'rotate') {
      handles.push({ id, segments: circleSegments(origin, (unit * RING_PX) / GIZMO_PX, i, 48), tip: undefined, axis: i });
    } else {
      const tip = add(origin, mul(axes[i], unit));
      handles.push({ id, segments: [[origin, tip]], tip, axis: i });
    }
  }
  if (tool === 'scale') handles.push({ id: 'scale-all', segments: [], tip: origin, axis: undefined });
  return { tool, subject, origin, unit, axes, handles };
}

/** The handle nearest to a screen point, when it is within `reach` CSS pixels. The head of a handle counts as larger than its line. */
export function hitGizmo(g: Gizmo, cam: Cam, sx: number, sy: number, reach: number): HandleId3 | undefined {
  let best: { id: HandleId3; d: number } | undefined;
  for (const h of g.handles) {
    let d = screenDistance(cam, h.segments, sx, sy);
    if (h.tip) {
      const p = projectPoint(cam, h.tip);
      if (p.front) d = Math.min(d, Math.hypot(p.x - sx, p.y - sy) - HEAD_PX);
    }
    if (d <= reach && (!best || d < best.d)) best = { id: h.id, d };
  }
  return best?.id;
}

// -- dragging ------------------------------------------------------------------------------------------

export const SNAP_DEGREES_3D = 15;
export const SNAP_SCALE_3D = 0.25;
const MIN_FACTOR = 0.02;
const FAR = 1e4;

const snapTo = (v: number, step: number): number => (step > 0 ? Math.round(v / step) * step : v);
const clamp = (v: number, lim: number): number => Math.max(-lim, Math.min(lim, v));
const dot2 = (a: readonly [number, number], b: readonly [number, number]): number => a[0] * b[0] + a[1] * b[1];
const unit2 = (a: readonly [number, number], fallback: readonly [number, number]): [number, number] => {
  const l = Math.hypot(a[0], a[1]);
  return l < 1e-6 ? [fallback[0], fallback[1]] : [a[0] / l, a[1] / l];
};

/** What a drag remembers from the moment it began. The camera does not move during a drag. */
export interface DragContext {
  cam: Cam;
  handle: HandleId3;
  origin: Vec3;
  rotation: Quat;
  unit: number;
  /** Where the pointer was, and its ray. */
  px: [number, number];
  ray: Ray;
  /** For `body`: the normal of the plane the entity slides on (the ground, or the plane facing the camera when the ground is seen edge on). For `slide` it always faces the camera. */
  plane: Vec3;
  /** For a ring: the direction on the screen that turns it the positive way where it was grabbed. */
  tangent: [number, number];
  /** For `aim`: the direction when the drag began. */
  direction: Vec3;
}

export function beginDrag3(handle: HandleId3, subject: GizmoSubject, cam: Cam, px: [number, number]): DragContext {
  const origin = subject.origin;
  const unit = worldLength(cam, origin, GIZMO_PX);
  const ray = rayAt(cam, px[0], px[1]);
  const ground: Vec3 = [0, 1, 0];
  const plane: Vec3 = handle !== 'slide' && Math.abs(ray.dir[1]) >= 0.12 ? ground : [0 - cam.forward[0], 0 - cam.forward[1], 0 - cam.forward[2]];
  const ctx: DragContext = {
    cam,
    handle,
    origin,
    rotation: subject.kind === 'transform' ? subject.rotation : [0, 0, 0, 1],
    unit,
    px,
    ray,
    plane,
    tangent: [1, 0],
    direction: subject.kind === 'light' ? subject.direction : [0, -1, 0],
  };
  if (handle.startsWith('rotate-')) ctx.tangent = ringTangent(ctx, AXES[axisOf(handle)]);
  return ctx;
}

export function axisOf(handle: HandleId3): 0 | 1 | 2 {
  return handle.endsWith('-x') ? 0 : handle.endsWith('-y') ? 1 : 2;
}

/** Where the pointer is on the ring, and which way along the screen the ring turns there. */
function ringTangent(ctx: DragContext, axis: Vec3): [number, number] {
  const radius = (ctx.unit * RING_PX) / GIZMO_PX;
  // The point of the ring nearest the pointer on the screen.
  let best: { g: Vec3; d: number } | undefined;
  const base: Vec3 = Math.abs(axis[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = normalize(sub(base, mul(axis, dot(base, axis))));
  const v = normalize(cross3(axis, u));
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * Math.PI * 2;
    const g = add(ctx.origin, add(mul(u, Math.cos(a) * radius), mul(v, Math.sin(a) * radius)));
    const p = projectPoint(ctx.cam, g);
    if (!p.front) continue;
    const d = Math.hypot(p.x - ctx.px[0], p.y - ctx.px[1]);
    if (!best || d < best.d) best = { g, d };
  }
  if (!best) return [1, 0];
  const tau = normalize(cross3(axis, sub(best.g, ctx.origin)));
  const a = projectPoint(ctx.cam, best.g);
  const b = projectPoint(ctx.cam, add(best.g, mul(tau, radius * 0.05)));
  return unit2([b.x - a.x, b.y - a.y], [1, 0]);
}

const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** How far the entity has been moved (a world vector): along an axis, or over a plane. Snapping moves it in whole steps from where it was. */
export function dragMoveDelta(ctx: DragContext, px: [number, number], snap: Snapping): Vec3 {
  const ray = rayAt(ctx.cam, px[0], px[1]);
  if (ctx.handle === 'body' || ctx.handle === 'slide') {
    const t0 = rayPlane(ctx.ray, ctx.origin, ctx.plane);
    const t1 = rayPlane(ray, ctx.origin, ctx.plane);
    if (t0 === undefined || t1 === undefined) return [0, 0, 0];
    const d = sub(add(ray.origin, mul(ray.dir, t1)), add(ctx.ray.origin, mul(ctx.ray.dir, t0)));
    const clipped: Vec3 = [clamp(d[0], FAR), clamp(d[1], FAR), clamp(d[2], FAR)];
    const ground = ctx.plane[1] === 1;
    return [snapTo(clipped[0], snap.grid), ground ? 0 : snapTo(clipped[1], snap.grid), snapTo(clipped[2], snap.grid)];
  }
  const a = AXES[axisOf(ctx.handle)];
  const s0 = closestOnLine(ctx.origin, a, ctx.ray);
  const s1 = closestOnLine(ctx.origin, a, ray);
  if (s0 === undefined || s1 === undefined) return [0, 0, 0];
  return mul(a, snapTo(clamp(s1 - s0, FAR), snap.grid));
}

/** How near to a joint a limb may be taken hold of and still turn with the pointer (CSS pixels): any nearer, a small move would be half a turn. */
const LEAST_ARM = 14;

/** The turn that keeps the point where a limb was taken hold of under the pointer: about `axis`, the line from the joint to the eye. */
function swing(ctx: DragContext, axis: Vec3, px: [number, number]): number {
  const onPlane = (ray: Ray): Vec3 | undefined => {
    const t = rayPlane(ray, ctx.origin, axis);
    return t === undefined ? undefined : sub(add(ray.origin, mul(ray.dir, t)), ctx.origin);
  };
  const [from, to] = [onPlane(ctx.ray), onPlane(rayAt(ctx.cam, px[0], px[1]))];
  if (!from || !to) return 0;
  const arm = Math.max((ctx.unit * LEAST_ARM) / GIZMO_PX, Math.hypot(from[0], from[1], from[2]));
  const start = mul(normalize(from, mul(ctx.cam.up, -1)), arm);
  const now = add(start, sub(to, from));
  return Math.atan2(dot(axis, cross3(start, now)), dot(start, now));
}

/** The turn a ring drag amounts to: about which world axis, and by how many radians. */
export function dragTurn(ctx: DragContext, px: [number, number], snap: Snapping): { axis: Vec3; angle: number } {
  const step = (snap.degrees * Math.PI) / 180;
  if (ctx.handle === 'swing') {
    const toEye = normalize(sub(ctx.cam.eye, ctx.origin));
    return { axis: toEye, angle: snapTo(swing(ctx, toEye, px), step) };
  }
  const axis = AXES[axisOf(ctx.handle)];
  const angle = dot2([px[0] - ctx.px[0], px[1] - ctx.px[1]], ctx.tangent) / RING_PX;
  return { axis, angle: snapTo(angle, step) };
}

/** The factors a scale drag multiplies the three scales by (only the axis that was grabbed changes, or all three for the middle). */
export function dragFactors(ctx: DragContext, px: [number, number]): Vec3 {
  if (ctx.handle === 'scale-all') {
    const f = Math.max(MIN_FACTOR, 1 + dot2([px[0] - ctx.px[0], px[1] - ctx.px[1]], [Math.SQRT1_2, -Math.SQRT1_2]) / 150);
    return [f, f, f];
  }
  const i = axisOf(ctx.handle);
  const a = qRotate(ctx.rotation, AXES[i]);
  const o = projectPoint(ctx.cam, ctx.origin);
  const tip = projectPoint(ctx.cam, add(ctx.origin, mul(a, ctx.unit)));
  const dir = unit2([tip.x - o.x, tip.y - o.y], [0, -1]);
  const from = dot2([ctx.px[0] - o.x, ctx.px[1] - o.y], dir);
  const d0 = Math.abs(from) < 10 ? 10 : from;
  const f = Math.max(MIN_FACTOR, dot2([px[0] - o.x, px[1] - o.y], dir) / d0);
  const out: [number, number, number] = [1, 1, 1];
  out[i] = f;
  return out;
}

/** The direction a light is turned to when the pointer is at `px`: toward where its ray meets the sphere around the light. */
export function dragAim(ctx: DragContext, px: [number, number]): Vec3 {
  const ray = rayAt(ctx.cam, px[0], px[1]);
  const t = raySphere(ray, ctx.origin, ctx.unit);
  let hit: Vec3;
  if (t !== undefined) {
    hit = add(ray.origin, mul(ray.dir, t));
  } else {
    // The pointer is off the sphere: aim at the point of the ray that is nearest the middle.
    const tc = Math.max(0, dot(sub(ctx.origin, ray.origin), ray.dir));
    hit = add(ray.origin, mul(ray.dir, tc));
  }
  return normalize(sub(hit, ctx.origin), ctx.direction);
}

// -- what a drag changes -------------------------------------------------------------------------------

/** The entity's transform in the world after a move, a turn or a scale drag (the values the tool does not change stay as they were). */
export function dragWorld(ctx: DragContext, tool: 'move' | 'rotate' | 'scale', start: T3, px: [number, number], snap: Snapping): T3 {
  if (tool === 'move') return { ...start, position: add(start.position, dragMoveDelta(ctx, px, snap)) };
  if (tool === 'rotate') {
    const { axis, angle } = dragTurn(ctx, px, snap);
    return { ...start, rotation: qMul(qAxisAngle(axis, angle), start.rotation) };
  }
  const f = dragFactors(ctx, px);
  let scale: Vec3 = [start.scale[0] * f[0], start.scale[1] * f[1], start.scale[2] * f[2]];
  if (snap.scale > 0) {
    const keep = (v: number, was: number, changed: boolean): number => {
      if (!changed) return v;
      const s = snapTo(v, snap.scale);
      return s === 0 ? (was < 0 ? -snap.scale : snap.scale) : s;
    };
    scale = [keep(scale[0], start.scale[0], f[0] !== 1), keep(scale[1], start.scale[1], f[1] !== 1), keep(scale[2], start.scale[2], f[2] !== 1)];
  }
  return { ...start, scale };
}

const round = (v: number, places: number): number => {
  const f = 10 ** places;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
};

/** Values of an entity's Transform3D (the names the project uses). */
export interface TransformPatch3 {
  position?: [number, number, number];
  rotation?: [number, number, number, number];
  scale?: [number, number, number];
}

/** The change to the entity's Transform3D that a drag amounts to: only what the tool changed, in the entity's own (local) values. */
export function transformPatch3(tool: 'move' | 'rotate' | 'scale', parent: T3 | undefined, end: T3): TransformPatch3 {
  const local = toLocal3(parent, end);
  if (tool === 'move') return { position: [round(local.position[0], 3), round(local.position[1], 3), round(local.position[2], 3)] };
  if (tool === 'rotate') {
    const q = qNormalize(local.rotation);
    const s = q[3] < 0 ? -1 : 1;
    return { rotation: [round(q[0] * s, 6), round(q[1] * s, 6), round(q[2] * s, 6), round(q[3] * s, 6)] };
  }
  return { scale: [round(local.scale[0], 4), round(local.scale[1], 4), round(local.scale[2], 4)] };
}

/** `local` with the values of a patch put in (the patch is what the project will hold, so the picture can show it before it is committed). */
export function withPatch3(local: T3, patch: TransformPatch3): T3 {
  return {
    position: patch.position ?? local.position,
    rotation: patch.rotation ? qNormalize(patch.rotation) : local.rotation,
    scale: patch.scale ?? local.scale,
  };
}

/**
 * Two transforms that hold the same values (a rotation is the same turn with either sign). `rounded`: the same once both are rounded the way a
 * patch rounds (3 decimals for places, 6 for rotations, 4 for scales), which is how a drag that ends where it began is told from one that moved.
 */
export function sameTransform3(a: T3, b: T3, rounded = false): boolean {
  const eps = rounded ? { position: 5.1e-4, rotation: 1.1e-6, scale: 5.1e-5 } : { position: 1e-9, rotation: 1e-9, scale: 1e-9 };
  const same = (p: readonly number[], q: readonly number[], e: number): boolean => p.every((v, i) => Math.abs(v - (q[i] as number)) < e);
  const sign = a.rotation[3] * b.rotation[3] < 0 ? -1 : 1;
  return (
    same(a.position, b.position, eps.position) &&
    same(a.scale, b.scale, eps.scale) &&
    same(
      a.rotation,
      b.rotation.map((v) => v * sign),
      eps.rotation,
    )
  );
}
