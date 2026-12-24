/**
 * JSON values, pointers and the checks every value from outside goes through.
 * Nothing here knows about projects or commands.
 */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };
/** The same values as a read-only view: what a command handler gets of the project, so it cannot change it except through the operations of a transaction. */
export type RJson = null | boolean | number | string | readonly RJson[] | { readonly [key: string]: RJson };
export type RObject = { readonly [key: string]: RJson };

/** Keys that could reach an object's prototype or constructor if a value were copied key by key; never accepted from outside. */
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const isObject = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);
export const isRObject = (v: unknown): v is RObject => typeof v === 'object' && v !== null && !Array.isArray(v);

export class PointerError extends Error {
  override name = 'PointerError';
}

/** Splits a JSON Pointer (RFC 6901) into its segments. `''` is the root. */
export function parsePointer(pointer: string): string[] {
  if (pointer === '') return [];
  if (!pointer.startsWith('/')) throw new PointerError(`"${pointer}" is not a JSON pointer (it must be empty or start with "/")`);
  const segments = pointer
    .slice(1)
    .split('/')
    .map((s) => {
      if (/~(?![01])/.test(s)) throw new PointerError(`"${pointer}" has an invalid escape ("~" must be "~0" or "~1")`);
      return s.replaceAll('~1', '/').replaceAll('~0', '~');
    });
  if (segments.length > 32) throw new PointerError('a pointer may have at most 32 segments');
  for (const s of segments) if (FORBIDDEN_KEYS.has(s)) throw new PointerError(`"${s}" is not allowed in a pointer`);
  return segments;
}

export function formatPointer(segments: readonly string[]): string {
  return segments.map((s) => `/${s.replaceAll('~', '~0').replaceAll('/', '~1')}`).join('');
}

const ARRAY_INDEX = /^(0|[1-9][0-9]{0,9})$/;

/** The value at a pointer, or `undefined`. Only own properties and valid array indexes count. */
export function getAt(root: RJson, segments: readonly string[]): RJson | undefined {
  let cur: RJson | undefined = root;
  for (const s of segments) {
    if (Array.isArray(cur)) {
      if (!ARRAY_INDEX.test(s)) return undefined;
      cur = (cur as readonly RJson[])[Number(s)];
    } else if (isRObject(cur)) {
      if (!Object.hasOwn(cur, s)) return undefined;
      cur = cur[s];
    } else return undefined;
    if (cur === undefined) return undefined;
  }
  return cur;
}

export function arrayIndex(segment: string, length: number, allowEnd: boolean): number {
  if (segment === '-' && allowEnd) return length;
  if (!ARRAY_INDEX.test(segment)) throw new PointerError(`"${segment}" is not an array index`);
  const i = Number(segment);
  if (i > length || (i === length && !allowEnd)) throw new PointerError(`index ${i} is outside the array of ${length} items`);
  return i;
}

export function clone<T extends RJson>(v: T): T {
  return structuredClone(v);
}

/** What `deepFreeze` was given, and is therefore frozen all the way down. */
const settledValues = new WeakSet<object>();

function freeze(v: RJson): void {
  if (v === null || typeof v !== 'object' || Object.isFrozen(v)) return;
  Object.freeze(v);
  for (const child of Object.values(v)) freeze(child as RJson);
}

/** Freezes a value and everything inside it, so a committed project cannot be changed by accident. A part that is frozen already has to be so all the way down. */
export function deepFreeze<T extends RJson>(v: T): T {
  freeze(v);
  if (v !== null && typeof v === 'object') settledValues.add(v);
  return v;
}

/** A value that nobody can change any more: the same one when `deepFreeze` has seen it, and a frozen copy of any other. */
export const settled = <T extends RJson>(v: T): T => (v !== null && typeof v === 'object' && settledValues.has(v) ? v : deepFreeze(clone(v)));

export function deepEqual(a: RJson | undefined, b: RJson | undefined): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || a === undefined || b === undefined || typeof a !== 'object') return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  if (Array.isArray(b)) return false;
  const oa = a as RObject;
  const ob = b as RObject;
  const ka = Object.keys(oa);
  const kb = Object.keys(ob);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(ob, k) && deepEqual(oa[k], ob[k]));
}

/** JSON text with object keys in sorted order: the same value always gives the same text. */
export function canonicalJson(v: RJson): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${(v as readonly RJson[]).map(canonicalJson).join(',')}]`;
  return `{${Object.keys(v)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson((v as RObject)[k] as RJson)}`)
    .join(',')}}`;
}

export interface ScanLimits {
  depth: number;
  nodes: number;
  stringChars: number;
}

export const DEFAULT_SCAN: ScanLimits = { depth: 32, nodes: 200_000, stringChars: 1_048_576 };

/**
 * Checks that a value from outside is plain JSON that is safe to copy: no `undefined`, no non-finite numbers, no
 * class instances, no keys that name a prototype, and bounded depth, size and string length. Returns a message
 * naming the first problem, or `undefined`.
 */
export function scanJson(v: unknown, limits: ScanLimits = DEFAULT_SCAN): string | undefined {
  let nodes = 0;
  const walk = (x: unknown, depth: number, path: string): string | undefined => {
    if (++nodes > limits.nodes) return `the value has more than ${limits.nodes} parts`;
    if (depth > limits.depth) return `${path || 'the value'} is nested more than ${limits.depth} levels deep`;
    if (x === null || typeof x === 'boolean') return undefined;
    if (typeof x === 'number') return Number.isFinite(x) ? undefined : `${path || 'the value'} is not a finite number`;
    if (typeof x === 'string')
      return x.length > limits.stringChars ? `${path || 'the value'} is a string of more than ${limits.stringChars} characters` : undefined;
    if (Array.isArray(x)) {
      for (let i = 0; i < x.length; i++) {
        if (!(i in x)) return `${path}/${i} is missing`;
        const r = walk(x[i], depth + 1, `${path}/${i}`);
        if (r) return r;
      }
      return undefined;
    }
    if (typeof x === 'object') {
      const proto = Object.getPrototypeOf(x);
      if (proto !== Object.prototype && proto !== null) return `${path || 'the value'} is not a plain object`;
      for (const k of Object.keys(x)) {
        if (FORBIDDEN_KEYS.has(k)) return `${path}/${k} uses a key that is not allowed ("${k}")`;
        const r = walk((x as Record<string, unknown>)[k], depth + 1, `${path}/${k.replaceAll('/', '~1')}`);
        if (r) return r;
      }
      return undefined;
    }
    return `${path || 'the value'} is a ${typeof x}, which JSON cannot hold`;
  };
  return walk(v, 0, '');
}
