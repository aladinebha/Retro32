import assert from 'node:assert/strict';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import { heroAtlas } from './art.ts';
import { drawPixels } from './pixel-art.ts';
import { decodePng } from './png.ts';
import { encodePng } from './png-write.ts';

const picture = (width: number, height: number, at: (x: number, y: number) => readonly [number, number, number, number]) => {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(at(x, y), (y * width + x) * 4);
  return { width, height, data };
};

/** Numbers that look random and are the same in every run. */
function noise(seed: number): () => number {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s >>> 24;
  };
}

/** The packed lines of a file, unpacked by Node's zlib, which also checks the checksum at their end. */
function linesByZlib(file: Uint8Array): Uint8Array {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const parts: Uint8Array[] = [];
  for (let at = 8; at < file.length; ) {
    const length = view.getUint32(at);
    if (String.fromCharCode(...file.subarray(at + 4, at + 8)) === 'IDAT') parts.push(file.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  return inflateSync(Buffer.concat(parts));
}

test('what is written reads back as the same pixels: 2 to 256 colours, more colours, clear and half clear pixels, odd widths', () => {
  const next = noise(7);
  let made = 0;
  for (const colours of [1, 2, 3, 4, 5, 16, 17, 200, 256, 257, 4000]) {
    const table = Array.from({ length: colours }, (_, i) => [next(), next(), i & 255, i % 3 === 0 ? 255 : i % 3 === 1 ? 0 : 128] as const);
    for (const [w, h] of [
      [1, 1],
      [3, 5],
      [17, 9],
      [64, 33],
    ] as const) {
      const p = picture(w, h, (x, y) => table[(x * 7 + y * 131 + (next() & 3)) % colours] as (typeof table)[number]);
      const file = encodePng(p);
      const back = decodePng(file);
      assert.deepEqual([back.width, back.height], [w, h]);
      assert.deepEqual(Buffer.from(back.data), Buffer.from(p.data), `${colours} colours, ${w}x${h}`);
      const depth = file[24] as number;
      assert.equal(linesByZlib(file).length, (Math.ceil((w * depth * (file[25] === 3 ? 1 : 4)) / 8) + 1) * h);
      made++;
    }
  }
  assert.equal(made, 44);
});

test('noise in full colours, and long runs of one colour, over the length of the window that repeats are looked for in', () => {
  const next = noise(99);
  const loud = picture(181, 97, () => [next(), next(), next(), next()]);
  assert.deepEqual(Buffer.from(decodePng(encodePng(loud)).data), Buffer.from(loud.data));
  const flat = picture(700, 300, (x, y) => (x === 699 && y === 299 ? [1, 2, 3, 255] : [9, 9, 9, 255]));
  const file = encodePng(flat);
  assert.deepEqual(Buffer.from(decodePng(file).data), Buffer.from(flat.data));
  assert.ok(file.length < 400, `${file.length} bytes for a picture of one colour`);
});

test('a sheet of pixel art gets small, and the same picture gives the same bytes', () => {
  const hero = heroAtlas();
  const file = encodePng(hero);
  assert.deepEqual(Buffer.from(encodePng(hero)), Buffer.from(file));
  assert.ok(file.length < 1500, `${file.length} bytes for ${hero.width}x${hero.height}`);
  assert.deepEqual(Buffer.from(decodePng(file).data), Buffer.from(hero.data));
});

test('a drawing in text: each character is a pixel, a dot is clear, and frames stand next to each other in rows', () => {
  const {
    picture: p,
    cell,
    columns,
    frames,
  } = drawPixels(
    {
      palette: { r: '#f00', b: '#0000ff80' },
      frames: [
        ['r.', '.b'],
        ['bb', 'rr'],
        ['..', ' r'],
      ],
    },
    2,
  );
  assert.deepEqual([p.width, p.height, cell, columns, frames], [4, 4, [2, 2], 2, 3]);
  const at = (x: number, y: number) => [...p.data.slice((y * 4 + x) * 4, (y * 4 + x) * 4 + 4)];
  assert.deepEqual(at(0, 0), [255, 0, 0, 255]);
  assert.deepEqual(at(1, 0), [0, 0, 0, 0]);
  assert.deepEqual(at(1, 1), [0, 0, 255, 128]);
  assert.deepEqual(at(2, 0), [0, 0, 255, 128], 'frame 1 is to the right of frame 0');
  assert.deepEqual(at(3, 1), [255, 0, 0, 255]);
  assert.deepEqual(at(1, 3), [255, 0, 0, 255], 'frame 2 starts the second row');
  assert.deepEqual(at(3, 3), [0, 0, 0, 0], 'a place without a frame is clear');
});

test('a drawing with a mistake says where it is', () => {
  const draw =
    (frames: string[][], palette: Record<string, string> = { r: '#f00' }) =>
    () =>
      drawPixels({ palette, frames });
  assert.throws(draw([['rr', 'r']]), /^Error: line 1 has 1 pixels, and the first line has 2$/);
  assert.throws(draw([['rr'], ['rrr']]), /frame 1, line 0 has 3 pixels/);
  assert.throws(draw([['r', 'r'], ['r']]), /frame 1 has 1 lines, and frame 0 has 2/);
  assert.throws(draw([['rx']]), /line 0 has "x", which is not in the palette/);
  assert.throws(draw([['r']], { r: 'red' }), /"red" is not a colour \(for "r"\)/);
  assert.throws(draw([['r']], { rr: '#fff' }), /the palette has "rr"/);
  assert.throws(draw([['r']], { '.': '#fff' }), /a dot and a space are always clear/);
  assert.throws(draw([]), /1 to 256 frames, not 0/);
  assert.throws(draw([[]]), /not 0x0/);
  assert.throws(draw([['r'.repeat(257)]]), /not 257x1/);
  assert.throws(draw(Array.from({ length: 200 }, () => Array.from({ length: 256 }, () => 'r'.repeat(256)))), /200 frames of 256x256 do not fit/);
});
