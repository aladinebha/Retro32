/**
 * What the 3D viewport knows about the scene, worked out from the project's own data: where each entity is in the world (the
 * same composition the engine uses), the shapes it covers (the triangles of its mesh, its collider, its camera and light), which
 * entity is under a point of the screen, and the box that holds everything. Everything is a plain function of the project and
 * the pointer, so it is tested without a browser; the tests also compare it with the engine's own numbers.
 *
 * Coordinates: the world is in the project's units, y up, right-handed; angles are radians.
 */
import { bonesOfBodies } from '@retro32/commands';
import type { MeshData } from '@retro32/renderer/resources';
import { bentCorners } from '@retro32/runtime';
import type { Quat, Vec3 } from './math.ts';
import {
  AXES,
  add,
  dot,
  type Mat4,
  mul,
  mulElem,
  normalize,
  qConjugate,
  qMul,
  qNormalize,
  qRotate,
  type Ray,
  rayBox,
  raySphere,
  rayTriangle,
  sub,
  transformPoint,
  trs,
} from './math3d.ts';
import type { EntityView, SceneView } from './project-view.ts';
import { previewOf } from './view-project.ts';
import { type Cam, clipSegment, projectPoint, rayAt } from './view3d.ts';

const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const triple = (v: unknown, fallback: Vec3): Vec3 =>
  Array.isArray(v) && v.length >= 3 ? [num(v[0], fallback[0]), num(v[1], fallback[1]), num(v[2], fallback[2])] : fallback;

// -- transforms ----------------------------------------------------------------------------------------

/** A 3D transform: where, how turned (a unit quaternion) and how scaled. */
export interface T3 {
  position: Vec3;
  rotation: Quat;
  scale: Vec3;
}

export const T3_IDENTITY: T3 = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };

/** The entity's own (local) transform, or undefined when it has no Transform3D. A rotation that is not a rotation (all zeros) is no turn. */
export function localOf3(components: { [name: string]: unknown }): T3 | undefined {
  if (components.Transform3D === undefined) return undefined;
  const t = obj(components.Transform3D);
  const r =
    Array.isArray(t.rotation) && t.rotation.length >= 4
      ? ([num(t.rotation[0], 0), num(t.rotation[1], 0), num(t.rotation[2], 0), num(t.rotation[3], 1)] as const)
      : undefined;
  return { position: triple(t.position, [0, 0, 0]), rotation: r ? qNormalize(r) : [0, 0, 0, 1], scale: triple(t.scale, [1, 1, 1]) };
}

/** The transform of a child in the world, given its parent's in the world (the engine's `compose3d`). */
export function compose3(parent: T3, local: T3): T3 {
  return {
    position: add(parent.position, qRotate(parent.rotation, mulElem(local.position, parent.scale))),
    rotation: qMul(parent.rotation, local.rotation),
    scale: mulElem(parent.scale, local.scale),
  };
}

const over = (a: number, b: number, whenZero: number): number => (b === 0 ? whenZero : a / b);

/** The local transform that, under `parent`, puts an entity at `world`; the world transform itself when there is no parent. */
export function toLocal3(parent: T3 | undefined, world: T3): T3 {
  if (!parent) return world;
  const d = qRotate(qConjugate(parent.rotation), sub(world.position, parent.position));
  return {
    position: [over(d[0], parent.scale[0], 0), over(d[1], parent.scale[1], 0), over(d[2], parent.scale[2], 0)],
    rotation: qMul(qConjugate(parent.rotation), world.rotation),
    scale: [
      over(world.scale[0], parent.scale[0], world.scale[0]),
      over(world.scale[1], parent.scale[1], world.scale[1]),
      over(world.scale[2], parent.scale[2], world.scale[2]),
    ],
  };
}

const MAX_DEPTH = 256;

