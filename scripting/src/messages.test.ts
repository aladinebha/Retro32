import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { LIMITS } from './limits.ts';
import { fromWorker, INPUT_NUMBERS, int, list, ProtocolError, RateLimit, shape, text, toWorker, tryParse, union } from './messages.ts';
import { fromRuntime, toRuntime } from './shell-messages.ts';

const ok = (check: Parameters<typeof tryParse>[0], v: unknown) => tryParse(check, v).ok;

const goodToWorker = [
  { type: 'init', wasm: new ArrayBuffer(8), project: '{}', scripts: [{ id: 'a', url: '/game/x/scripts/a.js', map: '{}' }] },
  { type: 'init', wasm: new ArrayBuffer(8), project: '{}', scripts: [{ id: 'a', code: 'export default 1' }] },
  { type: 'init', wasm: new ArrayBuffer(8), project: '{}', scripts: [], limits: { watchdogMs: 100, stepBudgetMs: 5, callsPerStep: 10 } },
  { type: 'frame', seq: 1, inputs: [0, 0, 0, 0, 0, 0, 0, 0, 1, 127, -127, 0, 0, 160, 112, 2], alpha: 0.5 },
  { type: 'frame', seq: 2, inputs: [] },
  { type: 'query', seq: 3, what: 'worldHash' },
  { type: 'inspect', seq: 5, query: {} },
  { type: 'inspect', seq: 6, query: { limit: 10, fields: ['Transform2D'], vars: true, status: true, sounds: true, events: { since: 0, limit: 20 } } },
  { type: 'inspect', seq: 7, query: { ids: [1, 2, 3], has: 'Collider2D', name: 'player', tag: 'coin', after: 4, entities: false } },
  { type: 'reload', seq: 4, scripts: [] },
  { type: 'init', wasm: new ArrayBuffer(8), project: '{}', scripts: [], record: '{}', begin: 'wait' },
  { type: 'begin', seq: 8, goOn: true },
  { type: 'shutdown' },
];

const recordInfo = { saved: { scene: 'cave', point: '', steps: 0 }, problem: null, notes: ['there is no sound "x"'] };

const goodFromWorker = [
  { type: 'ready', stepHz: 60, maxSteps: 5, abi: 3, packetVersion: '1.0', scripts: 2, warnings: [] },
  { type: 'frame', seq: 1, tick: 5, stepMs: 0.2, packetMs: 0.1, packet: new ArrayBuffer(64), logs: [{ level: 'info', text: 'hi' }], droppedLogs: 0 },
  { type: 'frame', seq: 1, tick: 5, stepMs: 0.2, packetMs: 0.1, logs: [], droppedLogs: 3 },
  { type: 'frame', seq: 1, tick: 5, stepMs: 0.2, packetMs: 0.1, logs: [{ level: 'info', text: 'hi', tick: 4 }], droppedLogs: 0 },
  { type: 'frame', seq: 1, tick: 5, stepMs: 0.2, packetMs: 0.1, heard: [1.5, 0.3, 7, 3, 0.25, 0.5, -0.2, 1, 3], logs: [], droppedLogs: 0 },
  { type: 'answer', seq: 2, value: '{"a":1}' },
  { type: 'ready', stepHz: 60, maxSteps: 5, abi: 3, packetVersion: '1.0', scripts: 2, warnings: [], record: recordInfo },
  { type: 'begun', seq: 3, goesOn: false },
  { type: 'frame', seq: 1, tick: 5, stepMs: 0.2, packetMs: 0.1, record: 'x'.repeat(262_144), logs: [], droppedLogs: 0 },
  { type: 'reloaded', seq: 3, scripts: 1 },
  { type: 'error', seq: 0, diagnostic: { kind: 'script', message: 'x', file: 'scripts/a.ts', line: 1, column: 2, callback: 'onUpdate', entity: 7 } },
  { type: 'log', logs: [{ level: 'warn', text: 'w' }], droppedLogs: 0 },
];

