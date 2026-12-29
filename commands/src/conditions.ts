/**
 * Conditions: statements about a running game that are true or false. They
 * stop a run early (`until`), check it (`runtime.assert`) and make up the
 * checks of a test file. A condition is a JSON object with one subject (what
 * to look at) and, for most subjects, one comparison:
 *
 *   {"var": "score", "gte": 3}                               a game variable
 *   {"node": "the-gate", "is": "done"}                      how far the player is with a chapter, a quest or an ending
 *   {"status": "won", "equals": true}                        a field of the game status
 *   {"entity": {"name": "Hero"}, "component": "Transform2D", "path": "/position/0", "approx": 48, "tolerance": 0.5}
 *   {"entity": {"tag": "boss"}, "exists": false}             an entity is (not) there
 *   {"count": {"tag": "coin"}, "equals": 0}                  how many entities match
 *   {"tick": {"gte": 600}}   or  {"tick": 600}               the tick the game is at
 *   {"hash": "3eaff93b034b61c2"}                             the state hash
 *   {"failed": false}                                        the game has (not) failed
 *   {"event": {"kind": "enter", "a": 2}, "since": 0}         an event happened (at least `atLeast` times, default 1)
 *   {"event": {"kind": "sound", "b": "slash"}}               a sound began
 *
 * Any condition may carry a `message` that is shown when it fails.
 * Comparisons: equals, notEquals, gt, gte, lt, lte, approx (with `tolerance`, default 0.001).
 */
import { PROGRESS_STATES } from '@retro32/protocol/progress';
import { CommandError } from './errors.ts';
import { deepEqual, getAt, isObject, type Json, type JsonObject, PointerError, parsePointer, type RJson } from './json.ts';

export type Compare =
  | { kind: 'equals' | 'notEquals'; value: Json }
  | { kind: 'gt' | 'gte' | 'lt' | 'lte'; value: number }
  | { kind: 'approx'; value: number | number[]; tolerance: number };

interface Select {
  id?: number;
  name?: string;
  tag?: string;
  has?: string;
}

export type Subject =
  | { type: 'status'; field: string; path: string[] }
  | { type: 'var'; name: string; path: string[] }
  | { type: 'entity'; select: Select; component?: string; path: string[]; exists?: boolean }
  | { type: 'count'; select: Select }
  | { type: 'tick' }
  | { type: 'hash'; world: boolean; value: string }
  | { type: 'failed'; value: boolean }
  | { type: 'event'; match: { kind?: string; a?: number; b?: number | string }; since: number; atLeast: number };

export interface Condition {
  raw: JsonObject;
  subject: Subject;
  compare?: Compare;
  message?: string;
}

const COMPARES = ['equals', 'notEquals', 'gt', 'gte', 'lt', 'lte', 'approx'] as const;
const SUBJECTS = ['status', 'var', 'entity', 'count', 'tick', 'hash', 'worldHash', 'failed', 'event'] as const;
const EVENT_KINDS = ['enter', 'exit', 'marker', 'sprite', 'animation', 'dialogue', 'dialogueEnd', 'cinematic', 'cinematicEnd', 'sound'];
const COMPONENTS = [
  'Transform2D',
  'Transform3D',
  'SpriteRenderer',
  'SpriteAnimator',
  'Tilemap2D',
  'Parallax2D',
  'Text2D',
  'DialoguePlayer',
  'Camera2D',
  'Collider2D',
  'CharacterController2D',
  'MeshRenderer',
  'Camera3D',
  'Light',
  'ParticleEmitter',
  'Trail',
  'Body3D',
  'Collider3D',
  'CharacterController3D',
  'AnimationPlayer',
  'Bone',
  'SoundSource',
  'Script',
];

const bad = (where: string, text: string): CommandError => new CommandError('INVALID_PARAMS', `${where}: ${text}`);

function pointerOf(where: string, raw: JsonObject): string[] {
  if (raw.path === undefined) return [];
  if (typeof raw.path !== 'string') throw bad(where, '"path" must be a JSON Pointer such as "/position/0"');
  try {
    return parsePointer(raw.path);
  } catch (e) {
    if (e instanceof PointerError) throw bad(where, e.message);
    throw e;
  }
}

