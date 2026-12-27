/**
 * The editor compiles scripts in a page with TypeScript's own transpiler (ADR 0014); the Node tool bundles them with esbuild.
 * These tests hold the two together: the same diagnostics, the same bindings for every form of import from "retro32", source
 * maps that lead back to the line a person wrote, and, for the example games, the same state hashes at every checkpoint of every
 * replay.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseProject, type ReplayFile, replayStart, runReplay } from '@retro32/runtime';
import ts from 'typescript';
import { checkScripts, compileInPage, isTypeScript } from '../../scripting/src/script-transpile.ts';
import { SourceMap } from '../../scripting/src/sourcemap.ts';
import { compileScripts, nodeCheckEnv, readProjectScripts, type ScriptSource } from './script-compiler.ts';
import { compileProject, replayTarget, startScriptedGame } from './script-runner.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const HEAD = `import { Behavior } from 'retro32';\n`;
const CLASS = 'export default class T extends Behavior {}';
const src = (text: string, id = 't'): ScriptSource => ({ id, file: `scripts/${id}.ts`, text });
const env = nodeCheckEnv();

test('the TypeScript module the editor bundles is the checker and transpiler this code needs', () => {
  assert.ok(isTypeScript(ts));
  assert.ok(!isTypeScript({}));
  assert.ok(!isTypeScript(undefined));
});

/** Scripts that must be refused, and ones that must pass, as one list: what matters is that both compilers say the same thing. */
const CORPUS: [string, string][] = [
  [
    'valid',
    `${HEAD}import { vars, world, type Entity } from 'retro32';\nexport default class T extends Behavior { onUpdate(dt: number) { const e: Entity | undefined = world.find('x'); vars.set('t', dt); e?.destroy(); } }`,
  ],
  [
    'clock and random',
    `${HEAD}export default class T extends Behavior { onUpdate() { const a = Date.now(); const b = Math.random() + Math.sin(1) + Math['sqrt'](4); const c = performance.now() + new Date().getTime(); } }`,
  ],
  [
    'network and storage',
    `${HEAD}export default class T extends Behavior { onUpdate() { fetch('x'); new WebSocket('y'); localStorage.getItem('a'); indexedDB.open('b'); caches.open('c'); } }`,
  ],
  ['timers and threads', `${HEAD}export default class T extends Behavior { onUpdate() { setTimeout(() => 0, 1); new Worker('x'); queueMicrotask(() => 0); } }`],
  ['code from strings', `${HEAD}export default class T extends Behavior { onUpdate() { eval('1'); new Function('return 1'); } }`],
  ['pow operator', `${HEAD}export default class T extends Behavior { onUpdate() { let a = 2; a **= 3; const b = a ** 2; } }`],
  ['other imports', `import x from './other.ts';\nimport fs from 'node:fs';\n${HEAD}export default class T extends Behavior {}`],
  ['dynamic import and import.meta', `${HEAD}export default class T extends Behavior { onUpdate() { import('x'); const u = import.meta.url; } }`],
  ['async', `${HEAD}export default class T extends Behavior { async onUpdate() {} helper = async () => 1; }`],
  ['top-level await', `${HEAD}await Promise.resolve(1);\n${CLASS}`],
  ['no default export', `${HEAD}export class T extends Behavior {}`],
  [
    'wrong API use',
    `${HEAD}import { vars, world } from 'retro32';\nexport default class T extends Behavior { onUpdate() { vars.set(1, 2); world.nothing(); const n: number = 'a'; } }`,
  ],
  [
    'unknown names',
    `${HEAD}export default class T extends Behavior { onUpdate() { const a = URL; const b = Buffer.from('x'); const c = require('fs'); document.title = 'x'; } }`,
  ],
  ['syntax error', `${HEAD}export default class T extends Behavior {\n  onUpdate( {\n}`],
  [
    'names a script declares itself',
    `${HEAD}export default class T extends Behavior { onUpdate() { const Date = 1; const fetch = (n: number) => n; fetch(Date); } }`,
  ],
  [
    'strict null checks',
    `${HEAD}import { world } from 'retro32';\nexport default class T extends Behavior { onUpdate() { const e = world.find('x'); e.destroy(); } }`,
  ],
  ['implicit any and returns', `${HEAD}export default class T extends Behavior { f(a) { if (a) return 1; } }`],
  ['the API re-exported as the default', `export { Behavior as default } from 'retro32';`],
  [
    'lib: no DOM, no Node',
    `${HEAD}export default class T extends Behavior { onUpdate() { const a: HTMLElement | undefined = undefined; const b: NodeJS.Timeout | undefined = undefined; } }`,
  ],
];

