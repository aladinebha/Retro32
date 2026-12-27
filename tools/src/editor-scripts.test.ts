/**
 * The script editor's text and the compiler's answers, held together with the real compiler: what a new script starts as
 * must compile without a single diagnostic (in the page's checker and in the Node tool's), and the line and column of a real
 * diagnostic must lead the editor to the word the compiler means.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ScriptService } from '@retro32/commands';
import ts from 'typescript';
import { ScriptBuffer } from '../../editor/src/script-buffer.ts';
import { classNameFor, newScriptPlan, rangeAt, scriptTemplate, sharedTemplate, slugFor } from '../../editor/src/script-model.ts';
import { memoryLibrary, newHost } from '../../editor/src/test-kit.ts';
import { checkScripts, compileInPage } from '../../scripting/src/script-transpile.ts';
import { compileScripts, nodeCheckEnv, type ScriptSource } from './script-compiler.ts';

const env = nodeCheckEnv();
const source = (text: string, id = 'probe'): ScriptSource => ({ id: `${id}-script`, file: `scripts/${id}.ts`, text });

/** The page's checker, as the editor's compile Worker runs it, as a script service. */
const pageChecker: ScriptService = { check: async (sources) => checkScripts(ts, env, sources) };

test('what a new script starts as compiles without a diagnostic, in the page and in the Node tool, whatever the name was', async () => {
  for (const name of ['Player', 'enemy slime', '9 lives', 'Behavior', 'x'.repeat(80), 'Ünï côdé', '???']) {
    const plan = newScriptPlan(name, { assets: [] } as never, new Map());
    const id = plan.asset.replace(/-script$/, '');
    const s = source(plan.source, id);
    assert.deepEqual(checkScripts(ts, env, [s]), [], `${name}: the page's checker`);
    const node = await compileScripts([s]);
    assert.deepEqual(node.diagnostics, [], `${name}: the Node tool`);
    const page = compileInPage(ts, env, [s]);
    assert.deepEqual(page.diagnostics, [], `${name}: the page's compiler`);
    assert.equal(page.scripts.length, 1);
    assert.match(page.scripts[0]?.code ?? '', /class /);
  }
  // the names the helpers make are what the plans use
  assert.equal(slugFor('Player'), 'player');
  assert.equal(classNameFor('behavior'), 'BehaviorScript');
  assert.deepEqual(checkScripts(ts, env, [source(scriptTemplate('Plain'))]), []);
});

test('what shared code starts as compiles, by itself and in a script that imports from it', async () => {
  const helper = { ...source(sharedTemplate('helpers'), 'helpers'), helper: true };
  const user = source(
    `import { distance, NEAR } from './helpers';\n${scriptTemplate('Hero').replace('const speed = ', 'if (distance({ x: 0, y: 0 }, { x: 3, y: 4 }) < NEAR) return;\n    const speed = ')}`,
    'hero',
  );
  assert.deepEqual(checkScripts(ts, env, [{ ...helper, helper: false }]), []);
  for (const made of [compileInPage(ts, env, [user, helper]), await compileScripts([user, helper])]) {
    assert.deepEqual(made.diagnostics, []);
    assert.deepEqual(
      made.scripts.map((s) => s.id),
      ['hero-script'],
    );
  }
});

test('the line and column of a real diagnostic lead the editor to the word the compiler means', () => {
  const cases: { name: string; text: string; code: string; word: string }[] = [
    { name: 'a type error', text: `${scriptTemplate('A')}const broken: number = 'text';\n`, code: 'TS2322', word: 'broken' },
    { name: 'an unknown name', text: scriptTemplate('A').replace('log.info', 'logg.info'), code: 'TS2552', word: 'logg' },
    {
      name: 'the clock',
      text: scriptTemplate('A').replace(/log\.info\(.*\);/, 'const t = Date.now();'),
      code: 'RETRO32-1001',
      word: 'Date',
    },
    { name: 'a call that is not there', text: scriptTemplate('A').replace('log.info', 'log.nothing'), code: 'TS2339', word: 'nothing' },
    { name: 'a foreign import', text: `import { x } from 'fs';\n${scriptTemplate('A')}`, code: 'RETRO32-1003', word: 'fs' },
  ];
  for (const c of cases) {
    const found = checkScripts(ts, env, [source(c.text)]).filter((d) => d.code === c.code);
    assert.ok(found.length >= 1, `${c.name}: ${c.code} expected`);
    const d = found[0];
    assert.ok(d);
    const r = rangeAt(c.text, d.line, d.column);
    assert.ok(r, `${c.name}: a place`);
    const shown = c.text.slice(r.from, r.to);
    assert.ok(
      shown.includes(c.word) || c.word.includes(shown),
      `${c.name}: the editor marks "${shown}", the compiler meant "${c.word}" at ${d.line}:${d.column}`,
    );
    assert.ok(r.to > r.from && r.to - r.from <= 40, `${c.name}: a short, non-empty mark`);
  }
  // a missing brace is reported at the end of the text: the editor marks the last character
  const open = "import { Behavior } from 'retro32';\nexport default class A extends Behavior {\n  onStart(): void {\n";
  const braces = checkScripts(ts, env, [source(open)]);
  assert.ok(braces.length > 0);
  for (const d of braces) {
    const r = rangeAt(open, d.line, d.column);
    assert.ok(d.line === 0 || (r && r.to <= open.length), `a mark inside the text for ${d.code} at ${d.line}:${d.column}`);
  }
});