function selectOf(where: string, v: unknown, allow: readonly (keyof Select)[]): Select {
  if (!isObject(v)) throw bad(where, `must be an object such as {"${allow[0]}": …}`);
  const out: Select = {};
  for (const [k, x] of Object.entries(v)) {
    if (!allow.includes(k as keyof Select)) throw bad(where, `"${k}" is not a way to pick entities here (use ${allow.map((a) => `"${a}"`).join(', ')})`);
    if (k === 'id') {
      if (!Number.isInteger(x) || (x as number) < 1) throw bad(where, '"id" must be a positive integer');
      out.id = x as number;
    } else if (typeof x !== 'string' || x.length === 0) throw bad(where, `"${k}" must be a non-empty string`);
    else if (k === 'has' && !COMPONENTS.includes(x)) throw bad(where, `"has" must be one of ${COMPONENTS.join(', ')}`);
    else out[k as 'name' | 'tag' | 'has'] = x;
  }
  if (Object.keys(out).length === 0) throw bad(where, `give at least one of ${allow.map((a) => `"${a}"`).join(', ')}`);
  return out;
}

function compareOf(where: string, src: JsonObject, needed: boolean): Compare | undefined {
  const compares = COMPARES.filter((c) => src[c] !== undefined);
  if (compares.length > 1) throw bad(where, `give one comparison, not ${compares.join(' and ')}`);
  const c = compares[0];
  if (src.tolerance !== undefined && c !== 'approx') throw bad(where, '"tolerance" goes with "approx"');
  if (c === undefined) {
    if (needed) throw bad(where, `add a comparison: one of ${COMPARES.join(', ')}`);
    return undefined;
  }
  const value = src[c] as Json;
  if (c === 'equals' || c === 'notEquals') return { kind: c, value };
  if (c === 'approx') {
    const ok = typeof value === 'number' || (Array.isArray(value) && value.length > 0 && value.every((n) => typeof n === 'number'));
    if (!ok) throw bad(where, '"approx" needs a number or a list of numbers');
    const tolerance = src.tolerance === undefined ? 0.001 : src.tolerance;
    if (typeof tolerance !== 'number' || !(tolerance >= 0)) throw bad(where, '"tolerance" must be a number that is not negative');
    return { kind: 'approx', value: value as number | number[], tolerance };
  }
  if (typeof value !== 'number') throw bad(where, `"${c}" needs a number`);
  return { kind: c, value };
}

/** The status has the state of every chapter, quest and ending as `progress:<id>`. */
function nodeCondition(raw: JsonObject, where: string): Condition {
  for (const k of Object.keys(raw)) if (!['node', 'is', 'message'].includes(k)) throw bad(where, `"${k}" does not belong in a condition about "node"`);
  if (typeof raw.node !== 'string' || raw.node.length === 0) throw bad(where, '"node" is the id of a chapter, a quest or an ending');
  if (!(PROGRESS_STATES as readonly unknown[]).includes(raw.is)) throw bad(where, `"is" must be one of ${PROGRESS_STATES.join(', ')}`);
  if (raw.message !== undefined && (typeof raw.message !== 'string' || raw.message.length > 300))
    throw bad(where, '"message" must be a string of at most 300 characters');
  return {
    raw,
    subject: { type: 'status', field: `progress:${raw.node}`, path: [] },
    compare: { kind: 'equals', value: raw.is as string },
    ...(raw.message === undefined ? {} : { message: raw.message as string }),
  };
}

