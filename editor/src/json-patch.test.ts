import assert from 'node:assert/strict';
import { test } from 'node:test';
import { patchBetween } from './json-patch.ts';

test('what is taken out of a JSON box is taken out of the project, and what stays the same is not sent', () => {
  const before = { actions: { jump: { keys: ['Space'], pointer: true }, fire: { keys: ['KeyX'] } }, pointer: true };
  const after = { actions: { jump: { keys: ['Space', 'KeyZ'] } }, pointer: true };
  assert.deepEqual(patchBetween(before, after), { actions: { jump: { keys: ['Space', 'KeyZ'], pointer: null }, fire: null } });
  assert.deepEqual(patchBetween(before, before), {});
  assert.deepEqual(patchBetween(undefined, after), after, 'a value that was not there comes as a whole');
  assert.deepEqual(patchBetween([1, 2, 3], [1, 2]), [1, 2], 'a list is one value');
  assert.deepEqual(patchBetween({ a: { b: 1 } }, { a: [1] }), { a: [1] });
  assert.deepEqual(patchBetween({ a: 1, b: 2 }, {}), { a: null, b: null });
});
