import assert from 'node:assert/strict';
import test from 'node:test';
import {
  type Clip,
  keysAt,
  keyTimes,
  limbsOf,
  mirroredKey,
  mirroredPoint,
  mirroredQuat,
  mirroredTurn,
  otherSide,
  swappedSide,
  whoIsMoved,
  withKey,
  withoutKeys,
  withPose,
  withValue,
} from './characters.ts';
import type { RObject } from './json.ts';

const entity = (id: number, name: string, parent?: number, components: object = {}) => ({
  id,
  name,
  ...(parent === undefined ? {} : { parent }),
  components: { Transform3D: {}, ...components },
});
const player = (...targets: string[]) => ({
  AnimationPlayer: {
    clip: 'a',
    clips: { a: { duration: 1, tracks: [{ property: 'yaw', keys: [[0, 0]] }, ...targets.map((target) => ({ target, property: 'yaw', keys: [[0, 0]] }))] } },
  },
});
const scene = (...entities: object[]) => ({ id: 'main', name: 'Main', entities }) as unknown as RObject;

test('what is below a character is listed from the nearest to the farthest, by id among equals', () => {
  const s = scene(
    entity(9, 'hand', 4),
    entity(1, 'hero'),
    entity(7, 'leg', 1, { Bone: {} }),
    entity(4, 'arm', 1, { Bone: {} }),
    entity(5, 'tree'),
    entity(6, 'apple', 5),
  );
  assert.deepEqual(
    limbsOf(s, 1).map((l) => [l.name, l.depth, l.parent, l.bone, l.index]),
    [
      ['arm', 1, 1, true, 3],
      ['leg', 1, 1, true, 2],
      ['hand', 2, 4, false, 0],
    ],
  );
  assert.deepEqual(limbsOf(s, 9), []);
  // A project that was damaged by hand may go round in circles: nothing hangs on it.
  assert.deepEqual(
    limbsOf(scene(entity(1, 'a', 2), entity(2, 'b', 1)), 1).map((l) => l.name),
    ['b'],
  );
});

test('names mean the nearest one below the character, and nobody below another one that moves things by name', () => {
  const s = scene(
    entity(1, 'rider', undefined, player('head', 'hand', 'nobody')),
    entity(2, 'horse', 1, player('head')),
    entity(3, 'head', 2),
    entity(4, 'body', 1),
    entity(5, 'head', 4),
    entity(6, 'head', 5),
    entity(7, 'wheel', 1, player()),
    entity(8, 'hand', 7),
  );
  const names = (id: number) => [...whoIsMoved(limbsOf(s, id), new Set(['head', 'hand', 'nobody']))].map(([n, l]) => `${n} ${l.id}`).sort();
  assert.deepEqual(names(1), ['hand 8', 'head 5'], 'the head of the horse is the horse’s; a player that only moves itself does not stand in the way');
  assert.deepEqual(names(2), ['head 3']);
});

test('names get the other side, with the letters they had', () => {
  assert.equal(otherSide('left arm', 'left', 'right'), 'right arm');
  assert.equal(otherSide('Arm Left', 'left', 'right'), 'Arm Right');
  assert.equal(otherSide('ARM_LEFT', 'left', 'right'), 'ARM_RIGHT');
  assert.equal(otherSide('arm_l', '_l', '_r'), 'arm_r');
  assert.equal(otherSide('head', 'left', 'right'), undefined);
  assert.equal(otherSide('head', '', 'right'), undefined);
  assert.deepEqual(
    ['left arm', 'right arm', 'head'].map((n) => swappedSide(n, 'left', 'right')),
    ['right arm', 'left arm', 'head'],
  );
});

test('the mirror stands between left and right', () => {
  assert.deepEqual(mirroredPoint([1, 2, 3]), [-1, 2, 3]);
  assert.deepEqual(mirroredPoint([0, 2, 3]), [0, 2, 3]);
  assert.deepEqual(mirroredTurn([10, 20, 30]), [10, -20, -30]);
  assert.deepEqual(mirroredQuat([0.1, 0.2, 0, 0.9]), [0.1, -0.2, 0, 0.9]);
  const track = (property: string, target?: string) => ({ property, keys: [] as [number, number][], ...(target ? { target } : {}) });
  assert.deepEqual(mirroredKey(track('yaw', 'left arm'), 0.5, 'left', 'right'), { target: 'right arm', property: 'rotation.y', value: -0.5 });
  assert.deepEqual(mirroredKey(track('rotation.x', 'right leg'), 0.5, 'left', 'right'), { target: 'left leg', property: 'rotation.x', value: 0.5 });
  assert.deepEqual(mirroredKey(track('position.x'), 1, 'left', 'right'), { target: undefined, property: 'position.x', value: -1 });
});

