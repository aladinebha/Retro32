import assert from 'node:assert/strict';
import test from 'node:test';
import type { RObject } from '@retro32/commands';
import { encodePng } from '@retro32/runtime';
import { imageOfSource, picturesFor, standIn } from './pictures.ts';

const flat = (width: number, height: number) => ({ width, height, data: new Uint8Array(width * height * 4).fill(200) });
const file = (width: number, height: number): Uint8Array => encodePng(flat(width, height));
/** Bytes that are not a picture. */
const noise = new Uint8Array(3);
const project = (...assets: object[]): RObject => ({ assets }) as unknown as RObject;

test('a source is a file of the project or one of the engine; a file that is missing or damaged is no picture', () => {
  const files = new Map([
    ['assets/a.png', file(8, 4)],
    ['assets/b.png', noise],
  ]);
  assert.deepEqual([imageOfSource('assets/a.png', files)?.width, imageOfSource('assets/a.png', files)?.height], [8, 4]);
  assert.equal(imageOfSource('assets/b.png', files), undefined);
  assert.equal(imageOfSource('assets/c.png', files), undefined);
  assert.equal(imageOfSource('assets/a.png'), undefined);
  assert.equal(imageOfSource('builtin:hero')?.width, 128);
});

test('the pictures of a scene: what is wrong is said, and a stand-in keeps the rest of the scene there', () => {
  const files = new Map([
    ['assets/a.png', file(8, 4)],
    ['assets/b.png', noise],
    ['assets/unused.png', noise],
  ]);
  const all = project(
    { id: 'a', kind: 'atlas', source: 'assets/a.png', grid: { cell: [4, 4], columns: 2, frames: 2 } },
    { id: 'wide', kind: 'atlas', source: 'assets/a.png', rects: [[0, 0, 12, 4]] },
    { id: 'b', kind: 'texture', source: 'assets/b.png' },
    { id: 'c', kind: 'atlas', source: 'assets/c.png', grid: { cell: [16, 24], columns: 4, frames: 8 } },
    { id: 'own', kind: 'atlas', source: 'builtin:hero', grid: { cell: [32, 32], columns: 4, frames: 4 } },
  );
  const { pictures, problems } = picturesFor(all, files);
  assert.deepEqual(problems, [
    'assets/a.png is 8 × 4, and the frames of wide need 12 × 4',
    'assets/c.png, the picture of c, is not in the project',
    'assets/b.png: This is not a PNG picture.',
  ]);
  const size = (s: string) => [pictures.get(s)?.width, pictures.get(s)?.height];
  assert.deepEqual([size('assets/a.png'), size('assets/b.png'), size('assets/c.png'), pictures.size], [[12, 4], [32, 32], [64, 48], 3]);
  assert.equal(pictures.get('assets/a.png')?.data[0], 200, 'what there is of the picture is shown');
  assert.deepEqual([...(pictures.get('assets/a.png')?.data.slice(11 * 4, 11 * 4 + 4) ?? [])], [...standIn(12, 4).data.slice(11 * 4, 11 * 4 + 4)]);
});

test('a project that would fill the memory gets no pictures, and stand-ins count too', () => {
  const big = file(2048, 2048);
  const files = new Map(Array.from({ length: 17 }, (_, i) => [`assets/p${i}.png`, big] as const));
  const many = project(...[...files.keys()].map((source, i) => ({ id: `p${i}`, kind: 'texture', source })));
  assert.deepEqual([picturesFor(many, files).pictures.size, picturesFor(many, files).problems.length], [0, 1]);
  const missing = project(
    ...Array.from({ length: 600 }, (_, i) => ({ id: `m${i}`, kind: 'atlas', source: `assets/m${i}.png`, rects: [[1024, 1024, 1024, 1024]] })),
  );
  assert.ok(picturesFor(missing, new Map()).pictures.size <= 16);
});