/** Checks a condition and returns it in a form that can be evaluated. Throws INVALID_PARAMS naming the problem and where. */
export function parseCondition(raw: unknown, where = 'condition'): Condition {
  if (!isObject(raw)) throw bad(where, 'a condition is an object such as {"var": "score", "gte": 3}');
  if (raw.node !== undefined) return nodeCondition(raw, where);
  const subjects = SUBJECTS.filter((s) => raw[s] !== undefined);
  if (subjects.length !== 1)
    throw bad(where, `give exactly one subject out of ${SUBJECTS.join(', ')} (found ${subjects.length === 0 ? 'none' : subjects.join(', ')})`);
  const subject = subjects[0] as (typeof SUBJECTS)[number];
  const compares = COMPARES.filter((c) => raw[c] !== undefined);
  const known = new Set<string>([subject, ...COMPARES, 'tolerance', 'message', 'path', 'component', 'exists', 'since', 'atLeast']);
  for (const k of Object.keys(raw)) if (!known.has(k)) throw bad(where, `"${k}" does not belong in a condition about "${subject}"`);
  if (raw.message !== undefined && (typeof raw.message !== 'string' || raw.message.length > 300))
    throw bad(where, '"message" must be a string of at most 300 characters');

  const compare = (needed: boolean): Compare | undefined => compareOf(where, raw, needed);
  if (raw.tolerance !== undefined && compares[0] !== 'approx') throw bad(where, '"tolerance" goes with "approx"');

  let parsed: Subject;
  let cmp: Compare | undefined;
  switch (subject) {
    case 'status': {
      if (typeof raw.status !== 'string' || raw.status.length === 0)
        throw bad(where, '"status" names a field of the game status, for example {"status": "won", "equals": true}');
      parsed = { type: 'status', field: raw.status, path: pointerOf(where, raw) };
      cmp = compare(true);
      break;
    }
    case 'var': {
      if (typeof raw.var !== 'string' || raw.var.length === 0) throw bad(where, '"var" names a game variable, for example {"var": "score", "gte": 3}');
      parsed = { type: 'var', name: raw.var, path: pointerOf(where, raw) };
      cmp = compare(true);
      break;
    }
    case 'entity': {
      const select = selectOf(`${where}.entity`, raw.entity, ['id', 'name', 'tag']);
      if (raw.exists !== undefined) {
        if (typeof raw.exists !== 'boolean') throw bad(where, '"exists" must be true or false');
        if (raw.component !== undefined || compares.length > 0) throw bad(where, '"exists" stands alone: it says whether the entity is there');
        parsed = { type: 'entity', select, path: [], exists: raw.exists };
        break;
      }
      if (typeof raw.component !== 'string' || !COMPONENTS.includes(raw.component)) throw bad(where, `"component" must be one of ${COMPONENTS.join(', ')}`);
      parsed = { type: 'entity', select, component: raw.component, path: pointerOf(where, raw) };
      cmp = compare(true);
      break;
    }
    case 'count': {
      parsed = { type: 'count', select: selectOf(`${where}.count`, raw.count, ['name', 'tag', 'has']) };
      cmp = compare(true);
      break;
    }
    case 'tick': {
      const t = raw.tick;
      if (typeof t === 'number') {
        if (compares.length > 0) throw bad(where, 'with a number as "tick", add no comparison (it means equals)');
        cmp = { kind: 'equals', value: t };
      } else if (isObject(t)) {
        cmp = compareOf(`${where}.tick`, t, true);
      } else throw bad(where, '"tick" is a number, or an object with one comparison such as {"gte": 600}');
      parsed = { type: 'tick' };
      break;
    }
    case 'hash':
    case 'worldHash': {
      const v = raw[subject];
      if (typeof v !== 'string' || !/^[0-9a-f]{16}$/.test(v)) throw bad(where, `"${subject}" is a state hash: 16 lower-case hexadecimal digits`);
      parsed = { type: 'hash', world: subject === 'worldHash', value: v };
      break;
    }
    case 'failed': {
      if (typeof raw.failed !== 'boolean') throw bad(where, '"failed" is true or false: whether the game has failed');
      parsed = { type: 'failed', value: raw.failed };
      break;
    }
    case 'event': {
      const e = raw.event;
      if (!isObject(e)) throw bad(where, '"event" describes the event, for example {"kind": "enter", "a": 2}');
      const match: { kind?: string; a?: number; b?: number | string } = {};
      for (const [k, v] of Object.entries(e)) {
        if (k === 'kind') {
          if (typeof v !== 'string' || !EVENT_KINDS.includes(v)) throw bad(where, `event "kind" must be one of ${EVENT_KINDS.join(', ')}`);
          match.kind = v;
        } else if (k === 'a') {
          if (!Number.isInteger(v)) throw bad(where, 'event "a" is an entity id');
          match.a = v as number;
        } else if (k === 'b') {
          if (!Number.isInteger(v) && typeof v !== 'string') throw bad(where, 'event "b" is an entity id, the name of an event or a sound');
          match.b = v as number | string;
        } else throw bad(where, `an event has "kind", "a" and "b", not "${k}"`);
      }
      const since = raw.since === undefined ? 0 : raw.since;
      const atLeast = raw.atLeast === undefined ? 1 : raw.atLeast;
      if (!Number.isInteger(since) || (since as number) < 0) throw bad(where, '"since" is a tick, 0 or more');
      if (!Number.isInteger(atLeast) || (atLeast as number) < 1) throw bad(where, '"atLeast" is a whole number, 1 or more');
      if (compares.length > 0) throw bad(where, 'an event condition takes "since" and "atLeast", not a comparison');
      parsed = { type: 'event', match, since: since as number, atLeast: atLeast as number };
      break;
    }
  }
  const out: Condition = { raw, subject: parsed };
  if (cmp) out.compare = cmp;
  if (typeof raw.message === 'string') out.message = raw.message;
  return out;
}

