import assert from 'node:assert/strict';
import test from 'node:test';
import { type ActionContext, actionFor, chordOf, isPlain, keysText, projectActions } from './actions.ts';
import { find, fits, linesIn, namesOf } from './finder.ts';
import { PLACES } from './places/places.ts';
import { itemsOf } from './ui/menu-items.ts';

const called: string[] = [];
/** A context that writes down what it is asked to do. `can` says yes to everything unless a test says otherwise. */
function context(can: Partial<ActionContext['can']> = {}): ActionContext {
  const able = {
    undo: () => 'something',
    redo: () => 'something',
    save: () => true,
    place: () => 'scene',
    chosen: () => 1,
    copied: () => 1,
    playing: () => false,
    view: () => true,
    ...can,
  };
  return new Proxy({} as ActionContext, {
    get: (_, name: string) =>
      name === 'can'
        ? new Proxy(able, { get: (o, k: string) => (o as Record<string, unknown>)[k] ?? (() => true) })
        : name === 'icons'
          ? {}
          : (...args: unknown[]) => called.push([name, ...args].join(' ')),
  });
}
const key = (k: string, more: object = {}) => ({ key: k, code: '', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...more }) as KeyboardEvent;

test('every action has a name, a place in the list and an id of its own, and no two have the same keys at the same time', () => {
  const all = projectActions(context());
  assert.ok(all.length > 40, `${all.length} actions`);
  assert.equal(new Set(all.map((a) => a.id)).size, all.length);
  assert.equal(new Set(all.map((a) => a.title)).size, all.length);
  for (const a of all) assert.ok(a.title && a.where, a.id);
  const keys = all.filter((a) => a.id !== 'game.stop').flatMap((a) => [a.keys, ...(a.also ?? [])].filter((k): k is string => k !== undefined));
  assert.deepEqual(
    keys.filter((k, i) => keys.indexOf(k) !== i),
    [],
  );
  for (const p of PLACES) if (p.id !== 'play') assert.ok(all.some((a) => a.id === `go.${p.id}`));
});

test('a key does what the list says, and only when it can be done', () => {
  called.length = 0;
  const all = projectActions(context());
  actionFor(all, key('z', { ctrlKey: true }))?.run();
  actionFor(all, key('Z', { ctrlKey: true, shiftKey: true }))?.run();
  actionFor(all, key('k', { ctrlKey: true }))?.run();
  assert.deepEqual(called, ['undo', 'redo', 'find']);
  assert.equal(actionFor(all, key('z')), undefined, 'the letter alone is another key');
  assert.equal(actionFor(projectActions(context({ undo: () => undefined })), key('z', { ctrlKey: true })), undefined);
  assert.deepEqual(chordOf('Mod+Shift+Z'), { mod: true, shift: true, alt: false, key: 'z' });
  assert.deepEqual([isPlain('W'), isPlain('Mod+Z'), isPlain('Alt+1')], [true, false, false]);
  assert.equal(keysText('Mod+Shift+Z', false), 'Ctrl Shift Z');
});

test('a menu shows the actions it names, with a line between its parts, and greys out what cannot be done', () => {
  const items = itemsOf(projectActions(context({ undo: () => undefined })), ['edit.undo', '-', 'no.such', 'project.save']);
  assert.deepEqual(
    items.map((i) => [i.title, i.disabled, i.apart, i.keys]),
    [
      ['Undo', true, false, 'Mod+Z'],
      ['Save now', false, false, 'Mod+S'],
    ],
  );
  assert.equal(itemsOf(projectActions(context()), ['edit.undo', '-', 'project.save'])[1]?.apart, true);
});

const project = {
  scenes: [
    {
      id: 'main',
      name: 'The island',
      entities: [
        { id: 1, name: 'Émile', components: {} },
        { id: 2, name: 'Red door', components: {} },
      ],
    },
  ],
  assets: [{ id: 'fox', kind: 'atlas', source: 'assets/fox.png' }],
  prefabs: [{ id: 'gold-coin', name: 'Gold coin', components: {} }],
  story: { dialogues: [{ id: 'door', passages: [] }], characters: [{ id: 'toad', name: 'Old Toad' }] },
} as never;

test('the search finds things, scenes, dialogues, characters, assets, prefabs, scripts and actions, whatever the accents and the order of the words', () => {
  const names = namesOf(project, ['scripts/door-opener.ts']);
  const first = (typed: string): string | undefined => find(names, projectActions(context()), typed)[0]?.entries[0]?.key;
  assert.equal(first('emile'), 'thing/main/1');
  assert.equal(first('door red'), 'thing/main/2');
  assert.equal(first('door'), 'dialogue/door', 'the whole name first');
  assert.equal(first('opener'), 'script/scripts/door-opener.ts');
  assert.equal(first('island'), 'scene/main');
  assert.equal(first('toad'), 'character/toad');
  assert.equal(first('fox'), 'asset/fox');
  assert.equal(first('gold'), 'prefab/gold-coin');
  assert.equal(first('undo'), 'do/edit.undo');
  assert.equal(first('qqq'), undefined);
  assert.equal(fits('Red door', undefined, 'blue'), 0);
  assert.ok(find(names, projectActions(context()), '')[0]?.entries.length ?? 0 > 40, 'with nothing typed, what can be done');
  assert.ok(!find(names, projectActions(context({ undo: () => undefined })), 'undo').some((g) => g.entries.some((e) => e.key === 'do/edit.undo')));
});

test('a line of a dialogue is found by a word in it, with the number of the line', () => {
  const [hit] = linesIn(project, 'moon', () => 'toad: Hello.\ntoad: The MOON fell.');
  assert.deepEqual(hit?.at, { id: 'door', line: 2 });
});