const walk: Clip = {
  duration: 1,
  tracks: [
    {
      target: 'leg',
      property: 'rotation.x',
      keys: [
        [0, 0.5],
        [0.5, -0.5],
        [1, 0.5],
      ],
    },
  ],
};
const once: Clip = { duration: 1, loop: false, tracks: [] };

test('a key takes the place of one at the same time, and the others stay in order', () => {
  const keys: [number, number][] = [
    [0, 1],
    [1, 2],
  ];
  assert.deepEqual(withKey(keys, 0.5, 9), [
    [0, 1],
    [0.5, 9],
    [1, 2],
  ]);
  assert.deepEqual(withKey(keys, 1.0002, 9), [
    [0, 1],
    [1.0002, 9],
  ]);
  assert.deepEqual(withKey([], 0, 9), [[0, 9]]);
  assert.deepEqual(keys.length, 2, 'the list that was given is not changed');
});

test('a pose is written in radians; what is new starts from rest, and what stands as it stood makes no track', () => {
  const c = withPose(once, 0.5, 'arm', { degrees: [90, 0, 0], move: [0, 0, 0], scale: [1, 2, 1] });
  assert.deepEqual(c.tracks, [
    {
      target: 'arm',
      property: 'rotation.x',
      keys: [
        [0, 0],
        [0.5, 1.570796],
      ],
    },
    {
      target: 'arm',
      property: 'scale.y',
      keys: [
        [0, 1],
        [0.5, 2],
      ],
    },
  ]);
  // Back to rest later: the tracks are there now, so they get their keys.
  const back = withPose(c, 1, 'arm', { degrees: [0, 0, 0], scale: [1, 1, 1] });
  assert.deepEqual(
    back.tracks.map((t) => t.keys.at(-1)),
    [
      [1, 0],
      [1, 1],
    ],
  );
  const itself = withPose(once, 0, undefined, { move: [0, 1, 0] });
  assert.deepEqual(itself.tracks, [{ property: 'position.y', keys: [[0, 1]] }]);
});

test('the start and the end of a clip that starts again are one moment', () => {
  const c = withPose(walk, 1, 'leg', { degrees: [0, 0, 0] });
  assert.deepEqual(c.tracks[0]?.keys, [
    [0, 0],
    [0.5, -0.5],
    [1, 0],
  ]);
  const arm = withPose(walk, 0.25, 'arm', { degrees: [0, 0, 120] });
  assert.deepEqual(arm.tracks[1]?.keys, [
    [0, 0],
    [0.25, 2.094395],
    [1, 0],
  ]);
  const there: Clip = { ...walk, loop: 'pingpong' };
  assert.deepEqual(withPose(there, 1, 'leg', { degrees: [0, 0, 0] }).tracks[0]?.keys[0], [0, 0.5], 'one that goes there and back has two ends');
  assert.deepEqual(withoutKeys(walk, 0).tracks[0]?.keys, [[0.5, -0.5]]);
});

test('a turn about y may be called yaw, and stays called so', () => {
  const c: Clip = { duration: 1, loop: false, tracks: [{ target: 'head', property: 'yaw', keys: [[0, 0]] }] };
  assert.deepEqual(withValue(c, 0.5, 'head', 'rotation.y', 1).tracks, [
    {
      target: 'head',
      property: 'yaw',
      keys: [
        [0, 0],
        [0.5, 1],
      ],
    },
  ]);
});

test('keys are listed and taken away by their time, for all or for some', () => {
  const c = withPose(withPose(walk, 0.25, 'arm', { degrees: [10, 20, 0] }), 0.5, undefined, { move: [0, 0.1, 0] });
  assert.deepEqual(keyTimes(c), [0, 0.25, 0.5, 1]);
  assert.deepEqual(
    keysAt(c, 0.5).map((k) => [k.track.target, k.track.property, k.value]),
    [
      ['leg', 'rotation.x', -0.5],
      [undefined, 'position.y', 0.1],
    ],
  );
  assert.deepEqual(keyTimes(withoutKeys(c, 0.5, new Set(['leg']))), [0, 0.25, 0.5, 1]);
  assert.deepEqual(keyTimes(withoutKeys(c, 0.5)), [0, 0.25, 1]);
  assert.deepEqual(withoutKeys(once, 0.5).tracks, []);
  const one: Clip = { duration: 1, loop: false, tracks: [{ target: 'arm', property: 'rotation.x', keys: [[0.5, 1]] }] };
  assert.deepEqual(withoutKeys(one, 0.5, new Set(['arm'])).tracks, [], 'a track without keys goes');
});
