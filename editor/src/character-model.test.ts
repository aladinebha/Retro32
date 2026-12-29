import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { type Clip, keysAt, type Pose, withPose } from '@retro32/commands';
import { GameCore } from '@retro32/runtime';
import { ANIMAL, CREATURE, PERSON } from '../../commands/src/bodies.ts';
import {
  anglesNear,
  bodyOf,
  boneOf,
  characterOf,
  clipNameFor,
  keyedAt,
  keysOf,
  mirroredPoses,
  moverOf,
  nearestTurn,
  playedTime,
  poseBetween,
  poseParams,
  tapOrder,
  tintsOf,
} from './character-model.ts';
import type { T3 } from './geometry3d.ts';
import { meantTime, nextKey, stepOf } from './lanes-model.ts';
import { eulerToQuat, type Vec3 } from './math.ts';
import type { SceneView } from './project-view.ts';

const root = new URL('../../', import.meta.url).pathname;
const wasm = readFileSync(`${root}dist/wasm/retro32_ffi.wasm`);

const at = (x: number, y: number, z: number) => ({ Transform3D: { position: [x, y, z] } });
const shape = (tint?: string) => ({ MeshRenderer: { mesh: 'm', ...(tint ? { tint } : {}) } });

/** A figure (1) with hips (2), an arm (3) with a hand (4) and shapes on them, a badge that hangs from the figure itself (8), a box (9), and a rider on the arm (10, 11, 12). */
const scene: SceneView = {
  id: 'main',
  name: 'Main',
  entities: [
    { id: 1, name: 'Hero', components: at(0, 0, 0) },
    { id: 2, name: 'hips', parent: 1, components: { ...at(0, 1, 0), Bone: {} } },
    { id: 3, name: 'left arm', parent: 2, components: { ...at(-0.2, 0.4, 0), Bone: { tip: [0, -0.3, 0] } } },
    { id: 4, name: 'left hand', parent: 3, components: { ...at(0, -0.3, 0), Bone: {} } },
    { id: 5, name: 'belly', parent: 2, components: { ...at(0, 0.2, 0), ...shape('#C03040') } },
    { id: 6, name: 'sleeve', parent: 3, components: { ...at(0, -0.1, 0), ...shape('#c03040') } },
    { id: 7, name: 'palm', parent: 4, components: { ...at(0, 0, 0), ...shape('#e0b090') } },
    { id: 8, name: 'badge', parent: 1, components: { ...at(0, 1.2, 0.2), ...shape() } },
    { id: 9, name: 'Box', components: { ...at(3, 0, 0), ...shape() } },
    { id: 10, name: 'Bird', parent: 3, components: at(0, 0, 0) },
    { id: 11, name: 'body', parent: 10, components: { ...at(0, 0, 0), Bone: {} } },
    { id: 12, name: 'beak', parent: 11, components: { ...at(0, 0, 0), ...shape() } },
    { id: 13, name: 'Sun', components: { ...at(0, 9, 0), Light: {} } },
  ],
};

test('every part of a body knows which character it belongs to, also when one character sits on another', () => {
  for (const id of [1, 2, 3, 4, 5, 6, 7, 8]) assert.equal(characterOf(scene, id), 1, `#${id}`);
  for (const id of [10, 11, 12]) assert.equal(characterOf(scene, id), 10, `#${id}`);
  for (const id of [9, 13, 99]) assert.equal(characterOf(scene, id), undefined, `#${id}`);
  assert.equal(moverOf(scene, 9), 9, 'a thing without bones moves as a whole');
  assert.equal(moverOf(scene, 7), 1);
  assert.equal(moverOf(scene, 13), undefined, 'a light is not animated here');
  assert.deepEqual(
    [2, 3, 6, 7, 8, 1].map((id) => boneOf(scene, 1, id)),
    [2, 3, 3, 4, undefined, undefined],
  );
});

