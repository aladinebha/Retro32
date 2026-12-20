/**
 * Locks down the global scope of the script Worker before any script loads.
 *
 * Two goals, in this order:
 * 1. Safety in depth. The Worker already runs with a Content Security Policy
 *    that forbids network access and `eval`, in an origin of its own. Even so,
 *    scripts should find nothing in reach that could be misused: no
 *    `postMessage`, `fetch`, storage, timers or constructors that open new
 *    channels, on the global object or anywhere on its prototype chain.
 * 2. Determinism. Scripts must not read a clock, an unseeded random number or
 *    anything that differs between browsers, machines or runs, or replays and
 *    tests would stop meaning anything. `Date`, `Math.random`, `Intl`, the
 *    `Math` functions whose results differ between engines and locale-based
 *    string methods are replaced by stubs that fail with a message that says
 *    what to use instead.
 *
 * The approach is an allow-list: every property of the global object and of
 * its prototype chain that is not a standard ECMAScript global is removed, so
 * a Worker API a browser adds later is gone too. What remains (the language
 * itself) is frozen, so a script cannot change `Array.prototype` or `Object`
 * for the host or for other scripts.
 *
 * Known limits, also in docs/security-model.md: freezing the intrinsics
 * makes assignments to inherited properties such as `obj.toString = f` fail
 * (the "override mistake"); and the stubs and the freeze are code in the same
 * realm as the scripts, so the Worker's CSP and origin remain the boundary
 * that does not depend on this file being right.
 */

/** Standard ECMAScript globals scripts keep. */
const ALLOWED = new Set([
  'Object',
  'Function',
  'Array',
  'Number',
  'parseFloat',
  'parseInt',
  'Infinity',
  'NaN',
  'undefined',
  'Boolean',
  'String',
  'Symbol',
  'Promise',
  'RegExp',
  'Error',
  'AggregateError',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'URIError',
  'JSON',
  'Math',
  'ArrayBuffer',
  'Uint8Array',
  'Int8Array',
  'Uint16Array',
  'Int16Array',
  'Uint32Array',
  'Int32Array',
  'Float32Array',
  'Float64Array',
  'Uint8ClampedArray',
  'BigInt64Array',
  'BigUint64Array',
  'DataView',
  'Map',
  'Set',
  'WeakMap',
  'WeakSet',
  'Proxy',
  'Reflect',
  'BigInt',
  'isNaN',
  'isFinite',
  'decodeURI',
  'decodeURIComponent',
  'encodeURI',
  'encodeURIComponent',
  'escape',
  'unescape',
  'globalThis',
  'console',
]);

/** Names scripts are told about when they reach for them, with what to use instead. */
const DENIED: Readonly<Record<string, string>> = {
  Date: 'the clock is not available (it would make replays differ); use time.tick or time.seconds',
  Intl: 'locale data differs between browsers and is not available',
  eval: 'code cannot be built from strings',
  WeakRef: 'garbage collection timing is not deterministic',
  FinalizationRegistry: 'garbage collection timing is not deterministic',
  SharedArrayBuffer: 'shared memory is not available',
  Atomics: 'shared memory is not available',
  WebAssembly: 'scripts cannot load code',
  fetch: 'scripts have no network access',
  XMLHttpRequest: 'scripts have no network access',
  WebSocket: 'scripts have no network access',
  EventSource: 'scripts have no network access',
  importScripts: 'scripts cannot load code',
  indexedDB: 'scripts have no storage; use vars for game state',
  caches: 'scripts have no storage; use vars for game state',
  navigator: 'scripts cannot read the environment',
  location: 'scripts cannot read the environment',
  crypto: 'unseeded random numbers are not available; use rng',
  performance: 'the clock is not available; use time.tick or time.seconds',
  Worker: 'scripts cannot start threads',
  SharedWorker: 'scripts cannot start threads',
  BroadcastChannel: 'scripts cannot send messages',
  MessageChannel: 'scripts cannot send messages',
  postMessage: 'scripts cannot send messages',
  close: 'scripts cannot end the Worker',
  self: 'there is no worker scope for scripts',
  setTimeout: 'timers are not available; do the work in onUpdate, which runs every step',
  setInterval: 'timers are not available; do the work in onUpdate, which runs every step',
  setImmediate: 'timers are not available; do the work in onUpdate, which runs every step',
  clearTimeout: 'timers are not available',
  clearInterval: 'timers are not available',
  queueMicrotask: 'asynchronous work is not available; do the work in a callback',
  requestAnimationFrame: 'the page draws; scripts run once per fixed step in onUpdate',
  structuredClone: 'not available in scripts',
  atob: 'not available in scripts',
  btoa: 'not available in scripts',
  TextEncoder: 'not available in scripts',
  TextDecoder: 'not available in scripts',
};

