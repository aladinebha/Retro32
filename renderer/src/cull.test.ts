import assert from 'node:assert/strict';
import test from 'node:test';
import type { Light3D } from '@retro32/protocol';
import { aroundBones, type Ball, ballOf, mayBeSeen as inSides, nearFirst, placed, reachOfBones, type Sides, sidesOf } from './renderer-3d/cull.ts';
import { lampsAt, mirroredView } from './renderer-3d/uniforms.ts';

/** Numbers that look random and are the same each time. */
function dice(seed: number): (low: number, high: number) => number {
  let s = seed;
  return (low, high) => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return low + (s / 2147483648) * (high - low);
  };
}

/** A camera that looks to -z from `eye`, turned about the vertical. */
function camera(eye: readonly number[], yaw: number): Float32Array {
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
  const m = [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1];
  for (let r = 0; r < 3; r++) m[12 + r] = -(m[r]! * eye[0]! + m[4 + r]! * eye[1]! + m[8 + r]! * eye[2]!);
  return new Float32Array(m);
}

/** 60 degrees high, 16 to 9, from 0.1 to 200 metres, with a depth from 0 to 1. */
const f = 1 / Math.tan(Math.PI / 6);
const LENS = [(f * 9) / 16, 0, 0, 0, 0, f, 0, 0, 0, 0, -200 / 199.9, -1, 0, 0, -20 / 199.9, 0];

const at = (x: number, y: number, z: number, scale = 1): number[] => [scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, scale, 0, x, y, z, 1];

const through = (m: ArrayLike<number>, p: readonly number[]): number[] =>
  [0, 1, 2, 3].map((r) => m[r]! * p[0]! + m[4 + r]! * p[1]! + m[8 + r]! * p[2]! + m[12 + r]! * (p[3] ?? 1));

const mayBeSeen = (sides: Sides, ball: Ball, model: ArrayLike<number>): boolean => inSides(sides, placed(ball, model));

const inPicture = (view: ArrayLike<number>, p: readonly number[]): boolean => {
  const [x, y, z, w] = through(LENS, through(view, p)) as [number, number, number, number];
  return Math.abs(x) <= w && Math.abs(y) <= w && z >= 0 && z <= w;
};

test('the ball around a mesh holds all of its corners', () => {
  const roll = dice(7);
  const mesh = new Float32Array(9 * 50).map((_, i) => (i % 9 < 3 ? roll(-3, 5) : 99));
  const [x, y, z, r] = ballOf(mesh);
  for (let i = 0; i < mesh.length; i += 9) assert.ok(Math.hypot(mesh[i]! - x, mesh[i + 1]! - y, mesh[i + 2]! - z) <= r + 1e-4);
  assert.deepEqual(ballOf(new Float32Array(0)), [0, 0, 0, 0]);
});

test('what is behind the camera or far beside it is not seen, and what is before it is', () => {
  const sides = sidesOf(LENS, camera([0, 1.5, 10], 0));
  const ball = [0, 0, 0, 1] as const;
  assert.equal(mayBeSeen(sides, ball, at(0, 1, 0)), true);
  assert.equal(mayBeSeen(sides, ball, at(0, 1, 20)), false, 'behind');
  assert.equal(mayBeSeen(sides, ball, at(40, 1, 0)), false, 'beside');
  assert.equal(mayBeSeen(sides, ball, at(40, 1, 0, 30)), true, 'as large as a house, it reaches into the picture');
  assert.equal(mayBeSeen(sides, ball, at(0, 1, -300)), false, 'farther than the camera sees');
});

test('nothing that has a point in the picture is left out', () => {
  const roll = dice(42);
  let [seen, out] = [0, 0];
  for (let i = 0; i < 20_000; i++) {
    const view = camera([roll(-9, 9), roll(0, 6), roll(-9, 9)], roll(-3, 3));
    // Turned, leaning and stretched in one direction more than in another.
    const model = new Float32Array([...Array.from({ length: 12 }, (_, k) => (k % 4 === 3 ? 0 : roll(-2, 2))), roll(-60, 60), roll(-5, 15), roll(-60, 60), 1]);
    const ball = [roll(-1, 1), roll(-1, 1), roll(-1, 1), roll(0.1, 2)] as const;
    const to = [roll(-1, 1), roll(-1, 1), roll(-1, 1)];
    const long = Math.hypot(...to);
    const edge = through(
      model,
      to.map((v, k) => ball[k]! + (v / long) * ball[3]),
    );
    const may = mayBeSeen(sidesOf(LENS, view), ball, model);
    if (inPicture(view, edge)) {
      seen++;
      assert.ok(may, `round ${i}`);
    } else if (!may) out++;
  }
  assert.ok(seen > 1000 && out > 5000, `${seen} seen, ${out} left out: the test looks at both`);
});