test('a parent that hangs from its own child does not hang the search', () => {
  const loop: SceneView = {
    id: 'x',
    name: 'X',
    entities: [
      { id: 1, name: 'a', parent: 2, components: { Bone: {} } },
      { id: 2, name: 'b', parent: 1, components: { Bone: {} } },
    ],
  };
  assert.equal(characterOf(loop, 1), undefined);
  assert.equal(boneOf(loop, 5, 1), undefined);
});

test('the first press takes the character, the next ones its bone and its shape; who is inside stays on that level', () => {
  // Seen from outside, and with the whole character selected: whole, bone, shape.
  assert.deepEqual(tapOrder(scene, [7, 9], undefined), [1, 4, 7, 9]);
  assert.deepEqual(tapOrder(scene, [7, 5], 1), [1, 4, 7, 2, 5]);
  // With a bone selected another press takes another bone, with a shape another shape.
  assert.deepEqual(tapOrder(scene, [6], 4), [3, 6, 1]);
  assert.deepEqual(tapOrder(scene, [6], 7), [6, 3, 1]);
  assert.deepEqual(tapOrder(scene, [8], 7), [8, 1], 'the badge hangs from no bone');
  // Another character starts from outside again.
  assert.deepEqual(tapOrder(scene, [12], 4), [10, 11, 12]);
  // While the hero is posed, only its bones count: not the box, and not who sits on its arm.
  assert.deepEqual(tapOrder(scene, [9, 7, 6, 8], 1, 1), [4, 3, 1]);
  assert.deepEqual(tapOrder(scene, [9], 4, 1), []);
  assert.deepEqual(tapOrder(scene, [12], 4, 1), [3], 'the arm that carries the bird');
});

test('a body lists its bones, its shapes and its colours', () => {
  const body = bodyOf(scene, 1, {});
  assert.ok(body);
  assert.deepEqual(
    body.bones.map((b) => b.name),
    ['hips', 'left arm', 'left hand'],
    'the bones of the bird on its arm are not its own',
  );
  const tints = tintsOf(body.parts);
  assert.deepEqual(
    tints.map((t) => [t.color, t.parts.map((p) => p.name)]),
    [
      ['#c03040', ['belly', 'sleeve']],
      ['#ffffff', ['badge']],
      ['#e0b090', ['palm']],
    ],
  );
  assert.equal(body.first, undefined);
  assert.equal(bodyOf(scene, 77, {}), undefined);
});

const walk: Clip = {
  duration: 1,
  tracks: [
    {
      target: 'left arm',
      property: 'rotation.x',
      keys: [
        [0, 0.5],
        [0.5, -0.5],
        [1, 0.5],
      ],
    },
    {
      property: 'position.y',
      keys: [
        [0, 0],
        [0.25, 0.05],
      ],
    },
  ],
};

test('the keys of a movement: of the whole body, of one bone, and of the character itself', () => {
  assert.deepEqual(keysOf(walk), [0, 0.25, 0.5, 1]);
  assert.deepEqual(keysOf(walk, 'left arm'), [0, 0.5, 1]);
  assert.deepEqual(keysOf(walk, null), [0, 0.25]);
  assert.deepEqual(keysOf(walk, 'hips'), []);
  assert.deepEqual([...keyedAt(walk, 0.5)], ['left arm']);
  assert.deepEqual([...keyedAt(walk, 1)].sort(), [null, 'left arm'].sort(), 'in a movement that starts again the end is the start');
  assert.deepEqual([...keyedAt({ ...walk, loop: false }, 1)], ['left arm']);
});

test('the timeline has the times as they are stored: with a rounded one a key could not be found again', () => {
  const kinds = { PERSON, ANIMAL, CREATURE };
  for (const [kind, body] of Object.entries(kinds)) {
    for (const [name, clip] of Object.entries(body.clips)) {
      const keys = keysOf(clip);
      assert.ok(keys.length > 0);
      for (const time of keys) {
        assert.notEqual(keysAt(clip, time).length, 0, `${kind} ${name} has a key at ${time}`);
        assert.equal(meantTime(time + 0.004, keys, clip.duration, 0.005), time, 'a press near a key means the key, not a time beside it');
      }
    }
  }
});

