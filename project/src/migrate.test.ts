// biome-ignore-all lint/suspicious/noThenProperty: it is what the steps of a condition are called in the project file
// biome-ignore-all lint/suspicious/noTemplateCurlyInString: these are scripts in quotes
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StoryDialogue } from '@retro32/protocol/story';
import { lineIds } from './lines.ts';
import { toNewest } from './migrate.ts';
import { usesInScript } from './variables.ts';

const NONE = new Map<string, string>();

const old = {
  schemaVersion: 1,
  engineVersion: '0.1.0',
  id: 'tale',
  name: 'Tale',
  kind: '2d',
  settings: {},
  assets: [],
  scenes: [
    { id: 'main', name: 'Main', entities: [{ id: 1, name: 'Hud', components: { Text2D: { atlas: 'letters', text: '{coins:3} of {all}, {not a name}' } } }] },
  ],
  prefabs: [{ id: 'sign', name: 'Sign', components: { Text2D: { atlas: 'letters', text: '{sign}' } } }],
  story: {
    characters: [{ id: 'hero', name: '{name}' }],
    dialogues: [
      {
        id: 'intro',
        passages: [
          {
            id: 'start',
            steps: [
              { type: 'say', who: 'hero', text: 'I have {coins}.' },
              { type: 'set', var: 'met', value: true },
              { type: 'add', var: 'half', value: 0.5 },
              { type: 'set', var: 'half', value: 1 },
              { type: 'set', var: 'mixed', value: 1 },
              { type: 'set', var: 'mixed', value: 'one' },
              { type: 'set', var: 'ending', value: 'good' },
              {
                type: 'if',
                when: { all: [{ var: 'coins', gt: 2 }, { not: { var: 'key', equals: true } }, { var: 'ending', equals: 3 }] },
                then: [{ type: 'choose', choices: [{ text: 'Buy {thing}', when: { var: 'met', equals: true } }] }],
              },
            ],
          },
        ],
      },
    ],
  },
  entryScene: 'main',
};

test('an old project gets its variables declared, from every place that names one', () => {
  const files = new Map([
    ['scripts/coin.ts', "import { vars } from 'retro32';\nvars.set('coins', 3);\nvars.set('speed', 1 + dt);\nvars.set(`door_${n}`, true);"],
    ['tests/a.test.json', '{ "text": "vars.set(\'unrelated\', 1)" }'],
  ]);
  const { project, from } = toNewest(old, files);
  assert.equal(from, 1);
  assert.equal(project.schemaVersion, 2);
  assert.deepEqual(project.variables, [
    { id: 'all', type: 'any' },
    { id: 'coins', type: 'int' },
    { id: 'ending', type: 'any' },
    { id: 'half', type: 'number' },
    { id: 'key', type: 'any' },
    { id: 'met', type: 'bool' },
    { id: 'mixed', type: 'any' },
    { id: 'name', type: 'any' },
    { id: 'sign', type: 'any' },
    { id: 'speed', type: 'any' },
    { id: 'thing', type: 'any' },
    { begins: 'door_', type: 'any', label: 'Names that scripts make up' },
  ]);
  assert.deepEqual(Object.keys(project).slice(0, 8), ['schemaVersion', 'engineVersion', 'id', 'name', 'kind', 'settings', 'variables', 'assets']);
  const dialogues = (project.story as { dialogues: StoryDialogue[] }).dialogues;
  assert.equal(lineIds(dialogues[0]?.passages ?? []).length, 2);
  assert.equal(JSON.stringify(old).includes('"id":"intro.'), false, 'the old project is not touched');
});

test('what a script does with variables is read without running it, and what cannot be told allows every name', () => {
  const uses = (code: string) => {
    const { uses, madeUp } = usesInScript(`import { Behavior, vars } from 'retro32';\n${code}`, 'x');
    return [uses.map((u) => (u.puts ? `${u.name}=${u.puts}` : u.name)).join(' '), madeUp];
  };
  assert.deepEqual(uses(`vars.set('a', 1); vars.set("b", -1.5); vars.set(\`c\`, 'x'); vars.set('d', false); vars.get('e'); vars.delete('f')`), [
    'a=int b=number c=text d=bool e f',
    [],
  ]);
  assert.deepEqual(uses(`vars.set('a', [1, 2]); vars.set('b', x); vars?.get( 'c' )`), ['a=any b=any c', []]);
  assert.deepEqual(uses(`vars.get('lit_' + n); vars.get(\`lamp_\${n}\`)`), ['', ['lit_', 'lamp_']]);
  for (const code of ['vars.get(name)', 'vars.get(`${name}_x`)', 'const v = vars;', 'const { get } = vars;', "vars.get(a ? 'b' : 'c')"])
    assert.deepEqual(uses(code), ['', ['']], code);
  assert.deepEqual(usesInScript("import { vars as v } from 'retro32';\nv.set('a', 1);", 'x').madeUp, ['']);
  assert.deepEqual(usesInScript("import { world } from 'retro32';\nworld.find('vars');", 'x').madeUp, [''], 'too much is allowed rather than too little');
});

test('a project of the newest version stays the very object it is, and one of a newer version is refused with a sentence', () => {
  const { story: _, ...newest } = { ...old, schemaVersion: 2 };
  assert.equal(toNewest(newest, NONE).project, newest);
  assert.throws(() => toNewest({ ...old, schemaVersion: 3 }, NONE), /made by a newer version of retro32 than this one, which reads versions 1 to 2/);
  // Somebody wrote a line by hand: it has an id as soon as the project is opened, and the same one every time.
  const byHand = { ...old, schemaVersion: 2 };
  const ids = [1, 2].map(() => {
    const { project, from } = toNewest(byHand, NONE);
    assert.equal(from, undefined);
    return lineIds((project.story as { dialogues: StoryDialogue[] }).dialogues[0]?.passages ?? []);
  });
  assert.equal(ids[0]?.length, 2);
  assert.deepEqual(ids[0], ids[1]);
});
