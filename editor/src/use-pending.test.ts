import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Pending } from './use-pending.ts';

test('y that is typed before the new x has come back is sent with the new x', () => {
  const p = new Pending<number[]>();
  const set = (shown: number[], i: number, v: number, now: number): number[] =>
    p.sent(
      shown,
      p.latest(shown, now).map((was, k) => (k === i ? v : was)),
      now,
    );
  assert.deepEqual(set([160, 160], 0, 220, 0), [220, 160]);
  assert.deepEqual(set([160, 160], 1, 168, 30), [220, 168], 'the page still shows the old x');
  assert.deepEqual(set([220, 168], 0, 5, 60), [5, 168], 'both have come back');
  assert.deepEqual(set([1, 2], 1, 3, 90), [1, 3], 'something else has moved it meanwhile, and that counts');
});

test('a value that was refused is forgotten after a while', () => {
  const p = new Pending<number[]>();
  p.sent([1, 1], [99, 1], 0);
  assert.deepEqual(p.latest([1, 1], 100), [99, 1]);
  assert.deepEqual(p.latest([1, 1], 6000), [1, 1]);
});
