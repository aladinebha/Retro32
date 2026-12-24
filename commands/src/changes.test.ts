/** What a dry run tells: every place with what was there and what would be there. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changesBetween, type State } from './changes.ts';
import type { FileContent } from './files.ts';
import { deepFreeze, type JsonObject, type RObject } from './json.ts';

const state = (project: JsonObject, files: Record<string, FileContent> = {}): State => ({
  project: deepFreeze(project) as RObject,
  files: new Map(Object.entries(files)),
});
const entity = (id: number, name: string, x = 0) => ({ id, name, components: { Transform2D: { position: [x, 0] } } });
const base = (): JsonObject => ({
  name: 'Game',
  assets: [{ id: 'hero', kind: 'atlas', clips: { run: { frames: [0, 1], fps: 8 } } }],
  scenes: [{ id: 'main', name: 'Main', entities: [entity(1, 'Camera'), entity(2, 'Player', 5), entity(3, 'Lamp')] }],
  story: {
    dialogues: [
      {
        id: 'intro',
        passages: [
          {
            id: 'start',
            steps: [
              { type: 'say', text: 'One' },
              { type: 'say', text: 'Two' },
              { type: 'say', text: 'Three' },
            ],
          },
        ],
      },
    ],
  },
});

test('a thing that moved and a thing that is gone are two places, however the others shift', () => {
  const after = base();
  const scene = (after.scenes as JsonObject[])[0] as JsonObject;
  scene.entities = [entity(2, 'Player', 9), entity(3, 'Lamp'), entity(4, 'Door')];
  assert.deepEqual(changesBetween(state(base()), state(after)), {
    more: 0,
    changes: [
      { place: 'scene "main" › Camera (1)', path: '/scenes/0/entities/0', before: JSON.stringify(entity(1, 'Camera')) },
      {
        place: 'scene "main" › Player (2) › Transform2D › position',
        path: '/scenes/0/entities/0/components/Transform2D/position',
        before: '[5,0]',
        after: '[9,0]',
      },
      { place: 'scene "main" › Door (4)', path: '/scenes/0/entities/2', after: JSON.stringify(entity(4, 'Door')) },
    ],
  });
});

test('lines of a story are told one by one: changed, put in, taken out', () => {
  const steps = (p: JsonObject): JsonObject[] =>
    ((((p.story as JsonObject).dialogues as JsonObject[])[0] as JsonObject).passages as JsonObject[])[0]?.steps as JsonObject[];
  const places = (change: (s: JsonObject[]) => void) => {
    const p = base();
    change(steps(p));
    return changesBetween(state(base()), state(p)).changes.map((c) => [c.place, c.before, c.after]);
  };
  assert.deepEqual(
    places((s) => {
      (s[1] as JsonObject).text = 'Zwei';
    }),
    [['dialogue "intro" › passage "start" › step 2 › text', '"Two"', '"Zwei"']],
  );
  assert.deepEqual(
    places((s) => s.splice(1, 0, { type: 'say', text: 'New' })),
    [['dialogue "intro" › passage "start" › step 2', undefined, '{"type":"say","text":"New"}']],
  );
  assert.deepEqual(
    places((s) => s.splice(0, 1)),
    [['dialogue "intro" › passage "start" › step 1', '{"type":"say","text":"One"}', undefined]],
  );
});

test('an order that changed is said, and a new list is told by its items', () => {
  const p = base();
  (p.assets as JsonObject[]).push({ id: 'sky', kind: 'atlas' });
  const two = structuredClone(p);
  (two.assets as JsonObject[]).reverse();
  assert.deepEqual(changesBetween(state(p), state(two)).changes, [
    { place: 'order of the assets', path: '/assets', before: '["hero","sky"]', after: '["sky","hero"]' },
  ]);
  const without = base();
  delete without.assets;
  assert.deepEqual(
    changesBetween(state(without), state(base())).changes.map((c) => c.place),
    ['asset "hero"'],
  );
});

test('files are told by the lines that are different, and pictures by their size', () => {
  const before = { 'scripts/a.ts': 'one\ntwo\nthree\nfour', 'scripts/b.ts': 'gone', 'assets/p.png': new Uint8Array(3) };
  const after = { 'scripts/a.ts': 'one\n2\n2b\nthree\nfour', 'scripts/c.ts': 'new', 'assets/p.png': new Uint8Array(6) };
  assert.deepEqual(changesBetween(state(base(), before), state(base(), after)).changes, [
    { place: 'file scripts/a.ts › line 2', path: 'scripts/a.ts', before: 'two', after: '2\n2b' },
    { place: 'file scripts/b.ts', path: 'scripts/b.ts', before: 'gone' },
    { place: 'file assets/p.png', path: 'assets/p.png', before: 'a picture of 3 bytes', after: 'a picture of 6 bytes' },
    { place: 'file scripts/c.ts', path: 'scripts/c.ts', after: 'new' },
  ]);
});

test('nothing is hidden: long values say what is left out, and many places say how many more there are', () => {
  const p = base();
  p.note = 'x'.repeat(5000);
  const scene = (p.scenes as JsonObject[])[0] as JsonObject;
  scene.entities = [...Array(100)].map((_, i) => entity(i + 10, `E${i}`));
  const r = changesBetween(state(base()), state(p));
  assert.equal(r.changes.length, 40);
  assert.equal(r.more, 100 + 3 + 1 - 40);
  const long = changesBetween(state(base()), state({ ...base(), note: 'x'.repeat(5000) })).changes[0];
  assert.match(long?.after ?? '', /^"x{399}… \[4602 more characters\]$/);
});