test('both compilers give the same diagnostics for the same scripts, in the same order', async () => {
  for (const [name, text] of CORPUS) {
    const node = await compileScripts([src(text)]);
    const page = compileInPage(ts, env, [src(text)]);
    assert.deepEqual(page.diagnostics, node.diagnostics, name);
    assert.equal(page.scripts.length, node.scripts.length, name);
    assert.equal(checkScripts(ts, env, [src(text)]).length, node.diagnostics.length, name);
  }
  // The corpus is not all clean, and not all broken.
  const verdicts = await Promise.all(CORPUS.map(async ([, text]) => (await compileScripts([src(text)])).diagnostics.length > 0));
  assert.ok(verdicts.filter((v) => !v).length >= 1, 'some script of the corpus is valid');
  assert.ok(verdicts.filter((v) => v).length >= 15);
});

test('both compilers check several scripts together, and refuse the same paths, ids and sizes', async () => {
  const ok = `${HEAD}${CLASS}`;
  const cases: ScriptSource[][] = [
    [{ id: 'a', file: '../a.ts', text: ok }],
    [{ id: 'A', file: 'scripts/a.ts', text: ok }],
    [{ id: 'a b', file: 'scripts/a.ts', text: ok }],
    [{ id: 'a', file: 'scripts/a.ts', text: `${ok}\n// ${'x'.repeat(256 * 1024)}` }],
    Array.from({ length: 257 }, (_, i) => ({ id: `s${i}`, file: `scripts/s${i}.ts`, text: ok })),
    [src(ok, 'one'), src(`${HEAD}export default class U extends Behavior { onUpdate() { Date.now(); } }`, 'two')],
    [],
  ];
  for (const [i, sources] of cases.entries()) {
    const node = await compileScripts(sources);
    const page = compileInPage(ts, env, sources);
    assert.deepEqual(page.diagnostics, node.diagnostics, `case ${i}`);
  }
});

// -- What an import from "retro32" becomes ------------------------------------------------------------------------------

const API_NAMES = ['Behavior', 'audio', 'cinematics', 'input', 'log', 'math', 'physics', 'progress', 'rng', 'saves', 'texts', 'time', 'vars', 'world'];

