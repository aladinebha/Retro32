/** Numbers that two packages must agree on. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MAX_RUN_FILE_BYTES } from '@retro32/commands/runner';
import { MAX_PROJECT_BYTES, MAX_PROJECT_VALUES, MAX_RECORD_BYTES } from '@retro32/protocol/limits';

const root = new URL('../../../', import.meta.url).pathname;

test('the runner page accepts files as large as the command layer lets a game be (the two numbers are written in two packages)', () => {
  const page = readFileSync(`${root}demo/src/game-files.ts`, 'utf8');
  const m = /export const MAX_FILE_BYTES = (\d+) \* 1024 \* 1024;/.exec(page);
  assert.ok(m, 'MAX_FILE_BYTES is written as <n> * 1024 * 1024');
  assert.equal(Number(m[1]) * 1024 * 1024, MAX_RUN_FILE_BYTES);
});

test('a project may be as large everywhere as the engine lets it be', () => {
  const core = (file: string, pattern: RegExp): number => {
    const m = pattern.exec(readFileSync(`${root}core/crates/engine/src/${file}`, 'utf8'));
    assert.ok(m, `${pattern} is in ${file}`);
    return Number(m[1]?.replaceAll('_', ''));
  };
  assert.equal(core('project.rs', /pub const MAX_PROJECT_BYTES: usize = (\d+) \* 1024 \* 1024;/) * 1024 * 1024, MAX_PROJECT_BYTES);
  assert.equal(core('json.rs', /pub const MAX_VALUES: usize = ([\d_]+);/), MAX_PROJECT_VALUES);
  assert.equal(core('save.rs', /pub const MAX_RECORD_BYTES: usize = (\d+) \* 1024;/) * 1024, MAX_RECORD_BYTES);
  assert.ok(MAX_RUN_FILE_BYTES >= MAX_PROJECT_BYTES, 'the runner page takes every project that the engine takes');
});
