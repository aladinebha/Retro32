import assert from 'node:assert/strict';
import test from 'node:test';
import { newBone, SHAPES, shapeOn } from './build-model.ts';
import { type Body, bodyOf } from './character-model.ts';
import { eulerToQuat, type Vec3 } from './math.ts';
import { qRotate } from './math3d.ts';
import type { SceneView } from './project-view.ts';

test('a new shape lies along its bone, half way, and is about as long as it', () => {
  // An arm that hangs down, a leg that slants, a horn that points forward, a tail that points back, a neck.
  for (const tip of [
    [0, -0.3, 0],
    [0.1, -0.4, 0.05],
    [0, 0.05, -0.2],
    [0, 0, 0.25],
    [0, 0.3, 0],
  ] as const) {
    const long = Math.hypot(...tip);
    for (const { kind } of SHAPES) {
      const s = shapeOn(kind, tip);
      assert.deepEqual(
        s.position,
        tip.map((n) => Number((n / 2).toFixed(4)) + 0),
        kind,
      );
      const axis = qRotate(eulerToQuat(s.degrees), [0, 1, 0]);
      const same = (axis[0] * tip[0] + axis[1] * tip[1] + axis[2] * tip[2]) / long;
      assert.ok(Math.abs(Math.abs(same) - 1) < 1e-3, `${kind} lies along ${tip}`);
      if (kind === 'cone') assert.ok(same > 0.99, 'a cone points to the end of the bone');
      assert.ok(s.size[1] >= long * 0.99 && s.size[1] < long * 1.3, `${kind} is ${s.size[1]} on a bone of ${long}`);
      assert.ok(s.degrees.every((d) => Math.abs(d) <= 180));
    }
  }
  assert.deepEqual(shapeOn('capsule', [0, -0.3, 0]).degrees, [0, 0, 0], 'a hanging limb needs no turn');
  // Without a bone to lie along it is a small thing at the joint.
  assert.deepEqual(shapeOn('cube', undefined), { size: [0.2, 0.2, 0.2], position: [0, 0, 0], degrees: [0, 0, 0] });
  assert.deepEqual(shapeOn('cube', [0, 0, 0]), shapeOn('cube', undefined));
});

test('another shape on a bone sits on its end, where the first one does not hide it', () => {
  assert.deepEqual(shapeOn('sphere', [0, -0.4, 0], true), { size: [0.18, 0.18, 0.18], position: [0, -0.4, 0], degrees: [0, 0, 0] });
  const horn = shapeOn('cone', [0, 0.2, 0], true);
  assert.ok(horn.position[1] > 0.2 && horn.degrees.every((d) => d === 0), 'a cone stands on it');
});

/** A body like the one in the Add menu: a bone at the ground with a round belly on it, and an eye. */
const scene: SceneView = {
  id: 'main',
  name: 'Main',
  entities: [
    { id: 1, name: 'Creature', components: { Transform3D: { position: [5, 2, 1], rotation: [0, 1, 0, 0] } } },
    { id: 2, name: 'body', parent: 1, components: { Transform3D: { position: [0, 0.02, 0] }, Bone: { tip: [0, 0.6, 0] } } },
    { id: 3, name: 'belly', parent: 2, components: { Transform3D: { position: [0, 0.43, 0] }, MeshRenderer: { mesh: 'belly' } } },
    {
      id: 4,
      name: 'left eye',
      parent: 2,
      components: { Transform3D: { position: [-0.1, 0.5, -0.25], scale: [0.5, 0.5, 0.5] }, MeshRenderer: { mesh: 'eye' } },
    },
    { id: 5, name: 'left leg', parent: 2, components: { Transform3D: { position: [-0.15, 0.1, 0] }, Bone: { tip: [0, -0.1, 0] } } },
  ],
};
const sizes: { [mesh: string]: Vec3 } = { belly: [0.6, 0.86, 0.56], eye: [0.1, 0.1, 0.1] };
const body = bodyOf(scene, 1, {}) as Body;
const at = (name: string, on = 'body') =>
  newBone(
    scene,
    body,
    body.bones.find((b) => b.name === on),
    name,
    (m) => sizes[m] as Vec3,
  );

test('a new bone goes where bodies have it, by its name: arms at the sides, legs below, the head on top, a tail behind', () => {
  const [left, right] = [at('left arm'), at('Right arm')];
  assert.ok(left.position && left.position[0] < -0.25 && left.position[0] >= -0.3, `the left side of the body, not ${left.position}`);
  assert.ok(left.position[1] > 0.4 && left.position[1] < 0.8 && left.position[2] === 0);
  assert.ok(left.tip[1] < 0 && left.tip[0] < 0, 'it hangs down and a little away from the body');
  assert.deepEqual(right.position, [-left.position[0], left.position[1], left.position[2]]);
  assert.deepEqual(right.tip, [-left.tip[0], left.tip[1], left.tip[2]]);
  const head = at('head');
  assert.ok(head.position && head.position[0] === 0 && head.position[1] > 0.75 && head.tip[1] > 0.2);
  const tail = at('tail');
  assert.ok(tail.position && tail.position[2] > 0.2 && tail.tip[2] > 0.3, 'behind is towards +z: a character looks to -z');
  const ear = at('left ear');
  assert.ok(ear.position && ear.position[0] < -0.1 && ear.position[1] > 0.7 && ear.tip[1] > 0);
  const [front, hind] = [at('left front leg'), at('left hind leg')];
  assert.ok(front.position && hind.position && front.position[2] < -0.1 && hind.position[2] > 0.1);
});

test('a body is raised so that a new leg stands on the ground, however the body stands in the scene', () => {
  const leg = at('left leg');
  assert.ok(leg.position && leg.position[0] < 0 && leg.tip[1] < -0.2);
  assert.equal(leg.raise?.id, 2);
  // The joint of the leg, the leg, and the height at which the body is then: together they end at the ground.
  assert.ok(Math.abs((leg.raise?.position[1] ?? 0) + leg.position[1] + leg.tip[1]) < 2e-3, `raised to ${leg.raise?.position}`);
  assert.deepEqual([leg.raise?.position[0], leg.raise?.position[2]], [0, 0]);
  assert.equal(at('left arm').raise, undefined);
  // The next bone of a leg makes it longer, so the body goes up again; the first bone is the one that is raised.
  const shin = at('left shin', 'left leg');
  assert.deepEqual(shin.position, undefined);
  assert.deepEqual(shin.tip, [0, -0.085, 0]);
  assert.deepEqual(shin.raise, { id: 2, position: [0, 0.085, 0] });
});

test('any other bone goes on where the one that it hangs from ends, a little shorter; a foot points forward; the first bone stands up', () => {
  assert.deepEqual(at('spine'), { tip: [0, 0.51, 0] });
  assert.deepEqual(at('left arm', 'left leg'), { tip: [0, -0.085, 0] }, 'on a limb of the same side a name says no other place');
  const foot = at('left foot', 'left leg');
  assert.deepEqual([foot.position, foot.tip], [undefined, [0, 0, -0.05]]);
  assert.deepEqual(
    newBone(scene, body, undefined, 'left arm', () => [1, 1, 1]),
    { tip: [0, 0.3, 0] },
  );
});
