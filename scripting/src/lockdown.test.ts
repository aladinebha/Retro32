/**
 * The lockdown, run in a fresh `vm` context (its own global object and its own
 * copies of the language's built-in objects), so freezing and stubbing cannot
 * touch this process. The browser tests repeat the probes inside the real
 * Worker, where the global scope also has the Worker's own members.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { buildSync } from 'esbuild';

const here = new URL('./lockdown.ts', import.meta.url).pathname;

function locked(): vm.Context {
  const dir = mkdtempSync(join(tmpdir(), 'retro32-lockdown-'));
  try {
    const entry = join(dir, 'entry.ts');
    writeFileSync(entry, `import { audit, lockdown } from ${JSON.stringify(here)};\n(globalThis as Record<string, unknown>).__ld = { audit, lockdown };\n`);
    const code =
      buildSync({ entryPoints: [entry], bundle: true, format: 'iife', write: false, platform: 'neutral', target: 'es2022', logLevel: 'silent' }).outputFiles[0]
        ?.text ?? '';
    const ctx = vm.createContext({});
    vm.runInContext(code, ctx);
    vm.runInContext(
      `const __tools = __ld;
       const __audit = __tools.audit;
       const __report = __tools.lockdown(globalThis, { console: Object.freeze({ log(...a) { return a.length; } }), expose: { __r32: Object.freeze({ answer: 42 }) } });`,
      ctx,
    );
    return ctx;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Copies a value out of the vm context, whose arrays and objects are not this realm's. */
const plain = (x: unknown): unknown => JSON.parse(JSON.stringify(x));

const ctx = locked();
/** Runs `body` as strict-mode script code inside the locked context and returns what it returns, or the error it throws as "Name: message". */
function probe(body: string): unknown {
  return vm.runInContext(
    `(function () { 'use strict'; try { return (function () { ${body} })(); } catch (e) { return 'threw ' + e.name + ': ' + e.message; } })()`,
    ctx,
  );
}
const refused = (what: string, body: string, pattern: RegExp) => assert.match(String(probe(body)), pattern, what);

test('the lockdown completed: nothing was left that could not be removed or frozen, and the audit is clean', () => {
  // The properties of a vm context's global behave differently from a Worker's (they are backed by interceptors), so
  // changes to the global object itself are only probed in the browser test. A vm context's global object cannot be frozen ("Cannot prevent extensions"), which is a limit of vm, not of the lockdown;
  // the browser test checks that the Worker's global is frozen.
  assert.deepEqual(plain(vm.runInContext('__report.failures', ctx)), ['could not freeze the global object']);
  assert.deepEqual(plain(vm.runInContext("__audit(globalThis, ['__r32'])", ctx)), []);
  assert.ok((vm.runInContext('__report.frozen', ctx) as number) > 100, 'the language was frozen');
});

test('the clock, unseeded randomness and locale-dependent results are gone', () => {
  refused('Date', `return new Date()`, /threw Error: Date is not available in retro32 scripts: the clock is not available/);
  refused('Date.now', `return Date.now()`, /threw Error: Date is not available/);
  refused('Math.random', `return Math.random()`, /threw Error: Math\.random is not available in retro32 scripts: use rng\.float\(\)/);
  refused('Math.sin', `return Math.sin(1)`, /use math\.sin/);
  refused('Math.pow', `return Math.pow(2, 3)`, /multiply instead/);
  refused('Intl', `return new Intl.NumberFormat()`, /Intl is not available/);
  refused('toLocaleString', `return (1234.5).toLocaleString()`, /Number\.prototype\.toLocaleString is not available/);
  refused('localeCompare', `return 'a'.localeCompare('b')`, /String\.prototype\.localeCompare is not available/);
  refused('crypto', `return crypto.getRandomValues(new Uint8Array(1))`, /crypto is not available/);
  refused('performance', `return performance.now()`, /performance is not available/);
  refused('WeakRef', `return new WeakRef({})`, /WeakRef is not available/);
});

