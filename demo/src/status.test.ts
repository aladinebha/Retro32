import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shortStatus } from './status.ts';

test('the status of a game with a thousand variables is cut between two of them and stays JSON', () => {
  const small = '{"tick":4,"scene":"main","coins":3}';
  assert.equal(shortStatus(small, 4096), small);
  const vars = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`v${i}`, 'x'.repeat(i % 40)]));
  const cut = shortStatus(JSON.stringify({ tick: 4, scene: 'main', ...vars }), 4096);
  assert.ok(cut.length <= 4096 && cut.length > 4000, `${cut.length}`);
  const read = JSON.parse(cut) as Record<string, unknown>;
  assert.equal(read.scene, 'main');
  assert.equal(Object.keys(read).length - 1 + (read.more as number), 1002);
});