/** `Math` members whose results can differ between engines, and what replaces them. */
const MATH_DENIED: Readonly<Record<string, string>> = {
  random: 'use rng.float() (seeded, so replays match)',
  sin: 'use math.sin',
  cos: 'use math.cos',
  tan: 'use math.tan',
  atan2: 'use math.atan2',
  sqrt: 'use math.sqrt',
  asin: 'results differ between browsers',
  acos: 'results differ between browsers',
  atan: 'use math.atan2',
  sinh: 'results differ between browsers',
  cosh: 'results differ between browsers',
  tanh: 'results differ between browsers',
  asinh: 'results differ between browsers',
  acosh: 'results differ between browsers',
  atanh: 'results differ between browsers',
  exp: 'results differ between browsers',
  expm1: 'results differ between browsers',
  log: 'results differ between browsers',
  log2: 'results differ between browsers',
  log10: 'results differ between browsers',
  log1p: 'results differ between browsers',
  pow: 'results differ between browsers; multiply instead',
  cbrt: 'results differ between browsers',
  hypot: 'results differ between browsers; use math.sqrt(x * x + y * y)',
};

/** String and number methods that depend on the user's locale. */
const LOCALE_DENIED: readonly [string, readonly string[]][] = [
  ['String', ['localeCompare', 'toLocaleLowerCase', 'toLocaleUpperCase', 'normalize']],
  ['Number', ['toLocaleString']],
  ['BigInt', ['toLocaleString']],
  ['Array', ['toLocaleString']],
  ['Object', ['toLocaleString']],
];

export interface LockdownOptions {
  /** What scripts get as `console`. */
  console: object;
  /** Properties to define on the global object (non-writable, non-configurable) before it is frozen. */
  expose?: Readonly<Record<string, unknown>>;
  /**
   * Objects the host made that scripts can reach by a route other than `expose`: the class of an entity
   * (`Object.getPrototypeOf(entity)`, `.constructor`) or of an error that a call throws. They are frozen,
   * with everything reachable from them, like the language is. A class left out here could have its
   * `Symbol.hasInstance` replaced, which would change what the host's own `instanceof` checks decide.
   */
  freezeAlso?: readonly unknown[];
}

export interface LockdownReport {
  /** Properties removed from the global object and its prototype chain. */
  removed: string[];
  /** Names replaced by stubs that explain themselves. */
  stubbed: string[];
  /** Objects frozen. */
  frozen: number;
  /** Constants the platform defines that cannot be removed: plain numbers and strings, which give a script nothing to call or reach. */
  inert: string[];
  /** Things that could not be removed or frozen. Must be empty. */
  failures: string[];
}

/** A property that is only a primitive value, such as the legacy `TEMPORARY` and `PERSISTENT` constants browsers define on the Worker scope. */
function isInert(o: object, key: string): boolean {
  const d = Object.getOwnPropertyDescriptor(o, key);
  if (!d || !('value' in d) || d.writable === true) return false;
  const t = typeof d.value;
  return t === 'number' || t === 'string' || t === 'boolean' || d.value === undefined || d.value === null;
}

/** Every stub made, so freezing the language leaves them alone: they refuse every operation, including being frozen. */
const stubs = new WeakSet<object>();

function stub(message: string): unknown {
  const fail = (): never => {
    throw new Error(message);
  };
  const proxy = new Proxy(function stub() {}, {
    get: fail,
    set: fail,
    apply: fail,
    construct: fail,
    has: fail,
    ownKeys: fail,
    getOwnPropertyDescriptor: fail,
    defineProperty: fail,
    deleteProperty: fail,
  });
  stubs.add(proxy);
  return proxy;
}

