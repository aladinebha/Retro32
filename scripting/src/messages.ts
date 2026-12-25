/**
 * Messages between the parts of the runtime, and the code that checks them.
 *
 * Three boundaries carry messages, and each receiver treats the sender as
 * untrusted:
 *
 *   shell page (editor, play page)       origin A
 *     <-> runtime page (renderer, input, loop)   origin B, in a sandboxed iframe
 *           <-> script Worker (core and scripts)  origin B, own CSP
 *
 * Every message is a plain object whose shape is checked here before any
 * field is used: exact type, allowed keys only, numbers in range, strings and
 * arrays bounded, buffers capped. A message that fails a check is dropped and
 * counted; a Worker or page that keeps sending them is stopped. The checks
 * are written as small combinators so the shapes stay readable and the same
 * code serves the tests that throw random garbage at them.
 */
import { MAX_HEARD_NUMBERS } from '@retro32/runtime/sound-list';
import type { Diagnostic } from './errors.ts';
import { COMPONENT_NAMES } from './inspect.ts';
import { LIMITS } from './limits.ts';

export class ProtocolError extends Error {
  override name = 'ProtocolError';
}

type Check<T> = (v: unknown, path: string) => T;

function fail(path: string, message: string): never {
  throw new ProtocolError(`${path || 'message'}: ${message}`);
}

const isPlain = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

export const text =
  (max = LIMITS.textChars): Check<string> =>
  (v, path) => {
    if (typeof v !== 'string') return fail(path, `must be a string, found ${typeof v}`);
    if (v.length > max) return fail(path, `must be at most ${max} characters`);
    return v;
  };

/** At most `max` bytes. */
export const bytes =
  (max: number): Check<Uint8Array> =>
  (v, path) => {
    if (!(v instanceof Uint8Array)) return fail(path, 'must be bytes');
    if (v.length > max) return fail(path, `must be at most ${max} bytes`);
    return v;
  };

/** A string of at most `max` characters that matches `re` (which must not have the `g` or `y` flag, so that testing is stateless). */
export const pattern =
  (re: RegExp, max: number, what: string): Check<string> =>
  (v, path) => {
    const s = text(max)(v, path);
    return re.test(s) ? s : fail(path, `must be ${what}`);
  };

export const int =
  (min: number, max: number): Check<number> =>
  (v, path) => {
    if (typeof v !== 'number' || !Number.isInteger(v)) return fail(path, 'must be an integer');
    if (v < min || v > max) return fail(path, `must be between ${min} and ${max}`);
    return v;
  };

export const float =
  (min: number, max: number): Check<number> =>
  (v, path) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return fail(path, 'must be a finite number');
    if (v < min || v > max) return fail(path, `must be between ${min} and ${max}`);
    return v;
  };

export const bool: Check<boolean> = (v, path) => (typeof v === 'boolean' ? v : fail(path, 'must be true or false'));

export const literal =
  <const T extends string>(...allowed: T[]): Check<T> =>
  (v, path) =>
    typeof v === 'string' && (allowed as string[]).includes(v) ? (v as T) : fail(path, `must be one of ${allowed.join(', ')}`);

export const list =
  <T>(item: Check<T>, max: number): Check<T[]> =>
  (v, path) => {
    if (!Array.isArray(v)) return fail(path, 'must be an array');
    if (v.length > max) return fail(path, `must have at most ${max} items`);
    // An index loop, not `map`: `map` skips the holes of a sparse array, and a hole is an item nobody checked.
    const out: T[] = [];
    for (let i = 0; i < v.length; i++) out.push(item(v[i], `${path}/${i}`));
    return out;
  };

export const buffer =
  (max: number): Check<ArrayBuffer> =>
  (v, path) => {
    if (!(v instanceof ArrayBuffer)) return fail(path, 'must be an ArrayBuffer');
    if (v.byteLength > max) return fail(path, `must be at most ${max} bytes`);
    return v;
  };