/** Everything evaluating a condition may ask of the running game. */
export interface StateView {
  tick(): number;
  status(): Promise<JsonObject>;
  vars(): Promise<JsonObject>;
  /** Entities matching a selection, with only the named component. */
  entities(select: Select, component?: string): Promise<{ entities: JsonObject[]; total: number }>;
  events(since: number): Promise<JsonObject[]>;
  hash(world: boolean): Promise<string>;
  failed(): boolean;
}

export interface ConditionResult {
  passed: boolean;
  /** What was found (when there is something to show). */
  actual?: Json;
  message: string;
}

const show = (v: unknown): string => {
  const t = JSON.stringify(v) ?? 'undefined';
  return t.length > 120 ? `${t.slice(0, 117)}…` : t;
};

function near(a: RJson | undefined, b: number | number[], tolerance: number): boolean {
  if (Array.isArray(b))
    return Array.isArray(a) && a.length === b.length && b.every((x, i) => typeof a[i] === 'number' && Math.abs((a[i] as number) - x) <= tolerance);
  return typeof a === 'number' && Math.abs(a - b) <= tolerance;
}

export function compareValue(actual: RJson | undefined, c: Compare): boolean {
  switch (c.kind) {
    case 'equals':
      return deepEqual(actual, c.value);
    case 'notEquals':
      return !deepEqual(actual, c.value);
    case 'approx':
      return near(actual, c.value, c.tolerance);
    default: {
      if (typeof actual !== 'number') return false;
      return c.kind === 'gt' ? actual > c.value : c.kind === 'gte' ? actual >= c.value : c.kind === 'lt' ? actual < c.value : actual <= c.value;
    }
  }
}

