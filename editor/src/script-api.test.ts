import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { membersAt, parseApi } from './script-api.ts';

const text = readFileSync(new URL('../../protocol/scripting/retro32.d.ts', import.meta.url), 'utf8');
const api = parseApi(text);
const names = (path: string[]): string[] => (membersAt(api, path) ?? []).map((m) => m.name);

test('the objects a script can name are the ones the declarations export', () => {
  assert.deepEqual(
    api.roots.map((r) => r.name),
    ['world', 'input', 'time', 'rng', 'math', 'physics', 'audio', 'vars', 'saves', 'progress', 'texts', 'cinematics', 'log'],
  );
  assert.equal(api.roots.find((r) => r.name === 'world')?.type, 'WorldApi');
});

test('the members after a name are those of its type, with their signature and the comment above them', () => {
  assert.deepEqual(names(['world']), [
    'scene',
    'entered',
    'environment',
    'look',
    'find',
    'withTag',
    'get',
    'spawn',
    'loadScene',
    'reloadScene',
    'newGame',
    'nextGame',
    'shake',
    'effect',
    'pace',
  ]);
  const spawn = membersAt(api, ['world'])?.find((m) => m.name === 'spawn');
  assert.equal(spawn?.kind, 'method');
  assert.match(spawn?.signature ?? '', /^\(prefab: string, options\?: SpawnOptions\): Entity \| undefined$/);
  assert.match(spawn?.doc ?? '', /^Creates an entity from a prefab declared in the project\./);
  assert.equal(membersAt(api, ['world'])?.find((m) => m.name === 'scene')?.kind, 'property');
  assert.deepEqual(names(['input']), ['down', 'pressed', 'released', 'axis', 'pointer', 'device']);
  assert.ok(names(['input', 'pointer']).includes('worldX'));
  assert.deepEqual(names(['world', 'environment']), ['clearColor', 'fogColor', 'fogNear', 'fogFar', 'light', 'wetness']);
  assert.ok(names(['math']).includes('sin'));
  assert.ok(names(['rng']).includes('chance'));
  assert.deepEqual(names(['log']), ['info', 'warn', 'error']);
});

test('this is the Behavior class, and properties lead on to the type they name', () => {
  assert.deepEqual(names(['this']).slice(0, 2), ['entity', 'props']);
  assert.ok(names(['this']).includes('onUpdate'));
  assert.ok(!names(['this']).includes('constructor'));
  assert.ok(names(['this', 'entity']).includes('transform2D'));
  assert.deepEqual(names(['this', 'entity', 'transform2D']).slice(0, 4), ['x', 'y', 'rotation', 'scaleX']);
  assert.ok(names(['this', 'entity', 'parent']).includes('teleport'), 'an Entity | undefined is an Entity');
  assert.ok(names(['this', 'entity', 'controller2D']).includes('grounded'));
});

test('a path that leads nowhere offers nothing', () => {
  assert.equal(membersAt(api, []), undefined);
  assert.equal(membersAt(api, ['nothing']), undefined);
  assert.equal(membersAt(api, ['world', 'scene']), undefined, 'a string has no members here');
  assert.equal(membersAt(api, ['world', 'nothing']), undefined);
  assert.equal(membersAt(api, ['this', 'props']), undefined, 'the props type is a parameter of the class');
});
