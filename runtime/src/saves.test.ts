import assert from 'node:assert/strict';
import test from 'node:test';
import { savedPlace } from './saves.ts';

test('where a saved game goes on is read from the text of the core, and whatever is no saved game is nothing', () => {
  const text = (saved: unknown) => JSON.stringify({ format: 1, game: 'moon', kept: {}, saved });
  assert.deepEqual(savedPlace(text({ scene: 'cave', point: 'Lantern', variables: {}, steps: 90 })), { scene: 'cave', point: 'Lantern', steps: 90 });
  assert.deepEqual(savedPlace(text({ scene: 'cave' })), { scene: 'cave', point: '', steps: 0 });
  for (const none of ['', 'x', 'null', '[]', '7', '{}', text(null), text('cave'), text({}), text({ scene: '' }), text({ scene: 7 })])
    assert.equal(savedPlace(none), undefined, none);
});