test('well-formed messages are accepted', () => {
  for (const m of goodToWorker) assert.ok(ok(toWorker, m), JSON.stringify(m));
  for (const m of goodFromWorker) assert.ok(ok(fromWorker, m), JSON.stringify(m));
});

const goodToRuntime = [
  { type: 'load', game: 'coin-run' },
  { type: 'load', game: 'coin-run', record: 'kept', goOn: true },
  { type: 'putGame', game: 'edit-my-game', project: '{}', scripts: [] },
  {
    type: 'putGame',
    game: 'edit-a',
    project: '{"name":"x"}',
    scripts: [
      { id: 'player', code: 'export default class {}' },
      { id: 'Door_2', code: '', map: '{}' },
    ],
  },
  { type: 'pause', paused: true },
  { type: 'step' },
  { type: 'speed', value: 2 },
  { type: 'volume', value: 0 },
  { type: 'restart' },
  { type: 'hotReload' },
  { type: 'dump' },
];

const stats = {
  tick: 120,
  hash: '3eaff93b034b61c2',
  paused: false,
  tainted: false,
  fps: 60,
  droppedMs: 0,
  steps: 1,
  packetBytes: 4096,
  stepMs: 0.3,
  packetMs: 0.1,
  renderMs: 1.2,
  passes: 3,
  sprites: 40,
  draws3d: 0,
  speed: 1,
  canvas: '640x360',
  status: 'running',
};

const diagnostic = { kind: 'script', message: 'x', file: 'scripts/a.ts', line: 1, column: 2, callback: 'onUpdate', entity: 7 };

const goodFromRuntime = [
  { type: 'ready', backend: 'webgl2', diagnostics: 'a\nb' },
  { type: 'loaded', game: 'coin-run', name: 'Coin Run', scripts: 2, controls: 'Arrows', abi: 3, packetVersion: '1.0' },
  { type: 'loaded', game: 'coin-run', name: 'Coin Run', scripts: 2, controls: 'Arrows', abi: 3, packetVersion: '1.0', record: recordInfo },
  { type: 'record', game: 'coin-run', record: '{"format":1}' },
  { type: 'stats', stats },
  { type: 'logs', logs: [{ level: 'info', text: 'hi' }], droppedLogs: 4 },
  { type: 'error', diagnostic, terminated: true },
  { type: 'paused', paused: true },
  { type: 'dump', text: 'dump' },
  { type: 'reloaded', scripts: 2, ok: false, message: 'could not load' },
  { type: 'gamePut', game: 'edit-my-game', ok: true, message: '' },
  { type: 'gamePut', game: 'edit-my-game', ok: false, message: 'this browser cannot run a service worker' },
];

test('well-formed messages between the shell and the runtime page are accepted', () => {
  for (const m of goodToRuntime) assert.ok(ok(toRuntime, m), JSON.stringify(m));
  for (const m of goodFromRuntime) assert.ok(ok(fromRuntime, m), JSON.stringify(m));
});

