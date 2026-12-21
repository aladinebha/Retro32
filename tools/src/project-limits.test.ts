import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { validateProject } from './project-validate.ts';

type Entity = { id: number; name: string; parent?: number; components: Record<string, unknown> };

const emptyProject = JSON.parse(readFileSync(fileURLToPath(new URL('../../examples/empty-2d/project.json', import.meta.url)), 'utf8')) as Record<
  string,
  unknown
>;

/** A valid 2D project (the empty example's settings) whose first scene holds `entities`, with `scenes` scenes in all. */
const project = (entities: Entity[], scenes = 1): Record<string, unknown> => ({
  ...emptyProject,
  entryScene: 's0',
  scenes: Array.from({ length: scenes }, (_, i) => ({ id: `s${i}`, name: `s${i}`, entities: i === 0 ? entities : [] })),
});
const e = (id: number, parent?: number): Entity => ({
  id,
  name: `e${id}`,
  ...(parent === undefined ? {} : { parent }),
  components: { Transform2D: { position: [0, 0] } },
});

test('the project the tests build is valid, so that what follows is about the limit and nothing else', () => {
  assert.deepEqual(validateProject(project([e(1), e(2, 1)])), []);
});

test('a parent chain of 10,000 entities is checked in a moment (the walk that started again at every entity took 3.9 s here, and 19 s for 20,000)', () => {
  const chain = Array.from({ length: 10_000 }, (_, i) => e(i + 1, i === 0 ? undefined : i));
  const started = performance.now();
  assert.deepEqual(validateProject(project(chain)), []);
  assert.ok(performance.now() - started < 1500, `took ${Math.round(performance.now() - started)} ms`);
});

test('a parent cycle is reported for every entity in it and every entity that hangs from it, and for no other', () => {
  const es = [e(1), e(2, 3), e(3, 4), e(4, 2), e(5, 4), e(6, 5), e(7, 1), e(8, 8)];
  const errors = validateProject(project(es)).filter((m) => m.includes('parent cycle'));
  const ids = errors.map((m) => Number(/entity (\d+) is part/.exec(m)?.[1])).sort((a, b) => a - b);
  assert.deepEqual(ids, [2, 3, 4, 5, 6, 8], 'the cycle 2-3-4, the two below it, and the entity that is its own parent');
});

test('the limits of the engine are the limits of the schema: 10,000 entities in a scene and 256 scenes', () => {
  const many = (n: number): Entity[] => Array.from({ length: n }, (_, i) => e(i + 1));
  assert.deepEqual(validateProject(project(many(10_000))), []);
  const over = validateProject(project(many(10_001)));
  assert.ok(
    over.some((m) => m.startsWith('/scenes/0/entities ') && m.includes('10000')),
    over.slice(0, 3).join(' | '),
  );
  assert.deepEqual(validateProject(project([e(1)], 256)), []);
  const scenes = validateProject(project([e(1)], 257));
  assert.ok(
    scenes.some((m) => m.startsWith('/scenes ') && m.includes('256')),
    scenes.slice(0, 3).join(' | '),
  );
});
