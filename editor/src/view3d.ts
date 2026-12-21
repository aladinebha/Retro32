/**
 * The 3D viewport's camera: an orbit camera that looks at a point from a distance, and the maths between the screen and the
 * world. Lengths on the screen are CSS pixels from the top-left of the viewport; the world is the project's own units, y up, as
 * in the game. None of this is part of the project.
 */
import type { Vec3 } from './math.ts';
import { add, cross, dot, length, lookAt, type Mat4, mul, normalize, perspective, type Ray, sub, UP } from './math3d.ts';
import type { Size } from './view2d.ts';

export interface View3 {
  /** The world point that is looked at, and that the camera turns around. */
  target: Vec3;
  /** Radians about +y: 0 puts the camera on the +z side of the target, looking toward -z, as the game's camera looks by default. */
  yaw: number;
  /** Radians above the horizon (negative: below it). */
  pitch: number;
  /** From the camera to the target. */
  distance: number;
  /** The vertical field of view in radians. */
  fovY: number;
}

export const DEFAULT_FOV = Math.PI / 3;
export const MAX_PITCH = (89 * Math.PI) / 180;
export const MIN_DISTANCE = 0.25;
export const MAX_DISTANCE = 4000;
/** Radians of turn for one CSS pixel of dragging. */
export const ORBIT_SPEED = 0.008;

export const DEFAULT_VIEW: View3 = { target: [0, 0, 0], yaw: 0.6, pitch: 0.45, distance: 14, fovY: DEFAULT_FOV };

export const clampDistance = (d: number): number => (Number.isFinite(d) ? Math.min(MAX_DISTANCE, Math.max(MIN_DISTANCE, d)) : DEFAULT_VIEW.distance);
export const clampPitch = (p: number): number => (Number.isFinite(p) ? Math.min(MAX_PITCH, Math.max(-MAX_PITCH, p)) : 0);
export const wrapAngle = (a: number): number => {
  const t = Math.PI * 2;
  const r = (((a + Math.PI) % t) + t) % t;
  return r - Math.PI;
};

export function eyeOf(v: View3): Vec3 {
  const c = Math.cos(v.pitch);
  return add(v.target, mul([c * Math.sin(v.yaw), Math.sin(v.pitch), c * Math.cos(v.yaw)], v.distance));
}

export interface Basis {
  right: Vec3;
  up: Vec3;
  forward: Vec3;
}

export function basisOf(v: View3): Basis {
  const forward = normalize(sub(v.target, eyeOf(v)));
  const right = normalize(cross(forward, UP), [1, 0, 0]);
  return { right, up: cross(right, forward), forward };
}

/** How near and far the camera sees: tied to the distance, so that a large scene and a close look at a small thing both keep their depth. */
export function clipPlanes(v: View3): { near: number; far: number } {
  return { near: Math.min(1, Math.max(0.02, v.distance / 200)), far: Math.max(300, v.distance * 100) };
}

/** The view and projection matrices of the packet for this camera, for a picture of this shape. */
export function matrices(v: View3, aspect: number): { view: Mat4; projection: Mat4 } {
  const { near, far } = clipPlanes(v);
  return { view: lookAt(eyeOf(v), v.target, UP), projection: perspective(v.fovY, aspect, near, far) };
}

// -- the camera on a screen --------------------------------------------------------------------------------

/** A view fixed to a screen size: everything the maths between the world and the screen needs, worked out once. */
export interface Cam extends Basis {
  view: View3;
  eye: Vec3;
  size: Size;
  /** The width over the height of the picture the projection is made for (the shape of what the renderer draws). */
  aspect: number;
  /** tan(fovY / 2). */
  tan: number;
  near: number;
  far: number;
}

export function cameraOf(view: View3, size: Size, aspect: number = size.width / Math.max(1, size.height)): Cam {
  return { ...basisOf(view), view, eye: eyeOf(view), size, aspect: aspect > 0 ? aspect : 1, tan: Math.tan(view.fovY / 2), ...clipPlanes(view) };
}

export interface Projected {
  /** CSS pixels from the top-left of the viewport. */
  x: number;
  y: number;
  /** How far in front of the camera, along its view direction. */
  depth: number;
  /** In front of the camera's near plane (otherwise x and y do not mean anything). */
  front: boolean;
}

export function projectPoint(cam: Cam, p: Vec3): Projected {
  const rel = sub(p, cam.eye);
  const depth = dot(rel, cam.forward);
  const front = depth > cam.near;
  const d = front ? depth : Math.max(depth, 1e-6);
  const nx = dot(rel, cam.right) / (d * cam.tan * cam.aspect);
  const ny = dot(rel, cam.up) / (d * cam.tan);
  return { x: (nx * 0.5 + 0.5) * cam.size.width, y: (0.5 - ny * 0.5) * cam.size.height, depth, front };
}

/** The ray through a screen point. */
export function rayAt(cam: Cam, sx: number, sy: number): Ray {
  const nx = (sx / Math.max(1, cam.size.width)) * 2 - 1;
  const ny = 1 - (sy / Math.max(1, cam.size.height)) * 2;
  const dir = normalize(add(cam.forward, add(mul(cam.right, nx * cam.tan * cam.aspect), mul(cam.up, ny * cam.tan))));
  return { origin: cam.eye, dir };
}

/** The world length that one CSS pixel covers at `depth` in front of the camera. */
export const pixelSize = (cam: Cam, depth: number): number => (2 * Math.max(depth, cam.near) * cam.tan) / Math.max(1, cam.size.height);