test('a change in shared code shows what it breaks in the scripts that use it, and where', async () => {
  const { host } = await newHost(memoryLibrary(), { scripts: pageChecker });
  await host.call('project.create', { id: 'shared-code', name: 'Shared code', kind: '2d' });
  await host.call('script.write', { path: 'scripts/helpers.ts', source: sharedTemplate('helpers') });
  const hero = `import { distance } from './helpers';\n${scriptTemplate('Hero')}export const far = distance({ x: 0, y: 0 }, { x: 1, y: 0 });\n`;
  await host.call('script.write', { path: 'scripts/hero.ts', source: hero, asset: 'hero-script' });
  const buffer = new ScriptBuffer(host, { debounceMs: 20 });
  await buffer.open('scripts/helpers.ts');
  buffer.type(sharedTemplate('helpers').replace('function distance', 'function howFar'));
  await buffer.flush();
  assert.deepEqual(
    buffer.state.get().problems.map((p) => [p.file, p.code, p.line]),
    [['scripts/hero.ts', 'TS2305', 1]],
  );
  // Whoever opens the script later is told, too.
  await buffer.close();
  await buffer.open('scripts/helpers.ts');
  for (let i = 0; i < 100 && buffer.state.get().checking; i++) await new Promise((ok) => setTimeout(ok, 10));
  assert.deepEqual(
    buffer.state.get().problems.map((p) => p.file),
    ['scripts/hero.ts'],
  );
  // The script that is open notices that what it imports is right again, although nobody has touched it.
  const settled = async (): Promise<void> => {
    for (let i = 0; i < 100 && buffer.state.get().checking; i++) await new Promise((ok) => setTimeout(ok, 10));
  };
  await buffer.open('scripts/hero.ts');
  await settled();
  assert.equal(buffer.state.get().problems.length, 1);
  await host.call('history.undo');
  await settled();
  assert.deepEqual(buffer.state.get().problems, []);
  buffer.dispose();
});

test('the typing buffer with the real checker: a mistake is found with its place, and fixing it clears it', async () => {
  const { host } = await newHost(memoryLibrary(), { scripts: pageChecker });
  await host.call('project.create', { id: 'real-checker', name: 'Real checker', kind: '2d' });
  const plan = newScriptPlan('Probe', host.project, host.files);
  await host.call('script.write', { path: plan.path, source: plan.source, asset: plan.asset });
  const buffer = new ScriptBuffer(host, { debounceMs: 20 });
  await buffer.open(plan.path);
  for (let i = 0; i < 100 && buffer.state.get().checking; i++) await new Promise((ok) => setTimeout(ok, 10));
  assert.deepEqual(buffer.state.get().problems, [], 'the template has no problem');

  const broken = `${plan.source}const broken: number = 'text';\n`;
  buffer.type(broken);
  await buffer.flush();
  let s = buffer.state.get();
  assert.equal(s.dirty, false);
  assert.equal(s.checked, broken);
  assert.deepEqual(
    s.problems.map((p) => [p.code, p.line, p.column]),
    [['TS2322', plan.source.split('\n').length, 7]],
  );
  const at = rangeAt(s.text, s.problems[0]?.line ?? 0, s.problems[0]?.column ?? 0);
  assert.equal(s.text.slice(at?.from, at?.to), 'broken');

  buffer.type(plan.source);
  await buffer.flush();
  s = buffer.state.get();
  assert.deepEqual(s.problems, []);
  assert.equal(host.files.get(plan.path), plan.source);
  buffer.dispose();
});
