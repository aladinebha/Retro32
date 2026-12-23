import assert from 'node:assert/strict';
import test from 'node:test';
import { NO_SNAP, type Snapping } from './geometry2d.ts';
import { compose3, type T3, T3_IDENTITY } from './geometry3d.ts';
import {
  beginDrag3,
  dragAim,
  dragFactors,
  dragMoveDelta,
  dragTurn,
  dragWorld,
  GIZMO_PX,
  type GizmoSubject,
  gizmoFor,
  hitGizmo,
  RING_PX,
  sameTransform3,
  transformPatch3,
  withPatch3,
  worldLength,
} from './gizmo3d.ts';
import type { Quat, Vec3 } from './math.ts';
import { add, length, mul, qAxisAngle, qRotate } from './math3d.ts';
import { cameraOf, projectPoint, type View3 } from './view3d.ts';

const SIZE = { width: 800, height: 500 };
const near = (a: number, b: number, eps = 1e-6): void => assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);
const nearV = (a: readonly number[], b: readonly number[], eps = 1e-6): void => {
  assert.equal(a.length, b.length);
  for (const [i, v] of a.entries()) near(v, b[i] as number, eps);
};

const front: View3 = { target: [0, 0, 0], yaw: 0, pitch: 0, distance: 10, fovY: Math.PI / 3 };
const above: View3 = { target: [0, 0, 0], yaw: 0.4, pitch: 0.7, distance: 12, fovY: Math.PI / 3 };
const at = (v: View3 = front) => cameraOf(v, SIZE);
const px = (cam: ReturnType<typeof at>, p: Vec3): [number, number] => {
  const q = projectPoint(cam, p);
  return [q.x, q.y];
};
const transformAt = (origin: Vec3, rotation: Quat = [0, 0, 0, 1]): GizmoSubject => ({ kind: 'transform', origin, rotation });
const snapping = (grid: number, degrees = 0, scale = 0): Snapping => ({ grid, degrees, scale });

test('a gizmo has the same size on the screen wherever it is, and the handles that its tool has', () => {
  for (const origin of [
    [0, 0, 0],
    [3, 1, -40],
    [-2, 0, 4],
  ] as Vec3[]) {
    const cam = at();
    const move = gizmoFor('move', transformAt(origin), cam);
    assert.deepEqual(
      move?.handles.map((h) => h.id),
      ['move-x', 'move-y', 'move-z'],
    );
    const o = projectPoint(cam, origin);
    const tip = projectPoint(cam, add(origin, mul([1, 0, 0], move?.unit ?? 0)));
    // Along the x axis in a camera that looks along -z the pixels are the same at every depth, to the extent that the tip is in front of the camera.
    near(Math.hypot(tip.x - o.x, tip.y - o.y), GIZMO_PX, 0.5);
  }
  const cam = at();
  assert.deepEqual(
    gizmoFor('rotate', transformAt([0, 0, 0]), cam)?.handles.map((h) => h.id),
    ['rotate-x', 'rotate-y', 'rotate-z'],
  );
  assert.deepEqual(
    gizmoFor('scale', transformAt([0, 0, 0]), cam)?.handles.map((h) => h.id),
    ['scale-x', 'scale-y', 'scale-z', 'scale-all'],
  );
  assert.equal(gizmoFor('pan', transformAt([0, 0, 0]), cam), undefined);
  // A light has only a direction to turn, a camera that follows something only a place to move.
  const light: GizmoSubject = { kind: 'light', origin: [0, 4, 0], direction: [0, -1, 0] };
  assert.equal(gizmoFor('move', light, cam), undefined);
  assert.equal(gizmoFor('scale', light, cam), undefined);
  assert.deepEqual(
    gizmoFor('rotate', light, cam)?.handles.map((h) => h.id),
    ['aim'],
  );
  const eye: GizmoSubject = { kind: 'eye', origin: [0, 5, 12] };
  assert.equal(gizmoFor('rotate', eye, cam), undefined);
  assert.equal(gizmoFor('scale', eye, cam), undefined);
  assert.deepEqual(
    gizmoFor('move', eye, cam)?.handles.map((h) => h.id),
    ['move-x', 'move-y', 'move-z'],
  );
  // The scale handles follow the entity's own axes; the move and rotate handles the world's.
  const turned = gizmoFor('scale', transformAt([0, 0, 0], qAxisAngle([0, 1, 0], Math.PI / 2)), cam);
  nearV(turned?.axes[0] ?? [], [0, 0, -1], 1e-9);
  nearV(gizmoFor('move', transformAt([0, 0, 0], qAxisAngle([0, 1, 0], Math.PI / 2)), cam)?.axes[0] ?? [], [1, 0, 0], 1e-9);
  assert.ok(worldLength(cam, [0, 0, 0], 100) > worldLength(cam, [0, 0, 5], 100));
});