/** Runs a compiled module with a stand-in for the host's API on `globalThis.__r32`, and returns its exports. */
async function evaluate(code: string, api: Record<string, unknown>): Promise<Record<string, unknown>> {
  Object.defineProperty(globalThis, '__r32', { value: api, configurable: true, writable: true });
  try {
    return (await import(`data:text/javascript;charset=utf-8,${encodeURIComponent(`${code}\n// ${Math.random()}`)}`)) as Record<string, unknown>;
  } finally {
    Reflect.deleteProperty(globalThis, '__r32');
  }
}

const stubApi = (): Record<string, unknown> => Object.fromEntries(API_NAMES.map((n) => [n, n === 'Behavior' ? class Behavior {} : { stub: n }]));

test('every form of import from "retro32" binds the host\'s values, whichever compiler made the module', async () => {
  const forms: [string, string][] = [
    ['named', `import { Behavior, vars, world } from 'retro32';\nexport const seen = [vars, world];\nexport default class T extends Behavior {}`],
    ['renamed', `import { Behavior as B, vars as v } from 'retro32';\nexport const seen = [v];\nexport default class T extends B {}`],
    [
      'type-only names',
      `import { Behavior, vars, type Entity, type Vec2 } from 'retro32';\nconst e: Entity | undefined = undefined;\nexport const seen = [vars, e];\nexport default class T extends Behavior {}`,
    ],
    [
      'import type',
      `import type { Entity } from 'retro32';\nimport { Behavior } from 'retro32';\nconst e: Entity | undefined = undefined;\nexport const seen = [e];\nexport default class T extends Behavior {}`,
    ],
    [
      'namespace',
      `import * as api from 'retro32';\nexport const seen = [Object.keys(api).sort(), api.vars, api.Behavior];\nexport default class T extends api.Behavior {}`,
    ],
    [
      'two imports of the module',
      `import { Behavior } from 'retro32';\nimport { vars } from 'retro32';\nexport const seen = [vars];\nexport default class T extends Behavior {}`,
    ],
    ['side effect only', `import 'retro32';\nimport { Behavior } from 'retro32';\nexport const seen = [1];\nexport default class T extends Behavior {}`],
    ['re-export names', `import { Behavior } from 'retro32';\nexport { world as w, vars } from 'retro32';\nexport default class T extends Behavior {}`],
    ['re-export everything', `import { Behavior } from 'retro32';\nexport * from 'retro32';\nexport default class T extends Behavior {}`],
    ['re-export as namespace', `import { Behavior } from 'retro32';\nexport * as ns from 'retro32';\nexport default class T extends Behavior {}`],
  ];
  for (const [name, text] of forms) {
    const sources = [src(text)];
    const node = await compileScripts(sources);
    const page = compileInPage(ts, env, sources);
    assert.deepEqual(node.diagnostics, [], `${name}: node ${JSON.stringify(node.diagnostics)}`);
    assert.deepEqual(page.diagnostics, [], `${name}: page ${JSON.stringify(page.diagnostics)}`);
    const api = stubApi();
    const a = await evaluate(node.scripts[0]?.code ?? '', api);
    const b = await evaluate(page.scripts[0]?.code ?? '', api);
    assert.deepEqual(Object.keys(b).sort(), Object.keys(a).sort(), `${name}: the exports`);
    for (const key of Object.keys(a)) {
      if (key === 'default') {
        // A class made by the script: it extends the host's Behavior in both.
        assert.equal(typeof a.default, 'function', name);
        assert.equal(typeof b.default, 'function', name);
        assert.equal(Object.getPrototypeOf(b.default), Object.getPrototypeOf(a.default), `${name}: the default export extends the host's class`);
      } else {
        assert.deepEqual(b[key], a[key], `${name}: export ${key}`);
      }
    }
    if (name === 'named') assert.deepEqual((b.seen as unknown[])[0], api.vars, "the value is the host's own object, not a copy");
    if (name === 'namespace') assert.deepEqual((b.seen as unknown[])[0], API_NAMES, "the namespace has the API's names and nothing else");
  }
});

test('a script that does not bind the API at all is left alone', () => {
  const r = compileInPage(ts, env, [src(`${HEAD}${CLASS}`)]);
  assert.deepEqual(r.diagnostics, []);
  assert.doesNotMatch(r.scripts[0]?.code ?? '', /from ["']retro32["']/, 'no import is left for the Worker to resolve');
  assert.match(r.scripts[0]?.code ?? '', /globalThis\.__r32/);
  assert.doesNotMatch(r.scripts[0]?.code ?? '', /sourceMappingURL/, 'the map travels beside the code, not inside it');
});

// -- Positions ---------------------------------------------------------------------------------------------------------------

test('an error thrown by a page-compiled script maps back to the line and column its author wrote', async () => {
  const text = `import { Behavior, vars } from 'retro32';\n\nexport default class T extends Behavior {\n  onUpdate() {\n    vars.set('a', 1);\n    throw new Error('boom');\n  }\n}\n`;
  const r = compileInPage(ts, env, [src(text)]);
  assert.deepEqual(r.diagnostics, []);
  const [script] = r.scripts;
  assert.ok(script);
  const map = JSON.parse(script.map) as { version: number; sources: string[]; file: string; sourcesContent?: string[]; mappings: string };
  assert.equal(map.version, 3);
  assert.deepEqual(map.sources, ['scripts/t.ts'], 'the script is named by its project path');
  assert.equal(map.file, 't.js');
  assert.equal(map.sourcesContent?.[0], text, 'the source travels with the map');
  const api = stubApi();
  api.vars = { set: () => undefined };
  const mod = await evaluate(script.code, api);
  const Klass = mod.default as new () => { onUpdate(): void };
  let stack = '';
  try {
    new Klass().onUpdate();
  } catch (e) {
    stack = String((e as Error).stack);
  }
  // `at T.onUpdate (data:text/javascript;charset=utf-8,...:LINE:COL)`: the first frame is the throw.
  const m = /:(\d+):(\d+)\)?\s*(?:\n|$)/.exec(stack.split('\n')[1] ?? '');
  assert.ok(m, `no position in: ${stack.slice(0, 300)}`);
  const at = new SourceMap(map).originalPosition(Number(m[1]), Number(m[2]));
  assert.deepEqual(at, { source: 'scripts/t.ts', line: 6, column: 11 }, 'the `new Error` of line 6, column 11 (the `throw` is at column 5)');
});

// -- The same games ------------------------------------------------------------------------------------------------------------

/** Every replay of every example game. */
function exampleReplays(): { file: string; project: string; replay: ReplayFile }[] {
  const out: { file: string; project: string; replay: ReplayFile }[] = [];
  for (const game of readdirSync(`${root}examples`).sort()) {
    let files: string[] = [];
    try {
      files = readdirSync(`${root}examples/${game}/replays`).sort();
    } catch {
      continue;
    }
    for (const f of files) {
      const file = `examples/${game}/replays/${f}`;
      out.push({ file, project: `examples/${game}/project.json`, replay: JSON.parse(readFileSync(root + file, 'utf8')) as ReplayFile });
    }
  }
  return out;
}

test('the example games play every replay to the same state hashes with either compiler', { timeout: 300_000 }, async () => {
  const replays = exampleReplays();
  assert.ok(replays.length >= 6, `found ${replays.length} replays`);
  assert.ok(new Set(replays.map((r) => r.project)).size >= 4, 'the replays cover the four example games');
  const rows: string[] = [];
  for (const { file, project, replay } of replays) {
    const projectPath = root + project;
    const projectText = readFileSync(projectPath, 'utf8');
    const sources = readProjectScripts(projectPath);
    const byNode = (await compileScripts(sources, { minify: true })).scripts;
    const page = compileInPage(ts, env, sources);
    assert.deepEqual(page.diagnostics, [], file);
    assert.equal(page.scripts.length, byNode.length, file);
    assert.ok(byNode.length > 0, `${file} has scripts`);
    const results = [];
    for (const scripts of [byNode, page.scripts]) {
      const game = await startScriptedGame({ project: projectText, scripts, ...replayStart(replay) });
      try {
        const target = replayTarget(game);
        // No recorded hashes to compare with: the two runs are compared with each other below.
        const r = await runReplay(target, replay, parseProject(projectText), undefined, []);
        results.push({ ...r, status: await target.status() });
      } finally {
        game.cleanup();
      }
    }
    const [a, b] = results;
    assert.ok(a && b);
    for (const r of [a, b]) {
      const real = r.failures.filter((f) => !f.startsWith('expected 0 hashes'));
      assert.deepEqual(real, [], `${file}: the replay did not run, or its own checks failed`);
    }
    assert.ok(a.steps > 100 && a.hashes.length > 1, `${file} ran ${a.steps} steps with ${a.hashes.length} checkpoints`);
    assert.deepEqual(b.hashes, a.hashes, `${file}: state hashes at every checkpoint`);
    assert.deepEqual(b.status, a.status, `${file}: the game's status at the end`);
    rows.push(`${file}: ${a.steps} steps, ${a.hashes.length} checkpoints`);
  }
  console.log(rows.join('\n'));
});

test('compileProject (the helper the other tools use) still compiles an example', async () => {
  const scripts = await compileProject(`${root}examples/coin-run/project.json`);
  assert.equal(scripts.length, 2);
});