function deny(name: string, hint: string): unknown {
  return stub(`${name} is not available in retro32 scripts: ${hint}`);
}

/** Replaces a data property by a throwing stub; reports when that is not possible. */
function replace(target: object, key: string, value: unknown, report: LockdownReport, label: string): void {
  try {
    Object.defineProperty(target, key, { value, writable: false, enumerable: false, configurable: false });
    report.stubbed.push(label);
  } catch {
    report.failures.push(`could not replace ${label}`);
  }
}

/** Freezes `root` and everything reachable from it by own properties and prototypes. */
function freezeDeep(root: unknown, seen: Set<object>, report: LockdownReport, skip: ReadonlySet<object>): void {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const v = stack.pop();
    if ((typeof v !== 'object' && typeof v !== 'function') || v === null || seen.has(v) || skip.has(v) || stubs.has(v)) continue;
    seen.add(v);
    for (const key of Reflect.ownKeys(v)) {
      const d = Object.getOwnPropertyDescriptor(v, key);
      if (!d) continue;
      if ('value' in d) stack.push(d.value);
      else {
        stack.push(d.get, d.set);
      }
    }
    stack.push(Object.getPrototypeOf(v));
    try {
      Object.freeze(v);
      report.frozen++;
    } catch {
      report.failures.push(`could not freeze ${typeof v}`);
    }
  }
}

/**
 * Built-in objects that no global names, which a script reaches through the objects the language makes:
 * the prototypes of the iterators of arrays, maps, sets, strings, `matchAll` results and generators, and
 * those of the iterator helpers that newer engines add. The host iterates with `for...of` and spread, and
 * every such loop calls `next` on one of these, so a script that replaced it would see, and could change,
 * what the host loops over. One live example of each is made here so the freeze can walk to its prototype.
 * `iterator` is the global `Iterator` (absent in older engines), read before the global is removed.
 */
function iteratorIntrinsics(iterator: unknown): unknown[] {
  const out: unknown[] = [
    [][Symbol.iterator](),
    new Map()[Symbol.iterator](),
    new Set()[Symbol.iterator](),
    ''[Symbol.iterator](),
    'a'.matchAll(/a/g),
    (function* () {})(),
    (async function* () {})(),
    iterator,
  ];
  const ending = { next: () => ({ done: true, value: undefined }) };
  try {
    const array = [].values() as unknown as { map?: (f: (x: unknown) => unknown) => unknown };
    if (typeof array.map === 'function') out.push(array.map((x) => x));
    const from = (iterator as { from?: (o: unknown) => unknown } | undefined)?.from;
    if (typeof from === 'function') out.push(from.call(iterator, ending));
  } catch {
    // An engine without iterator helpers has nothing more to freeze.
  }
  return out;
}