test('a handle is hit where it is on the screen: its line, its head, a ring, and the middle of the scale box before the axes that start there', () => {
  const cam = at(above);
  const o = px(cam, [0, 0, 0]);
  const move = gizmoFor('move', transformAt([0, 0, 0]), cam);
  assert.ok(move);
  if (!move) return;
  const mid = (axis: Vec3): [number, number] => px(cam, mul(axis, move.unit * 0.6));
  assert.equal(hitGizmo(move, cam, ...mid([1, 0, 0]), 10), 'move-x');
  assert.equal(hitGizmo(move, cam, ...mid([0, 1, 0]), 10), 'move-y');
  assert.equal(hitGizmo(move, cam, ...mid([0, 0, 1]), 10), 'move-z');
  assert.equal(hitGizmo(move, cam, o[0] + 400, o[1] - 200, 10), undefined);
  // A press next to the line is a hit within the reach and a miss beyond it.
  const x = mid([1, 0, 0]);
  const others = hitGizmo(move, cam, x[0], x[1] + 8, 10);
  assert.ok(others === 'move-x' || others === 'move-z');
  assert.equal(hitGizmo(move, cam, x[0] + 60, x[1] - 60, 10), undefined);
  // The head counts as larger than the line.
  const head = px(cam, mul([1, 0, 0], move.unit));
  assert.equal(hitGizmo(move, cam, head[0] + 12, head[1], 10), 'move-x');
  const scale = gizmoFor('scale', transformAt([0, 0, 0]), cam);
  assert.equal(scale ? hitGizmo(scale, cam, o[0] + 2, o[1] + 2, 10) : undefined, 'scale-all');
  const rotate = gizmoFor('rotate', transformAt([0, 0, 0]), cam);
  assert.ok(rotate);
  if (!rotate) return;
  // A point of the y ring (flat on the ground): the ring is at RING_PX / GIZMO_PX of the unit.
  const ring = px(cam, mul([Math.cos(1), 0, Math.sin(1)], (rotate.unit * RING_PX) / GIZMO_PX));
  assert.equal(hitGizmo(rotate, cam, ring[0], ring[1], 10), 'rotate-y');
  assert.equal(hitGizmo(rotate, cam, o[0], o[1], 6), undefined, 'the inside of a ring is not the ring');
  const light = gizmoFor('rotate', { kind: 'light', origin: [0, 0, 0], direction: [1, 0, 0] }, cam);
  assert.equal(light ? hitGizmo(light, cam, ...px(cam, [light.unit, 0, 0]), 10) : undefined, 'aim');
});

test('moving along an axis keeps the point of the axis that was grabbed under the pointer, whatever the view; snapping moves in whole steps from where it was', () => {
  for (const view of [front, above, { ...above, yaw: -2.2, pitch: 0.2 }]) {
    const cam = at(view);
    for (const [handle, a] of [
      ['move-x', [1, 0, 0]],
      ['move-y', [0, 1, 0]],
      ['move-z', [0, 0, 1]],
    ] as [Parameters<typeof beginDrag3>[0], Vec3][]) {
      const origin: Vec3 = [1, 0.5, -2];
      const ctx = beginDrag3(handle, transformAt(origin), cam, px(cam, add(origin, mul(a, 1))));
      // The pointer follows the point of the axis at 1 -> 3.5 units: the entity moves 2.5 along the axis, and only along it.
      nearV(dragMoveDelta(ctx, px(cam, add(origin, mul(a, 3.5))), NO_SNAP), mul(a, 2.5), 1e-6);
    }
  }
  // An axis that goes through the eye cannot be dragged: looking along it, every pointer is the same point of it. Nothing moves, and nothing is not a number.
  const cam0 = at(front);
  const ctx0 = beginDrag3('move-z', transformAt([0, 0, 0]), cam0, [cam0.size.width / 2, cam0.size.height / 2]);
  nearV(dragMoveDelta(ctx0, [cam0.size.width / 2 + 120, cam0.size.height / 2 - 40], NO_SNAP), [0, 0, 0], 1e-9);
  const cam = at(above);
  const ctx = beginDrag3('move-x', transformAt([0.2, 0, 0]), cam, px(cam, [1.2, 0, 0]));
  nearV(dragMoveDelta(ctx, px(cam, [2.5, 0, 0]), snapping(0.5)), [1.5, 0, 0], 1e-6);
  nearV(dragMoveDelta(ctx, px(cam, [2.4, 0, 0]), snapping(0.5)), [1, 0, 0], 1e-6);
  // A pointer that goes beyond the end of the world does not give an unbounded move.
  const wild = dragMoveDelta(ctx, [1e9, 0], NO_SNAP);
  assert.ok(wild.every((v) => Number.isFinite(v) && Math.abs(v) <= 1e4));
});