test('messages between the shell and the runtime page that break a rule are refused', () => {
  const bad: [Parameters<typeof tryParse>[0], unknown, RegExp][] = [
    [toRuntime, { type: 'load' }, /\/game: must be a string/],
    [toRuntime, { type: 'load', game: 'x'.repeat(65) }, /\/game: must be at most 64 characters/],
    [toRuntime, { type: 'pause', paused: 'yes' }, /\/paused: must be true or false/],
    [toRuntime, { type: 'speed', value: 0 }, /\/value: must be between 0.1 and 8/],
    [toRuntime, { type: 'volume', value: 1.1 }, /\/value: must be between 0 and 1/],
    [toRuntime, { type: 'eval', code: 'alert(1)' }, /\/type: must be one of load, putGame, pause, step, speed, volume, restart, hotReload, dump/],
    [toRuntime, { type: 'step', extra: 1 }, /\/extra: is not an allowed property/],
    [fromRuntime, { type: 'ready', backend: 'x'.repeat(65), diagnostics: '' }, /\/backend: must be at most 64 characters/],
    [toRuntime, { type: 'load', game: 'a', record: 'x'.repeat(262_145) }, /\/record: must be at most 262144 characters/],
    [toRuntime, { type: 'load', game: 'a', goOn: 1 }, /\/goOn: must be true or false/],
    [fromRuntime, { type: 'record', game: 'a' }, /\/record: must be a string, found undefined/],
    [fromRuntime, { type: 'loaded', game: 'a', name: 'A', scripts: 1, controls: '' }, /\/abi: must be an integer/],
    [fromRuntime, { type: 'stats', stats: { ...stats, tainted: undefined } }, /\/stats\/tainted: must be true or false/],
    [fromRuntime, { type: 'stats', stats: { ...stats, fps: Number.NaN } }, /\/stats\/fps: must be a finite number/],
    [fromRuntime, { type: 'stats', stats: { ...stats, extra: 1 } }, /\/stats\/extra: is not an allowed property/],
    [fromRuntime, { type: 'error', diagnostic }, /\/terminated: must be true or false/],
    [fromRuntime, { type: 'logs', logs: new Array(101).fill({ level: 'info', text: 'x' }), droppedLogs: 0 }, /at most 100 items/],
    [fromRuntime, { type: 'dump', text: 'x'.repeat(200_001) }, /\/text: must be at most 200000 characters/],
    [fromRuntime, { type: 'reloaded', scripts: 1, ok: 1, message: '' }, /\/ok: must be true or false/],
  ];
  for (const [check, value, pattern] of bad) {
    const r = tryParse(check, value);
    assert.ok(!r.ok, `accepted: ${JSON.stringify(value)?.slice(0, 120)}`);
    assert.match(r.error, pattern);
  }
});