export const optional =
  <T>(c: Check<T>): Check<T | undefined> =>
  (v, path) =>
    v === undefined ? undefined : c(v, path);

export const nullable =
  <T>(c: Check<T>): Check<T | null> =>
  (v, path) =>
    v === null ? null : c(v, path);

type Optionalize<T> = { [K in keyof T as undefined extends T[K] ? never : K]: T[K] } & { [K in keyof T as undefined extends T[K] ? K : never]?: T[K] };
type Shaped<S extends Record<string, Check<unknown>>> = Optionalize<{ [K in keyof S]: ReturnType<S[K]> }>;

/** An object with exactly these keys (those whose check accepts `undefined` may be absent). `fields` lists them, for the tests that keep the protocol document in step. */
export function shape<S extends Record<string, Check<unknown>>>(s: S): Check<Shaped<S>> & { readonly fields: readonly string[] } {
  const keys = Object.keys(s);
  const check: Check<Shaped<S>> = (v, path) => {
    if (!isPlain(v)) return fail(path, 'must be an object');
    for (const k of Object.keys(v)) if (!keys.includes(k)) return fail(`${path}/${k}`, 'is not an allowed property');
    const out: Record<string, unknown> = {};
    for (const k of keys) {
      const c = s[k] as Check<unknown>;
      const value = Object.hasOwn(v, k) ? v[k] : undefined;
      const checked = c(value, `${path}/${k}`);
      if (checked !== undefined) out[k] = checked;
    }
    return out as Shaped<S>;
  };
  return Object.assign(check, { fields: keys });
}

/** Chooses the shape by the message's `type`. `variants` lists the shapes, for the tests that keep the protocol document in step. */
export function union<T extends Record<string, Check<{ type: string }>>>(variants: T): Check<ReturnType<T[keyof T]>> & { readonly variants: T } {
  const check: Check<ReturnType<T[keyof T]>> = (v, path) => {
    if (!isPlain(v)) return fail(path, 'must be an object');
    const type = Object.hasOwn(v, 'type') ? v.type : undefined;
    if (typeof type !== 'string' || !Object.hasOwn(variants, type)) return fail(`${path}/type`, `must be one of ${Object.keys(variants).join(', ')}`);
    return (variants[type] as Check<ReturnType<T[keyof T]>>)(v, path);
  };
  return Object.assign(check, { variants });
}

// -- Shared pieces ---------------------------------------------------------------

const nameText = text(128);

export const diagnostic: Check<Diagnostic> = shape({
  kind: literal('script', 'api', 'limit', 'load', 'timeout', 'worker'),
  message: text(2000),
  script: optional(nameText),
  file: optional(text(256)),
  line: optional(int(0, 10_000_000)),
  column: optional(int(0, 10_000_000)),
  callback: optional(nameText),
  entity: optional(int(0, 0xffff_ffff)),
  stack: optional(text(4000)),
}) as Check<Diagnostic>;

export const logEntry = shape({
  level: literal('info', 'warn', 'error'),
  text: text(LIMITS.logLineChars + 8),
  /** The step (`time.tick`) in which the line was written. */
  tick: optional(int(0, 0xffff_ffff)),
});
export type LogEntry = ReturnType<typeof logEntry>;

export const scriptBundle = shape({
  id: text(64),
  /** Where the Worker imports the compiled script from; always a path on the runtime origin. */
  url: text(300),
  /** Source map JSON text, if any. */
  map: optional(text(2 * 1024 * 1024)),
});
export type ScriptBundle = ReturnType<typeof scriptBundle>;

/** What a game kept when it ended last, as the text that its core wrote. */
const recordText = text(LIMITS.recordChars);