test('the parts of the language scripts need still work, and give the same answers as before', () => {
  assert.equal(
    probe(`return Math.floor(-1.5) + Math.max(1, 2) + Math.abs(-3) + Math.min(5, 4) + Math.round(2.5) + Math.trunc(2.9) + Math.sign(-2)`),
    -2 + 2 + 3 + 4 + 3 + 2 - 1,
  );
  assert.equal(probe(`return Math.fround(0.1)`), Math.fround(0.1));
  assert.equal(probe(`return JSON.stringify({ a: [1, 2, { b: null }] })`), '{"a":[1,2,{"b":null}]}');
  assert.equal(probe(`return [3, 1, 2].sort().join('') + 'abc'.toUpperCase() + /a(b)/.exec('xab')[1]`), '123ABCb');
  assert.equal(probe(`const m = new Map([[1, 'a']]); const s = new Set([1, 1, 2]); return m.get(1) + s.size + new Float32Array([1.5])[0]`), 'a21.5');
  assert.equal(probe(`return (255).toString(16) + (3.14159).toFixed(2) + parseInt('12px') + Number('0x10')`), 'ff3.141216');
  assert.equal(probe(`return typeof Symbol('x') + typeof BigInt(1) + typeof Promise.resolve()`), 'symbolbigintobject');
  assert.equal(probe(`return __r32.answer + console.log(1, 2)`), 44);
});

test('code cannot be built from strings, by any route', () => {
  refused('eval', `return eval('1 + 1')`, /eval is not available/);
  refused('indirect eval', `return (0, eval)('1 + 1')`, /eval is not available/);
  refused('Function', `return Function('return 1')()`, /Function is not available/);
  refused('new Function', `return new Function('return 1')`, /Function is not available/);
  refused('constructor of a function', `return (function () {}).constructor('return 1')()`, /Function is not available/);
  refused('constructor of an arrow', `return (() => 1).constructor('return 1')()`, /Function is not available/);
  refused('async function constructor', `return new (Object.getPrototypeOf(async function () {}).constructor)('return 1')`, /Function is not available/);
  refused('generator constructor', `return new (Object.getPrototypeOf(function* () {}).constructor)('return 1')`, /Function is not available/);
  refused('async generator constructor', `return new (Object.getPrototypeOf(async function* () {}).constructor)('return 1')`, /Function is not available/);
  refused('through Array', `return [].constructor.constructor('return 1')()`, /Function is not available/);
  refused('through a class', `return (class {}).constructor('return 1')`, /Function is not available/);
  refused('through bind', `return (function () {}).bind().constructor('return 1')`, /Function is not available/);
  refused('through Reflect', `return Reflect.construct(Function, ['return 1'])`, /Function is not available/);
  refused('through getPrototypeOf', `return Object.getPrototypeOf(() => 1).constructor('return 1')`, /Function is not available/);
});

test('nothing a script does is visible to the host or to other scripts', () => {
  refused('Array.prototype', `Array.prototype.polluted = 1; return 'changed'`, /threw TypeError/);
  refused('Object.prototype', `Object.prototype.polluted = 1; return 'changed'`, /threw TypeError/);
  refused('defineProperty on a prototype', `Object.defineProperty(Array.prototype, 'x', { value: 1 }); return 'changed'`, /threw TypeError/);
  refused('__proto__ of a prototype', `Object.setPrototypeOf(Array.prototype, null); return 'changed'`, /threw TypeError/);
  refused('Math', `Math.fround = () => 0; return 'changed'`, /threw TypeError/);
  refused('JSON', `JSON.parse = () => 0; return 'changed'`, /threw TypeError/);
  refused('Object', `Object.freeze = () => 0; return 'changed'`, /threw TypeError/);
  refused('String.prototype', `String.prototype.trim = () => 'pwned'; return 'changed'`, /threw TypeError/);
  refused('Promise.prototype', `Promise.prototype.then = () => 0; return 'changed'`, /threw TypeError/);
  refused('an implicit global', `leak2 = 1; return 'changed'`, /threw (TypeError|ReferenceError)/);
  refused('the API object', `__r32.answer = 1; return 'changed'`, /threw TypeError/);
  refused('console', `console.log = () => 0; return 'changed'`, /threw TypeError/);
  refused('Symbol', `Symbol.iterator = 1; return 'changed'`, /threw TypeError/);
  assert.equal(probe(`return Object.isFrozen(Array.prototype) && Object.isFrozen(Object.prototype) && Object.isFrozen(Math)`), true);
});

test('what browsers add to a worker, and any API they add later, is not reachable', () => {
  for (const name of [
    'fetch',
    'XMLHttpRequest',
    'WebSocket',
    'EventSource',
    'importScripts',
    'indexedDB',
    'caches',
    'navigator',
    'location',
    'Worker',
    'SharedWorker',
    'BroadcastChannel',
    'MessageChannel',
    'postMessage',
    'close',
    'setTimeout',
    'setInterval',
    'setImmediate',
    'queueMicrotask',
    'structuredClone',
    'atob',
    'TextEncoder',
    'WebAssembly',
    'SharedArrayBuffer',
    'Atomics',
  ]) {
    refused(name, `return typeof ${name} === 'undefined' ? 'missing' : ${name}.constructor`, /threw Error: .* is not available in retro32 scripts|missing/);
  }
});