test('dragging the entity itself slides it over the ground, or over the plane facing the camera when the ground is seen edge on', () => {
  const cam = at(above);
  const origin: Vec3 = [0, 0.5, 0];
  const ctx = beginDrag3('body', transformAt(origin), cam, px(cam, origin));
  assert.deepEqual(ctx.plane, [0, 1, 0]);
  nearV(dragMoveDelta(ctx, px(cam, [2, 0.5, 1]), NO_SNAP), [2, 0, 1], 1e-6);
  nearV(dragMoveDelta(ctx, px(cam, [2.3, 0.5, 0.9]), snapping(0.5)), [2.5, 0, 1], 1e-6);
  // A camera at the height of the entity sees the ground as a line: the plane is the one facing the camera, and up is up.
  const level = at(front);
  const ctx2 = beginDrag3('body', transformAt(origin), level, px(level, origin));
  assert.deepEqual(ctx2.plane, [0, 0, 1]);
  nearV(dragMoveDelta(ctx2, px(level, [1, 1.5, 0]), NO_SNAP), [1, 1, 0], 1e-6);
  // A pointer that does not meet the plane (sky above the horizon, for a ground drag) moves nothing.
  const sky = dragMoveDelta(ctx, [400, -4000], NO_SNAP);
  nearV(sky, [0, 0, 0], 0);
});

test('turning about an axis follows the pointer along the ring: the angle is the distance along the ring, the sign is the right-hand rule, and snapping is in steps of 15 degrees', () => {
  const cam = at(above);
  const origin: Vec3 = [0, 0, 0];
  const g = gizmoFor('rotate', transformAt(origin), cam);
  assert.ok(g);
  if (!g) return;
  const r = (g.unit * RING_PX) / GIZMO_PX;
  const start = px(cam, [Math.cos(0.8) * r, 0, Math.sin(0.8) * r]);
  const ctx = beginDrag3('rotate-y', transformAt(origin), cam, start);
  assert.ok(Math.abs(Math.hypot(...ctx.tangent) - 1) < 1e-9);
  const moved = (d: number): [number, number] => [start[0] + ctx.tangent[0] * d, start[1] + ctx.tangent[1] * d];
  near(dragTurn(ctx, moved(RING_PX * 0.5), NO_SNAP).angle, 0.5, 1e-9);
  near(dragTurn(ctx, moved(-RING_PX), NO_SNAP).angle, -1, 1e-9);
  near(dragTurn(ctx, moved(RING_PX * 0.5), snapping(0, 15)).angle, (30 * Math.PI) / 180, 1e-9);
  assert.deepEqual(dragTurn(ctx, start, NO_SNAP).axis, [0, 1, 0]);
  // The point that was grabbed moves the way the pointer moves: after a turn by a positive angle, it is further along the tangent.
  const g0 = [Math.cos(0.8) * r, 0, Math.sin(0.8) * r] as Vec3;
  const turned = qRotate(qAxisAngle([0, 1, 0], 0.2), g0);
  const a = projectPoint(cam, g0);
  const b = projectPoint(cam, turned);
  assert.ok((b.x - a.x) * ctx.tangent[0] + (b.y - a.y) * ctx.tangent[1] > 0, 'a positive angle moves the grabbed point the way the tangent points');
  // The entity turns about the world axis, in front of what it already had.
  const was: T3 = { position: [1, 2, 3], rotation: qAxisAngle([1, 0, 0], 0.3), scale: [1, 2, 3] };
  const end = dragWorld(ctx, 'rotate', was, moved(RING_PX * 0.5), NO_SNAP);
  nearV(end.position, was.position);
  nearV(end.scale, was.scale);
  const expected = qAxisAngle([0, 1, 0], 0.5);
  nearV(qRotate(end.rotation, [0, 0, 1]), qRotate(expected, qRotate(was.rotation, [0, 0, 1])), 1e-9);
  // A ring seen edge on (the pointer is on its line) still gives a direction.
  const edge = at(front);
  const flat = beginDrag3('rotate-y', transformAt(origin), edge, [400 + 30, 250]);
  assert.ok(Number.isFinite(flat.tangent[0]) && Number.isFinite(flat.tangent[1]));
});

