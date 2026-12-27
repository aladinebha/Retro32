import assert from 'node:assert/strict';
import test from 'node:test';
import type { ScriptService } from '@retro32/commands';
import {
  classNameFor,
  isScriptPath,
  newScriptPlan,
  normalizeText,
  problemsOf,
  rangeAt,
  scriptEntries,
  scriptName,
  scriptTemplate,
  scriptUsers,
  slugFor,
} from './script-model.ts';
import { memoryLibrary, newHost } from './test-kit.ts';

const quiet: ScriptService = { check: async () => [] };

async function projectWithScripts() {
  const { host } = await newHost(memoryLibrary(), { scripts: quiet });
  await host.call('project.create', { id: 'model-test', name: 'Model test', kind: '2d' });
  await host.call('script.write', { path: 'scripts/player.ts', source: scriptTemplate('Player'), asset: 'player-script' });
  await host.call('script.write', { path: 'scripts/enemies-slime.ts', source: 'a\nb\n' });
  await host.call('script.write', { path: 'scripts/coin.ts', source: scriptTemplate('Coin'), asset: 'coin-script' });
  return host;
}

test('the scripts of a project are listed by path with their asset, their size and who uses them', async () => {
  const host = await projectWithScripts();
  const scene = (host.project.scenes as { id: string }[])[0]?.id ?? '';
  await host.call('entity.create', { scene, name: 'Hero', components: { Transform2D: {}, Script: { script: 'player-script' } } });
  await host.call('entity.create', { scene, name: 'Hero two', components: { Transform2D: {}, Script: { script: 'player-script' } } });
  const list = scriptEntries(host.project, host.files);
  assert.deepEqual(
    list.map((s) => [s.path, s.name, s.asset, s.lines, s.users]),
    [
      ['scripts/coin.ts', 'coin', 'coin-script', 17, []],
      ['scripts/enemies-slime.ts', 'enemies-slime', undefined, 2, []],
      ['scripts/player.ts', 'player', 'player-script', 17, ['Hero', 'Hero two']],
    ],
  );
  assert.deepEqual(scriptUsers(host.project).get('player-script'), ['Hero', 'Hero two']);
  assert.equal(scriptUsers(host.project).get('coin-script'), undefined);
});

test('files that are not scripts are not listed, and a script path is the command layer\u2019s shape', () => {
  const files = new Map([
    ['project.json', '{}'],
    ['tests/a.ts', ''],
    ['scripts/ok.ts', 'x'],
    ['scripts/Bad.ts', 'x'],
  ]);
  const project = { assets: [], scenes: [], prefabs: [] } as never;
  assert.deepEqual(
    scriptEntries(project, files).map((s) => s.path),
    ['scripts/ok.ts'],
  );
  assert.equal(isScriptPath('scripts/a/b.ts'), true);
  assert.equal(isScriptPath('scripts/../x.ts'), false);
  assert.equal(isScriptPath('scripts/x.js'), false);
  assert.equal(isScriptPath(`scripts/${'a'.repeat(130)}.ts`), false);
  assert.equal(scriptName('scripts/enemies/slime.ts'), 'enemies/slime');
});