/** The world transform of every entity of the scene that has a Transform3D. A parent without a Transform3D does not move its children. */
export function worldTransforms3(scene: SceneView, override?: ReadonlyMap<number, T3>): Map<number, T3> {
  const byId = new Map(scene.entities.map((e) => [e.id, e]));
  const done = new Map<number, T3 | null>();
  const world = (id: number, depth: number): T3 | undefined => {
    const known = done.get(id);
    if (known !== undefined) return known ?? undefined;
    const e = byId.get(id);
    const local = e ? (override?.get(id) ?? localOf3(e.components)) : undefined;
    if (!e || !local) {
      done.set(id, null);
      return undefined;
    }
    // Set before looking at the parent, so that a parent that loops back to this entity ends the chain here.
    done.set(id, null);
    const parent = e.parent !== undefined && depth < MAX_DEPTH ? world(e.parent, depth + 1) : undefined;
    const w = parent ? compose3(parent, local) : local;
    done.set(id, w);
    return w;
  };
  const out = new Map<number, T3>();
  for (const e of scene.entities) {
    const w = world(e.id, 0);
    if (w) out.set(e.id, w);
  }
  return out;
}

export const matrixOf = (t: T3): Mat4 => trs(t.position, t.rotation, t.scale);

// -- meshes ----------------------------------------------------------------------------------------------

/** What the viewport needs of a mesh to pick it: its vertex positions, its triangles and the box that holds it. */
export interface MeshShape {
  /** x, y, z of every vertex, one after the other. */
  positions: ArrayLike<number>;
  /** Three vertex numbers per triangle. */
  indices: ArrayLike<number>;
  min: Vec3;
  max: Vec3;
  /** For one that bends with bones: how. */
  bends?: { data: MeshData; joints: readonly string[] };
}

export type MeshLookup = (assetId: string) => MeshShape | undefined;

/** The ray, in the local space of an entity, that matches `ray` in the world; undefined when the entity has no size on one axis. */
export function localRay(world: T3, ray: Ray): Ray | undefined {
  if (world.scale.some((s) => Math.abs(s) < 1e-9)) return undefined;
  const inv = qConjugate(world.rotation);
  const un = (v: Vec3): Vec3 => {
    const r = qRotate(inv, v);
    return [r[0] / world.scale[0], r[1] / world.scale[1], r[2] / world.scale[2]];
  };
  // The distance along the ray is the same in both spaces (the map is linear), so the direction is not normalised.
  return { origin: un(sub(ray.origin, world.position)), dir: un(ray.dir) };
}

/** The box around points; one without a size when there are none. */
export function boxAround(positions: ArrayLike<number>): { min: Vec3; max: Vec3 } {
  if (positions.length === 0) return { min: [0, 0, 0], max: [0, 0, 0] };
  const min: [number, number, number] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const max: [number, number, number] = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (let i = 0; i < positions.length; i++) {
    const [k, v] = [i % 3, positions[i] as number];
    if (v < (min[k] as number)) min[k] = v;
    if (v > (max[k] as number)) max[k] = v;
  }
  return { min, max };
}

/** The distance along `ray` where it first meets the mesh (as placed by `world`), or undefined. The box of the mesh is tried first. */
export function rayMesh(shape: MeshShape, world: T3, ray: Ray): number | undefined {
  const local = localRay(world, ray);
  if (!local) return undefined;
  const pad = 1e-6;
  const boxHit = rayBoxUnnormalised(
    local,
    [shape.min[0] - pad, shape.min[1] - pad, shape.min[2] - pad],
    [shape.max[0] + pad, shape.max[1] + pad, shape.max[2] + pad],
  );
  if (boxHit === undefined) return undefined;
  const p = shape.positions;
  const idx = shape.indices;
  const at = (i: number): Vec3 => [p[i * 3] as number, p[i * 3 + 1] as number, p[i * 3 + 2] as number];
  let best: number | undefined;
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const t = rayTriangleUnnormalised(local, at(idx[i] as number), at(idx[i + 1] as number), at(idx[i + 2] as number));
    if (t !== undefined && (best === undefined || t < best)) best = t;
  }
  return best;
}

// The local ray's direction is not a unit vector, which the tests of `math3d` assume; these two scale it out and back.
function rayBoxUnnormalised(ray: Ray, min: Vec3, max: Vec3): number | undefined {
  const l = Math.hypot(ray.dir[0], ray.dir[1], ray.dir[2]);
  if (l < 1e-12) return undefined;
  const t = rayBox({ origin: ray.origin, dir: [ray.dir[0] / l, ray.dir[1] / l, ray.dir[2] / l] }, min, max);
  return t === undefined ? undefined : t / l;
}