test('in a wet ground other things are seen than by the camera', () => {
  const [ball, view] = [[0, 0, 0, 0.5] as const, camera([0, 1, 0], 0)];
  const mirror = sidesOf(LENS, mirroredView(view, 0));
  // Eight metres up and ten away: over the picture, but where the ground shows it.
  const lamp = at(0, 8, -10);
  assert.equal(mayBeSeen(sidesOf(LENS, view), ball, lamp), false);
  assert.equal(mayBeSeen(mirror, ball, at(0, 5, -10)), true);
  assert.equal(mayBeSeen(mirror, ball, at(0, 1, 5)), false, 'behind the camera');
});

test('the ball around a mesh that bends holds every corner, wherever its bones are', () => {
  const roll = dice(11);
  const [corners, bones] = [60, 4];
  const mesh = new Float32Array(9 * corners).map((_, i) => (i % 9 < 3 ? roll(-1, 1) : 0));
  // Each corner hangs from up to four bones, together 255.
  const bends = new Uint8Array(8 * corners);
  for (let i = 0; i < corners; i++) {
    let left = 255;
    for (let k = 0; k < 4; k++) {
      bends[i * 8 + k] = Math.floor(roll(0, bones - 1));
      const much = k === 3 ? left : Math.floor(roll(0, left));
      bends[i * 8 + 4 + k] = much;
      left -= much;
    }
  }
  const rest = new Float32Array(16 * bones);
  for (let b = 0; b < bones; b++) rest.set(at(roll(-1, 1), roll(-1, 1), roll(-1, 1)), b * 16);
  const reach = reachOfBones(mesh, bends, rest);
  assert.equal(reach.length, bones);
  assert.equal(reach[bones - 1], 0, 'nothing hangs from the last one');
  for (let round = 0; round < 50; round++) {
    // Rows of matrices that turn, lean and stretch; the second and later ones, as in a pass with other things before it.
    const rows = new Float32Array(12 * (bones + 1)).map((_, i) => (i % 4 === 3 ? roll(-20, 20) : roll(-1.5, 1.5)));
    const [x, y, z, r] = aroundBones(rows, 1, reach);
    for (let i = 0; i < corners; i++) {
      const place = [0, 0, 0];
      for (let k = 0; k < 4; k++) {
        const bone = bends[i * 8 + k]!;
        const seen = through(rest.subarray(bone * 16), [mesh[i * 9]!, mesh[i * 9 + 1]!, mesh[i * 9 + 2]!]);
        for (let row = 0; row < 3; row++)
          for (let c = 0; c < 4; c++) place[row]! += (bends[i * 8 + 4 + k]! / 255) * rows[(bone + 1) * 12 + row * 4 + c]! * seen[c]!;
      }
      assert.ok(Math.hypot(place[0]! - x, place[1]! - y, place[2]! - z) <= r + 1e-3, `round ${round}, corner ${i}`);
    }
  }
});

test('a thing is told only of the lamps that reach it: how many, and four bits for each', () => {
  const lamp = (x: number, range: number): Light3D => ({ position: [x, 0, 0], range, color: 0xffffffff, intensity: 1, direction: [0, -1, 0], cone: -1 });
  const row = Array.from({ length: 16 }, (_, i) => lamp(i * 10, 4));
  assert.deepEqual(lampsAt([30, 0, 0, 1], row), [1, 3, 0]);
  assert.deepEqual(lampsAt([5, 0, 0, 2], row), [2, 0x10, 0], 'two at once');
  assert.deepEqual(lampsAt([5, 0, 0, 0.9], row), [0, 0, 0], 'between them it is dark');
  assert.deepEqual(lampsAt([0, 0, 0, 500], row), [16, 0x76543210, 0xfedcba98], 'a floor under all of them');
  assert.deepEqual(lampsAt(undefined, row.slice(0, 2)), [2, 0x10, 0], 'nobody knows where it is, so it may be anywhere');
  assert.deepEqual(lampsAt([0, 0, 0, 500], [...row, ...row]), [16, 0x76543210, 0xfedcba98], 'the shaders know sixteen');
});

test('what is asked first how far away it is: solid before holes, near before far, and the older one where both begin at the same place', () => {
  const all = [
    { which: 0, near: 40, holes: false },
    { which: 1, near: 3, holes: true },
    { which: 2, near: -200, holes: false },
    { which: 3, near: 3, holes: false },
    { which: 4, near: 1, holes: true },
    { which: 5, near: 3, holes: false },
  ];
  assert.deepEqual(nearFirst(all), [2, 3, 5, 0, 4, 1]);
  assert.deepEqual(nearFirst([]), []);
});
