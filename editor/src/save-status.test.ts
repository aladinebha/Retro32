import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Approval } from './host.ts';
import { saveStatus } from './save-status.ts';

const ask: Approval = { id: 'c1', method: 'project.save', summary: 'put the project back', origin: 'autosave' };
const host = (
  over: Partial<{ saveError: string | undefined; saving: boolean; dirty: boolean; savedAt: number | undefined; approvals: readonly Approval[] }> = {},
) => ({
  saveError: undefined,
  saving: false,
  dirty: false,
  savedAt: undefined,
  approvals: [],
  ...over,
});

test('the bar says "Saved" only when nothing is on its way: not while typed text waits to reach the project, nor while its write (and the check inside it) runs', () => {
  assert.equal(saveStatus(host()).text, 'Saved');
  assert.equal(saveStatus(host({ savedAt: Date.UTC(2026, 11, 21, 8, 9) }), { dirty: false, saving: false }).tone, 'ok');
  assert.deepEqual(saveStatus(host(), { dirty: true, saving: false }), { text: 'Unsaved changes', tone: 'warn' });
  assert.deepEqual(saveStatus(host(), { dirty: false, saving: true }), { text: 'Saving…', tone: 'busy' });
  assert.deepEqual(saveStatus(host({ dirty: true })), { text: 'Unsaved changes', tone: 'warn' });
  assert.deepEqual(saveStatus(host({ saving: true, dirty: true })), { text: 'Saving…', tone: 'busy' });
});

test('a save that waits for the person\u2019s answer says so; it is not "Saving…" and not "Saved"', () => {
  assert.deepEqual(saveStatus(host({ saving: true, dirty: true, approvals: [ask] })), { text: 'Waiting for your answer', tone: 'warn' });
  assert.deepEqual(saveStatus(host({ dirty: true, approvals: [{ ...ask, method: 'scene.delete' }] })), { text: 'Unsaved changes', tone: 'warn' });
});

test('an error comes first, and says it was not saved', () => {
  assert.deepEqual(saveStatus(host({ saveError: 'the disk is full', saving: true }), { dirty: true, saving: true }), {
    text: 'Not saved: the disk is full',
    tone: 'error',
  });
});