function rayTriangleUnnormalised(ray: Ray, a: Vec3, b: Vec3, c: Vec3): number | undefined {
  const l = Math.hypot(ray.dir[0], ray.dir[1], ray.dir[2]);
  if (l < 1e-12) return undefined;
  const t = rayTriangle({ origin: ray.origin, dir: [ray.dir[0] / l, ray.dir[1] / l, ray.dir[2] / l] }, a, b, c);
  return t === undefined ? undefined : t / l;
}

/** The eight corners of a box `[min, max]` in the local space of `world`, in the world. */
export function boxCorners(world: T3, min: Vec3, max: Vec3): Vec3[] {
  const m = matrixOf(world);
  const out: Vec3[] = [];
  for (let i = 0; i < 8; i++) out.push(transformPoint(m, [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]]));
  return out;
}

/** The twelve edges of a box, as pairs of indexes into `boxCorners`. */
export const BOX_EDGES: readonly (readonly [number, number])[] = [
  [0, 1],
  [2, 3],
  [4, 5],
  [6, 7],
  [0, 2],
  [1, 3],
  [4, 6],
  [5, 7],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
];

// -- what an entity covers ---------------------------------------------------------------------------

export type ColliderGeo3 = { kind: 'box'; centre: Vec3; half: Vec3; trigger: boolean } | { kind: 'sphere'; centre: Vec3; radius: number; trigger: boolean };

/** A collider is at the entity's world position plus its offset; the entity's rotation and scale do not change it (the engine's rule). */
export function colliderOf3(e: EntityView, world: T3 | undefined): ColliderGeo3 | undefined {
  if (e.components.Collider3D === undefined) return undefined;
  const c = obj(e.components.Collider3D);
  const centre = add(world?.position ?? [0, 0, 0], triple(c.offset, [0, 0, 0]));
  const trigger = c.trigger === true;
  if (c.shape === 'sphere') return { kind: 'sphere', centre, radius: Math.max(0.001, num(c.radius, 0.5)), trigger };
  const size = triple(c.size, [1, 1, 1]);
  return { kind: 'box', centre, half: [Math.max(0.0005, size[0] / 2), Math.max(0.0005, size[1] / 2), Math.max(0.0005, size[2] / 2)], trigger };
}

export interface CameraGeo {
  eye: Vec3;
  target: Vec3;
  fovY: number;
  near: number;
  far: number;
  /** The entity it follows, if any: then the camera is where that entity is plus its offset, and the entity's own transform does not matter. */
  follow: number | undefined;
  offset: Vec3;
  /** The one the game looks through: the Camera3D with the lowest id. */
  active: boolean;
}

/** The engine's rule for where a camera is and what it looks at (`compute_view3d`). */
export function cameraOf3(e: EntityView, world: ReadonlyMap<number, T3>, active: boolean): CameraGeo | undefined {
  if (e.components.Camera3D === undefined) return undefined;
  const c = obj(e.components.Camera3D);
  const own = world.get(e.id) ?? T3_IDENTITY;
  const follow = typeof c.follow === 'number' ? c.follow : undefined;
  const followed = follow === undefined ? undefined : world.get(follow);
  const offset = triple(c.offset, [0, 4, 8]);
  const look = triple(c.lookOffset, [0, 1, 0]);
  const eye = followed ? add(followed.position, offset) : own.position;
  const target = followed ? add(followed.position, look) : add(own.position, qRotate(own.rotation, [0, 0, -1]));
  return {
    eye,
    target,
    fovY: (num(c.fovY, 60) * Math.PI) / 180,
    near: num(c.near, 0.1),
    far: num(c.far, 100),
    follow: followed ? follow : undefined,
    offset,
    active,
  };
}

/** What the engine uses when a project has no Camera3D: a camera at (0, 3, 8) looking at the middle of the world. */
export const DEFAULT_CAMERA: CameraGeo = {
  eye: [0, 3, 8],
  target: [0, 0, 0],
  fovY: Math.PI / 3,
  near: 0.1,
  far: 100,
  follow: undefined,
  offset: [0, 4, 8],
  active: true,
};

