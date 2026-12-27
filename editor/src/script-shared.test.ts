import assert from 'node:assert/strict';
import test from 'node:test';
import { scriptTemplate, sharedTemplate } from './script-model.ts';
import { importable, importChange, isShared, sharedNames, specifierTo } from './script-shared.ts';

test('a script that only other scripts can use is told from one that a thing of the game runs', () => {
  assert.equal(isShared(sharedTemplate('helpers')), true);
  assert.equal(isShared(scriptTemplate('Hero')), false);
  assert.equal(isShared(''), false, 'an empty file is nothing yet');
  assert.equal(isShared('class A {}\nexport { A as default };'), false);
  assert.equal(isShared("import { Behavior } from 'retro32';\nexport class Hero extends Behavior {}"), false, 'it only lacks a word');
  assert.equal(isShared("import { Behavior } from 'retro32';\nexport abstract class Foe extends Behavior {}"), true);
});

test('what a script exports by name is found with what stands above it', () => {
  const text = `import { math } from 'retro32';

/** How strong
 * a blow is. */
export const STRONG = 3;
const own = 1;
export function hurt(n: number, by = STRONG): number {
  return math.max(0, n - by);
}
/** Whoever hits. */
export abstract class Foe<T> extends Behavior {
}
export interface Blow { power: number }
export type Side = 'left' | 'right';
export default class No {}
  export const inside = 1;
`;
  assert.deepEqual(sharedNames(text), [
    { name: 'STRONG', kind: 'constant', signature: '= 3', doc: 'How strong a blow is.' },
    { name: 'hurt', kind: 'function', signature: '(n: number, by = STRONG): number', doc: '' },
    { name: 'Foe', kind: 'class', signature: '<T> extends Behavior', doc: 'Whoever hits.' },
    { name: 'Blow', kind: 'type', signature: '{ power: number }', doc: '' },
    { name: 'Side', kind: 'type', signature: "= 'left' | 'right'", doc: '' },
  ]);
});

test('a script is named from where the other one is', () => {
  assert.equal(specifierTo('scripts/hero.ts', 'scripts/moves.ts'), './moves');
  assert.equal(specifierTo('scripts/hero.ts', 'scripts/foes/boss.ts'), './foes/boss');
  assert.equal(specifierTo('scripts/foes/boss.ts', 'scripts/moves.ts'), '../moves');
  assert.equal(specifierTo('scripts/foes/boss.ts', 'scripts/foes/slime.ts'), './slime');
  assert.equal(specifierTo('scripts/a/b/c.ts', 'scripts/a/d/e.ts'), '../d/e');
  assert.deepEqual(importable('scripts/hero.ts', ['scripts/foes/boss.ts', 'scripts/hero.ts', 'scripts/moves.ts']), ['retro32', './foes/boss', './moves']);
});

test('a name of another script is added to the import that is there, or to a new one below the others', () => {
  const after = (text: string, name: string, from: string): string => {
    const c = importChange(text, name, from);
    return c ? text.slice(0, c.at) + c.insert + text.slice(c.at) : text;
  };
  const api = "import { Behavior } from 'retro32';\n";
  assert.equal(after(`${api}\nrest`, 'wayTo', './moves'), `${api}import { wayTo } from './moves';\n\nrest`);
  assert.equal(after('rest', 'wayTo', './moves'), "import { wayTo } from './moves';\nrest");
  assert.equal(after(`${api}import { stop } from './moves';\nrest`, 'wayTo', './moves'), `${api}import { stop, wayTo } from './moves';\nrest`);
  assert.equal(after("import { stop } from './moves.ts';\n", 'type Place', './moves'), "import { stop, type Place } from './moves.ts';\n");
  assert.equal(after("import {} from './moves';\n", 'stop', './moves'), "import { stop } from './moves';\n");
  assert.equal(after("import {\n  stop,\n} from './moves';\n", 'go', './moves'), "import {\n  stop, go\n} from './moves';\n");
  assert.equal(after("import Moves from './moves';\n", 'go', './moves'), "import Moves from './moves';\nimport { go } from './moves';\n");
  for (const has of ["import { stop, go } from './moves';\n", "import { type go } from './moves';\n", "import { go as walk } from './moves';\n"])
    assert.equal(after(has, 'go', './moves'), has, 'it is there already');
  assert.equal(
    after(`${api}import type { Place } from './moves';\n`, 'go', './moves'),
    `${api}import type { Place } from './moves';\nimport { go } from './moves';\n`,
  );
});
