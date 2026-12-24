/**
 * Terse builders for the JSON Schemas of the command definitions. They return
 * plain schema objects (no references: every schema is complete in itself, so
 * a client can use it as it is), which the generator writes to
 * `protocol/commands/`.
 */
import type { Json } from './json.ts';
import type { Schema } from './schema.ts';

type Note = { description?: string };
const note = (s: Schema, o?: Note): Schema => (o?.description ? { ...s, description: o.description } : s);

export const S = {
  /** Any JSON value. */
  any: (description?: string): Schema => note({}, { description }),
  str: (o: { min?: number; max?: number; pattern?: string; enum?: readonly string[]; description?: string } = {}): Schema =>
    note(
      {
        type: 'string',
        ...(o.enum ? { enum: [...o.enum] } : {}),
        ...(o.min !== undefined ? { minLength: o.min } : {}),
        ...(o.max !== undefined ? { maxLength: o.max } : {}),
        ...(o.pattern ? { pattern: o.pattern } : {}),
      },
      o,
    ),
  int: (min?: number, max?: number, description?: string): Schema =>
    note({ type: 'integer', ...(min !== undefined ? { minimum: min } : {}), ...(max !== undefined ? { maximum: max } : {}) }, { description }),
  num: (min?: number, max?: number, description?: string): Schema =>
    note({ type: 'number', ...(min !== undefined ? { minimum: min } : {}), ...(max !== undefined ? { maximum: max } : {}) }, { description }),
  bool: (description?: string): Schema => note({ type: 'boolean' }, { description }),
  arr: (items: Schema, o: { min?: number; max?: number; unique?: boolean; description?: string } = {}): Schema =>
    note(
      {
        type: 'array',
        items,
        ...(o.min !== undefined ? { minItems: o.min } : {}),
        ...(o.max !== undefined ? { maxItems: o.max } : {}),
        ...(o.unique ? { uniqueItems: true } : {}),
      },
      o,
    ),
  /** A fixed-length list of numbers (vectors, colours). */
  tuple: (n: number, item: Schema, description?: string): Schema => note({ type: 'array', items: item, minItems: n, maxItems: n }, { description }),
  /** An object with exactly these properties; `required` ones must be present. */
  obj: (required: Record<string, Schema>, optional: Record<string, Schema> = {}, o: { description?: string; additional?: boolean | Schema } = {}): Schema =>
    note(
      {
        type: 'object',
        properties: { ...required, ...optional },
        ...(Object.keys(required).length > 0 ? { required: Object.keys(required) } : {}),
        additionalProperties: (o.additional ?? false) as Json,
      },
      o,
    ),
  /** An object of any shape (its content is checked by the project's own rules). */
  free: (description?: string): Schema => note({ type: 'object' }, { description }),
  oneOf: (...s: Schema[]): Schema => ({ oneOf: s }),
  enums: (values: readonly string[], description?: string): Schema => note({ type: 'string', enum: [...values] }, { description }),
};

/** Parameters every mutating command accepts. */
export const MUTATION_PARAMS: Record<string, Schema> = {
  ifRevision: S.int(
    0,
    Number.MAX_SAFE_INTEGER,
    'Run only if the project is at this revision; otherwise the call fails with REVISION_CONFLICT and changes nothing.',
  ),
  dryRun: S.bool(
    'Check the change (including validation of the whole project) and report what would happen, place by place with before and after, without changing anything.',
  ),
};

/** The parameter of commands that may need a person's approval. */
export const CONFIRMATION_PARAM: Record<string, Schema> = {
  confirmation: S.str({ min: 1, max: 64, description: 'The id of a confirmation a person approved for this exact call (see CONFIRMATION_REQUIRED).' }),
};
