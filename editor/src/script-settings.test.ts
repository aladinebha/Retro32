import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { settingsIn, settingsOf, settingsSchema } from './script-settings.ts';

const SCRIPT = `import { Behavior, world } from 'retro32';

/** A class with a comment about { braces } and extends Behavior<{ wrong: number }>. */
const note = 'extends Behavior<{ alsoWrong: number }>';

export default class Runner extends Behavior<{
  /**
   * How fast the fox runs at first,
   * in pixels per second. @min 20 @max 400
   */
  speed?: number;
  // Whether crows come.
  crows?: boolean
  readonly mood?: 'calm' | 'wild';
  /** The colour of the scarf. */
  scarf?: string; names?: readonly string[];
  steps: number[]
  odd?: { nested: number; more: string };
  either?: number | string;
  last:
    | 'a'
    | 'b'
}> {
  onUpdate(): void {
    const speed = this.props.speed ?? 120;
    const again = this.props.speed ?? 999;
    if (this.props.crows ?? true) world.spawn('crow');
    const scarf = this.props.scarf ?? '#ff8800';
    const mood = this.props.mood ?? 3;
  }
}
`;

test('what a script takes is read from its class, with the comments, the limits and what the code falls back to', () => {
  assert.deepEqual(settingsIn(SCRIPT), {
    speed: { type: 'number', description: 'How fast the fox runs at first, in pixels per second.', minimum: 20, maximum: 400, default: 120 },
    crows: { type: 'boolean', description: 'Whether crows come.', default: true },
    mood: { type: 'string', enum: ['calm', 'wild'] },
    scarf: { type: 'string', description: 'The colour of the scarf.', default: '#ff8800' },
    names: { type: 'array', items: { type: 'string' } },
    steps: { type: 'array', items: { type: 'number' } },
    last: { type: 'string', enum: ['a', 'b'] },
  });
});

test('the type may have a name of its own, and a script that takes nothing has no settings', () => {
  const named = 'type Settings = {\n  /** Lives. */\n  lives?: number;\n};\nexport default class A extends Behavior<Settings> {}';
  assert.deepEqual(settingsIn(named), { lives: { type: 'number', description: 'Lives.' } });
  assert.deepEqual(settingsIn(named.replace('type Settings =', 'interface Settings')), { lives: { type: 'number', description: 'Lives.' } });
  for (const text of [
    '',
    'export default class A extends Behavior {}',
    'extends Behavior<',
    'extends Behavior<Gone> {}',
    'extends Behavior<{',
    'extends Behavior<{ a',
    "extends Behavior<{ a: '",
  ])
    assert.deepEqual(settingsIn(text), {}, text);
});

test('the form has what the script takes, then what the entity has besides; colours are picked', () => {
  const { properties } = settingsSchema(settingsIn(SCRIPT), { speed: 90, extra: 3, label: 'hi', flags: [1, 2], who: ['a'] });
  assert.deepEqual(Object.keys(properties ?? {}), ['speed', 'crows', 'mood', 'scarf', 'names', 'steps', 'last', 'extra', 'label', 'flags', 'who']);
  assert.match('#ff8800', new RegExp(properties?.scarf?.pattern ?? 'none'));
  assert.deepEqual(
    [properties?.extra, properties?.flags, properties?.who],
    [{ type: 'number' }, { type: 'array', items: { type: 'number' } }, { type: 'array', items: { type: 'string' } }],
  );
  assert.deepEqual(settingsSchema({}, {}), { type: 'object', properties: {} });
});

test('a class that a script takes from another one brings its settings along', () => {
  const files: Record<string, string> = {
    'scripts/foe.ts': `import { Behavior } from 'retro32';
export abstract class Foe<P extends FoeSettings = FoeSettings> extends Behavior<P> {}
export interface FoeSettings { hearts?: number }`,
    'scripts/plain-foe.ts': `import { Behavior } from 'retro32';
export abstract class Foe extends Behavior<{
  /** How many hits it takes. @min 1 */
  hearts?: number;
  hop?: number;
}> {
  hearts = this.props.hearts ?? 3;
}`,
    'scripts/foes/slime.ts': `import { Foe } from '../plain-foe';\nexport default class Slime extends Foe {}`,
    'scripts/foes/king.ts': `import Slime from './slime';\nexport default class King extends Slime<{ children?: number }> {}`,
    'scripts/a.ts': `import B from './b';\nexport default class A extends B {}`,
    'scripts/b.ts': `import A from './a';\nexport default class B extends A {}`,
    'scripts/lost.ts': `import { Foe } from './gone';\nexport default class Lost extends Foe {}`,
  };
  const of = (file: string) => settingsOf(file, (f) => files[f]);
  const hearts = { type: 'number', description: 'How many hits it takes.', minimum: 1, default: 3 };
  assert.deepEqual(of('scripts/foes/slime.ts'), { hearts, hop: { type: 'number' } });
  assert.deepEqual(of('scripts/foes/king.ts'), { hearts, hop: { type: 'number' }, children: { type: 'number' } });
  for (const file of ['scripts/a.ts', 'scripts/lost.ts', 'scripts/none.ts']) assert.deepEqual(of(file), {}, file);
});

test('names that every object has are names like any other, and a hostile text is read in no time', () => {
  const read = settingsIn('extends Behavior<{ constructor: number; __proto__: number }> { x = this.props.toString ?? 1 }');
  assert.deepEqual(Object.entries(read), [['constructor', { type: 'number' }]]);
  const start = performance.now();
  for (const text of [
    `extends Behavior<{${'a:'.repeat(40_000)}`,
    `extends Behavior<{${'\n'.repeat(80_000)}`,
    `extends Behavior<{ a: number${'\n'.repeat(80_000)}`,
    `extends Behavior<{${'a: number;'.repeat(9_000)}`,
    `${'props.a ?? 1;'.repeat(9_000)}`,
    `/**${'@min '.repeat(20_000)}`,
    '('.repeat(80_000),
  ])
    settingsIn(text);
  assert.ok(performance.now() - start < 2_000, `${performance.now() - start} ms`);
});

test('every script of the samples can be read', () => {
  const root = new URL('../../examples/', import.meta.url);
  for (const game of readdirSync(root)) {
    const dir = new URL(`${game}/scripts/`, root);
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      // A sample without scripts.
    }
    for (const n of names) settingsIn(readFileSync(new URL(n, dir), 'utf8'));
  }
});