export interface LightGeo {
  /** Where the helper is drawn: the entity's position when it has one, else above the middle of the world. */
  at: Vec3;
  /** The way the light travels (a unit vector). */
  direction: Vec3;
  /** The entity has a Transform3D of its own (a light shines the same wherever it stands). */
  placed: boolean;
  /** It is a lamp: how far it shines, and how wide in radians when it does not shine to all sides. */
  lamp?: { range: number; cone: number | undefined } | undefined;
}

/** Where the helper of a light without a position is drawn. */
export const LIGHT_HOME: Vec3 = [0, 4, 0];

export function lightOf3(e: EntityView, world: T3 | undefined): LightGeo | undefined {
  if (e.components.Light === undefined) return undefined;
  const l = obj(e.components.Light);
  const at = world ? world.position : LIGHT_HOME;
  const lit = l.kind === 'lamp';
  // A lamp of the 2D part of a scene.
  if (lit && !world) return undefined;
  const direction = normalize(triple(l.direction, lit ? [0, -1, 0] : [-0.4, -1, -0.3]), [0, -1, 0]);
  if (!lit) return { at, direction, placed: world !== undefined };
  const cone = Number(l.cone ?? 360);
  // A lamp turns with its entity; the sun does not.
  const lamp = { range: Number(l.range ?? 8), cone: cone < 360 ? (cone * Math.PI) / 180 : undefined };
  return { at, direction: world ? qRotate(world.rotation, direction) : direction, placed: true, lamp };
}

/** One entity as the viewport sees it. */
export interface Visual3 {
  id: number;
  /** In the world; the identity for a light or camera without a Transform3D. */
  world: T3;
  /** The entity has a Transform3D, so a gizmo can change where it is. */
  placed: boolean;
  /** `at` is where its shape stands: with the entity, or in the world itself for one that is bent by its bones. */
  mesh: { shape: MeshShape; visible: boolean; at: T3 } | undefined;
  collider: ColliderGeo3 | undefined;
  camera: CameraGeo | undefined;
  light: LightGeo | undefined;
  /** A bone of a character: it has lines of its own (`bones3d.ts`), and no marker. */
  bone?: boolean;
}

/** A change that is being dragged and is not committed yet, applied to the entity's values for the helpers that are worked out from them. */
export interface Preview3 {
  entity: number;
  component: string;
  value: { [key: string]: unknown };
  others?: readonly { entity: number; value: { [key: string]: unknown } }[];
}

/** A mesh as it stands in the world, or bent by its bones. One that lacks a bone is not drawn, and stands as it was made. */
function placed(shape: MeshShape, at: T3, bones: readonly (T3 | undefined)[] | undefined): { shape: MeshShape; at: T3 } {
  if (!shape.bends || !bones?.every((b) => b !== undefined)) return { shape, at };
  const positions = bentCorners(shape.bends.data, bones);
  return { shape: { ...shape, positions, ...boxAround(positions) }, at: T3_IDENTITY };
}

/** Every entity of the scene that has something to show in 3D: a transform, a camera or a light. */
export function visualsOf3(scene: SceneView, world: ReadonlyMap<number, T3>, meshes: MeshLookup, preview?: Preview3): Visual3[] {
  const out: Visual3[] = [];
  const view = (e: EntityView): EntityView => {
    const value = previewOf(preview, e.id);
    if (!preview || !value || e.components[preview.component] === undefined) return e;
    return { ...e, components: { ...e.components, [preview.component]: { ...obj(e.components[preview.component]), ...value } } };
  };
  const shapeOf = (e: EntityView): MeshShape | undefined => {
    const { mesh } = obj(e.components.MeshRenderer);
    return typeof mesh === 'string' ? meshes(mesh) : undefined;
  };
  const bones = bonesOfBodies(scene.entities, (e) => shapeOf(e)?.bends?.joints);
  const activeCamera = Math.min(...scene.entities.filter((e) => e.components.Camera3D !== undefined).map((e) => e.id));
  for (const raw of scene.entities) {
    const e = view(raw);
    const w = world.get(e.id);
    const camera = cameraOf3(e, world, e.id === activeCamera);
    const light = lightOf3(e, w);
    if (!w && !camera && !light) continue;
    const m = obj(e.components.MeshRenderer);
    const shape = shapeOf(e);
    out.push({
      id: e.id,
      world: w ?? T3_IDENTITY,
      placed: w !== undefined,
      mesh: shape
        ? {
            ...placed(
              shape,
              w ?? T3_IDENTITY,
              bones.get(e.id)?.map((b) => world.get(b)),
            ),
            visible: m.visible !== false,
          }
        : undefined,
      collider: colliderOf3(e, w),
      camera,
      light,
      ...(e.components.Bone !== undefined ? { bone: true } : {}),
    });
  }
  return out;
}