test('a name a person types becomes a path, an asset id and a class name that are valid and not taken', async () => {
  assert.equal(slugFor('Enemy Slime!'), 'enemy-slime');
  assert.equal(slugFor('  Ünï  côdé '), 'uni-code');
  assert.equal(slugFor('???'), 'script');
  assert.equal(slugFor('x'.repeat(100)).length, 56);
  assert.equal(classNameFor('enemy-slime'), 'EnemySlime');
  assert.equal(classNameFor('2fast'), 'Script2fast');
  assert.equal(classNameFor('behavior'), 'BehaviorScript');

  const host = await projectWithScripts();
  const plan = newScriptPlan('Enemy Slime', host.project, host.files);
  assert.equal(plan.path, 'scripts/enemy-slime.ts');
  assert.equal(plan.asset, 'enemy-slime-script');
  assert.match(plan.source, /export default class EnemySlime extends Behavior/);
  // a name that is taken gets a number, whether the file or the asset id is the one taken
  assert.equal(newScriptPlan('Player', host.project, host.files).path, 'scripts/player-2.ts');
  assert.equal(newScriptPlan('Player', host.project, host.files).asset, 'player-2-script');
  assert.equal(newScriptPlan('Enemies slime', host.project, host.files).path, 'scripts/enemies-slime-2.ts');
  // every plan is accepted by the command layer, and the plan of a long name fits the rules
  for (const name of ['Player', 'Enemy Slime', 'x'.repeat(100), '9 lives', 'Coin']) {
    const p = newScriptPlan(name, host.project, host.files);
    assert.ok(isScriptPath(p.path), p.path);
    assert.match(p.asset, /^[a-z0-9][a-z0-9_-]{0,63}$/);
    const r = await host.call('script.write', { path: p.path, source: p.source, asset: p.asset });
    assert.equal(r.created, true);
    assert.deepEqual(r.diagnostics, []);
  }
});

test('the template is a class that extends Behavior and says that it ran', () => {
  const text = scriptTemplate('Enemy');
  assert.match(text, /^import \{ Behavior, log \} from 'retro32';/);
  assert.match(text, /export default class Enemy extends Behavior/);
  assert.match(text, /log\.info\(`\$\{this\.entity\.name\} started`\)/);
});

test('the problems of a script come in the order of the text, and after them those of the scripts that use it', () => {
  const found = problemsOf(
    [
      { file: 'scripts/a.ts', code: 'TS2', line: 5, column: 1, message: 'second' },
      { file: 'scripts/b.ts', code: 'TS9', line: 1, column: 1, message: 'other file' },
      { file: 'scripts/a.ts', code: 'TS1', line: 2, column: 9, message: 'first' },
      { file: 'scripts/a.ts', code: 'TS3', line: 2, column: 3, message: 'before first' },
    ],
    'scripts/a.ts',
  );
  assert.deepEqual(
    found.map((p) => [p.message, p.file]),
    [
      ['before first', undefined],
      ['first', undefined],
      ['second', undefined],
      ['other file', 'scripts/b.ts'],
    ],
  );
});

test('a line and a column is the word that starts there, or one character, or the end of the text', () => {
  const text = 'let abc = 12;\nfoo.bar(1);\n';
  assert.deepEqual(rangeAt(text, 1, 5), { from: 4, to: 7 });
  assert.deepEqual(rangeAt(text, 1, 11), { from: 10, to: 12 }, 'a number is a word too');
  assert.deepEqual(rangeAt(text, 1, 13), { from: 12, to: 13 }, 'the semicolon is one character');
  assert.deepEqual(rangeAt(text, 2, 1), { from: 14, to: 17 });
  assert.deepEqual(rangeAt(text, 2, 5), { from: 18, to: 21 });
  assert.deepEqual(rangeAt("import x from 'fs';", 1, 15), { from: 14, to: 18 }, 'a string is marked whole');
  assert.deepEqual(rangeAt('a = "it\\"s"; b', 1, 5), { from: 4, to: 11 }, 'an escaped quote does not end it');
  assert.deepEqual(rangeAt("a = 'open", 1, 5), { from: 4, to: 9 }, 'a string that is not closed goes to the end of the line');
  assert.equal(rangeAt(text, 0, 0), undefined, 'line 0 is the file as a whole');
  assert.equal(rangeAt('', 1, 1), undefined);
  // past the end of a line, or of the text: the last character that is there
  assert.deepEqual(rangeAt(text, 1, 99), { from: 12, to: 13 });
  assert.deepEqual(rangeAt(text, 3, 1), { from: 24, to: 25 });
  assert.deepEqual(rangeAt(text, 99, 1), { from: 24, to: 25 });
  assert.deepEqual(rangeAt('class A {', 1, 10), { from: 8, to: 9 }, 'a missing closing brace is shown on the last character');
});

test('line endings are shown as one kind', () => {
  assert.equal(normalizeText('a\r\nb\rc\nd'), 'a\nb\nc\nd');
});
