import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { INVALID_FIXTURE_REASONS } from './fixtures.ts';
import { CHANNEL_TOLERANCE, compareImages, isFailureLog } from './golden.ts';
import { findDuplicateKey, validateProjectText } from './project-validate.ts';
import { serve } from './static-server.ts';

const root = new URL('../../', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), 'utf8');

test('example projects are valid', () => {
  const names = readdirSync(new URL('examples/', root), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);
  assert.ok(names.includes('coin-run') && names.includes('gem-garden'), names.join(', '));
  for (const name of names) assert.deepEqual(validateProjectText(read(`examples/${name}/project.json`)), [], name);
});

test('invalid fixtures are rejected with a specific reason', () => {
  const files = readdirSync(new URL('tests/fixtures/invalid-projects/', root));
  assert.deepEqual(files.sort(), Object.keys(INVALID_FIXTURE_REASONS).sort());
  for (const f of files) {
    const errors = validateProjectText(read(`tests/fixtures/invalid-projects/${f}`));
    const reason = INVALID_FIXTURE_REASONS[f]!;
    assert.ok(
      errors.some((e) => e.includes(reason)),
      `${f}: expected "${reason}", got ${errors.join('; ')}`,
    );
  }
});

test('duplicate JSON keys are found per object, after decoding escapes', () => {
  assert.equal(findDuplicateKey('{"a": 1, "b": {"a": 2}, "c": [{"a": 3}, {"a": 4}]}'), undefined, 'same key in different objects');
  assert.deepEqual(findDuplicateKey('{"a": {"x": 1, "y": "x", "x": 2}}'), { key: 'x', offset: 25 });
  assert.deepEqual(findDuplicateKey('{"\\u0061": 1, "a": 2}'), { key: 'a', offset: 14 }, 'escapes are decoded');
  assert.equal(findDuplicateKey('{"k": "say \\"k\\"", "v": ["k", "k"]}'), undefined, 'strings that are values are not keys');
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

test('dev server: serves its folder and rejects bad escapes and paths outside it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'r32-serve-'));
  mkdirSync(join(dir, 'site'));
  mkdirSync(join(dir, 'site-private'));
  writeFileSync(join(dir, 'site', 'index.html'), 'ok');
  writeFileSync(join(dir, 'site-private', 'secret.txt'), 'secret');
  const server = await serve(join(dir, 'site'), 0);
  const { port } = server.address() as AddressInfo;
  const status = async (path: string) => (await fetch(`http://127.0.0.1:${port}${path}`)).status;
  try {
    assert.equal(await status('/'), 200);
    assert.equal(await status('/missing.js'), 404);
    assert.equal(await status('/%E0%A4%A'), 400);
    // An encoded slash is refused outright (400), not resolved and then checked (it was a way to
    // reach a file under a second name); the folder check behind it still has the last word.
    assert.equal(await status('/..%2fsite-private/secret.txt'), 400);
    assert.equal(await status('/..%2f..%2f..%2fetc/hosts'), 400);
  } finally {
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a project file cannot make the script reader open a file outside scripts/', async () => {
  const { readProjectScripts } = await import('./script-compiler.ts');
  const dir = mkdtempSync(join(tmpdir(), 'r32-proj-'));
  mkdirSync(join(dir, 'scripts'));
  writeFileSync(join(dir, 'secret.txt'), 'top secret');
  writeFileSync(join(dir, 'scripts', 'ok.ts'), 'export {};');
  const project = (source: string) => ({ schemaVersion: 1, assets: [{ id: 'a', kind: 'script', source }] });
  try {
    for (const [source, text] of [
      ['scripts/ok.ts', 'export {};'],
      ['../secret.txt', ''],
      ['scripts/../secret.txt', ''],
      [join(dir, 'secret.txt'), ''],
      ['scripts/ok.ts\0', ''],
    ] as const) {
      writeFileSync(join(dir, 'project.json'), JSON.stringify(project(source)));
      assert.deepEqual(readProjectScripts(join(dir, 'project.json')), [{ id: 'a', file: source, text, declared: undefined }], JSON.stringify(source));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
