/**
 * The canonical text of a project file. The same project always gives the same
 * text, so saving a project that has not changed changes no byte on disk, and a
 * change shows up in version control as only what changed.
 *
 * Object keys the schema knows come in the schema's order; other keys keep the
 * order they have. Two spaces of indent. Lists of numbers, strings and lists of
 * those stay on one line when they fit in 160 columns; a longer list of numbers
 * is a table of 16 columns, so the tiles of a map (squares of 16 by 16) look
 * like the map; everything else is spread over lines.
 */
import { isRObject, type RJson } from './json.ts';
import type { Schema } from './schema.ts';

const WIDTH = 160;
/** Columns of a long list of numbers: as many as a chunk of a tile map has. */
const COLUMNS = 16;

type Node = Schema | undefined;

function resolve(node: Node, root: Schema): Node {
  let cur = node;
  for (let hops = 0; cur && typeof cur.$ref === 'string' && hops < 8; hops++) {
    const ref = cur.$ref;
    if (!ref.startsWith('#/')) return undefined;
    let target: unknown = root;
    for (const part of ref.slice(2).split('/'))
      target = isRObject(target) ? (target as Record<string, unknown>)[part.replaceAll('~1', '/').replaceAll('~0', '~')] : undefined;
    cur = isRObject(target) ? (target as Schema) : undefined;
  }
  return cur;
}

/** The branches of a schema that may describe the same value (allOf, anyOf, oneOf, if/then/else). */
function branches(node: Schema, root: Schema, depth = 0): Schema[] {
  const out: Schema[] = [node];
  if (depth > 4) return out;
  for (const key of ['allOf', 'anyOf', 'oneOf']) {
    const list = node[key];
    if (Array.isArray(list)) for (const b of list) if (isRObject(b)) out.push(...branches(resolve(b as Schema, root) ?? {}, root, depth + 1));
  }
  for (const key of ['then', 'else']) {
    const b = node[key];
    if (isRObject(b)) out.push(...branches(resolve(b as Schema, root) ?? {}, root, depth + 1));
  }
  return out;
}

function propertyOrder(node: Schema, root: Schema): string[] {
  const order: string[] = [];
  for (const b of branches(node, root)) {
    if (isRObject(b.properties)) for (const k of Object.keys(b.properties)) if (!order.includes(k)) order.push(k);
  }
  return order;
}

function childOf(node: Schema, key: string, root: Schema): Node {
  for (const b of branches(node, root)) {
    if (isRObject(b.properties) && Object.hasOwn(b.properties, key)) return resolve(b.properties[key] as Schema, root);
  }
  for (const b of branches(node, root)) {
    if (isRObject(b.additionalProperties)) return resolve(b.additionalProperties as Schema, root);
  }
  return undefined;
}

function itemOf(node: Schema, root: Schema): Node {
  for (const b of branches(node, root)) if (isRObject(b.items)) return resolve(b.items as Schema, root);
  return undefined;
}

const isScalar = (v: RJson): boolean => v === null || typeof v !== 'object';
const isFlat = (v: RJson): boolean =>
  isScalar(v) || (Array.isArray(v) && (v as readonly RJson[]).every((x) => isScalar(x) || (Array.isArray(x) && (x as readonly RJson[]).every(isScalar))));

function write(value: RJson, node: Node, root: Schema, indent: string, used: number): string {
  if (isScalar(value)) return JSON.stringify(value);
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    const items = value as readonly RJson[];
    if (items.length === 0) return '[]';
    if (isFlat(value)) {
      const line = `[${items.map((x) => write(x, undefined, root, inner, 0)).join(', ')}]`;
      if (used + line.length <= WIDTH) return line;
    }
    if (items.length > COLUMNS && items.every((x) => typeof x === 'number')) {
      const texts = items.map((x) => JSON.stringify(x));
      const widest = Math.max(...texts.map((t) => t.length));
      const rows: string[] = [];
      for (let i = 0; i < texts.length; i += COLUMNS) {
        rows.push(
          inner +
            texts
              .slice(i, i + COLUMNS)
              .map((t) => t.padStart(widest))
              .join(', '),
        );
      }
      return `[\n${rows.join(',\n')}\n${indent}]`;
    }
    const child = node ? itemOf(node, root) : undefined;
    return `[\n${items.map((x) => `${inner}${write(x, child, root, inner, inner.length)}`).join(',\n')}\n${indent}]`;
  }
  const obj = value as { readonly [key: string]: RJson };
  const keys = Object.keys(obj);
  if (keys.length === 0) return '{}';
  const known = node ? propertyOrder(node, root) : [];
  const ordered = [...known.filter((k) => Object.hasOwn(obj, k)), ...keys.filter((k) => !known.includes(k))];
  const lines = ordered.map((k) => {
    const prefix = `${inner}${JSON.stringify(k)}: `;
    return `${prefix}${write(obj[k] as RJson, node ? childOf(node, k, root) : undefined, root, inner, prefix.length)}`;
  });
  return `{\n${lines.join(',\n')}\n${indent}}`;
}