test('putGame accepts only an edit game id, plain script ids and sizes within the limits', () => {
  const game = (over: Record<string, unknown>) => ({ type: 'putGame', game: 'edit-a', project: '{}', scripts: [], ...over });
  const script = (over: Record<string, unknown>) => ({ id: 'a', code: '', ...over });
  const bad: [unknown, RegExp][] = [
    [game({ game: 'coin-run' }), /\/game: must be edit- and a name/],
    [game({ game: 'edit-' }), /\/game: must be edit- and a name/],
    [game({ game: 'edit-A' }), /\/game: must be edit- and a name/],
    [game({ game: 'edit-../worker' }), /\/game: must be edit- and a name/],
    [game({ game: 'edit-a/b' }), /\/game: must be edit- and a name/],
    [game({ game: 'edit-a\n' }), /\/game: must be edit- and a name/],
    [game({ game: `edit-${'a'.repeat(60)}` }), /\/game: must be at most 64 characters/],
    [game({ game: undefined }), /\/game: must be a string/],
    [game({ project: 'x'.repeat(LIMITS.editProjectChars + 1) }), /\/project: must be at most/],
    [game({ project: 1 }), /\/project: must be a string/],
    [game({ scripts: new Array(LIMITS.scripts + 1).fill(script({})) }), /at most 256 items/],
    [game({ scripts: [script({ id: '../x' })] }), /\/scripts\/0\/id: must be a plain name/],
    [game({ scripts: [script({ id: 'a.b' })] }), /\/scripts\/0\/id: must be a plain name/],
    [game({ scripts: [script({ id: '' })] }), /\/scripts\/0\/id: must be a plain name/],
    [game({ scripts: [script({ id: 'x'.repeat(65) })] }), /\/scripts\/0\/id: must be at most 64/],
    [game({ scripts: [script({ code: 'x'.repeat(LIMITS.scriptBytes + 1) })] }), /\/scripts\/0\/code: must be at most/],
    [game({ scripts: [script({ map: 'x'.repeat(LIMITS.editMapChars + 1) })] }), /\/scripts\/0\/map: must be at most/],
    [game({ scripts: [script({ url: '/game/x.js' })] }), /\/scripts\/0\/url: is not an allowed property/],
    [game({ scripts: [script({ code: undefined })] }), /\/scripts\/0\/code: must be a string/],
    [game({ pictures: [{ source: 'assets/../x.png', data: new Uint8Array(0) }] }), /\/pictures\/0\/source: /],
    [game({ pictures: [{ source: 'https://example.com/a.png', data: new Uint8Array(0) }] }), /\/pictures\/0\/source: /],
    [game({ pictures: [{ source: 'scripts/a.js', data: new Uint8Array(0) }] }), /\/pictures\/0\/source: /],
    [game({ pictures: [{ source: 'assets/a.png', data: 'AAAA' }] }), /\/pictures\/0\/data: must be bytes/],
    [game({ pictures: [{ source: 'assets/a.png', data: new Uint8Array(LIMITS.editPictureBytes + 1) }] }), /\/pictures\/0\/data: must be at most/],
    [game({ pictures: new Array(LIMITS.editPictures + 1).fill({ source: 'assets/a.png', data: new Uint8Array(0) }) }), /at most 600 items/],
    [game({ sounds: [{ source: 'assets/a.png', data: new Uint8Array(0) }] }), /\/sounds\/0\/source: must be a WAV, MP3 or OGG file/],
    [game({ sounds: [{ source: 'assets/../a.ogg', data: new Uint8Array(0) }] }), /\/sounds\/0\/source: /],
    [game({ sounds: [{ source: 'assets/a.ogg', data: 'T2dn' }] }), /\/sounds\/0\/data: must be bytes/],
    [game({ sounds: [{ source: 'assets/a.ogg', data: new Uint8Array(LIMITS.editSoundBytes + 1) }] }), /\/sounds\/0\/data: must be at most/],
    [game({ extra: 1 }), /\/extra: is not an allowed property/],
    [{ type: 'putGame', game: 'edit-a', scripts: [] }, /\/project: must be a string/],
    [{ type: 'putGame', game: 'edit-a', project: '{}' }, /\/scripts: must be an array/],
  ];
  for (const [value, pattern] of bad) {
    const r = tryParse(toRuntime, value);
    assert.ok(!r.ok, `accepted: ${JSON.stringify(value)?.slice(0, 120)}`);
    assert.match(r.error, pattern);
  }
  const edge = tryParse(toRuntime, game({ game: `edit-${'a'.repeat(59)}`, scripts: [script({ id: 'Z9_-' })] }));
  assert.ok(edge.ok, 'a 64-character game id and a mixed-case script id are accepted');
  assert.ok(
    tryParse(toRuntime, game({ pictures: [{ source: 'assets/ui/hero-1.png', data: new Uint8Array(4) }] })).ok,
    'and pictures, by the path they have in the project',
  );
  assert.ok(tryParse(toRuntime, game({ sounds: [{ source: 'assets/music/one.ogg', data: new Uint8Array(4) }] })).ok, 'and sounds');
  const r = tryParse(fromRuntime, { type: 'gamePut', game: 'edit-a', ok: 'yes', message: '' });
  assert.ok(!r.ok && /\/ok: must be true or false/.test(r.error));
});

test('parsing returns only the declared fields', () => {
  const r = tryParse(toWorker, { type: 'frame', seq: 1, inputs: [1, 2, 3, 4, 5, 6, 7, 2] });
  assert.ok(r.ok);
  assert.deepEqual(Object.keys(r.value).sort(), ['inputs', 'seq', 'type']);
});

