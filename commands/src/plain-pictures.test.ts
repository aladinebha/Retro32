import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodePng, PICTURE_LIMITS } from '@retro32/runtime';
import { Paint } from './paint.ts';
import { drawPerson, drawPlace, type PlainSheet } from './plain-pictures.ts';

/** The pixels of a frame. */
function frame(s: PlainSheet, i: number): Uint8Array {
  const [w, h] = s.grid.cell;
  const [left, top] = [(i % s.grid.columns) * w, Math.floor(i / s.grid.columns) * h];
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    out.set(s.picture.data.subarray(((top + y) * s.picture.width + left) * 4, ((top + y) * s.picture.width + left + w) * 4), y * w * 4);
  return out;
}
const solid = (pixels: Uint8Array): number => pixels.filter((_, i) => i % 4 === 3 && pixels[i] === 255).length;
const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.compare(a, b) === 0;

test('a person looks the same every time, other names look different, and every face has a mouth that talks', () => {
  const faces = ['happy', 'sad', 'angry', 'surprised', 'sleepy', 'unknown-mood'];
  const mia = drawPerson('mia', { height: 136, faces });
  assert.deepEqual(mia.grid, { cell: [102, 136], columns: 10, frames: 14 });
  assert.deepEqual(Object.keys(mia.clips), ['normal', 'normal-talk', ...faces.flatMap((f) => [f, `${f}-talk`])]);
  assert.deepEqual(mia.clips['sad-talk'], { frames: [5, 4], fps: 8 });
  assert.ok(same(encodePng(mia.picture), encodePng(drawPerson('mia', { height: 136, faces }).picture)));
  assert.ok(!same(mia.picture.data, drawPerson('ben', { height: 136, faces }).picture.data));
  for (const [i, f] of ['normal', ...faces].entries()) {
    assert.ok(solid(frame(mia, i * 2)) > 0.35 * 102 * 136, `${f} is seen`);
    assert.ok(!same(frame(mia, i * 2), frame(mia, i * 2 + 1)), `${f} talks`);
    assert.equal(same(frame(mia, 0), frame(mia, i * 2)), f === 'normal' || f === 'unknown-mood', `${f} is a face of its own`);
  }
  // The clothes have the colour of the character.
  assert.ok(!same(frame(drawPerson('mia', { height: 136, color: '#00ff00' }), 0), frame(mia, 0)));
});

test('a place fills the picture, and stays the same place at night and in the rain', () => {
  for (const name of ['garden', 'forest', 'mountain-pass', 'beach', 'old-village', 'classroom', 'xyz']) {
    const s = drawPlace(name, { width: 160, height: 120, clips: ['night', 'rain', 'night'] });
    assert.deepEqual([s.grid, Object.keys(s.clips)], [{ cell: [160, 120], columns: 3, frames: 3 }, ['night', 'rain']], name);
    for (let i = 0; i < 3; i++) assert.equal(solid(frame(s, i)), 160 * 120, `${name} has no holes`);
    // Lines between things are in the same places: most pixels that differ from their right neighbour do so by day and by night.
    const lines = (i: number): Set<number> => {
      const p = frame(s, i);
      const steps = (k: number): number => [0, 1, 2].reduce((sum, c) => sum + Math.abs((p[k * 4 + c] as number) - (p[k * 4 + 4 + c] as number)), 0);
      return new Set(Array.from({ length: 160 * 120 - 1 }, (_, k) => k).filter((k) => Math.floor(k / 160) > 72 && steps(k) > 8));
    };
    const [day, night] = [lines(0), lines(1)];
    const both = [...night].filter((k) => day.has(k)).length;
    assert.ok(both >= 0.8 * night.size, `${name}: ${both} of ${night.size} edges at night are there by day`);
  }
  assert.ok(!same(drawPlace('garden', { width: 64, height: 64 }).picture.data, drawPlace('meadow', { width: 64, height: 64 }).picture.data));
});

test('large pictures and many faces stay within what a device can hold', () => {
  for (const s of [
    drawPerson('mia', { height: 280, faces: Array.from({ length: 20 }, (_, i) => `face-${i}`) }),
    drawPlace('city', { width: 640, height: 360, clips: ['night', 'evening', 'rain', 'snow'] }),
  ])
    assert.ok(s.picture.width <= PICTURE_LIMITS.side && s.picture.height <= 2 * PICTURE_LIMITS.side, `${s.picture.width} x ${s.picture.height}`);
  assert.deepEqual(drawPerson('mia', { height: 5 }).grid.cell, [24, 32]);
});

test('painting stays in its frame, and has() and edge() know what was painted', () => {
  const picture = { width: 12, height: 6, data: new Uint8Array(12 * 6 * 4) };
  const p = new Paint(picture, 4, 1, 4, 4);
  p.box(-3, -3, 20, 20, [1, 2, 3, 255]).oval(2, 2, 90, 90, [4, 5, 6, 255]);
  p.shape([-9, -9, 30, -9, 30, 30, -9, 30], [7, 8, 9, 255]);
  const painted = Array.from({ length: 72 }, (_, i) => (picture.data[i * 4 + 3] === 0 ? '.' : '#')).join('');
  assert.equal(painted.match(/.{12}/g)?.join('\n'), ['............', ...Array(4).fill('....####....'), '............'].join('\n'));
  const small = { width: 5, height: 5, data: new Uint8Array(100) };
  new Paint(small).box(2, 2, 1, 1, [9, 9, 9, 255]).edge([1, 1, 1, 255]);
  assert.equal(solid(small.data), 5);
});