/**
 * The canonical text of a project (ends with a newline). `schema` is the project schema, used only for the order of keys. With `part` the value is
 * not a whole project but what the schema calls by that name, such as a `scene`.
 */
export function formatProject(project: RJson, schema: Schema | undefined, part?: string): string {
  const node = part === undefined || !schema ? schema : resolve({ $ref: `#/$defs/${part}` }, schema);
  return `${write(project, node, schema ?? {}, '', 0)}\n`;
}

/** The canonical text of any other JSON file of a project (a replay, a test): keys keep their order. */
export function formatJson(value: RJson): string {
  return formatProject(value, undefined);
}

/** The bytes of a text in UTF-8, as `JSON.stringify` writes it. */
function stringBytes(text: string): number {
  let n = 2;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x22 || c === 0x5c) n += 2;
    else if (c >= 0x20 && c < 0x80) n += 1;
    // Control characters, and halves of a pair that stand alone: rare enough to ask the real writer.
    else if (c < 0x20 || (c >= 0xd800 && c < 0xe000)) return new TextEncoder().encode(JSON.stringify(text)).length;
    else n += c < 0x800 ? 2 : 3;
  }
  return n;
}

/** The size of a list on one line, in characters (what the width is compared with) and in bytes. */
interface Line {
  chars: number;
  bytes: number;
}

function lineOf(value: RJson): Line {
  if (typeof value === 'string') {
    const bytes = stringBytes(value);
    // Only a text with other characters than plain ones has fewer characters than bytes.
    return { chars: bytes === value.length + 2 ? bytes : JSON.stringify(value).length, bytes };
  }
  if (isScalar(value)) {
    const n = JSON.stringify(value).length;
    return { chars: n, bytes: n };
  }
  const items = value as readonly RJson[];
  const out = { chars: 2, bytes: 2 };
  items.forEach((x, i) => {
    const l = lineOf(x);
    out.chars += l.chars + (i > 0 ? 2 : 0);
    out.bytes += l.bytes + (i > 0 ? 2 : 0);
  });
  return out;
}

/** What was measured before, for values that cannot change any more. The place counts, because a line that is indented further has less room. */
const measured = new WeakMap<object, { indent: number; used: number; bytes: number }>();

function measure(value: RJson, indent: number, used: number): number {
  if (typeof value === 'string') return stringBytes(value);
  if (isScalar(value)) return JSON.stringify(value).length;
  const known = measured.get(value as object);
  if (known && known.indent === indent && known.used === used) return known.bytes;
  const bytes = Array.isArray(value) ? measureList(value as readonly RJson[], indent, used) : measureObject(value as { readonly [key: string]: RJson }, indent);
  if (Object.isFrozen(value)) measured.set(value as object, { indent, used, bytes });
  return bytes;
}

function measureList(items: readonly RJson[], indent: number, used: number): number {
  if (items.length === 0) return 2;
  const inner = indent + 2;
  if (isFlat(items)) {
    const line = lineOf(items);
    if (used + line.chars <= WIDTH) return line.bytes;
  }
  if (items.length > COLUMNS && items.every((x) => typeof x === 'number')) {
    const widest = Math.max(...items.map((x) => JSON.stringify(x).length));
    const rows = Math.ceil(items.length / COLUMNS);
    // Every row has its indent and, but for the last, a comma and a line break; the numbers of a row have ", " between them.
    return 2 + rows * inner + items.length * widest + (items.length - rows) * 2 + (rows - 1) * 2 + 1 + indent + 1;
  }
  let n = 2 + (items.length - 1) * 2 + 1 + indent + 1;
  for (const x of items) n += inner + measure(x, inner, inner);
  return n;
}

function measureObject(obj: { readonly [key: string]: RJson }, indent: number): number {
  const keys = Object.keys(obj);
  if (keys.length === 0) return 2;
  const inner = indent + 2;
  let n = 2 + (keys.length - 1) * 2 + 1 + indent + 1;
  for (const k of keys) {
    const key = lineOf(k);
    n += inner + key.bytes + 2 + measure(obj[k] as RJson, inner, inner + key.chars + 2);
  }
  return n;
}

/**
 * How many bytes `formatProject` would write, without writing them. Parts that are frozen (a committed project is) are measured once and
 * remembered, so after a small change only what is new is measured. The order of keys makes no difference to a size, so no schema is needed.
 */
export function formattedBytes(project: RJson): number {
  return measure(project, 0, 0) + 1;
}

const counted = new WeakMap<object, number>();

/** How many values a project holds, as the engine counts them: every number, text, `true`, list and object is one. Frozen parts are counted once. */
export function countValues(value: RJson): number {
  if (isScalar(value)) return 1;
  const known = counted.get(value as object);
  if (known !== undefined) return known;
  let n = 1;
  for (const x of Array.isArray(value) ? (value as readonly RJson[]) : Object.values(value as { readonly [key: string]: RJson })) n += countValues(x);
  if (Object.isFrozen(value)) counted.set(value as object, n);
  return n;
}
