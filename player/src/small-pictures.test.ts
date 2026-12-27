import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ImageData8 } from '@retro32/renderer/resources';
import { encodePng } from '@retro32/runtime';
import { fromPacked, packPictures, smallPath, toPack } from './small-pictures.ts';

/** A picture with many colours; `alpha` says how solid a pixel is. */
function painted(width: number, height: number, alpha: (i: number) => number = () => 255): ImageData8 {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([(i * 7) & 255, (i >> 5) & 255, (i * 13) & 255, alpha(i)], i * 4);
  return { width, height, data };
}

test('a large painted picture is packed as it is', () => {
  const p = painted(256, 256);
  const what = toPack(p);
  assert.deepEqual(what, { picture: p, masked: false });
  assert.deepEqual(fromPacked(p, [256, 256, 0]), p);
});

test('small pictures and those with few colours stay exact', () => {
  assert.equal(toPack(painted(128, 128)), undefined);
  assert.equal(toPack({ width: 512, height: 512, data: new Uint8Array(512 * 512 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i >> 6) & 63)) }), undefined);
});

test('a picture that can be seen through keeps the colours that nobody sees', () => {
  // 250 is no multiple of 16, so there is a strip between the halves.
  const p = painted(300, 250, (i) => (i % 3 === 0 ? 0 : i % 3 === 1 ? 255 : 100));
  const what = toPack(p);
  assert.ok(what?.masked);
  assert.equal(what.picture.height, 256 + 250);
  assert.ok(what.picture.data.every((v, i) => i % 4 !== 3 || v === 255));
  assert.deepEqual(fromPacked(what.picture, [300, 250, 1]), p);
  assert.throws(() => fromPacked(what.picture, [300, 240, 1]), /belongs/);
  assert.throws(() => fromPacked(what.picture, [300, 250, 0]), /belongs/);
});

test('only surfaces are packed, only when it is worth it, and each file once', async () => {
  const [wall, sheet, leaf] = [encodePng(painted(256, 256)), encodePng(painted(256, 257)), encodePng(painted(256, 258))];
  const files = new Map([
    ['assets/wall.png', wall],
    ['assets/sheet.png', sheet],
    ['assets/leaf.png', leaf],
  ]);
  let asked = 0;
  const pack = async (p: ImageData8) => {
    asked++;
    return new Uint8Array(p.height === 258 ? leaf.length - 1 : 10);
  };
  const surfaces = new Set(['assets/wall.png', 'assets/leaf.png']);
  const out = await packPictures(files, surfaces, pack);
  assert.deepEqual([...out.files.keys()], ['assets/wall.webp', 'assets/sheet.png', 'assets/leaf.png']);
  assert.equal(out.files.get('assets/leaf.png'), leaf);
  assert.deepEqual(out.small, { 'assets/wall.png': [256, 256, 0] });
  await packPictures(files, surfaces, pack);
  assert.equal(asked, 2);
  assert.equal(smallPath('assets/wall.png'), 'assets/wall.webp');
});

test('where the browser cannot pack, everything stays', async () => {
  const files = new Map([['assets/a.png', encodePng(painted(256, 256))]]);
  const out = await packPictures(files, new Set(files.keys()), async () => undefined);
  assert.deepEqual(out, { files, small: {} });
});
