import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CHANNEL_TOLERANCE, compareImages, isFailureLog } from './golden.ts';
import { validateProject } from './project-validate.ts';

const root = new URL('../../', import.meta.url);
const read = (p: string) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));

test('example projects are valid', () => {
  for (const name of ['empty-2d', 'empty-3d', 'empty-hybrid']) {
    assert.deepEqual(validateProject(read(`examples/${name}/project.json`)), [], name);
  }
});

test('invalid fixtures are rejected with a specific reason', () => {
  const expected: Record<string, RegExp> = {
    'missing-render2d.json': /render2d/,
    'duplicate-entity-id.json': /duplicated/,
    'parent-cycle.json': /cycle/,
    'unknown-start-scene.json': /entryScene/,
    'missing-engine-version.json': /engineVersion/,
    'bad-project-id.json': /\/id must match pattern/,
    'both-transforms.json': /must NOT be valid/,
    'unknown-component.json': /additional properties/,
    'future-version.json': /constant/,
    'missing-parent.json': /missing parent/,
  };
  const files = readdirSync(new URL('tests/fixtures/invalid-projects/', root));
  assert.deepEqual(files.sort(), Object.keys(expected).sort());
  for (const f of files) {
    const errors = validateProject(read(`tests/fixtures/invalid-projects/${f}`));
    assert.ok(
      errors.some((e) => expected[f]!.test(e)),
      `${f}: ${errors.join('; ')}`,
    );
  }
});

test('image comparison counts pixels beyond the channel tolerance', () => {
  const a = { width: 2, height: 1, data: new Uint8Array([0, 0, 0, 255, 100, 100, 100, 255]) };
  const b = { width: 2, height: 1, data: new Uint8Array([CHANNEL_TOLERANCE, 0, 0, 255, 100, 140, 100, 255]) };
  const r = compareImages(a, b);
  assert.equal(r.ratio, 0.5);
  assert.equal(r.maxDelta, 40);
  assert.equal(compareImages(a, { ...a, width: 1 }).ratio, 1);
});

test('console failures: errors and retro32 warnings fail a golden run', () => {
  assert.equal(isFailureLog('error', 'anything'), true);
  assert.equal(isFailureLog('warn', 'retro32: WebGPU error: bad'), true);
  assert.equal(isFailureLog('warn', 'GPU stall due to ReadPixels'), false);
  assert.equal(isFailureLog('log', 'hello'), false);
});