/** The camera the game looks through: the Camera3D with the lowest id, or the engine's default when there is none. */
export const gameCameraOf = (visuals: readonly Visual3[]): CameraGeo => visuals.find((v) => v.camera?.active)?.camera ?? DEFAULT_CAMERA;

// -- the lines that show an entity -----------------------------------------------------------------------------

export type Seg3 = readonly [Vec3, Vec3];

/** A circle of `radius` around `centre` in the plane perpendicular to `axis` (0 = x, 1 = y, 2 = z), as `sides` segments. */
export function circleSegments(centre: Vec3, radius: number, axis: 0 | 1 | 2, sides = 24): Seg3[] {
  const at = (i: number): Vec3 => {
    const a = (i / sides) * Math.PI * 2;
    const c = Math.cos(a) * radius;
    const s = Math.sin(a) * radius;
    const d: Vec3 = axis === 0 ? [0, c, s] : axis === 1 ? [c, 0, s] : [c, s, 0];
    return add(centre, d);
  };
  return Array.from({ length: sides }, (_, i) => [at(i), at(i + 1)] as const);
}

export function boxSegments(world: T3, min: Vec3, max: Vec3): Seg3[] {
  const c = boxCorners(world, min, max);
  return BOX_EDGES.map(([a, b]) => [c[a] as Vec3, c[b] as Vec3] as const);
}

/** The frustum of a camera as it would draw in the world: from the eye to a rectangle `depth` in front of it, a triangle above that, and a line to the point looked at. */
export function frustumSegments(cam: CameraGeo, aspect: number, depth: number): Seg3[] {
  const f = normalize(sub(cam.target, cam.eye));
  const side = normalize(cross3(f, [0, 1, 0]), [1, 0, 0]);
  const up = cross3(side, f);
  const hh = Math.tan(cam.fovY / 2) * depth;
  const hw = hh * aspect;
  const centre = add(cam.eye, mul(f, depth));
  const corner = (sx: number, sy: number): Vec3 => add(centre, add(mul(side, sx * hw), mul(up, sy * hh)));
  const [a, b, c, d] = [corner(-1, 1), corner(1, 1), corner(1, -1), corner(-1, -1)];
  const apex = add(centre, mul(up, hh * 1.45));
  return [
    [cam.eye, a],
    [cam.eye, b],
    [cam.eye, c],
    [cam.eye, d],
    [a, b],
    [b, c],
    [c, d],
    [d, a],
    [corner(-0.55, 1), apex],
    [apex, corner(0.55, 1)],
  ];
}

