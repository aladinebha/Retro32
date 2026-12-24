import assert from 'node:assert/strict';
import test from 'node:test';
import { shapeOf } from './listener.ts';
import { mayBeSound } from './sound-files.ts';

test('the picture of a sound has its loudest samples, up and down, in every column', () => {
  const samples = Float32Array.from([0, 0.5, -0.25, 0, 0, 0, 1, -1]);
  const shape = shapeOf({ length: 8, getChannelData: () => samples }, 4);
  assert.deepEqual(shape, [
    { low: 0, high: 0.5 },
    { low: -0.25, high: 0 },
    { low: 0, high: 0 },
    { low: -1, high: 1 },
  ]);
  // Wider than the sound is long: some columns have nothing.
  assert.equal(shapeOf({ length: 8, getChannelData: () => samples }, 20).length, 20);
});

test('sound files are known by their kind or their ending', () => {
  const is = (name: string, type = ''): boolean => mayBeSound({ name, type });
  assert.ok(is('Song.MP3') && is('a.ogg') && is('a.flac') && is('noname', 'audio/x-wav'));
  assert.ok(!is('a.png', 'image/png') && !is('mp3') && !is('a.mp4', 'video/mp4'));
});
