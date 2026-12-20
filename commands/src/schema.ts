/**
 * A small JSON Schema validator for the command definitions: the subset of
 * draft 2020-12 the definitions use, written without `eval` or `new Function`
 * so it runs wherever the command layer does (Node, a browser page with a
 * strict Content Security Policy). The tests run it against Ajv over a corpus
 * and over generated values: the two must agree on every verdict.
 *
 * Supported keywords: type, enum, const, properties, required,
 * additionalProperties, minProperties, maxProperties, items, prefixItems,
 * minItems, maxItems, uniqueItems, minimum, maximum, exclusiveMinimum,
 * exclusiveMaximum, minLength, maxLength, pattern, allOf, anyOf, oneOf, not, if/then/else.
 * `title`, `description`, `default`, `examples`, `format` and `deprecated` are notes
 * and change nothing. `assertSupported` refuses any other keyword, so a
 * constraint is never silently ignored.
 */
import { deepEqual, isObject, type Json } from './json.ts';

export type Schema = { [keyword: string]: Json };

export interface Issue {
  /** JSON Pointer to the value that broke a rule. */
  path: string;
  message: string;
}

const NOTES = new Set(['$schema', '$id', 'title', 'description', 'default', 'examples', 'format', 'deprecated']);
const KEYWORDS = new Set([
  'type',
  'enum',
  'const',
  'properties',
  'required',
  'additionalProperties',
  'minProperties',
  'maxProperties',
  'items',
  'prefixItems',
  'minItems',
  'maxItems',
  'uniqueItems',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'minLength',
  'maxLength',
  'pattern',
  'allOf',
  'anyOf',
  'oneOf',
  'not',
  'if',
  'then',
  'else',
]);
const TYPES = new Set(['null', 'boolean', 'object', 'array', 'number', 'integer', 'string']);

/** Throws if a schema uses a keyword or type this validator does not implement, or is malformed. Returns the schema. */
export function assertSupported(schema: Json, path = ''): Schema {
  if (typeof schema === 'boolean') return schema as unknown as Schema;
  if (!isObject(schema)) throw new Error(`${path || 'schema'}: a schema is an object`);
  for (const [k, v] of Object.entries(schema)) {
    if (NOTES.has(k)) continue;
    if (!KEYWORDS.has(k)) throw new Error(`${path}/${k}: the keyword "${k}" is not supported`);
    const sub = (s: Json, p: string): void => void assertSupported(s, p);
    switch (k) {
      case 'type':
        for (const t of Array.isArray(v) ? v : [v])
          if (typeof t !== 'string' || !TYPES.has(t)) throw new Error(`${path}/type: unknown type ${JSON.stringify(t)}`);
        break;
      case 'properties':
        if (!isObject(v)) throw new Error(`${path}/properties: must be an object`);
        for (const [pk, ps] of Object.entries(v)) sub(ps, `${path}/properties/${pk}`);
        break;
      case 'additionalProperties':
      case 'items':
      case 'not':
      case 'if':
      case 'then':
      case 'else':
        sub(v, `${path}/${k}`);
        break;
      case 'prefixItems':
      case 'allOf':
      case 'anyOf':
      case 'oneOf':
        if (!Array.isArray(v) || v.length === 0) throw new Error(`${path}/${k}: must be a non-empty array of schemas`);
        for (const [i, s] of v.entries()) sub(s, `${path}/${k}/${i}`);
        break;
      case 'required':
        if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw new Error(`${path}/required: must be an array of names`);
        break;
      case 'pattern':
        if (typeof v !== 'string') throw new Error(`${path}/pattern: must be a string`);
        new RegExp(v, 'u');
        break;
      default:
        break;
    }
  }
  return schema;
}

const MAX_ISSUES = 20;

/** The rules a value breaks, as `{path, message}` pairs (at most 20); empty when the value is valid. */
export function validate(schema: Schema, value: unknown): Issue[] {
  const issues: Issue[] = [];
  check(schema, value, '', issues);
  return issues;
}

const typeOf = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

function isType(t: string, v: unknown): boolean {
  switch (t) {
    case 'null':
      return v === null;
    case 'boolean':
      return typeof v === 'boolean';
    case 'string':
      return typeof v === 'string';
    case 'number':
      return typeof v === 'number' && Number.isFinite(v);
    case 'integer':
      return typeof v === 'number' && Number.isInteger(v);
    case 'array':
      return Array.isArray(v);
    case 'object':
      return isObject(v);
    default:
      return false;
  }
}

const regexCache = new Map<string, RegExp>();
function regex(pattern: string): RegExp {
  let r = regexCache.get(pattern);
  if (!r) {
    r = new RegExp(pattern, 'u');
    regexCache.set(pattern, r);
  }
  return r;
}

const codePoints = (s: string): number => {
  let n = 0;
  for (const _ of s) n++;
  return n;
};

function ok(schema: Schema | boolean, value: unknown): boolean {
  const scratch: Issue[] = [];
  check(schema, value, '', scratch, true);
  return scratch.length === 0;
}

