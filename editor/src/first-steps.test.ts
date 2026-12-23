import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXAMPLE_INFO, type ExampleBundle, named } from './examples.ts';
import { forgetOrigin, originOf, rememberOrigin } from './first-steps.ts';

function keep(): { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void; size(): number } {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    size: () => map.size,
  };
}

test('the game that a project was made from is known until its first steps are closed', () => {
  const store = keep();
  assert.equal(originOf('mine', store), undefined);
  rememberOrigin('mine', 'fox-dash', store);
  rememberOrigin('another', 'coin-run', store);
  assert.equal(originOf('mine', store), 'fox-dash');
  forgetOrigin('mine', store);
  assert.equal(originOf('mine', store), undefined);
  assert.equal(originOf('another', store), 'coin-run');
  assert.equal(store.size(), 1);
});

test('a browser that keeps nothing has no first steps, and no errors either', () => {
  const full = {
    getItem: (): string | null => {
      throw new Error('no storage here');
    },
    setItem: () => {
      throw new Error('full');
    },
    removeItem: () => {
      throw new Error('no storage here');
    },
  };
  rememberOrigin('mine', 'fox-dash', full);
  assert.equal(originOf('mine', full), undefined);
  forgetOrigin('mine', full);
  assert.equal(originOf('mine', undefined), undefined);
});

test('a copy gets the name that was typed, in its project file too, and keeps the name of the game without one', () => {
  const project = { schemaVersion: '1.0.0', name: 'Fox Dash', scenes: ['scenes/main.scene.json'] };
  const bundle: ExampleBundle = {
    id: 'fox-dash',
    name: 'Fox Dash',
    kind: '2d',
    files: new Map([
      ['project.json', `${JSON.stringify(project, null, 2)}\n`],
      ['scenes/main.scene.json', '{}\n'],
    ]),
  };
  const mine = named(bundle, '  Wolf Dash ');
  assert.equal(mine.name, 'Wolf Dash');
  assert.deepEqual(JSON.parse(mine.files.get('project.json') ?? ''), { ...project, name: 'Wolf Dash' });
  assert.equal(mine.files.get('scenes/main.scene.json'), '{}\n');
  assert.equal(JSON.parse(bundle.files.get('project.json') ?? '').name, 'Fox Dash', 'the sample itself is as it was');
  assert.equal(named(bundle, '   '), bundle);
  assert.equal(named(bundle, 'x'.repeat(500)).name.length, 128);
});

test('every game says what it is and has something small to change first', () => {
  for (const { id, title, genre, blurb, steps } of EXAMPLE_INFO) {
    assert.ok(title && genre && blurb, id);
    assert.ok(steps.length >= 2 && steps.length <= 4, `${id}: ${steps.length} steps`);
    assert.equal(new Set(steps.map((s) => s.title)).size, steps.length, id);
  }
});