/** What the core says to such a text (`RecordInfo` of the runtime, with long texts cut short). */
export const recordInfo = shape({
  /** The saved game that can be gone on with: its scene, the thing at which the player comes in, and how long it was played, in steps. */
  saved: nullable(shape({ scene: text(128), point: text(128), steps: int(0, Number.MAX_SAFE_INTEGER) })),
  /** Why the saved game cannot be used. */
  problem: nullable(shape({ id: literal('damaged', 'newer', 'foreign', 'gone'), message: text(500) })),
  /** What was in it and is not in the game any more. */
  notes: list(text(300), 20),
});
export type RecordNews = ReturnType<typeof recordInfo>;

/** How a game begins: from the start, where it was saved, or not before it is told to (`begin`). */
export const beginning = literal('new', 'saved', 'wait');
export type Beginning = ReturnType<typeof beginning>;

const componentName = literal(...COMPONENT_NAMES);

/** What a host may ask of a running game (see `inspect.ts`). */
export const inspectQuery = shape({
  entities: optional(bool),
  ids: optional(list(int(1, 0xffff_ffff), 64)),
  name: optional(text(128)),
  tag: optional(text(128)),
  has: optional(componentName),
  fields: optional(list(componentName, COMPONENT_NAMES.length)),
  after: optional(int(0, 0xffff_ffff)),
  limit: optional(int(1, 500)),
  vars: optional(bool),
  status: optional(bool),
  sounds: optional(bool),
  events: optional(shape({ since: int(0, 0xffff_ffff), limit: optional(int(1, 200)) })),
});

// -- Page -> Worker -------------------------------------------------------------------

/** How many numbers one step's input is in a `frame` message. */
export const INPUT_NUMBERS = 8;

export const toWorker = union({
  init: shape({
    type: literal('init'),
    wasm: buffer(16 * 1024 * 1024),
    project: text(LIMITS.editProjectChars),
    scripts: list(scriptBundle, LIMITS.scripts),
    limits: optional(shape({ watchdogMs: optional(int(1, 600_000)), stepBudgetMs: optional(int(1, 600_000)), callsPerStep: optional(int(1, 10_000_000)) })),
    /** What the game kept when it ended last. */
    record: optional(recordText),
    /** Without it, the game begins from the start. */
    begin: optional(beginning),
  }),
  /** Begins a game that waits: where it was saved with `goOn`, and else from the start. */
  begin: shape({ type: literal('begin'), seq: int(1, 0x7fff_ffff), goOn: bool }),
  frame: shape({
    type: literal('frame'),
    seq: int(1, 0x7fff_ffff),
    /** Eight numbers per step (`inputNumbers` of the runtime): buttons, move x and y, look x and y, pointer x and y, and the state of the pointer. */
    inputs: list(int(-0x8000_0000, 0xffff_ffff), LIMITS.stepsPerFrame * INPUT_NUMBERS),
    /** The interpolation factor for the packet, or absent when no packet is wanted. */
    alpha: optional(float(0, 1)),
  }),
  query: shape({ type: literal('query'), seq: int(1, 0x7fff_ffff), what: literal('hash', 'worldHash', 'status') }),
  inspect: shape({ type: literal('inspect'), seq: int(1, 0x7fff_ffff), query: inspectQuery }),
  reload: shape({ type: literal('reload'), seq: int(1, 0x7fff_ffff), scripts: list(scriptBundle, LIMITS.scripts) }),
  shutdown: shape({ type: literal('shutdown') }),
});
export type ToWorker = ReturnType<typeof toWorker>;

// -- Worker -> page ---------------------------------------------------------------------