test('a hand on the timeline lands on a key when one is near, else on a round step', () => {
  assert.equal(stepOf(1), 0.02);
  assert.equal(stepOf(0.6), 0.01);
  assert.equal(stepOf(3), 0.05);
  assert.equal(stepOf(3, 25), 0.25);
  assert.equal(stepOf(36000), 100);
  const keys = [0, 0.27, 0.5];
  assert.equal(meantTime(0.262, keys, 1, 0.02), 0.27);
  assert.equal(meantTime(0.235, keys, 1, 0.02), 0.24);
  assert.equal(meantTime(0.99, keys, 1, 0.02), 1, 'the end counts as a place to be');
  assert.equal(meantTime(-4, keys, 1, 0.02), 0);
  assert.equal(meantTime(7, keys, 1, 0.02), 1);
  assert.equal(nextKey(keys, 0.27, 1, false), 0.5);
  assert.equal(nextKey(keys, 0.27, -1, false), 0);
  assert.equal(nextKey(keys, 0.5, 1, false), undefined);
  assert.equal(nextKey(keys, 0.5, 1, true), 0);
  assert.equal(nextKey([0.5], 0.5, 1, true), undefined, 'there is no other key');
});

test('a movement plays once, again and again, or there and back', () => {
  assert.deepEqual(playedTime({ ...walk, loop: false }, 0.4), { time: 0.4, over: false });
  assert.deepEqual(playedTime({ ...walk, loop: false }, 1.4), { time: 1, over: true });
  assert.ok(Math.abs(playedTime(walk, 2.25).time - 0.25) < 1e-9);
  assert.ok(Math.abs(playedTime({ ...walk, loop: 'pingpong' }, 1.25).time - 0.75) < 1e-9);
});

test('a name for a movement can be used by commands and scripts', () => {
  assert.equal(clipNameFor('Walk slowly!', []), 'walk-slowly');
  assert.equal(clipNameFor('  été ', []), 'ete');
  assert.equal(clipNameFor('walk', ['walk', 'walk-2']), 'walk-3');
  assert.equal(clipNameFor('???', []), 'movement');
  assert.equal(clipNameFor('-_go', []), 'go');
});

test('angles are written the way that is nearest to the key beside them', () => {
  const same = (a: Vec3, b: Vec3): void => {
    const [p, q] = [eulerToQuat(a), eulerToQuat(b)];
    const d = Math.abs(p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3]);
    assert.ok(Math.abs(d - 1) < 1e-9, `${a} and ${b} are not the same turn`);
  };
  // An arm that swings up past the shoulder: 100 degrees about x, which the canonical form writes as 80 with two half turns.
  const up = nearestTurn([80, 180, 180], [90, 0, 0]);
  same(up, [80, 180, 180]);
  assert.deepEqual(up.map(Math.round), [100, 0, 0]);
  // A second time round a wheel.
  assert.deepEqual(nearestTurn([10, 0, 0], [350, 0, 0]), [370, 0, 0]);
  let seed = 7;
  const rnd = (): number => {
    seed = (seed * 48271) % 2147483647;
    return (seed / 2147483647) * 720 - 360;
  };
  for (let i = 0; i < 300; i++) {
    const [turn, to] = [[rnd(), rnd(), rnd()] as const, [rnd(), rnd(), rnd()] as const];
    const near = nearestTurn(turn, to);
    same(near, turn);
    assert.ok(Math.hypot(...near.map((n, k) => n - to[k as 0 | 1 | 2])) <= Math.hypot(...turn.map((n, k) => n - to[k as 0 | 1 | 2])) + 1e-6);
  }
  assert.deepEqual(
    anglesNear(walk, 0.25, 'left arm').map((n) => Math.round(n)),
    [0, 0, 0],
  );
  assert.equal(Math.round(anglesNear(walk, 0, 'left arm')[0]), 29);
  assert.deepEqual(anglesNear(walk, 0, 'nobody'), [0, 0, 0]);
});