const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The arrow that shows the way a light shines: from `at` along the direction, with a head. `length` is in world units. */
export function arrowSegments(at: Vec3, direction: Vec3, length: number): Seg3[] {
  const tip = add(at, mul(direction, length));
  const side = normalize(cross3(direction, Math.abs(direction[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]), [1, 0, 0]);
  const up = cross3(side, direction);
  const back = add(tip, mul(direction, -length * 0.22));
  const w = length * 0.08;
  const heads: Seg3[] = [
    [tip, add(back, mul(side, w))],
    [tip, add(back, mul(side, -w))],
    [tip, add(back, mul(up, w))],
    [tip, add(back, mul(up, -w))],
  ];
  return [[at, tip], ...heads];
}

/** What shows a light: the sun as an arrow, a lamp as a little star, and when it is `selected` also as far as it shines. `size` is in world units. */
export function lightSegments(l: LightGeo, size: number, selected: boolean): Seg3[] {
  if (!l.lamp) return [...arrowSegments(l.at, l.direction, size * 4), ...crossSegments(l.at, size * 0.6)];
  const { range, cone } = l.lamp;
  const d = size * 0.6;
  const star: Seg3[] = [...crossSegments(l.at, size), [add(l.at, [-d, d, d]), add(l.at, [d, -d, -d])], [add(l.at, [d, d, -d]), add(l.at, [-d, -d, d])]];
  if (cone === undefined) return selected ? [...star, ...([0, 1, 2] as const).flatMap((axis) => circleSegments(l.at, range, axis, 40))] : star;
  if (!selected) return [...star, ...arrowSegments(l.at, l.direction, size * 3)];
  // From the lamp to a ring where its light ends.
  const side = normalize(cross3(l.direction, Math.abs(l.direction[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]), [1, 0, 0]);
  const up = cross3(side, l.direction);
  const [far, wide] = [Math.cos(cone / 2) * range, Math.sin(cone / 2) * range];
  const ring = Array.from({ length: 24 }, (_, i): Vec3 => {
    const a = (i / 24) * Math.PI * 2;
    return add(add(l.at, mul(l.direction, far)), add(mul(side, Math.cos(a) * wide), mul(up, Math.sin(a) * wide)));
  });
  return [...star, ...ring.map((p, i): Seg3 => [p, ring[(i + 1) % 24] as Vec3]), ...[0, 6, 12, 18].map((i): Seg3 => [l.at, ring[i] as Vec3])];
}

/** The little cross that stands for a thing that has a position and nothing to see. `size` is in world units. */
export function crossSegments(at: Vec3, size: number): Seg3[] {
  return [
    [add(at, [-size, 0, 0]), add(at, [size, 0, 0])],
    [add(at, [0, -size, 0]), add(at, [0, size, 0])],
    [add(at, [0, 0, -size]), add(at, [0, 0, size])],
  ];
}

/** The size of a camera's frustum helper in the world: short enough to stay a helper, whatever the camera's far plane. */
export const frustumDepth = (cam: CameraGeo, orbitDistance: number): number => Math.max(0.5, Math.min(cam.far, orbitDistance * 0.22, 6));

/** What the lines that stand for an entity depend on: the shape of the game's picture and the size of a frustum (for a camera), the size of a cross or an arrow, and whether collision shapes are shown. */
export interface OutlineOptions {
  aspect: number;
  depth: number;
  /** The size of a cross or an arrow in the world. */
  locator: number;
  collider: boolean;
}

/**
 * Lines that stand for an entity where it is highlighted or reached for: the box of its mesh, its collision shape (when `collider`),
 * its frustum or arrow, or a small cross when it has nothing else.
 */
export function outlineOf3(v: Visual3, o: OutlineOptions): Seg3[] {
  if (v.camera) return frustumSegments(v.camera, o.aspect, o.depth);
  if (v.light) return lightSegments(v.light, o.locator, false);
  const segs: Seg3[] = [];
  if (v.mesh) segs.push(...boxSegments(v.mesh.at, v.mesh.shape.min, v.mesh.shape.max));
  if (v.collider && o.collider) segs.push(...colliderSegments(v.collider));
  if (segs.length === 0 && !v.bone) segs.push(...crossSegments(v.world.position, o.locator));
  return segs;
}

/** Lines drawn for an entity that is not selected: only what is not already in the picture (the helpers, collision shapes when shown, a cross for what has nothing to see). */
export function shapesOf3(v: Visual3, o: OutlineOptions): Seg3[] {
  if (v.camera || v.light) return outlineOf3(v, o);
  const segs: Seg3[] = [];
  if (v.collider && o.collider) segs.push(...colliderSegments(v.collider));
  if (!v.mesh && !v.bone && segs.length === 0) segs.push(...crossSegments(v.world.position, o.locator));
  return segs;
}

export function colliderSegments(c: ColliderGeo3): Seg3[] {
  if (c.kind === 'box') return boxSegments(T3_IDENTITY, add(c.centre, mul(c.half, -1)), add(c.centre, c.half));
  return [...circleSegments(c.centre, c.radius, 0), ...circleSegments(c.centre, c.radius, 1), ...circleSegments(c.centre, c.radius, 2)];
}

/**
 * The segment nearest to a screen point: how far it is on the screen (CSS pixels), and how far in front of the camera the point of
 * the segment that is nearest is. Infinity for both when none of the segments is in front of the camera.
 */
export function nearestOnScreen(cam: Cam, segs: readonly Seg3[], sx: number, sy: number): { d: number; depth: number } {
  let best = { d: Number.POSITIVE_INFINITY, depth: Number.POSITIVE_INFINITY };
  for (const [a, b] of segs) {
    const cut = clipSegment(cam, a, b);
    if (!cut) continue;
    const p = projectPoint(cam, cut[0]);
    const q = projectPoint(cam, cut[1]);
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((sx - p.x) * dx + (sy - p.y) * dy) / len2));
    const d = Math.hypot(sx - (p.x + t * dx), sy - (p.y + t * dy));
    // Depth is not linear on the screen, its inverse is.
    if (d < best.d) best = { d, depth: 1 / ((1 - t) / p.depth + t / q.depth) };
  }
  return best;
}

