import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CODES, type CompileDiagnostic, compileScripts, formatDiagnostic, SCRIPT_LIMITS } from './script-compiler.ts';

const HEAD = `import { Behavior } from 'retro32';\n`;
const one = (body: string, file = 'scripts/t.ts') => compileScripts([{ id: 't', file, text: body }]);
const codes = (ds: CompileDiagnostic[]) => ds.map((d) => `${d.code}@${d.line}:${d.column}`);

test('a valid script compiles to one self-contained module with a source map', async () => {
  const r = await one(`${HEAD}import { vars, world, type Entity } from 'retro32';
export default class T extends Behavior {
  onUpdate(dt: number) { const e: Entity | undefined = world.find('x'); vars.set('t', dt); e?.destroy(); }
}`);
  assert.deepEqual(r.diagnostics, []);
  const [s] = r.scripts;
  assert.ok(s);
  assert.match(s.code, /globalThis\.__r32/, 'the API comes from the host, installed before the script loads');
  assert.doesNotMatch(s.code, /from ["']retro32["']/, 'no import is left for the Worker to resolve');
  assert.match(s.code, /export \{\s*\w+ as default\s*\}/);
  const map = JSON.parse(s.map) as { sources: string[]; sourcesContent?: string[]; mappings: string };
  assert.ok(map.sources.includes('scripts/t.ts'));
  assert.ok(map.mappings.length > 10);
});

test('the clock, unseeded random numbers and engine-dependent math are rejected with a way out', async () => {
  const r = await one(`${HEAD}export default class T extends Behavior {
  onUpdate() {
    const a = Date.now();
    const b = Math.random() + Math.sin(1) + Math['sqrt'](4);
    const c = performance.now() + new Date().getTime();
    const d = 2 ** 3;
  }
}`);
  assert.deepEqual(codes(r.diagnostics), [
    'RETRO32-1001@4:15',
    'RETRO32-1002@5:15',
    'RETRO32-1002@5:31',
    'RETRO32-1002@5:45',
    'RETRO32-1001@6:15',
    'RETRO32-1001@6:39',
    'RETRO32-1004@7:17',
  ]);
  assert.match(r.diagnostics[0]?.message ?? '', /Date is not available in scripts: the clock is not available .* use time\.tick or time\.seconds/);
  assert.match(r.diagnostics[1]?.message ?? '', /Math\.random is not available in scripts: use rng\.float\(\)/);
  assert.deepEqual(r.scripts, [], 'nothing is produced when there is an error');
});

test('network, storage, timers, threads and code from strings are rejected', async () => {
  const names = [
    'fetch',
    'XMLHttpRequest',
    'WebSocket',
    'localStorage',
    'indexedDB',
    'setTimeout',
    'setInterval',
    'Worker',
    'eval',
    'Function',
    'importScripts',
    'crypto',
    'globalThis',
    'postMessage',
    'self',
    'window',
    'document',
  ];
  for (const name of names) {
    const r = await one(`${HEAD}export default class T extends Behavior { onUpdate() { const x = ${name}; } }`);
    assert.deepEqual(
      r.diagnostics.map((d) => d.code),
      [CODES.banned],
      name,
    );
  }
});

test('names a script declares itself are not mistaken for the banned globals', async () => {
  const r = await one(`${HEAD}export default class T extends Behavior {
  onUpdate() {
    const performance = 3; const Date = 4; const fetch = (n: number) => n;
    function self(this: void) { return performance + Date + fetch(1); }
    const o = { window: 1, document: 2, setTimeout: 3 }; o.window += self();
  }
}`);
  assert.deepEqual(r.diagnostics, []);
});

test('scripts import only "retro32", and cannot load code or wait', async () => {
  const r = await one(`import { x } from './other';
import 'retro32';
import * as fs from 'node:fs';
export * from './more';
await Promise.resolve(1);
const m = import('retro32');
const u = import.meta.url;
export default class T { async onUpdate() {} }
`);
  const got = r.diagnostics.map((d) => d.code);
  assert.ok(got.includes(CODES.badImport), 'imports');
  assert.equal(got.filter((c) => c === CODES.badImport).length, 3, './other, node:fs and ./more');
  assert.ok(got.includes(CODES.topLevelAwait));
  assert.equal(got.filter((c) => c === CODES.dynamicImport).length, 2, 'import() and import.meta');
  assert.ok(!got.includes('TS2307'), 'no second message for the same import');
});

test('no function can be async, and a script must export a default class', async () => {
  const r = await one(`${HEAD}class T extends Behavior { async onUpdate() {} async helper() {} }`);
  assert.deepEqual(r.diagnostics.map((d) => d.code).sort(), [CODES.asyncCallback, CODES.asyncCallback, CODES.noDefaultExport].sort());
  const messages = r.diagnostics.filter((d) => d.code === CODES.asyncCallback).map((d) => d.message);
  assert.ok(messages.some((m) => /^onUpdate must not be async/.test(m)));
  assert.ok(messages.some((m) => /^async functions are not available in scripts/.test(m)));
  // Every way to make a function async, and every way to make a promise.
  const kinds = await one(`${HEAD}
const a = async () => 1;
const b = async function () { return 2; };
async function c() { return 3; }
const d = { async m() { return 4; } };
export default class T extends Behavior { onUpdate() { void [a, b, c, d]; } }`);
  assert.equal(kinds.diagnostics.filter((x) => x.code === CODES.asyncCallback).length, 4, kinds.diagnostics.map((x) => `${x.line}:${x.message}`).join(' | '));
  const promises = await one(
    `${HEAD}export default class T extends Behavior { onUpdate() { const p: Promise<number> = new Promise<number>((ok) => ok(1)); void p; void Promise.resolve(2); } }`,
  );
  assert.equal(
    promises.diagnostics.filter((x) => x.code === CODES.banned && /Promise is not available/.test(x.message)).length,
    2,
    'new Promise and Promise.resolve are refused (a type annotation makes no promise)',
  );
  assert.deepEqual(
    (await one(`${HEAD}export default class T extends Behavior { onUpdate() { const own = { Promise: 1 }; void own.Promise; } }`)).diagnostics,
    [],
    'a property that is only named Promise is fine',
  );
});

test('the type checker enforces the API contract', async () => {
  const r = await one(`${HEAD}import { world } from 'retro32';
export default class T extends Behavior {
  onUpdate() {
    const e = world.find('x');
    e.destroy();
    this.entity.transform2D!.worldX = 1;
    world.spawn('p', { x: 'a' });
    this.nope = 1;
  }
}`);
  assert.deepEqual(
    r.diagnostics.map((d) => d.code),
    ['TS18048', 'TS2540', 'TS2322', 'TS2339'],
  );
  assert.equal(r.diagnostics[0]?.file, 'scripts/t.ts');
  assert.equal(
    formatDiagnostic(r.diagnostics[1] as CompileDiagnostic),
    `scripts/t.ts:7:30 - error TS2540: Cannot assign to 'worldX' because it is a read-only property.`,
  );
});

test('there is no DOM, no Node and no other library in scope', async () => {
  const r = await one(
    `${HEAD}export default class T extends Behavior { onUpdate() { const a = Buffer.from('x'); const b = new URL('http://x'); const c = require('fs'); } }`,
  );
  const text = r.diagnostics.map((d) => `${d.code} ${d.message}`).join('\n');
  assert.match(text, /RETRO32-1001 Buffer is not available/);
  assert.match(text, /RETRO32-1001 require is not available/);
  assert.match(text, /TS2304 Cannot find name 'URL'/);
});

test('limits on the number, path and size of scripts are checked before anything is compiled', async () => {
  const ok = `${HEAD}export default class T extends Behavior {}`;
  assert.match((await compileScripts([{ id: 'a', file: '../a.ts', text: ok }])).diagnostics[0]?.message ?? '', /a script path looks like scripts\/name\.ts/);
  assert.match((await compileScripts([{ id: 'a', file: 'scripts/A.ts', text: ok }])).diagnostics[0]?.message ?? '', /a script path looks like/);
  // The asset id becomes a file name and a URL segment, so it is held to the schema's pattern too.
  for (const id of ['../a', 'A', 'a/b', 'a.js', '', 'a b', 'x'.repeat(65), '-a']) {
    const d = (await compileScripts([{ id, file: 'scripts/a.ts', text: ok }])).diagnostics[0];
    assert.equal(d?.code, CODES.badPath, JSON.stringify(id));
    assert.match(d?.message ?? '', /a script asset id is lower-case letters/, JSON.stringify(id));
  }
  assert.deepEqual((await compileScripts([{ id: 'a-b_9', file: 'scripts/a.ts', text: ok }])).diagnostics, []);
  const big = `${ok}\n// ${'x'.repeat(SCRIPT_LIMITS.sourceBytes)}`;
  assert.match((await compileScripts([{ id: 'a', file: 'scripts/a.ts', text: big }])).diagnostics[0]?.message ?? '', /can be at most 262144/);
  const many = Array.from({ length: SCRIPT_LIMITS.scripts + 1 }, (_, i) => ({ id: `s${i}`, file: `scripts/s${i}.ts`, text: ok }));
  assert.match((await compileScripts(many)).diagnostics[0]?.message ?? '', /at most 256 scripts/);
  const nine = Array.from({ length: 9 }, (_, i) => ({
    id: `s${i}`,
    file: `scripts/s${i}.ts`,
    text: `${ok}\n// ${'y'.repeat(SCRIPT_LIMITS.sourceBytes - 100)}`,
  }));
  assert.match((await compileScripts(nine)).diagnostics[0]?.message ?? '', /total 2\d{6} bytes; a project can have at most 2097152/);
});

test('unchecked mode (for tests of the runtime defences) skips the checks and nothing else', async () => {
  const text = `${HEAD}export default class T extends Behavior { onUpdate() { fetch('http://example.test'); Date.now(); } }`;
  assert.notDeepEqual((await one(text)).diagnostics, []);
  const r = await compileScripts([{ id: 't', file: 'scripts/t.ts', text }], { unchecked: true });
  assert.deepEqual(r.diagnostics, []);
  assert.equal(r.scripts.length, 1);
});

test('syntax errors are reported with a position', async () => {
  const r = await one(`${HEAD}export default class T extends Behavior {\n  onUpdate( {\n}`);
  assert.ok(r.diagnostics.length > 0);
  assert.ok(
    r.diagnostics.every((d) => d.file === 'scripts/t.ts' && d.line >= 2),
    JSON.stringify(r.diagnostics),
  );
});

test('scripts compile independently and the output is the same every time', async () => {
  const src = (n: string) => ({
    id: n,
    file: `scripts/${n}.ts`,
    text: `${HEAD}export default class ${n.toUpperCase()} extends Behavior { onUpdate() { this.entity.destroy(); } }`,
  });
  const a = await compileScripts([src('a'), src('b')]);
  const b = await compileScripts([src('b'), src('a')]);
  assert.deepEqual(
    a.scripts.find((s) => s.id === 'a'),
    b.scripts.find((s) => s.id === 'a'),
  );
  assert.notEqual(a.scripts[0]?.code, a.scripts[1]?.code);
});