test('a bone that a hand turned becomes a key that turns the bone the same way in the engine', async () => {
  const core = await GameCore.fromBytes(wasm);
  const rest: T3 = { position: [0.1, 0.7, -0.2], rotation: eulerToQuat([20, -35, 60]), scale: [1.5, 1, 2] };
  const poses: { now: T3; pose: Required<Pose> }[] = [
    [
      [70, 10, -30],
      [0.1, 0.9, -0.2],
      [1.5, 2, 2],
    ],
    [
      [-140, 5, 5],
      [0.1, 0.7, -0.2],
      [3, 1, 1],
    ],
    [
      [0, 170, 0],
      [-0.4, 0.7, 0.2],
      [1.5, 1, 2],
    ],
  ].map(([turn, position, scale]) => {
    const now: T3 = { position: position as unknown as Vec3, rotation: eulerToQuat(turn as unknown as Vec3), scale: scale as unknown as Vec3 };
    return { now, pose: poseBetween(rest, now) };
  });
  for (const { now, pose } of poses) {
    const clip = withPose({ duration: 1, tracks: [] }, 0.5, 'arm', pose);
    core.load(
      JSON.stringify({
        schemaVersion: 1,
        engineVersion: '0.1.0',
        id: 'pose-test',
        name: 'Pose',
        kind: '3d',
        settings: { simulation: { fixedStepHz: 60, seed: 1 }, render3d: 'clean-3d-retro', input: { actions: {} } },
        assets: [],
        entryScene: 'main',
        scenes: [
          {
            id: 'main',
            name: 'Main',
            entities: [
              {
                id: 1,
                name: 'Hero',
                components: { Transform3D: {}, AnimationPlayer: { clip: 'c', startTime: 0.5, playing: false, blend: 0, clips: { c: clip } } },
              },
              { id: 2, name: 'arm', parent: 1, components: { Bone: {}, Transform3D: { ...rest, position: [...rest.position], scale: [...rest.scale] } } },
            ],
          },
        ],
      }),
    );
    const reply = JSON.parse(core.scriptCall(JSON.stringify({ op: 'inspect', fields: ['Transform3D'], ids: [2] })));
    // The hero stands in the middle of the world, so where the arm is in the world is where it is seen from the hero.
    const got = reply.entities[0].components.Transform3D.world as { position: number[]; rotation: number[]; scale: number[] };
    const near = (a: readonly number[], b: readonly number[], eps: number): void => {
      for (const [i, v] of a.entries()) assert.ok(Math.abs(v - (b[i] as number)) < eps, `${a} is not ${b}`);
    };
    near(got.position, now.position, 1e-3);
    near(got.scale, now.scale, 1e-2);
    const dot = got.rotation.reduce((n, v, i) => n + v * (now.rotation[i] as number), 0);
    assert.ok(Math.abs(Math.abs(dot) - 1) < 1e-5, `${got.rotation} is not ${now.rotation}`);
  }
});

test('a pose can be copied to another time, and seen in a mirror', () => {
  const p = (degrees: Vec3, move: Vec3 = [0, 0, 0]): Required<Pose> => ({ degrees, move, scale: [1, 1, 1] });
  const poses = new Map<string | null, Required<Pose>>([
    ['left arm', p([30, 10, -20], [0.1, 0, 0])],
    ['right arm', p([-5, 0, 0])],
    ['hips', p([0, 0, 4])],
    [null, p([0, 90, 0], [1, 2, 3])],
  ]);
  const seen = mirroredPoses(poses);
  assert.deepEqual(seen.get('right arm'), p([30, -10, 20], [-0.1, 0, 0]));
  assert.deepEqual(seen.get('left arm'), p([-5, 0, 0]));
  assert.deepEqual(seen.get('hips'), p([0, 0, -4]));
  assert.deepEqual(seen.get(null), p([0, -90, 0], [-1, 2, 3]));
  const params = poseParams(walk, 0.5, poses, new Set(['left arm', 'hips'])) as unknown as { bones: Record<string, Pose>; self?: Pose };
  assert.deepEqual(Object.keys(params.bones), ['left arm', 'hips'], 'a bone that this body does not have is left out');
  assert.deepEqual(params.bones['left arm']?.degrees, [30, 10, -20]);
  assert.deepEqual(params.self?.move, [1, 2, 3]);
});
