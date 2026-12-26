import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { RObject } from '@retro32/commands';
import { newDraw3D, PassKind, readDraw3D, readScene3DHeader, validatePacket } from '@retro32/protocol';
import { GameCore } from '@retro32/runtime';
import { chooseTarget } from './geometry2d.ts';
import {
  BOX_EDGES,
  boundsOf3,
  boxCorners,
  boxSegments,
  cameraOf3,
  circleSegments,
  colliderOf3,
  compose3,
  contentBounds3,
  DEFAULT_CAMERA,
  frustumSegments,
  gameCameraOf,
  LIGHT_HOME,
  lightOf3,
  localOf3,
  localRay,
  matrixOf,
  nearestTo3,
  type OutlineOptions,
  outlineOf3,
  overviewBounds3,
  type PickOptions,
  pickAll3,
  rayMesh,
  screenDistance,
  shapesOf3,
  type T3,
  T3_IDENTITY,
  toLocal3,
  type Visual3,
  visualsOf3,
  worldTransforms3,
} from './geometry3d.ts';
import type { Quat, Vec3 } from './math.ts';
import { add, length, lookAt, mul, perspective, qAxisAngle, qMul, qNormalize, sub } from './math3d.ts';
import { meshLookup, meshShapeOf, shapeOfSource } from './mesh-shapes.ts';
import { game3DOf } from './packet-view.ts';
import { type EntityView, sceneOf } from './project-view.ts';
import { projectForView } from './view-project.ts';
import { cameraOf, DEFAULT_VIEW, MAX_PITCH, projectPoint, rayAt, type View3, viewFromEye } from './view3d.ts';

const root = new URL('../../', import.meta.url).pathname;
const wasm = readFileSync(`${root}dist/wasm/retro32_ffi.wasm`);
const exampleText = (id: string): string => readFileSync(`${root}examples/${id}/project.json`, 'utf8');
const near = (a: number, b: number, eps = 1e-4): void => assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);
const nearV = (a: readonly number[], b: readonly number[], eps = 1e-4): void => {
  assert.equal(a.length, b.length);
  for (const [i, v] of a.entries()) near(v, b[i] as number, eps);
};

