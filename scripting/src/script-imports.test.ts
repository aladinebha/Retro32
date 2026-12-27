import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ScriptSource } from './script-check.ts';
import { importsOf, resolveScript, withImports } from './script-imports.ts';

const script = (file: string, text: string): ScriptSource => ({ id: file.slice(8, -3), file, text });

test('an import names a script file of the project, or nothing', () => {
  const cases: [string, string, string | undefined][] = [
    ['scripts/hero.ts', './fight', 'scripts/fight.ts'],
    ['scripts/hero.ts', './fight.ts', 'scripts/fight.ts'],
    ['scripts/hero.ts', './shared/fight', 'scripts/shared/fight.ts'],
    ['scripts/enemies/boss.ts', '../fight', 'scripts/fight.ts'],
    ['scripts/enemies/boss.ts', './../enemies/../fight', 'scripts/fight.ts'],
    ['scripts/hero.ts', '../project', undefined],
    ['scripts/hero.ts', '../../../etc/passwd', undefined],
    ['scripts/hero.ts', '../scripts/fight', 'scripts/fight.ts'],
    ['scripts/hero.ts', 'retro32', undefined],
    ['scripts/hero.ts', '/scripts/fight', undefined],
    ['scripts/hero.ts', './Fight', undefined],
    ['scripts/hero.ts', './fight.js', undefined],
    ['scripts/hero.ts', './', undefined],
  ];
  for (const [from, specifier, path] of cases) assert.equal(resolveScript(from, specifier), path, `${specifier} in ${from}`);
});

test('what a script imports is found in every way of writing it, once each', () => {
  const text = `import { Behavior } from 'retro32';
import { hurt } from './fight';
import type { Blow } from "./blows.ts";
import {
  jump,
  land,
} from './moves/jump';
export { hurt as strike } from './fight';
export * from './numbers';
import './side';
import me from './hero';
import fs from 'node:fs';
`;
  assert.deepEqual(importsOf('scripts/hero.ts', text), [
    'scripts/fight.ts',
    'scripts/blows.ts',
    'scripts/moves/jump.ts',
    'scripts/numbers.ts',
    'scripts/side.ts',
  ]);
});

test('scripts bring along what they import, and what that imports, but not what is there already or does not exist', () => {
  const files: Record<string, string> = {
    'scripts/fight.ts': `import { speed } from './deep/numbers';\nimport './hero';`,
    'scripts/deep/numbers.ts': `export * from '../fight';`,
  };
  const asked: string[] = [];
  const hero = { ...script('scripts/hero.ts', `import './fight';\nimport './gone';`), declared: { count: 1 } as never };
  const all = withImports([hero, script('scripts/foe.ts', `import './fight';`)], (file) => {
    asked.push(file);
    return files[file];
  });
  assert.deepEqual(
    all.map((s) => [s.id, s.file, s.helper ?? false]),
    [
      ['hero', 'scripts/hero.ts', false],
      ['foe', 'scripts/foe.ts', false],
      ['fight', 'scripts/fight.ts', true],
      ['deep-numbers', 'scripts/deep/numbers.ts', true],
    ],
  );
  assert.deepEqual(asked, ['scripts/fight.ts', 'scripts/gone.ts', 'scripts/deep/numbers.ts'], 'each file is read once');
  assert.equal(all[2]?.declared, hero.declared, 'the names of the variables are looked at in shared code too');
});
