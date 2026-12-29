/** The size of what the engine gets is worked out without writing it, so it has to be the size of that text to the byte. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { jsonBytes } from './format.ts';
import { deepFreeze, type Json, type JsonObject } from './json.ts';

const root = new URL('../../', import.meta.url).pathname;
const real = (v: Json): number => new TextEncoder().encode(JSON.stringify(v)).length;

test('the measured size is the size of the text, for every example', () => {
  let seen = 0;
  for (const name of readdirSync(`${root}examples`)) {
    let text: string;
    try {
      text = readFileSync(`${root}examples/${name}/project.json`, 'utf8');
    } catch {
      continue;
    }
    const project = JSON.parse(text) as JsonObject;
    assert.equal(jsonBytes(project), real(project), name);
    deepFreeze(project);
    assert.equal(jsonBytes(project), real(project), `${name}, frozen`);
    assert.equal(jsonBytes(project), real(project), `${name}, remembered`);
    seen++;
  }
  assert.ok(seen >= 10, `only ${seen} examples`);
});

test('the measured size is the size of the text, for values made up at random', () => {
  let seed = 7;
  const random = (n: number): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return (seed >> 8) % n;
  };
  const TEXTS = [
    '',
    'a',
    'plain text',
    'è',
    '\u20ac 5',
    '"quoted" \\ back',
    'line\nbreak',
    'tab\t',
    '\ud83d\ude00',
    '\ud83d',
    '\u2028',
    '\u007f',
    'x'.repeat(150),
  ];
  const make = (depth: number): Json => {
    const kind = random(depth > 5 ? 4 : 9);
    if (kind === 0) return random(2) === 0;
    if (kind === 1) return null;
    if (kind === 2) return TEXTS[random(TEXTS.length)] as string;
    if (kind === 3) return [0, -1, 1.5, 1e21, 1e-7, 12345678, -0.1][random(7)] as number;
    if (kind === 4) return [...Array(random(70))].map(() => (random(3) === 0 ? -1 : random(1000)));
    if (kind === 5) return [...Array(random(12))].map(() => [random(100), random(100)]);
    if (kind === 6) return [...Array(random(5))].map(() => make(depth + 1));
    return Object.fromEntries([...Array(random(6))].map((_, i) => [`${TEXTS[random(6)]}${i}`, make(depth + 1)]));
  };
  for (let i = 0; i < 3000; i++) {
    const v = make(0);
    assert.equal(jsonBytes(v), real(v), JSON.stringify(v).slice(0, 400));
    deepFreeze(v);
    assert.equal(jsonBytes(v), real(v));
  }
});

test('a frozen part counts the same wherever it is', () => {
  const part = deepFreeze({ list: [...Array(40)].map((_, i) => i), more: { a: 1 } }) as unknown as Json;
  const a: Json = { part };
  const b: Json = { x: { y: { z: [part, part] } } };
  assert.equal(jsonBytes(a), real(a));
  assert.equal(jsonBytes(b), real(b));
  assert.equal(jsonBytes(a), real(a));
});
