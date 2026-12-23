import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RObject } from './json.ts';
import { lossesOf, type SavedState } from './losses.ts';

const entity = (id: number, name: string): RObject => ({ id, name, components: { Transform2D: {} } });

function state(scenes: { id: string; entities: RObject[] }[], extra: Record<string, unknown> = {}, files: [string, string][] = []): Draft {
  return { project: { id: 'p', name: 'P', scenes: scenes.map((s) => ({ name: s.id, ...s })), ...extra }, files: new Map(files) };
}

type Draft = { project: Record<string, unknown>; files: Map<string, string> };
const asState = (d: Draft): SavedState => d as unknown as SavedState;
const lossesOfDrafts = (a: Draft, b: Draft): string[] => lossesOf(asState(a), asState(b));

const base = (): Draft =>
  state(
    [{ id: 'main', entities: [entity(1, 'Camera'), entity(2, 'Hero'), entity(3, 'Coin')] }],
    { assets: [{ id: 'hero', kind: 'atlas' }], prefabs: [{ id: 'coin', name: 'Coin' }] },
    [
      ['scripts/hero.ts', 'x'.repeat(400)],
      ['tests/a.test.json', '{}'],
    ],
  );

test('a save that only adds or changes things loses nothing', () => {
  const before = base();
  const after = base();
  const scene = (after.project.scenes as RObject[])[0] as { entities: RObject[] };
  scene.entities.push(entity(4, 'New'));
  scene.entities[1] = { ...entity(2, 'Hero renamed') };
  after.files.set('scripts/hero.ts', 'y'.repeat(900));
  after.files.set('scripts/new.ts', 'export {};');
  assert.deepEqual(lossesOfDrafts(before, after), []);
});

test('removed entities, scenes, assets and prefabs are named', () => {
  const before = base();
  const after = base();
  const scene = (after.project.scenes as RObject[])[0] as { entities: RObject[] };
  scene.entities.splice(1, 2);
  after.project.assets = [];
  after.project.prefabs = [];
  const lost = lossesOfDrafts(before, after);
  assert.deepEqual(lost, ['removes 2 entities ("Hero", "Coin") from scene "main" (3 → 1)', 'removes 1 asset ("hero")', 'removes 1 prefab ("Coin")']);

  const gone = base();
  gone.project.scenes = [];
  assert.deepEqual(lossesOfDrafts(before, gone), ['removes scene "main" with 3 entities']);
});

test('an asset renamed (the same picture, grid and kind under another id) is not a loss; one removed, or replaced by something else, is', () => {
  const before = base();
  const renamed = base();
  const hero = (renamed.project.assets as RObject[])[0] as RObject;
  renamed.project.assets = [{ ...hero, id: 'player' }];
  assert.deepEqual(lossesOfDrafts(before, renamed), []);
  const changed = base();
  changed.project.assets = [{ ...hero, id: 'player', source: 'builtin:coin' }];
  assert.deepEqual(lossesOfDrafts(before, changed), ['removes 1 asset ("hero")']);
  // two assets that were the same, one renamed and one removed: one of them is lost
  const twins = base();
  twins.project.assets = [hero, { ...hero, id: 'hero2' }];
  const oneGone = base();
  oneGone.project.assets = [{ ...hero, id: 'player' }];
  assert.deepEqual(lossesOfDrafts(twins, oneGone), ['removes 1 asset ("hero2")']);
});

test('a file that becomes less than half its size is reported; a small file or a modest cut is not', () => {
  const before = base();
  const half = base();
  half.files.set('scripts/hero.ts', 'x'.repeat(250));
  assert.deepEqual(lossesOfDrafts(before, half), [], 'a cut of less than half is an edit');
  const tiny = base();
  tiny.files.set('tests/a.test.json', '');
  assert.deepEqual(lossesOfDrafts(before, tiny), [], 'two characters are not worth a question');
  const empty = base();
  empty.files.set('scripts/hero.ts', 'export {};');
  assert.deepEqual(lossesOfDrafts(before, empty), ['makes scripts/hero.ts much smaller (400 → 10 characters)']);
});

test('a project description that collapses is reported', () => {
  const big = state([{ id: 'main', entities: [] }], { note: 'n'.repeat(5000) });
  const small = state([{ id: 'main', entities: [] }]);
  const lost = lossesOfDrafts(big, small);
  assert.equal(lost.length, 1);
  assert.match(lost[0] ?? '', /^makes the project description much smaller \(\d+ → \d+ characters\)$/);
});

test('names come from files anyone may have written: control characters are replaced and long names cut', () => {
  const before = state([{ id: 'main', entities: [entity(1, 'a\u001b[2Jb\nc'), entity(2, 'x'.repeat(100))] }]);
  const after = state([{ id: 'main', entities: [] }]);
  const [line] = lossesOfDrafts(before, after);
  assert.ok(line);
  assert.ok(
    [...line].every((ch) => (ch.codePointAt(0) ?? 0) >= 32),
    'no control characters',
  );
  assert.match(line, /"a\?\[2Jb\?c"/);
  assert.ok(line.length < 200);
});

test('a long list is cut after six items', () => {
  const before = state(Array.from({ length: 9 }, (_, i) => ({ id: `s${i}`, entities: [entity(1, 'e')] })));
  const after = state([]);
  const lost = lossesOfDrafts(before, after);
  assert.equal(lost.length, 7);
  assert.equal(lost.at(-1), 'and 3 more');
});

test('odd shapes do not throw: missing lists, non-objects, ids that are not strings or numbers', () => {
  const odd: Draft = { project: { scenes: [1, null, { id: {} }, { id: 'a', entities: 'no' }], assets: 'x' }, files: new Map<string, string>() };
  assert.doesNotThrow(() => lossesOfDrafts(odd, odd));
  assert.doesNotThrow(() => lossesOfDrafts(odd, { project: {}, files: new Map() }));
});

test('a tile map that loses most of its tiles is named, and one that is only changed is not', () => {
  const withMap = (tiles: number): Draft => {
    const d = base();
    const chunk = { at: [0, 0], tiles: Array.from({ length: 256 }, (_, i) => (i < tiles ? 1 : -1)) };
    const map = { id: 7, name: 'Ground', components: { Transform2D: {}, Tilemap2D: { atlas: 'tiles', ...(tiles > 0 ? { chunks: [chunk] } : {}) } } };
    ((d.project.scenes as RObject[])[0] as { entities: unknown[] }).entities.push(map);
    d.project.prefabs = [{ ...map, id: 'piece' }];
    return d;
  };
  assert.deepEqual(lossesOfDrafts(withMap(200), withMap(12)), [
    'empties most of the tile map "Ground" in scene "main" (200 → 12 tiles)',
    'empties most of the tile map "Ground" of a prefab (200 → 12 tiles)',
  ]);
  assert.equal(lossesOfDrafts(withMap(60), withMap(0)).length, 2);
  assert.deepEqual(lossesOfDrafts(withMap(200), withMap(150)), []);
  assert.deepEqual(lossesOfDrafts(withMap(40), withMap(0)), [], 'a handful of tiles is nothing to ask about');
  assert.deepEqual(lossesOfDrafts(withMap(12), withMap(200)), []);
});