/** The part of the segment `a`–`b` that is in front of the near plane, or undefined when none is. */
export function clipSegment(cam: Cam, a: Vec3, b: Vec3): [Vec3, Vec3] | undefined {
  const da = dot(sub(a, cam.eye), cam.forward) - cam.near;
  const db = dot(sub(b, cam.eye), cam.forward) - cam.near;
  if (da <= 0 && db <= 0) return undefined;
  if (da > 0 && db > 0) return [a, b];
  const t = da / (da - db);
  const cut: Vec3 = add(a, mul(sub(b, a), t));
  return da > 0 ? [a, cut] : [cut, b];
}

/** The segment `a`–`b` on the screen as [x1, y1, x2, y2], cut at the near plane; undefined when it is all behind the camera. */
export function segmentOnScreen(cam: Cam, a: Vec3, b: Vec3): [number, number, number, number] | undefined {
  const s = clipSegment(cam, a, b);
  if (!s) return undefined;
  const p = projectPoint(cam, s[0]);
  const q = projectPoint(cam, s[1]);
  return [p.x, p.y, q.x, q.y];
}

// -- moving the camera ----------------------------------------------------------------------------------

/** A drag of (dx, dy) CSS pixels turns the camera around the target: the scene follows the pointer. */
export function orbitBy(v: View3, dx: number, dy: number): View3 {
  return { ...v, yaw: wrapAngle(v.yaw - dx * ORBIT_SPEED), pitch: clampPitch(v.pitch + dy * ORBIT_SPEED) };
}

/** A drag of (dx, dy) CSS pixels slides the scene with the pointer: the point of the target's depth that was under the pointer stays under it. */
export function panView(v: View3, size: Size, dx: number, dy: number): View3 {
  const b = basisOf(v);
  const unit = (2 * v.distance * Math.tan(v.fovY / 2)) / Math.max(1, size.height);
  return { ...v, target: add(v.target, add(mul(b.right, -dx * unit), mul(b.up, dy * unit))) };
}

/** Moves the camera toward the target (`factor` < 1) or away from it (> 1). */
export function zoomView(v: View3, factor: number): View3 {
  return { ...v, distance: clampDistance(v.distance * (Number.isFinite(factor) && factor > 0 ? factor : 1)) };
}

/**
 * Two fingers: the distance between them sets how far the camera is (spreading brings the scene closer) and their middle slides the
 * scene. `start` is the view when the second finger came down and where the fingers were; `now` is where they are.
 */
export function pinchView(
  start: { view: View3; a: readonly [number, number]; b: readonly [number, number] },
  now: { a: readonly [number, number]; b: readonly [number, number] },
  size: Size,
): View3 {
  const d0 = Math.hypot(start.a[0] - start.b[0], start.a[1] - start.b[1]);
  const d1 = Math.hypot(now.a[0] - now.b[0], now.a[1] - now.b[1]);
  const factor = d0 < 1 || d1 < 1 ? 1 : d0 / d1;
  const zoomed = zoomView(start.view, factor);
  const dx = (now.a[0] + now.b[0]) / 2 - (start.a[0] + start.b[0]) / 2;
  const dy = (now.a[1] + now.b[1]) / 2 - (start.a[1] + start.b[1]) / 2;
  return panView(zoomed, size, dx, dy);
}

/** The view that shows a sphere as large as fits, from the direction the camera already looks from. */
export function fitSphere(v: View3, centre: Vec3, radius: number, aspect: number): View3 {
  const half = Math.atan(Math.tan(v.fovY / 2) * Math.min(1, aspect > 0 ? aspect : 1));
  return { ...v, target: centre, distance: clampDistance((Math.max(radius, 0.05) / Math.sin(half)) * 1.15) };
}

/** The orbit view that looks the way a camera at `eye` looking at `target` does (the game's camera). */
export function viewFromEye(eye: Vec3, target: Vec3, fovY: number): View3 {
  let d = sub(eye, target);
  let dist = length(d);
  if (dist < 1e-6) {
    d = [0, 0, 1];
    dist = 1;
  }
  return {
    target,
    yaw: Math.atan2(d[0], d[2]),
    pitch: clampPitch(Math.asin(Math.max(-1, Math.min(1, d[1] / dist)))),
    distance: clampDistance(dist),
    fovY: Number.isFinite(fovY) && fovY > 0.05 && fovY < 3 ? fovY : DEFAULT_FOV,
  };
}

export const PRESET_VIEWS = {
  top: { yaw: 0, pitch: MAX_PITCH },
  front: { yaw: 0, pitch: 0 },
  side: { yaw: Math.PI / 2, pitch: 0 },
} as const;

/**
 * The world axes that "right" and "away from me" on the screen are nearest to, as signed unit vectors on the ground: what the arrow
 * keys move an entity along, so that Right is to the right of the screen whichever way the camera is turned.
 */
export function groundAxes(v: View3): { right: Vec3; away: Vec3 } {
  const b = basisOf(v);
  const ground = (a: Vec3): Vec3 => [a[0], 0, a[2]];
  const sign = (n: number): number => (n < 0 ? -1 : 1);
  const r = ground(b.right);
  const right: Vec3 = Math.abs(r[0]) >= Math.abs(r[2]) ? [sign(r[0]), 0, 0] : [0, 0, sign(r[2])];
  const f = length(ground(b.forward)) >= 0.3 ? ground(b.forward) : ground(b.up);
  const away: Vec3 = right[0] !== 0 ? [0, 0, sign(f[2])] : [sign(f[0]), 0, 0];
  return { right, away };
}

/** The grid the viewport draws on the floor, and moves in when snapping is on: 0.25, 0.5, 1, 2, 5, ... world units, wide enough to read at this distance. */
export function gridStep3(distance: number): number {
  const steps = [0.25, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
  const want = distance / 30;
  return steps.find((s) => s >= want) ?? 1000;
}
