import assert from 'node:assert/strict';
import test from 'node:test';
import { eulerToQuat, fmt, parseNumber, type Quat, quatToEuler, toDegrees, toRadians } from './math.ts';

const near = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) <= eps;
const sameRotation = (a: Quat, b: Quat): boolean => near(Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]), 1, 1e-9);

test('numbers are shown short and typed forgivingly, and nothing that is not a finite number is accepted', () => {
  assert.equal(fmt(1.5), '1.5');
  assert.equal(fmt(0.1 + 0.2), '0.3');
  assert.equal(fmt(-0), '0');
  assert.equal(fmt(1 / 3), '0.333333');
  assert.equal(fmt(100), '100');
  for (const [text, n] of [
    ['12', 12],
    [' -3.5 ', -3.5],
    ['2,5', 2.5],
    ['.5', 0.5],
    ['1e3', 1000],
    ['+7', 7],
  ] as const)
    assert.equal(parseNumber(text), n, text);
  for (const bad of ['', ' ', 'abc', '1.2.3', 'NaN', 'Infinity', '1e999', '0x10', '--1', '1,2,3']) assert.equal(parseNumber(bad), undefined, bad);
});

test('angles go to radians and back without drifting', () => {
  assert.equal(toDegrees(Math.PI), 180);
  assert.equal(toDegrees(toRadians(37.5)), 37.5);
  assert.ok(near(toRadians(90), Math.PI / 2, 1e-8));
});

test('rotations as angles and as quaternions agree: the identity, single axes, and a round trip over many angles', () => {
  assert.deepEqual(eulerToQuat([0, 0, 0]), [0, 0, 0, 1]);
  const yaw90 = eulerToQuat([0, 90, 0]);
  assert.ok(near(yaw90[1], Math.SQRT1_2) && near(yaw90[3], Math.SQRT1_2) && near(yaw90[0], 0) && near(yaw90[2], 0));
  const [x, y, z] = quatToEuler(yaw90);
  assert.ok(near(x, 0, 1e-6) && near(y, 90, 1e-6) && near(z, 0, 1e-6));
  let worst = 0;
  for (let x = -85; x <= 85; x += 17) {
    for (let y = -175; y <= 175; y += 35) {
      for (let z = -175; z <= 175; z += 35) {
        const q = eulerToQuat([x, y, z]);
        assert.ok(near(Math.hypot(...q), 1, 1e-12), 'a unit quaternion');
        const back = quatToEuler(q);
        const again = eulerToQuat(back);
        assert.ok(sameRotation(q, again), `${x},${y},${z} -> ${back.join(',')}`);
        worst = Math.max(worst, Math.abs(back[0] - x), Math.abs(back[1] - y), Math.abs(back[2] - z));
      }
    }
  }
  assert.ok(worst < 1e-6, `angles come back (worst error ${worst})`);
  // Looking straight up or down (the angles are not unique there) still gives a rotation that matches.
  for (const pitch of [90, -90]) assert.ok(sameRotation(eulerToQuat([pitch, 30, 0]), eulerToQuat(quatToEuler(eulerToQuat([pitch, 30, 0])))));
});
