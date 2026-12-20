import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_RUN_FILE_BYTES, type RunFiles, tooLargeToRun } from './runner.ts';

const files = (project: string, scripts: RunFiles['scripts'] = []): RunFiles => ({ project, scripts });

test('a game within the limit may run; one over it is refused with a sentence that says which file and what to do', () => {
  assert.equal(tooLargeToRun(files('{}', [{ id: 'hero', code: 'x', map: '{}' }])), undefined);
  assert.equal(tooLargeToRun(files('a'.repeat(MAX_RUN_FILE_BYTES))), undefined, 'exactly the limit is allowed');
  const project = tooLargeToRun(files('a'.repeat(MAX_RUN_FILE_BYTES + 1)));
  assert.match(project ?? '', /^the project is 16\.0 MB, more than the 16 MB a file of a running game may be; make it smaller/);
  assert.match(tooLargeToRun(files('{}', [{ id: 'big', code: 'a'.repeat(MAX_RUN_FILE_BYTES + 1), map: '' }])) ?? '', /^the script "big" is /);
  assert.match(tooLargeToRun(files('{}', [{ id: 'big', code: '', map: 'a'.repeat(MAX_RUN_FILE_BYTES + 1) }])) ?? '', /^the source map of the script "big" is /);
});

test('the limit counts bytes, not characters: a project of three-byte characters can be over it while it is under the character limit of the document', () => {
  // 6 million characters of "€" are 18 million bytes: a valid project (the document allows 8,388,608 characters) that the page would not accept
  const text = '€'.repeat(6_000_000);
  assert.ok(text.length < 8_388_608);
  assert.match(tooLargeToRun(files(text)) ?? '', /^the project is 17\.2 MB/);
});
