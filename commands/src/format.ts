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

/** The canonical text of a project (ends with a newline). `schema` is the project schema, used only for the order of keys. */
export function formatProject(project: RJson, schema: Schema | undefined): string {
  return `${write(project, schema, schema ?? {}, '', 0)}\n`;
}

/** The canonical text of any other JSON file of a project (a replay, a test): keys keep their order. */
export function formatJson(value: RJson): string {
  return formatProject(value, undefined);
}
