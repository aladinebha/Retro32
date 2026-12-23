import assert from 'node:assert/strict';
import test from 'node:test';
import type { ImageData8 } from '@retro32/renderer/resources';
import { backgroundOf, colourCount, cutChoices, fewerColours, nameOfFile, resized, sizesFor, withoutBackground } from './picture-tools.ts';

type Pixel = readonly [number, number, number, number];
const W: Pixel = [255, 255, 255, 255];
const K: Pixel = [20, 20, 30, 255];
const R: Pixel = [220, 40, 40, 255];
const M: Pixel = [255, 0, 255, 255];
const C: Pixel = [0, 0, 0, 0];

/** A picture from lines of letters. */
function pic(rows: readonly string[], key: { [c: string]: Pixel } = { w: W, k: K, r: R, m: M, '.': C }): ImageData8 {
  const [width, height] = [rows[0]?.length ?? 0, rows.length];
  const data = new Uint8Array(width * height * 4);
  rows.forEach((row, y) => {
    [...row].forEach((c, x) => {
      data.set(key[c] as Pixel, (y * width + x) * 4);
    });
  });
  return { width, height, data };
}
const letters = (p: ImageData8): string[] =>
  Array.from({ length: p.height }, (_, y) =>
    Array.from({ length: p.width }, (_, x) => {
      const at = (y * p.width + x) * 4;
      const v = [...p.data.slice(at, at + 4)].join();
      return v === W.join() ? 'w' : v === K.join() ? 'k' : v === R.join() ? 'r' : v === M.join() ? 'm' : v === C.join() ? '.' : '?';
    }).join(''),
  );

test('an asset is named after its file, in the letters a name may have', () => {
  assert.equal(nameOfFile('Hero Run (1).PNG'), 'hero-run-1');
  assert.equal(nameOfFile('C:\\art\\Été.final.jpeg'), 'c-art-ete-final');
  assert.equal(nameOfFile('写真.png'), 'picture');
  assert.equal(nameOfFile(`${'a'.repeat(39)}-b.png`), 'a'.repeat(39), 'no dash is left at the end');
});

test('a background is the colour of all four corners, of a picture with no clear pixels', () => {
  assert.deepEqual(backgroundOf(pic(['wkw', 'www', 'wrw'])), [255, 255, 255]);
  assert.equal(backgroundOf(pic(['wkw', 'www', 'wrk'])), undefined);
  assert.equal(backgroundOf(pic(['w.w', 'www', 'www'])), undefined, 'it has clear pixels already');
  const grain = pic(['wa', 'bw'], { w: W, a: [250, 251, 255, 255], b: [255, 240, 249, 255] });
  assert.equal(backgroundOf(grain), undefined);
  assert.deepEqual(backgroundOf(grain, 16), [255, 255, 255]);
});

test('a white background goes from the edge inwards and leaves what is white inside; magenta goes everywhere', () => {
  const face = ['wwwwww', 'wkkkkw', 'wkwwkw', 'wkkkkw', 'wwwwww'];
  assert.deepEqual(letters(withoutBackground(pic(face), [255, 255, 255])), ['......', '.kkkk.', '.kwwk.', '.kkkk.', '......']);
  const ring = face.map((l) => l.replaceAll('w', 'm'));
  assert.deepEqual(letters(withoutBackground(pic(ring), [255, 0, 255])), ['......', '.kkkk.', '.k..k.', '.kkkk.', '......']);
  const before = pic(face);
  withoutBackground(before, [255, 255, 255]);
  assert.deepEqual(letters(before), face, 'the picture that was read stays as it is');
});

