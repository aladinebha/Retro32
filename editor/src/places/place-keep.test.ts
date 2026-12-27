import assert from 'node:assert/strict';
import test from 'node:test';
import type { Keep } from '../drafts.ts';
import { forgetWhere, keepWhere, whereWas } from './place-keep.ts';

function shelf(): Keep & { all: Map<string, string> } {
  const all = new Map<string, string>();
  return {
    all,
    getItem: (k: string) => all.get(k) ?? null,
    setItem: (k: string, v: string) => void all.set(k, v),
    removeItem: (k: string) => void all.delete(k),
  } as never;
}

test('where a person was comes back as it was kept, for each project by itself, until it is forgotten', () => {
  const keep = shelf();
  const where = {
    place: 'story',
    languages: true,
    scene: 'main',
    entity: 4,
    dialogue: 'toad',
    script: 'scripts/a.ts',
    sheet: 'fox',
    note: 'You were here.',
    looks: { '2d/main': [1, 2, 3] },
  } as const;
  keepWhere('p1', where, keep);
  assert.deepEqual(whereWas('p1', keep), where);
  assert.equal(whereWas('p2', keep), undefined);
  forgetWhere('p1', keep);
  assert.equal(whereWas('p1', keep), undefined);
});

test('what does not look like it is left out, and a browser without room is no reason to stop', () => {
  const keep = shelf();
  const put = (x: unknown): void => void keep.all.set('retro32-place/p', typeof x === 'string' ? x : JSON.stringify(x));
  for (const bad of ['{', 'null', '7', { place: 'kitchen' }, {}]) {
    put(bad);
    assert.equal(whereWas('p', keep), undefined);
  }
  put({ place: 'code', scene: 5, entity: 'x', script: 'y'.repeat(300), looks: { a: ['x'], b: [1], c: Array(20).fill(1) } });
  assert.deepEqual(whereWas('p', keep), { place: 'code', looks: { b: [1] } });
  const full = {
    ...keep,
    setItem: () => {
      throw new Error('full');
    },
  };
  assert.doesNotThrow(() => keepWhere('p', { place: 'scene' }, full));
});
