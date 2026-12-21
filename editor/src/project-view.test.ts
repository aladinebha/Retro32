import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orderForTree, type SceneView, subtreeIds } from './project-view.ts';

const chain = (n: number): { id: number; parent?: number; name: string }[] =>
  Array.from({ length: n }, (_, i) => (i === 0 ? { id: 1, name: 'e1' } : { id: i + 1, parent: i, name: `e${i + 1}` }));

test('a scene that is one chain of 20,000 entities is put in order without running out of stack (a call for each level did, at about 6,000)', () => {
  const started = performance.now();
  const rows = orderForTree(chain(20_000));
  assert.equal(rows.length, 20_000);
  assert.equal(rows[0]?.depth, 0);
  assert.equal(rows[19_999]?.depth, 19_999);
  assert.deepEqual(rows[19_999]?.entity.id, 20_000);
  assert.equal(rows[19_999]?.hasChildren, false);
  assert.ok(performance.now() - started < 1500, 'a pass over the entities, not one for each pair');
});

test('20,000 entities side by side are put in order in one pass (the sibling lists were copied at every step)', () => {
  const flat = Array.from({ length: 20_000 }, (_, i) => ({ id: i + 1, name: `e${i + 1}` }));
  const started = performance.now();
  const rows = orderForTree(flat);
  assert.equal(rows.length, 20_000);
  assert.ok(rows.every((r, i) => r.entity.id === i + 1 && r.depth === 0));
  assert.ok(performance.now() - started < 1500);
});

test('the order is parents first, each child right after its parent, a closed branch hides what is below it, and a cycle or a missing parent does not loop', () => {
  const es = [
    { id: 1, name: 'a' },
    { id: 2, name: 'b', parent: 1 },
    { id: 3, name: 'c', parent: 2 },
    { id: 4, name: 'd', parent: 1 },
    { id: 5, name: 'e' },
    { id: 6, name: 'orphan', parent: 99 },
    { id: 7, name: 'x', parent: 8 },
    { id: 8, name: 'y', parent: 7 },
  ];
  assert.deepEqual(
    orderForTree(es).map((r) => `${r.depth}:${r.entity.name}${r.hasChildren ? '+' : ''}`),
    ['0:a+', '1:b+', '2:c', '1:d', '0:e', '0:orphan'],
    "the two entities that are each other's parent cannot be reached from a root and are not listed (the project is refused for it elsewhere)",
  );
  assert.deepEqual(
    orderForTree(es, new Set([1])).map((r) => r.entity.name),
    ['a', 'e', 'orphan'],
  );
});

test('everything below an entity is found in one pass, also for a chain of 10,000, and a cycle ends the walk', () => {
  const scene = { id: 'main', name: 'main', entities: chain(10_000) } as unknown as SceneView;
  const started = performance.now();
  assert.equal(subtreeIds(scene, 1).length, 10_000);
  assert.deepEqual(subtreeIds(scene, 9_999), [9_999, 10_000]);
  assert.ok(performance.now() - started < 1500);
  const loop = {
    id: 'l',
    name: 'l',
    entities: [
      { id: 1, name: 'a', parent: 2 },
      { id: 2, name: 'b', parent: 1 },
    ],
  } as unknown as SceneView;
  assert.deepEqual(subtreeIds(loop, 1), [1, 2]);
});
