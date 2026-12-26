import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindAssets } from './assets.ts';
import { colorsOf, inPalette } from './sheet.ts';

const picture = {
  width: 2,
  height: 2,
  data: new Uint8Array([255, 0, 0, 255, 255, 0, 0, 128, 0, 0, 255, 255, 9, 9, 9, 0]),
};

test('the colours of a picture: the most used first, and none that nobody can see', () => {
  assert.deepEqual(
    [...colorsOf(picture)],
    [
      ['#ff0000', 2],
      ['#0000ff', 1],
    ],
  );
});

test('a palette changes the colours it names, keeps how much is seen through, and leaves the picture as it was', () => {
  const before = picture.data.slice();
  const worn = inPalette(picture, { '#ff0000': '#0000ff', '#0000ff': '#ff0000' });
  assert.deepEqual([...worn.data], [0, 0, 255, 255, 0, 0, 255, 128, 255, 0, 0, 255, 9, 9, 9, 0], 'two colours change places');
  assert.deepEqual(picture.data, before);
});

test('pictures in other colours are bound behind all assets, in the order of the assets and of the names', () => {
  const made: [number, string][] = [];
  const sink = {
    createAtlas: (id: number, d: { image: { data: ArrayLike<number> } }) => void made.push([id, Array.from(d.image.data).join().slice(0, 40)]),
    createTexture: (id: number) => void made.push([id, 'texture']),
    createMesh: () => undefined,
  };
  const grid = { cell: [32, 32] as [number, number], columns: 4, frames: 4 };
  bindAssets(sink, [
    { id: 'a', kind: 'atlas', source: 'builtin:hero', grid, palettes: { z: { '#000000': '#ffffff' }, b: { '#000000': '#111111' } } },
    { id: 'floor', kind: 'texture', source: 'builtin:crate' },
    { id: 'c', kind: 'atlas', source: 'builtin:hero', grid, palettes: { m: { '#000000': '#222222' } } },
  ]);
  assert.deepEqual(
    made.map(([id]) => id),
    [1, 4, 5, 2, 3, 6],
  );
});
