/**
 * The command schema validator against Ajv, the reference implementation:
 * for a corpus of schemas covering every supported keyword, and for values
 * generated from a seeded random source, the two must give the same verdict.
 * Messages differ; verdicts must not.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { S } from './dsl.ts';
import type { Json } from './json.ts';
import { assertSupported, formatIssues, type Schema, validate } from './schema.ts';

const ajv = new Ajv2020({ allErrors: true, strict: true, strictTypes: false, strictRequired: false, strictTuples: false });

/** [schema, values that are valid, values that are not] */
const corpus: [string, Schema, Json[], Json[]][] = [
  ['type string', { type: 'string' }, ['', 'a'], [1, null, [], {}, true]],
  ['type integer', { type: 'integer' }, [0, -3, 1.0, 1e3], [1.5, '1', null]],
  ['type number', { type: 'number' }, [0, 1.5, -2e10], ['1', null, true]],
  ['type boolean/null', { type: ['boolean', 'null'] }, [true, null], [0, 'x', []]],
  ['type object/array', { type: 'object' }, [{}, { a: 1 }], [[], null, 'x', 3]],
  ['enum', { enum: ['a', 1, null, [1], { k: 1 }] }, ['a', 1, null, [1], { k: 1 }], ['b', 2, [2], { k: 2 }, true]],
  ['const', { const: { a: [1, 2] } }, [{ a: [1, 2] }], [{ a: [2, 1] }, { a: [1, 2], b: 1 }, null]],
  ['minimum/maximum', { type: 'number', minimum: 0, maximum: 10 }, [0, 10, 5.5], [-0.1, 10.1]],
  ['exclusive bounds', { exclusiveMinimum: 0, exclusiveMaximum: 10 }, [0.1, 9.9], [0, 10, -1]],
  ['string length counts characters', { type: 'string', minLength: 2, maxLength: 3 }, ['ab', 'abc', '😀😀', '😀😀😀'], ['a', 'abcd', '😀😀😀😀', '']],
  ['pattern', { type: 'string', pattern: '^[a-z][a-z0-9-]{0,7}$' }, ['a', 'abc-12'], ['A', '1a', 'abcdefghi', '']],
  ['pattern unicode', { type: 'string', pattern: '^\\p{L}+$' }, ['héllo', 'ü'], ['a1', '']],
  ['items and counts', { type: 'array', items: { type: 'integer' }, minItems: 1, maxItems: 3 }, [[1], [1, 2, 3]], [[], [1, 2, 3, 4], [1.5], ['a']]],
  [
    'uniqueItems',
    { type: 'array', uniqueItems: true },
    [[], [1, 2], [{ a: 1 }, { a: 2 }], [[1], [2]]],
    [
      [1, 1],
      [{ a: 1 }, { a: 1 }],
      [[1], [1]],
    ],
  ],
  [
    'prefixItems',
    { type: 'array', prefixItems: [{ type: 'string' }, { type: 'integer' }], items: { type: 'boolean' } },
    [['a', 1], ['a', 1, true], ['a']],
    [
      [1, 1],
      ['a', 1, 2],
    ],
  ],
  [
    'properties, required, no additional',
    { type: 'object', properties: { a: { type: 'integer' }, b: { type: 'string' } }, required: ['a'], additionalProperties: false },
    [{ a: 1 }, { a: 1, b: 'x' }],
    [{}, { a: '1' }, { a: 1, c: 2 }, { b: 'x' }],
  ],
  ['additional properties by schema', { type: 'object', properties: { a: {} }, additionalProperties: { type: 'integer' } }, [{ a: 'x', b: 1 }], [{ b: 'x' }]],
  ['property counts', { type: 'object', minProperties: 1, maxProperties: 2 }, [{ a: 1 }, { a: 1, b: 2 }], [{}, { a: 1, b: 2, c: 3 }]],
  ['allOf', { allOf: [{ type: 'integer' }, { minimum: 3 }] }, [3, 4], [2, 3.5, 'x']],
  ['anyOf', { anyOf: [{ type: 'integer' }, { type: 'string' }] }, [1, 'a'], [1.5, null, []]],
  ['oneOf', { oneOf: [{ type: 'integer' }, { minimum: 0 }] }, [-1, 1.5, 'x'], [1, 5]],
  ['not', { not: { type: 'string' } }, [1, null], ['a']],
  ['if/then/else', JSON.parse('{"if":{"type":"string"},"then":{"minLength":2},"else":{"type":"integer"}}') as Schema, ['ab', 3], ['a', 1.5, null]],
  [
    'nested',
    S.obj({ list: S.arr(S.obj({ id: S.int(1), tags: S.arr(S.str({ max: 3 }), { max: 2 }) }), { max: 2 }) }),
    [{ list: [{ id: 1, tags: ['a', 'bc'] }] }],
    [{ list: [{ id: 0, tags: [] }] }, { list: [{ id: 1, tags: ['abcd'] }] }, { list: [{}, {}, {}] }],
  ],
  ['boolean schemas', { properties: { a: true, b: false } }, [{ a: 1 }, {}], [{ b: 1 }]],
  ['an empty schema accepts everything', {}, [null, 1, 'a', [], {}], []],
];

