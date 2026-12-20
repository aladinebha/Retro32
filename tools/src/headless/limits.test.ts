/** Numbers that two packages must agree on. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MAX_RUN_FILE_BYTES } from '@retro32/commands/runner';

const root = new URL('../../../', import.meta.url).pathname;

test('the runner page accepts files as large as the command layer lets a game be (the two numbers are written in two packages)', () => {
  const page = readFileSync(`${root}demo/src/game-files.ts`, 'utf8');
  const m = /export const MAX_FILE_BYTES = (\d+) \* 1024 \* 1024;/.exec(page);
  assert.ok(m, 'MAX_FILE_BYTES is written as <n> * 1024 * 1024');
  assert.equal(Number(m[1]) * 1024 * 1024, MAX_RUN_FILE_BYTES);
});