test('scaling follows the pointer along the axis away from the middle, never flips or reaches zero, and the middle handle scales all three', () => {
  const cam = at(front);
  const origin: Vec3 = [0, 0, 0];
  const g = gizmoFor('scale', transformAt(origin), cam);
  assert.ok(g);
  if (!g) return;
  const o = px(cam, origin);
  const tip = px(cam, [g.unit, 0, 0]);
  const ctx = beginDrag3('scale-x', transformAt(origin), cam, tip);
  const out = (f: number): [number, number] => [o[0] + (tip[0] - o[0]) * f, o[1] + (tip[1] - o[1]) * f];
  nearV(dragFactors(ctx, out(1.5)), [1.5, 1, 1], 1e-9);
  nearV(dragFactors(ctx, out(0.5)), [0.5, 1, 1], 1e-9);
  nearV(dragFactors(ctx, out(-3)), [0.02, 1, 1], 1e-9);
  const start: T3 = { ...T3_IDENTITY, scale: [2, 3, 4] };
  nearV(dragWorld(ctx, 'scale', start, out(1.5), NO_SNAP).scale, [3, 3, 4], 1e-9);
  // Snapping rounds the scale that changed to the step, and never to zero.
  nearV(dragWorld(ctx, 'scale', start, out(1.3), snapping(0, 0, 0.25)).scale, [2.5, 3, 4], 1e-9);
  near(dragWorld(ctx, 'scale', { ...T3_IDENTITY, scale: [0.3, 1, 1] }, out(0.1), snapping(0, 0, 0.25)).scale[0], 0.25);
  // The middle: up and to the right grows, down and to the left shrinks, all together.
  const all = beginDrag3('scale-all', transformAt(origin), cam, o);
  const grown = dragFactors(all, [o[0] + 75, o[1] - 75]);
  near(grown[0], 1 + (75 * Math.SQRT1_2 * 2) / 150, 1e-9);
  assert.ok(grown[0] === grown[1] && grown[1] === grown[2]);
  assert.ok((dragFactors(all, [o[0] - 75, o[1] + 75])[0] as number) < 1);
  nearV(dragFactors(all, [o[0] - 5000, o[1] + 5000]), [0.02, 0.02, 0.02], 1e-9);
  // An axis that points at the camera has no direction on the screen: it still gives a number.
  const z = beginDrag3('scale-z', transformAt(origin), cam, [o[0] + 20, o[1]]);
  assert.ok(dragFactors(z, [o[0] + 60, o[1] - 30]).every(Number.isFinite));
  // An entity that is turned scales along its own axes: the x handle of one turned a quarter about y points along the world z.
  const turned = transformAt(origin, qAxisAngle([0, 1, 0], Math.PI / 2));
  const t = gizmoFor('scale', turned, at(above));
  nearV(t?.axes[0] ?? [], [0, 0, -1], 1e-9);
});

test('turning a light: the direction follows the pointer over a ball around the light, and off the ball it points the way of the pointer', () => {
  const cam = at(above);
  const origin: Vec3 = [0, 3, 0];
  const subject: GizmoSubject = { kind: 'light', origin, direction: [0, -1, 0] };
  const g = gizmoFor('rotate', subject, cam);
  assert.ok(g);
  if (!g) return;
  const ctx = beginDrag3('aim', subject, cam, px(cam, add(origin, [0, -g.unit, 0])));
  const inside = dragAim(ctx, px(cam, add(origin, mul([1, 0, 0], g.unit * 0.5))));
  near(length(inside), 1, 1e-9);
  assert.ok((inside[0] as number) > 0.2, 'toward the side the pointer is on');
  // A pointer far off the ball still gives a direction (toward the pointer, in the view) and not a number that is not a number.
  const off = dragAim(ctx, [5000, 5000]);
  near(length(off), 1, 1e-9);
  // The pointer on the middle of the ball, on the side facing the camera: the direction points at the camera.
  const toward = dragAim(ctx, px(cam, origin));
  assert.ok(toward[0] * cam.forward[0] + toward[1] * cam.forward[1] + toward[2] * cam.forward[2] < -0.9, 'it points back at the camera');
});

