import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FixedStepClock } from './clock.ts';

const make = () => new FixedStepClock({ stepHz: 60, maxStepsPerFrame: 5 });
const STEP = 1000 / 60;

test('first frame runs no steps, then whole steps accumulate', () => {
  const c = make();
  assert.deepEqual(c.advance(1000), { steps: 0, alpha: 1 });
  const a = c.advance(1000 + STEP * 1.5);
  assert.equal(a.steps, 1);
  assert.ok(Math.abs(a.alpha - 0.5) < 1e-9);
  const b = c.advance(1000 + STEP * 3);
  assert.equal(b.steps, 2);
  assert.ok(b.alpha < 1e-9);
});

test('60 Hz display at 60 Hz steps runs one step per frame on average', () => {
  const c = make();
  let total = 0;
  c.advance(0);
  for (let f = 1; f <= 600; f++) total += c.advance(f * STEP).steps;
  assert.ok(total >= 599 && total <= 600, `ran ${total} steps`);
});

test('144 Hz display runs fewer steps than frames with a moving alpha', () => {
  const c = make();
  c.advance(0);
  let total = 0;
  const alphas = new Set<number>();
  for (let f = 1; f <= 144; f++) {
    const a = c.advance((f * 1000) / 144);
    total += a.steps;
    alphas.add(Math.round(a.alpha * 100));
  }
  assert.ok(total >= 59 && total <= 60, `ran ${total} steps in one second`);
  assert.ok(alphas.size > 10, 'alpha varies between frames');
});

test('overload cap drops time instead of spiralling', () => {
  const c = make();
  c.advance(0);
  const a = c.advance(1000); // one second in a single frame = 60 steps due
  assert.equal(a.steps, 5);
  assert.ok(Math.abs(c.droppedMs - 55 * STEP) < 1e-6);
  // Afterwards it runs normally again.
  assert.equal(c.advance(1000 + STEP).steps, 1);
});

test('pause stops steps; stepOnce runs exactly one', () => {
  const c = make();
  c.advance(0);
  c.paused = true;
  assert.equal(c.advance(100).steps, 0);
  c.stepOnce();
  c.stepOnce();
  assert.equal(c.advance(200).steps, 2);
  assert.equal(c.advance(300).steps, 0);
  c.paused = false;
  // Time spent paused does not turn into a burst of steps.
  assert.equal(c.advance(300 + STEP).steps, 1);
});

test('stepOnce is ignored while running', () => {
  const c = make();
  c.advance(0);
  c.stepOnce();
  assert.equal(c.advance(STEP * 0.5).steps, 0);
});

test('time scale slows down and speeds up', () => {
  const slow = make();
  slow.timeScale = 0.5;
  slow.advance(0);
  assert.equal(slow.advance(STEP * 4).steps, 2);
  const fast = make();
  fast.timeScale = 2;
  fast.advance(0);
  assert.equal(fast.advance(STEP * 2).steps, 4);
});

test('resetTiming forgets the gap (hidden page)', () => {
  const c = make();
  c.advance(0);
  c.resetTiming();
  assert.equal(c.advance(60_000).steps, 0);
  assert.equal(c.droppedMs, 0);
  assert.equal(c.advance(60_000 + STEP).steps, 1);
});

test('clock time going backwards runs nothing', () => {
  const c = make();
  c.advance(1000);
  assert.equal(c.advance(900).steps, 0);
});

test('invalid options are rejected', () => {
  assert.throws(() => new FixedStepClock({ stepHz: 0, maxStepsPerFrame: 5 }), RangeError);
  assert.throws(() => new FixedStepClock({ stepHz: 60, maxStepsPerFrame: 0 }), RangeError);
});
