import assert from 'node:assert/strict';
import test from 'node:test';
import { rowsInView, SPARE, scrollFor } from './virtual.ts';

test('only the rows in view are drawn, with a few around them, however long the list is', () => {
  assert.deepEqual(rowsInView(0, 600, 30, 10_000), { first: 0, last: 20 + SPARE });
  assert.deepEqual(rowsInView(3000, 600, 30, 10_000), { first: 100 - SPARE, last: 120 + SPARE });
  for (let top = 0; top <= 300_000; top += 997) {
    const { first, last } = rowsInView(top, 600, 30, 10_000);
    assert.ok(last - first <= 21 + 2 * SPARE, `${last - first} rows at ${top}`);
    assert.ok(last === 10_000 || last * 30 >= top + 600, `an empty strip at ${top}`);
  }
});

test('a list that is short, empty, or was scrolled further than it is long now', () => {
  assert.deepEqual(rowsInView(0, 600, 30, 3), { first: 0, last: 3 });
  assert.deepEqual(rowsInView(0, 600, 30, 0), { first: 0, last: 0 });
  assert.deepEqual(rowsInView(0, 0, 30, 100, 0), { first: 0, last: 1 });
  assert.deepEqual(rowsInView(90_000, 600, 30, 10, 2), { first: 7, last: 10 });
});

test('a row is brought into view by the shortest way, and one that is there already is left where it is', () => {
  assert.equal(scrollFor(300, 600, 30, 2), 60);
  assert.equal(scrollFor(0, 600, 30, 25), 180);
  assert.equal(scrollFor(300, 600, 30, 15), 300);
});
