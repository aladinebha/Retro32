import assert from 'node:assert/strict';
import test from 'node:test';
import { eulerToQuat, quatToEuler, type Turn, turnPoint } from './turn.ts';

const near = (got: readonly number[], want: readonly number[], what: string) => {
  for (const [i, w] of want.entries()) assert.ok(Math.abs((got[i] as number) - w) < 1e-9, `${what}: ${got} is not ${want}`);
};
const TURNS: Turn[] = [
  [30, 0, 0],
  [0, -75, 0],
  [10, 20, 30],
  [-60, 140, -170],
];
const POINT: Turn = [0.3, -1.2, 2];

test('a quarter turn about each axis goes the way the engine has it: right-handed, up is y, forward is -z', () => {
  near(turnPoint(eulerToQuat([90, 0, 0]), [0, -1, 0]), [0, 0, -1], 'a limb that hangs down swings forward with a positive x');
  near(turnPoint(eulerToQuat([0, 90, 0]), [0, 0, -1]), [-1, 0, 0], 'somebody who looks forward turns to the left with a positive y');
  near(turnPoint(eulerToQuat([0, 0, 90]), [1, 0, 0]), [0, 1, 0], 'what points to the right points up with a positive z');
});

test('angles are applied about z, then x, then y, and come back from the quaternion', () => {
  for (const a of TURNS) {
    const [x, y, z] = a;
    const inOrder = turnPoint(eulerToQuat([0, y, 0]), turnPoint(eulerToQuat([x, 0, 0]), turnPoint(eulerToQuat([0, 0, z]), POINT)));
    near(turnPoint(eulerToQuat(a), POINT), inOrder, `${a}`);
    near(quatToEuler(eulerToQuat(a)), a, `${a} and back`);
  }
});
