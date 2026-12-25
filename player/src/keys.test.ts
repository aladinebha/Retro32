import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveBindings } from '@retro32/runtime';
import { keyLines } from './keys.ts';

test('the list of keys names what the game listens to, and nothing else', () => {
  const b = resolveBindings();
  assert.deepEqual(
    keyLines(b, ['move']).map((l) => l.what),
    ['Move'],
  );
  assert.deepEqual(keyLines(b, ['move'])[0]?.ways[0], ['←', '↑', '↓', '→']);
  assert.deepEqual(keyLines(b, []), []);
  assert.ok(keyLines(b).length > 2, 'all of them when nobody knows');
});

test('a key that two buttons of a keyboard have is one entry, and a name in one word is readable', () => {
  const b = resolveBindings();
  const line = keyLines({ ...b, pointer: false, buttons: [{ name: 'openDoor2', keys: ['ShiftLeft', 'ShiftRight'] } as never] }, ['openDoor2']);
  assert.deepEqual(line, [{ what: 'Open door 2', ways: [['Shift']] }]);
});
