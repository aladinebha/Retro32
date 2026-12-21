import assert from 'node:assert/strict';
import test from 'node:test';
import { dismiss, dismissActionToasts, toast, toasts } from './toasts.ts';

test('leaving a project takes away the messages that have a button, and keeps the others', () => {
  toast('info', 'Saved.', { ms: 60_000 });
  toast('info', 'Deleted Coin 1.', { ms: 60_000, action: { label: 'Undo', run: () => undefined } });
  toast('error', 'Nothing was saved.', { ms: 60_000 });
  assert.equal(toasts.get().length, 3);
  dismissActionToasts();
  assert.deepEqual(
    toasts.get().map((t) => t.text),
    ['Saved.', 'Nothing was saved.'],
  );
  for (const t of toasts.get()) dismiss(t.id);
  assert.equal(toasts.get().length, 0);
});
