import assert from 'node:assert/strict';
import test from 'node:test';
import { ballOf, mayBeSeen, sidesOf } from './renderer-3d/cull.ts';
import { mirroredView } from './renderer-3d/uniforms.ts';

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