test('messages that break a rule are refused, each with a message that names the field', () => {
  const bad: [Parameters<typeof tryParse>[0], unknown, RegExp][] = [
    [toWorker, null, /must be an object/],
    [toWorker, 'frame', /must be an object/],
    [toWorker, [], /must be an object/],
    [toWorker, {}, /\/type: must be one of init, begin, frame, query, inspect, reload, shutdown/],
    [toWorker, { type: 'frame' }, /\/seq: must be an integer/],
    [toWorker, { type: 'frame', seq: 0, inputs: [] }, /\/seq: must be between 1 and/],
    [toWorker, { type: 'frame', seq: 1.5, inputs: [] }, /\/seq: must be an integer/],
    [toWorker, { type: 'frame', seq: 1, inputs: [1.5] }, /\/inputs\/0: must be an integer/],
    [toWorker, { type: 'frame', seq: 1, inputs: new Array(LIMITS.stepsPerFrame * INPUT_NUMBERS + 1).fill(0) }, /at most 144 items/],
    [toWorker, { type: 'frame', seq: 1, inputs: [], alpha: 2 }, /\/alpha: must be between 0 and 1/],
    [toWorker, { type: 'frame', seq: 1, inputs: [], alpha: Number.NaN }, /\/alpha: must be a finite number/],
    [toWorker, { type: 'frame', seq: 1, inputs: [], extra: 1 }, /\/extra: is not an allowed property/],
    [toWorker, { type: 'frame', seq: 1, inputs: [], alpha: '0.5' }, /\/alpha: must be a finite number/],
    [toWorker, { type: 'query', seq: 1, what: 'everything' }, /\/what: must be one of hash, worldHash, status/],
    [toWorker, { type: 'inspect', seq: 1 }, /\/query: must be an object/],
    [toWorker, { type: 'inspect', seq: 0, query: {} }, /\/seq: must be between 1 and/],
    [toWorker, { type: 'inspect', seq: 1, query: { limit: 0 } }, /\/query\/limit: must be between 1 and 500/],
    [toWorker, { type: 'inspect', seq: 1, query: { limit: 501 } }, /\/query\/limit: must be between 1 and 500/],
    [toWorker, { type: 'inspect', seq: 1, query: { fields: ['Teleporter'] } }, /\/query\/fields\/0: must be one of Transform2D/],
    [toWorker, { type: 'inspect', seq: 1, query: { has: 'Constructor' } }, /\/query\/has: must be one of Transform2D/],
    [toWorker, { type: 'inspect', seq: 1, query: { ids: new Array(65).fill(1) } }, /\/query\/ids: must have at most 64 items/],
    [toWorker, { type: 'inspect', seq: 1, query: { ids: [0] } }, /\/query\/ids\/0: must be between 1 and/],
    [toWorker, { type: 'inspect', seq: 1, query: { events: { since: -1 } } }, /\/query\/events\/since: must be between 0 and/],
    [toWorker, { type: 'inspect', seq: 1, query: { events: { since: 0, limit: 201 } } }, /\/query\/events\/limit: must be between 1 and 200/],
    [toWorker, { type: 'inspect', seq: 1, query: { name: 'x'.repeat(129) } }, /\/query\/name: must be at most 128 characters/],
    [toWorker, { type: 'inspect', seq: 1, query: { script: 'x' } }, /\/query\/script: is not an allowed property/],
    [toWorker, { type: 'inspect', seq: 1, query: {}, extra: 1 }, /\/extra: is not an allowed property/],
    [toWorker, { type: 'init', wasm: new Uint8Array(8), project: '{}', scripts: [] }, /\/wasm: must be an ArrayBuffer/],
    [toWorker, { type: 'init', wasm: new ArrayBuffer(17 * 1024 * 1024), project: '{}', scripts: [] }, /\/wasm: must be at most/],
    [toWorker, { type: 'init', wasm: new ArrayBuffer(8), project: 'x'.repeat(16 * 1024 * 1024 + 1), scripts: [] }, /\/project: must be at most/],
    [
      toWorker,
      { type: 'init', wasm: new ArrayBuffer(8), project: '{}', scripts: new Array(LIMITS.scripts + 1).fill({ id: 'a', url: '/x' }) },
      /at most 256 items/,
    ],
    [
      toWorker,
      { type: 'init', wasm: new ArrayBuffer(8), project: '{}', scripts: [{ id: 'a', url: 'x'.repeat(301) }] },
      /\/scripts\/0\/url: must be at most 300 characters/,
    ],
    [fromWorker, { type: 'frame', seq: 1, tick: -1, stepMs: 0, packetMs: 0, logs: [], droppedLogs: 0 }, /\/tick: must be between/],
    [
      fromWorker,
      { type: 'frame', seq: 1, tick: 1, stepMs: 0, packetMs: 0, packet: new ArrayBuffer(LIMITS.packetBytes + 1), logs: [], droppedLogs: 0 },
      /\/packet: must be at most/,
    ],
    [
      fromWorker,
      { type: 'frame', seq: 1, tick: 1, stepMs: 0, packetMs: 0, logs: new Array(101).fill({ level: 'info', text: 'x' }), droppedLogs: 0 },
      /at most 100 items/,
    ],
    [
      fromWorker,
      { type: 'frame', seq: 1, tick: 1, stepMs: 0, packetMs: 0, logs: [{ level: 'debug', text: 'x' }], droppedLogs: 0 },
      /\/logs\/0\/level: must be one of info, warn, error/,
    ],
    [
      fromWorker,
      { type: 'frame', seq: 1, tick: 1, stepMs: Number.POSITIVE_INFINITY, packetMs: 0, logs: [], droppedLogs: 0 },
      /\/stepMs: must be a finite number/,
    ],
    [
      fromWorker,
      { type: 'frame', seq: 1, tick: 1, stepMs: 0, packetMs: 0, heard: new Array(227).fill(0), logs: [], droppedLogs: 0 },
      /\/heard: must have at most 226 items/,
    ],
    [
      fromWorker,
      { type: 'frame', seq: 1, tick: 1, stepMs: 0, packetMs: 0, heard: [0, Number.NaN], logs: [], droppedLogs: 0 },
      /\/heard\/1: must be a finite number/,
    ],
    [fromWorker, { type: 'answer', seq: 1, value: 'x'.repeat(LIMITS.textChars + 1) }, /\/value: must be at most 65536 characters/],
    [fromWorker, { type: 'error', seq: 0, diagnostic: { kind: 'hacked', message: 'x' } }, /\/diagnostic\/kind: must be one of/],
    [fromWorker, { type: 'error', seq: 0, diagnostic: { kind: 'script', message: 'x'.repeat(2001) } }, /\/diagnostic\/message: must be at most 2000/],
    [fromWorker, { type: 'error', seq: 0, diagnostic: { kind: 'script', message: 'x', onclick: 'x' } }, /is not an allowed property/],
    [toWorker, { type: 'begin', seq: 1 }, /\/goOn: must be true or false/],
    [toWorker, { type: 'init', wasm: new ArrayBuffer(8), project: '{}', scripts: [], begin: 'later' }, /\/begin: must be one of new, saved, wait/],
    [fromWorker, { ...goodFromWorker[0], record: {} }, /\/record\/saved: must be an object/],
    [
      fromWorker,
      { ...goodFromWorker[0], record: { ...recordInfo, problem: { id: 'late', message: '' } } },
      /\/record\/problem\/id: must be one of damaged, newer, foreign, gone/,
    ],
    [fromWorker, { ...goodFromWorker[0], record: { ...recordInfo, notes: Array(21).fill('') } }, /\/record\/notes: must have at most 20 items/],
    [fromWorker, { type: 'ready', stepHz: 0, maxSteps: 5, abi: 3, packetVersion: '1', scripts: 0, warnings: [] }, /\/stepHz: must be between 1 and 1000/],
    [fromRuntime, { type: 'stats', stats: {} }, /\/stats\/tick: must be an integer/],
    [toRuntime, { type: 'load', game: 'x'.repeat(65) }, /\/game: must be at most 64 characters/],
    [toRuntime, { type: 'speed', value: 100 }, /\/value: must be between 0.1 and 8/],
  ];
  for (const [check, value, pattern] of bad) {
    const r = tryParse(check, value);
    assert.ok(!r.ok, `accepted: ${JSON.stringify(value)?.slice(0, 120)}`);
    assert.match(r.error, pattern);
  }
});