/** The smallest screen distance (CSS pixels) from a point to any of the segments; infinity when none of them is in front of the camera. */
export const screenDistance = (cam: Cam, segs: readonly Seg3[], sx: number, sy: number): number => nearestOnScreen(cam, segs, sx, sy).d;

// -- picking ------------------------------------------------------------------------------------------------

export interface PickOptions extends OutlineOptions {
  /** The entity that is selected: its collision shape can always be clicked. */
  selected: number | undefined;
  /** How far (CSS pixels) a click may miss a thin shape or a marker. */
  reach: number;
}

/**
 * The entities under a screen point, the one in front first. A mesh counts where the ray meets its triangles, and a camera, a light
 * or the cross of an entity that has nothing to see where the point is near enough to them on the screen (a helper that is in
 * front of a mesh, or against its surface, comes before it; one behind it does not). Then collision shapes (when shown), smallest
 * first; then meshes that are switched off, by where the ray meets their box.
 */
export function pickAll3(visuals: readonly Visual3[], cam: Cam, sx: number, sy: number, opt: PickOptions): number[] {
  const ray = rayAt(cam, sx, sy);
  const toDepth = dot(ray.dir, cam.forward);
  const hits: { id: number; rank: number; key: number; tie: number }[] = [];
  for (const v of visuals) {
    const shown = opt.collider || opt.selected === v.id;
    if (v.mesh?.visible) {
      const t = rayMesh(v.mesh.shape, v.mesh.at, ray);
      if (t !== undefined) {
        hits.push({ id: v.id, rank: 0, key: t * toDepth, tie: -v.id });
        continue;
      }
    }
    if (v.collider && shown) {
      const c = v.collider;
      const t = c.kind === 'box' ? rayBox(ray, sub(c.centre, c.half), add(c.centre, c.half)) : raySphere(ray, c.centre, c.radius);
      if (t !== undefined) {
        const size = c.kind === 'box' ? 8 * c.half[0] * c.half[1] * c.half[2] : (4 / 3) * Math.PI * c.radius ** 3;
        hits.push({ id: v.id, rank: 1, key: size, tie: -v.id });
        continue;
      }
    }
    if (v.camera || v.light || (!v.mesh && !(v.collider && shown))) {
      const near = nearestOnScreen(cam, outlineOf3(v, { ...opt, collider: shown }), sx, sy);
      if (near.d <= opt.reach) {
        // A little in front of where it is, so that a marker that lies on a surface is not lost in it.
        hits.push({ id: v.id, rank: 0, key: near.depth - Math.max(0.15, near.depth * 0.03), tie: -v.id });
        continue;
      }
    }
    if (v.mesh && !v.mesh.visible) {
      const local = localRay(v.mesh.at, ray);
      const t = local ? rayBoxUnnormalised(local, v.mesh.shape.min, v.mesh.shape.max) : undefined;
      if (t !== undefined) hits.push({ id: v.id, rank: 3, key: t, tie: -v.id });
    }
  }
  hits.sort((a, b) => a.rank - b.rank || a.key - b.key || a.tie - b.tie);
  return hits.map((h) => h.id);
}