test('every corpus schema is supported, and Ajv and the validator agree on every value', () => {
  for (const [name, schema, good, bad] of corpus) {
    assertSupported(schema);
    const ref = ajv.compile(schema);
    for (const v of good) {
      assert.ok(ref(v), `Ajv rejects what the corpus says is valid (${name}): ${JSON.stringify(v)}`);
      assert.deepEqual(validate(schema, v), [], `${name}: ${JSON.stringify(v)} should be valid`);
    }
    for (const v of bad) {
      assert.ok(!ref(v), `Ajv accepts what the corpus says is invalid (${name}): ${JSON.stringify(v)}`);
      assert.ok(validate(schema, v).length > 0, `${name}: ${JSON.stringify(v)} should be invalid`);
    }
  }
});

/** A small seeded generator (mulberry32). */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function value(r: () => number, depth: number): Json {
  const k = Math.floor(r() * (depth > 2 ? 5 : 7));
  switch (k) {
    case 0:
      return null;
    case 1:
      return r() < 0.5;
    case 2:
      return [0, 1, -1, 2, 3, 10, 11, 1.5, 0.1, 100][Math.floor(r() * 10)] as number;
    case 3:
    case 4:
      return ['', 'a', 'ab', 'abc', 'abcd', 'Z', 'a-1', '😀', '😀😀😀', 'x'.repeat(9)][Math.floor(r() * 10)] as string;
    case 5:
      return Array.from({ length: Math.floor(r() * 5) }, () => value(r, depth + 1));
    default: {
      const o: Record<string, Json> = {};
      for (let i = Math.floor(r() * 4); i > 0; i--) o[['a', 'b', 'id', 'tags', 'list', 'c'][Math.floor(r() * 6)] as string] = value(r, depth + 1);
      return o;
    }
  }
}

test('Ajv and the validator agree on 20000 generated values against every corpus schema', () => {
  const r = random(20261220);
  let valid = 0;
  let invalid = 0;
  for (const [name, schema] of corpus) {
    const ref = ajv.compile(schema);
    for (let i = 0; i < 800; i++) {
      const v = value(r, 0);
      const a = ref(v);
      const b = validate(schema, v).length === 0;
      if (a) valid++;
      else invalid++;
      assert.equal(b, a, `${name}: Ajv says ${a ? 'valid' : 'invalid'}, the validator says ${b ? 'valid' : 'invalid'} for ${JSON.stringify(v)}`);
    }
  }
  assert.ok(valid > 1000 && invalid > 1000, `the sample must contain both: ${valid} valid, ${invalid} invalid`);
});

test('issues name the path and the rule, and stop at twenty', () => {
  const schema = S.obj({ a: S.int(1, 5), list: S.arr(S.str({ max: 2 })) });
  const issues = validate(schema, { a: 9, list: ['abc', 1], extra: 1 });
  assert.deepEqual(issues.map((i) => i.path).sort(), ['/a', '/extra', '/list/0', '/list/1']);
  assert.match(formatIssues(issues), /\/a: must be at most 5/);
  assert.equal(validate({ type: 'array', items: { type: 'string' } }, new Array(100).fill(1)).length, 20);
  const escaped = validate({ properties: { 'a/b': { type: 'string' } } }, { 'a/b': 1 });
  assert.equal(escaped[0]?.path, '/a~1b');
});

test('a schema that uses something the validator does not implement is refused, not ignored', () => {
  const unsupported: unknown[] = [
    { dependentRequired: { a: ['b'] } },
    { patternProperties: {} },
    { $ref: '#/x' },
    { type: 'date' },
    { properties: { a: { multipleOf: 2 } } },
    { oneOf: [] },
  ];
  for (const bad of unsupported) assert.throws(() => assertSupported(bad as Schema), /./, JSON.stringify(bad));
  assert.doesNotThrow(() => assertSupported({ type: 'string', description: 'a note', format: 'uri', default: 'x', examples: ['y'] }));
});

test('hostile values: prototype keys are plain data to the validator, and nothing is polluted', () => {
  const polluted = JSON.parse('{"__proto__":{"admin":true},"a":1}');
  const schema = S.obj({ a: S.int() });
  assert.ok(validate(schema, polluted).length > 0, 'the extra "__proto__" property is not allowed');
  assert.equal(({} as Record<string, unknown>).admin, undefined);
  assert.deepEqual(
    validate({ properties: { constructor: { type: 'string' } } }, { constructor: 1 }).map((i) => i.path),
    ['/constructor'],
  );
  assert.deepEqual(validate({ type: 'object', required: ['toString'] }, {}).length, 1, 'inherited members do not count as present');
});
