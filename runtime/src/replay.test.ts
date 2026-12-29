import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buttonActions } from './input.ts';
import type { ProjectFile } from './project.ts';
import { expandInputs, HASH_EVERY, type ReplayFile, replayStart, simulationMismatches, statusMismatches } from './replay.ts';

const root = new URL('../../', import.meta.url);

test('segments expand to one input per step with button bits by action name', () => {
  const replay: ReplayFile = {
    project: 'x',
    simulation: { fixedStepHz: 60, seed: 1 },
    inputs: [
      { steps: 2, move: [127, 0] },
      { steps: 1, buttons: ['confirm', 'jump'] },
      { steps: 0, buttons: ['jump'] },
    ],
  };
  const steps = expandInputs(replay, ['jump', 'confirm', 'pause']);
  assert.deepEqual(steps, [
    { buttons: 0, move: [127, 0], look: [0, 0] },
    { buttons: 0, move: [127, 0], look: [0, 0] },
    { buttons: 0b11, move: [0, 0], look: [0, 0] },
  ]);
  assert.throws(
    () => expandInputs({ project: 'x', simulation: { fixedStepHz: 60, seed: 1 }, inputs: [{ steps: 1, buttons: ['fly'] }] }, ['jump']),
    /unknown action "fly"/,
  );
});

test('a segment says where the mouse or a finger is, and whether it is pressed', () => {
  const replay: ReplayFile = {
    project: 'x',
    simulation: { fixedStepHz: 60, seed: 1 },
    inputs: [{ steps: 1, press: [160, 90] }, { steps: 1, pointer: [160, 91] }, { steps: 1 }],
  };
  assert.deepEqual(
    expandInputs(replay, []).map((i) => i.pointer),
    [[160, 90, 2], [160, 91, 1], undefined],
  );
});

test('a segment says what the player used', () => {
  const replay = (device: string): ReplayFile => ({
    project: 'x',
    simulation: { fixedStepHz: 60, seed: 1 },
    inputs: [{ steps: 1 }, { steps: 1, device: device as 'gamepad' }],
  });
  assert.deepEqual(expandInputs(replay('gamepad'), []), [
    { buttons: 0, move: [0, 0], look: [0, 0] },
    { buttons: 0, move: [0, 0], look: [0, 0], device: 'gamepad' },
  ]);
  assert.throws(() => expandInputs(replay('piano'), []), /unknown device "piano"/);
});

test('status comparison: numbers within 1e-3, arrays element-wise, other values exactly', () => {
  assert.deepEqual(statusMismatches({ a: 1, b: [1, 2], c: 'x', d: true }, { a: 1.0005, b: [1, 2.0009], c: 'x', d: true }), []);
  assert.deepEqual(statusMismatches({ a: 1 }, { a: 1.01 }), ['a: expected 1, got 1.01']);
  assert.deepEqual(statusMismatches({ b: [1, 2] }, { b: [1] }), ['b: expected [1,2], got [1]']);
  assert.deepEqual(statusMismatches({ e: 0 }, {}), ['e: expected 0, got undefined']);
});

test('every replay file is well formed and hashes every 60 steps and at the end', () => {
  const dir = new URL('tests/replays/', root);
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 4, `found ${files.length} replays`);
  for (const f of files) {
    const replay = JSON.parse(readFileSync(new URL(f, dir), 'utf8')) as ReplayFile;
    const project = JSON.parse(readFileSync(new URL(replay.project, root), 'utf8')) as ProjectFile;
    const total = expandInputs(replay, buttonActions(project.settings.input)).length;
    const expectedSteps = [...Array.from({ length: Math.floor(total / HASH_EVERY) }, (_, i) => (i + 1) * HASH_EVERY)];
    if (total % HASH_EVERY !== 0) expectedSteps.push(total);
    assert.deepEqual(
      replay.hashes?.map((h) => h.step),
      expectedSteps,
      f,
    );
    for (const h of replay.hashes ?? []) assert.match(h.hash, /^[0-9a-f]{16}$/, f);
    assert.deepEqual(simulationMismatches(replay, project), [], f);
  }
});

test('a replay with a save says how its game begins, and one of the files does', () => {
  assert.deepEqual(replayStart({}), { begin: 'new' });
  assert.deepEqual(replayStart({ save: { format: 1, game: 'x' } }), { record: '{"format":1,"game":"x"}', begin: 'saved' });
  const file = JSON.parse(readFileSync(new URL('tests/replays/back-on-the-road.json', root), 'utf8')) as ReplayFile;
  assert.equal(replayStart(file).begin, 'saved');
});

test('replays name the simulation settings they were recorded with', () => {
  const project = { settings: { simulation: { fixedStepHz: 60, seed: 7 } } } as ProjectFile;
  const replay = (simulation: ReplayFile['simulation']): ReplayFile => ({ project: 'x', simulation, inputs: [] });
  assert.deepEqual(simulationMismatches(replay({ fixedStepHz: 60, seed: 7 }), project), []);
  assert.deepEqual(simulationMismatches(replay({ fixedStepHz: 30, seed: 8 }), project), [
    'fixedStepHz: replay recorded 30, project has 60',
    'seed: replay recorded 8, project has 7',
  ]);
  assert.deepEqual(simulationMismatches({ project: 'x', inputs: [] } as unknown as ReplayFile, project), [
    'replay does not record its simulation settings (fixedStepHz, seed)',
  ]);
});