/**
 * The entity whose lines are closest to a screen point, when one is within `reach` CSS pixels: for a finger that lands next to a
 * thin or small thing. Undefined when nothing is that close.
 */
export function nearestTo3(visuals: readonly Visual3[], cam: Cam, sx: number, sy: number, opt: PickOptions): number | undefined {
  let best: { id: number; d: number } | undefined;
  for (const v of visuals) {
    const d = screenDistance(cam, outlineOf3(v, { ...opt, collider: opt.collider || opt.selected === v.id }), sx, sy);
    if (d <= opt.reach && (!best || d < best.d)) best = { id: v.id, d };
  }
  return best?.id;
}

// -- sizes --------------------------------------------------------------------------------------------------

export interface Bounds3 {
  centre: Vec3;
  radius: number;
}

/** Points that hold what an entity covers: the corners of its mesh's box and of its collider, its eye or its light, or just where it is. */
export function pointsOf3(v: Visual3): Vec3[] {
  const pts: Vec3[] = [];
  if (v.mesh) pts.push(...boxCorners(v.mesh.at, v.mesh.shape.min, v.mesh.shape.max));
  if (v.collider) {
    const c = v.collider;
    if (c.kind === 'box') pts.push(...boxCorners(T3_IDENTITY, sub(c.centre, c.half), add(c.centre, c.half)));
    else pts.push(...AXES.flatMap((a) => [add(c.centre, mul(a, c.radius)), add(c.centre, mul(a, -c.radius))]));
  }
  if (v.camera) pts.push(v.camera.eye);
  if (v.light) pts.push(v.light.at);
  if (pts.length === 0) pts.push(v.world.position);
  return pts;
}

/** The ball that holds what an entity covers, for framing it. */
export function boundsOf3(v: Visual3, locator = 0.5): Bounds3 {
  return ballOf(pointsOf3(v), locator);
}

/** The ball that holds all of these points (a box's centre and half its diagonal), and at least `least` wide. */
export function ballOf(points: readonly Vec3[], least = 0.5): Bounds3 {
  let lo: Vec3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  let hi: Vec3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (const p of points) {
    lo = [Math.min(lo[0], p[0]), Math.min(lo[1], p[1]), Math.min(lo[2], p[2])];
    hi = [Math.max(hi[0], p[0]), Math.max(hi[1], p[1]), Math.max(hi[2], p[2])];
  }
  if (points.length === 0) return { centre: [0, 0, 0], radius: least };
  const centre: Vec3 = mul(add(lo, hi), 0.5);
  return { centre, radius: Math.max(least, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2) };
}

/**
 * The ball that holds what the scene shows, for "fit everything": meshes, and entities that are only a place. Not the helpers (a
 * light has no place, a camera is a marker) and not collision shapes, which may be far larger than anything that is drawn (a zone
 * under the world that catches whatever falls).
 */
export function contentBounds3(visuals: readonly Visual3[]): Bounds3 | undefined {
  const pts: Vec3[] = [];
  for (const v of visuals) {
    if (v.light || v.camera) continue;
    if (!v.mesh && v.collider) continue;
    pts.push(...pointsOf3({ ...v, collider: undefined }));
  }
  return pts.length === 0 ? undefined : ballOf(pts);
}

/** From this many things on, one that is more than so many times as large as all the others together is a sea or a sky. */
const [CROWD, VAST] = [20, 2.5];

/** What the whole scene is looked at by: what it shows, but without a sea or a sky around it, in which the rest would be a dot. */
export function overviewBounds3(visuals: readonly Visual3[]): Bounds3 | undefined {
  const all = contentBounds3(visuals);
  if (!all || visuals.length < CROWD) return all;
  let largest: Visual3 | undefined;
  let size = 0;
  for (const v of visuals) {
    const { radius } = boundsOf3({ ...v, collider: undefined });
    if (v.mesh && radius > size) [largest, size] = [v, radius];
  }
  const rest = contentBounds3(visuals.filter((v) => v !== largest));
  return rest && size > rest.radius * VAST ? rest : all;
}

/** Where a world point is on the screen. */
export const screenOf = (cam: Cam, p: Vec3): [number, number] => {
  const q = projectPoint(cam, p);
  return [q.x, q.y];
};