test('a picture that was blown up comes back to its pixels; clear pixels do not darken the edge', () => {
  const small = pic(['r.k', 'wrw']);
  const big = pic(['rrrr....kkkk', 'rrrr....kkkk', 'rrrr....kkkk', 'rrrr....kkkk', 'wwwwrrrrwwww', 'wwwwrrrrwwww', 'wwwwrrrrwwww', 'wwwwrrrrwwww']);
  assert.deepEqual(letters(resized(big, 3, 2)), letters(small));
  const half = resized(pic(['r.', 'r.']), 1, 1);
  assert.deepEqual([...half.data], [220, 40, 40, 128], 'half as solid, in the same red');
  const odd = resized(pic(['rrrrr']), 2, 1);
  assert.deepEqual(letters(odd), ['rr'], 'pixels that are cut in two count for both');
});

test('the sizes on offer keep the shape and stop at about the size of a retro screen', () => {
  assert.deepEqual(sizesFor(1920, 1080), [
    [1920, 1080],
    [960, 540],
    [640, 360],
    [480, 270],
    [320, 180],
    [240, 135],
  ]);
  assert.deepEqual(sizesFor(128, 32), [[128, 32]]);
});

test('fewer colours: never more than asked, the ones that matter stay, clear pixels stay clear', () => {
  const data = new Uint8Array(64 * 64 * 4);
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) data.set(y < 4 ? [0, 0, 0, 0] : y < 8 ? [250, 10, 10, 255] : [x * 4, y * 4, 128 + ((x * y) & 63), 255], (y * 64 + x) * 4);
  const p: ImageData8 = { width: 64, height: 64, data };
  assert.equal(colourCount(p), 257, 'more than 256');
  for (const n of [256, 64, 16, 2]) {
    const q = fewerColours(p, n);
    assert.ok(colourCount(q, 1000) <= n + 1, `${colourCount(q, 1000)} colours for ${n}, with the clear one`);
    assert.deepEqual([...q.data.slice(0, 8)], [0, 0, 0, 0, 0, 0, 0, 0]);
  }
  const red = fewerColours(p, 16).data.slice(6 * 64 * 4, 6 * 64 * 4 + 4);
  assert.ok((red[0] as number) > 200 && (red[1] as number) < 80, `the red line is still red: ${[...red]}`);
  let off = 0;
  const q = fewerColours(p, 64);
  for (let i = 0; i < data.length; i++) off += Math.abs((data[i] as number) - (q.data[i] as number));
  assert.ok(off / data.length < 8, `64 colours are ${(off / data.length).toFixed(1)} steps away on average`);
  assert.deepEqual(fewerColours(pic(['..', '..']), 4).data, pic(['..', '..']).data);
});

test('the ways to cut: a row of squares, separate pictures, one frame, or the frames it had', () => {
  const strip = pic(['.rr..rr..rr.', '.rr..rr..rr.', '.rr..rr..rr.', '............']);
  const ids = (p: ImageData8, kept?: Parameters<typeof cutChoices>[1]) => cutChoices(p, kept).map((c) => [c.id, c.frames]);
  assert.deepEqual(ids(strip), [
    ['squares', 3],
    ['found', 3],
    ['whole', 1],
  ]);
  assert.deepEqual(cutChoices(strip)[0]?.params, { cell: [4, 4] });
  assert.deepEqual(cutChoices(strip)[1]?.sheet.rects?.[1], [5, 0, 2, 3]);
  const kept = { grid: { cell: [2, 2] as [number, number], columns: 6, frames: 12 }, frames: 12 };
  assert.deepEqual(ids(strip, kept)[0], ['keep', 12]);
  assert.deepEqual(cutChoices(strip, kept)[0]?.params, {}, 'nothing is said about the cut, so it stays');
  assert.deepEqual(ids(pic(['rrr', 'rkr'])), [['whole', 1]]);
  assert.deepEqual(
    ids(pic(['rrr', 'rkr']), kept).map(([id]) => id),
    ['whole'],
    'frames that do not fit are not offered',
  );
  const wide: ImageData8 = { width: 2000, height: 700, data: new Uint8Array(2000 * 700 * 4).fill(255) };
  assert.deepEqual(ids(wide), [['squares', 1]]);
  assert.deepEqual(cutChoices(wide)[0]?.params, { cell: [1024, 700] });
});
