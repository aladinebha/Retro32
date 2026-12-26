import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstSwaps, MAX_SWAPS, turned, turnedPalette, withSwap } from './sheet-colors.ts';

test('a colour goes around the wheel as light and as strong as it was, and a grey stays', () => {
  assert.equal(turned('#ff0000', 1 / 3), '#00ff00');
  assert.equal(turned('#ff0000', 2 / 3), '#0000ff');
  assert.equal(turned('#ff0000', 1 / 6), '#ffff00');
  assert.equal(turned('#804020', 1), '#804020', 'once around is where it began');
  assert.equal(turned('#804020', 1 / 3), '#208040');
  assert.equal(turned('#777777', 0.4), '#777777');
  let c = '#3a6ea5';
  for (let i = 0; i < 8; i++) c = turned(c, 1 / 8);
  for (const i of [1, 3, 5]) {
    const off = Number.parseInt(c.slice(i, i + 2), 16) - Number.parseInt('#3a6ea5'.slice(i, i + 2), 16);
    assert.ok(Math.abs(off) <= 4, `eight steps end near the start: ${c}`);
  }
});

test('a new palette is seen at once, also for a picture without colours', () => {
  assert.deepEqual(firstSwaps(['#000000', '#ff0000']), { '#ff0000': '#00ff00' });
  assert.deepEqual(firstSwaps(['#000000', '#ffffff', '#888888']), { '#ffffff': '#e8a33d' });
  assert.deepEqual(firstSwaps([]), {});
  const many = Array.from({ length: 100 }, (_, i) => `#${(0x400000 + i).toString(16)}`);
  assert.equal(Object.keys(firstSwaps(many)).length, MAX_SWAPS);
});

test('a colour shown as itself leaves the palette, which keeps at least one', () => {
  assert.deepEqual(withSwap({ '#000000': '#111111' }, '#ffffff', '#eeeeee'), { '#000000': '#111111', '#ffffff': '#eeeeee' });
  assert.deepEqual(withSwap({ '#000000': '#111111', '#ffffff': '#eeeeee' }, '#ffffff', '#ffffff'), { '#000000': '#111111' });
  assert.deepEqual(withSwap({ '#000000': '#111111' }, '#000000', '#000000'), { '#000000': '#000000' });
  assert.deepEqual(turnedPalette({ '#123456': '#ff0000' }, 1 / 3), { '#123456': '#00ff00' });
});