function stream(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** The engine's frame for a project (as the editor asks for it), and everything read from its 3D pass. */
async function engineFrame(id: string) {
  const core = await GameCore.fromBytes(wasm);
  const project = projectForView(JSON.parse(exampleText(id)) as RObject);
  core.load(JSON.stringify(project));
  const base = core.packet(1).slice();
  const checked = validatePacket(base);
  assert.ok(checked.ok, checked.ok ? '' : checked.error);
  if (!checked.ok) throw new Error('unreachable');
  const pass = checked.packet.passes.find((p) => p.kind === PassKind.Scene3D);
  assert.ok(pass, `${id}: the engine made no 3D pass`);
  if (!pass) throw new Error('unreachable');
  const header = readScene3DHeader(checked.packet, pass);
  const draws = Array.from({ length: header.count }, (_, i) => ({ ...readDraw3D(checked.packet, pass, i, newDraw3D()) }));
  const scene = sceneOf(project, project.entryScene as string);
  assert.ok(scene);
  if (!scene) throw new Error('unreachable');
  return { project, base, header, draws, scene };
}

test('every mesh the engine draws is where the editor says it is: the world transforms of the 3D examples give the engine own model matrices, mesh and texture', async () => {
  let compared = 0;
  for (const id of ['gem-garden', 'empty-3d', 'empty-hybrid']) {
    const { project, draws, scene } = await engineFrame(id);
    const world = worldTransforms3(scene);
    const assets = (project.assets ?? []) as unknown as { id: string }[];
    const handle = (name: unknown): number => (typeof name === 'string' ? assets.findIndex((a) => a.id === name) + 1 : 0);
    const expected = scene.entities
      .filter((e) => e.components.MeshRenderer !== undefined && world.has(e.id) && (e.components.MeshRenderer as { visible?: boolean }).visible !== false)
      .map((e) => ({
        e,
        model: matrixOf(world.get(e.id) as T3),
        mesh: handle((e.components.MeshRenderer as { mesh?: string }).mesh),
        texture: handle((e.components.MeshRenderer as { texture?: string }).texture),
      }));
    assert.equal(draws.length, expected.length, `${id}: the engine draws ${draws.length} meshes, the scene has ${expected.length}`);
    draws.forEach((d, i) => {
      const want = expected[i];
      assert.ok(want);
      nearV(Array.from(d.model), want?.model ?? [], 1e-4);
      assert.equal(d.meshId, want?.mesh, `${id}: entity ${want?.e.id}: mesh handle`);
      assert.equal(d.textureId, want?.texture, `${id}: entity ${want?.e.id}: texture handle`);
      compared++;
    });
  }
  assert.ok(compared >= 20, `only ${compared} draws were compared`);
});

test('the game camera and the light are what the engine puts in its frame: eye, target, field of view, planes, and the way the light shines', async () => {
  for (const id of ['gem-garden', 'empty-3d', 'empty-hybrid']) {
    const { project, base, header, scene } = await engineFrame(id);
    const world = worldTransforms3(scene);
    const visuals = visualsOf3(scene, world, meshLookup(project));
    const cam = gameCameraOf(visuals);
    // The engine's matrices, rebuilt from what the editor worked out.
    const aspect = (header.projection[5] as number) / (header.projection[0] as number);
    nearV(Array.from(header.view), lookAt(cam.eye, cam.target), 1e-4);
    nearV(Array.from(header.projection), perspective(cam.fovY, aspect, cam.near, cam.far), 1e-4);
    const game = game3DOf(base);
    assert.ok(game);
    nearV(game?.eye ?? [], cam.eye, 1e-3);
    near(game?.fovY ?? 0, cam.fovY, 1e-5);
    near(game?.near ?? 0, cam.near, 1e-4);
    near(game?.far ?? 0, cam.far, 1e-2);
    near(game?.aspect ?? 0, aspect, 1e-6);
    // And the light, where the project has one.
    const light = visuals.find((v) => v.light);
    if (light?.light) nearV(header.lightDir, light.light.direction, 1e-5);
  }
  // Gem Garden's camera follows the player: the eye is the player's position plus the offset, the target is the player's plus the look offset.
  const { project, scene } = await engineFrame('gem-garden');
  const visuals = visualsOf3(scene, worldTransforms3(scene), meshLookup(project));
  const cam = gameCameraOf(visuals);
  assert.equal(cam.follow, 2);
  nearV(cam.eye, [0, 4.5, 12.5]);
  nearV(cam.target, [0, 1, 5]);
  assert.equal(gameCameraOf([]), DEFAULT_CAMERA);
});

test('the sun of Gem Garden has no position, so its helper stands at the home of lights; a light with a Transform3D is drawn where it is', async () => {
  const { project, scene } = await engineFrame('gem-garden');
  const visuals = visualsOf3(scene, worldTransforms3(scene), meshLookup(project));
  const sun = visuals.find((v) => v.id === 7);
  assert.ok(sun?.light);
  assert.equal(sun?.placed, false);
  assert.deepEqual(sun?.light?.at, LIGHT_HOME);
  near(length(sun?.light?.direction ?? [0, 0, 0]), 1, 1e-9);
  const placed = lightOf3({ id: 1, name: 'L', components: { Transform3D: { position: [1, 2, 3] }, Light: { direction: [0, -2, 0] } } }, T3_IDENTITY);
  assert.deepEqual(placed?.direction, [0, -1, 0]);
  assert.equal(placed?.placed, true);
  // HUD entities (a Transform2D) have nothing in 3D; the entities that are only a camera or a light still have a visual.
  assert.equal(
    visuals.find((v) => v.id === 70),
    undefined,
  );
  assert.ok(visuals.find((v) => v.id === 1)?.camera?.active);
});

test('the transform of a child is the engine composition (rotated, scaled parents) and toLocal3 undoes it', () => {
  const rnd = stream(3);
  const make = (): T3 => ({
    position: [rnd() * 10 - 5, rnd() * 10 - 5, rnd() * 10 - 5],
    rotation: qNormalize([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]),
    scale: [0.3 + rnd() * 3, 0.3 + rnd() * 3, 0.3 + rnd() * 3],
  });
  for (let i = 0; i < 50; i++) {
    const parent = make();
    const local = make();
    const world = compose3(parent, local);
    const back = toLocal3(parent, world);
    nearV(back.position, local.position, 1e-9);
    nearV(back.scale, local.scale, 1e-9);
    const sign = back.rotation[3] * local.rotation[3] < 0 ? -1 : 1;
    nearV(
      back.rotation,
      local.rotation.map((v) => v * sign),
      1e-9,
    );
    // The matrix of the world transform is the matrix of the parent applied after the matrix of the child, as far as the position goes.
    nearV(world.position, add(parent.position, matrixApply(parent, local.position)), 1e-9);
  }
  assert.equal(toLocal3(undefined, T3_IDENTITY), T3_IDENTITY);
  // A parent with no size on an axis cannot be divided by: the local values stay finite.
  const flat = toLocal3({ position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [0, 1, 1] }, { position: [1, 2, 3], rotation: [0, 0, 0, 1], scale: [2, 2, 2] });
  assert.ok([...flat.position, ...flat.scale].every(Number.isFinite));
});

function matrixApply(parent: T3, p: Vec3): Vec3 {
  const m = matrixOf({ ...parent, position: [0, 0, 0] });
  return [
    (m[0] as number) * p[0] + (m[4] as number) * p[1] + (m[8] as number) * p[2],
    (m[1] as number) * p[0] + (m[5] as number) * p[1] + (m[9] as number) * p[2],
    (m[2] as number) * p[0] + (m[6] as number) * p[1] + (m[10] as number) * p[2],
  ];
}

const entity = (id: number, components: Record<string, unknown>, parent?: number): EntityView => ({
  id,
  name: `E${id}`,
  ...(parent === undefined ? {} : { parent }),
  components,
});

test('world transforms: a parent without a Transform3D does not move its children, a loop ends, and an override replaces the entity own values', () => {
  const scene = {
    id: 's',
    name: 's',
    entities: [
      entity(1, { Transform3D: { position: [10, 0, 0] } }),
      entity(2, { Transform3D: { position: [1, 0, 0] } }, 1),
      entity(3, {}),
      entity(4, { Transform3D: { position: [0, 5, 0] } }, 3),
      entity(5, { Transform3D: { position: [1, 1, 1] } }, 6),
      entity(6, { Transform3D: { position: [2, 2, 2] } }, 5),
      entity(7, { Transform2D: { position: [4, 4] } }),
    ],
  };
  const world = worldTransforms3(scene);
  assert.deepEqual(world.get(2)?.position, [11, 0, 0]);
  assert.deepEqual(world.get(4)?.position, [0, 5, 0], 'a parent that has no transform leaves the child where its own values put it');
  assert.ok(world.get(5) && world.get(6), 'a loop of parents still gives both a transform');
  assert.equal(world.has(3), false);
  assert.equal(world.has(7), false);
  const over = worldTransforms3(scene, new Map([[1, { ...T3_IDENTITY, position: [100, 0, 0] as Vec3 }]]));
  assert.deepEqual(over.get(2)?.position, [101, 0, 0]);
  // A rotation of zeros is no rotation (the engine refuses it; here it is the identity).
  assert.deepEqual(localOf3({ Transform3D: { rotation: [0, 0, 0, 0] } })?.rotation, [0, 0, 0, 1]);
  assert.deepEqual(localOf3({ Transform3D: { position: [1] } })?.position, [0, 0, 0], 'a list that is too short is not read');
  assert.equal(localOf3({ Transform2D: {} }), undefined);
});

// -- picking ---------------------------------------------------------------------------------------------

const SIZE = { width: 800, height: 500 };
const OPT: PickOptions = { collider: false, selected: undefined, reach: 6, aspect: 4 / 3, depth: 3, locator: 0.3 };

/** The ids under the middle of a camera that looks straight down at (x, 0, z), nearest first. */
async function fromAbove(x: number, z: number, opt: Partial<PickOptions> = {}): Promise<number[]> {
  const { project, scene } = await engineFrame('gem-garden');
  const visuals = visualsOf3(scene, worldTransforms3(scene), meshLookup(project));
  const view: View3 = { target: [x, 0, z], yaw: 0, pitch: MAX_PITCH, distance: 30, fovY: Math.PI / 3 };
  return pickAll3(visuals, cameraOf(view, SIZE), SIZE.width / 2, SIZE.height / 2, { ...OPT, ...opt });
}

test('picking goes by the triangles of the meshes, nearest first: a crate hides the floor under it, and the floor is what is left around it', async () => {
  // Looking straight down at Crate 1 (3, 0.5, -1): its top is nearer than the floor.
  const hits = await fromAbove(3, -1);
  assert.deepEqual(hits.slice(0, 2), [20, 10]);
  // Where there is only floor.
  assert.deepEqual(await fromAbove(-3, 6), [10]);
  // Nothing at all beyond the edge of the floor (the Void is a collision zone: not clickable unless collision shapes are shown).
  assert.deepEqual(await fromAbove(60, 60), []);
  assert.deepEqual(await fromAbove(60, 60, { collider: true }), [60], 'the Void catches what falls: with the shapes shown it can be clicked');
  // With the shapes shown, the colliders of the crates come after the meshes, not before them.
  const shown = await fromAbove(3, -1, { collider: true });
  assert.deepEqual(shown.slice(0, 3), [20, 10, 60]);
  // The sun hangs above the middle of the world: from straight above it is in front of the floor, and a click there finds it first.
  assert.equal((await fromAbove(0, 0))[0], 7);
});

test('picking is by triangles, not boxes: a ray through the corner of the box of a gem, outside the gem, misses it', () => {
  const gem = shapeOfSource('builtin:gem');
  assert.ok(gem);
  if (!gem) return;
  nearV([...gem.min, ...gem.max], [-0.6, -1, -0.6, 0.6, 1, 0.6], 1e-6);
  const down = (x: number, z: number) => ({ origin: [x, 5, z] as Vec3, dir: [0, -1, 0] as Vec3 });
  assert.equal(rayMesh(gem, T3_IDENTITY, down(0.55, 0.55)), undefined);
  near(rayMesh(gem, T3_IDENTITY, down(0, 0)) as number, 4, 1e-9);
  // Scaled and moved: the same shape, bigger and elsewhere.
  const big: T3 = { position: [10, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 2] };
  assert.equal(rayMesh(gem, big, down(10 + 1.1, 1.1)), undefined);
  near(rayMesh(gem, big, down(10, 0)) as number, 3, 1e-9);
  // Turned a quarter about x, the apexes point along z and a vertex of the ring is on top, at y = 0.6.
  const turned: T3 = { position: [0, 0, 0], rotation: qAxisAngle([1, 0, 0], Math.PI / 2), scale: [1, 1, 1] };
  near(rayMesh(gem, turned, down(0.02, 0.02)) as number, 4.4, 0.1);
  // A mesh with no size on one axis cannot be hit (and does not crash).
  assert.equal(localRay({ ...T3_IDENTITY, scale: [1, 0, 1] }, down(0, 0)), undefined);
  assert.equal(rayMesh(gem, { ...T3_IDENTITY, scale: [1, 0, 1] }, down(0, 0)), undefined);
  // The plane is flat and still can be hit from either side.
  const plane = shapeOfSource('builtin:plane');
  assert.ok(plane);
  if (!plane) return;
  assert.equal(plane.min[1], plane.max[1]);
  near(rayMesh(plane, T3_IDENTITY, down(0.1, 0.1)) as number, 5, 1e-9);
  near(rayMesh(plane, T3_IDENTITY, { origin: [0.1, -5, 0.1], dir: [0, 1, 0] }) as number, 5, 1e-9);
  assert.equal(shapeOfSource('builtin:coin'), undefined, 'an image is not a mesh');
  assert.equal(shapeOfSource('nothing'), undefined);
  const cube = meshShapeOf({ vertices: new Float32Array(0), indices: [] });
  assert.deepEqual([...cube.min, ...cube.max], [0, 0, 0, 0, 0, 0]);
});

test('what the person points at comes out in the order they would expect: meshes, then collision shapes, then helpers, then switched-off meshes', async () => {
  const { project, scene } = await engineFrame('gem-garden');
  const visuals = visualsOf3(scene, worldTransforms3(scene), meshLookup(project));
  // From the front and above, the Sun's arrow is at LIGHT_HOME: aiming at its tip finds it, and nothing else is there.
  const view: View3 = { target: [0, 3, 0], yaw: 0.3, pitch: 0.5, distance: 22, fovY: Math.PI / 3 };
  const cam = cameraOf(view, SIZE);
  const sun = visuals.find((v) => v.id === 7);
  assert.ok(sun?.light);
  const tip = projectPoint(cam, add(sun?.light?.at ?? [0, 0, 0], mul(sun?.light?.direction ?? [0, 0, 0], OPT.locator * 4)));
  assert.ok(tip.front);
  assert.equal(pickAll3(visuals, cam, tip.x, tip.y, OPT)[0], 7);
  // The camera of the game is a helper too: a click on its frustum finds it.
  const camera = visuals.find((v) => v.id === 1);
  assert.ok(camera?.camera);
  const edge = frustumSegments(camera?.camera as NonNullable<Visual3['camera']>, OPT.aspect, OPT.depth)[0];
  assert.ok(edge);
  const mid = projectPoint(cam, mul(add(edge?.[0] ?? [0, 0, 0], edge?.[1] ?? [0, 0, 0]), 0.5));
  assert.ok(pickAll3(visuals, cam, mid.x, mid.y, OPT).includes(1));
  // A switched-off mesh can still be found, where nothing else is; a visible one in front of it wins.
  const hidden: Visual3[] = [
    {
      id: 1,
      world: { ...T3_IDENTITY, position: [0, 0, -2] },
      placed: true,
      mesh: { shape: shapeOfSource('builtin:cube') as never, visible: false, at: T3_IDENTITY },
      collider: undefined,
      camera: undefined,
      light: undefined,
    },
    {
      id: 2,
      world: T3_IDENTITY,
      placed: true,
      mesh: { shape: shapeOfSource('builtin:cube') as never, visible: true, at: T3_IDENTITY },
      collider: undefined,
      camera: undefined,
      light: undefined,
    },
  ];
  const front = cameraOf({ target: [0, 0, 0], yaw: 0, pitch: 0, distance: 8, fovY: Math.PI / 3 }, SIZE);
  assert.deepEqual(pickAll3(hidden, front, 400, 250, OPT), [2, 1]);
  assert.deepEqual(pickAll3([hidden[0] as Visual3], front, 400, 250, OPT), [1]);
});

test('a finger that lands next to something is taken to mean the nearest thing, and not one that is too far', async () => {
  const { project, scene } = await engineFrame('gem-garden');
  const visuals = visualsOf3(scene, worldTransforms3(scene), meshLookup(project));
  const view: View3 = { target: [3, 0.5, -1], yaw: 0.5, pitch: 0.4, distance: 12, fovY: Math.PI / 3 };
  const cam = cameraOf(view, SIZE);
  const crate = visuals.find((v) => v.id === 20) as Visual3;
  const o: OutlineOptions & { selected: number | undefined; reach: number } = { ...OPT, reach: 18 };
  const corners = boxCorners(crate.world, (crate.mesh as NonNullable<Visual3['mesh']>).shape.min, (crate.mesh as NonNullable<Visual3['mesh']>).shape.max).map(
    (c) => projectPoint(cam, c),
  );
  const far = corners.reduce((a, b) => (b.x > a.x ? b : a));
  assert.equal(nearestTo3(visuals, cam, far.x + 10, far.y, { ...o, selected: undefined }), 20);
  assert.equal(nearestTo3(visuals, cam, far.x + 400, far.y - 300, { ...o, selected: undefined }), undefined);
  assert.ok(
    screenDistance(
      cam,
      boxSegments(crate.world, (crate.mesh as NonNullable<Visual3['mesh']>).shape.min, (crate.mesh as NonNullable<Visual3['mesh']>).shape.max),
      far.x,
      far.y,
    ) < 1e-6,
  );
  assert.equal(screenDistance(cam, [], 0, 0), Number.POSITIVE_INFINITY);
});

test('cycling: a second click on the selected entity passes to the one behind it, and a click elsewhere picks the first', async () => {
  const hits = await fromAbove(3, -1);
  assert.equal(chooseTarget(hits, undefined, false), 20);
  assert.equal(chooseTarget(hits, 20, false), 20);
  assert.equal(chooseTarget(hits, 20, true), 10);
  assert.equal(chooseTarget(hits, 10, true), 20);
  assert.equal(chooseTarget([], 20, true), undefined);
});

// -- what an entity covers ---------------------------------------------------------------------------------

test('colliders are where the engine puts them: at the position plus the offset, whatever the turn or the scale of the entity', () => {
  const box = colliderOf3(entity(1, { Collider3D: { shape: 'box', size: [2, 4, 6], offset: [0, 1, 0] } }), {
    position: [5, 5, 5],
    rotation: qAxisAngle([0, 1, 0], 1),
    scale: [3, 3, 3],
  });
  assert.deepEqual(box, { kind: 'box', centre: [5, 6, 5], half: [1, 2, 3], trigger: false });
  const ball = colliderOf3(entity(1, { Collider3D: { shape: 'sphere', radius: 0.4, trigger: true } }), { ...T3_IDENTITY, position: [1, 2, 3] });
  assert.deepEqual(ball, { kind: 'sphere', centre: [1, 2, 3], radius: 0.4, trigger: true });
  assert.equal(colliderOf3(entity(1, {}), T3_IDENTITY), undefined);
  // Without a transform the collider is at the origin (the engine skips it; the viewport still shows where it would be).
  assert.deepEqual(colliderOf3(entity(1, { Collider3D: { shape: 'box', size: [1, 1, 1] } }), undefined)?.centre, [0, 0, 0]);
});

test('a camera without anything to follow looks along its own -z; one that follows is at the followed entity plus the offset', () => {
  const world = new Map<number, T3>([
    [1, { position: [0, 2, 10], rotation: qAxisAngle([0, 1, 0], Math.PI / 2), scale: [1, 1, 1] }],
    [2, { position: [4, 0, 4], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }],
  ]);
  const own = cameraOf3(entity(1, { Camera3D: { fovY: 90 } }), world, true);
  nearV(own?.eye ?? [], [0, 2, 10]);
  // A quarter turn about +y takes -z to -x.
  nearV(own?.target ?? [], [-1, 2, 10], 1e-9);
  near(own?.fovY ?? 0, Math.PI / 2, 1e-9);
  const follows = cameraOf3(entity(3, { Camera3D: { follow: 2, offset: [0, 5, 5], lookOffset: [0, 1, 0] } }), world, false);
  nearV(follows?.eye ?? [], [4, 5, 9]);
  nearV(follows?.target ?? [], [4, 1, 4]);
  assert.equal(follows?.follow, 2);
  // Following an entity that has no place is the same as following nothing.
  assert.equal(cameraOf3(entity(3, { Camera3D: { follow: 99 } }), world, false)?.follow, undefined);
  assert.equal(cameraOf3(entity(3, {}), world, false), undefined);
});

test('the lines that stand for things: a box has twelve edges, a ball three rings, a camera ten lines, and an entity with nothing has a cross', () => {
  assert.equal(BOX_EDGES.length, 12);
  const corners = boxCorners(T3_IDENTITY, [0, 0, 0], [1, 2, 3]);
  assert.equal(corners.length, 8);
  // Every edge of the box joins two corners that differ on one axis only.
  for (const [a, b] of BOX_EDGES) {
    const d = sub(corners[a] as Vec3, corners[b] as Vec3);
    assert.equal(d.filter((v) => v !== 0).length, 1);
  }
  assert.equal(circleSegments([0, 0, 0], 1, 1, 12).length, 12);
  // A ring about the y axis is flat in y.
  assert.ok(circleSegments([0, 3, 0], 2, 1).every(([a, b]) => a[1] === 3 && b[1] === 3));
  const cam = {
    eye: [0, 0, 0] as Vec3,
    target: [0, 0, -1] as Vec3,
    fovY: Math.PI / 2,
    near: 0.1,
    far: 100,
    follow: undefined,
    offset: [0, 0, 0] as Vec3,
    active: true,
  };
  const frustum = frustumSegments(cam, 2, 4);
  assert.equal(frustum.length, 10);
  // The rectangle is 4 in front of the eye, 8 wide and 4 high (90 degrees up and down, aspect 2... the half height is the depth).
  const rect = frustum.slice(4, 8);
  assert.ok(rect.every(([a, b]) => Math.abs(a[2] + 4) < 1e-9 && Math.abs(b[2] + 4) < 1e-9));
  const o: OutlineOptions = { aspect: 4 / 3, depth: 3, locator: 0.3, collider: false };
  const empty: Visual3 = {
    id: 1,
    world: { ...T3_IDENTITY, position: [1, 1, 1] },
    placed: true,
    mesh: undefined,
    collider: undefined,
    camera: undefined,
    light: undefined,
  };
  assert.equal(outlineOf3(empty, o).length, 3);
  assert.equal(shapesOf3(empty, o).length, 3);
  const withMesh: Visual3 = { ...empty, mesh: { shape: shapeOfSource('builtin:cube') as never, visible: true, at: T3_IDENTITY } };
  assert.equal(outlineOf3(withMesh, o).length, 12, 'a mesh is outlined by its box');
  assert.equal(shapesOf3(withMesh, o).length, 0, 'but nothing is added to the picture of a mesh that is not selected');
  const withCollider: Visual3 = { ...withMesh, collider: { kind: 'sphere', centre: [1, 1, 1], radius: 1, trigger: false } };
  assert.equal(shapesOf3(withCollider, o).length, 0);
  assert.equal(shapesOf3(withCollider, { ...o, collider: true }).length, 72);
  assert.equal(outlineOf3(withCollider, { ...o, collider: true }).length, 12 + 72);
});

test('the overview of a world is not made small by the sea around it, but a floor counts', async () => {
  const look = async (id: string) => {
    const { project, scene } = await engineFrame(id);
    const visuals = visualsOf3(scene, worldTransforms3(scene), meshLookup(project));
    return { all: contentBounds3(visuals)?.radius ?? 0, seen: overviewBounds3(visuals) };
  };
  const island = await look('where-the-wind-sleeps');
  assert.ok(island.all > 160, `with the sea ${island.all}`);
  assert.ok((island.seen?.radius ?? 0) > 40 && (island.seen?.radius ?? 0) < 55, `without it ${island.seen?.radius}`);
  const garden = await look('gem-garden');
  assert.equal(garden.seen?.radius, garden.all);
});

test('the box of what a scene shows leaves out the sun, the camera and a collision zone far larger than the scene', async () => {
  const { project, scene } = await engineFrame('gem-garden');
  const visuals = visualsOf3(scene, worldTransforms3(scene), meshLookup(project));
  const all = contentBounds3(visuals);
  assert.ok(all);
  // The floor is 16 x 16 and the pillars 3 high, so the ball is about 12 across, not the 200 of the Void.
  assert.ok((all?.radius ?? 0) > 8 && (all?.radius ?? 0) < 16, `radius ${all?.radius}`);
  assert.equal(contentBounds3([]), undefined);
  const floor = visuals.find((v) => v.id === 10) as Visual3;
  const b = boundsOf3({ ...floor, collider: undefined });
  nearV(b.centre, [0, 0, 0], 1e-6);
  near(b.radius, Math.hypot(16, 16) / 2, 1e-6);
  // With its collision shape (a slab under the floor) the ball is a little lower and larger.
  assert.ok(boundsOf3(floor).centre[1] < 0);
  // A thing that is only a place has a small ball.
  assert.equal(boundsOf3({ ...floor, mesh: undefined, collider: undefined }).radius, 0.5);
});

test('the view of the game camera, as an orbit view, looks at what the engine looks at', async () => {
  for (const id of ['gem-garden', 'empty-3d']) {
    const { project, scene, header } = await engineFrame(id);
    const visuals = visualsOf3(scene, worldTransforms3(scene), meshLookup(project));
    const cam = gameCameraOf(visuals);
    const view = viewFromEye(cam.eye, cam.target, cam.fovY);
    const aspect = (header.projection[5] as number) / (header.projection[0] as number);
    const c = cameraOf(view, { width: 640, height: Math.round(640 / aspect) }, aspect);
    // The point the game looks at is in the middle of the picture, and a point of the world is where the engine's own matrices put it.
    const mid = projectPoint(c, cam.target);
    near(mid.x, 320, 1e-6);
    const p: Vec3 = [1, 0.5, -2];
    const clip = [0, 1, 2].map((r) => (header.projection[r] as number) * 0);
    assert.ok(clip.every((v) => v === 0));
    const eyeSpace = [0, 1, 2].map(
      (r) =>
        (header.view[r] as number) * p[0] + (header.view[4 + r] as number) * p[1] + (header.view[8 + r] as number) * p[2] + (header.view[12 + r] as number),
    );
    const clipX = (header.projection[0] as number) * (eyeSpace[0] as number);
    const clipY = (header.projection[5] as number) * (eyeSpace[1] as number);
    const w = -(eyeSpace[2] as number);
    const mine = projectPoint(c, p);
    near(mine.x, ((clipX / w) * 0.5 + 0.5) * c.size.width, 1e-2);
    near(mine.y, (0.5 - (clipY / w) * 0.5) * c.size.height, 1e-2);
  }
});

test('a project of 3D things only needs the 3D pass: the views that the engine gives for the other examples have no 3D pass, and say so', async () => {
  const core = await GameCore.fromBytes(wasm);
  core.load(JSON.stringify(projectForView(JSON.parse(exampleText('coin-run')) as RObject)));
  assert.equal(game3DOf(core.packet(1).slice()), undefined);
  assert.equal(game3DOf(new Uint8Array(8)), undefined);
  // Anything the order of rotations could break: composing a turn about y with one about x is not the same as the other way round.
  const a = qAxisAngle([0, 1, 0], 0.7) as Quat;
  const b = qAxisAngle([1, 0, 0], 0.4) as Quat;
  assert.ok(Math.abs(qMul(a, b)[2] - qMul(b, a)[2]) > 1e-3);
  assert.ok(rayAt(cameraOf(DEFAULT_VIEW, SIZE), 400, 250).dir.every(Number.isFinite));
});