test('objects with a surprising prototype, getters or inherited fields are not mistaken for messages', () => {
  assert.ok(!ok(toWorker, Object.create({ type: 'shutdown' })), 'inherited fields do not count');
  assert.ok(
    !ok(
      toWorker,
      new (class M {
        type = 'shutdown';
      })(),
    ),
    'class instances are not plain objects',
  );
  assert.ok(!ok(toWorker, Object.assign(Object.create(null), { type: 'shutdown', extra: 1 })));
  assert.ok(ok(toWorker, Object.assign(Object.create(null), { type: 'shutdown' })), 'null-prototype objects are plain');
  const polluted = JSON.parse('{"type":"shutdown","__proto__":{"admin":true}}');
  assert.ok(!ok(toWorker, polluted), 'a __proto__ key is an own property and is not allowed');
  assert.equal(({} as Record<string, unknown>).admin, undefined, 'and nothing was polluted');
  const withSymbol = { type: 'shutdown', [Symbol('s')]: 1 };
  assert.ok(ok(toWorker, withSymbol), 'symbol keys cannot cross a message boundary and are ignored');
  const getter = {
    get type() {
      return 'shutdown';
    },
  };
  assert.ok(ok(toWorker, getter), 'a getter is read once, like any property');
  assert.ok(!ok(toWorker, { type: 'toString' }), 'names from Object.prototype are not message types');
  assert.ok(!ok(toWorker, { type: 'constructor' }));
  assert.ok(!ok(toWorker, { type: '__proto__' }));
});