export const fromWorker = union({
  ready: shape({
    type: literal('ready'),
    stepHz: int(1, 1000),
    maxSteps: int(1, 100),
    abi: int(0, 1000),
    packetVersion: text(16),
    scripts: int(0, LIMITS.scripts),
    warnings: list(text(500), 50),
    /** What can be done with the `record` that came with `init`. */
    record: optional(recordInfo),
  }),
  /** The game has begun; `goesOn` says whether where it was saved. */
  begun: shape({ type: literal('begun'), seq: int(1, 0x7fff_ffff), goesOn: bool }),
  frame: shape({
    type: literal('frame'),
    seq: int(1, 0x7fff_ffff),
    tick: int(0, 0xffff_ffff),
    stepMs: float(0, 1e9),
    packetMs: float(0, 1e9),
    packet: optional(buffer(LIMITS.packetBytes)),
    /** What is heard now, when that has changed: the numbers that `readHeard` of the runtime reads. */
    heard: optional(list(float(-1e9, 1e9), MAX_HEARD_NUMBERS)),
    /** What is to be kept when the game ends, when that has changed: whoever shows the game stores it, and hands it in the next time. */
    record: optional(recordText),
    logs: list(logEntry, LIMITS.logLinesPerFrame),
    droppedLogs: int(0, 0x7fff_ffff),
  }),
  answer: shape({ type: literal('answer'), seq: int(1, 0x7fff_ffff), value: text() }),
  reloaded: shape({ type: literal('reloaded'), seq: int(1, 0x7fff_ffff), scripts: int(0, LIMITS.scripts) }),
  error: shape({ type: literal('error'), seq: int(0, 0x7fff_ffff), diagnostic }),
  log: shape({ type: literal('log'), logs: list(logEntry, LIMITS.logLinesPerFrame), droppedLogs: int(0, 0x7fff_ffff) }),
});
export type FromWorker = ReturnType<typeof fromWorker>;

// -- Shell <-> runtime page ----------------------------------------------------------------

/** Frame statistics the runtime page reports to the shell a few times a second. */
export const runtimeStats = shape({
  tick: int(0, 0xffff_ffff),
  hash: text(16),
  paused: bool,
  /** True once the scripts were hot-reloaded: the run can no longer be replayed from its inputs. */
  tainted: bool,
  fps: float(0, 100_000),
  droppedMs: float(0, 1e12),
  steps: int(0, 1000),
  packetBytes: int(0, 0x7fff_ffff),
  stepMs: float(0, 1e9),
  packetMs: float(0, 1e9),
  renderMs: float(0, 1e9),
  passes: int(0, 1e6),
  sprites: int(0, 1e9),
  draws3d: int(0, 1e9),
  speed: float(0, 100),
  canvas: text(32),
  status: text(LIMITS.statusChars),
});

/** A game id as the runtime page accepts it: one path segment under `/game/`. */
export const GAME_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** The id of a game the editor hands over to be played: `edit-` and a name, 64 characters at most. The runtime page keeps one such game at a time. */
export const EDIT_GAME_ID_PATTERN = /^edit-[a-z0-9][a-z0-9-]{0,58}$/;
/** A script's asset id: it becomes a file name (`<id>.js`) and a path segment. */
export const ASSET_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** A picture file of a project, as an asset names it: a path of lower-case names under `assets/`. */
export const PICTURE_SOURCE_PATTERN = /^assets\/[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*){0,5}\.png$/;

/** A sound file of a project: like a picture, with another ending. */
export const SOUND_SOURCE_PATTERN = /^assets\/[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*){0,5}\.(wav|mp3|ogg)$/;

/** A picture of a game the editor hands over: the bytes of its PNG file. */
export const editPicture = shape({
  source: pattern(PICTURE_SOURCE_PATTERN, 128, 'a PNG file under assets/'),
  data: bytes(LIMITS.editPictureBytes),
});

/** A sound file of a game the editor hands over, as it is in the project. */
export const editSound = shape({
  source: pattern(SOUND_SOURCE_PATTERN, 128, 'a WAV, MP3 or OGG file under assets/'),
  data: bytes(LIMITS.editSoundBytes),
});

/** A script of a game the editor hands over: compiled in the editor's page, so the code comes with its source map. */
export const editScript = shape({
  id: pattern(ASSET_ID_PATTERN, 64, 'a plain name: letters, digits, "-" and "_"'),
  code: text(LIMITS.scriptBytes),
  map: optional(text(LIMITS.editMapChars)),
});
export type EditScript = ReturnType<typeof editScript>;

