import assert from 'node:assert/strict';
import test from 'node:test';
import type { Limb } from '@retro32/commands';
import { boneLines, bonesAt, JOINT_PX, pointIn } from './bones3d.ts';
import type { T3 } from './geometry3d.ts';
import type { Vec3 } from './math.ts';
import { qAxisAngle } from './math3d.ts';
import { cameraOf, projectPoint } from './view3d.ts';

const bone = (id: number, parent: number, name: string, tip?: number[]): Limb => ({
  id,
  name,
  parent,
  depth: 1,
  index: id,
  bone: true,
  components: { Bone: tip ? { tip } : {} },
});
const at = (position: Vec3, turn = 0, scale: Vec3 = [1, 1, 1]): T3 => ({ position, rotation: qAxisAngle([0, 0, 1], turn), scale });

test('a bone goes from its joint to its tip, to the joint of the next one, or nowhere', () => {
  const bones = [bone(2, 1, 'hips'), bone(3, 2, 'arm', [0, -0.5, 0]), bone(4, 3, 'hand'), bone(5, 3, 'lost')];
  const world = new Map([
    [2, at([0, 1, 0])],
    // The arm is turned to the right by a quarter and is twice as long.
    [3, at([0, 1.5, 0], Math.PI / 2, [1, 2, 1])],
    [4, at([1, 1.5, 0])],
  ]);
  const lines = boneLines(bones, world);
  assert.deepEqual(
    lines.map((l) => l.name),
    ['hips', 'arm', 'hand'],
    'a bone without a place is left out',
  );
  assert.deepEqual(lines[0]?.end, [0, 1.5, 0], 'to the joint of the arm');
  assert.deepEqual(
    lines[1]?.end?.map((n) => Number(n.toFixed(6))),
    [1, 1.5, 0],
  );
  assert.equal(lines[2]?.end, undefined);
  assert.deepEqual(
    pointIn(at([1, 2, 3], Math.PI), [1, 0, 0]).map((n) => Number(n.toFixed(6))),
    [0, 2, 3],
  );
});

test('a press takes the nearest bone within reach, and where two meet the one whose joint it is', () => {
  const cam = cameraOf({ target: [0, 1, 0], yaw: 0, pitch: 0, distance: 6, fovY: 0.9 }, { width: 600, height: 600 });
  const lines = [
    { id: 2, name: 'arm', joint: [0, 1.5, 0] as Vec3, end: [0, 1, 0] as Vec3 },
    { id: 3, name: 'forearm', joint: [0, 1, 0] as Vec3, end: [0, 0.5, 0] as Vec3 },
    { id: 4, name: 'behind the camera', joint: [0, 1, 20] as Vec3, end: undefined },
  ];
  const [elbow, middle] = [projectPoint(cam, [0, 1, 0]), projectPoint(cam, [0, 1.25, 0])];
  assert.deepEqual(bonesAt(lines, cam, elbow.x + JOINT_PX - 1, elbow.y + 1, 8)[0], 3, 'the joint of the forearm');
  assert.deepEqual(bonesAt(lines, cam, middle.x + 4, middle.y, 8), [2]);
  assert.deepEqual(bonesAt(lines, cam, middle.x + 40, middle.y, 8), []);
});