test('what a drag changes in the project: only the values of the tool, in the entity own (local) terms, rounded; the same transform is not a change', () => {
  const parent: T3 = { position: [10, 0, 0], rotation: qAxisAngle([0, 1, 0], Math.PI / 2), scale: [2, 2, 2] };
  const local: T3 = { position: [1, 0.5, 0], rotation: qAxisAngle([1, 0, 0], 0.2), scale: [1, 2, 1] };
  const world = compose3(parent, local);
  const cam = at(above);
  const subject = transformAt(world.position, world.rotation);
  const ctx = beginDrag3('move-x', subject, cam, px(cam, add(world.position, [1, 0, 0])));
  const moved = dragWorld(ctx, 'move', world, px(cam, add(world.position, [4, 0, 0])), NO_SNAP);
  nearV(moved.position, add(world.position, [3, 0, 0]), 1e-6);
  const patch = transformPatch3('move', parent, moved);
  assert.deepEqual(Object.keys(patch), ['position']);
  // Put back under the parent, the patch puts the entity where the drag put it (to the rounding of the patch).
  const back = compose3(parent, withPatch3(local, patch));
  nearV(back.position, moved.position, 2e-3);
  nearV(back.scale, world.scale, 1e-9);
  // Turn and scale give only their own value; a rotation is kept with a positive w, and is normalised.
  const turned = transformPatch3('rotate', undefined, { ...T3_IDENTITY, rotation: [0, 0, -0.6, -0.8] });
  assert.deepEqual(turned, { rotation: [0, 0, 0.6, 0.8] });
  assert.deepEqual(transformPatch3('scale', undefined, { ...T3_IDENTITY, scale: [1.23456789, 2, 3] }), { scale: [1.2346, 2, 3] });
  assert.deepEqual(transformPatch3('move', undefined, { ...T3_IDENTITY, position: [1.00049, -0, 2] }), { position: [1, 0, 2] });
  // Something that ends where it began is the same transform, however the rotation is signed.
  assert.ok(sameTransform3(local, { ...local, rotation: [-local.rotation[0], -local.rotation[1], -local.rotation[2], -local.rotation[3]] }));
  assert.ok(!sameTransform3(local, { ...local, position: [1, 0.5, 0.001] }));
  assert.ok(!sameTransform3(local, { ...local, scale: [1, 2, 1.0001] }));
});

test('a limb that is taken hold of swings with the pointer, seen from anywhere, and slides in the plane that faces the camera', () => {
  for (const v of [front, above, { ...above, yaw: 2.5, pitch: -0.3 }]) {
    const cam = at(v);
    const joint: Vec3 = [0.3, 1.4, -0.2];
    const facing = mul(cam.forward, -1);
    // Points of the plane through the joint that faces the eye: there the limb can follow the pointer exactly.
    const eye = length(add(cam.eye, mul(joint, -1)));
    const axis = mul(add(cam.eye, mul(joint, -1)), 1 / eye);
    const flat = (p: Vec3): Vec3 => add(p, mul(axis, -(p[0] * axis[0] + p[1] * axis[1] + p[2] * axis[2])));
    const [hand, goal] = [flat([0, -0.8, 0]), flat([0.9, 0.35, 0.1])];
    const start: T3 = { position: joint, rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
    const from = px(cam, add(joint, hand));
    const ctx = beginDrag3('swing', transformAt(joint), cam, from);
    const { rotation, position } = dragWorld(ctx, 'rotate', start, px(cam, add(joint, goal)), NO_SNAP);
    assert.deepEqual(position, joint);
    const now = qRotate(rotation, hand);
    nearV(mul(now, 1 / length(now)), mul(goal, 1 / length(goal)), 1e-4);
    const step = dragTurn(ctx, px(cam, add(joint, goal)), snapping(0, 15)).angle / ((15 * Math.PI) / 180);
    near(step, Math.round(step));
    // A press right on the joint does not make the limb spin.
    const close = beginDrag3('swing', transformAt(joint), cam, px(cam, joint));
    const [x, y] = px(cam, joint);
    assert.ok(Math.abs(dragTurn(close, [x + 1, y], NO_SNAP).angle) < 0.1);

    const moved = dragMoveDelta(beginDrag3('slide', transformAt(joint), cam, from), [from[0] + 60, from[1] - 40], NO_SNAP);
    near(moved[0] * facing[0] + moved[1] * facing[1] + moved[2] * facing[2], 0);
    const [a, b] = [px(cam, joint), px(cam, add(joint, moved))];
    near(b[0] - a[0], 60, 3);
    near(b[1] - a[1], -40, 3);
  }
});