export const toRuntime = union({
  /** Loads a game and plays it: from the start, or with `goOn` where `record` was saved. */
  load: shape({ type: literal('load'), game: text(64), record: optional(recordText), goOn: optional(bool) }),
  /**
   * Hands over a game that is not on the server (the editor's project, with its scripts compiled in the page), to be
   * played with `load`. The runtime page keeps it in a cache of its own origin, which only its service worker reads.
   */
  putGame: shape({
    type: literal('putGame'),
    game: pattern(EDIT_GAME_ID_PATTERN, 64, 'edit- and a name of lower-case letters, digits and "-"'),
    project: text(LIMITS.editProjectChars),
    scripts: list(editScript, LIMITS.scripts),
    pictures: optional(list(editPicture, LIMITS.editPictures)),
    sounds: optional(list(editSound, LIMITS.editSounds)),
  }),
  pause: shape({ type: literal('pause'), paused: bool }),
  step: shape({ type: literal('step') }),
  speed: shape({ type: literal('speed'), value: float(0.1, 8) }),
  /** How loud the game is for the person who plays, 0 for silent. It is kept for the games that are loaded later. */
  volume: shape({ type: literal('volume'), value: float(0, 1) }),
  restart: shape({ type: literal('restart') }),
  hotReload: shape({ type: literal('hotReload') }),
  dump: shape({ type: literal('dump') }),
});
export type ToRuntime = ReturnType<typeof toRuntime>;

export const fromRuntime = union({
  /** The page is up and has chosen a renderer backend. */
  ready: shape({ type: literal('ready'), backend: text(64), diagnostics: text(8000) }),
  /** A game is loaded and its Worker answered. */
  loaded: shape({
    type: literal('loaded'),
    game: text(64),
    name: text(200),
    scripts: int(0, LIMITS.scripts),
    controls: text(1000),
    abi: int(0, 1000),
    packetVersion: text(16),
    /** What could be done with the `record` that came with `load`. */
    record: optional(recordInfo),
  }),
  /** What is to be kept when the game ends has changed. The shell stores it, and hands it in with the next `load`. */
  record: shape({ type: literal('record'), game: text(64), record: recordText }),
  /** The answer to `putGame`: the game can be loaded now (`ok`), or `message` says why not. */
  gamePut: shape({ type: literal('gamePut'), game: text(64), ok: bool, message: text(2000) }),
  stats: shape({ type: literal('stats'), stats: runtimeStats }),
  logs: shape({ type: literal('logs'), logs: list(logEntry, LIMITS.logLinesPerFrame), droppedLogs: int(0, 0x7fff_ffff) }),
  /** `terminated`: the Worker was ended, so only a restart helps; otherwise a reload of the scripts may. */
  error: shape({ type: literal('error'), diagnostic, terminated: bool }),
  paused: shape({ type: literal('paused'), paused: bool }),
  dump: shape({ type: literal('dump'), text: text(200_000) }),
  reloaded: shape({ type: literal('reloaded'), scripts: int(0, LIMITS.scripts), ok: bool, message: text(2000) }),
});
export type FromRuntime = ReturnType<typeof fromRuntime>;

/** Parses with a checker and returns `undefined` instead of throwing, for receivers that drop bad messages. */
export function tryParse<T>(check: Check<T>, data: unknown): { ok: true; value: T } | { ok: false; error: string } {
  try {
    return { ok: true, value: check(data, '') };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Counts events per sliding second; used to stop listening to a sender that floods. */
export class RateLimit {
  private stamps: number[] = [];
  private readonly perSecond: number;
  private readonly now: () => number;
  constructor(perSecond: number, now: () => number) {
    this.perSecond = perSecond;
    this.now = now;
  }
  /** Records one event; false when the limit for the last second is exceeded. */
  allow(): boolean {
    const t = this.now();
    while (this.stamps.length > 0 && (this.stamps[0] as number) < t - 1000) this.stamps.shift();
    if (this.stamps.length >= this.perSecond) return false;
    this.stamps.push(t);
    return true;
  }
}