/** A small deterministic generator (xorshift), so a failing case can be reproduced. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0x1_0000_0000;
  };
}

function garbage(r: () => number, depth = 0): unknown {
  const pick = Math.floor(r() * 14);
  switch (pick) {
    case 0:
      return null;
    case 1:
      return undefined;
    case 2:
      return Math.floor(r() * 2 ** 32) - 2 ** 31;
    case 3:
      return [Number.NaN, Number.POSITIVE_INFINITY, -0, 1e308, 5e-324][Math.floor(r() * 5)];
    case 4:
      return r() < 0.5;
    case 5:
      return 'x'.repeat(Math.floor(r() * 5) === 0 ? 70_000 : Math.floor(r() * 20));
    case 6:
      return ['type', 'seq', 'frame', 'init', '__proto__', 'constructor', 'toString', ''][Math.floor(r() * 8)];
    case 7:
      return new ArrayBuffer(Math.floor(r() * 64));
    case 8:
      return new Uint8Array(4);
    case 9:
      return depth > 3 ? 0 : Array.from({ length: Math.floor(r() * 6) }, () => garbage(r, depth + 1));
    default: {
      if (depth > 3) return 1;
      const o: Record<string, unknown> = {};
      const keys = [
        'type',
        'seq',
        'inputs',
        'alpha',
        'what',
        'scripts',
        'wasm',
        'project',
        'logs',
        'diagnostic',
        'kind',
        'message',
        'value',
        'tick',
        'packet',
        'stepMs',
        'level',
        'text',
      ];
      const types = ['frame', 'init', 'query', 'reload', 'shutdown', 'ready', 'answer', 'error', 'log', 'reloaded', 'stats', 'load'];
      for (let i = Math.floor(r() * 6); i > 0; i--) o[keys[Math.floor(r() * keys.length)] as string] = garbage(r, depth + 1);
      if (r() < 0.7) o.type = types[Math.floor(r() * types.length)];
      return o;
    }
  }
}

test('random garbage never gets through a validator, and never makes one throw anything else', () => {
  const checks: ((v: unknown, path: string) => unknown)[] = [toWorker, fromWorker, toRuntime, fromRuntime];
  const r = rng(20261220);
  let accepted = 0;
  for (let i = 0; i < 40_000; i++) {
    const v = garbage(r);
    for (const c of checks) {
      let result: ReturnType<typeof tryParse>;
      try {
        result = tryParse(c, v);
      } catch (e) {
        assert.fail(`a validator threw instead of returning an error: ${String(e)} for ${JSON.stringify(v)?.slice(0, 200)}`);
      }
      if (result.ok) accepted++;
    }
  }
  // Only the shapes that need nothing but `type` can be hit by chance (shutdown, restart, step, dump).
  assert.ok(accepted < 40_000 * 4 * 0.2, `${accepted} garbage values were accepted`);
});

test('mutating one field of a valid message makes it invalid or leaves it valid, never crashes', () => {
  const r = rng(7);
  for (let i = 0; i < 5000; i++) {
    const base = structuredClone(goodToWorker.filter((m) => m.type !== 'init')[Math.floor(r() * 5)]) as Record<string, unknown>;
    const keys = Object.keys(base);
    const key = keys[Math.floor(r() * keys.length)] as string;
    base[key] = garbage(r, 2);
    const result = tryParse(toWorker, base);
    if (result.ok) {
      // Whatever was accepted must satisfy the shape that the type promises.
      const m = result.value;
      if (m.type === 'frame') {
        assert.ok(Number.isInteger(m.seq) && m.seq >= 1);
        assert.ok(m.inputs.length <= LIMITS.stepsPerFrame * INPUT_NUMBERS && m.inputs.every(Number.isInteger));
        assert.ok(m.alpha === undefined || (m.alpha >= 0 && m.alpha <= 1));
      }
    } else {
      assert.ok(result.error.length > 0);
    }
  }
});

test('combinators: nested errors carry their path, and a shape ignores nothing', () => {
  const nested = shape({ a: list(shape({ b: int(0, 3) }), 2), c: text(3) });
  assert.throws(
    () => nested({ a: [{ b: 1 }, { b: 9 }], c: 'x' }, ''),
    (e: unknown) => e instanceof ProtocolError && /\/a\/1\/b: must be between 0 and 3/.test(e.message),
  );
  assert.throws(() => nested({ a: [], c: 'long' }, ''), /\/c: must be at most 3 characters/);
  assert.throws(() => nested({ a: [], c: 'x', d: 1 }, ''), /\/d: is not an allowed property/);
  const u = union({ one: shape({ type: text(3) }) });
  assert.throws(() => u({ type: 'two' }, ''), /must be one of one/);
});

test('an array with holes is not a list of checked items', () => {
  const sparse = new Array(5);
  assert.throws(() => list(int(0, 9), 10)(sparse, ''), /\/0: must be an integer/);
  const gap: number[] = [];
  gap[0] = 1;
  gap[2] = 3; // index 1 is a hole
  assert.throws(() => list(int(0, 9), 10)(gap, ''), /\/1: must be an integer/);
  assert.throws(() => toWorker({ type: 'frame', seq: 1, inputs: new Array(10) }, ''), /inputs\/0: must be an integer/);
  assert.deepEqual(list(int(0, 9), 10)([1, 2], ''), [1, 2]);
});

test('the rate limit counts events in a sliding second', () => {
  let t = 0;
  const limit = new RateLimit(3, () => t);
  assert.deepEqual([limit.allow(), limit.allow(), limit.allow(), limit.allow()], [true, true, true, false]);
  t = 999;
  assert.equal(limit.allow(), false, 'still within a second of the first events');
  t = 1001;
  assert.equal(limit.allow(), true, 'the first events have left the window');
});

test('protocol/runtime-messages.md describes every message type and field, and nothing else', () => {
  const doc = readFileSync(new URL('../../protocol/runtime-messages.md', import.meta.url), 'utf8');
  // Sections start with "### `set.type`" and run to the next heading.
  const sections = new Map<string, string>();
  for (const part of doc.split(/\n(?=#{2,3} )/)) {
    const heading = /^### `(\w+\.\w+)`/.exec(part);
    if (heading) sections.set(heading[1] as string, part);
  }
  const sets = { toWorker, fromWorker, toRuntime, fromRuntime };
  const expected = new Set<string>();
  for (const [setName, set] of Object.entries(sets)) {
    for (const [type, variant] of Object.entries(set.variants as Record<string, { fields: readonly string[] }>)) {
      const key = `${setName}.${type}`;
      expected.add(key);
      const section = sections.get(key);
      assert.ok(section, `the document has no section for ${key}`);
      for (const field of variant.fields) assert.ok(section.includes(`| \`${field}\` |`), `${key}: the document does not describe the field "${field}"`);
      const described = [...section.matchAll(/^\| `(\w+)` \|/gm)].map((m) => m[1] as string);
      for (const name of described) assert.ok(variant.fields.includes(name), `${key}: the document describes "${name}", which the validator does not accept`);
    }
  }
  for (const key of sections.keys()) assert.ok(expected.has(key), `the document describes ${key}, which does not exist`);
});