const compareText = (c: Compare): string =>
  c.kind === 'approx'
    ? `is about ${show(c.value)} (±${c.tolerance})`
    : { equals: 'equals', notEquals: 'does not equal', gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most' }[c.kind] +
      ` ${show((c as { value: Json }).value)}`;

const selectText = (s: Select): string =>
  Object.entries(s)
    .map(([k, v]) => `${k} ${show(v)}`)
    .join(', ');

/** Says what a condition asserts, in words. */
export function describeCondition(c: Condition): string {
  const s = c.subject;
  const cmp = c.compare ? ` ${compareText(c.compare)}` : '';
  switch (s.type) {
    case 'status':
      return `status "${s.field}"${s.path.length ? ` at /${s.path.join('/')}` : ''}${cmp}`;
    case 'var':
      return `variable "${s.name}"${s.path.length ? ` at /${s.path.join('/')}` : ''}${cmp}`;
    case 'entity':
      return s.exists !== undefined
        ? `entity (${selectText(s.select)}) ${s.exists ? 'exists' : 'does not exist'}`
        : `${s.component}${s.path.length ? ` at /${s.path.join('/')}` : ''} of the entity (${selectText(s.select)})${cmp}`;
    case 'count':
      return `the number of entities (${selectText(s.select)})${cmp}`;
    case 'tick':
      return `the tick${cmp}`;
    case 'hash':
      return `the ${s.world ? 'world ' : ''}state hash is ${s.value}`;
    case 'failed':
      return `the game has ${s.value ? '' : 'not '}failed`;
    case 'event':
      return `an event ${show(s.match)} happened${s.atLeast > 1 ? ` at least ${s.atLeast} times` : ''} since tick ${s.since}`;
  }
}

/** Evaluates a condition against the game. Never throws for a condition that is false; a game that cannot be read makes it false with the reason. */
export async function evaluate(c: Condition, view: StateView): Promise<ConditionResult> {
  const what = describeCondition(c);
  const result = (passed: boolean, actual: Json | undefined, detail: string): ConditionResult => ({
    passed,
    ...(actual !== undefined ? { actual } : {}),
    message: passed ? what : `${c.message ? `${c.message}: ` : ''}${what}, but ${detail}`,
  });
  const s = c.subject;
  try {
    switch (s.type) {
      case 'tick': {
        const t = view.tick();
        return result(compareValue(t, c.compare as Compare), t, `the game is at tick ${t}`);
      }
      case 'failed': {
        const f = view.failed();
        return result(f === s.value, f, f ? 'the game has failed' : 'the game has not failed');
      }
      case 'hash': {
        const h = await view.hash(s.world);
        return result(h === s.value, h, `it is ${h}`);
      }
      case 'status':
      case 'var': {
        const bag = s.type === 'status' ? await view.status() : await view.vars();
        const key = s.type === 'status' ? s.field : s.name;
        const found = Object.hasOwn(bag, key) ? getAt(bag[key] as RJson, s.path) : undefined;
        if (found === undefined)
          return result(
            false,
            undefined,
            `there is no ${s.type === 'status' ? 'status field' : 'variable'} "${key}"${s.path.length ? ` with a value at /${s.path.join('/')}` : ''} (it has: ${Object.keys(bag).slice(0, 20).join(', ') || 'nothing'})`,
          );
        return result(compareValue(found, c.compare as Compare), found as Json, `it is ${show(found)}`);
      }
      case 'count': {
        const r = await view.entities(s.select);
        return result(compareValue(r.total, c.compare as Compare), r.total, `${r.total} match`);
      }
      case 'entity': {
        const r = await view.entities(s.select, s.component);
        if (s.exists !== undefined) return result(r.total > 0 === s.exists, r.total > 0, r.total > 0 ? `${r.total} found` : 'none was found');
        if (r.total === 0) return result(false, undefined, 'no such entity was found');
        if (r.total > 1)
          return result(false, undefined, `${r.total} entities match; pick one by "id" (entity.list shows ids; runtime.state shows the live ones)`);
        const comps = (r.entities[0] as { components?: JsonObject }).components ?? {};
        const comp = s.component as string;
        if (!Object.hasOwn(comps, comp)) return result(false, undefined, `the entity has no ${comp}`);
        const found = getAt(comps[comp] as RJson, s.path);
        if (found === undefined) return result(false, undefined, `${comp} has no value at /${s.path.join('/')}`);
        return result(compareValue(found, c.compare as Compare), found as Json, `it is ${show(found)}`);
      }
      case 'event': {
        const events = await view.events(s.since);
        const n = events.filter(
          (e) =>
            (s.match.kind === undefined || e.kind === s.match.kind) &&
            (s.match.a === undefined || e.a === s.match.a) &&
            (s.match.b === undefined || e.b === s.match.b),
        ).length;
        return result(n >= s.atLeast, n, `${n} happened`);
      }
    }
  } catch (e) {
    if (e instanceof CommandError) return { passed: false, message: `${what}, but the game could not be read: ${e.message}` };
    throw e;
  }
}