export function lockdown(g: Record<string, unknown>, opts: LockdownOptions): LockdownReport {
  const report: LockdownReport = { removed: [], stubbed: [], frozen: 0, inert: [], failures: [] };
  const keepDenied = new Set(Object.keys(DENIED));
  const iterator = g.Iterator;

  // 1. The prototype chain of the global object (the Worker scope classes): remove everything.
  const chain: object[] = [];
  for (let o = Object.getPrototypeOf(g) as object | null; o !== null && o !== Object.prototype; o = Object.getPrototypeOf(o) as object | null) chain.push(o);
  for (const proto of chain) {
    for (const key of Reflect.ownKeys(proto)) {
      if (key === 'constructor' || typeof key === 'symbol') continue;
      try {
        if (!Reflect.deleteProperty(proto, key)) throw new Error('not deletable');
        report.removed.push(`<scope prototype>.${key}`);
      } catch {
        if (isInert(proto, key)) report.inert.push(`<scope prototype>.${key}`);
        else report.failures.push(`could not remove <scope prototype>.${key}`);
      }
    }
  }
  try {
    Object.setPrototypeOf(g, Object.prototype);
  } catch {
    // Some engines keep the global's prototype fixed; its properties are gone already.
  }

  // 2. Own properties of the global object: keep the language, stub known names, remove the rest.
  for (const key of Reflect.ownKeys(g)) {
    if (typeof key === 'symbol') continue;
    if (ALLOWED.has(key)) continue;
    if (keepDenied.has(key)) continue; // replaced below
    try {
      if (!Reflect.deleteProperty(g, key)) throw new Error('not deletable');
      report.removed.push(key);
    } catch {
      report.failures.push(`could not remove ${key}`);
    }
  }
  for (const [name, hint] of Object.entries(DENIED)) replace(g, name, deny(name, hint), report, name);
  replace(g, 'console', opts.console, report, 'console');

  // 3. Determinism: Math, locale-dependent methods, and constructors that build code.
  for (const [name, hint] of Object.entries(MATH_DENIED)) replace(Math, name, deny(`Math.${name}`, hint), report, `Math.${name}`);
  for (const [owner, names] of LOCALE_DENIED) {
    const proto = ((g[owner] as { prototype?: object } | undefined)?.prototype ?? {}) as object;
    for (const name of names)
      replace(proto, name, deny(`${owner}.prototype.${name}`, 'locale-dependent results differ between machines'), report, `${owner}.prototype.${name}`);
  }
  const functionStub = deny('Function', 'code cannot be built from strings');
  const generators = [
    Object.getPrototypeOf(function* () {}),
    Object.getPrototypeOf(async () => {}),
    Object.getPrototypeOf(async function* () {}),
    Function.prototype,
  ] as object[];
  for (const proto of generators) replace(proto, 'constructor', functionStub, report, 'Function constructor');
  replace(g, 'Function', functionStub, report, 'Function');

  // 4. Capabilities the host hands to scripts.
  for (const [name, value] of Object.entries(opts.expose ?? {})) {
    Object.defineProperty(g, name, { value, writable: false, enumerable: false, configurable: false });
  }

  // 5. Freeze the language and the global object, so nothing a script does is seen by the host or by other scripts.
  const seen = new Set<object>();
  const skip = new Set<object>([g]);
  for (const name of ALLOWED) {
    if (name === 'globalThis' || name === 'console') continue;
    const d = Object.getOwnPropertyDescriptor(g, name);
    if (d && 'value' in d) freezeDeep(d.value, seen, report, skip);
  }
  freezeDeep(opts.console, seen, report, skip);
  for (const v of Object.values(opts.expose ?? {})) freezeDeep(v, seen, report, skip);
  for (const v of opts.freezeAlso ?? []) freezeDeep(v, seen, report, skip);
  for (const v of iteratorIntrinsics(iterator)) freezeDeep(v, seen, report, skip);
  for (const proto of generators) freezeDeep(proto, seen, report, skip);
  // What is left of the Worker scope's classes is empty; freeze it so a script cannot add names that the host's own lookups would find.
  for (const proto of chain) freezeDeep(proto, seen, report, skip);
  try {
    Object.freeze(g);
    report.frozen++;
  } catch {
    report.failures.push('could not freeze the global object');
  }
  return report;
}

/** Every name a locked-down global object has: the language's own, the stubs that explain themselves, and what `expose` adds is not included. For tests that list the global object inside a real Worker. */
export function lockedGlobals(): string[] {
  return [...new Set([...ALLOWED, ...Object.keys(DENIED)])];
}

/** Own and inherited property names of `g` that a locked-down global must not have (empty when the lockdown worked). `exposed` lists the names given to `lockdown`. */
export function audit(g: Record<string, unknown>, exposed: readonly string[] = []): string[] {
  const bad: string[] = [];
  for (let o: object | null = g; o !== null && o !== Object.prototype; o = Object.getPrototypeOf(o) as object | null) {
    for (const key of Reflect.ownKeys(o)) {
      if (typeof key === 'symbol') continue;
      if (o !== g && key === 'constructor') continue;
      if (o !== g && isInert(o, key)) continue;
      if (!ALLOWED.has(key) && !(key in DENIED) && !exposed.includes(key)) bad.push(key);
    }
  }
  return bad;
}
