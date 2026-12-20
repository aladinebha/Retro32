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
import { lockedGlobals } from './lockdown.ts';

const here = new URL('./lockdown.ts', import.meta.url).pathname;

/** A fresh context with the lockdown code loaded as `__ld`, not yet applied. */
function fresh(): vm.Context {
  const dir = mkdtempSync(join(tmpdir(), 'retro32-lockdown-'));
  try {
    const entry = join(dir, 'entry.ts');
    writeFileSync(entry, `import { audit, lockdown } from ${JSON.stringify(here)};\n(globalThis as Record<string, unknown>).__ld = { audit, lockdown };\n`);
    const code =
      buildSync({ entryPoints: [entry], bundle: true, format: 'iife', write: false, platform: 'neutral', target: 'es2022', logLevel: 'silent' }).outputFiles[0]
        ?.text ?? '';
    const ctx = vm.createContext({});
    vm.runInContext(code, ctx);
    return ctx;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function locked(): vm.Context {
  const ctx = fresh();
  vm.runInContext(
    `const __tools = __ld;
     const __audit = __tools.audit;
     const __report = __tools.lockdown(globalThis, { console: Object.freeze({ log(...a) { return a.length; } }), expose: { __r32: Object.freeze({ answer: 42 }) } });`,
    ctx,
  );
  return ctx;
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

/** A stand-in for a Worker's global scope: an object whose prototype chain holds what a browser puts there. */
function scopeLike(extra: string): string {
  return `(() => {
    const proto = Object.create(Object.prototype);
    Object.defineProperty(proto, 'postMessage', { value() {}, writable: true, configurable: true });
    ${extra}
    const scope = Object.create(proto);
    for (const k of ['Object', 'Function', 'Array', 'Number', 'String', 'Boolean', 'Symbol', 'Promise', 'Error', 'JSON', 'Math', 'Map', 'Set', 'Reflect', 'Proxy', 'console'])
      scope[k] = globalThis[k];
    scope.fetch = () => 'network';
    return __ld.lockdown(scope, { console: Object.freeze({ log() {} }) });
  })()`;
}

test('platform constants that cannot be removed are accepted when they are plain numbers, and nothing else is', () => {
  const constants = fresh();
  const ok = plain(
    vm.runInContext(
      scopeLike(`
        Object.defineProperty(proto, 'TEMPORARY', { value: 0, enumerable: true });
        Object.defineProperty(proto, 'PERSISTENT', { value: 1, enumerable: true });`),
      constants,
    ),
  ) as { failures: string[]; inert: string[]; removed: string[]; stubbed: string[] };
  assert.deepEqual(ok.failures, []);
  assert.deepEqual(ok.inert.sort(), ['<scope prototype>.PERSISTENT', '<scope prototype>.TEMPORARY']);
  assert.ok(ok.removed.includes('<scope prototype>.postMessage'), 'what the prototype chain holds is removed');
  assert.ok(ok.stubbed.includes('fetch') && ok.stubbed.includes('postMessage'), 'known names are replaced by stubs that explain themselves');

  const capability = fresh();
  const bad = plain(vm.runInContext(scopeLike(`Object.defineProperty(proto, 'evil', { value() { return 'channel'; }, enumerable: true });`), capability)) as {
    failures: string[];
  };
  assert.deepEqual(bad.failures, ['could not remove <scope prototype>.evil'], 'a function that cannot be removed is a failure');

  const writable = fresh();
  const w = plain(vm.runInContext(scopeLike(`Object.defineProperty(proto, 'slot', { value: 1, writable: true, enumerable: true });`), writable)) as {
    failures: string[];
  };
  assert.deepEqual(w.failures, ['could not remove <scope prototype>.slot'], 'a writable slot could carry a value out, so it is not inert');
});

test("what is left of the global object's prototype chain is frozen, so a script cannot add names to it", () => {
  const c = fresh();
  const r = plain(
    vm.runInContext(
      `(() => {
        const base = Object.create(Object.prototype);
        Object.defineProperty(base, 'postMessage', { value() {}, writable: true, configurable: true });
        const proto = Object.create(base);
        Object.defineProperty(proto, 'close', { value() {}, writable: true, configurable: true });
        const scope = Object.create(proto);
        for (const k of ['Object', 'Function', 'Array', 'Number', 'String', 'Boolean', 'Symbol', 'Promise', 'Error', 'JSON', 'Math', 'Map', 'Set', 'Reflect', 'Proxy', 'console'])
          scope[k] = globalThis[k];
        const report = __ld.lockdown(scope, { console: Object.freeze({ log() {} }) });
        let added = 'no error';
        try {
          'use strict';
          Object.defineProperty(base, 'channel', { value: 1 });
        } catch (e) {
          added = e.name;
        }
        return {
          failures: report.failures,
          protoFrozen: Object.isFrozen(proto),
          baseFrozen: Object.isFrozen(base),
          left: [...Reflect.ownKeys(proto), ...Reflect.ownKeys(base)].map(String),
          added,
        };
      })()`,
      c,
    ),
  ) as { failures: string[]; protoFrozen: boolean; baseFrozen: boolean; left: string[]; added: string };
  assert.deepEqual(r.failures, []);
  assert.ok(r.protoFrozen && r.baseFrozen, 'every class of the scope chain is frozen');
  assert.deepEqual(r.left, [], 'what a browser put there is gone');
  assert.equal(r.added, 'TypeError', 'and nothing can be added');
});

test('the list of names a locked-down global may have is the language plus stubs that explain themselves', () => {
  const names = lockedGlobals();
  assert.equal(new Set(names).size, names.length, 'no name twice');
  for (const n of ['Object', 'Array', 'Math', 'JSON', 'Reflect', 'Date', 'fetch', 'postMessage']) assert.ok(names.includes(n), n);
  for (const n of ['document', 'window', 'localStorage', 'eval_']) assert.ok(!names.includes(n), `${n} is neither allowed nor stubbed`);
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

test('the prototypes of the iterators are frozen too: the host loops over arrays, maps and sets with them', () => {
  // Each of these is shared by every script and by the host. (A generator's own `prototype` is a fresh object per
  // function, so the shared one is its parent.)
  const shared: [string, string][] = [
    ['array iterator', 'Object.getPrototypeOf([][Symbol.iterator]())'],
    ['map iterator', 'Object.getPrototypeOf(new Map()[Symbol.iterator]())'],
    ['set iterator', 'Object.getPrototypeOf(new Set()[Symbol.iterator]())'],
    ['string iterator', "Object.getPrototypeOf(''[Symbol.iterator]())"],
    ['matchAll iterator', "Object.getPrototypeOf('a'.matchAll(/a/g))"],
    ['generator', 'Object.getPrototypeOf(Object.getPrototypeOf((function* () {})()))'],
    ['async generator', 'Object.getPrototypeOf(Object.getPrototypeOf((async function* () {})()))'],
    ['iterator', 'Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()))'],
  ];
  for (const [name, proto] of shared) {
    assert.equal(probe(`return Object.isFrozen(${proto})`), true, `${name} prototype is frozen`);
    refused(`${name}: next`, `${proto}.next = () => ({ done: true }); return 'changed'`, /threw TypeError/);
    refused(`${name}: a new property`, `${proto}.spy = () => 1; return 'changed'`, /threw TypeError/);
  }
  // Newer engines have iterator helpers; where they exist, the objects they make share a frozen prototype too.
  assert.equal(
    probe(`const it = [].values(); return typeof it.map !== 'function' || Object.isFrozen(Object.getPrototypeOf(it.map((x) => x)))`),
    true,
    'iterator helpers',
  );
  assert.equal(
    probe(
      `return typeof Iterator === 'undefined' || typeof Iterator.from !== 'function' || Object.isFrozen(Object.getPrototypeOf(Iterator.from({ next() { return { done: true }; } })))`,
    ),
    true,
    'Iterator.from',
  );
  // And everything the host does with them still works.
  assert.equal(
    probe(
      `const out = []; for (const x of new Set([3, 1, 2])) out.push(x); for (const [k, v] of new Map([[1, 2]])) out.push(k + v); const [a, ...rest] = 'xyz'; return [...'ab', ...out, a, ...rest].join(',')`,
    ),
    'a,b,3,1,2,3,x,y,z',
  );
});

/** A fresh context with a host class and an error class defined before the lockdown, which gets `freezeAlso` only if given. */
function withHostClasses(freezeAlso: boolean): vm.Context {
  const c = fresh();
  vm.runInContext(
    `class HostError extends Error { constructor(m) { super(m); this.code = 1; } }
     class Thing { get id() { return 1; } }
     const __thing = new Thing();
     const __throwHost = () => { throw new HostError('x'); };
     __ld.lockdown(globalThis, { console: Object.freeze({}), ${freezeAlso ? 'freezeAlso: [HostError, Thing],' : ''} });`,
    c,
  );
  return c;
}
const probeIn = (c: vm.Context, body: string): unknown =>
  vm.runInContext(
    `(function () { 'use strict'; try { return (function () { ${body} })(); } catch (e) { return 'threw ' + e.name + ': ' + e.message; } })()`,
    c,
  );

test('host classes a script can reach through an instance or a thrown error are frozen when the host says so', () => {
  const attacks: [string, string][] = [
    [
      'hasInstance on the class of an object',
      `const C = Object.getPrototypeOf(__thing).constructor; Object.defineProperty(C, Symbol.hasInstance, { value: () => false }); return 'changed'`,
    ],
    [
      'hasInstance on the class of an error',
      `try { __throwHost(); } catch (e) { Object.defineProperty(e.constructor, Symbol.hasInstance, { value: () => true }); } return 'changed'`,
    ],
    ['a method on the prototype of an object', `Object.getPrototypeOf(__thing).spy = () => 1; return 'changed'`],
    ['a property on the class of an object', `Object.getPrototypeOf(__thing).constructor.spy = 1; return 'changed'`],
    [
      'the prototype of an error class',
      `try { __throwHost(); } catch (e) { Object.defineProperty(Object.getPrototypeOf(e), 'name', { value: 'Other' }); } return 'changed'`,
    ],
  ];
  const frozen = withHostClasses(true);
  const loose = withHostClasses(false);
  for (const [what, body] of attacks) {
    assert.match(String(probeIn(frozen, body)), /threw TypeError/, `${what}: refused when the host passes its classes to freezeAlso`);
    assert.equal(probeIn(loose, body), 'changed', `${what}: works without it, so the test shows something`);
  }
  assert.equal(probeIn(frozen, 'return __thing instanceof Object.getPrototypeOf(__thing).constructor && __thing.id'), 1, 'and the classes still work');
  assert.equal(probeIn(frozen, 'try { __throwHost(); } catch (e) { return e instanceof Error && e.code + e.message; }'), '1x');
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