function check(schemaIn: Schema | boolean, value: unknown, path: string, issues: Issue[], quiet = false): void {
  if (issues.length >= MAX_ISSUES) return;
  const add = (message: string): void => {
    if (issues.length < MAX_ISSUES) issues.push({ path, message });
  };
  if (schemaIn === true) return;
  if (schemaIn === false) {
    add('no value is allowed here');
    return;
  }
  const schema = schemaIn;
  const type = schema.type;
  if (type !== undefined) {
    const types = Array.isArray(type) ? (type as string[]) : [type as string];
    if (!types.some((t) => isType(t, value))) {
      add(`must be ${types.join(' or ')}, found ${typeOf(value)}`);
      return;
    }
  }
  if (schema.enum !== undefined && !(schema.enum as Json[]).some((e) => deepEqual(e, value as Json))) {
    add(`must be one of ${(schema.enum as Json[]).map((e) => JSON.stringify(e)).join(', ')}`);
    return;
  }
  if (schema.const !== undefined && !deepEqual(schema.const, value as Json)) {
    add(`must be ${JSON.stringify(schema.const)}`);
    return;
  }

  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) add(`must be at least ${schema.minimum}`);
    if (typeof schema.maximum === 'number' && value > schema.maximum) add(`must be at most ${schema.maximum}`);
    if (typeof schema.exclusiveMinimum === 'number' && value <= schema.exclusiveMinimum) add(`must be greater than ${schema.exclusiveMinimum}`);
    if (typeof schema.exclusiveMaximum === 'number' && value >= schema.exclusiveMaximum) add(`must be less than ${schema.exclusiveMaximum}`);
  }
  if (typeof value === 'string') {
    if (typeof schema.minLength === 'number' || typeof schema.maxLength === 'number') {
      const n = codePoints(value);
      if (typeof schema.minLength === 'number' && n < schema.minLength) add(`must have at least ${schema.minLength} characters`);
      if (typeof schema.maxLength === 'number' && n > schema.maxLength) add(`must have at most ${schema.maxLength} characters`);
    }
    if (typeof schema.pattern === 'string' && !regex(schema.pattern).test(value)) add(`must match the pattern ${schema.pattern}`);
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) add(`must have at least ${schema.minItems} items`);
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) add(`must have at most ${schema.maxItems} items`);
    if (schema.uniqueItems === true) {
      for (let i = 0; i < value.length; i++) {
        for (let j = 0; j < i; j++)
          if (deepEqual(value[i] as Json, value[j] as Json)) {
            add(`items ${j} and ${i} are equal; items must be unique`);
            return;
          }
      }
    }
    const prefix = (schema.prefixItems as Schema[] | undefined) ?? [];
    for (let i = 0; i < value.length; i++) {
      const s = i < prefix.length ? prefix[i] : schema.items;
      if (s !== undefined) check(s as Schema | boolean, value[i], `${path}/${i}`, issues, quiet);
    }
  }
  if (isObject(value)) {
    const keys = Object.keys(value);
    if (typeof schema.minProperties === 'number' && keys.length < schema.minProperties) add(`must have at least ${schema.minProperties} properties`);
    if (typeof schema.maxProperties === 'number' && keys.length > schema.maxProperties) add(`must have at most ${schema.maxProperties} properties`);
    for (const r of (schema.required as string[] | undefined) ?? []) if (!Object.hasOwn(value, r)) add(`must have the property "${r}"`);
    const props = (schema.properties as Record<string, Schema> | undefined) ?? {};
    for (const k of keys) {
      const sub = Object.hasOwn(props, k) ? props[k] : undefined;
      const here = `${path}/${k.replaceAll('~', '~0').replaceAll('/', '~1')}`;
      if (sub !== undefined) check(sub, value[k], here, issues, quiet);
      else if (schema.additionalProperties === false) issues.length < MAX_ISSUES && issues.push({ path: here, message: 'is not an allowed property' });
      else if (schema.additionalProperties !== undefined && schema.additionalProperties !== true)
        check(schema.additionalProperties as Schema, value[k], here, issues, quiet);
    }
  }
  if (schema.allOf) for (const s of schema.allOf as Schema[]) check(s, value, path, issues, quiet);
  if (schema.anyOf && !(schema.anyOf as Schema[]).some((s) => ok(s, value))) add('must match at least one of the allowed shapes');
  if (schema.oneOf) {
    const n = (schema.oneOf as Schema[]).filter((s) => ok(s, value)).length;
    if (n !== 1) add(n === 0 ? 'must match one of the allowed shapes' : 'matches more than one of the allowed shapes');
  }
  if (schema.not !== undefined && ok(schema.not as Schema, value)) add('must not match the forbidden shape');
  if (schema.if !== undefined) {
    if (ok(schema.if as Schema, value)) {
      if (schema.then !== undefined) check(schema.then as Schema, value, path, issues, quiet);
    } else if (schema.else !== undefined) check(schema.else as Schema, value, path, issues, quiet);
  }
}

export function formatIssues(issues: readonly Issue[]): string {
  return issues.map((i) => `${i.path || '(root)'}: ${i.message}`).join('; ');
}
